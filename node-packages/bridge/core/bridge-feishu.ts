/**
 * bridge-feishu.ts — 飞书 Bot 适配器（WS 长连接，照 IcesyAgent lib/bridge/feishu-adapter.ts 的最小一套）
 * ============================================================================
 * 为什么必须用官方 SDK：飞书没有「拉消息」的 HTTP 口，收消息只能走事件推送 —— 要么公网回调地址
 * （本机没有），要么 WSClient 长连接（SDK 内部是 protobuf，自己撸不划算）。所以这一格引了
 * `@larksuiteoapi/node-sdk`。发消息仍是那条 REST（client.im.message.create），会话键按本仓前缀表拼。
 * 只抄参照物里**我们真会用到**的那几段：text/post 入站、image/file/audio/media 记附件元数据、
 * 发文本用 post（带 zh_cn 段落）、发图/文件先 upload 再 create、断线状态如实上报。
 * 刻意没抄：CardKit 流式卡片、送达回执、富文本表格 —— 那些各有自己的前置（流式闸/富流式开关），
 * 没有它们也能「收得到、发得出」，缺的以后单独开卡，不在这里假装有。
 */
import * as lark from '@larksuiteoapi/node-sdk'
import { Readable } from 'node:stream'
import { buildSessionKey } from '../../session/core/session-key.ts'
import { appendInbound } from './bridge-store.ts'
export interface FeishuAttachment {
  type: 'image' | 'video' | 'audio' | 'file'
  /** 飞书那边的 key：要下载时拿它去打 im.messageResource / im.image */
  ref?: string
  filename?: string
  duration?: number
}

export interface FeishuInbound {
  chatId: string
  userId: string
  sessionKey: string
  text: string
  senderName: string
  isGroup: boolean
  attachments: FeishuAttachment[]
}

export interface FeishuAdapter {
  sendText: (chatId: string, text: string) => Promise<void>
  sendMedia: (chatId: string, kind: 'image' | 'video' | 'file', bytes: Buffer, filename?: string) => Promise<void>
  stop: () => void
}

export type FeishuRegion = 'feishu_cn' | 'lark_global'

export function normalizeFeishuRegion(value: unknown): FeishuRegion {
  const v = typeof value === 'string' ? value.trim() : ''
  if (!v) return 'feishu_cn'
  if (v === 'feishu_cn' || v === 'lark_global') return v
  throw new Error(`飞书区域只认 feishu_cn / lark_global，收到：${v}`)
}

function domainOf(region: FeishuRegion): { sdk: lark.Domain; http: string } {
  return region === 'lark_global'
    ? { sdk: lark.Domain.Lark, http: 'https://open.larksuite.com' }
    : { sdk: lark.Domain.Feishu, http: 'https://open.feishu.cn' }
}

function parseContent(message: { content?: unknown; message_type?: string }): Record<string, any> {
  const raw = message?.content
  if (raw && typeof raw === 'object') return raw as Record<string, any>
  try { return JSON.parse(String(raw || '{}')) } catch {
    throw new Error(`飞书 ${message?.message_type || '未知'} 消息的 content 不是合法 JSON`)
  }
}

/** 富文本 post：按参照物的走法取 zh_cn → en_us → 第一个带 content 数组的语种 */
function normalizePost(content: Record<string, any>): { text: string; attachments: FeishuAttachment[] } {
  const payload = content?.zh_cn || content?.en_us
    || Object.values(content || {}).find((v) => v && typeof v === 'object' && Array.isArray((v as any).content))
    || (Array.isArray(content?.content) ? content : null)
  if (!payload) throw new Error('飞书 post 消息缺 content（语种块都没带）')
  const lines: string[] = []
  const attachments: FeishuAttachment[] = []
  const paragraphs: any[] = Array.isArray((payload as any).content) ? (payload as any).content : []
  for (const paragraph of paragraphs) {
    const parts: any[] = Array.isArray(paragraph) ? paragraph : []
    let line = ''
    for (const part of parts) {
      if (!part || typeof part !== 'object') continue
      if (part.tag === 'text' && part.text) line += String(part.text)
      else if (part.tag === 'a' && part.text) line += String(part.text)
      else if (part.tag === 'at' && part.user_name) line += `@${part.user_name} `
      else if (part.tag === 'img' && part.image_key) attachments.push({ type: 'image', ref: String(part.image_key) })
      else if ((part.tag === 'media' || part.tag === 'file') && part.file_key) {
        attachments.push({ type: part.tag === 'media' ? 'video' : 'file', ref: String(part.file_key) })
      }
    }
    if (line.trim()) lines.push(line.trimEnd())
  }
  return { text: lines.join('\n'), attachments }
}

/** 入站消息 → 本仓的「正文 + 附件」两件事。认不出的类型返回空（不是抛错 —— 一条贴图不该炸整条连接） */
export function normalizeFeishuInbound(message: { message_type?: string; content?: unknown }): { text: string; attachments: FeishuAttachment[] } {
  const type = String(message?.message_type || '')
  const content = parseContent(message)
  if (type === 'text') return { text: String(content.text || ''), attachments: [] }
  if (type === 'post') return normalizePost(content)
  if (type === 'image') return { text: '', attachments: [{ type: 'image', ref: String(content.image_key || '') }] }
  if (type === 'file') return { text: '', attachments: [{ type: 'file', ref: String(content.file_key || ''), filename: content.file_name ? String(content.file_name) : undefined }] }
  if (type === 'audio' || type === 'media') {
    return {
      text: '',
      attachments: [{
        type: type === 'audio' ? 'audio' : 'video',
        ref: String(content.file_key || ''),
        filename: content.file_name ? String(content.file_name) : undefined,
        ...(content.duration ? { duration: Number(content.duration) / 1000 } : {}),
      }],
    }
  }
  return { text: '', attachments: [] }
}

/** 发文本：post + zh_cn 段落（参照物同一形状；纯 text 类型不认 markdown 的软换行） */
function feishuPostContent(text: string): string {
  const paragraphs = String(text || '').split(/\r?\n/).map((line) => (line ? [{ tag: 'md', text: line }] : []))
  return JSON.stringify({ zh_cn: { content: paragraphs } })
}

export interface FeishuAdapterOptions {
  appId: string
  appSecret: string
  region?: unknown
  /** 会话键尾段（本仓是画布页名，不是参照物的 agentId） */
  page?: string
  onInbound: (msg: FeishuInbound) => void
  report: (state: 'off' | 'connecting' | 'connected' | 'error', detail?: string) => void
  /** 测试注入：不给就真起 SDK */
  client?: any
  wsClient?: any
}

const WS_OPEN = 1

export function createFeishuAdapter(opts: FeishuAdapterOptions): FeishuAdapter {
  const region = normalizeFeishuRegion(opts.region)
  const { sdk, http } = domainOf(region)
  const client = opts.client || new lark.Client({ appId: opts.appId, appSecret: opts.appSecret, domain: sdk, loggerLevel: lark.LoggerLevel.warn })

  const dispatcher = new lark.EventDispatcher({}).register({
    'im.message.receive_v1': async (data: any) => {
      const message = data?.message
      const sender = data?.sender
      if (!message) return
      // 自己发的回声不进来（app 身份且 app_id 就是自己）
      if (sender?.sender_type === 'app' && String(sender?.sender_id?.app_id || '') === opts.appId) return
      let normalized: { text: string; attachments: FeishuAttachment[] }
      try { normalized = normalizeFeishuInbound(message) } catch (e) {
        opts.report('error', `飞书消息解析失败：${e instanceof Error ? e.message : String(e)}`)
        return
      }
      const openId = String(sender?.sender_id?.open_id || sender?.sender_id?.user_id || sender?.sender_id?.app_id || 'unknown')
      const chatId = String(message.chat_id || '')
      if (!chatId) return
      const isGroup = String(message.chat_type || '') === 'group'
      const sessionKey = buildSessionKey('feishu', isGroup ? 'group' : 'dm', isGroup ? chatId : openId, opts.page || '')
      // 与微信适配器同一条分工：适配器只负责「认出来 + 落收件箱」，回不回流画布由调用方决定
      appendInbound({
        platform: 'feishu', sessionKey, chatId, chatType: isGroup ? 'group' : 'dm', isGroup,
        userId: openId, senderName: openId, text: normalized.text, attachments: normalized.attachments,
      })
      opts.onInbound({
        chatId,
        userId: openId,
        sessionKey,
        text: normalized.text,
        senderName: openId,
        isGroup,
        attachments: normalized.attachments,
      })
    },
  })

  const ws = opts.wsClient || new lark.WSClient({
    appId: opts.appId, appSecret: opts.appSecret, domain: sdk, loggerLevel: lark.LoggerLevel.warn,
  })

  let stopped = false
  let healthTimer: ReturnType<typeof setInterval> | null = null
  let tickTimer: ReturnType<typeof setInterval> | null = null
  let settleTimer: ReturnType<typeof setTimeout> | null = null
  let everConnected = false

  const isOpen = (): boolean => {
    try { return (ws as any)?.wsConfig?.wsInstance?.readyState === WS_OPEN } catch { return false }
  }

  function stopHealth(): void {
    if (healthTimer) { clearInterval(healthTimer); healthTimer = null }
  }

  function startHealth(): void {
    if (healthTimer || stopped) return
    healthTimer = setInterval(() => {
      if (stopped) return
      if (isOpen()) {
        if (!everConnected) { everConnected = true; opts.report('connected', 'WS 长连接已建立') }
      } else if (everConnected) {
        everConnected = false
        opts.report('error', 'WS 长连接断了，SDK 正在自动重连')
      }
    }, 30_000)
    if (typeof (healthTimer as any).unref === 'function') (healthTimer as any).unref()
  }

  opts.report('connecting', `正在连 ${http} 的长连接`)
  Promise.resolve()
    .then(() => ws.start({ eventDispatcher: dispatcher }))
    .then(() => {
      if (stopped) return
      // SDK 的 start() 在 reConnect 之后就 resolve，不等连通 —— 连通与否用 readyState 看
      startHealth()
      tickTimer = setInterval(() => {
        if (stopped || isOpen()) {
          if (tickTimer) { clearInterval(tickTimer); tickTimer = null }
          if (!stopped && isOpen()) { everConnected = true; opts.report('connected', 'WS 长连接已建立') }
          return
        }
      }, 500)
      if (typeof (tickTimer as any).unref === 'function') (tickTimer as any).unref()
      // 10 秒后仍没见着 readyState 就停掉观察（SDK 自己会重连；这里只是别永远空转）
      settleTimer = setTimeout(() => {
        if (tickTimer) { clearInterval(tickTimer); tickTimer = null }
        settleTimer = null
      }, 10_000)
      if (typeof (settleTimer as any).unref === 'function') (settleTimer as any).unref()
    })
    .catch((e: unknown) => {
      if (stopped) return
      opts.report('error', `飞书长连接起不来：${e instanceof Error ? e.message : String(e)}`)
      startHealth()
    })

  function resultData(res: any): any { return res?.data ?? res }

  async function createMessage(chatId: string, msgType: string, content: string): Promise<void> {
    await client.im.message.create({
      params: { receive_id_type: 'chat_id' },
      data: { receive_id: chatId, msg_type: msgType, content },
    })
  }

  return {
    async sendText(chatId, text) {
      const body = String(text || '')
      if (!body.trim()) throw new Error('飞书这一边：正文空的，没东西可发')
      await createMessage(chatId, 'post', feishuPostContent(body))
    },
    async sendMedia(chatId, kind, bytes, filename) {
      if (kind === 'image') {
        const up = resultData(await client.im.image.create({ data: { image_type: 'message', image: Readable.from(bytes) } }))
        const key = String(up?.image_key || '')
        if (!key) throw new Error('飞书图片上传没回 image_key')
        await createMessage(chatId, 'image', JSON.stringify({ image_key: key }))
        return
      }
      const up = resultData(await client.im.file.create({
        data: { file_type: 'stream', file_name: filename || 'file', file: Readable.from(bytes) },
      }))
      const key = String(up?.file_key || '')
      if (!key) throw new Error('飞书文件上传没回 file_key')
      await createMessage(chatId, 'file', JSON.stringify({ file_key: key }))
    },
    stop() {
      stopped = true
      stopHealth()
      if (tickTimer) { clearInterval(tickTimer); tickTimer = null }
      if (settleTimer) { clearTimeout(settleTimer); settleTimer = null }
      try { ws.close() } catch { /* 已经断了 */ }
    },
  }
}
