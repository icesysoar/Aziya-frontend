/**
 * styles.ts — Krea2 397 样式库：文件名解析 + 索引（纯函数，零 fs / 零网络）
 * ============================================================================
 * 数据边界（nodes-06-7 裁定）：comfyui-easy-use 为 GPL-3.0，397 条样式**不复制入库**；
 * 运行期由 mock 端点从配置的本地 ComfyUI 安装目录直读（缺配置 = 显式空态，不假数据）。
 * 实测格式（2026-09-20 本机 10 文件 / 397 条）：
 *   文件名 `krea2_397styles-<category>_<中文类别>.json`，内容 `[{ name, prompt }]`。
 *   工作流 stylesSelector widget 值形如 `["krea2_cover_art_封面艺术_styles", "<样式名>"]`；
 *   ⚠️ 实测类别与样式名**可不一致**（Backlit Portraiture 在 photography 文件、
 *   widget 却填 cover_art 类别）→ 消费端按**样式名全局索引**，类别仅作下拉分组。
 */

/** 样式文件 widget 选项 id（喂回 ComfyUI easy stylesSelector 的类别 combo 值） */
function styleComboId(fileBase: string): string {
  // 'krea2_397styles-cover_art_封面艺术' -> 'krea2_cover_art_封面艺术_styles'
  const stem = String(fileBase).replace(/^krea2_397styles-/, '').replace(/\.json$/, '')
  return `krea2_${stem}_styles`
}

/** 解析文件名 → { category, label }；非本族文件返回 null */
function parseStyleFileName(file: string): { category: string; label: string } | null {
  const m = String(file).match(/^krea2_397styles-([^_]+(?:_[^_]+?)?)_(.+)\.json$/)
  if (!m) {
    // 兜底：无法拆中文名时整段作 category（中文名只是 label 增强，不参与归属校验）
    const fallback = String(file).match(/^krea2_397styles-(.+)\.json$/)
    return fallback ? { category: fallback[1], label: fallback[1] } : null
  }
  return { category: m[1], label: m[2] }
}

export interface Krea2StyleEntry {
  name: string
  prompt: string
}

export interface Krea2StyleFile {
  /** 文件名（不含路径），如 krea2_397styles-photography_摄影.json */
  file: string
  /** 已解析条目 */
  entries: Krea2StyleEntry[]
}

export interface Krea2StyleCategory {
  id: string
  category: string
  label: string
  styles: Krea2StyleEntry[]
}

export interface Krea2StyleIndex {
  total: number
  categories: Krea2StyleCategory[]
}

/** 把已读出的样式文件列表索引为 { 分类下拉 + 全局按名查 } */
export function indexStyles(files: Krea2StyleFile[]): Krea2StyleIndex {
  const categories: Krea2StyleCategory[] = []
  for (const f of files || []) {
    const parsed = parseStyleFileName(f.file)
    if (!parsed) continue
    categories.push({
      id: styleComboId(f.file),
      category: parsed.category,
      label: parsed.label,
      styles: (f.entries || []).filter((e) => e && typeof e.name === 'string' && typeof e.prompt === 'string'),
    })
  }
  categories.sort((a, b) => a.category.localeCompare(b.category))
  const total = categories.reduce((n, c) => n + c.styles.length, 0)
  return { total, categories }
}

/** 全局按样式名取 prompt（跨类别；找不到返回 null —— 由调用方显式降级，不静默） */
