/**
 * session-key.ts — 平台会话键与 owner 判据（逐字照 IcesyAgent lib/bridge/session-key.ts + owner-policy.ts）
 * ============================================================================
 * 为什么要单独一枚叶子：入站路由、收件箱、发消息、界面读数四方都要按同一把尺认「这条消息属于
 * 哪个平台的哪个会话」，各写一遍迟早一边通一边不通。前缀表**顺序即优先级**（startsWith 命中即返回）。
 * 本仓的差别只有一处：参照物按 agent 分道（sessionKey 尾段带 @agentId），我们这张图没有多 agent
 * 租约这一层 ⇒ 尾段带的是「这条链绑定的画布页名」（page），路由判据同一格复用。
 */

export type ChatType = 'dm' | 'group'

/** sessionKey 前缀 → [平台, 会话类型]。微信只有 dm（参照物同一格：wx_group_ 不存在） */
const SESSION_PREFIX_MAP: Array<[string, string, ChatType]> = [
  ['tg_dm_', 'telegram', 'dm'],
  ['tg_group_', 'telegram', 'group'],
  ['fs_dm_', 'feishu', 'dm'],
  ['fs_group_', 'feishu', 'group'],
  ['dt_dm_', 'dingtalk', 'dm'],
  ['dt_group_', 'dingtalk', 'group'],
  ['qq_dm_', 'qq', 'dm'],
  ['qq_group_', 'qq', 'group'],
  ['wx_dm_', 'wechat', 'dm'],
]

/** 已知平台 = 前缀表去重（不再另列一份名单） */
export const KNOWN_PLATFORMS: string[] = [...new Set(SESSION_PREFIX_MAP.map(([, p]) => p))]

/** 屏上显示名（设置里那一格与错误文案共读这一处） */
export const PLATFORM_LABELS: Record<string, string> = {
  wechat: '微信', feishu: '飞书', dingtalk: '钉钉', telegram: 'Telegram', qq: 'QQ',
}

/** 拼：`fs_dm_<id>@<page>` / `fs_group_<chatId>@<page>`（page 省略 = 不带尾段，老形状仍解析得动） */
export function buildSessionKey(platform: string, chatType: ChatType, id: string, page = ''): string {
  const hit = SESSION_PREFIX_MAP.find(([, p, t]) => p === platform && t === chatType)
  if (!hit) throw new Error(`平台 ${platform} 没有 ${chatType} 这一档会话键（前缀表里没登记）`)
  const tail = page ? `${id}@${page}` : id
  return `${hit[0]}${tail}`
}

export interface ParsedSessionKey {
  platform: string
  chatType: ChatType
  chatId: string
  page: string | null
}

/** 解析：命中前缀取尾段，最后一个 `@` 之后是绑定的页名；都不命中按 unknown 交回原串（不猜平台） */
export function parseSessionKey(sessionKey: string): ParsedSessionKey {
  const key = String(sessionKey || '')
  for (const [prefix, platform, chatType] of SESSION_PREFIX_MAP) {
    if (!key.startsWith(prefix)) continue
    const tail = key.slice(prefix.length)
    const at = tail.lastIndexOf('@')
    if (at !== -1) return { platform, chatType, chatId: tail.slice(0, at), page: tail.slice(at + 1) }
    return { platform, chatType, chatId: tail, page: null }
  }
  return { platform: 'unknown', chatType: 'dm', chatId: key, page: null }
}

/** 从键里取绑定的页名（没有就 null，不返回空串冒充「绑了」） */

/**
 * 「这条消息算不算主人」——三条特例都照参照物逐字搬，别顺手抹平：
 *   · 微信：dm 即主人（iLink 只有一个扫码的人，配置里根本没有 owner 这一格）；
 *   · 其余：必须配置里写了 owner 且逐字相等；
 *   · QQ 额外允许命中别名（同一个人有多种 openid 写法）。
 * 群聊一律不算主人：参照物 bridgeRole 那一格就是 `isGroup ? guest : isOwner ? owner : guest`。
 */
export function isBridgeOwner(opts: {
  platform: string
  chatType?: ChatType
  userId?: string
  aliases?: string[]
  owner?: string | null
}): boolean {
  const { platform, chatType = 'dm', userId, aliases = [], owner } = opts
  if (!userId) return false
  if (platform === 'wechat') return chatType === 'dm'
  if (!owner) return false
  if (owner === userId) return true
  if (platform !== 'qq') return false
  return aliases.map((a) => String(a || '').trim()).filter(Boolean).includes(owner)
}
