// mock/comfy-models.ts — 本机 ComfyUI 模型库只读枚举端（platform-30 M3 / MS-5 裁定③）
// ============================================================================
// 边界与先例：
// · **fs 全部收在 mock 侧**——渲染进程零目录枚举（Electron 安全口径），前端只见 JSON。
// · 仿 krea2-styles.ts：目录解析优先级 + 结构化降级（ok:false + reason），**零抛出**。
// · 只枚举**文件名**，不读取/复制任何模型字节入库（GPL/体积双边界，06-7 延续）。
import fs from 'node:fs'
import pathMod from 'node:path'
import os from 'node:os'
// 语音那两型的目录名只有一份出处：下载器用的就是这两个常量，这里共读、不另抄字面量。
import { VOICE_MODEL_DIR_NAME } from '../../voice/core/voice-local-assets.ts'
import { TTS_MODEL_DIR_NAME } from '../../voice/core/voice-tts-assets.ts'
export interface ComfyModelTypeSpec {
  /** 基准目录：`models`（默认）或 `input` —— ComfyUI 的 LoadImage 选项来自 input/ */
  base?: 'models' | 'input'
  /**
   * 这一型的模型**住在哪个根**下（第八步，用户问"语音能不能跟①放一起"）：
   *  · 缺省 = ComfyUI 安装根的 `models/<dirs[0]>`；
   *  · 'private' = 我们隐私根的 `models/<dirs[0]>`（`~/.aziya/models/…`）。
   * 为什么非要有这一档：语音那两型由应用自己下载（`voice-model-dir.ts` 那条链），沿用 ComfyUI 那一档
   * 的话，设置页会给它们算出一条**永远不存在的默认路径** —— 界面上摆着、其实假的，正是本仓最忌的那一类。
   * 它同时是"界面该说哪一句"的依据：这一档的第一条就是下载落点，其它型只是多盘并读。
   */
  root?: 'comfy' | 'private'
  key: string
  label: string
  /** models/ 下的目录清单（folder_paths 新旧别名并集，如 unet→diffusion_models） */
  dirs: string[]
  /**
   * 「选项 = 类型目录下的那一**层子目录**」而不是子目录里的某个文件。
   * 为什么要有这一档：VOSR2 那一族加载器吃的是**一个模型文件夹**（本机实测
   * `models/vosr2/VOSR2/` 里是 `args.json` + `checkpoints/ema_model.safetensors` +
   * `dinov2_vitl14.safetensors` + `Qwen-Image-vae-2d/`），原版 widget 第一格就是 `"VOSR2"`。
   * 按文件枚举会把一个模型洗成三四条互不相干的选项，而且最深那层还超出 `MAX_DEPTH`
   * —— 于是下拉里根本出不来。参照 `MAX_DEPTH` 那条口径：这里只认**一层**子目录。
   */
  asDir?: boolean
  /** 这一型认哪些扩展名（缺省按 base 取：input 目录 = 图片，models 目录 = 权重）。
   *  音频/视频那两型读的也是 input 目录，但扩展名口径完全不同 ⇒ 逐型声明。 */
  ext?: RegExp
}

/**
 * 模型类型表（2026-09-20 本机 models/ 实测 36 目录中选取有生成语义的十类；
 * 扩一类 = 表加一行——这是「ComfyUI 模型类型可配置」的机制本体，K4 口径）。
 */
export const COMFY_MODEL_TYPES: readonly ComfyModelTypeSpec[] = [
  { key: 'diffusion', label: '生图模型（diffusion/unet）', dirs: ['diffusion_models', 'unet'] },
  { key: 'text_encoder', label: '文本编码器（clip/text_encoders）', dirs: ['text_encoders', 'clip'] },
  { key: 'vae', label: 'VAE', dirs: ['vae'] },
  { key: 'checkpoint', label: '一体化 checkpoint', dirs: ['checkpoints'] },
  { key: 'lora', label: 'LoRA', dirs: ['loras'] },
  { key: 'llm', label: '生文本（LLM/gguf）', dirs: ['LLM'] },
  { key: 'clip_vision', label: '识图（clip_vision）', dirs: ['clip_vision'] },
  { key: 'audio', label: '声音（audio_encoders）', dirs: ['audio_encoders'] },
  { key: 'upscale', label: '放大（upscale_models）', dirs: ['upscale_models'] },
  { key: 'controlnet', label: 'ControlNet', dirs: ['controlnet'] },
  // 用户 2026-10-09：「VOSR2 放大我已经更新了…之前里面缺了模型，现在我已经把模型补充上了」
  // ⇒ 这一类必须能被枚举出来，否则「读取出来放到一个文件夹里」只覆盖了 LLM 那一半。
  { key: 'vosr2', label: '放大模型文件夹（VOSR2）', dirs: ['vosr2'], asDir: true },
  // ComfyUI 的 LoadImage 下拉来自 **input 目录**（不在 models/ 下面）——
  // 用户 2026-10-07 令「加载图片按原版修正」后，那一格必须读本机 input 目录而不是让人手打路径。
  { key: 'input_image', label: '输入图（ComfyUI input 目录）', dirs: [''], base: 'input' },
  // LoadAudio / LoadVideo 的下拉同样来自 input 目录（ComfyUI 原版就是 `sorted(files)`）——
  // 扩展名口径与图片那条分开，否则「加载音频」的下拉里会列出 png。
  { key: 'input_audio', label: '输入音频（ComfyUI input 目录）', dirs: [''], base: 'input', ext: /\.(wav|mp3|flac|ogg|m4a|aac|opus)$/i },
  { key: 'input_video', label: '输入视频（ComfyUI input 目录）', dirs: [''], base: 'input', ext: /\.(mp4|mkv|webm|mov|avi|gif)$/i },
  // SelfLiftH3Sampler 的 upscaler_model（ComfyUI 的 `models/latent_upscale_models`）
  { key: 'latent_upscale', label: '潜空间上采样（latent_upscale_models）', dirs: ['latent_upscale_models'] },
  // ── 语音两型（第八步）──「① 管在哪、② 管给谁用」这条分工的落点：
  // 识别与朗读的模型也是模型，所以它们的**路径**进这一本账（可以多盘多条、＋ 加行），
  // 而"装没装 / 下载 / 删除"留在 ② 段那张用途表里，两处不重复摆同一件事。
  // ⚠ 上面那档 `root: 'private'` 是这两型的命门：它们的模型在 `~/.aziya/models/` 下，
  //   不在 ComfyUI 安装根里 —— 与上一行那个 `audio`（ComfyUI 生视频用的音频编码器）不是一回事。
  { key: 'asr', label: '语音识别（SenseVoice）', dirs: [VOICE_MODEL_DIR_NAME], root: 'private' },
  { key: 'tts', label: '本地朗读（MeloTTS）', dirs: [TTS_MODEL_DIR_NAME], root: 'private' },
]

const MODEL_EXT = /\.(safetensors|ckpt|pt|pth|bin|gguf)$/i
/** ComfyUI 空目录惯例占位文件（put_*_here），枚举须剔除 */
const PLACEHOLDER = /^put_/i
/** ComfyUI 的 input 目录里放的是**图片**（LoadImage 的下拉就是它），不是权重 —— 扩展名口径必须分 */
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|tiff?|avif)$/i
/** 一级子目录递归的深度上限（相对类型目录；loras/<风格组>/<文件> 场景） */
const MAX_DEPTH = 2

/** Desktop 版默认安装根（本机实测路径口径，同 krea2-styles.ts） */
export function defaultComfyRoot(env: Record<string, string | undefined> = process.env): string {
  return pathMod.join(
    env.LOCALAPPDATA || pathMod.join(os.homedir(), 'AppData', 'Local'),
    'Comfy-Desktop',
    'ComfyUI-Installs',
    'ComfyUI',
    'ComfyUI',
  )
}

export interface ComfyRootResolution {
  root: string
  source: 'env' | 'settings' | 'default'
  exists: boolean
}

/**
 * 解析 ComfyUI 安装根：env COMFY_INSTALL_DIR > 设置 installDir > Desktop 默认。
 * env 最优先 = 冒烟/多实例隔离的操作杆（与 resolveStylesDir 同构）。
 */
export function resolveComfyRoot(
  env: Record<string, string | undefined> = process.env,
  settings: { installDir?: string } = {},
): ComfyRootResolution {
  const pick = (dir: string, source: 'env' | 'settings' | 'default'): ComfyRootResolution => {
    let exists = false
    try {
      exists = fs.existsSync(dir)
    } catch { /* 权限/网络盘异常 = 视为不存在 */ }
    return { root: dir, source, exists }
  }
  if (env.COMFY_INSTALL_DIR) return pick(env.COMFY_INSTALL_DIR, 'env')
  const saved = String(settings.installDir || '').trim()
  if (saved) return pick(saved, 'settings')
  return pick(defaultComfyRoot(env), 'default')
}

export interface ComfyModelFile {
  /** 文件名（ComfyUI Loader widget 的取值口径；子目录文件为 `子目录/文件`） */
  name: string
  /** 所在类型目录相对名（diffusion_models | loras | …） */
  dir: string
}

export interface ComfyModelTypeEntry extends ComfyModelTypeSpec {
  files: ComfyModelFile[]
}

function walkModelDir(base: string, rel: string, depth: number, out: string[], ext: RegExp = MODEL_EXT): void {
  if (depth > MAX_DEPTH) return
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(base + (rel ? pathMod.sep + rel : ''), { withFileTypes: true })
  } catch {
    return // 目录缺失/不可读 = 空命中（硬降级在 scanComfyModels 末尾统一兜底）
  }
  for (const e of entries) {
    const child = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) {
      walkModelDir(base, child, depth + 1, out, ext)
    } else if (ext.test(e.name) && !PLACEHOLDER.test(e.name)) {
      // ComfyUI 语义：子目录文件以 `子目录/文件` 寻址（posix 分隔，跨机一致）
      out.push(child.split(pathMod.sep).join('/'))
    }
  }
}

// ─── asDir 那一档的枚举：选项 = 类型目录下的一层子目录名 ───
/**
 * 列出 `base/rel` 下**含模型文件**的一层子目录名（空的/只放占位文件的目录不算一条）。
 * 为什么不递归到底：加载器要的就是那个文件夹路径本身，深层文件是它的内部结构；
 * 而「目录里一个权重都没有」必须挡掉 —— 否则下拉出现一条选了也跑不了的假选项。
 */
function walkModelSubdirs(base: string, rel: string, out: string[]): void {
  const dir = base + (rel ? pathMod.sep + rel : '')
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch (e) {
    return
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue
    const child = rel ? `${rel}/${e.name}` : e.name
    let hasWeight = false
    const probe = (d: string, depth: number): void => {
      if (hasWeight || depth > MAX_DEPTH) return
      let es: fs.Dirent[]
      try { es = fs.readdirSync(d, { withFileTypes: true }) } catch (e) { return }
      for (const x of es) {
        if (hasWeight) return
        const p = pathMod.join(d, x.name)
        if (x.isDirectory()) probe(p, depth + 1)
        else if (MODEL_EXT.test(x.name) && !PLACEHOLDER.test(x.name)) { hasWeight = true; return }
      }
    }
    probe(dir + pathMod.sep + e.name, 1)
    if (hasWeight) out.push(child.split(pathMod.sep).join('/'))
  }
}

export interface ComfyScanResult {  ok: true
  root: string
  rootSource: ComfyRootResolution['source']
  modelsDir: string
  types: ComfyModelTypeEntry[]
  /**
   * 「ComfyUI 那侧其实没读到，但我们的模型目录有内容」时带上的原始失败原因
   * （由 `model-store.ts` 的合并扫描填写；纯 Comfy 扫描永远是 undefined）。
   * 为什么要留着：ok:true 只说「下拉不为空」，不说明空出来的那一半去哪了 —— 报错时这一格是线索。
   */
  comfyError?: ComfyScanFailure['reason']
}
export interface ComfyScanFailure {
  ok: false
  reason: 'comfy_root_missing' | 'models_dir_missing' | 'models_dir_unreadable'
  root: string
  rootSource: ComfyRootResolution['source']
  modelsDir?: string
  message?: string
}

/** 扫描 ComfyUI 模型库（纯读取零抛出；root 由 resolveComfyRoot 或调用方给定） */
export function scanComfyModels(
  env: Record<string, string | undefined> = process.env,
  settings: { installDir?: string } = {},
): ComfyScanResult | ComfyScanFailure {
  const r = resolveComfyRoot(env, settings)
  if (!r.exists) return { ok: false, reason: 'comfy_root_missing', root: r.root, rootSource: r.source }
  const modelsDir = pathMod.join(r.root, 'models')
  try {
    if (!fs.existsSync(modelsDir)) return { ok: false, reason: 'models_dir_missing', root: r.root, rootSource: r.source, modelsDir }
  } catch { /* existsSync 异常走下面的 readdir 兜底 */ }
  const types: ComfyModelTypeEntry[] = []
  for (const spec of COMFY_MODEL_TYPES) {
    const seen = new Set<string>()
    const files: ComfyModelFile[] = []
    // base='input' 的那类读 <root>/input（LoadImage 下拉就来自那里），其余读 <root>/models/<dir>
    const specBase = spec.base === 'input' ? pathMod.join(r.root, 'input') : modelsDir
    for (const dir of spec.dirs) {
      const hits: string[] = []
      if (spec.asDir) walkModelSubdirs(pathMod.join(specBase, dir), '', hits)
      else walkModelDir(pathMod.join(specBase, dir), '', 1, hits, spec.ext ?? (spec.base === 'input' ? IMAGE_EXT : MODEL_EXT))
      for (const name of hits) {
        if (seen.has(name)) continue // 新旧别名目录同名 = 首目录优先
        seen.add(name)
        files.push({ name, dir })
      }
    }
    files.sort((a, b) => a.name.localeCompare(b.name))
    types.push({ ...spec, files })
  }
  // 顶层 models/ 都读不动（权限/网络盘）时 readdirSync 已按空命中吞掉——
  // 唯一硬降级点在 existsSync 之后：这里再兜一次目录级不可读。
  try {
    fs.readdirSync(modelsDir)
  } catch (e) {
    return {
      ok: false,
      reason: 'models_dir_unreadable',
      root: r.root,
      rootSource: r.source,
      modelsDir,
      message: e instanceof Error ? e.message : String(e),
    }
  }
  return { ok: true, root: r.root, rootSource: r.source, modelsDir, types }
}

/** 类型键 → 文件清单（Board.vue 下拉数据源切片；未知键 = 空表，不抛） */
export function filesForType(result: ComfyScanResult | ComfyScanFailure, key: string): ComfyModelFile[] {
  if (!result.ok) return []
  return result.types.find((t) => t.key === key)?.files || []
}

/**
 * 「这一枚是不是视觉投影件（mmproj）」的**唯一**判据。
 * 为什么住在清单这一侧而不是运行时：原版 `QwenTE_ModelLoader` 把整个 `models/LLM` **同时**当
 * 「主模型」与「视觉投影mmproj」两个下拉用（`comfyUI-llama-TE/nodes.py:205-208` 一份列表两处发），
 * 于是「哪个是投影件」只能按文件名分 —— 而分错一次的后果是：把 927MB 的投影件当主模型去载，
 * 或者反过来让图片档拿不到视觉塔（本机实测上游原话 `image input is not supported … provide the mmproj`）。
 * 两种命名本机都有：`mmproj-Qwen3.8-27B-…gguf`（前缀）与 `Qwen3.5-4B-mmproj-BF16.gguf`（中缀）。
 */
export function isMmprojFile(name: string): boolean {
  const base = String(name || '').split(/[\\/]/).pop() || ''
  return /(^|[-_])mmproj([-_.]|$)/i.test(base)
}

/** models/LLM 一拆二：主模型档（投影件不许混进来）与投影件档（前面永远挂一个「无」= 纯文本） */
export function splitLlmFiles(files: Array<string | ComfyModelFile>): { main: string[]; mmproj: string[] } {
  const names = files.map((f) => (typeof f === 'string' ? f : f.name)).filter((n) => !!n)
  return {
    main: names.filter((n) => !isMmprojFile(n)).sort(),
    mmproj: ['无', ...names.filter((n) => isMmprojFile(n)).sort()],
  }
}

