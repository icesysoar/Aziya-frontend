/* core-fetch-stream.ts —— 节点包后端流式网络口（context.fetchStream）内核。
 * 只做传输：网络字节 → UTF-8 文本段，来一段产一段；不解析 SSE / [DONE]、不重试、不缓存。
 * 签名与边界见 .scratch/fetch-stream/SIGNATURE-DRAFT.md；契约条款见 node-packages/PACKAGE-CONTRACT.md §10 B7。
 * 状态全部落在单次调用的闭包里，无模块级连接/定时器/缓存，流结束或中止即清干净。 */

export type FetchStreamErrorCode =
  | 'STREAM_PERMISSION'
  | 'STREAM_INVALID_URL'
  | 'STREAM_ABORTED'
  | 'STREAM_IDLE_TIMEOUT'
  | 'STREAM_HTTP_ERROR'
  | 'STREAM_NETWORK_ERROR'

export interface FetchStreamOptions extends Omit<RequestInit, 'signal'> {
  /** 取消信号，与返回句柄的 abort() 等价，先触发者生效 */
  signal?: AbortSignal
  /** 空闲超时（毫秒）：发起→响应头、以及相邻两段数据之间都计时；默认 60_000；0 关闭 */
  idleTimeoutMs?: number
}

export interface FetchTextStream extends AsyncIterable<string> {
  /** HTTP 状态码（只有 2xx 才会拿到句柄；非 2xx 在 fetchStream() 阶段抛错） */
  readonly status: number
  /** 立即断开连接：reader.cancel() + 底层 controller.abort()；幂等，流结束后调用是 no-op */
  abort(reason?: string): void
  next(): Promise<IteratorResult<string>>
  [Symbol.asyncIterator](): FetchTextStream
}

export interface FetchStreamError extends Error {
  code: FetchStreamErrorCode
  url: string
  status?: number
  bodyExcerpt?: string
  cause?: unknown
}

export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 60_000
const MAX_HTTP_EXCERPT_BYTES = 2048

function makeError(
  code: FetchStreamErrorCode,
  message: string,
  extra: { url: string; status?: number; bodyExcerpt?: string; cause?: unknown },
): FetchStreamError {
  const error = new Error(message) as FetchStreamError
  error.name = 'FetchStreamError'
  error.code = code
  error.url = extra.url
  if (extra.status !== undefined) error.status = extra.status
  if (extra.bodyExcerpt !== undefined) error.bodyExcerpt = extra.bodyExcerpt
  if (extra.cause !== undefined) error.cause = extra.cause
  return error
}

function describeReason(reason: unknown): string {
  if (typeof reason === 'string' && reason.trim()) return reason.trim()
  if (reason instanceof Error && reason.message) return reason.message
  return 'aborted'
}

function describeCause(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error)
}

/** URL 脱敏：保留 origin + pathname，query/hash 换成 <redacted> */
function redactParsedUrl(parsed: URL): string {
  return `${parsed.origin}${parsed.pathname}${parsed.search ? '?<redacted>' : ''}${parsed.hash ? '#<redacted>' : ''}`
}

/** 非 2xx 的响应体摘录：最多 2KB，流式解码不 flush（截断的多字节字符不会变成 U+FFFD）；读不动/超时按已有摘录返回 */
async function readHttpErrorExcerpt(body: ReadableStream<Uint8Array>, idleMs: number): Promise<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8')
  let total = 0
  let text = ''
  try {
    while (total < MAX_HTTP_EXCERPT_BYTES) {
      let timer: ReturnType<typeof setTimeout> | null = null
      const timeout = new Promise<'timeout'>((resolve) => {
        if (!idleMs) return
        timer = setTimeout(() => resolve('timeout'), idleMs)
      })
      let result: ReadableStreamReadResult<Uint8Array> | 'timeout'
      try {
        result = await Promise.race([reader.read(), timeout])
      } finally {
        if (timer) clearTimeout(timer)
      }
      if (result === 'timeout' || result.done) break
      const room = MAX_HTTP_EXCERPT_BYTES - total
      const piece = result.value.length > room ? result.value.subarray(0, room) : result.value
      text += decoder.decode(piece, { stream: true })
      total += piece.length
    }
  } catch {
    /* 读取失败/中止：按已拿到的摘录返回 */
  }
  try { void reader.cancel().catch(() => {}) } catch { /* 已终止 */ }
  return text
}

export async function fetchStream(url: string, options: FetchStreamOptions = {}): Promise<FetchTextStream> {
  const rawUrl = typeof url === 'string' ? url.trim() : ''
  let redacted: string
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('non-http protocol')
    redacted = redactParsedUrl(parsed)
  } catch {
    const fallback = String(rawUrl).replace(/[?#].*$/, '')
    throw makeError('STREAM_INVALID_URL', `fetchStream 只接受绝对 http/https 地址：${fallback || '(空)'}`, { url: fallback })
  }

  const { signal: externalSignal, idleTimeoutMs, ...init } = options
  const idleMs = idleTimeoutMs === undefined ? DEFAULT_STREAM_IDLE_TIMEOUT_MS : Number(idleTimeoutMs)
  if (!Number.isFinite(idleMs) || idleMs < 0) throw new TypeError('fetchStream idleTimeoutMs 必须是非负数（0 表示关闭）')
  if (externalSignal?.aborted) {
    throw makeError('STREAM_ABORTED', `fetchStream aborted: ${describeReason(externalSignal.reason)}: ${redacted}`, {
      url: redacted,
      cause: externalSignal.reason,
    })
  }

  const controller = new AbortController()
  const decoder = new TextDecoder('utf-8')
  let failure: FetchStreamError | null = null
  let ended = false
  let finalized = false
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  let bodyReader: ReadableStreamDefaultReader<Uint8Array> | null = null

  const clearIdle = (): void => {
    if (idleTimer) {
      clearTimeout(idleTimer)
      idleTimer = null
    }
  }
  const finalize = (): void => {
    if (finalized) return
    finalized = true
    clearIdle()
    externalSignal?.removeEventListener('abort', onExternalAbort)
  }
  const hardStop = (): void => {
    finalize()
    const reader = bodyReader
    bodyReader = null
    if (reader) {
      try { void reader.cancel().catch(() => {}) } catch { /* 已释放 */ }
    }
    try { controller.abort() } catch { /* 已终止 */ }
  }
  function onExternalAbort(): void {
    terminate(makeError('STREAM_ABORTED', `fetchStream aborted: ${describeReason(externalSignal?.reason)}: ${redacted}`, {
      url: redacted,
      cause: externalSignal?.reason,
    }))
  }
  function terminate(error: FetchStreamError): void {
    if (failure || ended) return
    failure = error
    hardStop()
  }
  const armIdle = (): void => {
    if (!idleMs) return
    clearIdle()
    idleTimer = setTimeout(() => {
      idleTimer = null
      terminate(makeError('STREAM_IDLE_TIMEOUT', `stream idle timeout after ${idleMs}ms: ${redacted}`, { url: redacted }))
    }, idleMs)
  }
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true })

  // 发起→响应头也计入空闲（响应头迟迟不来不能挂死）
  armIdle()
  let response: Response
  try {
    response = await fetch(rawUrl, { ...init, signal: controller.signal })
  } catch (error) {
    if (failure) throw failure
    finalize()
    throw makeError('STREAM_NETWORK_ERROR', `fetchStream network error ${redacted}: ${describeCause(error)}`, { url: redacted, cause: error })
  }
  clearIdle()
  if (failure) throw failure

  if (!response.ok) {
    const excerpt = response.body ? await readHttpErrorExcerpt(response.body, idleMs) : ''
    if (failure) throw failure
    hardStop()
    throw makeError('STREAM_HTTP_ERROR', `fetchStream HTTP ${response.status} ${redacted}: ${excerpt || '(empty body)'}`, {
      url: redacted,
      status: response.status,
      bodyExcerpt: excerpt,
    })
  }

  if (response.body) bodyReader = response.body.getReader()
  else {
    ended = true
    finalize()
  }

  const next = async (): Promise<IteratorResult<string>> => {
    if (failure) throw failure
    if (ended) return { value: undefined, done: true }
    for (;;) {
      if (failure) throw failure
      if (!bodyReader) {
        ended = true
        finalize()
        return { value: undefined, done: true }
      }
      armIdle()
      let result: ReadableStreamReadResult<Uint8Array>
      try {
        result = await bodyReader.read()
      } catch (error) {
        if (failure) throw failure
        const networkError = makeError('STREAM_NETWORK_ERROR', `fetchStream network error ${redacted}: ${describeCause(error)}`, {
          url: redacted,
          cause: error,
        })
        terminate(networkError)
        throw networkError
      }
      clearIdle()
      if (failure) throw failure
      if (result.done) {
        const tail = decoder.decode()
        ended = true
        const finished = bodyReader
        bodyReader = null
        try { finished.releaseLock() } catch { /* 已释放 */ }
        finalize()
        if (tail) return { value: tail, done: false }
        return { value: undefined, done: true }
      }
      const text = decoder.decode(result.value, { stream: true })
      if (text) return { value: text, done: false }
      // 整段都是被拆开的多字节字符前缀：解不出文本，继续读下一段
    }
  }

  const abort = (reason?: string): void => {
    if (failure || ended) return
    const why = typeof reason === 'string' && reason.trim() ? reason.trim() : 'aborted'
    terminate(makeError('STREAM_ABORTED', `fetchStream aborted: ${why}: ${redacted}`, { url: redacted }))
  }

  const stream: FetchTextStream = {
    status: response.status,
    abort,
    next,
    [Symbol.asyncIterator]() { return stream },
  }
  return stream
}
