/**
 * llm-upstream-retry.ts — 上游 LLM 请求的有限重试（P4）：/api/agent/llm 把上游失败包成 HTTP 200 的 {ok:false}（流式包成 SSE 帧），
 * 调用方拿到「成功的 HTTP」却分不出限流/鉴权坏/上游 500，Retry-After 头也不跟 body 下来 —— 前端重试只能 grep 文案，那是把判据建立在措辞上。
 * 硬规则：**只在首字节之前重试** —— 一旦向客户端转发 delta 再重发 = 客户端看到重复的流；本模块只包住「拿响应头」这一段，返回 Response 后什么都不管。
 * 代价：重试可能双付一次 token；只在 408/429/5xx 与传输层抛错上做且次数有上限；工具执行绝不在这里重试（有副作用）。
 */

import { describeLlmFailure } from './llm-error-data.ts'
export interface UpstreamRetryOpts {
  /** 最多问几次（含第一次）。默认 5 */
  maxAttempts?: number
  /** 退避基数 ms。默认 500 —— 第 n 次等待 ≈ base * 2^(n-1) */
  baseMs?: number
  /** 单次等待上限 ms。默认 10_000（也用来夹 Retry-After） */
  capMs?: number
  /** 客户端是否已经不在了（返回 true 就停止重试，把手上这份响应交回去） */
  isCancelled?: () => boolean
  /** 日志口：默认 console.warn。每次重试都必须出声 ——「为什么这一轮慢了 8 秒」得说得出 */
  log?: (msg: string) => void
  /** 计时器注入（测试用；生产走 setTimeout） */
  sleep?: (ms: number) => Promise<void>
  /** 随机源注入（测试用，让退避可判定） */
  random?: () => number
  /** fetch 注入（测试用） */
  fetchImpl?: (url: string, init?: any) => Promise<any>
  /** 日志里叫什么流（'LLM流' / '工具流'），只影响可读性 */
  label?: string
}

export const RETRY_DEFAULTS = { maxAttempts: 5, baseMs: 500, capMs: 10_000 }

/**
 * 哪些状态码值得再来一次。**判据只在这一处**（调用点不许再各写一份 status 区间）。
 * 429 = 限流（通常带 Retry-After）；408 = 服务端自己的请求超时；5xx = 上游故障。
 * 其余 4xx（400 参数错 / 401·403 鉴权 / 404 模型或路径不存在）重试一万次也不会好，
 * 而且会把手上的 200s 回合预算白白烧光，还让用户看见一个含糊的「超时」。
 */
export function isRetryableStatus(status: unknown): boolean {
  const s = Number(status)
  if (!Number.isFinite(s)) return false
  if (s === 408 || s === 429) return true
  return s >= 500 && s <= 599
}

/**
 * 读 `Retry-After`：秒数、HTTP-date 两种写法都认；认不出就返回 **null**。
 * 刻意不「猜一个默认值顶上」—— 拿一个没从响应里读到的等待时间当依据，就是造第二个真相
 * （本仓那条「拿不到的窗口不许猜一个数顶上」同源）。
 */
export function retryAfterMs(resp: any): number | null {
  let raw: unknown
  try { raw = resp?.headers?.get?.('retry-after') } catch { return null }
  if (raw == null || raw === '') return null
  const s = String(raw).trim()
  if (/^\d+(\.\d+)?$/.test(s)) return Math.max(0, Math.round(Number(s) * 1000))
  const at = Date.parse(s)
  if (!Number.isNaN(at)) return Math.max(0, at - Date.now())
  return null
}

/**
 * 第 attempt 次（从 1 起）失败之后等多久。
 * 有 Retry-After 就**照它**（只夹到 capMs，超了会点名），没有才指数退避 + 全抖动
 * （`raw/2 + random()*raw/2`：注入 random=()=>1 得到 raw，()=>0 得到 raw/2 —— 可判定）。
 */
export function delayForAttempt(
  attempt: number,
  opts: { baseMs?: number; capMs?: number; retryAfter?: number | null; random?: () => number } = {},
): number {
  const baseMs = opts.baseMs ?? RETRY_DEFAULTS.baseMs
  const capMs = opts.capMs ?? RETRY_DEFAULTS.capMs
  const ra = opts.retryAfter
  if (ra != null && Number.isFinite(ra)) return Math.min(Math.max(0, ra), capMs)
  const n = Math.max(1, Math.floor(attempt))
  const raw = Math.min(capMs, baseMs * 2 ** (n - 1))
  const r = opts.random ? opts.random() : Math.random()
  return raw / 2 + Math.min(1, Math.max(0, r)) * (raw / 2)
}

function normalizeOpts(opts: UpstreamRetryOpts): { maxAttempts: number; baseMs: number; capMs: number } {
  const out = {
    maxAttempts: opts.maxAttempts ?? RETRY_DEFAULTS.maxAttempts,
    baseMs: opts.baseMs ?? RETRY_DEFAULTS.baseMs,
    capMs: opts.capMs ?? RETRY_DEFAULTS.capMs,
  }
  // 拼错的常数把保护静默关掉，比没有保护更糟（同 P2 对 idleMs 的判据）：
  // 0 / 负 / NaN / Infinity 一律当场抛，不当成「那就是不设限吧」。
  if (!Number.isInteger(out.maxAttempts) || out.maxAttempts < 1) throw new Error(`llm-upstream-retry: maxAttempts 必须是不小于 1 的整数，收到 ${opts.maxAttempts}`)
  if (!Number.isFinite(out.baseMs) || out.baseMs < 0) throw new Error(`llm-upstream-retry: baseMs 必须是有限非负数，收到 ${opts.baseMs}`)
  if (!Number.isFinite(out.capMs) || out.capMs < 0) throw new Error(`llm-upstream-retry: capMs 必须是有限非负数，收到 ${opts.capMs}`)
  return out
}

/** 用户按「停止」也是一次 abort：它不是故障，不能当成值得重试的传输错误。 */
function isUserAbort(e: any): boolean {
  return !!e && (e.name === 'AbortError' || e.code === 'ABORT_ERR' || e.code === 20)
}

/**
 * 从即将抛出的那一跳里能看见的信息：URL、哪条流、以及请求体里点名的模型。
 * 三者凑齐才说得出「哪一位没应答」—— 这是 `fetch failed` 那句话缺的全部东西。
 */
function failureContext(url: string, init: any, label: string) {
  let model = ''
  try {
    const raw = init && typeof init.body === 'string' ? init.body : ''
    model = raw ? String(JSON.parse(raw)?.model || '') : ''
  } catch { /* 请求体不是 JSON（或拼到一半）就不写这一格，不编一个模型名 */ }
  return { url, label, model }
}

/** 传输层最后一次抛错：把裸错误换成「谁没应答 + 怎么办」，原话留在句尾，档位与 cause 一并带过去 */
function describedTransportError(e: unknown, url: string, init: any, label: string): Error {
  const src = e as Error & { name?: string; code?: string }
  const text = describeLlmFailure(e, failureContext(url, init, label))
  const same = src && typeof src.message === 'string' && src.message === text
  if (same) return src
  const out = new Error(text) as Error & { cause?: unknown; name?: string; code?: string }
  out.name = src && src.name ? src.name : 'Error'
  if (src && src.code) (out as { code?: string }).code = src.code
  out.cause = e
  return out
}

/**
 * 把一份**非 ok** 的响应读干净。不读就是漏一条到上游的 socket（本仓在空闲超时那条上
 * 已经付过一次学费），而重试前不释放会更糟：下一次尝试会排在这条后面。
 * 返回正文是为了把它写进重试日志 ——「上游 500」和「上游 500：Jinja 模板异常」
 * 对排查是两件事。
 */
async function drainBody(resp: any): Promise<string> {
  const text = await (resp?.text ? resp.text().catch(() => '') : Promise.resolve(''))
  return typeof text === 'string' ? text : ''
}

/**
 * 带有限重试的 fetch。**只包住「拿到响应头」这一段**：
 *  - 2xx，或不可重试的状态码 ⇒ 原样返回该 Response（调用点的错误文案一字不变）；
 *  - 可重试且还有次数 ⇒ 读干净这一份、退避、再来；
 *  - 次数用尽 ⇒ 返回最后一次拿到的 Response（让调用点如实说出它的状态码与正文），
 *    全程都是传输层抛错则抛最后一个错。
 * 返回的就是原生 Response，所以调用点之后的 `.body.getReader()` 一切照旧。
 */
export async function fetchUpstreamWithRetry(url: string, init?: any, opts: UpstreamRetryOpts = {}): Promise<any> {
  const cfg = normalizeOpts(opts)
  const doFetch = opts.fetchImpl || (globalThis as any).fetch
  const sleep = opts.sleep || ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const log = opts.log || ((m: string) => console.warn(m))
  const label = opts.label || 'LLM流'
  const signal = init && init.signal ? init.signal : null
  const stopped = () => (opts.isCancelled ? !!opts.isCancelled() : false) || (signal ? signal.aborted === true : false)

  let lastResp: any = null
  let lastErr: any = null

  for (let attempt = 1; attempt <= cfg.maxAttempts; attempt++) {
    if (attempt > 1 && stopped()) {
      // 客户端走了 / 用户按了停止：不再补发，也不再抛新错。
      // 把手上这份响应交回去，让调用点按它原本的方式收尾。
      if (lastResp) return lastResp
      throw lastErr || new Error(`${label}：客户端已断开，重试已停止`)
    }
    try {
      const resp = await doFetch(url, init)
      if (!resp || resp.ok || !isRetryableStatus(resp.status) || attempt === cfg.maxAttempts) return resp
      const body = await drainBody(resp)
      const retryAfter = retryAfterMs(resp)
      const wait = delayForAttempt(attempt, { baseMs: cfg.baseMs, capMs: cfg.capMs, retryAfter, random: opts.random })
      const capped = retryAfter != null && retryAfter > cfg.capMs
        ? `（Retry-After ${Math.round(retryAfter / 1000)}s 超过上限，按 ${Math.round(wait)}ms 等）` : ''
      log(`[mock][retry] ${label} 上游 HTTP ${resp.status}：第 ${attempt}/${cfg.maxAttempts} 次，${Math.round(wait)}ms 后重试${capped}${body ? ` —— 上游原话：${body.slice(0, 200)}` : ''}`)
      lastResp = resp
      if (wait > 0) await sleep(wait)
    } catch (e) {
      const err = e as { name?: string; message?: string }
      if (isUserAbort(err)) throw e
      if (attempt === cfg.maxAttempts) throw describedTransportError(e, url, init, label)
      const wait = delayForAttempt(attempt, { baseMs: cfg.baseMs, capMs: cfg.capMs, retryAfter: null, random: opts.random })
      log(`[mock][retry] ${label} 请求未送达：第 ${attempt}/${cfg.maxAttempts} 次（${err && err.message ? err.message : String(e)}），${Math.round(wait)}ms 后重试`)
      lastErr = e
      if (wait > 0) await sleep(wait)
    }
  }
  // 到这里一定是「拿到过响应且次数用尽」的循环外出口 —— 不该发生（循环内已 return），
  // 留着是为了让类型与语义都闭合。
  if (lastResp) return lastResp
  throw lastErr || new Error(`${label}：重试结束但没有拿到任何响应`)
}
