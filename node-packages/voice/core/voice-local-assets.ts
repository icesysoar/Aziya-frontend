/**
 * voice-local-assets.ts — 本地语音转写（SenseVoice Small）的固定资源清单。
 * ============================================================================
 * 照 deepseek-harness 的 speech-to-text-sensevoice 那份 runtime/assets.json 抄的：
 * 修订号、大小、SHA-256 三者都钉死 —— 下载回来的文件必须逐字节是这一版，
 * 否则换一台机器 / 换一个镜像就可能悄悄跑上另一份权重（转写质量变了还查不出来）。
 *
 * 只用 int8 档（约 228MB + 词表 + VAD）；fp32 那档近 1GB，桌面端没有理由选它。
 */
export interface VoiceAsset {
  /** 落盘文件名 */
  name: string
  /** 上游固定修订的地址（HF）；下载时只换 origin，路径原样保留 */
  url: string
  bytes: number
  sha256: string
}

export const VOICE_MODEL_ID = 'sensevoice-local'
export const VOICE_MODEL_LABEL = '本地 SenseVoice'
export const VOICE_MODEL_DIR_NAME = 'sensevoice-small-2024-07-17'
/** SenseVoice 支持的语言提示（'' = 自动） */
export const VOICE_MODEL_LANGUAGES = ['', 'zh', 'en', 'yue', 'ja', 'ko'] as const

const REV = '2365baeacb507f821a0c8120fcee3d484dba7a07'
const HF_SENSEVOICE = `https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/${REV}`
const HF_VAD = 'https://huggingface.co/csukuangfj/vad/resolve/fba88cd2e921609e7675c3aaf51e0b9b295da4bc/silero_vad.onnx'

export const VOICE_MODEL = {
  name: 'model.int8.onnx',
  url: `${HF_SENSEVOICE}/model.int8.onnx`,
  bytes: 239233841,
  sha256: 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51',
} satisfies VoiceAsset

export const VOICE_TOKENS = {
  name: 'tokens.txt',
  url: `${HF_SENSEVOICE}/tokens.txt`,
  bytes: 315894,
  sha256: 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc',
} satisfies VoiceAsset

export const VOICE_VAD = {
  name: 'silero_vad.onnx',
  url: HF_VAD,
  bytes: 1807522,
  sha256: 'a35ebf52fd3ce5f1469b2a36158dba761bc47b973ea3382b3186ca15b1f5af28',
} satisfies VoiceAsset

export const VOICE_ASSETS: readonly VoiceAsset[] = [VOICE_TOKENS, VOICE_VAD, VOICE_MODEL]
export const VOICE_ASSETS_BYTES = VOICE_ASSETS.reduce((n, a) => n + a.bytes, 0)

/**
 * 下载源（按顺序尝试）：国内直连 huggingface.co 基本不通，HF-Mirror 是同一份文件的镜像。
 * 只换 origin、不动 pathname —— 路径里带着固定修订号，镜像也必须给同一版。
 */
export const VOICE_MODEL_ORIGINS = ['https://hf-mirror.com', 'https://huggingface.co'] as const

/** 固定修订的资产 → 某个 origin 下的下载地址（保留 pathname） */
export function assetUrlAt(asset: VoiceAsset, origin: string): string {
  return new URL(new URL(asset.url).pathname, origin).href
}
