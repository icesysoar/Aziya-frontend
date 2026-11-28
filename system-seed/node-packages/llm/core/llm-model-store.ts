/**
 * model-store.ts — 我们自己的模型目录（「模型在哪」不再绑死 ComfyUI 安装目录，用户 2026-10-09）。
 * 三层来源按序找并报清在哪层找到：① `.aziya/models/<kind>/…`（AZIYA_MODELS_DIR 可整块搬）；
 * ② manifest.json 指针（名字→绝对路径+大小+登记时间）；③ ComfyUI 安装根（沿用 comfy-models.ts）。
 * ⚠ 默认不复制实体：本机 LLM 约 20.8GB，跨盘 linkSync 报 EXDEV、symlinkSync 报 EPERM ⇒
 * adoptIntoStore 依次试 硬链接→符号链接→只登记指针，copy:true 才落实体；每一步如实回报做到哪种，
 * 绝不把「登记了指针」写成「模型搬进来了」。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
// ⚠ 具名引入会被 Rollup 判死：本文件经 `comfy-engine.ts` 的 `extraModelRoots` 被 statically
// 带进浏览器包裹，而 `__vite-browser-external` 只提供 default 壳 ⇒
// `"spawnSync" is not exported by "__vite-browser-external"`，整包 `npm run build` 失败
// （2026-10-24 实测）。同 routes-wq.ts 头注那条教训的另一种形态，口径对齐 comfy-engine.ts：
// 走默认引入，Node 侧行为逐字节不变，浏览器侧那两个调用点外各自有 try/catch ⇒ 拿 null / 空串。
import cp from 'node:child_process'
import { PRIVATE_ROOT } from '../../../src/core-runtime-data.ts'
import { writeAtomic } from '../../../src/core-atomic-write.ts'
import { COMFY_MODEL_TYPES, isMmprojFile, scanComfyModels, type ComfyModelFile, type ComfyScanResult, type ComfyScanFailure } from '../../comfy/core/comfy-models.ts'
/** 类型键与 `COMFY_MODEL_TYPES` 的 key 同名（llm / vosr2 / diffusion …）；开放联合，新类型不必改这里 */
export type ModelKindKey = 'llm' | 'vosr2' | string

export interface ModelRef {
  kind: ModelKindKey
  /** 相对类型目录的名字（可以带子目录，如 `Q35-4B-G-UD/xxx.gguf`） */
  name: string
  /** 解析出来的绝对路径（via=pointer 时就是原始出处） */
  path: string
  /** 字节数；0 = 登记时就没查到 */
  size: number
  /** 登记时间（ISO）；实体文件也带，便于看「什么时候收进来的」 */
  addedAt?: string
  /** 怎么进的这个目录：link=硬链接 / symlink=符号链接 / junction=目录联接（夹型模型跨盘也能真放进我们目录，见下） / copy=实体复制 / pointer=只登记路径 / already=本来就在 */
  via?: 'link' | 'symlink' | 'junction' | 'copy' | 'pointer' | 'already'
  /** 原始出处（指针模式下记的就是它） */
  source?: string
}

export interface StoreManifest {
  version: number
  root: string
  refs: ModelRef[]
}

/** 我们的模型目录根：env `AZIYA_MODELS_DIR` > `<隐私根>/models`（与 resolveComfyRoot 同风格的隔离操作杆） */
export function ourModelsRoot(env: Record<string, string | undefined> = process.env): string {
  const fromEnv = String(env.AZIYA_MODELS_DIR || '').trim()
  if (fromEnv) return pathMod.resolve(fromEnv)
  return pathMod.join(PRIVATE_ROOT, 'models')
}

function manifestFile(root: string): string {
  return pathMod.join(root, 'manifest.json')
}

/** 读清单。读不到 / 坏了都回空表（不抛）—— 但坏的那一份得留一行日志，别静默当没有 */
export function readStoreManifest(root: string = ourModelsRoot()): StoreManifest {
  const empty: StoreManifest = { version: 1, root, refs: [] }
  try {
    const raw = JSON.parse(fs.readFileSync(manifestFile(root), 'utf8'))
    const refs = Array.isArray(raw?.refs) ? raw.refs : []
    return {
      version: Number(raw?.version) || 1,
      root,
      refs: refs.filter((r: ModelRef) => r && typeof r.name === 'string' && typeof r.path === 'string'),
    }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code
    if (code !== 'ENOENT') console.warn(`[model-store] manifest 读不到或坏了（${code || String(e)}），按空清单继续：${manifestFile(root)}`)
    return empty
  }
}

export function writeStoreManifest(m: StoreManifest, root: string = ourModelsRoot()): boolean {
  try {
    fs.mkdirSync(root, { recursive: true })
    writeAtomic(manifestFile(root), JSON.stringify({ ...m, root }, null, 2))
    return true
  } catch (e) {
    console.error('[model-store] 清单持久化失败:', String((e as Error)?.message || e))
    return false
  }
}

/**
 * 名字里的越界形态一律拒（`..`、绝对路径、盘符）—— 这一格是用户在界面上填的，
 * 拼进 `join(root, kind, name)` 之前不挡住就等于给出「写我们目录外任意文件」的口。
 */
function safeName(name: string): string | null {
  const clean = String(name || '').trim().replace(/\\/g, '/')
  if (!clean || clean.includes('..') || clean.startsWith('/') || /^[a-zA-Z]:/.test(clean)) return null
  return clean.split('/').filter(Boolean).join('/')
}

function safeKind(kind: string): string | null {
  return safeName(kind)
}

function sizeOr0(p: string): number {
  try { return fs.statSync(p).size } catch { return 0 }
}

/** 与 `comfy-models.ts` 那份 MODEL_EXT 同一组扩展名（这一格只用来算文件夹的字节总量） */
const WEIGHT_EXT_RE = /\.(safetensors|ckpt|pt|pth|bin|gguf)$/i
const PLACEHOLDER_RE = /^put_/i

/** 这一类是不是「一个文件夹 = 一颗模型」（判据只在 `COMFY_MODEL_TYPES` 的 asDir 那一格） */
function isAsDirKind(kind: string): boolean {
  return COMFY_MODEL_TYPES.some((t) => t.key === kind && t.asDir)
}

/**
 * 文件夹型模型的存在判据与大小读数：**是目录且里面确实有权重**（递归两层，与
 * `walkModelSubdirs` 那条口径一致）。只放 `put_*` 占位文件的空壳不算一颗模型 ——
 * 否则下拉里会出现一条选了也跑不了的假选项，而解析那一侧又会回一个能用的路径。
 */
function folderWeights(p: string, f: typeof fs = fs): number {
  let total = 0
  const walk = (d: string, depth: number): void => {
    if (depth > 2) return
    let es: fs.Dirent[]
    try { es = f.readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const x of es) {
      const full = pathMod.join(d, x.name)
      if (x.isDirectory()) walk(full, depth + 1)
      else if (WEIGHT_EXT_RE.test(x.name) && !PLACEHOLDER_RE.test(x.name)) total += sizeOr0(full)
    }
  }
  try {
    if (!f.statSync(p).isDirectory()) return 0
  } catch { return 0 }
  walk(p, 1)
  return total
}

/** 名字指向的东西合不合格：文件看大小，文件夹型看「是不是目录且里面有权重」 */
function measureFor(kind: string, p: string): number {
  return isAsDirKind(kind) ? folderWeights(p) : sizeOr0(p)
}

/**
 * 「这条吞掉了异常」的**唯一**留痕口（卫生闸把只有注释的空 catch 算静默账，见 repo-hygiene ⑧）。
 * 只在真异常上说话：目录还没建 / 文件还没在 这类正常路径一律走返回空值或 false 的探针，不进这里。
 */
function noteSwallow(what: string, e: unknown, where = ''): void {
  const code = (e as NodeJS.ErrnoException)?.code || ''
  console.warn(`[model-store] ${what}失败（${code || String((e as Error)?.message || e)}）：${where}`)
}

export interface ResolveResult {
  name: string
  path: string
  foundIn: 'store' | 'manifest' | 'settings' | 'comfy' | 'nowhere'
  exists: boolean
  size: number
}

/**
 * 设置页那两格 → 某一型的**额外扫描/解析根**。顺序就是优先级：
 * ① 该型单独指的路径（`modelDirs[key]`）② 「统一模型目录」下该型的子目录
 * （`modelsRoot/<ComfyUI 那一套目录名>`，如 `modelsRoot/LLM`、`modelsRoot/vae`）。
 * 都没填就是空数组 ⇒ 一切照旧（我们的店 → 清单指针 → ComfyUI 安装根），
 * 这次加的东西不许把没用它的人挡在外面。
 *
 * 为什么认的是「目录」而不是「文件」：用户那句话要的是「以后换机器/换盘，只改设置里这一条路径」，
 * 那就得让每型仍按 ComfyUI 那套目录名各自归位，否则统一根下塞一堆平铺文件，
 * 下拉与运行时又得分两套判据去认（本仓「一能力一描述源」的反例）。
 */
/**
 * 设置里那几条「模型根」（2026-10-18，照 ComfyUI 的模型目录列表：一个列表可以有多条根）。
 * 新字段 `modelsRoots` 是列表；老的单个 `modelsRoot` 当成其中一条 —— **读时归一，不写盘迁移**
 * （旧文档照样能用，界面保存一次就换成新形状）。去重按大小写不敏感（Windows 同一处目录两种写法）。
 */
export function modelRootsOf(
  settings: { modelsRoots?: string[]; modelsRoot?: string } | undefined,
): string[] {
  const out: string[] = []
  const push = (p: unknown): void => {
    const s = String(p || '').trim()
    if (!s) return
    const abs = pathMod.resolve(s)
    if (out.some((x) => x.toLowerCase() === abs.toLowerCase())) return
    out.push(abs)
  }
  if (Array.isArray(settings?.modelsRoots)) for (const p of settings.modelsRoots) push(p)
  push(settings?.modelsRoot)
  return out
}

/**
 * 归一「一格的路径」：老的单个字符串 / 新的数组都收成 `string[]`（只留非空）。
 * 用户 2026-10-18：「每个类型可以单独设置，而且可以多个」—— 每型因此是一**列**目录，不是一格。
 */
export function dirListOf(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x || '').trim()).filter(Boolean)
  const s = String(v || '').trim()
  return s ? [s] : []
}

export function extraModelRoots(
  settings: { modelsRoots?: string[]; modelsRoot?: string; modelDirs?: Record<string, string | string[]> } | undefined,
  key: string,
  kindDirNames: readonly string[] = [],
): string[] {
  const out: string[] = []
  // 某一型单独指的目录（可以多条）：排最前 —— 老口径「类型专属 > 模型根 > 安装根」不变
  for (const own of dirListOf(settings?.modelDirs?.[key])) out.push(pathMod.resolve(own))
  // 每一条模型根都按 ComfyUI 那套子目录名展开（多根 = 同一个类型可以在几处盘上都有）
  for (const base of modelRootsOf(settings)) {
    for (const d of kindDirNames) out.push(d ? pathMod.join(base, d) : base)
  }
  return out
}

/**
 * 列一个额外根里该型看得见的名：
 *  · `asDir` 那一档（VOSR2 那种「一个文件夹 = 一颗模型」）只认**一层子目录**且里面得有权重；
 *  · 其余递归取文件相对路径，深度口径跟 `comfy-models.ts` 的 `MAX_DEPTH` 一致（两层）。
 * 读不到就是空 —— 指错路径要在界面上表现为「这一条没有东西」，而不是把整张下拉打爆。
 */
function namesUnderRoot(root: string, asDir: boolean): string[] {
  const out: string[] = []
  // 「这个文件夹里到底有没有权重」：VOSR2 那颗是 `VOSR2/checkpoints/ema_model.safetensors`
  // —— 文件在**下一层**，只看直接子文件会把一整类真模型判成空目录（实测错过一次）。
  const hasWeights = (dir: string, depth = 0): boolean => {
    if (depth > 2) return false
    try {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = pathMod.join(dir, e.name)
        if (e.isDirectory()) { if (hasWeights(p, depth + 1)) return true }
        else if (/\.(safetensors|ckpt|pt|pth|bin|gguf)$/i.test(e.name)) return true
      }
    } catch { return false }
    return false
  }
  try {
    if (asDir) {
      for (const e of fs.readdirSync(root, { withFileTypes: true })) {
        if (e.isDirectory() && !/^put_/i.test(e.name) && hasWeights(pathMod.join(root, e.name))) out.push(e.name)
      }
      return out.sort()
    }
    const walk = (dir: string, rel: string, depth: number) => {
      if (depth > 2) return
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue
        const p = pathMod.join(dir, e.name)
        const nm = rel ? `${rel}/${e.name}` : e.name
        if (e.isDirectory()) walk(p, nm, depth + 1)
        else if (/\.(safetensors|ckpt|pt|pth|bin|gguf)$/i.test(e.name) && !/^put_/i.test(e.name)) out.push(nm)
      }
    }
    walk(root, '', 0)
  } catch { return out }
  return out.sort()
}

/**
 * 一个名字 → 实际文件，按 ①我们目录 ②清单指针 ②½ 设置里指的根 ③ComfyUI 目录 找。
 * `comfyKindDirs` 是最后一层要试的目录（相对 `models/`），由调用方从 `COMFY_MODEL_TYPES` 给 ——
 * 本模块不自己决定「llm 该去哪个目录」，那是模型类型表那一侧的判据（一能力一描述源）。
 */
export function resolveModelFile(opts: {
  kind: ModelKindKey
  name: string
  storeRoot?: string
  comfyModelsDir?: string
  comfyKindDirs?: string[]
  /** 设置页那两格指来的根（绝对路径，已由 `extraModelRoots` 排好优先级） */
  extraDirs?: string[]
}): ResolveResult {
  const kind = safeKind(opts.kind)
  const storeRoot = opts.storeRoot || ourModelsRoot()
  const rel = safeName(opts.name)
  const miss: ResolveResult = { name: String(opts.name || ''), path: '', foundIn: 'nowhere', exists: false, size: 0 }
  if (!kind || !rel) return miss
  // ① 我们目录里的实体（硬链接 / 符号链接 / 联接 / 复制来的都算这一层）
  const ours = pathMod.join(storeRoot, kind, ...rel.split('/'))
  const s1 = measureFor(kind, ours)
  if (s1 > 0) return { name: rel, path: ours, foundIn: 'store', exists: true, size: s1 }
  // ②½ 设置里指的路径（2026-10-29 用户口径：模型也用我们自己的目录）。
  // **排到清单指针前面**：清单里存的是「当年拉起时报回来的那一份」（实测常常是 ComfyUI 安装目录那份），
  // 而设置里指的目录才是他现在的家 —— 同一个名字两边都有时，必须认他自己那一份。
  for (const dir of opts.extraDirs || []) {
    const p = pathMod.join(dir, ...rel.split('/'))
    const s25 = measureFor(kind, p)
    if (s25 > 0) return { name: rel, path: p, foundIn: 'settings', exists: true, size: s25 }
  }
  // ② 清单指针（登记过但实体不在我们目录里的那些）
  const ref = readStoreManifest(storeRoot).refs.find((r) => r.kind === kind && safeName(r.name) === rel)
  if (ref) {
    const s2 = measureFor(kind, ref.path)
    if (s2 > 0) return { name: rel, path: ref.path, foundIn: 'manifest', exists: true, size: s2 }
  }
  // ③ ComfyUI 安装根（还在用它的人不许被这次改造挡住）
  if (opts.comfyModelsDir) {
    for (const d of opts.comfyKindDirs || []) {
      const p = pathMod.join(opts.comfyModelsDir, d, ...rel.split('/'))
      const s3 = measureFor(kind, p)
      if (s3 > 0) return { name: rel, path: p, foundIn: 'comfy', exists: true, size: s3 }
    }
  }
  return { name: rel, path: ours, foundIn: 'nowhere', exists: false, size: 0 }
}

/**
 * 上游 `/v1/models` 报回来的 id 折叠成人看得懂的那一段。
 * llama.cpp 把**加载时那个绝对路径**原样当 id 吐回来（2026-10-22 实测：
 * `C:\Users\...\Qwen3.5-4B-Q4_K_M.gguf`），直接进下拉就是一行既没法看、又和盘上名字对不上的字符串。
 * 只折「真像路径的」：Ollama 的 `library/qwen3:latest` 那种带斜杠的名字**不动** ——
 * 那是发给上游的真 id，折了就打不开（这一格宁可留原样，也不替人猜）。
 */
export function foldServedModelId(id: string): string {
  const s = String(id || '').trim()
  if (!s) return ''
  const looksLikePath = s.includes('\\') || /^[a-zA-Z]:[\\/]/.test(s) || s.startsWith('/')
  if (!looksLikePath) return s
  const base = s.split(/[\\/]/).filter(Boolean).pop() || s
  return base.replace(/\.gguf$/i, '')
}

/** 名字切成可比的词：`Qwen3.8-27B-Q4_K_M` → qwen3 / 8 / 27b / q4 / k / m */
function nameTokens(s: string): string[] {
  return String(s || '').replace(/\.gguf$/i, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
}

export interface LooseGgufMatch {
  name: string
  path: string
  exists: boolean
  /** exact = 名字逐字命中；extension = 补了 .gguf 才命中；loose = 按词命中；ambiguous = 命中多颗；nowhere = 没有 */
  foundIn: 'exact' | 'extension' | 'loose' | 'ambiguous' | 'nowhere'
  size: number
  /** 命中多颗时念出来给人挑；一颗都没有时念的是「那几格里其实有哪些」 */
  candidates: string[]
  /** 找过哪些目录（「设置里指了路径却没生效」只有报出目录才可自查） */
  searched: string[]
}

/**
 * 槽上那颗文件与名册里那个名字是不是同一颗 —— 与 `resolveLlamaGguf` 同一把尺子（按词全含）。
 * 代理口拿它判「这一扇在跑的这颗，是不是这一发点名要的那颗」，不对就重拉，不许拿 A 答 B。
 */
export function llamaNameMatchesModelFile(fileName: string, wantName: string): boolean {
  const want = nameTokens(wantName)
  if (want.length === 0) return true
  const have = new Set(nameTokens(pathMod.basename(String(fileName || ''))))
  return want.every((t) => have.has(t))
}

/**
 * 那几格里到底有哪些主模型文件（投影件不算）。
 * `resolveLlamaGguf` 与「下拉该列什么」必须吃同一份读数 —— 否则列表里点得到、解析那一侧说没有。
 */
function llamaScanDirs(opts: {
  kind: ModelKindKey
  storeRoot?: string
  comfyModelsDir?: string
  comfyKindDirs?: string[]
  extraDirs?: string[]
}): { searched: string[] } {
  const kind = safeKind(opts.kind) || 'llm'
  const storeRoot = opts.storeRoot || ourModelsRoot()
  const searched = [pathMod.join(storeRoot, kind), ...(opts.extraDirs || [])]
  if (opts.comfyModelsDir) {
    for (const d of opts.comfyKindDirs || []) searched.push(pathMod.join(opts.comfyModelsDir, d))
  }
  return { searched }
}

export function llamaGgufCatalog(opts: {
  kind: ModelKindKey
  storeRoot?: string
  comfyModelsDir?: string
  comfyKindDirs?: string[]
  extraDirs?: string[]
}): { searched: string[]; files: Map<string, string> } {
  const { searched } = llamaScanDirs(opts)
  const files = new Map<string, string>()
  for (const dir of searched) {
    for (const nm of namesUnderRoot(dir, false)) {
      if (!/\.gguf$/i.test(nm) || isMmprojFile(nm)) continue
      if (!files.has(nm)) files.set(nm, pathMod.join(dir, ...nm.split('/')))
    }
  }
  return { searched, files }
}

/** 视觉投影件目录：与主模型那条**同一批根**（少一处就会出现「模型找得到、投影件找不到」） */
function llamaMmprojCatalog(opts: {
  kind: ModelKindKey
  storeRoot?: string
  comfyModelsDir?: string
  comfyKindDirs?: string[]
  extraDirs?: string[]
}): { searched: string[]; files: Map<string, string> } {
  const { searched } = llamaScanDirs(opts)
  const files = new Map<string, string>()
  for (const dir of searched) {
    for (const nm of namesUnderRoot(dir, false)) {
      if (!/\.gguf$/i.test(nm) || !isMmprojFile(nm)) continue
      if (!files.has(nm)) files.set(nm, pathMod.join(dir, ...nm.split('/')))
    }
  }
  return { searched, files }
}

/**
 * 配对时不算「身份」的词：量化档位、精度、投影件/MTP 标记。
 * 剩下的词（家族 + 版本 + 尺寸 + 微调名）才是同一颗模型 —— 本机三对实测：
 *   Qwen3.6-35B-A3B-Uncensored-HauhauCS-Aggressive-IQ2_M ↔ mmproj-…-Aggressive-f16
 *   Qwen3.8-27B-Uncensored-noMTP-Q4_K_M                    ↔ mmproj-…-Uncensored-vision-f16
 *   Qwen3.5-4B-Q4_K_M                                      ↔ Qwen3.5-4B-mmproj-BF16
 */
const MMPROJ_NOISE = new Set([
  'gguf', 'mmproj', 'vision', 'vl', 'mtp', 'nomtp',
  'f16', 'bf16', 'f32', 'fp16', 'fp32',
  'iq1', 'iq2', 'iq3', 'iq4', 'q2', 'q3', 'q4', 'q5', 'q6', 'q8',
  'k', 'm', 's', 'l', 'ud', 'xl', 'xs',
])

function identityTokens(name: string): string[] {
  return nameTokens(pathMod.basename(String(name || ''))).filter((t) => !MMPROJ_NOISE.has(t))
}

export interface MmprojMatch {
  /** 配上的投影件名（相对类型目录）；没配上为空 */
  name: string
  path: string
  exists: boolean
  /** paired = 唯一命中；none = 这颗没有投影件；ambiguous = 不止一枚配得上，不替人挑 */
  foundIn: 'paired' | 'none' | 'ambiguous'
  /** 歧义时是命中的那几枚；没命中时是那几格里现有的全部投影件 */
  candidates: string[]
  searched: string[]
}

/**
 * 主模型名 → 它的视觉投影件。聊天带图时 llama-server 必须有 `--mmproj`，否则上游直接回
 * `image input is not supported - hint: provide the mmproj`（实测那条）。
 * 判据：主模型的身份词必须**全部**出现在投影件名里；名字里多出 `vision` 不算差异。
 * 命中多枚时**不替人挑** —— 配错投影件的后果是载入即失败，比不带视觉更糟。
 */
export function resolveMmprojForModel(opts: {
  kind: ModelKindKey
  name: string
  storeRoot?: string
  comfyModelsDir?: string
  comfyKindDirs?: string[]
  extraDirs?: string[]
}): MmprojMatch {
  const { searched, files } = llamaMmprojCatalog(opts)
  const rel = safeName(opts.name) || ''
  const base: MmprojMatch = { name: '', path: '', exists: false, foundIn: 'none', candidates: [], searched }
  const want = identityTokens(rel)
  if (!want.length) return { ...base, candidates: [...files.keys()] }
  const hits = [...files.keys()].filter((nm) => {
    const have = new Set(identityTokens(nm))
    return want.every((t) => have.has(t))
  })
  if (hits.length === 1) {
    const p = files.get(hits[0]) || ''
    return { ...base, name: hits[0], path: p, exists: sizeOr0(p) > 0, foundIn: 'paired', candidates: [] }
  }
  return { ...base, foundIn: hits.length > 1 ? 'ambiguous' : 'none', candidates: hits.length > 1 ? hits : [...files.keys()] }
}

/**
 * 聊天那一侧的模型名 → 盘上那颗 .gguf。
 *
 * 为什么不能只用 `resolveModelFile`：名册里存的是**当年拉起时 llama-server 报回来的别名**
 * （`Qwen3.8-27B-Q4_K_M`），而盘上的文件早换过一轮（`Qwen3.8-27B-Uncensored-noMTP-Q4_K_M.gguf`）。
 * 逐字比对的结果就是「下拉里选得到、一调用就说没有这颗」，而自愈那条口拿这个名字去解析必然落空。
 * 四级：逐字 → 补 `.gguf` → 按词全含（唯一命中才算）→ 只点名不猜。
 * 命中多颗时**不替人挑**：把候选念出来，让人改名或换一档量化。
 */
export function resolveLlamaGguf(opts: {
  kind: ModelKindKey
  name: string
  storeRoot?: string
  comfyModelsDir?: string
  comfyKindDirs?: string[]
  extraDirs?: string[]
}): LooseGgufMatch {
  const rel = safeName(opts.name) || ''
  const { searched, files } = llamaGgufCatalog(opts)
  const base = { name: rel, path: '', exists: false, candidates: [] as string[], searched } as LooseGgufMatch

  const strict = resolveModelFile(opts)
  if (strict.exists) return { ...base, path: strict.path, exists: true, size: strict.size, foundIn: 'exact' }
  if (rel && !/\.gguf$/i.test(rel)) {
    const withExt = resolveModelFile({ ...opts, name: `${rel}.gguf` })
    if (withExt.exists) {
      return { ...base, name: withExt.name, path: withExt.path, exists: true, size: withExt.size, foundIn: 'extension' }
    }
  }

  const all = [...files.keys()]
  if (!rel) return { ...base, foundIn: 'nowhere', size: 0, candidates: all }

  const want = nameTokens(rel)
  const lowered = rel.toLowerCase()
  const hits = all.filter((nm) => {
    const low = nm.toLowerCase()
    if (low === `${lowered}.gguf` || low === lowered) return true
    if (want.length === 0) return false
    const have = new Set(nameTokens(nm))
    return want.every((t) => have.has(t))
  })
  if (hits.length === 1) {
    const p = files.get(hits[0]) || ''
    return { ...base, name: hits[0], path: p, exists: sizeOr0(p) > 0, size: sizeOr0(p), foundIn: 'loose', candidates: [] }
  }
  return { ...base, foundIn: hits.length > 1 ? 'ambiguous' : 'nowhere', size: 0, candidates: hits.length > 1 ? hits : all }
}

export interface AdoptResult {
  ok: boolean
  /** 实际做到的那一步，写进清单的 via 就是它 */
  mode: 'link' | 'symlink' | 'junction' | 'copy' | 'pointer' | 'already' | 'rejected'
  path: string
  size: number
  error: string
}

/**
 * 把一个模型「收进我们的目录」。依次试，且**如实回报做到的是哪一种**：
 *   已存在 → already；硬链接成功 → link；符号链接成功 → symlink；
 *   源是**文件夹**时先试目录联接 → junction（2026-10-09 本机实测：跨盘目录联接不需要管理员
 *   权限就能成，于是 VOSR2 那一类「一个文件夹 = 一颗模型」能真的出现在我们目录里而不复制一个字节）；
 *   `copy:true` 且复制成功 → copy；都不行且没开复制 → pointer（只登记路径，一点盘都不占）。
 */
export function adoptIntoStore(opts: {
  kind: ModelKindKey
  name: string
  sourcePath: string
  storeRoot?: string
  copy?: boolean
  /** 注入以便单测（默认真 fs） */
  fsImpl?: typeof fs
  now?: () => string
}): AdoptResult {
  const f = opts.fsImpl || fs
  const storeRoot = opts.storeRoot || ourModelsRoot()
  const kind = safeKind(opts.kind)
  const rel = safeName(opts.name)
  if (!kind) return { ok: false, mode: 'rejected', path: '', size: 0, error: `类型名不合法：${opts.kind}` }
  if (!rel) return { ok: false, mode: 'rejected', path: '', size: 0, error: '名字不合法（不许绝对路径或 ..）' }
  let srcIsDir = false
  let srcSize = -1
  try {
    const st = f.statSync(opts.sourcePath)
    srcIsDir = st.isDirectory()
    srcSize = srcIsDir ? folderWeights(opts.sourcePath, f) : st.size
  } catch { srcSize = -1 }
  if (srcSize < 0) return { ok: false, mode: 'rejected', path: '', size: 0, error: `源文件不存在：${opts.sourcePath}` }
  // 空壳（只有 put_* 占位文件）当场拒：登记进去就是下拉里一条选了也跑不了的假选项
  if (srcSize === 0) return { ok: false, mode: 'rejected', path: '', size: 0, error: srcIsDir ? `这个文件夹里没有权重文件（空壳登记进去就是一条假选项）：${opts.sourcePath}` : `源文件是 0 字节：${opts.sourcePath}` }
  const addedAt = (opts.now || (() => new Date().toISOString()))()

  const dest = pathMod.join(storeRoot, kind, ...rel.split('/'))
  const register = (placedPath: string, via: ModelRef['via'], error = ''): AdoptResult => {
    const wrote = upsertRef(storeRoot, { kind, name: rel, path: placedPath, size: srcSize, addedAt, via, source: opts.sourcePath })
    if (!wrote) return { ok: false, mode: 'rejected', path: placedPath, size: srcSize, error: '清单写不进去（目录不可写？）' }
    return { ok: true, mode: via === 'already' ? 'already' : (via as AdoptResult['mode']), path: placedPath, size: srcSize, error }
  }

  // 「在不在」用返回 0 的探针而不是空 catch —— 卫生闸把「只有注释的空 catch」照样算静默账，
  // 而这一处本来就不是异常：目录里还没有这一颗是正常路径。
  const probeSize = (p: string): number => {
    try {
      const st = f.statSync(p)
      return st.isDirectory() ? folderWeights(p, f) : st.size
    } catch { return 0 }
  }
  if (probeSize(dest) > 0) return register(dest, 'already')

  try { f.mkdirSync(pathMod.dirname(dest), { recursive: true }) } catch (e) {
    // 建目录失败不致命：下面三条会各自失败并落到 pointer 模式，但这一行必须留下，
    // 否则「为什么只登记了指针」的真相就少了一格（磁盘满 / 目录被占用与跨盘是完全不同的因）
    noteSwallow('建类型目录', e, pathMod.dirname(dest))
  }

  const tryLink = (): boolean => { try { f.linkSync(opts.sourcePath, dest); return true } catch { return false } }
  const trySymlink = (): boolean => { try { f.symlinkSync(opts.sourcePath, dest); return true } catch { return false } }
  /** 目录联接（Windows junction / 其他平台的目录软链）—— 源是文件夹时才试，跨盘也能成且不占盘 */
  const tryJunction = (): boolean => { try { f.symlinkSync(opts.sourcePath, dest, 'junction'); return true } catch { return false } }
  const tryCopy = (): boolean => {
    try {
      // 大文件不整块读进内存：16.5GB 那颗会把进程直接撑爆
      const a = f.openSync(opts.sourcePath, 'r')
      const b = f.openSync(dest, 'w')
      const buf = Buffer.alloc(8 * 1024 * 1024)
      try {
        for (;;) {
          const n = f.readSync(a, buf, 0, buf.length, null)
          if (!n) break
          f.writeSync(b, buf, 0, n)
        }
      } finally {
        f.closeSync(a)
        f.closeSync(b)
      }
      return true
    } catch (e) {
      // 半截文件必须清掉；清不掉也要留下这一行，否则磁盘上多一颗残缺 gguf 而没人知道
      try { f.rmSync(dest, { force: true }) } catch (rmErr) { noteSwallow('清理半截复制文件', rmErr, dest) }
      noteSwallow('复制实体模型', e, opts.sourcePath)
      return false
    }
  }

  if (srcIsDir && tryJunction()) return register(dest, 'junction')
  if (tryLink()) return register(dest, 'link')
  if (trySymlink()) return register(dest, 'symlink')
  if (opts.copy && tryCopy()) return register(dest, 'copy')
  // 跨盘（本机实测文件那两条 = EXDEV + EPERM）又没开复制 ⇒ 只登记指针，并把「为什么没有实体文件」说清
  return register(opts.sourcePath, 'pointer', `没做实体文件（链接不可用，且未开复制），只登记了指针：${opts.sourcePath}`)
}

/** 批量收编（设置页「把 ComfyUI 里现有这些都登记进来」那一枚按钮的落点） */
export function adoptMany(opts: {
  kind: ModelKindKey
  items: Array<{ name: string; sourcePath: string }>
  storeRoot?: string
  copy?: boolean
  fsImpl?: typeof fs
}): Array<AdoptResult & { name: string }> {
  return (opts.items || []).map((it) => ({
    name: it.name,
    ...adoptIntoStore({ kind: opts.kind, name: it.name, sourcePath: it.sourcePath, storeRoot: opts.storeRoot, copy: opts.copy, fsImpl: opts.fsImpl }),
  }))
}

/** 登记 / 更新一条（按 kind+name 覆盖） */
function upsertRef(root: string, ref: ModelRef): boolean {
  const m = readStoreManifest(root)
  const rel = safeName(ref.name) || ref.name
  const next = m.refs.filter((r) => !(r.kind === ref.kind && (safeName(r.name) || r.name) === rel))
  next.push({ ...ref, name: rel })
  return writeStoreManifest({ ...m, refs: next }, root)
}

/**
 * 我们目录与清单里都有什么（设置页那一格「我到底收了哪些、各是哪一层」的读数）。
 * `reachable` 是**实际能不能拿到这个文件** —— 指针指向的文件被人挪走 / 删了，这里就是 false，
 * 界面上要看得见，否则下一条报错又会变成「不知道为什么找不到模型」。
 */
export function listStoreContents(root: string = ourModelsRoot()): {
  files: Array<{ kind: string; name: string; size: number }>
  refs: Array<ModelRef & { reachable: boolean }>
} {
  const files: Array<{ kind: string; name: string; size: number }> = []
  try {
    for (const kind of fs.readdirSync(root)) {
      if (kind === 'manifest.json') continue
      const dir = pathMod.join(root, kind)
      let st
      try { st = fs.statSync(dir) } catch { continue }
      if (!st.isDirectory()) continue
      const walk = (d: string, prefix: string) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = pathMod.join(d, e.name)
          const nm = prefix ? `${prefix}/${e.name}` : e.name
          if (e.isDirectory()) walk(p, nm)
          else files.push({ kind, name: nm, size: sizeOr0(p) })
        }
      }
      walk(dir, '')
    }
  } catch (e) {
    // 目录还没建 = 空表，那是正常状态；其余（权限 / 网络盘）必须留一行，否则界面上「一条都没有」无从解释
    const code = (e as NodeJS.ErrnoException)?.code
    if (code !== 'ENOENT') noteSwallow('列我们目录', e, root)
  }
  const seen = new Set(files.map((x) => `${x.kind}\u0000${x.name}`))
  const refs = readStoreManifest(root).refs.map((r) => ({ ...r, reachable: seen.has(`${r.kind}\u0000${safeName(r.name) || r.name}`) || sizeOr0(r.path) > 0 }))
  return { files, refs }
}

/**
 * 下拉与运行时吃的总清单：**我们的目录 ∪ 清单指针 ∪ ComfyUI 安装根**。
 * 为什么合并住在这一侧而不是 `comfy-models.ts`：那一份的职责是「如实扫 ComfyUI」，
 * 让它反过来知道我们的目录就等于把「独立于 ComfyUI」写进 Comfy 扫描器里。
 *
 * 三条口径：
 *  · **我们的排在前面**且同名去重 —— 用户把某颗收编后又自己放了一份到 `.aziya/models/` 时，
 *    界面与运行时都应拿到我们这一份（那才是「指到我们这里」的意思）。
 *  · ComfyUI **读不到不再是致命**：只要我们有内容就回 ok:true，并把 Comfy 那侧的失败原因
 *    原样带在 `comfyError` 里（不假装扫到了，也不因为别人没装 ComfyUI 就空着下拉）。
 *  · 我们目录里的类型键若不在 `COMFY_MODEL_TYPES` 表上（如 `vosr2`），**补一条**类型项 ——
 *    否则新收的目录在界面上根本不存在。
 */
export function scanModelsAvailable(
  env: Record<string, string | undefined> = process.env,
  settings: { installDir?: string; modelsRoots?: string[]; modelsRoot?: string; modelDirs?: Record<string, string | string[]> } = {},
  storeRoot?: string,
  /** 注入以便单测（默认真扫描器；这一格唯一用途是让「Comfy 读不到」这一支可验） */
  scanImpl: typeof scanComfyModels = scanComfyModels,
): ComfyScanResult | ComfyScanFailure {
  const scan = scanImpl(env, settings)
  const root = storeRoot || ourModelsRoot(env)
  const { files, refs } = listStoreContents(root)
  // asDir 那一类（VOSR2 那种「一个文件夹 = 一颗模型」）在我们目录里是摊平成文件列的
  // （`VOSR2/checkpoints/ema_model.safetensors`），而加载器要的是文件夹名 ⇒ 折回第一层再并，
  // 否则下拉里会同时出现「VOSR2」和三条它的内部文件，四条选项其实是一颗模型。
  const asDirKeys = new Set(COMFY_MODEL_TYPES.filter((t) => t.asDir).map((t) => t.key))
  const oursByKind = new Map<string, Set<string>>()
  const add = (kind: string, name: string) => {
    const folded = asDirKeys.has(kind) ? name.split('/')[0] : name
    if (!oursByKind.has(kind)) oursByKind.set(kind, new Set())
    oursByKind.get(kind)!.add(folded)
  }
  for (const x of files) add(x.kind, x.name)
  for (const r of refs) if (r.reachable) add(r.kind, safeName(r.name) || r.name)
  // ②½ 设置里那两格（类型专属目录 / 统一模型目录）指来的根，并进**同一张 ours 表**：
  // 它们和「我们目录里的东西」一样都是「不靠 ComfyUI 的那一侧」，
  // 分两栏列反而要第二套渲染判据。真正谁赢的优先级在 `resolveModelFile` 那一条链上定，不在这里。
  for (const spec of COMFY_MODEL_TYPES) {
    for (const root of extraModelRoots(settings, spec.key, spec.dirs)) {
      for (const n of namesUnderRoot(root, !!spec.asDir)) add(spec.key, n)
    }
  }

  if (!scan.ok) {
    // 一条都没有 ⇒ 保持原来那份结构化降级（界面上要看得见「两边都没读到」而不是一片空白）
    if (!oursByKind.size) return scan
    const types = COMFY_MODEL_TYPES.map((spec) => ({
      ...spec,
      files: [...(oursByKind.get(spec.key) || [])].sort().map((name) => ({ name, dir: spec.dirs[0] || '' })),
    }))
    for (const kind of oursByKind.keys()) {
      if (COMFY_MODEL_TYPES.some((s) => s.key === kind)) continue
      types.push({ key: kind, label: `我们的目录（${kind}）`, dirs: [kind], files: [...oursByKind.get(kind)!].sort().map((name) => ({ name, dir: kind })) })
    }
    return { ok: true, root: scan.root, rootSource: scan.rootSource, modelsDir: scan.modelsDir || '', types, comfyError: scan.reason }
  }

  const types = scan.types.map((t) => {
    const ours = oursByKind.get(t.key)
    if (!ours || !ours.size) return t
    const merged: ComfyModelFile[] = [...[...ours].sort()].map((name) => ({ name, dir: t.dirs[0] || '' }))
    for (const f of t.files) if (!ours.has(f.name)) merged.push(f)
    return { ...t, files: merged }
  })
  for (const kind of oursByKind.keys()) {
    if (COMFY_MODEL_TYPES.some((s) => s.key === kind)) continue
    types.push({
      key: kind,
      label: `我们的目录（${kind}）`,
      dirs: [kind],
      files: [...oursByKind.get(kind)!].sort().map((name) => ({ name, dir: kind })),
    })
  }
  return { ...scan, types }
}

/**
 * 这张卡现在还剩多少 MiB（多卡取最空的一张）。读不到就回 null —— 调用方按「判不出」放行，
 * 绝不把「问不到 nvidia-smi」写成「显存够」。`AZIYA_LLAMA_VRAM_GATE=0` 整道闸关掉。
 */
export function gpuFreeMib(): number | null {
  if (String(process.env.AZIYA_LLAMA_VRAM_GATE || '') === '0') return null
  try {
    const r = cp.spawnSync('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader,nounits'],
      { encoding: 'utf8', timeout: 2500, windowsHide: true })
    if (r.status !== 0) return null
    const vals = String(r.stdout || '').split(/\r?\n/).map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0)
    return vals.length ? Math.max(...vals) : null
  } catch { return null }
}

/**
 * 这张卡的**总**显存 MiB（多卡取最大）。读不到回 null。
 * 10 秒缓存：`/api/providers/summary` 会被反复拉，每次 spawn 一次 nvidia-smi（~0.5s）不值当。
 */
let gpuTotalCache: { at: number; v: number | null } | null = null
function gpuTotalMib(): number | null {
  const now = Date.now()
  if (gpuTotalCache && now - gpuTotalCache.at < 10_000) return gpuTotalCache.v
  let v: number | null = null
  try {
    const r = cp.spawnSync('nvidia-smi', ['--query-gpu=memory.total', '--format=csv,noheader,nounits'],
      { encoding: 'utf8', timeout: 2500, windowsHide: true })
    if (r.status === 0) {
      const vals = String(r.stdout || '').split(/\r?\n/).map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0)
      v = vals.length ? Math.max(...vals) : null
    }
  } catch { v = null }
  gpuTotalCache = { at: now, v }
  return v
}

/** 总显存字节数；判不出回 0（`planLocalContext` 收到 0 就不做自动降，交给引擎自己的显存闸） */
export function gpuTotalBytes(): number {
  const mib = gpuTotalMib()
  return mib && mib > 0 ? mib * 1048576 : 0
}

/**
 * 显存门（纯判据，便于单测）。只按**文件大小 + 1 GiB** 估，没算 KV ——
 * 它的用途是挡「另一颗引擎正占着卡」这一类（2026-10-23 实测：LocalEngine 占 19 GB 时一条
 * 本地模型消息把 llama-server 自愈拉回来，两边一起装不下，LocalEngine 从 105 tok/s 掉到 0.6，
 * 而桌面被 Windows 换出到内存、整机卡）。真按层数/头数算 KV 是另一件事，别在这儿顺手做。
 */
/**
 * 这台卡上是不是**已经有一台引擎在服务**。为什么不能只看 `gpuFreeMib()`：
 * 2026-10-23 08:5x 实拍 —— LocalEngine 闲置时它那 8 GiB 被 Windows（WDDM）换出到内存，
 * `nvidia-smi` 当场显示剩 **19,072 MiB**，于是按"剩多少"判的闸放行了 llama.cpp，
 * 后者把 18 GiB 载进专用显存，两台一起回来时只剩 **1,512 MiB** ⇒ 桌面合成器被换出、整机卡。
 * ⇒ 闲置 ≠ 让出。显存那个读数在这类机器上会被换出骗过去，所以这条判据看**进程在不在**，不看余量。
 * 读不到进程清单时返回空串（"判不出"），绝不冒充"没人占"。
 */
export function engineServingHint(): string {
  if (String(process.env.AZIYA_LLAMA_VRAM_GATE || '') === '0') return ''
  try {
    const r = cp.spawnSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 2500, windowsHide: true })
    const out = String(r.stdout || '')
    const m = out.match(/"(ninfer-serve[^"]*\.exe)"/i)
    if (m) return `一台 LocalEngine 引擎的进程还在（${m[1]}，默认本机 8091）`
  } catch {
    /* 判不出就不说话：这条闸宁可少说一句，也不许编"卡是空的" */
  }
  return ''
}

export function llamaVramGate(
  modelBytes: number,
  freeMib: number | null,
  occupied?: string,
): { ok: boolean; needMib: number; message: string } {
  const needMib = Math.ceil((Number(modelBytes) || 0) / 1048576) + 1024
  // 没显式给 occupancy 就自己探一次（两条自动腿都从这里过，判据只在这一处）
  const occ = occupied === undefined ? engineServingHint() : String(occupied || '')
  if (occ) {
    return {
      ok: false, needMib,
      message: `先不自动拉：${occ}。一张 24G 的卡装不下两台 27B —— `
        + `而且它闲着的时候那几 GiB 会被 Windows 换出到内存，所以"现在还剩多少显存"这个数字**不可信**`
        + `（今天就是这样骗过一次闸：显示剩 19,072 MiB，两台一起装上后只剩 1,512 MiB，整机卡）。`
        + `要么把那台停掉（或把会话里选的那颗换成它，就别再拉 llama），`
        + `要么由人主动点名那颗（界面手点 / 调用里带 force:true —— 人主动那一条口才允许抢）。`,
    }
  }
  if (!modelBytes || freeMib === null || freeMib >= needMib) return { ok: true, needMib, message: '' }
  return {
    ok: false, needMib,
    message: `显存不够，这一颗先不自动拉：现在只剩 ${freeMib} MiB，而这件模型按文件大小要 ≥ ${needMib} MiB（权重 + 1 GiB 余量，未算 KV）。`
      + `先把卡腾出来 —— LocalEngine（本机 8091）或 ComfyUI 出图正占着的话关掉一边；`
      + `确认要硬拉就在设置里手点那颗（人主动那一条口不设这道闸）。`,
  }
}
