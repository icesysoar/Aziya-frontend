// core-host-stream.ts — r28 原版全局事件流订阅（/api/agent/events SSE，shell-only）
// 一手实测：接原版受管内核 127.0.0.1:9700（gateway.token 鉴权）返回
// `retry: 3000` / `event: stream_hello`（streamId/generation/oldestSeq/newestSeq/heartbeatMs/capabilities）
// 与 `: keep-alive` 注释帧（heartbeatMs=15000）；令牌仅壳持有，绝不进入 emit 负载或 status。
import { discoverGateway } from './core-evox-gateway.ts'

export interface KernelStreamEvent {
  event: string
  data: unknown
}

export interface KernelStreamStatus {
  active: boolean
  connected: boolean
  reconnects: number
  lastEvent: string | null
  lastError: string | null
  streamId: string | null
  generation: number | null
  helloCount: number
  frames: number
}

export interface KernelStreamSubscription {
  stop: () => void
  status: () => KernelStreamStatus
}

export interface SseFrame {
  event: string
  data: string
  retry?: number
}

const MAX_DATA_CHARS = 256 * 1024

/** 逐行 SSE 帧解析（event/data/retry/注释；空行派发；data 上限截断；不做业务解释） */
export function createSseParser(onFrame: (f: SseFrame) => void): { push: (chunk: string) => void } {
  let buf = ''
  let event = ''
  let data: string[] = []
  let retry: number | undefined
  const flush = () => {
    if (data.length || event || retry !== undefined) {
      const payload = data.join('\n').slice(0, MAX_DATA_CHARS)
      onFrame({ event: event || (data.length ? 'message' : ''), data: payload, retry })
    }
    event = ''
    data = []
    retry = undefined
  }
  const push = (chunk: string) => {
    buf += chunk
    if (buf.length > MAX_DATA_CHARS) buf = buf.slice(-MAX_DATA_CHARS)
    let idx = buf.indexOf('\n')
    while (idx >= 0) {
      let line = buf.slice(0, idx)
      buf = buf.slice(idx + 1)
      if (line.endsWith('\r')) line = line.slice(0, -1)
      if (line === '') { flush(); idx = buf.indexOf('\n'); continue }
      if (line.startsWith(':')) { idx = buf.indexOf('\n'); continue }
      const colon = line.indexOf(':')
      const field = colon < 0 ? line : line.slice(0, colon)
      let value = colon < 0 ? '' : line.slice(colon + 1)
      if (value.startsWith(' ')) value = value.slice(1)
      if (field === 'event') event = value
      else if (field === 'data') data.push(value)
      else if (field === 'retry') { const n = Number(value); if (Number.isFinite(n) && n > 0) retry = n }
      idx = buf.indexOf('\n')
    }
  }
  return { push }
}

function parseData(raw: string): unknown {
  try { return JSON.parse(raw) } catch { return raw }
}

export function createKernelStream(emit?: (event: string, payload?: unknown) => void): (opts?: { retryMs?: number }) => KernelStreamSubscription {
  return (opts) => {
    const retryDefault = Math.min(60_000, Math.max(500, Number(opts?.retryMs ?? 3000) || 3000))
    let retryDelay = retryDefault
    const status: KernelStreamStatus = {
      active: true, connected: false, reconnects: 0, lastEvent: null, lastError: null,
      streamId: null, generation: null, helloCount: 0, frames: 0,
    }
    let ctrl: AbortController | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    let stopped = false
    const notify = () => {
      try { emit?.('evox.kernel.state', { ...status }) } catch { /* 状态事件失败不影响主链路 */ }
    }
    const schedule = (ms: number) => {
      if (stopped) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => { void connect() }, Math.max(500, ms))
    }
    const handleFrame = (f: SseFrame) => {
      // SSE retry 字段只更新后续重连间隔，不在流进行中另开连接
      if (f.retry) retryDelay = Math.min(60_000, Math.max(500, f.retry))
      if (!f.event) return
      if (f.event === 'stream_hello') {
        const d = parseData(f.data)
        if (d && typeof d === 'object') {
          const o = d as Record<string, unknown>
          if (typeof o.streamId === 'string') status.streamId = o.streamId
          if (typeof o.generation === 'number') status.generation = o.generation
        }
        status.helloCount++
        status.lastEvent = 'stream_hello'
        notify()
        return
      }
      status.frames++
      status.lastEvent = f.event
      try { emit?.('evox.kernel.event', { event: f.event, data: parseData(f.data) }) } catch { /* 事件帧失败不影响流 */ }
      notify()
    }
    const connect = async (): Promise<void> => {
      if (stopped) return
      const gw = discoverGateway()
      if (!gw) {
        status.connected = false
        status.lastError = 'kernel_unavailable'
        notify()
        schedule(retryDelay)
        return
      }
      ctrl = new AbortController()
      try {
        const headers: Record<string, string> = { Accept: 'text/event-stream' }
        if (gw.token) headers.Authorization = `Bearer ${gw.token}`
        const res = await fetch(`${gw.origin}/api/agent/events`, { headers, signal: ctrl.signal })
        if (!res.ok || !res.body) {
          status.connected = false
          status.lastError = `HTTP ${res.status}`
          notify()
          if (!stopped) { status.reconnects++; schedule(retryDelay) }
          return
        }
        status.connected = true
        status.lastError = null
        notify()
        const dec = new TextDecoder()
        const parser = createSseParser(handleFrame)
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          if (stopped) break
          parser.push(dec.decode(chunk, { stream: true }))
        }
        if (stopped) return
        status.connected = false
        status.lastError = 'stream_closed'
        status.reconnects++
        notify()
        schedule(retryDelay)
      } catch (err: any) {
        if (stopped) return
        status.connected = false
        status.lastError = String(err?.message || err)
        status.reconnects++
        notify()
        schedule(retryDelay)
      }
    }
    void connect()
    return {
      status: () => ({ ...status }),
      stop: () => {
        if (stopped) return
        stopped = true
        if (timer) clearTimeout(timer)
        timer = null
        try { ctrl?.abort() } catch { /* 已结束 */ }
        status.active = false
        status.connected = false
        notify()
      },
    }
  }
}
