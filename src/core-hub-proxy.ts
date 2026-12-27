// core-hub-proxy.ts — REQ-08 Hub / EvoMap / 议会受控网络代理（contract-11 纯加法，r22）
// 端点与主机白名单来自原版 api-routes-exact.txt / api-routes-clean.txt / evox.exe@51257；
// 壳注入鉴权、凭据绝不回传包内（node_secret/apiKey/token 一律剥离），无凭据时如实 401，不伪造。
import { randomUUID } from 'node:crypto'
import { discoverGateway } from './core-evox-gateway.ts'

export interface HubRequest {
  endpoint: string
  method?: 'GET' | 'POST'
  body?: unknown
  timeoutMs?: number
}

export interface HubResult {
  ok: boolean
  status: number
  category?: 'endpoint_not_allowed' | 'host_not_allowed' | 'hub_unauthorized' | 'hub_error' | 'hub_timeout'
  reason?: string
  value?: unknown
  requestId: string
}

export interface HubApi {
  request: (req: HubRequest) => Promise<HubResult>
  capabilities: () => { endpoints: string[]; hosts: string[]; authorized: boolean; kernelAuthorized?: boolean }
}

export const HUB_ENDPOINTS = [
  '/api/evolution/commands/execute',
  '/api/evolution/commands/validate',
  '/api/evolution/events',
  '/api/hub/a2a',
  '/a2a/committee/run',
]

const HUB_HOSTS = ['https://evomap.ai', 'https://staging.evomap.work']
const SENSITIVE = /(node_secret|api_?key|token|authorization|cookie|password)/i

function stripSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSecrets)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE.test(k)) continue
      out[k] = stripSecrets(v)
    }
    return out
  }
  return value
}

function tokenOf(): string | null {
  const raw = String(process.env.EVOX_HUB_TOKEN || process.env.EVOMAP_TOKEN || '').trim()
  return raw || null
}

function targetOf(endpoint: string, originOverride: string | null): string | null {
  if (!HUB_ENDPOINTS.includes(endpoint)) return null
  let origin = originOverride || HUB_HOSTS[0]
  const trustedLocal = String(process.env.EVOX_HUB_TRUST_ORIGIN || '').trim()
  if (originOverride === trustedLocal && trustedLocal) {
    try {
      const u = new URL(trustedLocal)
      if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(u.hostname)) return null
      origin = u.origin
    } catch { return null }
  } else if (originOverride && !HUB_HOSTS.includes(originOverride)) return null
  try {
    const u = new URL(origin + endpoint)
    if (!['http:', 'https:'].includes(u.protocol)) return null
    return u.href
  } catch { return null }
}

export function createHubApi(
  emit?: (event: string, payload?: unknown) => void,
): HubApi {
  const audit = (requestId: string, endpoint: string, status: string): void => {
    try { emit?.('evox.hub.request', { requestId, endpoint, status }) } catch { /* 审计失败不影响主链路 */ }
  }
  return {
    capabilities: () => ({
      endpoints: [...HUB_ENDPOINTS],
      hosts: [...HUB_HOSTS],
      authorized: Boolean(tokenOf() || discoverGateway()?.token),
      kernelAuthorized: Boolean(discoverGateway()?.token),
    }),
    async request(req) {
      const requestId = randomUUID()
      const endpoint = String(req?.endpoint || '')
      const method = String(req?.method || 'POST')
      if (!HUB_ENDPOINTS.includes(endpoint)) {
        audit(requestId, endpoint, 'endpoint_not_allowed')
        return { ok: false, status: 403, category: 'endpoint_not_allowed', reason: 'Hub 端点不在原版白名单内', requestId }
      }
      // 已发现原版受管内核且未显式指定远端 Hub 时：由壳持内核令牌代理到原版内核，
      // 复用其已登录的 EvoMap 凭据，凭据不出壳、不落包（R4）。
      const gw = discoverGateway()
      const origin = process.env.EVOX_HUB_ORIGIN?.trim() || null
      const useKernel = !origin && Boolean(gw?.token)
      let url: string | null = null
      if (useKernel && gw) {
        try {
          const u = new URL(gw.origin + endpoint)
          if (['http:', 'https:'].includes(u.protocol) && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) url = u.href
        } catch { url = null }
      }
      if (!url) url = targetOf(endpoint, origin)
      if (!url) {
        audit(requestId, endpoint, 'host_not_allowed')
        return { ok: false, status: 403, category: 'host_not_allowed', reason: 'Hub 目标主机不在白名单内', requestId }
      }
      const token = useKernel ? gw?.token || null : tokenOf()
      if (!token) {
        audit(requestId, endpoint, 'hub_unauthorized')
        return { ok: false, status: 401, category: 'hub_unauthorized', reason: '壳未持有 Hub 凭据；节点包不得保存或代填凭据', requestId }
      }
      const timeoutMs = Math.min(30_000, Math.max(500, Number(req?.timeoutMs ?? 10_000) || 10_000))
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), timeoutMs)
      try {
        const resp = await fetch(url, {
          method, signal: ctrl.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          ...(method === 'POST' ? { body: JSON.stringify(stripSecrets(req?.body ?? {})) } : {}),
        })
        const raw = await resp.json().catch(() => null)
        const value = stripSecrets(raw)
        audit(requestId, endpoint, `http_${resp.status}`)
        return { ok: resp.ok, status: resp.status, value, category: resp.ok ? undefined : 'hub_error', requestId }
      } catch (err: any) {
        const timedOut = ctrl.signal.aborted
        audit(requestId, endpoint, timedOut ? 'hub_timeout' : 'hub_error')
        return { ok: false, status: timedOut ? 504 : 502, category: timedOut ? 'hub_timeout' : 'hub_error', reason: String(err?.message || err), requestId }
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
