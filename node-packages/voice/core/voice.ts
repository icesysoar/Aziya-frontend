/**
 * voice.ts — 语音转写的客户端两跳（能力清单 / 转写）+ 把后端的拒绝翻成一句人话。
 * 判据不在这一层：选哪个提供方、模型名像不像 ASR 全在 mock/routes-voice.ts；
 * 这里只做「发出去、把回包原样交回、失败时别丢后端那句原因」。
 */
import type { ConnectionConfig } from '../../../src/core-types.ts'
import { restFetch } from '../../net/core/net-rest.ts'
export interface VoiceAsrProvider {
  id: string
  name: string
  models: string[]
}
export interface VoiceLocalModel {
  id: string
  name: string
  model: string
  installed: boolean
  phase: 'idle' | 'downloading' | 'ready' | 'failed' | 'cancelled'
  completedBytes: number
  totalBytes: number
  bytes?: number
  languages: string[]
  error?: string
  /** 当前正在下的那一件（模型/词表/VAD） */
  resource?: string
  /** 模型落点（设置页显示「它下到哪了」） */
  dir?: string
}
export interface VoiceCapability {
  ok: boolean
  providers: VoiceAsrProvider[]
  /** 本地模型（下载一次、之后离线转写）；旧后端没有这一格 */
  local?: VoiceLocalModel
  mode?: 'local' | 'api' | 'none'
  ready: boolean
  reason?: string
}
export interface VoiceTranscript {
  ok: boolean
  text?: string
  error?: string
  provider?: string
  model?: string
}

/** 能力清单：没有可用 ASR 时 `ready:false` + 一句去设置哪里的指路 */
export async function voiceCapability(cfg: ConnectionConfig): Promise<VoiceCapability> {
  try {
    const r = (await restFetch(cfg, '/api/voice/capability', { timeout: 8000 })) as VoiceCapability | null
    if (r && typeof r === 'object') return { ...r, providers: Array.isArray(r.providers) ? r.providers : [] }
  } catch (e) {
    return { ok: false, providers: [], ready: false, reason: `语音服务不可达：${errorTextOf(e)}` }
  }
  return { ok: false, providers: [], ready: false, reason: '语音服务回了一个空包' }
}

/** 转写：成功回 text；失败回后端那句原因（上游的 400 也原样带回来） */
export async function voiceTranscribe(
  cfg: ConnectionConfig,
  req: { audioBase64: string; mime?: string; language?: string; provider?: string; model?: string },
): Promise<VoiceTranscript> {
  try {
    const r = (await restFetch(cfg, '/api/voice/transcribe', { method: 'POST', body: req, timeout: 90000 })) as VoiceTranscript | null
    if (r && typeof r === 'object') return r
  } catch (e) {
    return { ok: false, error: errorTextOf(e) }
  }
  return { ok: false, error: '转写服务回了一个空包' }
}

/** RestFailure 的 body.error 才是后端写的人话；拿不到才退回 Error.message */
function errorTextOf(e: unknown): string {
  const body = (e as { body?: { error?: unknown; message?: unknown } })?.body
  const msg = body?.error ?? body?.message
  if (typeof msg === 'string' && msg.trim()) return msg
  return e instanceof Error ? e.message : String(e)
}

/** 本地模型的下载状态（设置页轮询用） */
export async function voiceModelState(cfg: ConnectionConfig): Promise<{ ok: boolean; local?: VoiceLocalModel; error?: string }> {
  try {
    const r = (await restFetch(cfg, '/api/voice/model/state', { timeout: 8000 })) as { ok?: boolean; local?: VoiceLocalModel } | null
    if (r && typeof r === 'object' && r.local) return { ok: true, local: r.local }
    return { ok: false, error: '读不到本地模型状态' }
  } catch (e) {
    return { ok: false, error: errorTextOf(e) }
  }
}

/** 开始下载（立即返回；进度靠 voiceModelState 轮询） */
export async function voiceModelDownload(cfg: ConnectionConfig): Promise<{ ok: boolean; local?: VoiceLocalModel; error?: string }> {
  try {
    const r = (await restFetch(cfg, '/api/voice/model/download', { method: 'POST', timeout: 8000 })) as { ok?: boolean; local?: VoiceLocalModel } | null
    if (r && typeof r === 'object' && r.local) return { ok: true, local: r.local }
    return { ok: false, error: '下载没有开始' }
  } catch (e) {
    return { ok: false, error: errorTextOf(e) }
  }
}

export async function voiceModelCancel(cfg: ConnectionConfig): Promise<{ ok: boolean; local?: VoiceLocalModel; error?: string }> {
  try {
    const r = (await restFetch(cfg, '/api/voice/model/cancel', { method: 'POST', timeout: 8000 })) as { ok?: boolean; local?: VoiceLocalModel } | null
    return r && r.local ? { ok: true, local: r.local } : { ok: false, error: '取消失败' }
  } catch (e) {
    return { ok: false, error: errorTextOf(e) }
  }
}

export async function voiceModelRemove(cfg: ConnectionConfig): Promise<{ ok: boolean; local?: VoiceLocalModel; error?: string }> {
  try {
    const r = (await restFetch(cfg, '/api/voice/model', { method: 'DELETE', timeout: 15000 })) as { ok?: boolean; local?: VoiceLocalModel } | null
    return r && r.local ? { ok: true, local: r.local } : { ok: false, error: '删除失败' }
  } catch (e) {
    return { ok: false, error: errorTextOf(e) }
  }
}

/** 字节 → 人话（进度、总量都用它） */
export function voiceBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0MB'
  if (n >= 1073741824) return `${(n / 1073741824).toFixed(1)}GB`
  return `${Math.round(n / 1048576)}MB`
}

// ─── 本地朗读模型（MeloTTS）：下载/进度/删除（与上面 ASR 模型同形） ─────────
export interface VoiceTtsModel {
  id: string
  name: string
  dir?: string
  installed: boolean
  phase: 'idle' | 'downloading' | 'ready' | 'failed' | 'cancelled'
  completedBytes: number
  totalBytes: number
  resource?: string
  /** 缺哪几件（相对模型目录）：设置里要能说出「还差 lexicon.txt」，不只说「没装」 */
  missing?: string[]
  error?: string
}

export interface VoiceTtsState { ok: boolean; tts?: VoiceTtsModel; system?: boolean; engine?: 'local' | 'system' | 'none'; error?: string }

export async function voiceTtsState(cfg: ConnectionConfig): Promise<VoiceTtsState> {
  try {
    const r = (await restFetch(cfg, '/api/tts/state', { timeout: 8000 })) as { ok?: boolean; tts?: VoiceTtsModel; system?: boolean; engine?: 'local' | 'system' | 'none' } | null
    if (r && typeof r === 'object' && r.tts) return { ok: true, tts: r.tts, system: r.system === true, engine: r.engine || (r.tts.installed ? 'local' : r.system ? 'system' : 'none') }
    return { ok: false, error: '读不到朗读模型状态' }
  } catch (e) { return { ok: false, error: errorTextOf(e) } }
}

export async function voiceTtsDownload(cfg: ConnectionConfig): Promise<{ ok: boolean; tts?: VoiceTtsModel; error?: string }> {
  try {
    const r = (await restFetch(cfg, '/api/tts/download', { method: 'POST', timeout: 8000 })) as { ok?: boolean; tts?: VoiceTtsModel } | null
    return r && r.tts ? { ok: true, tts: r.tts } : { ok: false, error: '下载没有开始' }
  } catch (e) { return { ok: false, error: errorTextOf(e) } }
}

export async function voiceTtsCancel(cfg: ConnectionConfig): Promise<{ ok: boolean; tts?: VoiceTtsModel; error?: string }> {
  try {
    const r = (await restFetch(cfg, '/api/tts/cancel', { method: 'POST', timeout: 8000 })) as { ok?: boolean; tts?: VoiceTtsModel } | null
    return r && r.tts ? { ok: true, tts: r.tts } : { ok: false, error: '取消失败' }
  } catch (e) { return { ok: false, error: errorTextOf(e) } }
}

export async function voiceTtsRemove(cfg: ConnectionConfig): Promise<{ ok: boolean; tts?: VoiceTtsModel; error?: string }> {
  try {
    const r = (await restFetch(cfg, '/api/tts/model', { method: 'DELETE', timeout: 15000 })) as { ok?: boolean; tts?: VoiceTtsModel } | null
    return r && r.tts ? { ok: true, tts: r.tts } : { ok: false, error: '删除失败' }
  } catch (e) { return { ok: false, error: errorTextOf(e) } }
}
