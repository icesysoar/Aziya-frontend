/**
 * tts.ts — 把助手的回复读出来（Qoder CN 那种有声音的对话）。
 * ============================================================================
 * 引擎在**本机**：Electron 的 Web Speech 在这台机器上一个音色都没有（实测 synthesis-failed），
 * 所以朗读走与语音转写同一条路 —— 后端加载 MeloTTS 小模型，渲染层把文字分句发过去，
 * 拿回 WAV 用 <audio> 播。模型没下载时安静地不读（设置页有下载入口）。
 *
 * 三种模式（决定「哪一轮念」）：
 *   · off   —— 不读；
 *   · voice —— 只有**这一轮是语音说进来的**才读（默认；对应「语音输入后要有声音」）；
 *   · all   —— 每轮回复都读。
 *
 * 模式之上还有一道**前置闸**（用户 2026-10-26 裁定：平时打字不要念，只有宠物对话那一套才出声）：
 * 宠物浮窗开着 且 倾听（免提连续对话）开着，两者缺一就一个音节都不出。闸由接线那侧注册
 * （setSpeechGate），本模块因此不认识宠物与语音引擎 —— 否则这里就多出两条跨模块的依赖边。
 */
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
import { restFetch } from '../../net/core/net-rest.ts'
export type TtsMode = 'off' | 'voice' | 'all'
export interface TtsPref {
  mode: TtsMode
  rate: number
}
export interface SpeechMessageLike { role?: string; content?: unknown; streaming?: boolean }

export const TTS_PREF_KEY = 'openaziya.tts.pref'
export const TTS_MAX_CHARS = 600
/** 单句上限（后端 /api/tts/speak 收 240 字；留余量给标点与英文） */
const SENTENCE_MAX = 180

/**
 * 默认「语音轮」（用户 2026-10-26 第二次裁定：打字一律安静，只有语音那一轮才念）。
 * 注意与前置闸分工：闸（宠物开着 + 倾听开着）管**能不能出声**，这一档管**念哪一轮**，
 * 所以哪怕有人把模式调回 'all'，打字聊天在闸关着时仍然是安静的。
 */
const DEFAULT_PREF: TtsPref = { mode: 'voice', rate: 1.05 }
let armedForNextReply = false
let currentAudio: HTMLAudioElement | null = null
let speakToken = 0
/** 出声的前置闸（宠物开着 且 倾听开着）；没注册就一律不出声 —— 宁可漏读也不擅自播声音 */
let speechGate: (() => boolean | Promise<boolean>) | null = null

export function loadTtsPref(): TtsPref {
  try {
    const j = JSON.parse(localStorage.getItem(TTS_PREF_KEY) || '{}') as Partial<TtsPref>
    const mode = j.mode === 'off' || j.mode === 'all' || j.mode === 'voice' ? j.mode : DEFAULT_PREF.mode
    const rate = Number(j.rate)
    return { mode, rate: Number.isFinite(rate) ? Math.min(1.5, Math.max(0.8, rate)) : DEFAULT_PREF.rate }
  } catch { return { ...DEFAULT_PREF } }
}

export function saveTtsPref(patch: Partial<TtsPref>): TtsPref {
  const next = { ...loadTtsPref(), ...patch }
  next.rate = Math.min(1.5, Math.max(0.8, Number(next.rate) || DEFAULT_PREF.rate))
  if (next.mode !== 'off' && next.mode !== 'all' && next.mode !== 'voice') next.mode = DEFAULT_PREF.mode
  try { localStorage.setItem(TTS_PREF_KEY, JSON.stringify(next)) } catch { /* 存不了就用默认 */ }
  return next
}

/** Markdown → 可朗读的纯文字：代码与链接念出来没有意义，直接丢掉/取标题 */
export function stripForSpeech(input: unknown): string {
  let s = String(input || '')
  if (!s.trim()) return ''
  s = s.replace(/```[\s\S]*?```/g, '。')
  s = s.replace(/~~~[\s\S]*?~~~/g, '。')
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  s = s.replace(/`([^`]+)`/g, '$1')
  s = s.replace(/<[^>]+>/g, ' ')
  s = s.replace(/^\s{0,3}#{1,6}\s*/gm, '')
  s = s.replace(/^\s{0,3}>\s?/gm, '')
  s = s.replace(/^\s{0,3}[-*+]\s+/gm, '')
  s = s.replace(/^\s{0,3}\d+\.\s+/gm, '')
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1')
  s = s.replace(/__([^_]+)__/g, '$1')
  s = s.replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=$|[\s).,!?，。！？])/g, '$1$2')
  s = s.replace(/^\s*\|?[-: |]+\|?\s*$/gm, '')
  s = s.replace(/[|\t]+/g, '，')
  s = s.replace(/\s+/g, ' ').replace(/\s+([，。！？；：])/g, '$1').trim()
  if (s.length > TTS_MAX_CHARS) {
    const cut = s.slice(0, TTS_MAX_CHARS)
    const stop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('.'))
    s = (stop > TTS_MAX_CHARS * 0.4 ? cut.slice(0, stop + 1) : cut) + '……'
  }
  return s
}

/**
 * 按句切开：**一句一块**，第一块合成完就出声（本机实测 CPU MeloTTS 是 2.9× 实时 ——
 * 19.4 秒的音频要 56 秒才合成出来，把三句并成一块就等于把首声往后推三倍）。
 * 只有超过 180 字（后端一句的上限）才硬切，不再把相邻短句攒成大块。
 * 块数封顶 = 一次口播的时间上限：CPU 引擎追不上实时，念不完的东西一律留在屏上。
 */
export const SPEAK_MAX_BLOCKS = 16

export function splitForSpeech(text: string): string[] {
  const s = String(text || '').trim()
  if (!s) return []
  const parts = s.replace(/([。！？!?；;])/g, '$1\n').split('\n').map((x) => x.trim()).filter(Boolean)
  const out: string[] = []
  for (const p of parts) {
    let buf = p
    while (buf.length > SENTENCE_MAX) { out.push(buf.slice(0, SENTENCE_MAX)); buf = buf.slice(SENTENCE_MAX) }
    if (buf) out.push(buf)
  }
  return out.slice(0, SPEAK_MAX_BLOCKS)
}

/** 口播要点的预算（用户 2026-10-26 定「根据里面挑重点念」） */
export const SPEAK_LEAD_MAX = 24

/**
 * 从一段回复里挑出**要念的那一句要点**：取开头到第一个句子边界，满 24 字就收在最近的标点上。
 * 为什么必须挑而不是整篇念：本地 CPU 合成倍率 2.9× 实时，念满 600 字要五分钟后才收得住，
 * 那不是对话。正文一个字都不少，只是全在屏上。
 */
export function pickLeadSpeech(text: unknown): string {
  const s = String(text || '').trim()
  if (!s) return ''
  const cut = Math.max(
    s.indexOf('。'), s.indexOf('！'), s.indexOf('？'), s.indexOf('；'),
    s.indexOf('!'), s.indexOf('?'), s.indexOf(';'),
  )
  const first = cut > 0 ? s.slice(0, cut + 1) : s
  if (first.length <= SPEAK_LEAD_MAX) return first
  const hard = first.slice(0, SPEAK_LEAD_MAX)
  const stop = Math.max(hard.lastIndexOf('，'), hard.lastIndexOf('、'), hard.lastIndexOf(' '))
  return (stop > 6 ? hard.slice(0, stop) : hard) + '……'
}

export function ttsStop(): void {
  speakToken++
  setSpeaking(false)
  const a = currentAudio
  currentAudio = null
  if (a) { try { a.pause(); a.src = '' } catch { /* 已释放 */ } }
}

export function ttsSpeaking(): boolean {
  return !!currentAudio
}

/**
 * 「它正在说话」这一件事要有人知道：Qoder CN 的语音是一条听/说两条状态的机（`phase: 'listening' | 'speaking'`、
 * 说完 `handlePlaybackDrained` 自动回到听），我们此前只有"播了个音频"这一层，宠物与录音条都不知道她在说话，
 * 于是说话期间既不能插话、宠物也一脸待机。这一组钩子就是把「在说 / 说完了」广播出去。
 */
const speakingHooks = new Set<(on: boolean) => void>()
let speakingNow = false
function setSpeaking(on: boolean): void {
  if (speakingNow === on) return
  speakingNow = on
  for (const h of [...speakingHooks]) { try { h(on) } catch { /* 一家没接住不挡别人 */ } }
}
export function onTtsSpeaking(cb: (on: boolean) => void): () => void {
  speakingHooks.add(cb)
  return () => { speakingHooks.delete(cb) }
}

/** 这一轮是语音说进来的：标记一声，结束时会读回复（mode=voice 才用得上） */
export function ttsArmNextReply(): void {
  armedForNextReply = true
  ttsStop()
}

/**
 * 注册出声的前置闸（App 启动时接一次，判据本体在接线那侧 —— 这里不认识宠物与语音引擎）。
 * 没接线或摘掉（null）= 不出声：忘了接最坏是安静，不是满屏乱念。
 */
export function setSpeechGate(gate: (() => boolean | Promise<boolean>) | null): void {
  speechGate = gate
}

async function gateAllows(): Promise<boolean> {
  const gate = speechGate
  if (!gate) return false
  try { return (await gate()) === true } catch { return false }
}

export function ttsArmed(): boolean {
  return armedForNextReply
}

async function fetchSpeech(text: string, pref: TtsPref): Promise<string> {
  const cfg = buildConnectionConfig()
  const r = (await restFetch(cfg, '/api/tts/speak', {
    method: 'POST',
    timeout: 180000,
    body: { text, speed: pref.rate },
  })) as { ok?: boolean; audioBase64?: string; error?: string } | null
  if (!r || r.ok === false || !r.audioBase64) {
    throw new Error(String(r?.error || '朗读服务没有返回音频'))
  }
  return r.audioBase64
}

/**
 * 嘴型/律动用的电平：只有语音通话开着时才把 <audio> 接进分析器（`setSpeechLevelTap(true)`）。
 * 平时不接 —— 接进 AudioContext 就等于多一条出声路径，TTS 必须保持原来那条稳的。
 */
let levelTapEnabled = false
let levelCtx: AudioContext | null = null
let levelAnalyser: AnalyserNode | null = null
const levelBuf = new Float32Array(256)
let levelNodes: MediaElementAudioSourceNode[] = []

export function setSpeechLevelTap(on: boolean): void {
  levelTapEnabled = on
  if (on) return
  for (const n of levelNodes) { try { n.disconnect() } catch { /* 已断开 */ } }
  levelNodes = []
}

/** 当前朗读电平 0..1（播放时宠物跟着张嘴用）；没接线就是 0 */
export function speechLevel(): number {
  if (!levelAnalyser) return 0
  levelAnalyser.getFloatTimeDomainData(levelBuf)
  let sum = 0
  for (const v of levelBuf) sum += v * v
  return Math.min(1, Math.sqrt(sum / levelBuf.length) * 4)
}

function tapAudioLevel(audio: HTMLAudioElement): MediaElementAudioSourceNode | null {
  if (!levelTapEnabled) return null
  try {
    if (!levelCtx) {
      levelCtx = new AudioContext()
      levelAnalyser = levelCtx.createAnalyser()
      levelAnalyser.fftSize = 256
      levelAnalyser.connect(levelCtx.destination)
    }
    if (levelCtx.state === 'suspended') void levelCtx.resume().catch(() => undefined)
    const node = levelCtx.createMediaElementSource(audio)
    node.connect(levelAnalyser!)
    levelNodes.push(node)
    return node
  } catch { return null } // 接不上分析器只是没有嘴型，朗读照旧
}

function playWavBase64(b64: string, token: number): Promise<void> {
  return new Promise((resolve) => {
    if (token !== speakToken) { resolve(); return }
    const audio = new Audio(`data:audio/wav;base64,${b64}`)
    currentAudio = audio
    const tap = tapAudioLevel(audio)
    const done = (): void => {
      if (currentAudio === audio) currentAudio = null
      if (tap) {
        try { tap.disconnect() } catch { /* 已断开 */ }
        levelNodes = levelNodes.filter((n) => n !== tap)
      }
      resolve()
    }
    audio.onended = done
    audio.onerror = done
    try {
      void audio.play().catch(done)
    } catch { done() }
  })
}

/* ---- 流式播报：边想边说的那一半（voice-call 用；不改 ttsSpeak 的老口径） ---- */
let streamToken = 0
let streamChain: Promise<void> = Promise.resolve()
let streamPending = 0

/**
 * 开一场流式播报：上一场的残音先停，队列清空。
 * 返回的 token 要原样交给 push/end —— 被打断的那一场，后到的句子一律丢弃。
 */
export function beginSpeechStream(): number {
  streamToken++
  streamPending = 0
  streamChain = Promise.resolve()
  ttsStop()
  return streamToken
}

/** 往队列里压一句（按到达顺序合成、播放；前一句没念完不会叠上去） */
export function pushSpeechSentence(text: string, token: number, pref: TtsPref = loadTtsPref()): void {
  const clean = stripForSpeech(text)
  if (!clean || token !== streamToken) return
  streamPending++
  if (!speakingNow) setSpeaking(true)
  streamChain = streamChain.then(async () => {
    if (token !== streamToken) return
    try {
      const b64 = await fetchSpeech(clean, pref)
      if (token !== streamToken) return
      await playWavBase64(b64, speakToken)
    } catch { /* 这一句没合成不挡下一句 */ }
  }).finally(() => {
    streamPending--
    if (streamPending <= 0 && token === streamToken) setSpeaking(false)
  })
}

/** 收场：等队列念完（或被打断时立刻返回） */
export function endSpeechStream(token: number): Promise<void> {
  if (token !== streamToken) return Promise.resolve()
  return streamChain.finally(() => { if (token === streamToken) setSpeaking(false) })
}

/**
 * 打断这一场：队列里还没合成 / 还没播的一律作废，当场闭嘴。
 * 只靠 `ttsStop()` 不够 —— 它只停当前那段音频、换掉 `speakToken`，而排队中的每一句
 * 是在轮到自己时才去读 `speakToken` 的，于是打断后仍会接着念（2026-10-29 实测）。
 */
export function abortSpeechStream(token: number): void {
  if (token !== streamToken) return
  streamToken++
  streamPending = 0
  streamChain = Promise.resolve()
  ttsStop()
}

/**
 * 念一段（会按句合成、逐句播放）。返回是否真的开始念。
 *
 * 出声的两件事都在这里过：模式不是「不读」+ 前置闸开着（宠物 + 倾听）。判据集中在这一处，
 * 调用方（收尾朗读、临时会话接待、免提循环）不必各写一份，也堵掉「免提档绕过不读」那一格。
 * @param pref - 缺省读设置
 * @param opts.force - 设置页那颗「试听」专用：那是人主动按的，不等闸
 */
/** 合成一块，把失败折成一个值（不抛出）：预取出去的下一块可能没人等它，不能变成未捕获拒绝 */
function synthBlock(sentence: string, pref: TtsPref): Promise<{ ok: boolean; b64?: string }> {
  return fetchSpeech(sentence, pref).then((b64) => ({ ok: true, b64 }), () => ({ ok: false }))
}

export async function ttsSpeak(text: string, pref: TtsPref = loadTtsPref(), opts: { force?: boolean } = {}): Promise<boolean> {
  const clean = stripForSpeech(text)
  if (!clean) return false
  if (!opts.force) {
    if (pref.mode === 'off') return false
    if (!(await gateAllows())) return false
  }
  ttsStop()
  const token = speakToken
  const sentences = splitForSpeech(clean)
  if (!sentences.length) return false
  let started = false
  try {
    let pending = synthBlock(sentences[0], pref)
    for (let i = 0; i < sentences.length; i++) {
      if (token !== speakToken) return false
      const done = await pending
      if (token !== speakToken || !done.ok || !done.b64) return false
      // 手上这块播之前就把下一块发出去 —— 后端一次只合成一句，队列空着就是每句之间再等一个来回
      const next = i + 1 < sentences.length ? synthBlock(sentences[i + 1], pref) : null
      // 「在说」的起点放在第一次真要播音频之前（合成阶段还不算说话）
      if (!started) { started = true; setSpeaking(true) }
      await playWavBase64(done.b64, token)
      if (!next) return true
      pending = next
    }
    return true
  } catch {
    return false
  } finally {
    if (started) setSpeaking(false)
  }
}

/**
 * 一轮收尾时调：按设置与上弦状态，读出最后一条助手回复。
 * 这里只管「这一轮算不算朗读轮」（模式 + 上弦）；准不准出声那道闸在 ttsSpeak 里，
 * 所以返回 true 只表示派出去了，闸关着仍然不会有声音。
 * @returns 真的开始读返回 true（朗读是异步的，调用方不必等）
 */
export function speakReply(messages: SpeechMessageLike[] | null | undefined): boolean {
  const pref = loadTtsPref()
  const armed = armedForNextReply
  armedForNextReply = false
  if (pref.mode === 'off') return false
  if (pref.mode === 'voice' && !armed) return false
  const list = Array.isArray(messages) ? messages : []
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i]
    if (!m || m.role !== 'assistant' || m.streaming) continue
    // 只念要点那一句（用户 2026-10-26 定）；正文一个字不少，只是其余留在屏上 —— 2.9× 实时的引擎念不完一整篇
    const lead = pickLeadSpeech(stripForSpeech(m.content))
    if (lead) { void ttsSpeak(lead, pref); return true }
  }
  return false
}
