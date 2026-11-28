/**
 * comfy-inputs.ts — ComfyUI input 目录图片只读枚举（复刻 LoadImage 候选列表）
 * LoadImage 是**下拉框** + 上传；我们的 image-load 原先只有手填文件名，用户不知道有什么图。
 * 本模块把那份下拉的数据源搬过来。边界（与 comfy-models.ts 同构口径）：
 * fs 全收在 mock 侧（渲染进程零目录枚举，Electron 安全口径）；只读文件名与体积，
 * **不读取/不复制图片字节**（体积 + GPL 双边界）；零抛出，探测异常降级成结构化 reason + 人话。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { resolveComfyRoot } from './comfy-models.ts'
export interface ComfyInputImage {
  /** 文件名（不含目录；ComfyUI /view 的 filename 参数口径） */
  filename: string
  /** 相对 input 的子目录（无则 ''；/view 的 subfolder 参数口径） */
  subfolder: string
  /** `子目录/文件名`（LoadImage widget 的取值口径，选中后直接可用） */
  value: string
  bytes: number
  /** 修改时间（ISO，降序排序用：最新上传的排前面） */
  mtime: string
  /** 媒体种类（2026-09-27 起：图片 + 视频都枚举，消费方按 kind 过滤） */
  kind: 'image' | 'video'
}

export interface ComfyInputsResult {
  ok: true
  root: string
  rootSource: 'env' | 'settings' | 'default'
  dir: string
  files: ComfyInputImage[]
}
export interface ComfyInputsFailure {
  ok: false
  reason: 'comfy_root_missing' | 'input_dir_missing' | 'input_dir_unreadable'
  root: string
  rootSource: 'env' | 'settings' | 'default'
  dir: string
  message?: string
}

const IMG_EXT = /\.(png|jpe?g|webp|gif|bmp|tiff?|avif)$/i
/** 视频扩展名（2026-09-27 起：LoadVideo/参考视频下拉同款数据源） */
const VIDEO_EXT = /\.(mp4|m4v|webm|mov|mkv|avi)$/i
const MAX_DEPTH = 2
const MAX_FILES = 300

function walk(dir: string, rel: string, depth: number, out: ComfyInputImage[]): void {
  if (depth > MAX_DEPTH || out.length >= MAX_FILES) return
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return // 不可读 = 空命中（硬降级在 scanComfyInputs 末尾统一兜底）
  }
  for (const e of entries) {
    if (out.length >= MAX_FILES) return
    const child = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) {
      walk(pathMod.join(dir, e.name), child, depth + 1, out)
      continue
    }
    if (!IMG_EXT.test(e.name) && !VIDEO_EXT.test(e.name)) continue
    let st: fs.Stats
    try {
      st = fs.statSync(pathMod.join(dir, e.name))
    } catch {
      continue
    }
    out.push({
      filename: e.name,
      subfolder: rel,
      value: child,
      bytes: st.size,
      mtime: new Date(st.mtimeMs).toISOString(),
      kind: VIDEO_EXT.test(e.name) ? 'video' : 'image',
    })
  }
}

/** 扫描 <root>/input 下的图片（纯读取，零抛出） */
export function scanComfyInputs(
  env: Record<string, string | undefined> = process.env,
  settings: { installDir?: string } = {},
): ComfyInputsResult | ComfyInputsFailure {
  const r = resolveComfyRoot(env, settings)
  if (!r.exists) return { ok: false, reason: 'comfy_root_missing', root: r.root, rootSource: r.source, dir: pathMod.join(r.root, 'input') }
  const dir = pathMod.join(r.root, 'input')
  try {
    if (!fs.existsSync(dir)) return { ok: false, reason: 'input_dir_missing', root: r.root, rootSource: r.source, dir }
  } catch {
    return { ok: false, reason: 'input_dir_unreadable', root: r.root, rootSource: r.source, dir }
  }
  const files: ComfyInputImage[] = []
  walk(dir, '', 0, files)
  files.sort((a, b) => (a.mtime < b.mtime ? 1 : a.mtime > b.mtime ? -1 : 0))
  return { ok: true, root: r.root, rootSource: r.source, dir, files }
}
