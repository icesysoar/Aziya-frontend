export interface ShellBridgeRequest {
  requestId: string
  action: string
  args: Record<string, unknown>
  by: string
  state: 'pending' | 'delivered' | 'done' | 'error' | 'expired'
  result?: unknown
  error?: string
  createdAt: number
  deliveredAt?: number
}

export interface ShellBridgeRouteContext {
  method: string
  path: string
  q: URLSearchParams
  json: Record<string, unknown>
  send: (code: number, body: unknown) => boolean
}

export class ShellAutomationBridge {
  private requests = new Map<string, ShellBridgeRequest>()
  private sequence = 0

  // 候选 2：窗口心跳。drain 被拉 = 渲染层活着；无心跳/心跳过期 ⇒ submitAndWait 立即失败，不盲等。
  private clock: () => number = () => Date.now()
  private lastDrainAt = 0
  private everDrained = false
  readonly presenceTimeoutMs = 1500

  setClock(fn: () => number): void { if (typeof fn === 'function') this.clock = fn }
  notePresence(): void { this.lastDrainAt = this.clock(); this.everDrained = true }
  private hasLiveWindow(): boolean {
    if (!this.everDrained) return false
    return this.clock() - this.lastDrainAt <= this.presenceTimeoutMs
  }

  submit(action: string, args: Record<string, unknown>, by = ''): ShellBridgeRequest {
    const request: ShellBridgeRequest = {
      requestId: `shell-${Date.now().toString(36)}-${(++this.sequence).toString(36)}`,
      action,
      args,
      by,
      state: 'pending',
      createdAt: Date.now(),
    }
    this.requests.set(request.requestId, request)
    this.prune()
    return request
  }

  drain(): ShellBridgeRequest | null {
    this.notePresence()
    const request = [...this.requests.values()].find((item) => item.state === 'pending')
    if (!request) return null
    request.state = 'delivered'
    request.deliveredAt = Date.now()
    return request
  }

  report(requestId: string, result: unknown, error?: string): boolean {
    const request = this.requests.get(requestId)
    if (!request || request.state === 'expired') return false
    request.state = error ? 'error' : 'done'
    request.result = result
    request.error = error
    return true
  }

  result(requestId: string): ShellBridgeRequest | null {
    return this.requests.get(requestId) || null
  }

  expire(requestId: string): { delivered: boolean } | null {
    const request = this.requests.get(requestId)
    if (!request) return null
    const delivered = request.state === 'delivered' || request.state === 'done' || request.state === 'error'
    if (request.state === 'pending' || request.state === 'delivered') request.state = 'expired'
    return { delivered }
  }

  async submitAndWait(action: string, args: Record<string, unknown>, by = '', timeoutMs = 30_000): Promise<{ ok: boolean; result?: unknown; error?: string }> {
    if (!this.hasLiveWindow()) return { ok: false, error: 'Aziya 主窗未打开或渲染层未就绪：等不到窗口心跳，命令未执行。请打开主窗后重试。' }
    const request = this.submit(action, args, by)
    const deadline = this.clock() + timeoutMs
    while (this.clock() < deadline) {
      const current = this.requests.get(request.requestId)
      if (current?.state === 'done') return { ok: true, result: current.result }
      if (current?.state === 'error') return { ok: false, error: current.error || '渲染层执行失败' }
      if (current?.state === 'expired') return { ok: false, error: '请求已过期' }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    const expired = this.expire(request.requestId)
    return {
      ok: false,
      error: expired?.delivered
        ? `等渲染层回报超时（${Math.round(timeoutMs / 1000)}s）。动作可能已经执行，请先读取状态再决定是否重试。`
        : `等渲染层派发超时（${Math.round(timeoutMs / 1000)}s）。Aziya 主窗可能未打开或仍在加载。`,
    }
  }

  private prune(): void {
    const cutoff = Date.now() - 5 * 60_000
    for (const [id, request] of this.requests) {
      if (request.createdAt < cutoff && request.state !== 'pending' && request.state !== 'delivered') this.requests.delete(id)
    }
    while (this.requests.size > 500) {
      const oldest = [...this.requests.keys()][0]
      if (!oldest) break
      this.requests.delete(oldest)
    }
  }

  routes(ctx: ShellBridgeRouteContext): boolean {
    const { method, path, q, json, send } = ctx
    if (method === 'POST' && path === '/api/app-bridge/submit') {
      const action = String(json.action || '').trim()
      if (!action) return send(200, { ok: false, error: 'action 不能为空' })
      const request = this.submit(action, json.args && typeof json.args === 'object' && !Array.isArray(json.args) ? json.args as Record<string, unknown> : {}, String(json.by || ''))
      return send(200, { ok: true, requestId: request.requestId })
    }
    if (method === 'GET' && path === '/api/app-bridge/drain') {
      const request = this.drain()
      return send(200, request ? { ok: true, request } : { ok: true, request: null })
    }
    if (method === 'POST' && path === '/api/app-bridge/report') {
      const requestId = String(json.requestId || '')
      const ok = this.report(requestId, json.result, json.error ? String(json.error) : undefined)
      return send(200, { ok, error: ok ? undefined : '请求不存在或已过期' })
    }
    if (method === 'GET' && path === '/api/app-bridge/result') {
      const request = this.result(q.get('requestId') || '')
      if (!request) return send(200, { state: 'missing' })
      return send(200, { state: request.state, result: request.result, error: request.error, deliveredAt: request.deliveredAt })
    }
    if (method === 'POST' && path === '/api/app-bridge/expire') {
      const out = this.expire(String(json.requestId || ''))
      return send(200, out ? { ok: true, ...out } : { ok: false, error: '请求不存在' })
    }
    return false
  }
}

export function startShellAutomationRendererBridge(): () => void {
  const config = (window as unknown as { __ICESY_CONFIG__?: { httpBase?: string; token?: string } }).__ICESY_CONFIG__ || {}
  const base = String(config.httpBase || '').replace(/\/+$/, '')
  if (!base) return () => {}
  const headers = { authorization: `Bearer ${config.token || 'mock'}`, 'content-type': 'application/json' }
  let stopped = false
  let inFlight = false
  let timer: number | null = null
  const post = async (path: string, body: unknown): Promise<any> => {
    const response = await fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return response.json()
  }
  const tick = async (): Promise<void> => {
    if (stopped || inFlight) return
    inFlight = true
    try {
      const response = await fetch(base + '/api/app-bridge/drain', { headers })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const payload = await response.json() as { request?: { requestId: string; action: string; args?: Record<string, unknown> } | null }
      const request = payload.request
      if (request) {
        try {
          const api = (window as unknown as { __aziyaAutomation?: { invoke: (command: string, args: unknown) => Promise<unknown> } }).__aziyaAutomation
          if (!api?.invoke) throw new Error('壳自动化 API 未安装')
          if (request.action.startsWith('app_')) {
            const { appTools } = await import('../node-packages/agent/core/core-app-tools.ts')
            const tool = appTools.find((item) => item.name === request.action)
            if (!tool) throw new Error(`未知旧版应用动作：${request.action}`)
            const result = await tool.execute(request.args || {}, {})
            await post('/api/app-bridge/report', { requestId: request.requestId, result })
          } else {
            const out = await api.invoke(request.action, request.args || {}) as { result?: unknown }
            await post('/api/app-bridge/report', { requestId: request.requestId, result: out?.result ?? out })
          }
        } catch (error) {
          await post('/api/app-bridge/report', { requestId: request.requestId, error: error instanceof Error ? error.message : String(error) })
        }
      }
    } catch {
      // 后端尚未起来或短暂抖动：下一轮继续，不把桥接线程停掉。
    } finally {
      inFlight = false
      if (!stopped) timer = window.setTimeout(tick, 200)
    }
  }
  timer = window.setTimeout(tick, 200)
  return () => { stopped = true; if (timer !== null) window.clearTimeout(timer) }
}
