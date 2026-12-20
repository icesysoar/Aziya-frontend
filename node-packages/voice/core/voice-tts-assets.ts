/**
 * voice-tts-assets.ts — 本地朗读模型（MeloTTS 中文/英文 int8）的固定资源清单。
 * ============================================================================
 * 为什么是它：Qoder/Edge 那套在线 TTS 不在这儿，Electron 的 Web Speech 在这台机器上
 * **一个音色都没有**（2026-10-25 实测 `synthesis-failed`）。所以走「下载一个模型、
 * 本机合成」同一条路：sherpa-onnx 的 OfflineTts + MeloTTS zh_en，53MB 权重 + jieba 词典。
 * 修订号、大小、SHA-256 全部钉死；`dict/` 的目录层级必须原样保留（jieba 要按相对路径找）。
 */
export interface TtsAsset {
  /** 相对模型根的文件路径（含子目录） */
  path: string
  bytes: number
  sha256: string
}

export const TTS_MODEL_DIR_NAME = 'vits-melo-tts-zh_en'
const TTS_REV = 'a0d5c6a264c0ef92d70d8661d8cc502d79627cd6'
const BASE = `https://huggingface.co/csukuangfj/vits-melo-tts-zh_en/resolve/${TTS_REV}`
export const TTS_MODEL_ORIGINS = ['https://hf-mirror.com', 'https://huggingface.co'] as const

/**
 * 兜底源：k2-fsa 把同一个 MeloTTS 模型打包成一份 tar.bz2 放在 GitHub Releases 上。
 * 2026-10-25 实测：这台机器到 hf-mirror / huggingface.co 两条路都连不通（000，连字节都拿不到），
 * 而 GitHub 是通的（302 到 CDN）⇒ 逐件下载全失败时，改用这一份整包，解出来后**仍然逐件验 SHA-256**
 * （包里的文件与钉好的清单不是同一处来的，不验就等于把"能下"当成"对"）。
 */
export const TTS_BUNDLE_URL = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-melo-tts-zh_en.tar.bz2'
export const TTS_BUNDLE_ENTRY_DIR = TTS_MODEL_DIR_NAME

export const TTS_ASSETS: readonly TtsAsset[] = [
  { path: 'model.int8.onnx', bytes: 53517430, sha256: 'f085f5079e05f039b800aeb542f5253c26a303211b0c6465d0d9387977855a63' },
  { path: 'tokens.txt', bytes: 655, sha256: 'd18664a7e12bd7ea1022ddaf951e534e136815016c5a809d6b64156bffb4369d' },
  { path: 'lexicon.txt', bytes: 6837671, sha256: '7236884b02435ac5d10cf69b4be40a61b45aa676b5300f0e412f185748fee528' },
  { path: 'dict/hmm_model.utf8', bytes: 519739, sha256: 'f17790586ac86dd048c8adffed052c4bd2b28ed0682972c1275e59040c0589a7' },
  { path: 'dict/idf.utf8', bytes: 5998717, sha256: 'dbd1e03d72b2263cc8d84a4304ed77677eed9e7deaf43a1a5133bbba9733b535' },
  { path: 'dict/jieba.dict.utf8', bytes: 5071204, sha256: '3043b77068e09c9904f27cad82f12b6ebe9dbdb5aeff3b25e45ab7f9c1122b55' },
  { path: 'dict/pos_dict/char_state_tab.utf8', bytes: 327139, sha256: '28b7be1dd7369766a51445af4d42e9a2ba4bf374c13be5bc1ca7721e27271dbb' },
  { path: 'dict/pos_dict/prob_emit.utf8', bytes: 1687686, sha256: 'c33c4cb7edf3b3a5947df7209b6e9f267eae1f21335d9e2bd2521ea07105457a' },
  { path: 'dict/pos_dict/prob_start.utf8', bytes: 4347, sha256: '13623ea0e9300bdb597cb2da28770b7b385d6c0098d66e516083fb01b6bd5d96' },
  { path: 'dict/pos_dict/prob_trans.utf8', bytes: 124159, sha256: 'f22363e2307408293d180c6f9f6b5cb75879d52f722f7764fa2d3d0ae2400236' },
  { path: 'dict/stop_words.utf8', bytes: 8974, sha256: 'b788b8a939d2e2fe079abd579ea98f12f9fb84370bfd0dddd81bb9381f7ab42c' },
  { path: 'dict/user.dict.utf8', bytes: 49, sha256: '495bbf49270408a1234690e1e6a97328f30a482a7a72aa769e8a12e8714b0c62' },
]

export const TTS_ASSETS_BYTES = TTS_ASSETS.reduce((n, a) => n + a.bytes, 0)

/** 量化权重在逐件清单里排第一，也是整包那条源唯一取不到的一件 */
export const TTS_MODEL_INT8 = 'model.int8.onnx'

/**
 * 整包（k2-fsa Releases）里的替代权重。
 * 2026-10-26 实测：那份 tar.bz2 打出来时 `model.int8.onnx` 只有 **133 字节**（Git LFS 指针，
 * 指针里写的 oid 正是上面钉的 SHA），真权重不在这条源上；同包里的 fp32 `model.onnx` 才是真文件。
 * 逐件源（hf-mirror / huggingface.co）在这台机器都连不通 ⇒ 整包是唯一能走完的一条，
 * 所以给它单独钉一条 SHA（从当场下到的那份算，不是从别处抄）。
 */
export const TTS_BUNDLE_MODEL_ALT: TtsAsset = {
  path: 'model.onnx', bytes: 170429550, sha256: 'bf30582eb1b012250a35b1a4a80e7dfbcf8485e7bb9de0d95efbbeef0e4ad86d',
}

export function ttsAssetUrl(asset: TtsAsset, origin: string): string {
  return `${origin}/csukuangfj/vits-melo-tts-zh_en/resolve/${TTS_REV}/${asset.path}`
}
