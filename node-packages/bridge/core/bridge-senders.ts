/**
 * bridge-senders.ts — 「这一家今天能不能收/发」的唯一一处（）
 * ============================================================================
 * 路由面、节点执行器与后端启动链都问同一件事，两处各写一遍迟早一边说能一边说不能。
 * 三条规矩照参照物搬：① 没接的适配器**点名说没接**；② 微信没有 context_token 就发不出；
 * ③ 发送前过能力表，不收就当场拒。
 * 收：两个适配器自己把消息写进收件箱，本文件只负责「若这一家点了回流画布页，就把这轮交给那张图」。
 * 起：`startBridgeAdapters()` 是后端起手式的唯一入口（server 启动链调一次），
 *     配置一改走 `restartPlatform()` —— 凭据换了不能继续拿旧适配器。
 */
import { loadConfig, reportStatus } from './bridge-store.ts'
import { PLATFORM_LABELS } from '../../session/core/session-key.ts'
import { platformImplemented } from '../../../src/core-capabilities.ts'
import { createWechatAdapter, startWechatFromConfig, type WechatAdapter } from './bridge-wechat.ts'
import { createFeishuAdapter, normalizeFeishuRegion, type FeishuAdapter, type FeishuInbound } from './bridge-feishu.ts'
export interface BridgeSender {
  sendText: (chatId: string, text: string) => Promise<void>
  sendMedia?: (chatId: string, kind: 'image' | 'video' | 'file', bytes: Buffer, filename?: string) => Promise<void>
  canReply?: (chatId: string) => boolean
}

type Runner = (page: string, opts?: Record<string, unknown>) => Promise<unknown>
interface InboundLike { sessionKey: string; chatId: string; text: string; senderName?: string; isGroup?: boolean }

let wechatAdapter: WechatAdapter | null = null
let feishuAdapter: FeishuAdapter | null = null
let runner: Runner | null = null

/** 后端启动链注入「跑一张画布图」的那条腿（与定时任务共用 server 里那一份实现） */

/** 收进来的消息：点了回流页就跑那一张 —— 正文走 `userMessage`（LLM 节点在应用态读的是同一格），
 *  图里若摆了「发到平台」那颗，回话就在图里闭环；没摆就只把这一轮跑完（消息已进收件箱，不丢）。 */
function onInbound(platform: string, msg: InboundLike): void {
  const page = String((loadConfig()[platform] as { page?: string } | undefined)?.page || '').trim()
  if (!page || !runner) return
  void Promise.resolve()
    .then(() => runner!(page, {
      triggeredBy: 'bridge', platform, chatId: msg.chatId, sessionKey: msg.sessionKey,
      userMessage: msg.text, sender: msg.senderName || '',
    }))
    .catch((e: unknown) => console.warn(`[bridge] 回流「${page}」失败（消息已在收件箱里）：`, e instanceof Error ? e.message : e))
}

function startFeishuFromConfig(): FeishuAdapter | null {
  const cfg = loadConfig().feishu
  const appId = String(cfg?.credentials?.appId || '')
  const appSecret = String(cfg?.credentials?.appSecret || '')
  if (!cfg?.enabled) { reportStatus('feishu', 'off', '未启用'); return null }
  if (!appId || !appSecret) { reportStatus('feishu', 'off', '已启用但缺 App ID / App Secret'); return null }
  try {
    return createFeishuAdapter({
      appId,
      appSecret,
      region: normalizeFeishuRegion(cfg.credentials.region),
      page: cfg.page || '',
      onInbound: (m: FeishuInbound) => onInbound('feishu', m),
      report: (state, detail) => reportStatus('feishu', state, detail || ''),
    })
  } catch (e) {
    reportStatus('feishu', 'error', e instanceof Error ? e.message : String(e))
    return null
  }
}

function startPlatform(platform: string): BridgeSender | null {
  if (platform === 'wechat') {
    if (!wechatAdapter) {
      wechatAdapter = startWechatFromConfig((m) => onInbound('wechat', m))
      // 微信适配器自己会上报 off/connecting；这里补一句「没起来」的人话
      if (!wechatAdapter) {
        const cfg = loadConfig().wechat
        if (!cfg?.enabled) reportStatus('wechat', 'off', '未启用')
        else if (!cfg.credentials.botToken) reportStatus('wechat', 'off', '已启用但没扫码登录（缺 botToken）')
      }
    }
    return wechatAdapter
  }
  if (platform === 'feishu') {
    if (!feishuAdapter) feishuAdapter = startFeishuFromConfig()
    return feishuAdapter
  }
  return null
}

/** 起（或复用）这一家的通道。没启用 / 没凭据 / 没接，三种失败各有各的说法 */
export function senderFor(platform: string): BridgeSender {
  if (!platformImplemented(platform)) {
    throw new Error(`${PLATFORM_LABELS[platform] || platform} 这一家的适配器本仓还没接`)
  }
  const got = startPlatform(platform)
  if (got) return got
  if (platform === 'wechat') {
    const cfg = loadConfig().wechat
    throw new Error(cfg?.credentials?.botToken ? '微信适配器起不来（检查 enabled 与 botToken）' : '微信还没扫码登录')
  }
  throw new Error('飞书适配器起不来：检查「平台通道」里的 App ID / App Secret 与启用开关')
}

/** 配置改完之后重起一家（凭据换了不能继续用旧适配器） */
export function restartPlatform(platform: string): BridgeSender | null {
  if (platform === 'wechat') {
    try { wechatAdapter?.stop() } catch { /* 旧的已经死了 */ }
    wechatAdapter = null
    return startPlatform('wechat')
  }
  if (platform === 'feishu') {
    try { feishuAdapter?.stop() } catch { /* 同上 */ }
    feishuAdapter = null
    return startPlatform('feishu')
  }
  return null
}

/** 兼容旧名（微信那条 QR 确认 / 重启口还在用） */
export function restartWechat(): WechatAdapter | null {
  return restartPlatform('wechat') as WechatAdapter | null
}

/**
 * 后端起手式：把两家都拉起来（没启用/没凭据就只报状态，不抛）。
 * 只在 server 启动链调一次；单测不调它（会用真凭据去连真人）。
 */
export function startBridgeAdapters(run?: Runner): void {
  if (run) runner = run
  startPlatform('wechat')
  startPlatform('feishu')
}

/** 单测注入一个假通道：这一族的「发出去」要能验，但不拿真凭据打真人 */
export function setWechatAdapterForTest(a: WechatAdapter | null): void {
  wechatAdapter = a
}


export { createWechatAdapter }
