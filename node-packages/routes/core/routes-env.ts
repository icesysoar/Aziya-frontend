interface EnvRouteContext {
  method: string
  path: string
  q: URLSearchParams
  res: unknown
  send: (res: unknown, code: number, obj: unknown) => void
  contextLimitOf?: (model: string, providerId?: string) => Promise<number>
  contextLimitForCrop?: (model: string, providerId?: string) => Promise<number>
}

export function handleEnvRoutes(ctx: EnvRouteContext): boolean {
  const { method, path, q, res, send } = ctx
  if (method !== 'GET' || path !== '/api/env/context-limit') return false
  const model = String(q.get('model') || '').trim()
  const provider = String(q.get('provider') || '').trim() || undefined
  if (!model) {
    send(res, 200, { ok: false, error: '要带 model' })
    return true
  }
  const ask = q.get('for') === 'crop' ? ctx.contextLimitForCrop : ctx.contextLimitOf
  if (typeof ask !== 'function') {
    send(res, 200, { ok: false, error: '后端没接上分母判据' })
    return true
  }
  void ask(model, provider).then(
    (limit) => send(res, 200, { ok: true, limit }),
    (error: unknown) => send(res, 200, { ok: false, error: error instanceof Error ? error.message : String(error) }),
  )
  return true
}
