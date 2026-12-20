/**
 * web-model-bridge.ts — 网页模型 ⇄ 群聊 的信箱（后端内存，活着的网页窗来取件）
 * ============================================================================
 * 方向：群聊 ticker 要某位网页成员发言 → 在这里排一件 job 并等回信；
 *       内置浏览器的网页窗每 ~1s 来 `next` 取件 → 注入网页 → 回收文字 → `reply`。
 * 为什么不做成后端直连 CDP：网页窗自己就有 webview 句柄，轮询最简单、也不越过
 * 壳内浏览器的权限边界（这里不新开监听口，复用后端那把 Bearer token）。
 * 一个平台同一时刻只允许一件在途（上一件没回信前不发下一件，避免网页里两条消息打架）。
 */
import { webModelPlatform } from './net-web-model-adapters.ts'
export interface WebModelRegistration {
  id: string
  platform: string
  label: string
  icon: string
  url: string
  wcId: number
  at: number
}

export interface WebModelJob {
  jobId: string
  modelId: string
  text: string
  channel: string
  proactive: boolean
  at: number
}

const registry = new Map<string, WebModelRegistration>()
/** 打开了但暂时用不了的 AI 页面（登录页 / 没输入框）：给群设置一句可读的原因，别让人对着空列表猜 */
const hints = new Map<string, { platform: string; label: string; url: string; reason: string; at: number }>()
const queues = new Map<string, WebModelJob[]>()
const inflight = new Map<string, string>()
const pending = new Map<string, {
  modelId: string
  resolve: (text: string) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}>()
let detectAt = 0
let seq = 0

export function webModelAgentId(platform: string): string {
  return `web-${String(platform || '').trim()}`
}
export function webModelPlatformOfAgentId(id: string): string {
  return String(id || '').startsWith('web-') ? String(id).slice(4) : ''
}

export function registerWebModel(input: { platform?: unknown; label?: unknown; icon?: unknown; url?: unknown; wcId?: unknown }): WebModelRegistration | null {
  const platform = String(input?.platform || '').trim()
  const p = webModelPlatform(platform)
  if (!p) return null
  const reg: WebModelRegistration = {
    id: webModelAgentId(platform),
    platform,
    label: String(input?.label || p.label),
    icon: String(input?.icon || p.icon),
    url: String(input?.url || ''),
    wcId: Number(input?.wcId) || 0,
    at: Date.now(),
  }
  registry.set(reg.id, reg)
  hints.delete(platform)
  return reg
}

export function reportWebModelHint(input: { platform?: unknown; label?: unknown; url?: unknown; reason?: unknown }): void {
  const platform = String(input?.platform || '').trim()
  const p = webModelPlatform(platform)
  if (!p) return
  hints.set(platform, {
    platform,
    label: String(input?.label || p.label),
    url: String(input?.url || ''),
    reason: String(input?.reason || 'no_input'),
    at: Date.now(),
  })
}

export function listWebModelHints(maxAgeMs = 120_000): Array<{ platform: string; label: string; url: string; reason: string; at: number }> {
  const now = Date.now()
  return [...hints.values()].filter((h) => now - h.at < maxAgeMs)
}

export function unregisterWebModel(id: string): boolean {
  const hit = registry.delete(id)
  if (hit) {
    // 页面没了：在途的那件如实失败，别让 ticker 等满超时
    const jobId = inflight.get(id)
    inflight.delete(id)
    queues.delete(id)
    if (jobId) failPending(jobId, '网页已关闭或跳走')
  }
  return hit
}

export function listWebModels(): Array<WebModelRegistration & { online: boolean; inFlight: boolean }> {
  const now = Date.now()
  return [...registry.values()]
    .sort((a, b) => a.platform.localeCompare(b.platform))
    .map((r) => ({ ...r, online: now - r.at < 30_000, inFlight: inflight.has(r.id) }))
}

export function webModelRegistration(id: string): WebModelRegistration | null {
  return registry.get(String(id || '')) || null
}

export function requestWebModelDetect(): number {
  detectAt = Date.now()
  return detectAt
}
export function webModelDetectAt(): number {
  return detectAt
}

/** 网页窗来取件：同一平台只发一件，取走即视为在途 */
export function nextWebModelJob(id: string): WebModelJob | null {
  const hit = registry.get(String(id || ''))
  if (!hit) return null
  hit.at = Date.now()
  if (inflight.has(hit.id)) return null
  const q = queues.get(hit.id)
  const job = q && q.shift()
  if (!job) return null
  inflight.set(hit.id, job.jobId)
  return job
}

/** 网页窗回信；text 为空且有 error 时按失败结束 */
export function replyWebModel(id: string, jobId: string, text: unknown, error?: unknown): boolean {
  const key = String(id || '')
  const jid = String(jobId || '')
  if (inflight.get(key) === jid) inflight.delete(key)
  const err = String(error || '').trim()
  const body = String(text || '').trim()
  if (err || !body) {
    failPending(jid, err || '网页模型没有产出文字')
    return false
  }
  const p = pending.get(jid)
  if (!p) return false
  pending.delete(jid)
  clearTimeout(p.timer)
  p.resolve(body)
  return true
}

function failPending(jobId: string, reason: string): void {
  const p = pending.get(jobId)
  if (!p) return
  pending.delete(jobId)
  clearTimeout(p.timer)
  p.reject(new Error(reason))
}

/**
 * 群聊 ticker 的取答口：把这句话交给网页模型，等它的文字回复。
 * 未打开 / 超时 / 页面报错都会 reject，由调用方如实写成降级气泡。
 */
export function askWebModel(modelId: string, text: string, opts: { channel?: string; proactive?: boolean; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<string> {
  const id = String(modelId || '')
  if (!registry.has(id)) {
    return Promise.reject(new Error('网页模型不在线：请在内置 AI 浏览器里打开它'))
  }
  const job: WebModelJob = {
    jobId: `wm_${Date.now().toString(36)}_${++seq}`,
    modelId: id,
    text: String(text || ''),
    channel: String(opts.channel || ''),
    proactive: !!opts.proactive,
    at: Date.now(),
  }
  if (opts.signal?.aborted) return Promise.reject(new Error('aborted'))
  const q = queues.get(id) || []
  q.push(job)
  queues.set(id, q)
  const timeoutMs = Math.max(10_000, Number(opts.timeoutMs) || 150_000)
  return new Promise<string>((resolve, reject) => {
    const cleanupAbort = () => { opts.signal?.removeEventListener('abort', onAbort) }
    const onAbort = () => {
      // 这一轮被新消息掐断：把还没被网页取走的件直接撤掉（取走了也让它作废），
      // 否则网页会照着上一轮的旧上下文再答一遍，群里出现两条重复发言。
      const qq = queues.get(id)
      if (qq) {
        const at = qq.findIndex((x) => x.jobId === job.jobId)
        if (at >= 0) qq.splice(at, 1)
      }
      if (inflight.get(id) === job.jobId) inflight.delete(id)
      cleanupAbort()
      failPending(job.jobId, 'aborted')
    }
    const timer = setTimeout(() => {
      if (inflight.get(id) === job.jobId) inflight.delete(id)
      cleanupAbort()
      failPending(job.jobId, `网页模型超时（${Math.round(timeoutMs / 1000)}s 内没有回复）`)
    }, timeoutMs)
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    pending.set(job.jobId, {
      modelId: id,
      resolve: (text) => { cleanupAbort(); resolve(text) },
      reject: (err) => { cleanupAbort(); reject(err) },
      timer,
    })
  })
}

/** 测试/现场排查用：当前在途与排队读数（不暴露正文） */
export function webModelBridgeStats(): { queued: number; inflight: number; models: number; detectAt: number } {
  let queued = 0
  for (const q of queues.values()) queued += q.length
  return { queued, inflight: inflight.size, models: registry.size, detectAt }
}
