/**
 * capabilities.ts — 四族平台能力的声明表与校验（逐字照 IcesyAgent lib/bridge/{interaction,media,receipt,streaming}-capabilities.ts）
 * ============================================================================
 * 为什么要有这一层（而不是在发消息那段里 if-else 判断平台）：各家平台能收什么格式、能不能流式、
 * 能不能主动发，是**外部事实**，不是我们的偏好。把它写成一张声明表 + 一处校验，节点面才知道
 * 「这条做不到」与「这条路没接」是两件事，界面也才读得出「这一家支持什么」。
 * 参照物那条纪律一起搬：**缺声明就 throw，不静默降级**（静默降级就是把失败推到下游变成看不懂的错）。
 */
import { KNOWN_PLATFORMS, PLATFORM_LABELS } from '../node-packages/session/core/session-key.ts'
export type MediaInputMode = 'buffer' | 'local_file' | 'remote_url' | 'public_url'
export type MediaKind = 'image' | 'video' | 'audio' | 'document'
export type MediaDelivery = 'native_image' | 'native_video' | 'native_audio' | 'native_document' | 'native_file'
export type StreamMode = 'draft' | 'rich_draft' | 'edit_message' | 'cardkit_stream' | 'block' | 'batch'
export type Renderer = 'text' | 'post' | 'telegram_rich_markdown' | 'feishu_cardkit_markdown'
export type ChatScope = 'dm' | 'group'

export interface MediaCapabilities {
  platform: string
  inputModes: MediaInputMode[]
  supportedKinds: MediaKind[]
  deliveryByKind: Partial<Record<MediaKind, MediaDelivery>>
  requiresReplyContext: boolean
  /** mode → kind → 字节上限（参照物同一形状；没有就是不设限，由平台自己拒） */
  maxBytes?: Record<string, Partial<Record<MediaKind, number>>>
}

export interface ReceiptCapabilities {
  platform: string
  mode: 'text' | 'native_typing'
  scopes: ChatScope[]
  refreshIntervalMs: number
  cancellable: boolean
}

export interface StreamingCapabilities {
  platform: string
  mode: StreamMode
  scopes: ChatScope[]
  minIntervalMs: number
  maxChars: number
  renderer: Renderer
  receiptMode: 'separate' | 'fold_into_stream'
  requiresRichStreaming?: boolean
}

const MB = 1024 * 1024
const ALL_KINDS: MediaKind[] = ['image', 'video', 'audio', 'document']

/** 声明即冻结：运行时只读，谁顺手改一下就当场炸，不留下「表被谁动过」这种查不出来的账 */
function freeze<T>(v: T): T {
  return Object.freeze(v) as T
}

/**
 * 各家媒体能力。maxBytes 逐格取参照物声明值（`telegram-adapter.ts:22-48`、
 * `feishu-adapter.ts:31-51`、`qq-local-upload.ts:5-17`、`wechat-adapter.ts:27-40`）。
 * ⚠ 钉钉参照物**根本没声明** mediaCapabilities ⇒ 这里保持 null：
 *   给它编一份就是造出「看着支持、发出去必失败」的第二种假面。
 */
export const MEDIA_CAPABILITIES: Record<string, MediaCapabilities | null> = {
  telegram: freeze({
    platform: 'telegram', inputModes: ['buffer', 'remote_url', 'public_url'], supportedKinds: ALL_KINDS,
    deliveryByKind: { image: 'native_image', video: 'native_video', audio: 'native_audio', document: 'native_document' },
    requiresReplyContext: false,
    maxBytes: {
      buffer: { image: 10 * MB, video: 50 * MB, audio: 50 * MB, document: 50 * MB },
      remote_url: { image: 5 * MB, video: 20 * MB, audio: 20 * MB, document: 20 * MB },
    },
  }),
  feishu: freeze({
    platform: 'feishu', inputModes: ['buffer', 'remote_url', 'public_url'], supportedKinds: ALL_KINDS,
    deliveryByKind: { image: 'native_image', video: 'native_file', audio: 'native_file', document: 'native_file' },
    requiresReplyContext: false,
    maxBytes: { buffer: { image: 10 * MB, video: 30 * MB, audio: 30 * MB, document: 30 * MB } },
  }),
  qq: freeze({
    platform: 'qq', inputModes: ['local_file', 'remote_url', 'public_url'], supportedKinds: ALL_KINDS,
    deliveryByKind: { image: 'native_image', video: 'native_video', audio: 'native_audio', document: 'native_file' },
    requiresReplyContext: false,
    maxBytes: { local_file: { image: 30 * MB, video: 100 * MB, audio: 20 * MB, document: 100 * MB } },
  }),
  wechat: freeze({
    platform: 'wechat', inputModes: ['buffer', 'remote_url', 'public_url'], supportedKinds: ALL_KINDS,
    deliveryByKind: { image: 'native_image', video: 'native_file', audio: 'native_file', document: 'native_file' },
    requiresReplyContext: true,
  }),
  dingtalk: null,
}

/** 回执（「正在输入…」那一格）。只有两家声明了：Telegram 与微信 */
export const RECEIPT_CAPABILITIES: Record<string, ReceiptCapabilities | null> = {
  telegram: freeze({ platform: 'telegram', mode: 'native_typing', scopes: ['dm', 'group'], refreshIntervalMs: 4000, cancellable: false }),
  wechat: freeze({ platform: 'wechat', mode: 'native_typing', scopes: ['dm'], refreshIntervalMs: 0, cancellable: true }),
  feishu: null, qq: null, dingtalk: null,
}

/**
 * 流式（把一段回复拆帧刷同一气泡）。参照物两条硬判据一起搬：
 *   ① 群聊一律不流式（`bridge-manager.ts:1449`）⇒ 解析函数里直接交回 null；
 *   ② 候选顺序 rich 在前、普通在后，requiresRichStreaming 而全局开关关着 ⇒ 跳过这一档。
 */
export const STREAMING_CAPABILITIES: Record<string, StreamingCapabilities | null> = {
  telegram: freeze({ platform: 'telegram', mode: 'draft', scopes: ['dm'], minIntervalMs: 500, maxChars: 4096, renderer: 'text', receiptMode: 'separate' }),
  feishu: freeze({ platform: 'feishu', mode: 'edit_message', scopes: ['dm'], minIntervalMs: 500, maxChars: 150000, renderer: 'post', receiptMode: 'fold_into_stream' }),
  dingtalk: freeze({ platform: 'dingtalk', mode: 'batch', scopes: ['dm', 'group'], minIntervalMs: 500, maxChars: 15000, renderer: 'text', receiptMode: 'separate' }),
  qq: null, wechat: null,
}
export const RICH_STREAMING_CAPABILITIES: Record<string, StreamingCapabilities | null> = {
  telegram: freeze({ platform: 'telegram', mode: 'rich_draft', scopes: ['dm'], minIntervalMs: 500, maxChars: 32768, renderer: 'telegram_rich_markdown', receiptMode: 'separate', requiresRichStreaming: true }),
  feishu: freeze({ platform: 'feishu', mode: 'cardkit_stream', scopes: ['dm'], minIntervalMs: 500, maxChars: 150000, renderer: 'feishu_cardkit_markdown', receiptMode: 'fold_into_stream', requiresRichStreaming: true }),
  qq: null, wechat: null, dingtalk: null,
}

/** 交互确认：五家同值（参照物 interaction-capabilities.ts:39-65），唯一合法值 text_command */
// 名单只有一份：KNOWN_PLATFORMS 从前缀表去重（session-key.ts 那一处），这里不另列五个字面量
export const INTERACTION_CAPABILITIES: Record<string, { platform: string; confirmationMode: 'text_command' }> =
  Object.fromEntries(KNOWN_PLATFORMS.map((p) => [p, { platform: p, confirmationMode: 'text_command' as const }]))

/** 这一家今天真装了没有：微信（iLink 长轮询）+ 飞书（官方 SDK 的 WS 长连接） */
export const IMPLEMENTED_PLATFORMS = ['wechat', 'feishu'] as const
export function platformImplemented(platform: string): boolean {
  return IMPLEMENTED_PLATFORMS.includes(platform as typeof IMPLEMENTED_PLATFORMS[number])
}

/**
 * 每家要填哪几格凭据（设置表单与「还缺什么」的点名共读这一处）。
 * 只列**适配器真会读**的键：写在这里的每一格都有消费方，不拿"看起来很专业"的空格子凑数。
 */
export interface CredentialField {
  key: string
  label: string
  secret?: boolean
  placeholder?: string
}
export const CREDENTIAL_FIELDS: Record<string, CredentialField[]> = {
  wechat: [
    { key: 'botToken', label: 'botToken（扫码登录会自动写入，手填只用于特殊情况）', secret: true },
  ],
  feishu: [
    { key: 'appId', label: 'App ID', placeholder: 'cli_…' },
    { key: 'appSecret', label: 'App Secret', secret: true },
    { key: 'region', label: '区域（feishu_cn / lark_global，留空 = 飞书中国）', placeholder: 'feishu_cn' },
  ],
}
export function credentialFieldsFor(platform: string): CredentialField[] {
  return CREDENTIAL_FIELDS[platform] || []
}

export function mediaCapabilitiesFor(platform: string): MediaCapabilities {
  const hit = MEDIA_CAPABILITIES[platform]
  if (!hit) throw new Error(`${platform} 没有声明媒体能力（参照物同样没声明 ⇒ 这一家做不到，不拿猜测补一张表）`)
  return hit
}

/** 发媒体前的三道校验：输入方式 → 种类 → 字节上限。拒得指名道姓，不静默转格式 */
export function assertMediaAllowed(platform: string, inputMode: string, kind: string, bytes = 0): void {
  const cap = mediaCapabilitiesFor(platform)
  if (!(cap.inputModes as string[]).includes(inputMode)) {
    throw new Error(`${platform} 不接受 ${inputMode} 这种媒体输入（它声明的是：${cap.inputModes.join(' / ')}）`)
  }
  if (!(cap.supportedKinds as string[]).includes(kind)) {
    throw new Error(`${platform} 不支持发 ${kind}（声明的支持项：${cap.supportedKinds.join(' / ')}）`)
  }
  const limit = cap.maxBytes?.[inputMode]?.[kind as MediaKind]
  if (limit && bytes > limit) {
    throw new Error(`${platform} 的 ${inputMode}/${kind} 上限 ${(limit / MB).toFixed(0)}MB，这次是 ${(bytes / MB).toFixed(1)}MB`)
  }
}

/** 流式解析：群聊直接不流式；rich 优先；requiresRichStreaming 受全局开关管 */
export function resolveStreamingCapability(platform: string, isGroup: boolean, richStreamingEnabled = false): StreamingCapabilities | null {
  if (isGroup) return null
  const candidates = [RICH_STREAMING_CAPABILITIES[platform], STREAMING_CAPABILITIES[platform]].filter(Boolean) as StreamingCapabilities[]
  for (const c of candidates) {
    if (c.requiresRichStreaming && !richStreamingEnabled) continue
    if (!c.scopes.includes(isGroup ? 'group' : 'dm')) continue
    return c
  }
  return null
}

/** 回执解析：scope 不覆盖当前会话类型就交回 null（参照物 `_resolveReceiptCapability` 同一条） */
export function resolveReceiptCapability(platform: string, isGroup: boolean): ReceiptCapabilities | null {
  const c = RECEIPT_CAPABILITIES[platform]
  if (!c) return null
  return c.scopes.includes(isGroup ? 'group' : 'dm') ? c : null
}

/** 这一家在界面上该说什么：中文名只有一份（session-key.ts 的 PLATFORM_LABELS），这里不抄第二份 */
export function platformLabel(platform: string): string {
  return PLATFORM_LABELS[platform] || platform
}
