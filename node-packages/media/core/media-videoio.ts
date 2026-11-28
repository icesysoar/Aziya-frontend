/**
 * videoio.ts — 视频工作流输入/输出文档目录（2026-09-28 用户需求 2a/2b）
 * ============================================================================
 * 需求原文：输入文档和输出文档统一放在 data 文件夹下；路径可在设置中调整，
 * 不被固定在单一路径。本模块是这一需求在 mock 侧的唯一落点：
 *
 *   · 输入文档：生成用的参考图/参考视频/首尾帧等媒体，归档 `<数据根>/media/inputs/`
 *     （上传时同步拷贝一份进 ComfyUI input/，LoadImage/LoadVideo 才消费得到 ——
 *      ComfyUI 侧那份只是运行副本，data/ 里这份是真相源）；
 *   · 输出文档：SaveVideo 产物在 ComfyUI output/ 落盘后，经 /view 取回字节归档
 *     `<数据根>/media/outputs/`（默认目录恰在 MEDIA_ROOT 之下 ⇒ /media/outputs/* 静态可达）。
 *
 * 路径解析优先级（与 comfy-models.resolveComfyRoot 同构口径）：
 *   env COMFY_INPUT_DOCS_DIR / COMFY_OUTPUT_DOCS_DIR  >  comfy-settings.json 的
 *   inputDir / outputDir  >  默认 `<数据根>/media/inputs|outputs`。
 * env 最优先 = 冒烟/隔离操作杆；设置留空 = 默认路径，不锁死。
 *
 * 零抛出边界（与 comfy-inputs.ts 同口径）：所有探测异常降级成结构化结果 + 人话 message。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { MEDIA_ROOT, PRIVATE_ROOT, isNode, resolveUnder, settingsFile } from '../../../src/core-runtime-data.ts'
/** 输入文档默认目录：`<数据根>/media/inputs`（在 MEDIA_ROOT 下 ⇒ /media/inputs/* 可静态访问）
 *  ⚠ 这一行是**模块求值期**跑的，而这一族执行器文件会被 `node-packages/<包>/index.ts` 静态带进前端包裹 ⇒
 *  浏览器里 `node:path` 被 vite 换成空壳、`.join` 根本不存在（2026-10-19 装机实测：整屏停在「界面未能正常渲染」，
 *  报错就是这里的 join）。口径与 runtime-data 那份窄替身同一条：Node 侧算出的值逐字节不变，浏览器侧拿空串（它不调用这一族路径）。 */
const DEFAULT_INPUT_DOCS_DIR = isNode ? pathMod.join(MEDIA_ROOT, 'inputs') : ''
/** 输出文档默认目录：`<数据根>/media/outputs`（同上 ⇒ /media/outputs/* 可静态访问） */
const DEFAULT_OUTPUT_DOCS_DIR = isNode ? pathMod.join(MEDIA_ROOT, 'outputs') : ''
/** 临时文件默认目录：`<隐私根>/temp`（2026-10-21 用户裁定：放用户数据根下、**不进 media**；
 *  不需要 /media/* 静态访问 —— 暂存文件没有对外取用的资格，落齐就走） */
const DEFAULT_TEMP_DOCS_DIR = isNode ? pathMod.join(PRIVATE_ROOT, 'temp') : ''

export interface VideoIODirsDoc {
  /** 输入文档目录（空串 = 默认路径） */
  inputDir?: string
  /** 输出文档目录（空串 = 默认路径） */
  outputDir?: string
  /** 临时文件目录（空串 = 默认 `<隐私根>/temp`；2026-10-21 用户四条裁定之 1） */
  tempDir?: string
}

export interface DirResolution {
  dir: string
  source: 'env' | 'settings' | 'default'
  exists: boolean
  /** 是否位于 MEDIA_ROOT 之下（⇒ 可经 /media/* 静态访问；自定义外部目录则 false） */
  servedByMedia: boolean
}

function resolveDir(env: Record<string, string | undefined>, envKey: string, saved: unknown, fallback: string): DirResolution {
  const probe = (dir: string, source: DirResolution['source']): DirResolution => {
    let exists = false
    try {
      exists = fs.existsSync(dir)
    } catch { /* 权限/网络盘异常 = 视为不存在 */ }
    // /media/* 只服务 MEDIA_ROOT 之下的物理路径（server.ts resolveUnder(MEDIA_ROOT, …)）；
    // 自定义目录在根外时如实标注，调用方回退 file 路径而非编一个 404 的 URL。
    const rel = pathMod.relative(MEDIA_ROOT, dir)
    const servedByMedia = !!rel && !rel.startsWith('..') && !pathMod.isAbsolute(rel)
    return { dir, source, exists, servedByMedia }
  }
  const fromEnv = String(env?.[envKey] || '').trim()
  if (fromEnv) return probe(pathMod.resolve(fromEnv), 'env')
  const savedTrim = String(saved ?? '').trim()
  if (savedTrim) return probe(pathMod.resolve(savedTrim), 'settings')
  return probe(fallback, 'default')
}

/** 输入文档目录解析：env COMFY_INPUT_DOCS_DIR > 设置 inputDir > 默认 media/inputs */
export function resolveVideoInputDir(env: Record<string, string | undefined> = process.env, doc: VideoIODirsDoc = {}): DirResolution {
  return resolveDir(env, 'COMFY_INPUT_DOCS_DIR', doc.inputDir, DEFAULT_INPUT_DOCS_DIR)
}

/** 输出文档目录解析：env COMFY_OUTPUT_DOCS_DIR > 设置 outputDir > 默认 media/outputs */
export function resolveVideoOutputDir(env: Record<string, string | undefined> = process.env, doc: VideoIODirsDoc = {}): DirResolution {
  return resolveDir(env, 'COMFY_OUTPUT_DOCS_DIR', doc.outputDir, DEFAULT_OUTPUT_DOCS_DIR)
}

/** 临时文件目录解析：env COMFY_TEMP_DOCS_DIR > 设置 tempDir > 默认 `<隐私根>/temp`（与上两条同构口径） */
export function resolveVideoTempDir(env: Record<string, string | undefined> = process.env, doc: VideoIODirsDoc = {}): DirResolution {
  return resolveDir(env, 'COMFY_TEMP_DOCS_DIR', doc.tempDir, DEFAULT_TEMP_DOCS_DIR)
}

// ── 文件名白名单（图片 + 视频 + 音频；与 comfy-inputs 枚举口径对齐并补音频）──
const MEDIA_EXT = /\.(png|jpe?g|webp|gif|bmp|tiff?|avif|mp4|m4v|webm|mov|mkv|avi|mp3|wav|flac|m4a|ogg|aac)$/i
const VIDEO_EXT = /\.(mp4|m4v|webm|mov|mkv|avi)$/i
const AUDIO_EXT = /\.(mp3|wav|flac|m4a|ogg|aac)$/i

export type MediaKind = 'image' | 'video' | 'audio'

export function mediaKindOf(name: string): MediaKind {
  const n = String(name || '')
  if (VIDEO_EXT.test(n)) return 'video'
  if (AUDIO_EXT.test(n)) return 'audio'
  return 'image'
}

/**
 * 输入/输出文档文件名安全化：只取 basename、剔非法字符（保留中文可读性）、
 * 扩展名必须落白名单。返回 null = 拒绝（缺扩展名 / 白名单外 / 清洗后为空）。
 */
export function sanitizeMediaName(name: unknown): { file: string; ext: string } | null {
  const raw = String(name ?? '')
  const base = pathMod.basename(raw).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim()
  const extMatch = base.match(/(\.[A-Za-z0-9]+)$/)
  if (!extMatch) return null
  const ext = extMatch[1].toLowerCase()
  if (!MEDIA_EXT.test(base)) return null
  const stem = base.slice(0, base.length - extMatch[1].length).replace(/\./g, '_').slice(0, 80) || 'media'
  return { file: `${stem}${ext}`, ext }
}

export interface MediaDocEntry {
  file: string
  kind: MediaKind
  bytes: number
  mtime: string
}

export interface MediaListOk {
  ok: true
  dir: string
  source: DirResolution['source']
  servedByMedia: boolean
  files: MediaDocEntry[]
}
export interface MediaListFail {
  ok: false
  dir: string
  source: DirResolution['source']
  reason: 'dir_missing' | 'dir_unreadable'
  message?: string
}

/** 枚举某文档目录（按 mtime 降序，最新在上；纯读取零抛出） */
export function listMediaDocs(dir: string, source: DirResolution['source'], servedByMedia: boolean): MediaListOk | MediaListFail {
  let entries: fs.Dirent[]
  try {
    if (!fs.existsSync(dir)) return { ok: false, dir, source, reason: 'dir_missing' }
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch (e) {
    return { ok: false, dir, source, reason: 'dir_unreadable', message: String((e as Error)?.message || e) }
  }
  const files: MediaDocEntry[] = []
  for (const e of entries) {
    if (!e.isFile() || !MEDIA_EXT.test(e.name)) continue
    try {
      const st = fs.statSync(pathMod.join(dir, e.name))
      files.push({ file: e.name, kind: mediaKindOf(e.name), bytes: st.size, mtime: new Date(st.mtimeMs).toISOString() })
    } catch { /* 单文件 stat 失败跳过，不拖垮整表 */ }
  }
  files.sort((a, b) => (a.mtime < b.mtime ? 1 : a.mtime > b.mtime ? -1 : 0))
  return { ok: true, dir, source, servedByMedia, files }
}

export interface SaveDocResult {
  ok: boolean
  file?: string
  path?: string
  url?: string
  bytes?: number
  error?: string
  message?: string
}

/**
 * 写盘失败 → 人话。用户不该看到裸 `ENOENT`（盘符不存在时会以 raw 错误露出）：
 * 目录不可达 / 无权限分开说，并给出「去哪改」的那一句。`where` 传设置项与对应环境变量。
 */
function writeFailureMessage(where: string, dir: string, e: unknown): string {
  const code = String((e as NodeJS.ErrnoException)?.code || '')
  const hint = `—— 在 ${where} 改成可写目录，或留空用默认目录`
  if (code === 'ENOENT' || code === 'ENOTDIR') {
    return `目录不存在且无法创建：${dir}（盘符或上级目录不存在，原始错误 ${code}）${hint}`
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return `目录没有写入权限：${dir}（${code}）${hint}`
  }
  return `写盘失败：${dir}（${String((e as Error)?.message || e)}）`
}

function mediaUrlFor(dir: string, file: string): string | undefined {
  const rel = pathMod.relative(MEDIA_ROOT, pathMod.join(dir, file))
  if (!rel || rel.startsWith('..') || pathMod.isAbsolute(rel)) return undefined
  const posix = rel.replace(/\\/g, '/')
  return `/media/${posix}`
}

/**
 * 保存一份输入文档：base64 → 输入目录。返回本地路径 + （默认目录时）/media URL。
 * 目录允许传入任意自定义路径（设置里改的）；写盘前 recursive mkdir。
 */
export function saveInputDoc(dir: string, name: unknown, dataBase64: unknown): SaveDocResult {
  const clean = sanitizeMediaName(name)
  if (!clean) return { ok: false, error: 'bad_name（缺媒体扩展名或文件名非法）' }
  const b64 = String(dataBase64 ?? '').replace(/^data:[^,]*,/, '')
  if (!b64) return { ok: false, error: 'empty_data' }
  let buf: Buffer
  try {
    buf = Buffer.from(b64, 'base64')
  } catch {
    return { ok: false, error: 'bad_base64' }
  }
  if (!buf.length) return { ok: false, error: 'empty_data' }
  try {
    fs.mkdirSync(dir, { recursive: true })
    const abs = pathMod.join(dir, clean.file)
    fs.writeFileSync(abs, buf)
    return { ok: true, file: clean.file, path: abs, url: mediaUrlFor(dir, clean.file), bytes: buf.length }
  } catch (e) {
    return { ok: false, error: 'write_failed', message: writeFailureMessage('设置 → 本地 → 输入文档目录 或 COMFY_INPUT_DOCS_DIR', dir, e) }
  }
}

/**
 * 把输入目录里的文档拷贝进 ComfyUI input/（LoadImage/LoadVideo 的消费目录）。
 * data/ 是真相源，ComfyUI 侧是运行副本 —— 同名直接覆盖（运行副本无保留价值）。
 */
/**
 * 把输入文档拷进 ComfyUI 的 input/ 运行副本。
 * ★ 2026-10-07 修：源目录改为**由调用方传进来**（`srcDir`）。
 *   原来这里自己 `dirOfInputDoc(env)` 读 comfy-settings 文档，而路由（server.ts 的
 *   `/api/media/input/upload`）传的是 `resolveVideoInputDir(env, loadComfySettings())`
 *   —— 两个设置来源、两个缺省值（`data/media/inputs` vs `.aziya/media/inputs`），
 *   于是**图落在 data/ 却从 .aziya/ 去拷**，`src_unreadable`
 *   （用户症状：图片拖进去看着没反应、整套工作流跑不出图 —— 图压根没进ComfyUI input）。
 *   口径只有一份：谁落盘谁报目录，拷贝方不再自己解析一遍。
 */
export function copyIntoComfyInput(
  comfyRoot: string,
  file: string,
  env: Record<string, string | undefined> = process.env,
  srcDir?: string,
): SaveDocResult {
  const safe = sanitizeMediaName(file)
  if (!safe) return { ok: false, error: 'bad_name' }
  const docDir = srcDir || dirOfInputDoc(env)
  const src = pathMod.join(docDir, safe.file)
  // src 必须仍在输入目录内（resolveUnder 双保险：自定义目录场景防穿越）
  const guarded = resolveUnder(docDir, safe.file)
  if (!guarded) return { ok: false, error: 'bad_path' }
  let buf: Buffer
  try {
    buf = fs.readFileSync(src)
  } catch (e) {
    return { ok: false, error: 'src_unreadable', message: String((e as Error)?.message || e) }
  }
  try {
    const destDir = pathMod.join(comfyRoot, 'input')
    fs.mkdirSync(destDir, { recursive: true })
    const dest = pathMod.join(destDir, safe.file)
    fs.writeFileSync(dest, buf)
    return { ok: true, file: safe.file, path: dest, bytes: buf.length }
  } catch (e) {
    return { ok: false, error: 'copy_failed', message: String((e as Error)?.message || e) }
  }
}

function dirOfInputDoc(env: Record<string, string | undefined>): string {
  return resolveVideoInputDir(env, readDirsDoc(env)).dir
}

/**
 * 读 comfy-settings.json（只取 inputDir/outputDir 两键）。
 * 为什么不 import server.ts 的 loadComfySettings：那文件是路由宿主，import 它会把
 * 整台 server 拖进单测。这里只读文档、缺省空集（与 ComfySettingsDoc 的 inputDir/outputDir 同形）。
 */
export function readDirsDoc(env: Record<string, string | undefined> = process.env): VideoIODirsDoc {
  try {
    const file = settingsFile(privateRootFor(env), 'comfy-settings.json')
    const v = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, unknown>
    return { inputDir: String(v?.inputDir || ''), outputDir: String(v?.outputDir || '') }
  } catch {
    return {}
  }
}

/**
 * comfy-settings.json 住在**隐私根**（`COMFY_SETTINGS_FILE` = `PRIVATE_ROOT/comfy-settings.json`，
 * 2026-10-04 两根制定的），不在数据根。这一行以前拼的是 `AZIYA_DATA_ROOT`/`DATA_ROOT` ⇒
 * 默认安装下去读 `<仓库根>/data/comfy-settings.json`，那个文件根本不存在，于是被 catch 成 `{}`，
 * 设置页填的 inputDir/outputDir 从这个口子**静默全丢**（不报错、不日志、界面照旧能保存）。
 * 所以这里跟着换 env 名而不是换常量：`AZIYA_PRIVATE_ROOT` 才是这个文件真正的覆盖口。
 */
function privateRootFor(env: Record<string, string | undefined>): string {
  const override = String(env.AZIYA_PRIVATE_ROOT || '').trim()
  return override ? pathMod.resolve(override) : PRIVATE_ROOT
}

export interface CollectResult {
  ok: boolean
  file?: string
  path?: string
  url?: string
  bytes?: number
  error?: string
  message?: string
}

/**
 * 输出收集：ComfyUI SaveVideo 产物（/view 三元组）→ 取回字节 → 落输出文档目录。
 * 重名不覆盖： stem 加 `-<n>` 序号（ComfyUI 自己用 `_00001_` 尾号，两者不冲突）。
 * fetchImpl 可注入（单测零网络）。
 */
export async function collectOutputVideo(
  opts: {
    outputDir: string
    saveRef: { filename?: unknown; subfolder?: unknown; type?: unknown }
    comfyUpstream: string
    fetchImpl?: typeof fetch
    /** 临时目录（2026-10-21 用户四条裁定之 1）：网络取回的字节先落这里，落齐再进输出目录——
     *  半截下载/写盘中断不污染真相源。缺省 = 老行为直写（调用方没接临时目录时不拦路）。 */
    tempDir?: string
  },
): Promise<CollectResult> {
  const filename = String(opts.saveRef?.filename || '').trim()
  if (!filename) return { ok: false, error: 'bad_ref（产物缺 filename）' }
  const clean = sanitizeMediaName(filename)
  if (!clean) return { ok: false, error: `bad_name（产物名不在媒体白名单: ${filename.slice(0, 80)}）` }
  const qs = new URLSearchParams({
    filename,
    subfolder: String(opts.saveRef?.subfolder || ''),
    type: String(opts.saveRef?.type || 'output'),
  })
  const doFetch = opts.fetchImpl || globalThis.fetch
  let res: Response
  try {
    res = await doFetch(`${opts.comfyUpstream.replace(/\/+$/, '')}/view?${qs.toString()}`)
  } catch (e) {
    return { ok: false, error: 'comfy_unreachable', message: String((e as Error)?.message || e) }
  }
  if (!res.ok) return { ok: false, error: `comfy_http_${res.status}`, message: `取回产物失败 HTTP ${res.status}` }
  const buf = Buffer.from(await res.arrayBuffer())
  if (!buf.length) return { ok: false, error: 'empty_artifact' }
  // 重名递增序号：MiniMax_H3_00003_.mp4 → 已存在则 MiniMax_H3_00003_-2.mp4
  const stem = clean.file.slice(0, clean.file.length - clean.ext.length)
  let target = clean.file
  try {
    fs.mkdirSync(opts.outputDir, { recursive: true })
    for (let i = 2; fs.existsSync(pathMod.join(opts.outputDir, target)); i++) {
      if (i > 999) return { ok: false, error: 'too_many_duplicates' }
      target = `${stem}-${i}${clean.ext}`
    }
    const abs = pathMod.join(opts.outputDir, target)
    if (opts.tempDir) {
      // 先落暂存再拷进真相源：网络字节只写一次盘，outputDir 里永远只出现落齐的文件
      fs.mkdirSync(opts.tempDir, { recursive: true })
      const staged = pathMod.join(opts.tempDir, `${target}.part-${process.pid}-${Date.now()}`)
      try {
        fs.writeFileSync(staged, buf)
        fs.copyFileSync(staged, abs)
      } finally {
        try { fs.unlinkSync(staged) } catch { /* 暂存清不掉不算失败——真档已落齐 */ }
      }
    } else {
      fs.writeFileSync(abs, buf)
    }
    return { ok: true, file: target, path: abs, url: mediaUrlFor(opts.outputDir, target), bytes: buf.length }
  } catch (e) {
    return { ok: false, error: 'write_failed', message: writeFailureMessage('设置 → 本地 → 输出文档目录 或 COMFY_OUTPUT_DOCS_DIR', opts.outputDir, e) }
  }
}

/**
 * 媒体文件 → Content-Type（静态取图路由用）。
 * 为什么放在这儿：媒体扩展名白名单 `MEDIA_EXT` 就在本文件，一处定义扩展名口径、一处出类型。
 */
export function mediaContentType(file: string): string {
  const n = String(file || '').toLowerCase()
  if (/\.png$/.test(n)) return 'image/png'
  if (/\.jpe?g$/.test(n)) return 'image/jpeg'
  if (/\.webp$/.test(n)) return 'image/webp'
  if (/\.gif$/.test(n)) return 'image/gif'
  if (/\.avif$/.test(n)) return 'image/avif'
  if (/\.bmp$/.test(n)) return 'image/bmp'
  if (/\.tiff?$/.test(n)) return 'image/tiff'
  if (/\.svg$/.test(n)) return 'image/svg+xml'
  if (/\.(mp4|webm|mov|m4v)$/.test(n)) return 'video/mp4'
  if (/\.mp3$/.test(n)) return 'audio/mpeg'
  if (/\.wav$/.test(n)) return 'audio/wav'
  return 'application/octet-stream'
}
