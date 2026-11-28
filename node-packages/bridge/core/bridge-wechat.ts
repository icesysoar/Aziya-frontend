/**
 * bridge-wechat.ts — 微信 iLink 适配器（逐字照 IcesyAgent lib/bridge/wechat-adapter.ts + wechat-login.ts）
 * ============================================================================
 * 这一家是**纯 HTTP**：取码 / 轮询登录状态 / `getupdates` 长轮询收 / `sendmessage` 发 /
 * `getuploadurl` + CDN 上传媒体 ⇒ 不引任何库（对照：飞书那一族在参照物里靠
 * `@larksuiteoapi/node-sdk` 的 WSClient，本仓今天没引，所以它只登记不装）。
 * 三条照抄的硬规则：① HTTP 200 但 `ret !== 0` 是**业务失败**，不当当成成功；
 * ② 没有 context_token 就不能主动发（参照物 capabilities.proactive=false），要出声；
 * ③ errcode -14（会话过期）时停止轮询等重新扫码，不把它当网络抖动无限重试。
 */
import crypto from 'node:crypto'
import QRCode from 'qrcode'
import {
  loadConfig, reportStatus, appendInbound, readWechatSyncBuf, writeWechatSyncBuf,
  readWechatContexts, writeWechatContext,
} from './bridge-store.ts'
import { buildSessionKey } from '../../session/core/session-key.ts'
export const WECHAT_BASE_URL = 'https://ilinkai.weixin.qq.com'
const WECHAT_CDN_BASE_URL = 'https://novac2c.cdn.weixin.qq.com/c2c'
const WECHAT_BOT_TYPE = '3'
const LONG_POLL_TIMEOUT_MS = 45_000
const DEFAULT_TIMEOUT_MS = 15_000
const MAX_CONSECUTIVE_FAILURES = 5
/** 两次拉取之间的最短间隔（参照物靠服务端 hold 天然限速，这一格是我们自己补的闸）*/
const MIN_POLL_GAP_MS = 1_000

const MessageItemType = { TEXT: 1, IMAGE: 2, VOICE: 3, FILE: 4, VIDEO: 5 }
const MessageType = { USER: 1, BOT: 2 }
const MessageState = { FINISH: 2 }
const UploadMediaType = { IMAGE: 1, VIDEO: 2, FILE: 3 }

function buildHeaders(token: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    AuthorizationType: 'ilink_bot_token',
    // 参照物每次现取一枚随机 uin（这条不是凭据，是协议要求的一个字段）
    'X-WECHAT-UIN': crypto.randomBytes(4).readUInt32BE(0).toString(),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
}

/** POST 一枚 iLink 端点。HTTP 非 2xx 与 `ret !== 0` 都 throw，错误里带上端点名与原文 */
export async function wechatApiPost<T = Record<string, unknown>>(
  endpoint: string, body: Record<string, unknown>, botToken: string,
  opts: { baseUrl?: string, timeoutMs?: number, signal?: AbortSignal } = {},
): Promise<T> {
  const base = (opts.baseUrl || WECHAT_BASE_URL).replace(/\/$/, '') + '/'
  const url = new URL(endpoint, base).toString()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs || DEFAULT_TIMEOUT_MS)
  const onParentAbort = () => ctrl.abort()
  opts.signal?.addEventListener('abort', onParentAbort, { once: true })
  try {
    const res = await fetch(url, { method: 'POST', headers: buildHeaders(botToken), body: JSON.stringify(body), signal: ctrl.signal })
    const text = await res.text()
    if (!res.ok) throw new Error(`${endpoint} HTTP ${res.status}: ${text.slice(0, 200)}`)
    const json = JSON.parse(text) as Record<string, unknown> & { ret?: number; errcode?: number; errmsg?: string }
    if (json.ret !== undefined && json.ret !== 0) {
      throw new Error(`${endpoint} ret=${json.ret} errcode=${json.errcode ?? ''} errmsg=${json.errmsg ?? ''}`)
    }
    return json as T
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', onParentAbort)
  }
}

/** GET 一枚 iLink 端点（登录那两条是 GET + query，参照物 wechat-login.ts:28/67） */
async function wechatApiGet<T = Record<string, unknown>>(pathAndQuery: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
  const res = await fetch(`${WECHAT_BASE_URL}/${pathAndQuery}`, {
    headers: { 'iLink-App-ClientVersion': '1' },
    signal: AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined,
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`${pathAndQuery.split('?')[0]} HTTP ${res.status}: ${text.slice(0, 200)}`)
  return JSON.parse(text) as T
}

/**
 * ⚠ iLink 的字段在**响应顶层**（2026-10-22 对真接口现读：GET get_bot_qrcode 回 {qrcode, qrcode_img_content, ret}；
 * 参照物 wechat-login.ts 读的也是 data.qrcode / data.status / data.bot_token）。
 * 曾经在这里读过 data.data.*，取码就永远说「服务器没返回」—— 锁里的样本当时也是我手编的嵌套形状，
 * 于是锁绿、真机红。这里容一层嵌套只为止血，读数仍以顶层为准。
 */
function unwrapIlink<T extends Record<string, unknown>>(resp: Record<string, unknown>): T {
  const keys = ['qrcode', 'qrcode_img_content', 'status', 'bot_token', 'get_updates_buf', 'msgs']
  if (keys.some((k) => k in resp)) return resp as T
  const inner = resp?.data
  return (inner && typeof inner === 'object' ? inner : resp) as T
}

export interface QrStart { qrcodeId: string; qrText: string; /** 后端编好的二维码（data URL），前端直接 <img src> */ qrcodeUrl: string }
/**
 * 取码。⚠ 交回的是**要编码成二维码的那串文本**（参照物取的 `data.qrcode_img_content` 就是这个），
 * 编码在 backend 这一处做完（qrcode 包，与参照物 wechat-login.ts 同一个依赖）：前端拿到的是 data URL，
 * 渲染层因此不用引二维码库，也不会出现「同一串文本两边各编一次」的分叉。
 */
export async function startQrLogin(): Promise<QrStart> {
  const raw = await wechatApiGet<Record<string, unknown>>(
    `ilink/bot/get_bot_qrcode?bot_type=${WECHAT_BOT_TYPE}`)
  const data = unwrapIlink<{ qrcode?: string; qrcode_img_content?: string }>(raw)
  const qrcodeId = String(data.qrcode || '')
  // ⚠ qrcode_img_content 是**要被编码成二维码的登录链接文本**，不是一张图（参照物 wechat-login.ts:38 同一句）
  const qrText = String(data.qrcode_img_content || '')
  if (!qrcodeId || !qrText) throw new Error('微信取码成功但服务器没返回 qrcode / qrcode_img_content')
  // 编码放在后端（与参照物同一处决定、同一个 qrcode 包）：前端拿到 qrcodeUrl 直接 <img src>，渲染层不引二维码库
  const qrcodeUrl = await QRCode.toDataURL(qrText, { width: 280, margin: 2 })
  return { qrcodeId, qrText, qrcodeUrl }
}

export interface QrStatus { status: 'waiting' | 'scanned' | 'confirmed' | 'expired' | 'error'; credential?: { botToken: string; botId: string; userId: string; baseUrl: string }; error?: string }
/** 上游长轮询最多 hold 35 秒（参照物注释）⇒ 这边不必高频调；本地 40 秒兜abort 成 waiting */
export async function pollQrStatus(qrcodeId: string): Promise<QrStatus> {
  try {
    const raw = await wechatApiGet<Record<string, unknown>>(
      `ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qrcodeId)}`, 40_000)
    const d = unwrapIlink<Record<string, unknown>>(raw)
    const up = String(d.status || 'waiting')
    if (up === 'wait') return { status: 'waiting' }
    if (up === 'scaned') return { status: 'scanned' }        // 上游拼写就是 scaned，别"顺手改正"
    if (up === 'expired') return { status: 'expired' }
    if (up === 'confirmed') {
      const botToken = String(d.bot_token || ''), botId = String(d.ilink_bot_id || '')
      if (!botToken || !botId) return { status: 'error', error: '登录成功但服务器未返回凭证' }
      return { status: 'confirmed', credential: { botToken, botId, userId: String(d.ilink_user_id || ''), baseUrl: String(d.baseurl || WECHAT_BASE_URL) } }
    }
    return { status: 'waiting' }
  } catch (e) {
    if ((e as Error).name === 'TimeoutError' || (e as Error).name === 'AbortError') return { status: 'waiting' }
    return { status: 'error', error: (e as Error).message }
  }
}

/**
 * 微信那侧的媒体是 AES-128-ECB 加密的（key 16 字节，密文原样，无 IV）。
 * ⚠ 这一把不是我们选的，是 iLink 协议定的：我们**只解它发来的**，不用它加密任何存储，
 * 所以 ECB 的那条通病（相同明文块出相同密文块）在这一族里没有落点。别顺手"改成 GCM"——
 * 那只会让下载下来的图变成噪声。
 */
export function decryptIlinkMedia(ciphertext: Buffer, key: string): Buffer {
  const k = Buffer.from(key, 'base64')
  if (k.length !== 16) throw new Error(`微信媒体密钥要 16 字节，收到 ${k.length}`)
  const decipher = crypto.createDecipheriv('aes-128-ecb', k, null)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()])
}

/** 引用消息里的 aeskey 要先编一次（参照物 encodeIlinkMediaAesKey 那一格） */
function mediaAesKey(item: { aeskey?: string; aes_key?: string }): string {
  if (item.aeskey) return Buffer.from(item.aeskey, 'latin1').toString('base64')
  return String(item.aes_key || '')
}

function extractText(itemList: Array<Record<string, any>>): string {
  for (const item of itemList || []) {
    if (item.type === MessageItemType.TEXT && item.text_item?.text != null) return String(item.text_item.text)
    if (item.type === MessageItemType.VOICE && item.voice_item?.text) return String(item.voice_item.text)
  }
  return ''
}

function collectAttachments(msg: Record<string, any>): Array<{ type: string; platformRef?: string; mimeType?: string; filename?: string }> {
  const out: Array<{ type: string; platformRef?: string; mimeType?: string; filename?: string }> = []
  for (const item of msg.item_list || []) {
    if (item.type === MessageItemType.IMAGE && item.image_item?.media?.encrypt_query_param) {
      out.push({ type: 'image', mimeType: 'image/jpeg', platformRef: JSON.stringify({ encrypt_query_param: item.image_item.media.encrypt_query_param, aes_key: mediaAesKey(item.image_item) }) })
    } else if (item.type === MessageItemType.FILE && item.file_item?.media?.encrypt_query_param) {
      out.push({ type: 'file', filename: String(item.file_item.file_name || 'file'), platformRef: JSON.stringify({ encrypt_query_param: item.file_item.media.encrypt_query_param, aes_key: mediaAesKey(item.file_item) }) })
    } else if (item.type === MessageItemType.VIDEO && item.video_item?.media?.encrypt_query_param) {
      out.push({ type: 'video', mimeType: 'video/mp4', platformRef: JSON.stringify({ encrypt_query_param: item.video_item.media.encrypt_query_param, aes_key: mediaAesKey(item.video_item) }) })
    }
  }
  return out
}

export interface WechatAdapter {
  platform: 'wechat'
  sendText(chatId: string, text: string): Promise<void>
  sendMedia(chatId: string, kind: 'image' | 'video' | 'file', bytes: Buffer, filename?: string): Promise<void>
  downloadMedia(platformRef: string): Promise<Buffer>
  canReply(chatId: string): boolean
  stop(): void
}

/**
 * 起一个适配器：后台长轮询收消息进收件箱（并按 `page` 叫醒那张图），发送走 sendmessage。
 * `onInbound` 是图侧的挂钩点（routes-bridge 把它接成「跑到站的那张画布页」）。
 */
export function createWechatAdapter(opts: {
  botToken: string; baseUrl?: string; userId?: string; page?: string
  onInbound?: (m: { sessionKey: string; text: string; chatId: string; platform: string; isGroup: boolean; senderName: string; userId: string; attachments: unknown[] }) => void
}): WechatAdapter {
  const botToken = String(opts.botToken || '')
  if (!botToken) throw new Error('微信适配器要 botToken（先扫码登录）')
  const baseUrl = opts.baseUrl || WECHAT_BASE_URL
  const contexts = readWechatContexts(botToken)
  let getUpdatesBuf = readWechatSyncBuf(botToken)
  let generation = 0
  let stopped = false
  let consecutiveFailures = 0
  reportStatus('wechat', 'connecting', '正在建立长轮询')

  const signal = new AbortController()

  async function pollLoop() {
    const myGen = generation
    while (myGen === generation && !stopped) {
      // 长轮询正常会被服务端 hold 二三十秒；**秒回**说明它没在等我们（限流、空响应、桩），
      // 那种节奏下继续敲门就是把对面 DDOS 一遍也把自己烧在一个不睡的循环里 —— 补一次最短间隔。
      const startedAt = Date.now()
      const nap = async () => {
        const spent = Date.now() - startedAt
        if (spent < MIN_POLL_GAP_MS) await new Promise((r) => setTimeout(r, MIN_POLL_GAP_MS - spent))
      }
      try {
        const resp = await wechatApiPost<{ get_updates_buf?: string; msgs?: Array<Record<string, any>> }>(
          'ilink/bot/getupdates', { get_updates_buf: getUpdatesBuf, base_info: { channel_version: '1.0.0' } },
          botToken, { baseUrl, timeoutMs: LONG_POLL_TIMEOUT_MS, signal: signal.signal })
        consecutiveFailures = 0
        reportStatus('wechat', 'connected', '')
        await nap()
        if (resp.get_updates_buf) {
          getUpdatesBuf = resp.get_updates_buf
          writeWechatSyncBuf(botToken, getUpdatesBuf)
        }
        for (const msg of resp.msgs || []) handleInbound(msg)
      } catch (e) {
        if (myGen !== generation || stopped) return
        const err = e as Error
        if (err.name === 'AbortError') { await nap(); continue }
        if (/errcode=-14/.test(err.message)) {
          reportStatus('wechat', 'error', '会话已过期（errcode -14），需要重新扫码')
          return
        }
        consecutiveFailures++
        reportStatus('wechat', 'error', err.message)
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) return
      }
    }
  }

  function handleInbound(msg: Record<string, any>) {
    const fromUserId = String(msg.from_user_id || msg.ilink_user_id || '')
    if (!fromUserId) return
    if (msg.context_token) {
      contexts[fromUserId] = String(msg.context_token)
      writeWechatContext(botToken, fromUserId, String(msg.context_token))
    }
    const text = extractText(msg.item_list || [])
    const attachments = collectAttachments(msg)
    if (!text && !attachments.length) return
    const sessionKey = buildSessionKey('wechat', 'dm', fromUserId, opts.page || '')
    appendInbound({
      platform: 'wechat', sessionKey, chatId: fromUserId, chatType: 'dm', isGroup: false,
      userId: fromUserId, senderName: fromUserId.split('@')[0] || '微信用户', text, attachments,
    })
    opts.onInbound?.({
      sessionKey, text, chatId: fromUserId, platform: 'wechat', isGroup: false,
      senderName: fromUserId.split('@')[0] || '微信用户', userId: fromUserId, attachments,
    })
  }

  async function sendText(chatId: string, text: string) {
    const contextToken = contexts[chatId]
    if (!contextToken) throw new Error('微信: 需要对方最近发过消息才能回复（这一家不能主动发）')
    await wechatApiPost('ilink/bot/sendmessage', {
      msg: {
        from_user_id: '', to_user_id: chatId, client_id: crypto.randomUUID(),
        message_type: MessageType.BOT, message_state: MessageState.FINISH,
        item_list: text ? [{ type: MessageItemType.TEXT, text_item: { text } }] : undefined,
        context_token: contextToken,
      },
      base_info: { channel_version: '1.0.0' },
    }, botToken, { baseUrl })
  }

  async function sendMedia(chatId: string, kind: 'image' | 'video' | 'file', bytes: Buffer, filename = '') {
    const contextToken = contexts[chatId]
    if (!contextToken) throw new Error('微信: 需要对方最近发过消息才能发送文件')
    const upload = await wechatApiPost<{ encrypted_upload_param?: string; filekey?: string }>('ilink/bot/getuploadurl', {
      ilink_user_id: chatId, media_type: kind === 'image' ? UploadMediaType.IMAGE : kind === 'video' ? UploadMediaType.VIDEO : UploadMediaType.FILE,
      file_size: bytes.length, file_name: filename || undefined, context_token: contextToken,
      base_info: { channel_version: '1.0.0' },
    }, botToken, { baseUrl })
    const param = String(upload.encrypted_upload_param || '')
    if (!param) throw new Error('微信: getuploadurl 没返回 encrypted_upload_param')
    const cdn = `${WECHAT_CDN_BASE_URL}/upload?encrypted_query_param=${encodeURIComponent(param)}&filekey=${encodeURIComponent(String(upload.filekey || ''))}`
    const up = await fetch(cdn, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(bytes) })
    if (!up.ok) throw new Error(`微信: CDN 上传失败 HTTP ${up.status}`)
    const item = kind === 'image'
      ? { type: MessageItemType.IMAGE, image_item: { media: { encrypted_query_param: param } } }
      : kind === 'video'
        ? { type: MessageItemType.VIDEO, video_item: { media: { encrypted_query_param: param } } }
        : { type: MessageItemType.FILE, file_item: { media: { encrypted_query_param: param }, file_name: filename || 'file' } }
    await wechatApiPost('ilink/bot/sendmessage', {
      msg: {
        from_user_id: '', to_user_id: chatId, client_id: crypto.randomUUID(),
        message_type: MessageType.BOT, message_state: MessageState.FINISH,
        item_list: [item], context_token: contextToken,
      },
      base_info: { channel_version: '1.0.0' },
    }, botToken, { baseUrl })
  }

  async function downloadMedia(platformRef: string) {
    const ref = JSON.parse(platformRef) as { encrypt_query_param?: string; aes_key?: string }
    const url = `${WECHAT_CDN_BASE_URL}/download?encrypted_query_param=${encodeURIComponent(String(ref.encrypt_query_param || ''))}`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`微信: 媒体下载失败 HTTP ${res.status}`)
    const raw = Buffer.from(await res.arrayBuffer())
    return ref.aes_key ? decryptIlinkMedia(raw, ref.aes_key) : raw
  }

  void pollLoop()

  return {
    platform: 'wechat', sendText, sendMedia, downloadMedia,
    canReply: (chatId: string) => !!contexts[chatId],
    stop() { stopped = true; generation++; signal.abort(); reportStatus('wechat', 'off', '已停止轮询') },
  }
}

/** 用配置里那份凭据起适配器（没有 botToken 就说清楚要扫码，不起半个假的） */
export function startWechatFromConfig(onInbound?: (m: {
  sessionKey: string; text: string; chatId: string; platform: string; isGroup: boolean; senderName: string; userId: string
}) => void): WechatAdapter | null {
  const cfg = loadConfig().wechat
  const botToken = cfg.credentials.botToken || ''
  if (!cfg.enabled || !botToken) {
    reportStatus('wechat', 'off', cfg.enabled ? '已启用但没扫码登录（缺 botToken）' : '未启用')
    return null
  }
  return createWechatAdapter({
    botToken,
    baseUrl: cfg.credentials.baseUrl || WECHAT_BASE_URL,
    userId: cfg.credentials.userId || '',
    page: cfg.page || '',
    ...(onInbound ? { onInbound } : {}),
  })
}
