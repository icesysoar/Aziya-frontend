/**
 * voice-call.ts — 语音通话：麦克风常开、边说边出字的实时链路（临时会话专用）。
 * ============================================================================
 * 参考 Qoder CN 的 Live Voice：16k 单声道 PCM 每 40ms 一块、说完自动断句、
 * 回话按句合成按句播、说话期间你一开口就把她打断。
 * 三条边界：
 *  ① 不碰助手/派单 —— 通话是「和一个人说话」，不是给谁派活（用户 2026-10-28 裁）；
 *  ② 转写与合成仍走既有后端（/api/voice/transcribe、/api/tts/speak），不另起云服务；
 *  ③ 任何一步失败都如实说一句并回到「正在听」，不静默吞掉。
 */
import type { ConnectionConfig } from '../../../src/core-types.ts'
import { voiceTranscribe } from './voice.ts'
import { audioBase64, createSilenceGate, encodeWave, VOICE_MAX_SECONDS } from './voice-capture.ts'
import { abortSpeechStream, beginSpeechStream, endSpeechStream, pushSpeechSentence, setSpeechLevelTap, speechLevel, stripForSpeech } from './voice-tts.ts'
export type CallPhase = 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'error'

const CALL_BARGE_LEVEL = 0.16
const CALL_BARGE_MS = 200
const CALL_SPEECH_GRACE_MS = 500
const CALL_MAX_UTTERANCE_S = 20
const CALL_PARTIAL_EVERY_MS = 1100
const CALL_PARTIAL_MIN_S = 0.7

/** 一块 640 帧 = 40ms@16k（与 Qoder 同尺寸：够小才有实时感，又不会被 IPC 淹掉） */
const FRAME = 640
const WORKLET = `class AziyaCallCapture extends AudioWorkletProcessor{
  constructor(){super();this.buf=new Float32Array(${FRAME});this.off=0}
  process(inputs){const ch=inputs[0]&&inputs[0][0];if(!ch)return true;
    for(let i=0;i<ch.length;i++){this.buf[this.off++]=ch[i];
      if(this.off===this.buf.length){const out=this.buf;this.buf=new Float32Array(${FRAME});this.off=0;this.port.postMessage({samples:out},[out.buffer])}}
    return true}}
registerProcessor('aziya-call-capture',AziyaCallCapture)`

/**
 * 流式回话的增量切句：只切「已经完整」的句子，尾巴留在 next 里。
 * 与 tts.ts 的 splitForSpeech 分工不同 —— 那边拿到的是整段，这里拿到的是逐 token 的碎片。
 */
export function takeSentences(buffer: string, flush = false): { chunks: string[]; next: string } {
  const chunks: string[] = []
  let rest = String(buffer || '')
  const re = /[。！？!?；;\n]/
  for (;;) {
    const m = re.exec(rest)
    if (!m) break
    const cut = m.index + 1
    const head = rest.slice(0, cut).trim()
    rest = rest.slice(cut)
    if (head.replace(/[\s。！？!?；;]/g, '')) chunks.push(head)
  }
  if (flush && rest.trim()) { chunks.push(rest.trim()); rest = '' }
  return { chunks, next: rest }
}

export interface SseRead { deltas: string[]; rest: string; done: boolean; error?: string }

/** 读 SSE 缓冲：返回正文增量、未收完的尾巴、以及「流已经结束」 */
export function readSse(buffer: string): SseRead {
  const deltas: string[] = []
  // 帧分隔按 SSE 规范两种换行都认（服务端现在发 \n\n，但别让 \r\n 的代理把整条流读丢）
  let rest = String(buffer || '').replace(/\r\n/g, '\n')
  let done = false
  let error: string | undefined
  for (;;) {
    const at = rest.indexOf('\n\n')
    if (at < 0) break
    const block = rest.slice(0, at)
    rest = rest.slice(at + 2)
    const line = block.split('\n').find((l) => l.trim().startsWith('data:'))
    if (!line) continue
    const raw = line.trim().slice(5).trim()
    if (raw === '[DONE]') { done = true; continue }
    try {
      const j = JSON.parse(raw) as { ok?: boolean; delta?: unknown; done?: unknown; error?: unknown }
      if (typeof j.delta === 'string' && j.delta) deltas.push(j.delta)
      if (j.ok === false) error = String(j.error || '模型没有回话')
      if (j.done === true) done = true
    } catch { /* 非 JSON 的注释帧跳过 */ }
  }
  return { deltas, rest, done, error }
}

export interface CallOptions {
  cfg: ConnectionConfig
  model: string
  provider?: string
  systemPrompt: string
  history: Array<{ role: string; content: string }>
  temperature?: number
  maxTokens?: number
}

export interface CallHooks {
  onPhase?: (phase: CallPhase, note?: string) => void
  onLevel?: (level: number, spectrum?: number[]) => void
  onPartial?: (text: string) => void
  onCaption?: (text: string) => void
  onUserTurn?: (text: string) => void
  onAssistantTurn?: (text: string) => void
  onError?: (message: string) => void
}

function levelOf(samples: Float32Array): number {
  let sum = 0
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
  return Math.min(1, Math.sqrt(sum / Math.max(1, samples.length)) * 4)
}

function spectrumOf(samples: Float32Array, bars = 14): number[] {
  const out: number[] = []
  const step = Math.max(1, Math.floor(samples.length / bars))
  for (let b = 0; b < bars; b++) {
    let peak = 0
    for (let i = b * step; i < Math.min(samples.length, (b + 1) * step); i++) peak = Math.max(peak, Math.abs(samples[i]))
    out.push(Math.min(1, peak * 3))
  }
  return out
}

/** 一场语音通话。生命周期：start → (listening ⇄ thinking → speaking)… → stop */
export class VoiceCall {
  private opts: CallOptions
  private hooks: CallHooks
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private node: AudioWorkletNode | null = null
  private sink: GainNode | null = null
  private phase: CallPhase = 'idle'
  private utt = new Float32Array(0)
  private gate = createSilenceGate()
  private gen = 0
  private partialTimer: ReturnType<typeof setInterval> | null = null
  private partialBusy = false
  private replyAbort: AbortController | null = null
  private speechToken = 0
  private speechStartedAt = 0
  private loudSince = 0
  private muted = false
  private stopping = false
  /** 这场通话自己的对话流水（开场那份历史 + 本场每一轮）—— 只取开场快照会让第二轮失忆 */
  private turns: Array<{ role: string; content: string }>

  constructor(opts: CallOptions, hooks: CallHooks = {}) {
    this.opts = opts
    this.hooks = hooks
    this.turns = [...(opts.history || [])]
  }

  get currentPhase(): CallPhase { return this.phase }

  private setPhase(p: CallPhase, note?: string): void {
    this.phase = p
    this.hooks.onPhase?.(p, note)
  }

  get isMuted(): boolean { return this.muted }

  /** 开麦：先要权限、再起工作线程；任何一步失败都把人话递出去 */
  async start(): Promise<boolean> {
    if (this.phase !== 'idle' && this.phase !== 'error') return false
    this.setPhase('connecting')
    setSpeechLevelTap(true)
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
        video: false,
      })
      if (this.stopping) { media.getTracks().forEach((t) => t.stop()); return false }
      this.stream = media
      const ctx = new AudioContext({ sampleRate: 16000 })
      this.ctx = ctx
      if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined)
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }))
      try { await ctx.audioWorklet.addModule(url) } finally { URL.revokeObjectURL(url) }
      const src = ctx.createMediaStreamSource(media)
      const node = new AudioWorkletNode(ctx, 'aziya-call-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
      const sink = ctx.createGain()
      sink.gain.value = 0
      node.port.onmessage = (ev: MessageEvent) => this.onFrame((ev.data as { samples?: Float32Array }).samples)
      src.connect(node)
      node.connect(sink)
      sink.connect(ctx.destination)
      this.node = node
      this.sink = sink
      this.gate = createSilenceGate()
      this.partialTimer = setInterval(() => { void this.partialTick() }, CALL_PARTIAL_EVERY_MS)
      this.setPhase('listening')
      this.hooks.onPartial?.('')
      return true
    } catch (e) {
      const name = e instanceof DOMException ? e.name : ''
      const msg = name === 'NotAllowedError' || name === 'SecurityError'
        ? '没有麦克风权限：允许本应用使用麦克风后再试'
        : name === 'NotFoundError'
          ? '没找到可用的麦克风'
          : `麦克风没打开：${e instanceof Error ? e.message : String(e)}`
      this.hooks.onError?.(msg)
      this.setPhase('error', msg)
      await this.stop()
      return false
    }
  }

  private onFrame(samples?: Float32Array): void {
    if (!samples || this.stopping || this.phase === 'idle') return
    const level = levelOf(samples)
    this.hooks.onLevel?.(level, spectrumOf(samples))
    if (this.muted) return
    if (this.phase === 'speaking') {
      // 插话：她说的时候你开口 —— 等一个宽限期躲开喇叭刚起声的回授
      const now = performance.now()
      if (now - this.speechStartedAt < CALL_SPEECH_GRACE_MS) { this.loudSince = 0; return }
      if (level >= CALL_BARGE_LEVEL) {
        if (!this.loudSince) this.loudSince = now
        if (now - this.loudSince >= CALL_BARGE_MS) this.interrupt()
      } else this.loudSince = 0
      return
    }
    if (this.phase !== 'listening') return
    this.utt = concat(this.utt, samples)
    const { stop } = this.gate.feed(level, performance.now())
    if (stop || this.utt.length > 16000 * CALL_MAX_UTTERANCE_S) void this.finishUtterance()
  }

  /** 中断她：闭嘴、撤掉流、马上回到听（用户插话与「打断」键同一条） */
  interrupt(): void {
    this.replyAbort?.abort()
    this.replyAbort = null
    abortSpeechStream(this.speechToken)
    this.utt = new Float32Array(0)
    this.gate = createSilenceGate()
    this.loudSince = 0
    if (this.phase === 'speaking' || this.phase === 'thinking') this.setPhase('listening')
  }

  setMuted(on: boolean): void {
    this.muted = on
    try { for (const t of this.stream?.getTracks() || []) t.enabled = !on } catch { /* 轨道已停 */ }
    if (!on) { this.utt = new Float32Array(0); this.gate = createSilenceGate() }
  }

  private async partialTick(): Promise<void> {
    if (this.partialBusy || this.muted || this.phase !== 'listening') return
    if (this.utt.length < 16000 * CALL_PARTIAL_MIN_S) return
    const gen = this.gen
    const wav = encodeWave(this.utt, 16000)
    this.partialBusy = true
    try {
      const out = await voiceTranscribe(this.opts.cfg, { audioBase64: audioBase64(wav), mime: 'audio/wav', language: 'zh' })
      if (gen === this.gen && out.ok && out.text) this.hooks.onPartial?.(out.text)
    } catch { /* 半截转写失败不打断这一轮 */ } finally { this.partialBusy = false }
  }

  private async finishUtterance(): Promise<void> {
    if (this.phase !== 'listening') return
    const samples = this.utt
    this.utt = new Float32Array(0)
    this.gate = createSilenceGate()
    if (samples.length < 16000 * 0.25) return
    this.gen++
    this.setPhase('thinking')
    try {
      const out = await voiceTranscribe(this.opts.cfg, {
        audioBase64: audioBase64(encodeWave(samples, 16000)), mime: 'audio/wav', language: 'zh',
      })
      if (this.stopping) return
      if (!out.ok || !out.text) {
        if (out.error) this.hooks.onError?.(out.error)
        this.setPhase('listening')
        return
      }
      this.hooks.onPartial?.(out.text)
      await this.send(out.text)
    } catch (e) {
      this.hooks.onError?.(`这一句没转出来：${e instanceof Error ? e.message : String(e)}`)
      this.setPhase('listening')
    }
  }

  /** 一轮：流式出字 → 按句合成 → 播完回到听（与 Qoder 的 transcript/audio/state 三件套同义） */
  private async send(text: string): Promise<void> {
    this.hooks.onUserTurn?.(text)
    this.turns.push({ role: 'user', content: text })
    this.replyAbort?.abort()
    const abort = new AbortController()
    this.replyAbort = abort
    this.speechToken = beginSpeechStream()
    const pref = { mode: 'voice' as const, rate: 1.05 }
    let full = ''
    let buf = ''
    try {
      const res = await fetch(`${this.opts.cfg.httpBase}/api/agent/llm/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: abort.signal,
        body: JSON.stringify({
          model: this.opts.model,
          ...(this.opts.provider ? { provider: this.opts.provider } : {}),
          system_prompt: this.opts.systemPrompt,
          user_prompt: buildDialogue(this.turns.slice(0, -1), text),
          temperature: this.opts.temperature ?? 0.7,
          max_tokens: this.opts.maxTokens ?? 700,
        }),
      })
      if (!res.ok || !res.body) throw new Error(`模型服务回了 HTTP ${res.status}`)
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let acc = ''
      this.setPhase('thinking')
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        acc += dec.decode(value, { stream: true })
        const r = readSse(acc)
        acc = r.rest
        if (r.error) throw new Error(r.error)
        for (const d of r.deltas) {
          if (abort.signal.aborted) break
          full += d
          buf += d
          const { chunks, next } = takeSentences(buf)
          buf = next
          for (const c of chunks) {
            this.hooks.onCaption?.(c)
            if (this.phase !== 'speaking') { this.phase = 'speaking'; this.speechStartedAt = performance.now(); this.hooks.onPhase?.('speaking') }
            pushSpeechSentence(c, this.speechToken, pref)
          }
          if (full.length <= 240) this.hooks.onCaption?.(full)
        }
        if (r.done) break
      }
      if (abort.signal.aborted) return
      const tail = takeSentences(buf, true)
      for (const c of tail.chunks) {
        this.hooks.onCaption?.(c)
        if (this.phase !== 'speaking') { this.phase = 'speaking'; this.speechStartedAt = performance.now(); this.hooks.onPhase?.('speaking') }
        pushSpeechSentence(c, this.speechToken, pref)
      }
      const clean = stripForSpeech(full)
      if (!clean.trim()) throw new Error('模型这一轮没有吐出正文')
      this.turns.push({ role: 'assistant', content: clean })
      this.hooks.onAssistantTurn?.(clean)
      if (this.phase !== 'speaking') this.setPhase('speaking')
      await endSpeechStream(this.speechToken)
      if (!this.stopping && !abort.signal.aborted && this.phase === 'speaking') this.setPhase('listening')
    } catch (e) {
      if (abort.signal.aborted) return
      this.hooks.onError?.(e instanceof Error ? e.message : String(e))
      this.setPhase('listening')
    } finally {
      if (this.replyAbort === abort) this.replyAbort = null
    }
  }

  /** 关麦收场（幂等）：停铃、停流、停轨道、还原电平接线 */
  async stop(): Promise<void> {
    if (this.stopping) return
    this.stopping = true
    this.gen++
    this.replyAbort?.abort()
    this.replyAbort = null
    if (this.partialTimer) { clearInterval(this.partialTimer); this.partialTimer = null }
    abortSpeechStream(this.speechToken)
    setSpeechLevelTap(false)
    try { this.node && (this.node.port.onmessage = null) } catch { /* 已释放 */ }
    try { this.node?.disconnect(); this.sink?.disconnect() } catch { /* 已释放 */ }
    try { this.stream?.getTracks().forEach((t) => t.stop()) } catch { /* 已停 */ }
    const ctx = this.ctx
    this.ctx = null
    this.stream = null
    this.node = null
    this.sink = null
    if (ctx && ctx.state !== 'closed') await ctx.close().catch(() => undefined)
    this.utt = new Float32Array(0)
    this.setPhase('idle')
  }
}

function concat(a: Float32Array, b: Float32Array): Float32Array<ArrayBuffer> {
  const out = new Float32Array(a.length + b.length)
  out.set(a)
  out.set(b, a.length)
  return out
}

/** 对话窗口：最近 16 句，超长截断（模型上下文不该被一场电话撑爆） */
export function buildDialogue(history: Array<{ role: string; content: string }>, said: string): string {
  const lines = history.slice(-16).map((m) => `${m.role === 'user' ? '用户' : '你'}：${String(m.content || '').slice(0, 300)}`)
  lines.push(`用户：${said}`)
  return lines.join('\n')
}

export const VOICE_CALL_PERSONA = [
  '你是桌面宠物「小芽」，正在和主人语音通话。',
  '规则：只说口语、短句，一次不超过三句；不要 Markdown、不要列表、不要代码块；',
  '主人问技术问题就直说结论，需要材料时提醒他切回文字窗口；听不清就追问一句。',
  '用中文回答（主人说英文则用英文）。',
].join('\n')

/** 麦克风一直开着时的电平读数（宠物说话时的嘴型也用它） */
export function speakingLevel(): number { return speechLevel() }
