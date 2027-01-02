// core-diy-appearance-runtime.ts — 壳级 DIY 外观运行时样式表（舞台与应用模式共用）
// 机制：按 nodeId（即 data-diy-scope 的值）维护一段 CSS，合并进唯一的 <style data-diy-appearance-sheet>。
// 舞台模块与 DockNodePanel 读同一节点 data.diyAppearance → 同一作用域 CSS → 预览即应用。

import { compileDiyAppearanceCss } from './core-diy-appearance.ts'

const SHEET_MARKER = 'data-diy-appearance-sheet'
const entries = new Map<string, string>()
let lastCss = ''

function getSheet(doc: Document): HTMLStyleElement | null {
  if (!doc || !doc.head) return null
  let el = doc.head.querySelector<HTMLStyleElement>(`style[${SHEET_MARKER}]`)
  if (!el) {
    el = doc.createElement('style')
    el.setAttribute(SHEET_MARKER, '1')
    doc.head.appendChild(el)
  }
  return el
}

function flush(doc: Document): void {
  const css = Array.from(entries.keys())
    .sort()
    .map((k) => entries.get(k) || '')
    .filter(Boolean)
    .join('\n')
  if (css === lastCss) return
  lastCss = css
  const sheet = getSheet(doc)
  if (sheet) sheet.textContent = css
}

/** 单个节点外观变化（DockNodePanel 挂载/更新时调用） */
export function upsertDiyAppearanceScope(nodeId: string, spec: unknown, doc: Document = document): void {
  if (!nodeId || !doc) return
  const css = compileDiyAppearanceCss(spec, nodeId)
  if (!css) {
    if (entries.has(nodeId)) {
      entries.delete(nodeId)
      flush(doc)
    }
    return
  }
  if (entries.get(nodeId) !== css) {
    entries.set(nodeId, css)
    flush(doc)
  }
}

/** 全图同步（RightPanel / 工作流加载时调用）：移除已删除或已清空 DIY 的节点残留样式 */
export function syncDiyAppearanceStyles(nodes: Iterable<unknown>, doc: Document = document): string {
  if (!doc) return ''
  const alive = new Set<string>()
  for (const n of nodes || []) {
    const node = n as { id?: unknown; data?: Record<string, unknown> } | null
    if (!node || node.id === undefined || node.id === null) continue
    const id = String(node.id)
    alive.add(id)
    const css = compileDiyAppearanceCss(node.data?.diyAppearance, id)
    if (css) entries.set(id, css)
    else entries.delete(id)
  }
  // 全量同步契约：调用方传入当前工作流全部节点，清理不在其中的残留 scope（如下线节点）。
  for (const key of Array.from(entries.keys())) {
    if (!alive.has(key)) entries.delete(key)
  }
  flush(doc)
  return lastCss
}

/** 测试/重置用 */
export function clearDiyAppearanceStyles(doc?: Document): void {
  entries.clear()
  lastCss = ''
  const target = doc || (typeof document !== 'undefined' ? document : null)
  if (target?.head) {
    const el = target.head.querySelector(`style[${SHEET_MARKER}]`)
    if (el) el.textContent = ''
  }
}
