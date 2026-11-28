/**
 * bridge-api.ts — 社交平台那几张口的前端调用（面板节点与设置区块共读这一处）
 * ============================================================================
 * 只搬请求，不搬判据：凭据有没有、能不能发媒体、群聊算不算客人，全在服务端
 * `mock/bridge-store.ts` 与 `lib/bridge/capabilities.ts` 现算，这里只负责发出去与收回来的形状。
 * 面板左栏读会话表（含已答过的），未读数由节点那条 `receive` 口负责而且恒带 ack:'no'。
 */
import { getHttpBase, authHeaders } from '../../../src/core-connection-config.ts'
export interface PlatformRow {
  platform: string
  label: string
  implemented: boolean
  enabled: boolean
  owner: string
  page: string
  credentialKeys: string[]
  credentialHints: Record<string, string>
  status: { platform: string; state: string; detail: string; at: number }
  media: { inputModes: string[]; kinds: string[]; requiresReplyContext: boolean } | null
  receipt: unknown
  streaming: unknown
  richStreaming: unknown
}

/** 收件那一格的本体：字段名照服务端 `bridge-store.ts` 的 InboundMessage 逐字取（猜一个就是空一列） */
export interface InboxRow {
  id: string
  platform: string
  sessionKey: string
  chatId: string
  chatType: string
  isGroup: boolean
  userId: string
  senderName: string
  text: string
  receivedAt: number
  consumedBy?: string
}

async function call(path: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const init: RequestInit = body
    ? { method: 'POST', headers: { ...authHeaders(), 'content-type': 'application/json' }, body: JSON.stringify(body) }
    : { headers: authHeaders() }
  const r = await fetch(`${getHttpBase()}${path}`, init)
  const j = (await r.json().catch(() => null)) as (Record<string, unknown> & { error?: string }) | null
  if (!r.ok || j?.ok === false) throw new Error(String(j?.error || `HTTP ${r.status}`))
  return j || {}
}

export function listPlatforms(): Promise<PlatformRow[]> {
  return call('/api/bridge/platforms').then((j) => (Array.isArray(j.platforms) ? j.platforms as PlatformRow[] : []))
}

export function savePlatformConfig(platform: string, patch: { enabled?: boolean; owner?: string; page?: string; credentials?: Record<string, string> }): Promise<Record<string, unknown>> {
  return call('/api/bridge/config', { platform, ...patch })
}

export function wechatQrcode(): Promise<{ qrcodeId: string; qrText: string; qrcodeUrl: string; note?: string }> {
  // 必须带一个 body 才是 POST：这两条路由是 POST-only，空 call ⇒ GET ⇒ 「不认识的路由」（用户截图抓到过）
  return call('/api/bridge/wechat/qrcode', {}) as Promise<{ qrcodeId: string; qrText: string; qrcodeUrl: string; note?: string }>
}

export function wechatQrcodeStatus(qrcodeId: string): Promise<{ status: string; error?: string }> {
  return call('/api/bridge/wechat/qrcode-status', { qrcodeId }) as Promise<{ status: string; error?: string }>
}

// ── 媒体外发 origin（2026-10-24 吸收收尾）：媒体链接的拼接 origin，全局一格不分平台 ──

export function getMediaOrigin(): Promise<string> {
  return call('/api/bridge/media-origin').then((j) => String(j.origin || ''))
}

/** origin 校验在后端（normalizePublicOrigin）；拒绝时 throw 带原因 */
export function saveMediaOrigin(origin: string): Promise<string> {
  return call('/api/bridge/media-origin', { origin }).then((j) => String(j.origin || ''))
}

/** 状态点那一格的措辞：四档各说各的事，不合成一句「正常」 */
export function stateLine(p: PlatformRow): { tone: 'ok' | 'off' | 'warn' | 'none'; text: string } {
  if (!p.implemented) return { tone: 'none', text: `本仓还没接${p.label}这一家（适配器没写，配置存了也不会连）` }
  if (p.status.state === 'connected') return { tone: 'ok', text: `已连接${p.status.detail ? ` · ${p.status.detail}` : ''}` }
  if (!p.enabled) return { tone: 'off', text: `尚未启用${p.label}` }
  if (!p.credentialKeys.length) return { tone: 'warn', text: `尚未配置${p.label}` }
  return { tone: 'warn', text: p.status.detail || '已配置，但通道没连上' }
}
