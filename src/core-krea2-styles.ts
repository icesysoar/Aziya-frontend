// mock/krea2-styles.ts — Krea2 397 样式库只读端（nodes-06-7）
// ============================================================================
// GPL-3.0 数据边界：样式**不复制入库**，运行期从配置的本地 ComfyUI 安装目录直读
// （comfyui-easy-use/styles/krea2_397styles-*.json）。目录解析优先级：
//   环境变量 COMFY_STYLES_DIR > COMFY_INSTALL_DIR/custom_nodes/... > 本机 ComfyUI
//   Desktop 默认安装根。任何缺失/坏文件 = 结构化降级（ok:false + reason），不抛。
import fs from 'node:fs'
import pathMod from 'node:path'
import os from 'node:os'
import { indexStyles, type Krea2StyleFile } from './core-krea2-blueprint-styles.ts'
const EASY_USE_STYLES = ['custom_nodes', 'comfyui-easy-use', 'styles']

/** 解析样式目录（首个存在者胜；全不存在返回首选候选 + exists:false） */
export function resolveStylesDir(env: Record<string, string | undefined> = process.env): { dir: string; exists: boolean } {
  const candidates: string[] = []
  if (env.COMFY_STYLES_DIR) candidates.push(env.COMFY_STYLES_DIR)
  if (env.COMFY_INSTALL_DIR) candidates.push(pathMod.join(env.COMFY_INSTALL_DIR, ...EASY_USE_STYLES))
  candidates.push(
    pathMod.join(
      env.LOCALAPPDATA || pathMod.join(os.homedir(), 'AppData', 'Local'),
      'Comfy-Desktop/ComfyUI-Installs/ComfyUI/ComfyUI',
      ...EASY_USE_STYLES,
    ),
  )
  for (const dir of candidates) {
    try {
      if (fs.existsSync(dir)) return { dir, exists: true }
    } catch { /* 权限/网络盘异常 → 试下一候选 */ }
  }
  return { dir: candidates[0], exists: false }
}

/** 读样式目录 → 索引结果或结构化降级（零抛出；单请求 10 个小 JSON，无需缓存层） */
export function readKrea2Styles(env: Record<string, string | undefined> = process.env): Record<string, unknown> {
  const { dir, exists } = resolveStylesDir(env)
  if (!exists) return { ok: false, reason: 'styles_dir_missing', dir }
  let files: string[]
  try {
    files = fs.readdirSync(dir).filter((f) => /^krea2_397styles-.+\.json$/.test(f)).sort()
  } catch (e) {
    return { ok: false, reason: 'styles_dir_unreadable', dir, message: e instanceof Error ? e.message : String(e) }
  }
  if (!files.length) return { ok: false, reason: 'styles_files_missing', dir }
  const parsed: Krea2StyleFile[] = []
  const bad: string[] = []
  for (const f of files) {
    try {
      const j = JSON.parse(fs.readFileSync(pathMod.join(dir, f), 'utf8'))
      if (Array.isArray(j)) parsed.push({ file: f, entries: j })
      else bad.push(f)
    } catch {
      bad.push(f)
    }
  }
  if (!parsed.length) return { ok: false, reason: 'styles_all_invalid', dir, bad }
  const index = indexStyles(parsed)
  return { ok: true, dir, ...index, bad }
}
