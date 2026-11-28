/**
 * voice-engine.ts — 全应用唯一的一条语音录音链路。
 * ============================================================================
 * 为什么要有这个文件：麦克风此前住在输入栏板块里，于是「点宠物那颗麦克风」只有在
 * **当前页正好挂着输入栏**时才有效（用户 2026-10-25 报的两条都出在这：点语音没反应、
 * 点完像卡住 —— 其实是我们把活儿交给了一块屏上并不存在的板子，谁都没回话）。
 * 现在录音、转写、阶段/音量、宠物的神态都由这一处驱动，任何入口（宠物、侧栏、
 * 输入栏、快捷键）走的都是同一条链路，屏上一定有一块全局录音条在应答。
 *
 * 三条边界：
 *  ① 同一时刻只允许一次录音（重入直接忽略，不开第二条 MediaRecorder —— 两条会抢同一个麦克风）；
 *  ② 转写完成交到「接收方」：调用方给了 sink 就用它（输入栏 = 放进草稿），
 *     否则用默认接收方（= Super Agent 前台总管，用户裁的「所有语音输入都进这条会话」）；
 *  ③ 录不到 / 转写失败必须当场说一句话并让宠物抖一下，不许静默。
 */
import { computed, ref } from 'vue'
import { audioBase64, createSilenceGate, VoiceError, VoiceRecording, VOICE_MAX_SECONDS } from './voice-capture.ts'
import { voiceCapability, voiceTranscribe, type VoiceCapability } from './voice.ts'
import { onTtsSpeaking, ttsStop } from './voice-tts.ts'
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
export type VoicePhase = 'idle' | 'requesting' | 'recording' | 'transcribing' | 'feedback' | 'speaking'
export type VoiceSink = (text: string) => void | Promise<void>

export const voicePhase = ref<VoicePhase>('idle')
export const voiceNote = ref('')
export const voiceSeconds = ref(0)
export const voiceLevels = ref<number[]>(Array.from({ length: 14 }, () => 0.08))
const voiceCap = ref<VoiceCapability | null>(null)
export const voiceActive = computed(() => voicePhase.value !== 'idle')

/** 转写偏好：'local' = 本地 SenseVoice；'' = 让后端自己挑；其余 = 在线模型 id */
const VOICE_PREF_KEY = 'openaziya.voice.pref'
export const voicePref = ref<{ model: string; language: string }>(loadVoicePref())
export const voiceModels = computed<string[]>(() => voiceCap.value?.providers?.[0]?.models || [])
export const voiceLocalReady = computed<boolean>(() => voiceCap.value?.local?.installed === true)
export const voiceLangLabel = computed<string>(
  () => ({ '': '自动', zh: '中文', en: 'English', yue: '粤语', ja: '日本語', ko: '한국어' } as Record<string, string>)[voicePref.value.language] || voicePref.value.language,
)
export const voiceModelLabel = computed<string>(() => {
  if (voicePref.value.model && voicePref.value.model !== 'local') return voicePref.value.model
  if (voicePref.value.model === 'local' || voiceLocalReady.value) return '本地 SenseVoice'
  return '自动'
})

function loadVoicePref(): { model: string; language: string } {
  try {
    const j = JSON.parse(localStorage.getItem(VOICE_PREF_KEY) || '{}') as { model?: unknown; language?: unknown }
    return { model: String(j.model || ''), language: j.language === undefined ? 'zh' : String(j.language) }
  } catch { return { model: '', language: 'zh' } }
}
function saveVoicePref(): void {
  try { localStorage.setItem(VOICE_PREF_KEY, JSON.stringify(voicePref.value)) } catch { /* 存不了不挡录音 */ }
}
export function setVoiceLang(v: string): void { voicePref.value = { ...voicePref.value, language: v }; saveVoicePref() }
export function setVoiceModel(m: string): void { voicePref.value = { ...voicePref.value, model: m }; saveVoicePref() }

/**
 * 免提（连续对话）：开启后录音由「静音断句」自动收（说完停 1.5s 即收，不用手点完成），
 * Super Agent 在她念完回话后也会自动再开麦听下一句 —— 那一半接线在 useTempVoice 里。
 * 关 = 回到「点一下说一句」的老口径。偏好落 localStorage，重开还在。
 */
const HANDSFREE_KEY = 'openaziya.voice.handsfree'
export const voiceHandsFree = ref(loadHandsFree())

function loadHandsFree(): boolean {
  try { return localStorage.getItem(HANDSFREE_KEY) === '1' } catch { return false }
}
export function setVoiceHandsFree(v: boolean): void {
  voiceHandsFree.value = v
  try { localStorage.setItem(HANDSFREE_KEY, v ? '1' : '0') } catch { /* 存不了不挡开关 */ }
}

/**
 * 现读盘上的「倾听」值。给跨窗口的那一侧用（设置窗自己的 ref 是装载时的旧值），
 * 判据本体仍在这一个文件里 —— 别处不要再去抄 HANDSFREE_KEY 那个字面量。
 */
export function handsFreeStored(): boolean { return loadHandsFree() }

/** 免提档的录音上限：比手动的 60s 短 —— 她问完你没接话，麦自己收，循环停下等你点 */
export const VOICE_HANDSFREE_MAX_SECONDS = 25

function voiceFailureText(kind: string): string {
  switch (kind) {
    case 'permission': return '没有麦克风权限：在系统/浏览器里允许本应用使用麦克风后再试'
    case 'deviceMissing': return '没找到可用的麦克风（设备被拔掉或没有输入设备）'
    case 'unavailable': return '这个运行环境不支持录音（缺 MediaRecorder / 麦克风接口）'
    case 'empty': return '这次没有录到声音，再说一次试试'
    case 'cancelled': return '已取消录音'
    case 'interrupted': return '录音被系统中断了（设备被切走），可以重录'
    case 'decode': return '这段录音解不开（编码不被支持），换一种麦克风或重录'
    default: return '录音失败'
  }
}

/** 默认接收方由外部注册（= Super Agent 前台总管）；不注册时落到「放进当前输入栏」那条兜底 */
let defaultSink: VoiceSink | null = null
export function setDefaultVoiceSink(sink: VoiceSink | null): void { defaultSink = sink }
/** 诊断/回归口：默认接收方当前有没有接线（Super Agent 语音隔离后应为 false） */
export function hasDefaultVoiceSink(): boolean { return defaultSink !== null }

let capture: VoiceRecording | null = null
let raf = 0
let ticker: ReturnType<typeof setInterval> | null = null
let autoStop: ReturnType<typeof setTimeout> | null = null
let pendingSink: VoiceSink | null = null
let lastPetAt = 0
const cfg = buildConnectionConfig()

/** 阶段/音量报给桌面宠物：它据此戴耳机、声波跟音量走、录完再摘下来 */
export function petVoiceReport(phase: string, level?: number): void {
  try {
    ;(window as unknown as { electron?: { petReportVoice?: (s: { phase: string; level?: number }) => void } })
      .electron?.petReportVoice?.({ phase, ...(typeof level === 'number' ? { level } : {}) })
  } catch { /* 桥不在（浏览器里跑） */ }
}

/**
 * 宠物此刻在不在屏上。唯一真值源是主进程那一份 pet-state（渲染层一律现问，不缓存第二份 ——
 * 缓了就会在「他从宠物右键菜单藏掉宠物」之后继续当成开着）。
 * 桥不在（纯浏览器/dev 无 Electron）就是没宠物：回 false。
 */
export async function petVisibleOnScreen(): Promise<boolean> {
  const get = (window as unknown as { electron?: { petGetState?: () => Promise<unknown> } })
    .electron?.petGetState
  if (typeof get !== 'function') return false
  try {
    const s = (await get()) as { enabled?: unknown } | undefined
    return s?.enabled === true
  } catch { return false }
}

function stopLoops(): void {
  if (raf) { cancelAnimationFrame(raf); raf = 0 }
  if (ticker) { clearInterval(ticker); ticker = null }
  if (autoStop) { clearTimeout(autoStop); autoStop = null }
}
function goIdle(): void {
  stopLoops()
  capture = null
  pendingSink = null
  voicePhase.value = 'idle'
  voiceNote.value = ''
  voiceSeconds.value = 0
  voiceLevels.value = Array.from({ length: 14 }, () => 0.08)
}
/** 把界面收回收起态（换页/关掉浮层/测试用的清场都走这一条，不另写一遍复位） */
export function goVoiceIdle(): void { goIdle() }
function fail(note: string): void {
  stopLoops()
  capture = null
  pendingSink = null
  voiceNote.value = note
  voicePhase.value = 'feedback'
  petVoiceReport('feedback')
  setTimeout(() => { if (voicePhase.value === 'feedback') goIdle() }, 6000)
}

export async function refreshVoiceCapability(): Promise<VoiceCapability> {
  voiceCap.value = await voiceCapability(cfg)
  return voiceCap.value
}

/**
 * 开录。`sink` = 这段话说完之后交给谁；不给就走默认接收方（Super Agent）。
 * 正在等授权/在录/在转写 ⇒ 直接返回 false（这一次点击被忽略，绝不开第二条录音）。
 */
export async function startVoice(sink?: VoiceSink): Promise<boolean> {
  // 插话（barge-in）：她在说的时候再按麦克风 = 先让她闭嘴再听 —— Qoder CN 的
  // `interruptPlayback` + 「user is speaking 期间不许造回复」同一条口径。
  if (voicePhase.value === 'speaking') { ttsStop(); goIdle() }
  if (voicePhase.value !== 'idle' && voicePhase.value !== 'feedback') return false
  voiceNote.value = ''
  if (!voiceCap.value) await refreshVoiceCapability().catch(() => null)
  const cap = voiceCap.value
  if (!cap || !cap.ready) {
    fail(cap?.reason || '没有可用的语音转写模型：到「设置 · 桌面宠物与语音」里配一个')
    return false
  }
  if (!VoiceRecording.supported()) { fail(voiceFailureText('unavailable')); return false }
  const rec = new VoiceRecording()
  capture = rec
  pendingSink = sink || defaultSink || null
  voicePhase.value = 'requesting'
  petVoiceReport('requesting')
  try {
    await rec.start((err) => { if (capture === rec) fail(voiceFailureText(err.kind)) })
    if (capture !== rec) { await rec.cancel(); return false }
    voicePhase.value = 'recording'
    petVoiceReport('recording')
    const startedAt = Date.now()
    // 免提档才有断句门：说完自动收（说完停 1.5s）；手动态保持老口径，收不收由用户点
    const gate = voiceHandsFree.value ? createSilenceGate() : null
    const tick = (): void => {
      if (capture !== rec) return
      const level = Math.min(1, rec.amplitude() * 4)
      voiceLevels.value = [...voiceLevels.value.slice(1), Math.max(0.08, level)]
      if (gate && gate.feed(level, performance.now()).stop) { void stopVoice(); return }
      const now = performance.now()
      if (now - lastPetAt > 120) { lastPetAt = now; petVoiceReport('recording', level) }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    ticker = setInterval(() => { voiceSeconds.value = Math.max(0, Math.round((Date.now() - startedAt) / 1000)) }, 250)
    autoStop = setTimeout(() => { void stopVoice() }, (voiceHandsFree.value ? VOICE_HANDSFREE_MAX_SECONDS : VOICE_MAX_SECONDS) * 1000)
    return true
  } catch (e) {
    fail(e instanceof VoiceError ? voiceFailureText(e.kind) : (e instanceof Error ? e.message : String(e)))
    return false
  }
}

/** 停止并转写；转写文字交给这次（或默认）的接收方 */
export async function stopVoice(): Promise<void> {
  const rec = capture
  if (!rec || voicePhase.value !== 'recording') return
  const sink = pendingSink || defaultSink
  voicePhase.value = 'transcribing'
  petVoiceReport('transcribing')
  stopLoops()
  try {
    const wav = await rec.stop()
    capture = null
    // 选了某个在线模型就把它的提供方一起带上：不带的话后端只认「没点名 provider = 本地优先」，
    // 于是菜单里选在线模型等于没选。
    const chosen = voicePref.value.model
    const providerId = chosen === 'local'
      ? 'sensevoice-local'
      : chosen
        ? (voiceCap.value?.providers.find((p) => p.models.includes(chosen))?.id || '')
        : ''
    const out = await voiceTranscribe(cfg, {
      audioBase64: audioBase64(wav), mime: 'audio/wav', language: voicePref.value.language,
      ...(chosen && chosen !== 'local' ? { model: chosen } : {}),
      ...(providerId ? { provider: providerId } : {}),
    })
    if (!out.ok || !out.text) { fail(out.error || '转写没有返回文字'); return }
    goIdle()
    if (!sink) { fail('这句话没处可交：Super Agent 没接上'); return }
    await sink(out.text)
  } catch (e) {
    capture = null
    fail(e instanceof VoiceError ? voiceFailureText(e.kind) : (e instanceof Error ? e.message : String(e)))
  }
}

/** 取消这次录音（Esc / 关掉浮层）：话说一半不算数 */
export async function cancelVoice(): Promise<void> {
  const rec = capture
  if (!rec) { goIdle(); return }
  capture = null
  stopLoops()
  await rec.cancel().catch(() => undefined)
  goIdle()
  petVoiceReport('idle')
}

/** Esc 取消；页面藏起来时按「中断」处理，不留一条暗录 */
let installed = false
let offSpeakingHook: (() => void) | null = null
export function installVoiceGlobalKeys(): () => void {
  if (installed) return () => { /* 只装一次 */ }
  installed = true
  // 她在说话 ⇒ 界面与宠物都要知道（说完自动回待机，与 Qoder CN 的 playbackDrained → listening 同形）
  offSpeakingHook = onTtsSpeaking((on) => {
    if (on) {
      // 「开始说话」这一件事是权威事件：哪怕界面还停在 transcribing（接待员的回话是
      // 在同一个异步流程里播出来的，2026-10-25 真机走查就是这么漏掉 speaking 这一档的），也要切过去。
      if (voicePhase.value !== 'recording' && voicePhase.value !== 'requesting') {
        voicePhase.value = 'speaking'
        voiceNote.value = ''
        petVoiceReport('speaking')
      }
      return
    }
    if (voicePhase.value === 'speaking') { goIdle(); petVoiceReport('idle') }
  })
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return
    if (voicePhase.value === 'recording' || voicePhase.value === 'requesting') { e.preventDefault(); void cancelVoice() }
  }
  const onVisibility = (): void => { if (document.hidden && voicePhase.value !== 'transcribing') void cancelVoice() }
  // 整个窗口失焦（切到别的应用）按「中断」处理：不留一条听不见的暗录。
  // 注意是 window 的 blur，不是输入框失焦 —— 点浮层上那颗「完成」也会让输入框失焦。
  const onBlur = (): void => { if (voicePhase.value === 'recording') void cancelVoice() }
  window.addEventListener('keydown', onKey)
  window.addEventListener('blur', onBlur)
  document.addEventListener('visibilitychange', onVisibility)
  return () => {
    installed = false
    offSpeakingHook?.()
    offSpeakingHook = null
    window.removeEventListener('keydown', onKey)
    window.removeEventListener('blur', onBlur)
    document.removeEventListener('visibilitychange', onVisibility)
  }
}
