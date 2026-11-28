// mock/voice-model-dir.ts — 语音两型「模型到底住在哪」的唯一算处（收尾）
// ============================================================================
// 之前这件事有两个写者、一个读者：设置页能往 `modelDirs.asr / .tts` 里写路径（第四步那张
// 「按类型」的表把它们列进去了），而真正下载/检测/推理的两模块各自钉死
// `path.join(PRIVATE_ROOT, 'models', <那一格>)`。写了没人读 = 假开关，所以在这里把读者接上。
//
// 三条口径（与设置页那一列**同一份判据**，界面上第一行就是屏上说的"下载落点"）：
// ① **写落点** = 人在设置里给这一型指过的那一列的**第一条**；一列都没指 = 默认那格（隐私根）。
//    为什么取第一条而不是全部：下载只能往一个地方写，多盘那几条是给"读"用的。
// ② **读/装没装** = 逐条查，谁齐了用谁（`voiceModelReadyDir`）—— 多盘一条有一份就够了，
//    这也是 comfy-models.ts 那套 extraModelRoots 的既有优先级（类型专属 > 统一根 > 默认根）。
// ③ **删除** 只删命中那一条（或写落点），不顺着列表把人别处的盘也清掉。
//
// ⚠ 这份文件不 import server.ts：`loadComfySettings` 是 server 里的私有函数，反向 import 就是循环依赖。
//   开机时由 server 调 `setVoiceModelSettingsReader` 把一个"读现值的闭包"递进来（先例：setAgentRoots）。
import pathMod from 'node:path'
import { PRIVATE_ROOT } from '../../../src/core-runtime-data.ts'
import { VOICE_MODEL_DIR_NAME } from './voice-local-assets.ts'
import { TTS_MODEL_DIR_NAME } from './voice-tts-assets.ts'
export type VoiceModelKind = 'asr' | 'tts'

/** 只认这一格：设置文档里「某一型单独指过的那一列」 */
export interface VoiceModelSettingsDoc {
  modelDirs?: Record<string, string | string[]>
}

const DIR_NAME: Record<VoiceModelKind, string> = {
  asr: VOICE_MODEL_DIR_NAME,
  tts: TTS_MODEL_DIR_NAME,
}

let settingsReader: (() => VoiceModelSettingsDoc | null | undefined) | null = null

/** 由 server.ts 在开机时注入；没注入（旧宿主/单测）就恒走默认那格，不炸、也不假装读到了什么 */
export function setVoiceModelSettingsReader(fn: (() => VoiceModelSettingsDoc | null | undefined) | null): void {
  settingsReader = fn
}

/** 默认那格 = 隐私根 models/<目录名>（应用自己下载的那一处，与 comfyDirPlan 给界面看的默认同一条） */
export function defaultVoiceModelDir(kind: VoiceModelKind): string {
  return pathMod.join(PRIVATE_ROOT, 'models', DIR_NAME[kind])
}

/**
 * 这一型的**生效清单**（按顺序）。设置里那一列可能是老文档的单个字符串，也可能已经是一条条数组 ——
 * 这里自己归一（只留非空 + 绝对化），不去 import model-store 的 `dirListOf`：那份模块经 comfy-engine
 * 被静态带进浏览器包裹，语音这两个模块不该顺带拖上那条链。
 * 去重按大小写不敏感（Windows 上同一处目录两种写法，本仓 modelRootsOf 同一条口径）。
 */
export function voiceModelDirsOf(kind: VoiceModelKind): string[] {
  const out: string[] = []
  const push = (p: unknown): void => {
    const s = String(p ?? '').trim()
    if (!s) return
    const abs = pathMod.resolve(s)
    if (out.some((x) => x.toLowerCase() === abs.toLowerCase())) return
    out.push(abs)
  }
  const doc = (() => {
    try { return settingsReader?.() } catch { return null }
  })()
  const own = doc?.modelDirs?.[kind]
  if (Array.isArray(own)) for (const p of own) push(p)
  else push(own)
  if (!out.length) push(defaultVoiceModelDir(kind))
  return out
}

/** 写落点 = 生效清单第一条（见口径 ①） */
export function voiceModelWriteDir(kind: VoiceModelKind): string {
  return voiceModelDirsOf(kind)[0]
}

/**
 * 逐条查哪一条真的齐了（`inspect` 由调用方给：两型的"齐"判据各自不同 —— 三件 vs 十二件，
 * 且 TTS 权重还有 int8/fp32 两种形状）。都不齐返回 ''，调用方据此说"没装"，并拿写落点当"要往哪下"。
 */
export function voiceModelReadyDir(
  kind: VoiceModelKind,
  inspect: (dir: string) => { installed: boolean },
): string {
  for (const d of voiceModelDirsOf(kind)) {
    try { if (inspect(d).installed) return d } catch { /* 读不到就当不齐，下一轮界面会重报 */ }
  }
  return ''
}
