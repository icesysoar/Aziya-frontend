/**
 * hda-parm-interface-store.ts — 节点类型级 HDA 参数界面定义的内存真相源（响应式）
 * ============================================================================
 * 三层优先级（浅 → 深，深覆盖浅）：
 *   1. 包声明 `registerNode({ parmInterface })` → 节点定义 def.parmInterface
 *   2. 类型级 HDA 定义（本模块）→ 落壳数据根 settings/hda-parm-interfaces.json
 *   3. 节点实例覆盖 `node.data.parmInterface`
 * 右栏 / 感叹号节点页 / 应用模式面板三处共用 mergeParmInterfaces 同一份合并口径。
 * 本模块不碰网络：读写落盘走 hda-parm-interface-sync.ts（node 可直跑本模块）。
 */
import { ref } from 'vue'
import { normalizeParmInterface, normalizeParmInterfaceDoc, type ParmInterface, type ParmInterfaceDoc } from './houdini-parm-interface.ts'

const doc = ref<ParmInterfaceDoc>({})
/** 是否已从壳数据根拉到一次（未拉到前渲染用空表 = 只吃包声明与实例覆盖） */
export const hdaParmLoaded = ref(false)
/** 最近一次落盘/拉取失败的人话原因（空串 = 无错） */
export const hdaParmError = ref('')

export function hdaParmDocSnapshot(): ParmInterfaceDoc {
  return doc.value
}

/** 整表替换（水合/测试用）：入参任意，一律收紧成合法表 */
export function replaceHdaParmDoc(raw: unknown): void {
  doc.value = normalizeParmInterfaceDoc(raw)
}

/** 读某节点类型的 HDA 定义（响应式；渲染函数里读它会自动追踪） */
export function hdaTypeParmInterface(type: string): ParmInterface | undefined {
  const t = String(type || '').trim()
  if (!t) return undefined
  return doc.value[t]
}

/** 只改内存表一类（不落盘）：空覆盖 = 删除该类型定义 */
export function setLocalHdaTypeParmInterface(type: string, raw: unknown): void {
  const t = String(type || '').trim()
  if (!t) return
  const iface = normalizeParmInterface(raw)
  const next: ParmInterfaceDoc = { ...doc.value }
  if (iface.order || iface.entries) next[t] = iface
  else delete next[t]
  doc.value = next
}

/** 生成可粘贴进节点包 registerNode 的 `parmInterface` 字段文本（固化进包） */
export function formatParmInterfaceField(raw: unknown): string {
  const iface = normalizeParmInterface(raw)
  if (!iface.order && !iface.entries) return 'parmInterface: {}'
  return `parmInterface: ${JSON.stringify(iface, null, 2)}`
}
