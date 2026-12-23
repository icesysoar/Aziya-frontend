/**
 * sys-lark-bridge.ts —— 壳侧飞书（Lark）连接桥（P1-11）。
 * ============================================================================
 * 包侧只能经 ctx.integrations.lark 拿业务数据（R3：不存 token、不拼外部 URL）。
 * 本模块在壳主进程里持有凭据与 token 缓存，凭证来源优先级：
 *   ① 环境变量 LARK_APP_ID / LARK_APP_SECRET / LARK_USER_ACCESS_TOKEN / LARK_FOLDER_TOKEN；
 *   ② `<隐私根>/settings/lark.json`（{ appId, appSecret, userAccessToken, refreshToken, folderToken }）。
 * 未配置时所有查询如实失败/返回空，不伪造已授权。真实 API 调用只在拿到 tenant/user token 后发生。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const LARK_API = 'https://open.feishu.cn/open-apis'

export interface LarkConfig {
  appId: string
  appSecret: string
  userAccessToken: string
  refreshToken: string
  folderToken: string
  expiresAt: number
  docsAuthorized?: boolean
  contactsAuthorized?: boolean
  source: string
}

export function readLarkConfig(): LarkConfig {
  const env = {
    appId: String(process.env.LARK_APP_ID || '').trim(),
    appSecret: String(process.env.LARK_APP_SECRET || '').trim(),
    userAccessToken: String(process.env.LARK_USER_ACCESS_TOKEN || '').trim(),
    refreshToken: String(process.env.LARK_REFRESH_TOKEN || '').trim(),
    folderToken: String(process.env.LARK_FOLDER_TOKEN || '').trim(),
    expiresAt: Number(process.env.LARK_TOKEN_EXPIRES_AT) || 0,
    source: 'env',
  }
  if (env.appId || env.appSecret || env.userAccessToken) return { ...env, docsAuthorized: undefined, contactsAuthorized: undefined }

  const settingsDir = path.join(process.env.AZIYA_PRIVATE_ROOT || path.join(os.homedir(), '.aziya'), 'settings')
  const file = path.join(settingsDir, 'lark.json')
  try {
    if (!fs.existsSync(file)) return { ...env, source: '' }
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
    return {
      appId: String(raw.appId || raw.app_id || '').trim(),
      appSecret: String(raw.appSecret || raw.app_secret || '').trim(),
      userAccessToken: String(raw.userAccessToken || raw.user_access_token || '').trim(),
      refreshToken: String(raw.refreshToken || raw.refresh_token || '').trim(),
      folderToken: String(raw.folderToken || raw.folder_token || '').trim(),
      expiresAt: Number(raw.expiresAt || raw.expires_at) || 0,
      docsAuthorized: raw.docsAuthorized === true || raw.docs_authorized === true,
      contactsAuthorized: raw.contactsAuthorized === true || raw.contacts_authorized === true,
      source: file,
    }
  } catch {
    return { ...env, source: '' }
  }
}

interface CachedToken { token: string; until: number }
let tokenCache: CachedToken | null = null

function hasAppCreds(cfg: LarkConfig): boolean { return !!(cfg.appId && cfg.appSecret) }
function hasUserToken(cfg: LarkConfig): boolean {
  return !!cfg.userAccessToken && (!cfg.expiresAt || cfg.expiresAt > Date.now())
}

async function fetchTenantToken(cfg: LarkConfig): Promise<{ ok: boolean; token?: string; reason?: string }> {
  if (!hasAppCreds(cfg)) return { ok: false, reason: '未配置飞书应用凭据（LARK_APP_ID / LARK_APP_SECRET 或 settings/lark.json）' }
  try {
    const res = await fetch(`${LARK_API}/auth/v3/tenant_access_token/internal`, {
      method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ app_id: cfg.appId, app_secret: cfg.appSecret }),
      signal: AbortSignal.timeout?.(10_000),
    })
    const data = await res.json() as { code?: number; msg?: string; tenant_access_token?: string; expire?: number }
    if (!res.ok || data.code !== 0 || !data.tenant_access_token) {
      return { ok: false, reason: `飞书应用鉴权失败：${data.msg || `HTTP ${res.status}`}（code=${data.code ?? res.status}）` }
    }
    const ttl = Math.max(60, Number(data.expire) || 7200)
    tokenCache = { token: data.tenant_access_token, until: Date.now() + Math.max(0, ttl - 300) * 1000 }
    return { ok: true, token: data.tenant_access_token }
  } catch (e) {
    return { ok: false, reason: `飞书鉴权请求失败：${e instanceof Error ? e.message : String(e)}` }
  }
}

async function obtainToken(force = false): Promise<{ ok: boolean; token?: string; reason?: string }> {
  const cfg = readLarkConfig()
  if (hasUserToken(cfg)) return { ok: true, token: cfg.userAccessToken }
  if (!force && tokenCache && tokenCache.until > Date.now()) return { ok: true, token: tokenCache.token }
  return fetchTenantToken(cfg)
}

export async function larkStatus(): Promise<{ configured: boolean; docsAuthorized: boolean; contactsAuthorized: boolean; source: string; reason?: string }> {
  const cfg = readLarkConfig()
  const configured = hasAppCreds(cfg) || hasUserToken(cfg)
  const tokenReady = hasUserToken(cfg) || !!(tokenCache && tokenCache.until > Date.now())
  // 明确写了分项授权位时以盘上为准；否则拿到 token 才认为可查，未配置时如实未授权
  const docsAuthorized = cfg.docsAuthorized !== undefined ? cfg.docsAuthorized && configured : tokenReady
  const contactsAuthorized = cfg.contactsAuthorized !== undefined ? cfg.contactsAuthorized && configured : tokenReady
  return {
    configured, docsAuthorized, contactsAuthorized, source: cfg.source,
    ...(configured ? {} : { reason: '当前 Aziya 壳未配置飞书应用凭据（LARK_APP_ID / LARK_APP_SECRET 或 settings/lark.json）' }),
  }
}

export async function larkAuthorize(_scope: 'docs' | 'contacts'): Promise<{ ok: boolean; reason?: string }> {
  const r = await obtainToken(true)
  return r.ok ? { ok: true } : { ok: false, reason: r.reason }
}

async function larkGet<T = Record<string, unknown>>(pathname: string, token: string, query?: Record<string, string>): Promise<T> {
  const qs = query ? `?${new URLSearchParams(query).toString()}` : ''
  const res = await fetch(`${LARK_API}${pathname}${qs}`, {
    method: 'GET', headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout?.(15_000),
  })
  const data = await res.json() as { code?: number; msg?: string } & Record<string, unknown>
  if (!res.ok || (typeof data.code === 'number' && data.code !== 0)) {
    throw new Error(`飞书接口失败：${data.msg || `HTTP ${res.status}`}（${pathname}，code=${data.code ?? res.status}）`)
  }
  return data as T
}

export async function larkListDocs(opts?: { query?: string; limit?: number }): Promise<Array<{ id: string; title: string; url?: string; token?: string }>> {
  const t = await obtainToken()
  if (!t.ok || !t.token) throw new Error(t.reason || '飞书未授权')
  const cfg = readLarkConfig()
  const limit = Math.min(50, Math.max(1, Number(opts?.limit) || 20))
  const data = await larkGet<{ data?: { files?: Array<Record<string, unknown>> } }>('/drive/v1/files', t.token, {
    page_size: String(Math.min(50, Math.max(limit * 2, limit))),
    ...(cfg.folderToken ? { folder_token: cfg.folderToken } : {}),
  })
  const files = Array.isArray(data.data?.files) ? data.data!.files! : []
  const query = String(opts?.query || '').trim().toLowerCase()
  return files
    .map((f) => ({
      id: String(f.token || f.file_token || ''),
      title: String(f.name || f.title || ''),
      url: f.url ? String(f.url) : undefined,
      token: f.token ? String(f.token) : undefined,
    }))
    .filter((f) => f.id && (!query || f.title.toLowerCase().includes(query)))
    .slice(0, limit)
}

export async function larkListContacts(opts?: { query?: string; limit?: number }): Promise<Array<{ id: string; name: string; dept?: string }>> {
  const t = await obtainToken()
  if (!t.ok || !t.token) throw new Error(t.reason || '飞书未授权')
  const limit = Math.min(50, Math.max(1, Number(opts?.limit) || 20))
  const data = await larkGet<{ data?: { users?: Array<Record<string, unknown>> } }>('/search/v1/user', t.token, {
    query: String(opts?.query || ''), page_size: String(limit),
  })
  const users = Array.isArray(data.data?.users) ? data.data!.users! : []
  return users.map((u) => ({
    id: String(u.open_id || u.user_id || (Array.isArray(u.user_id_list) ? u.user_id_list[0] : '') || ''),
    name: String(u.name || ''),
    dept: Array.isArray(u.department_ids) ? String(u.department_ids[0] || '') : undefined,
  })).filter((u) => u.id && u.name).slice(0, limit)
}

export async function larkFetchDoc(id: string): Promise<{ id: string; title: string; content: string }> {
  const token = String(id || '').trim()
  if (!token) throw new Error('fetchDoc 需要飞书文档 token')
  const t = await obtainToken()
  if (!t.ok || !t.token) throw new Error(t.reason || '飞书未授权')
  const data = await larkGet<{ data?: { content?: string; title?: string } }>(`/docx/v1/documents/${encodeURIComponent(token)}/raw_content`, t.token)
  return { id: token, title: String(data.data?.title || ''), content: String(data.data?.content || '') }
}

/** 测试用：清空 token 缓存 */
export function __resetLarkCacheForTest(): void { tokenCache = null }
