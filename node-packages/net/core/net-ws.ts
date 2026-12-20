import type { ServerEvent } from '../../../src/core-types.ts'
export interface SocketHandlers {
  onOpen?: () => void
  onClose?: () => void
  onError?: (err: string) => void
  onEvent: (ev: ServerEvent) => void
}

interface ConnectOpts {
  wsUrl: string
  token: string
  handlers: SocketHandlers
}

/**
 * 消息类型处理器。
 * 返回 true 表示已处理，不再传递给后续 handler。
 */
export type MessageHandler = (ev: ServerEvent) => boolean | void

/**
 * 消息分发器 — 按事件类型路由到注册的 handler。
 * 支持 fallback handler 处理未注册类型。
 */

/**
 * IcesyAgent WebSocket 客户端。
 * 连接 ws://host:port/ws?token=...，发送 prompt / abort，解析服务端事件。
 * 框架无关，不依赖 Vue。
 */
export class ChatSocket {
  private ws: WebSocket | null = null
  private wsUrlBase: string
  private token: string
  private handlers: SocketHandlers
  private shouldReconnect = false
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectDelay = 800

  constructor(opts: ConnectOpts) {
    this.wsUrlBase = opts.wsUrl.replace(/\/+$/, '')
    this.token = opts.token
    this.handlers = opts.handlers
  }

  private get url(): string {
    const u = `${this.wsUrlBase}/ws`
    return this.token ? `${u}?token=${encodeURIComponent(this.token)}` : u
  }

  connect(): void {
    this.shouldReconnect = true
    this.open()
  }

  private open(): void {
    try {
      const ws = new WebSocket(this.url)
      this.ws = ws
      ws.onopen = () => {
        this.reconnectDelay = 800
        this.handlers.onOpen?.()
      }
      ws.onmessage = (e) => {
        const msg = parse(e.data)
        if (msg) this.handlers.onEvent(msg)
      }
      ws.onclose = () => {
        this.handlers.onClose?.()
        this.scheduleReconnect()
      }
      ws.onerror = () => {
        this.handlers.onError?.('WebSocket 连接错误')
      }
    } catch (err) {
      this.handlers.onError?.(err instanceof Error ? err.message : '连接失败')
      this.scheduleReconnect()
    }
  }

  private scheduleReconnect(): void {
    if (!this.shouldReconnect) return
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = setTimeout(() => this.open(), this.reconnectDelay)
    this.reconnectDelay = Math.min(this.reconnectDelay * 1.6, 8000)
  }

  private sendRaw(msg: unknown): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg))
      return true
    }
    return false
  }

  sendPrompt(p: {
    text: string
    sessionId?: string | null
    sessionPath: string
    images?: string[]
    videos?: string[]
    audios?: string[]
    skills?: string[]
    graph?: unknown
  }): boolean {
    return this.sendRaw({ type: 'prompt', ...p })
  }

  abort(p: { sessionId?: string | null; sessionPath: string; streamId?: string | null }): boolean {
    return this.sendRaw({ type: 'abort', ...p })
  }

  close(): void {
    this.shouldReconnect = false
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.ws?.close()
    this.ws = null
  }
}

function parse(data: unknown): ServerEvent | null {
  try {
    const str = typeof data === 'string' ? data : String(data)
    return JSON.parse(str)
  } catch {
    return null
  }
}
