/**
 * workbench-icon-pool.ts —— 图标池查询 API（纯函数，无副作用）。
 * 只认两个池：手绘池（workbench-icons.ts 的 PATHS → WORKBENCH_ICON_NAMES）
 * 与原版池（workbench-orig-icons.ts 的 ORIG_ICON_SVG）。
 * 刻意不引用 CODICON_GLYPHS，codicon 字体池不属于图标池口径。
 */
import { WORKBENCH_ICON_NAMES } from './workbench-icons.ts'
import { ORIG_ICON_SVG } from './workbench-orig-icons.ts'

export type IconPoolSource = 'hand' | 'orig' | 'all'

const HAND_ICON_NAMES: readonly string[] = Object.freeze([...WORKBENCH_ICON_NAMES])
const ORIG_ICON_NAMES: readonly string[] = Object.freeze(Object.keys(ORIG_ICON_SVG))

/**
 * 归一来源：大小写/首尾空白不敏感；非法值（非字符串、未知串、空串）稳定回退到 'all'。
 */
export function normalizeIconPoolSource(source: unknown): IconPoolSource {
  if (typeof source === 'string') {
    const normalized = source.trim().toLowerCase()
    if (normalized === 'hand' || normalized === 'orig' || normalized === 'all') return normalized
  }
  return 'all'
}

/**
 * 列图标池。返回全新数组（调用方修改不会污染池）：
 * - 'hand'：手绘池名字；
 * - 'orig'：原版池名字；
 * - 'all'：两池合并去重（手绘在前，原版独有在后）；默认与非法来源都按 'all'。
 */
export function listIconPool(source: unknown = 'all'): string[] {
  const normalized = normalizeIconPoolSource(source)
  if (normalized === 'hand') return [...HAND_ICON_NAMES]
  if (normalized === 'orig') return [...ORIG_ICON_NAMES]
  return [...new Set([...HAND_ICON_NAMES, ...ORIG_ICON_NAMES])]
}
