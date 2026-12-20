import { VOICE_ASSETS_BYTES, VOICE_MODEL_ID, VOICE_MODEL_LABEL, VOICE_MODEL_LANGUAGES } from '../../voice/core/voice-local-assets.ts'
import { TTS_ASSETS_BYTES, TTS_MODEL_DIR_NAME } from '../../voice/core/voice-tts-assets.ts'

export interface VoiceProvider {
  id: string
  displayName: string
  baseUrl: string
  apiKey: string
  headers: Record<string, string>
  asrModels: string[]
}

interface VoiceRouteContext {
  method: string
  path: string
  res: unknown
  send: (res: unknown, code: number, obj: unknown) => void
  json: Record<string, unknown>
  providers: Record<string, Record<string, unknown>>
  fetch?: typeof fetch
}

const MAX_AUDIO_BYTES = 12 * 1024 * 1024
const LOCAL_ASR_GAP = '节点壳尚未接入本地 SenseVoice 模型下载与推理模块'

export function isAsrModel(name: string): boolean {
  return /sensevoice|whisper|paraformer|speech[-_]?to[-_]?text|(^|[-_/])asr([-_/]|$)|(^|[-_/])stt([-_/]|$)/i.test(String(name || ''))
}

function modelIds(provider: Record<string, unknown>): string[] {
  const out: string[] = []
  for (const list of [provider.models, provider.custom_models]) {
    if (!Array.isArray(list)) continue
    for (const model of list) {
      const id = typeof model === 'string' ? model : String((model as { id?: unknown })?.id || '')
      if (id) out.push(id)
    }
  }
  return [...new Set(out)]
}

export function pickAsrProvider(providers: Record<string, Record<string, unknown>> | null | undefined, prefer?: string): VoiceProvider | null {
  const all: VoiceProvider[] = []
  for (const [id, provider] of Object.entries(providers || {})) {
    if (id === '_deleted' || !provider || provider.enabled === false) continue
    const apiKey = String(provider.api_key || '')
    const baseUrl = String(provider.base_url || '')
    const asrModels = modelIds(provider).filter(isAsrModel)
    if (!apiKey || !baseUrl || !asrModels.length) continue
    all.push({
      id, displayName: String(provider.display_name || id), baseUrl: baseUrl.replace(/\/+$/, ''), apiKey,
      headers: provider.headers && typeof provider.headers === 'object' ? provider.headers as Record<string, string> : {},
      asrModels,
    })
  }
  if (!all.length) return null
  if (prefer) {
    const selected = all.find((x) => x.id === prefer)
    if (selected) return selected
  }
  const rank = (model: string): number => (/^step-asr$/i.test(model) ? 0 : /whisper/i.test(model) ? 1 : 2)
  all.sort((a, b) => Math.min(...a.asrModels.map(rank)) - Math.min(...b.asrModels.map(rank)))
  return all[0]
}

export function pickAsrModel(provider: VoiceProvider, prefer?: string): string {
  if (prefer && provider.asrModels.includes(prefer)) return prefer
  const rank = (model: string): number => (/^step-asr$/i.test(model) ? 0 : /whisper/i.test(model) ? 1 : 2)
  return [...provider.asrModels].sort((a, b) => rank(a) - rank(b))[0]
}

function localAsrState() {
  return {
    id: VOICE_MODEL_ID, name: VOICE_MODEL_LABEL, model: 'sensevoice-small', installed: false,
    phase: 'idle' as const, completedBytes: 0, totalBytes: VOICE_ASSETS_BYTES, bytes: VOICE_ASSETS_BYTES,
    languages: [...VOICE_MODEL_LANGUAGES], error: LOCAL_ASR_GAP,
  }
}

export async function handleVoiceRoutes(ctx: VoiceRouteContext): Promise<boolean> {
  const { method, path, res, send, json } = ctx
  const rsend = (code: number, obj: unknown): boolean => { send(res, code, obj); return true }
  if (method === 'GET' && path === '/api/voice/model/state') return rsend(200, { ok: true, local: localAsrState() })
  if (method === 'GET' && path === '/api/voice/capability') {
    const providers: VoiceProvider[] = []
    for (const id of Object.keys(ctx.providers || {})) {
      const provider = pickAsrProvider(ctx.providers, id)
      if (provider && !providers.some((x) => x.id === provider.id)) providers.push(provider)
    }
    const usable = providers
      .map((x) => ({ id: x.id, name: x.displayName, models: x.asrModels.filter((model) => !/-stream$/i.test(model)) }))
      .filter((x) => x.models.length > 0)
    return rsend(200, {
      ok: true, local: localAsrState(), providers: usable, ready: usable.length > 0,
      mode: usable.length ? 'api' : 'none',
      ...(usable.length ? {} : { reason: '没有可用的 API 转写模型；本地语音模块也未接入。请在「设置 · 模型」配置支持 ASR 的提供方' }),
    })
  }
  if (path === '/api/voice/transcribe' && method === 'POST') {
    const audioBase64 = String(json.audioBase64 || '')
    if (!audioBase64) return rsend(400, { ok: false, error: '缺少 audioBase64（录音没有送到后端）' })
    const bytes = Buffer.from(audioBase64, 'base64')
    if (!bytes.length) return rsend(400, { ok: false, error: '这段音频是空的（没录到声音）' })
    if (bytes.length > MAX_AUDIO_BYTES) return rsend(413, { ok: false, error: `录音超过 ${MAX_AUDIO_BYTES / 1048576}MB 上限` })
    if (String(json.provider || '') === VOICE_MODEL_ID) return rsend(501, { ok: false, error: LOCAL_ASR_GAP })
    const provider = pickAsrProvider(ctx.providers, String(json.provider || '') || undefined)
    if (!provider) return rsend(409, { ok: false, error: '还没有可用的转写方式：请在「设置 · 模型」配置支持 ASR 的提供方' })
    const model = pickAsrModel(provider, String(json.model || '') || undefined)
    const mime = String(json.mime || 'audio/wav')
    const ext = /webm/.test(mime) ? 'webm' : /ogg/.test(mime) ? 'ogg' : /mp4|m4a/.test(mime) ? 'm4a' : /mpeg|mp3/.test(mime) ? 'mp3' : 'wav'
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(bytes)], { type: mime }), `voice.${ext}`)
    form.append('model', model)
    form.append('response_format', 'json')
    if (json.language) form.append('language', String(json.language))
    let response: Response
    try {
      response = await (ctx.fetch || fetch)(`${provider.baseUrl}/audio/transcriptions`, {
        method: 'POST', headers: { Authorization: `Bearer ${provider.apiKey}`, ...provider.headers },
        body: form, signal: AbortSignal.timeout(90_000),
      })
    } catch (error) {
      return rsend(502, { ok: false, error: `连不上转写服务（${provider.displayName}）：${error instanceof Error ? error.message : String(error)}` })
    }
    const raw = await response.text().catch(() => '')
    if (!response.ok) {
      let message = raw
      try {
        const parsed = JSON.parse(raw) as { error?: { message?: string } | string; message?: string }
        message = (typeof parsed.error === 'string' ? parsed.error : parsed.error?.message) || parsed.message || raw
      } catch { /* 保留上游原文 */ }
      return rsend(response.status === 400 && /no speech/i.test(message) ? 422 : 502, {
        ok: false, error: message ? `${provider.displayName}/${model}：${message}` : `${provider.displayName}/${model} 返回 ${response.status}`,
      })
    }
    let text = ''
    try {
      const parsed = JSON.parse(raw) as { text?: unknown; data?: { text?: unknown } }
      text = String(parsed.text ?? parsed.data?.text ?? '').trim()
    } catch { text = String(raw || '').trim() }
    if (!text) return rsend(200, { ok: false, error: '这次没有识别出文字（可能是没说话或太短），再说一次试试', provider: provider.id, model })
    return rsend(200, { ok: true, text, provider: provider.id, model })
  }
  if (path === '/api/voice/model/download' && method === 'POST') return rsend(501, { ok: false, error: LOCAL_ASR_GAP })
  if (path === '/api/voice/model/cancel' && method === 'POST') return rsend(501, { ok: false, error: LOCAL_ASR_GAP })
  if (path === '/api/voice/model' && method === 'DELETE') return rsend(501, { ok: false, error: LOCAL_ASR_GAP })
  if (method === 'GET' && path === '/api/tts/state') {
    return rsend(200, {
      ok: true, system: false, engine: 'none',
      tts: {
        id: 'melo-tts-local', name: '本地 MeloTTS', dir: TTS_MODEL_DIR_NAME, installed: false,
        phase: 'idle', completedBytes: 0, totalBytes: TTS_ASSETS_BYTES, bytes: TTS_ASSETS_BYTES,
        error: '节点壳尚未接入本地 MeloTTS 模型下载、推理与系统语音桥',
      },
    })
  }
  if ((path === '/api/tts/download' && method === 'POST') || (path === '/api/tts/cancel' && method === 'POST')
    || (path === '/api/tts/model' && method === 'DELETE') || (path === '/api/tts/speak' && method === 'POST')) {
    return rsend(501, { ok: false, error: '节点壳尚未接入本地 MeloTTS 模型下载、推理与系统语音桥' })
  }
  return false
}
