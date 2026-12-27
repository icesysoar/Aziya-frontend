// core-package-approval-policy.ts — REQ-09 审批并发队列（contract-11 纯加法，r20）
// 壳统一持有 pending 队列、并发计数、超时到期与重放原审批请求；
// 事件经 r15 context.emit 推 evox.approval.requested / queued / promoted / resolved / expired / rerequested。
import { randomUUID } from 'node:crypto'

export interface ApprovalRequest {
  slug: string
  sessionId: string
  callId: string
  name: string
  args?: unknown
  summary?: string
  timeoutMs?: number
}

export interface ApprovalEntry {
  id: string
  slug: string
  sessionId: string
  callId: string
  name: string
  args?: unknown
  summary: string
  createdAt: number
  expiresAt: number
}

export interface ApprovalDecision {
  slug: string
  id?: string
  callId?: string
  verdict: 'approved' | 'denied'
  grant?: 'once' | 'same_kind' | 'full_access'
}

export interface ApprovalPolicyApi {
  request: (req: ApprovalRequest) => { id: string; queueCount: number; queueMore: number; position: number; expiresAt: number }
  decide: (dec: ApprovalDecision) => { ok: boolean; queueCount: number; queueMore: number; error?: string }
  expire: (opts: { slug: string; id?: string; callId?: string }) => { ok: boolean; queueCount: number; queueMore: number }
  rerequest: (opts: { slug: string; id?: string; callId?: string }) => { ok: boolean; request?: { id: string; queueCount: number; queueMore: number; position: number; expiresAt: number }; error?: string }
  pending: (opts?: { slug?: string; sessionId?: string }) => Array<ApprovalEntry & { position: number; queueCount: number; queueMore: number }>
  wait: (opts: { slug: string; id: string }) => Promise<'approved' | 'denied' | 'expired' | 'cancelled'>
  cancel: (opts: { slug: string; id?: string; callId?: string }) => void
}

type Waiter = (verdict: 'approved' | 'denied' | 'expired' | 'cancelled') => void

export function createApprovalPolicyApi(
  emit: (event: string, payload?: unknown) => void,
): ApprovalPolicyApi {
  const queues = new Map<string, ApprovalEntry[]>()
  const waiters = new Map<string, Waiter>()
  const expiredEntries = new Map<string, ApprovalEntry>()
  const timers = new Map<string, NodeJS.Timeout>()

  const queueOf = (slug: string): ApprovalEntry[] => {
    const s = String(slug || '')
    let q = queues.get(s)
    if (!q) { q = []; queues.set(s, q) }
    return q
  }
  const snapshot = (slug: string) => {
    const q = queueOf(slug)
    return { queueCount: q.length, queueMore: Math.max(0, q.length - 1) }
  }
  const settle = (id: string, verdict: 'approved' | 'denied' | 'expired' | 'cancelled'): void => {
    const fn = waiters.get(id)
    if (fn) { waiters.delete(id); fn(verdict) }
    const t = timers.get(id)
    if (t) { clearTimeout(t); timers.delete(id) }
  }
  const remove = (slug: string, id: string): boolean => {
    const q = queueOf(slug)
    const i = q.findIndex((e) => e.id === id)
    if (i < 0) return false
    q.splice(i, 1)
    return true
  }
  const promote = (slug: string): void => {
    const q = queueOf(slug)
    if (!q.length) return
    const head = q[0]
    const { queueCount, queueMore } = snapshot(slug)
    emit('evox.approval.promoted', {
      slug, id: head.id, callId: head.callId, name: head.name, summary: head.summary,
      queueCount, queueMore, expiresAt: head.expiresAt,
    })
  }
  const pushRequest = (entry: ApprovalEntry): { id: string; queueCount: number; queueMore: number; position: number; expiresAt: number } => {
    const q = queueOf(entry.slug)
    q.push(entry)
    const { queueCount, queueMore } = snapshot(entry.slug)
    const position = q.length
    const payload = {
      slug: entry.slug, id: entry.id, sessionId: entry.sessionId, callId: entry.callId,
      name: entry.name, args: entry.args ?? null, summary: entry.summary,
      queueCount, queueMore, position, expiresAt: entry.expiresAt,
    }
    emit(position === 1 ? 'evox.approval.requested' : 'evox.approval.queued', payload)
    if (position === 1) {
      const ms = Math.max(100, entry.expiresAt - Date.now())
      const timer = setTimeout(() => {
        timers.delete(entry.id)
        const api = policyApi()
        api.expire({ slug: entry.slug, id: entry.id })
      }, ms)
      timers.set(entry.id, timer)
    }
    return { id: entry.id, queueCount, queueMore, position, expiresAt: entry.expiresAt }
  }
  let apiRef: ApprovalPolicyApi | null = null
  const policyApi = (): ApprovalPolicyApi => {
    if (!apiRef) throw new Error('approvalPolicy 未初始化')
    return apiRef
  }
  const api: ApprovalPolicyApi = {
    request(req) {
      const slug = String(req?.slug || '')
      if (!/^[A-Za-z0-9._-]{1,64}$/.test(slug)) throw new Error('approvalPolicy slug 非法')
      const timeoutMs = Math.min(600_000, Math.max(100, Number(req?.timeoutMs ?? 120_000) || 120_000))
      const entry: ApprovalEntry = {
        id: randomUUID(), slug, sessionId: String(req?.sessionId || ''),
        callId: String(req?.callId || ''), name: String(req?.name || ''),
        args: req?.args, summary: String(req?.summary || req?.name || ''),
        createdAt: Date.now(), expiresAt: Date.now() + timeoutMs,
      }
      return pushRequest(entry)
    },
    decide(dec) {
      const slug = String(dec?.slug || '')
      const q = queueOf(slug)
      const entry = dec?.id
        ? q.find((e) => e.id === String(dec.id))
        : q.find((e) => e.callId === String(dec?.callId || ''))
      if (!entry) return { ok: false, ...snapshot(slug), error: '审批请求不存在或已过期' }
      if (!remove(slug, entry.id)) return { ok: false, ...snapshot(slug), error: '审批请求不存在或已过期' }
      settle(entry.id, dec.verdict === 'approved' ? 'approved' : 'denied')
      const { queueCount, queueMore } = snapshot(slug)
      emit('evox.approval.resolved', {
        slug, id: entry.id, callId: entry.callId, sessionId: entry.sessionId,
        verdict: dec.verdict, grant: dec.grant || 'once', queueCount, queueMore,
      })
      promote(slug)
      return { ok: true, queueCount, queueMore }
    },
    expire(opts) {
      const slug = String(opts?.slug || '')
      const q = queueOf(slug)
      const entry = opts?.id ? q.find((e) => e.id === String(opts.id)) : q.find((e) => e.callId === String(opts?.callId || ''))
      if (!entry) return { ok: false, ...snapshot(slug) }
      remove(slug, entry.id)
      expiredEntries.set(entry.id, entry)
      settle(entry.id, 'expired')
      const { queueCount, queueMore } = snapshot(slug)
      emit('evox.approval.expired', {
        slug, id: entry.id, callId: entry.callId, sessionId: entry.sessionId,
        name: entry.name, summary: entry.summary, queueCount, queueMore,
      })
      promote(slug)
      return { ok: true, queueCount, queueMore }
    },
    rerequest(opts) {
      const slug = String(opts?.slug || '')
      const id = String(opts?.id || '')
      const callId = String(opts?.callId || '')
      const old = expiredEntries.get(id) || [...expiredEntries.values()].find((e) => e.callId === callId && e.slug === slug)
      if (!old) return { ok: false, error: '仅可重放已超时的原审批请求' }
      if (queueOf(slug).some((e) => e.id === old.id || e.callId === old.callId)) {
        return { ok: false, error: '该审批已在队列中' }
      }
      expiredEntries.delete(old.id)
      const replay: ApprovalEntry = { ...old, id: randomUUID(), createdAt: Date.now(), expiresAt: Date.now() + 120_000 }
      const res = pushRequest(replay)
      emit('evox.approval.rerequested', {
        slug, fromId: old.id, id: res.id, callId: old.callId, name: old.name,
        summary: old.summary, queueCount: res.queueCount, queueMore: res.queueMore,
      })
      return { ok: true, request: res }
    },
    pending(opts) {
      const slug = String(opts?.slug || '')
      const q = queueOf(slug).filter((e) => !opts?.sessionId || e.sessionId === String(opts.sessionId))
      const { queueCount, queueMore } = snapshot(slug)
      return q.map((e, i) => ({ ...e, position: i + 1, queueCount, queueMore }))
    },
    wait(opts) {
      const id = String(opts?.id || '')
      return new Promise((resolve) => {
        const q = [...queues.values()].flat()
        if (!q.some((e) => e.id === id) && !expiredEntries.has(id)) { resolve('cancelled'); return }
        waiters.set(id, resolve)
      })
    },
    cancel(opts) {
      const slug = String(opts?.slug || '')
      const q = queueOf(slug)
      const entry = opts?.id ? q.find((e) => e.id === String(opts.id)) : q.find((e) => e.callId === String(opts?.callId || ''))
      if (entry) { remove(slug, entry.id); settle(entry.id, 'cancelled'); promote(slug) }
      for (const [k, v] of expiredEntries) if (v.slug === slug && ((opts?.id && k === String(opts.id)) || (opts?.callId && v.callId === String(opts.callId)))) expiredEntries.delete(k)
    },
  }
  apiRef = api
  return api
}
