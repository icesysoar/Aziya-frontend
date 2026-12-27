// core-host-session-stream.ts — r29 原版会话级事件流订阅（/api/agent/sessions/{id}/join?epoch=&seq= SSE，shell-only）
// 一手实测（127.0.0.1:9700 + gateway.token）：正确 epoch/seq → HTTP 200 text/event-stream；
// 旧 epoch → 409 `{"code":"chat.epoch_changed","currentEpoch":N,"retryable":false}`；
// 缺参数 → 400 `missing field epoch`。非重试错误不重连，由调用方重新取 snapshot 换 epoch+seq 再 join。
// 令牌仅壳注入请求头，绝不进入 emit 负载或 status。
import { discoverGateway } from './core-evox-gateway.ts'
import { createSseParser, type SseFrame } from './core-host-stream.ts'

export interface SessionStreamStatus {
  active: boolean
  connected: boolean
  reconnects: number
  sessionId: string
  epoch: number | null
  seq: number | null
  lastEvent: string | null
  lastError: string | null
  lastStatus: number | null
  lastCode: string | null
  frames: number
}

export interface SessionStreamSubscription {
  stop: () => void
  status: () => SessionStreamStatus
}

export interface SessionStreamOptions {
  sessionId: string
  epoch: number
  seq: number
  retryMs?: number
}

export const SESSION_ID_RE = /^[A-Za-z0-9_-]{1,80}$/

function parseData(raw: string): unknown {
  try { return JSON.parse(raw) } catch { return raw }
}

export function createSessionStream(
  emit?: (event: string, payload?: unknown) => void,
): (opts: SessionStreamOptions) => SessionStreamSubscription {
  return (opts) => {
    const epoch0 = Number(opts?.epoch)
    const seq0 = Number(opts?.seq)
    if (!SESSION_ID_RE.test(String(opts?.sessionId || '')) || !Number.isFinite(epoch0) || !Number.isFinite(seq0) || epoch0 < 0 || seq0 < 0) {
      throw new Error('subscribeSessionEvents 参数非法：需要 sessionId（[A-Za-z0-9_-]{1,80}）与非负整数 epoch/seq')
    }
    const retryDefault = Math.min(60_000, Math.max(500, Number(opts?.retryMs ?? 3000) || 3000))
    let retryDelay = retryDefault
    const status: SessionStreamStatus = {
      active: true, connected: false, reconnects: 0,
      sessionId: opts.sessionId, epoch: epoch0, seq: seq0,
      lastEvent: null, lastError: null, lastStatus: null, lastCode: null, frames: 0,
    }
    let ctrl: AbortController | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    let stopped = false
    const notify = () => {
      try { emit?.('evox.kernel.session.state', { ...status }) } catch { /* 状态推送失败不影响主链路 */ }
    }
    const schedule = (ms: number) => {
      if (stopped) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => { void connect() }, Math.max(500, ms))
    }
    const handleFrame = (f: SseFrame) => {
      if (f.retry) retryDelay = Math.min(60_000, Math.max(500, f.retry))
      if (!f.event) return
      const d = parseData(f.data)
      if (d && typeof d === 'object') {
        const seq = Number((d as Record<string, unknown>).seq)
        if (Number.isFinite(seq) && seq > (status.seq as number)) status.seq = seq
      }
      status.frames++
      status.lastEvent = f.event
      try { emit?.('evox.kernel.session.event', { sessionId: opts.sessionId, event: f.event, data: d }) } catch { /* 事件帧失败不影响流 */ }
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
      const url = `${gw.origin}/api/agent/sessions/${encodeURIComponent(opts.sessionId)}/join?epoch=${status.epoch}&seq=${status.seq}`
      try {
        const headers: Record<string, string> = { Accept: 'text/event-stream' }
        if (gw.token) headers.Authorization = `Bearer ${gw.token}`
        const res = await fetch(url, { headers, signal: ctrl.signal })
        if (!res.ok || !res.body) {
          let code: string | null = null
          let bodyEpoch: number | null = null
          try {
            const j: any = await res.json()
            if (typeof j?.code === 'string') code = j.code
            if (typeof j?.currentEpoch === 'number') bodyEpoch = j.currentEpoch
          } catch { /* 非 JSON 错误体 */ }
          status.connected = false
          status.lastStatus = res.status
          status.lastCode = code
          status.lastError = code || `HTTP ${res.status}`
          // 400/403/404/409 属不可重试（epoch 过期、参数错、被拒）：停止重连，由调用方重取 snapshot
          const retryable = res.status >= 500 || res.status === 429
          if (retryable && !stopped) status.reconnects++
          notify()
          if (retryable) schedule(retryDelay)
          else status.active = false
          return
        }
        status.connected = true
        status.lastError = null
        status.lastStatus = res.status
        status.lastCode = null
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
