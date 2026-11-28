/**
 * bridge-store.ts — 平台接入的落盘那一层（配置、收件箱、连接状态、微信 context_token）
 * ============================================================================
 * 全部住 `<隐私根>/bridge/`：配置是人调出来的（要跟着装机器走），收件箱是运行数据（可以清），
 * 两类各一个文件，不混写。参照物那侧同一族东西住在 `agent.sessionDir/bridge/` 与
 * `config.bridge[platform]`（`bridge-manager.ts:183/352/409` 现读），我们按本仓的两根制落到隐私根。
 * 写盘一律 tmp→rename：收件箱是被 ticker 与界面同时读的，半截文件比丢一条更糟。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import crypto from 'node:crypto'
import { PRIVATE_ROOT } from '../../../src/core-runtime-data.ts'
import { KNOWN_PLATFORMS, isBridgeOwner } from '../../session/core/session-key.ts'
export const BRIDGE_ROOT = pathMod.join(PRIVATE_ROOT, 'bridge')
const CONFIG_FILE = pathMod.join(BRIDGE_ROOT, 'config.json')
const INBOX_FILE = pathMod.join(BRIDGE_ROOT, 'inbox.jsonl')
const WECHAT_DIR = pathMod.join(BRIDGE_ROOT, 'wechat')

/** 收件箱上限：超过就修剪到末 300 条（与调度域那本 runs 历史同一口径，别再立一把尺） */
const INBOX_MAX = 500
const INBOX_KEEP = 300

export interface PlatformConfig {
  enabled: boolean
  /** 各家的凭据：微信 = botToken/baseUrl/userId；飞书 = appId/appSecret/region；钉钉四件套；QQ = appID/appSecret */
  credentials: Record<string, string>
  /** 主人是谁（外部发消息进来的那一位）；微信不适用（dm 即主人，判据在 session-key.ts） */
  owner: string
  /** 这个平台的入站消息要叫醒哪张画布页；空 = 只进收件箱不自动跑图 */
  page: string
}

export interface InboundMessage {
  id: string
  platform: string
  sessionKey: string
  chatId: string
  chatType: string
  isGroup: boolean
  userId: string
  senderName: string
  text: string
  attachments: Array<{ type: string; url?: string; filename?: string; mimeType?: string; size?: number; /* 平台侧的凭据键（飞书的 image_key/file_key）：将来要下载时拿它去打平台 API */ ref?: string }>
  receivedAt: number
  /** 被哪一次运行消费掉了（读数用；没有就是还排在队里） */
  consumedBy?: string
}

export interface PlatformStatus {
  platform: string
  state: 'off' | 'connecting' | 'connected' | 'error'
  detail: string
  at: number
}

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}

function atomicWrite(file: string, text: string): void {
  ensureDir(pathMod.dirname(file))
  const tmp = `${file}.tmp.${process.pid}`
  fs.writeFileSync(tmp, text)
  fs.renameSync(tmp, file)
}

function emptyConfig(): Record<string, PlatformConfig> {
  const out: Record<string, PlatformConfig> = {}
  for (const p of KNOWN_PLATFORMS) out[p] = { enabled: false, credentials: {}, owner: '', page: '' }
  return out
}

export function loadConfig(): Record<string, PlatformConfig> {
  const base = emptyConfig()
  let raw: unknown = null
  try {
    if (fs.existsSync(CONFIG_FILE)) raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))
  } catch { raw = null }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base
  for (const [p, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue
    const t = v as Record<string, unknown>
    base[p] = {
      enabled: t.enabled === true,
      credentials: t.credentials && typeof t.credentials === 'object' ? (t.credentials as Record<string, string>) : {},
      owner: String(t.owner || ''),
      page: String(t.page || ''),
    }
  }
  return base
}

function saveConfig(cfg: Record<string, PlatformConfig>): void {
  atomicWrite(CONFIG_FILE, JSON.stringify(cfg, null, 2))
}

// ── 媒体外发 origin（2026-10-24 吸收收尾）─────────────────────────────────
// 落自己的小档（bridge/media-origin.json），不塞 config.json —— 那份的形状是「平台→配置」映射，
// 顶层键塞格会让 loadConfig 的逐平台遍历多出一个假平台。裁决判据在 lib/media-token.ts。
const MEDIA_ORIGIN_FILE = pathMod.join(BRIDGE_ROOT, 'media-origin.json')

export function getMediaOrigin(): string {
  try {
    const raw = JSON.parse(fs.readFileSync(MEDIA_ORIGIN_FILE, 'utf8'))
    return String(raw?.origin || '')
  } catch { return '' }
}

/** 只存归一后的值；空串 = 清掉（回到相对路径现状）。校验由调用方（路由/前端）走 normalizePublicOrigin */
export function setMediaOrigin(origin: string): void {
  atomicWrite(MEDIA_ORIGIN_FILE, JSON.stringify({ origin: String(origin || '') }, null, 2))
}

/** 只改点名的那几格：凭据是一格一格填的，整份覆盖会把别人刚填的那格洗掉 */
export function patchPlatform(platform: string, patch: Partial<PlatformConfig>): PlatformConfig {
  const cfg = loadConfig()
  if (!cfg[platform]) throw new Error(`没有这个平台：${platform}（已知：${KNOWN_PLATFORMS.join(' / ')}）`)
  const cur = cfg[platform]
  cfg[platform] = {
    enabled: patch.enabled === undefined ? cur.enabled : !!patch.enabled,
    credentials: { ...cur.credentials, ...(patch.credentials || {}) },
    owner: patch.owner === undefined ? cur.owner : patch.owner,
    page: patch.page === undefined ? cur.page : patch.page,
  }
  saveConfig(cfg)
  return cfg[platform]
}

/** 凭据只出**指纹**，不出原文：设置界面要能证明「填过了」，又不能把 token 摊在日志与响应里 */
function credentialFingerprint(value: string): string {
  const v = String(value || '')
  if (!v) return ''
  return crypto.createHash('sha256').update(v).digest('hex').slice(0, 8)
}

/** 交出去的那一份**只有指纹**：`...c` 那种顺手展开会把凭据原文一起带上（锁里现抓到过一次） */
export interface RedactedPlatform {
  enabled: boolean
  owner: string
  page: string
  credentialKeys: string[]
  credentialHints: Record<string, string>
}

export function redactedConfig(): Record<string, RedactedPlatform> {
  const out: Record<string, RedactedPlatform> = {}
  for (const [p, c] of Object.entries(loadConfig())) {
    const hints: Record<string, string> = {}
    for (const [k, v] of Object.entries(c.credentials || {})) hints[k] = credentialFingerprint(String(v))
    // 一格一格挑着写，不 ...c：凭据原文一旦进了响应，日志、界面与跨窗同步都会各留一份
    out[p] = { enabled: c.enabled, owner: c.owner, page: c.page, credentialKeys: Object.keys(c.credentials || {}), credentialHints: hints }
  }
  return out
}

// ─── 收件箱 ──────────────────────────────────────────────────────────────────
export function appendInbound(msg: Omit<InboundMessage, 'id' | 'receivedAt'> & { id?: string; receivedAt?: number }): InboundMessage {
  const full: InboundMessage = {
    id: msg.id || `bm-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    receivedAt: msg.receivedAt || Date.now(),
    ...msg,
  } as InboundMessage
  ensureDir(BRIDGE_ROOT)
  let lines = fs.existsSync(INBOX_FILE) ? fs.readFileSync(INBOX_FILE, 'utf8').split('\n').filter(Boolean) : []
  lines.push(JSON.stringify(full))
  if (lines.length > INBOX_MAX) lines = lines.slice(-INBOX_KEEP)
  atomicWrite(INBOX_FILE, lines.join('\n') + '\n')
  return full
}

function readInbox(): InboundMessage[] {
  if (!fs.existsSync(INBOX_FILE)) return []
  return fs.readFileSync(INBOX_FILE, 'utf8').split('\n').filter(Boolean)
    .map((l) => { try { return JSON.parse(l) as InboundMessage } catch { return null } })
    .filter((m): m is InboundMessage => !!m && !!m.id)
}

/**
 * 取最近 N 条（可按平台与会话键筛）。`unconsumedOnly=true` 只要还没被消费的那些 ——
 * 「接收消息」那颗节点默认只认未消费的，否则同一句话会被下一轮图再答一次（参照物靠
 * 会话游标做这件事，我们用一条 consumedBy 记录做同一件事，落盘形状更简单也读得回来）。
 */
export function listInbound(opts: { platform?: string, sessionKey?: string, limit?: number, unconsumedOnly?: boolean } = {}): InboundMessage[] {
  const lim = Math.max(1, Number(opts.limit) || 20)
  const all = readInbox()
    .filter((m) => !opts.platform || m.platform === opts.platform)
    .filter((m) => !opts.sessionKey || m.sessionKey === opts.sessionKey)
    .filter((m) => !opts.unconsumedOnly || !m.consumedBy)
    .slice(-lim)
    .reverse()
  return all
}

/**
 * 会话表：收件箱按 sessionKey 折成「联系人」（**含已消费的**）。
 * 为什么不用「未读收件箱」当联系人表：答过的会话会从列表里消失，面板就变成
 * 「登录成功、上面空空」——参照物那两栏的左边读的也是会话，不是未读。
 */
export interface BridgeSession {
  sessionKey: string
  chatId: string
  chatType: string
  isGroup: boolean
  name: string
  lastBody: string
  lastActive: number
  count: number
  /** 这条会话是不是机主本人（微信 dm 恒真；判据 session-key.ts isBridgeOwner）——
   *  面板对机主会话显示「我」的身份（设置·我的 那份名字与头像），不拿 wxid 当人名（2026-10-25 对齐参照物） */
  isOwner: boolean
}
export function listSessions(platform: string, limit = 200): BridgeSession[] {
  const owner = loadConfig()[platform]?.owner || ''
  const rows = readInbox().filter((m) => m.platform === platform)
  const map = new Map<string, BridgeSession>()
  for (const m of rows) {
    const hit = map.get(m.sessionKey)
    if (hit) {
      hit.count += 1
      if (m.receivedAt >= hit.lastActive) {
        hit.lastActive = m.receivedAt
        hit.lastBody = m.text
        hit.name = m.senderName || hit.name
      }
    } else {
      map.set(m.sessionKey, {
        sessionKey: m.sessionKey, chatId: m.chatId, chatType: m.chatType, isGroup: m.isGroup,
        name: m.senderName || m.chatId, lastBody: m.text, lastActive: m.receivedAt, count: 1,
        isOwner: isBridgeOwner({ platform: m.platform, chatType: m.chatType as 'dm' | 'group', userId: m.userId, owner }),
      })
    }
  }
  return [...map.values()].sort((a, b) => b.lastActive - a.lastActive).slice(0, limit)
}

/** 某个会话最近的消息（含已消费）：面板右边那一栏读它 */
export function listMessages(sessionKey: string, limit = 50): InboundMessage[] {
  if (!sessionKey) return []
  return readInbox()
    .filter((m) => m.sessionKey === sessionKey)
    .slice(-Math.max(1, limit))
}
/** 标记为已消费（不删行：删了就读不出「这句话是谁答掉的」） */
export function markInboundConsumed(ids: string[], by: string): number {
  if (!ids.length) return 0
  const set = new Set(ids)
  const all = readInbox()
  let n = 0
  const next = all.map((m) => {
    if (!set.has(m.id) || m.consumedBy) return m
    n++
    return { ...m, consumedBy: by }
  })
  atomicWrite(INBOX_FILE, next.map((m) => JSON.stringify(m)).join('\n') + '\n')
  return n
}

export function clearInbox(platform?: string): number {
  const all = readInbox()
  const keep = platform ? all.filter((m) => m.platform !== platform) : []
  atomicWrite(INBOX_FILE, keep.length ? keep.map((m) => JSON.stringify(m)).join('\n') + '\n' : '')
  return all.length - keep.length
}

// ─── 连接状态（进程内一份，落盘只留最后一次）──────────────────────────────────
const statuses = new Map<string, PlatformStatus>()

export function reportStatus(platform: string, state: PlatformStatus['state'], detail = ''): PlatformStatus {
  const s = { platform, state, detail, at: Date.now() }
  statuses.set(platform, s)
  return s
}


export function allStatuses(): PlatformStatus[] {
  return [...statuses.values()]
}

// ─── 微信 iLink 的游标与 context_token（照参照物落在 bridge/wechat/ 那一格）────
function wechatFile(kind: 'sync' | 'context', botToken: string): string {
  const h = crypto.createHash('sha256').update(String(botToken || '')).digest('hex').slice(0, 8)
  return pathMod.join(WECHAT_DIR, `${kind}-${h}.json`)
}

export function readWechatSyncBuf(botToken: string): string {
  try { return fs.readFileSync(wechatFile('sync', botToken), 'utf8').trim() } catch { return '' }
}
export function writeWechatSyncBuf(botToken: string, buf: string): void {
  try { atomicWrite(wechatFile('sync', botToken), buf) } catch { /* 游标存不下只影响重启后从头拉 */ }
}
export function readWechatContexts(botToken: string): Record<string, string> {
  try {
    const v = JSON.parse(fs.readFileSync(wechatFile('context', botToken), 'utf8'))
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, string> : {}
  } catch { return {} }
}
export function writeWechatContext(botToken: string, chatId: string, token: string): void {
  try {
    const cur = readWechatContexts(botToken)
    cur[chatId] = token
    atomicWrite(wechatFile('context', botToken), JSON.stringify(cur, null, 2))
  } catch { /* 同上：这一次发不出去要出声，别把写入失败说成发送成功 */ }
}
