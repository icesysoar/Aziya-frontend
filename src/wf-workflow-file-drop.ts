/**
 * workflow-file-drop.ts — 「拖文件导入工作流」的载荷判据（纯函数，可单测）
 * ============================================================================
 * 画布原有的拖拽只认两类 MIME 载荷（节点 / 蓝图，见 canvas-drag.ts）；从资源管理器
 * 拖进来的是 **Files**，走的是另一条道。两条道各问一次、不猜：
 *   · dragHasFiles —— 这次 dragover/drop 拖的是不是文件（是 → 导入道；否 → 不插手，
 *     节点/蓝图照旧由画布处理）。
 *   · pickWorkflowFiles —— 一批文件里哪些是工作流（.json 后缀或 application/json）。
 * 判据住这一份：App.vue 的窗口级拖放与库面板的文件选择都读它，不各写一遍后缀判断。
 */

/** dataTransfer.types 在不同宿主里是数组或 DOMStringList，统一按 ArrayLike 读 */
export function dragHasFiles(dt: { types?: ArrayLike<string> } | null | undefined): boolean {
  const types = dt?.types
  if (!types) return false
  for (let i = 0; i < types.length; i++) {
    if (types[i] === 'Files') return true
  }
  return false
}

/** 单颗文件是不是工作流文件：认后缀，也认 MIME（有些宿主拖 .json 不给 type） */
export function isWorkflowFile(f: { name?: string; type?: string } | null | undefined): boolean {
  if (!f) return false
  const name = String(f.name || '').toLowerCase()
  return name.endsWith('.json') || String(f.type || '') === 'application/json'
}

/** 从拖放/选择得到的一批文件里挑出工作流文件（保持原顺序） */
export function pickWorkflowFiles(files: ArrayLike<File> | null | undefined): File[] {
  const out: File[] = []
  if (!files) return out
  for (let i = 0; i < files.length; i++) {
    const f = files[i]
    if (isWorkflowFile(f)) out.push(f)
  }
  return out
}