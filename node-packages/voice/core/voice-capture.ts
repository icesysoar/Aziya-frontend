/**
 * voice-capture.ts — 语音输入的前半截：麦克风 → 单声道 16k WAV（浏览器侧，零后端依赖）。
 * ============================================================================
 * 形状对齐 dsh 的 client-ui-voice-input/audio.ts（MediaRecorder 采集 + WebAudio 读电平 +
 * 编 16k 单声道 PCM16 WAV），但刻意**不搬**它的 provider/准备态那一整套 ——
 * 我们的转写在服务端一跳（见 mock/routes-voice.ts），前端只管录得准、传得对。
 * 三条口径：
 * ① 编码器是纯函数（encodeWave / audioBase64）—— 能被单测，不靠麦克风；
 * ② 采集中途失败分得清「没授权 / 没设备 / 被中断 / 取消了」，报错文案由界面决定；
 * ③ 停止才解码（边录边解码是 O(n²)，且 MediaRecorder 的 webm 头只有末段才完整）。
 */

/** 采集失败的种类（界面按这个翻人话，不在错误里塞文案） */
export type VoiceFailureKind = 'unavailable' | 'permission' | 'deviceMissing' | 'empty' | 'cancelled' | 'interrupted' | 'decode'

export class VoiceError extends Error {
  // 不用构造参数属性（Node 的 strip-only TS 模式不支持，见 goal-store/plan-store 同一条注释）
  readonly kind: VoiceFailureKind
  constructor(kind: VoiceFailureKind) {
    super(kind)
    this.kind = kind
    this.name = 'VoiceError'
  }
}

/** 把 -1..1 的单声道样本编成 16k / 16bit / 单声道 WAV（宿主那边只认这个） */
export function encodeWave(samples: Float32Array, sampleRate = 16000): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const view = new DataView(bytes.buffer)
  const text = (at: number, value: string): void => { for (let i = 0; i < value.length; i++) bytes[at + i] = value.charCodeAt(i) }
  text(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); text(8, 'WAVE'); text(12, 'fmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, Math.round(v * (v < 0 ? 32768 : 32767)), true)
  }
  return bytes
}

/** 后端 JSON 走 base64（不带 data: 前缀） */
export function audioBase64(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}

/** 采集参数（上限与后端的 12MB 一致留出余量） */
export const VOICE_MAX_SECONDS = 60

/**
 * 免提（连续对话）的静音断句门：录音循环每帧喂一次电平，判定「说完了」。
 * 阈值作用在**波形条同一口径**的电平上（RMS × 4 归一到 0..1，见 voice-engine 的 tick）。
 * 三条口径：
 *  ① 迟滞 —— 「算说话」用高阈值（VOICE_SPEECH_LEVEL），「算安静」用更低的
 *     （VOICE_SILENCE_LEVEL）：中间地带按「还在说/在收尾」算，不收也不累计，
 *     免得拖尾元音被当安静提前掐断，也免得环境噪声被当说话；
 *  ② 有过话才可能收（spoke=false 永不 stop）—— 开麦即静的纯空录交还给 60s 上限兜底；
 *  ③ 累计有声 ≥ VOICE_MIN_SPEECH_MS 才收 —— 一声咳嗽/碰麦不至于把麦收走。
 * 收不收是建议：调用方（引擎 tick）拿到 stop=true 自己走 stopVoice()，手动「完成」永远可用。
 */
export const VOICE_SPEECH_LEVEL = 0.12
export const VOICE_SILENCE_LEVEL = 0.07
export const VOICE_SILENCE_MS = 1500
export const VOICE_MIN_SPEECH_MS = 400

export interface SilenceRead { speech: boolean; stop: boolean }

export class SilenceGate {
  private lastAt = 0
  /** 最近一次「有声」的时刻：安静时长从它起算 */
  private loudAt = 0
  /** 累计有声时长（毫秒）：只累计达到说话阈值的帧，咳嗽这类短促噪声凑不够 */
  private speechMs = 0
  private spoke = false

  feed(level: number, now: number): SilenceRead {
    const dt = this.lastAt > 0 ? Math.min(200, now - this.lastAt) : 0
    this.lastAt = now
    if (level >= VOICE_SPEECH_LEVEL) {
      this.spoke = true
      this.loudAt = now
      this.speechMs += dt
    }
    const quiet = this.spoke && level <= VOICE_SILENCE_LEVEL && now - this.loudAt >= VOICE_SILENCE_MS
    return { speech: this.spoke, stop: quiet && this.speechMs >= VOICE_MIN_SPEECH_MS }
  }
}

export function createSilenceGate(): SilenceGate { return new SilenceGate() }

type LevelReader = { amplitude: () => number }

/**
 * 一次录音：getUserMedia + MediaRecorder；停止后解码并按 16k 重采样成 WAV。
 * 资源释放只有一条路（dispose）：轨停 → 录音器停 → AudioContext 关。
 */
export class VoiceRecording {
  private stream: MediaStream | null = null
  private recorder: MediaRecorder | null = null
  private context: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private samples = new Float32Array(256)
  private chunks: Blob[] = []
  private stopped: Promise<Blob> | null = null
  private aborted = false
  private onEnded: ((err: VoiceError) => void) | null = null
  startedAt = 0

  static supported(): boolean {
    return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'
  }

  /** 开始录音；`onError` 收「录到一半设备被拔/被系统收回」这一类 */
  async start(onError?: (err: VoiceError) => void): Promise<void> {
    if (!VoiceRecording.supported()) throw new VoiceError('unavailable')
    this.onEnded = onError || null
    this.aborted = false
    this.chunks = []
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      })
    } catch (e) {
      const name = e instanceof DOMException ? e.name : ''
      if (name === 'NotAllowedError' || name === 'SecurityError') throw new VoiceError('permission')
      if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') throw new VoiceError('deviceMissing')
      throw new VoiceError('unavailable')
    }
    if (this.aborted) { stream.getTracks().forEach((t) => t.stop()); throw new VoiceError('cancelled') }
    this.stream = stream
    try {
      this.context = new AudioContext()
      this.analyser = this.context.createAnalyser()
      this.analyser.fftSize = 256
      this.context.createMediaStreamSource(stream).connect(this.analyser)
      for (const track of stream.getTracks()) {
        track.addEventListener('ended', () => { if (!this.aborted) this.interrupted() })
      }
      const type = typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : undefined
      this.recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
      this.recorder.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) this.chunks.push(ev.data) }
      this.recorder.onerror = () => this.interrupted()
      this.stopped = new Promise<Blob>((resolve, reject) => {
        this.recorder!.onstop = () => {
          const blob = new Blob(this.chunks, { type: this.recorder?.mimeType || 'audio/webm' })
          if (!blob.size) reject(new VoiceError('empty'))
          else resolve(blob)
        }
      })
      this.recorder.start(250)
      this.startedAt = Date.now()
    } catch (e) {
      await this.dispose()
      throw e instanceof VoiceError ? e : new VoiceError('unavailable')
    }
  }

  /** 当前 RMS 电平（0..1）—— 波形条只读它，不另起一份计时/采样 */
  amplitude(): number {
    if (!this.analyser) return 0
    this.analyser.getFloatTimeDomainData(this.samples)
    let sum = 0
    for (const s of this.samples) sum += s * s
    return Math.sqrt(sum / this.samples.length)
  }

  /** 停止并交回 16k WAV；没录到东西抛 empty */
  async stop(): Promise<Uint8Array> {
    const rec = this.recorder
    if (!rec || !this.stopped) throw new VoiceError('unavailable')
    if (rec.state !== 'inactive') rec.stop()
    const blob = await this.stopped.catch((e) => { throw e instanceof VoiceError ? e : new VoiceError('empty') })
    const wav = await toWav16k(blob, this.context)
    await this.dispose()
    if (!wav.length) throw new VoiceError('empty')
    return wav
  }

  /** 取消：不产出任何音频 */
  async cancel(): Promise<void> {
    this.aborted = true
    try { if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop() } catch { /* 已停 */ }
    await this.dispose()
  }

  private interrupted(): void {
    if (this.aborted) return
    const cb = this.onEnded
    this.onEnded = null
    void this.dispose()
    try { cb?.(new VoiceError('interrupted')) } catch { /* 调用方自己的错 */ }
  }

  /** 幂等释放（停止与取消共用；AudioContext.close 失败不盖住录音结果） */
  async dispose(): Promise<void> {
    const rec = this.recorder
    this.recorder = null
    this.analyser = null
    if (rec) { try { rec.ondataavailable = null; rec.onstop = null; rec.onerror = null } catch { /* 已释放 */ } }
    if (this.stream) { for (const t of this.stream.getTracks()) { try { t.stop() } catch { /* 已停 */ } } this.stream = null }
    const ctx = this.context
    this.context = null
    if (ctx && ctx.state !== 'closed') { try { await ctx.close() } catch { /* close 失败不影响结果 */ } }
  }
}

/**
 * 把 MediaRecorder 的 webm/ogg 解码成单声道，再按 16k 重采样。
 * 为什么用 OfflineAudioContext：它一次就能做「混单声道 + 重采样」，不用手写重采样器；
 * 不吃实时的输出设备（这段不播放）。
 */
async function toWav16k(blob: Blob, reuse?: AudioContext | null): Promise<Uint8Array> {
  const buffer = await blob.arrayBuffer()
  const Ctx = (typeof window !== 'undefined' ? (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined) as typeof AudioContext | undefined
  let decodeCtx: AudioContext | OfflineAudioContext | null = reuse || null
  try {
    if (!decodeCtx) {
      if (!Ctx) throw new VoiceError('decode')
      decodeCtx = new Ctx()
    }
    const decoded = await decodeCtx.decodeAudioData(buffer.slice(0))
    const frames = Math.max(1, Math.ceil(decoded.duration * 16000))
    const offline = new OfflineAudioContext(1, frames, 16000)
    const src = offline.createBufferSource()
    const mono = offline.createBuffer(1, decoded.length, decoded.sampleRate)
    const out = mono.getChannelData(0)
    if (decoded.numberOfChannels === 1) {
      out.set(decoded.getChannelData(0))
    } else {
      for (let c = 0; c < decoded.numberOfChannels; c++) {
        const data = decoded.getChannelData(c)
        for (let i = 0; i < data.length; i++) out[i] += data[i] / decoded.numberOfChannels
      }
    }
    src.buffer = mono
    src.connect(offline.destination)
    src.start()
    const rendered = await offline.startRendering()
    return encodeWave(rendered.getChannelData(0), 16000)
  } catch (e) {
    if (e instanceof VoiceError) throw e
    throw new VoiceError('decode')
  } finally {
    // 采集用的 context 归 dispose 关；这里只关自己临时开的那一个
    if (decodeCtx && decodeCtx !== reuse && 'close' in decodeCtx) { try { await decodeCtx.close() } catch { /* ignore */ } }
  }
}
