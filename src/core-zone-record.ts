/* zone-record.ts — 应用态「栏归属」的持久侧车（根治左/中/右栏漂移，2026-09-25）；三条实测根因：栏归属每次现算（x÷视口宽）会随窗口/切换漂移；dockview 组不存 location；空栏判定用现算票；与 dock 结构无关，会把有内容的中栏投成 0 票并插占位组；定则：栏 = 渲染几何切面（AppDockLayout.panelSlices() 读组 DOM 矩形），不是树/画布坐标；本文件只管持久化与合并（侧车寄生在 appLayout 顶层键，dockview 忽略未知键）；合并优先级见 mergeZoneRecord；纯函数、零副作用、不 import .vue */

export type ZoneSide = 'left' | 'center' | 'right'
export const ZONE_SIDECAR = '__aziyaZones'
/** key = dock 面板 id（`panel:<nodeId>`），value = 该面板实际所在栏 */
export type ZoneRecord = Record<string, ZoneSide>

import { leafIdsOf } from './core-fill-layout.ts'
/* 从忠实克隆的树里剥掉指定面板：空组随之删除（**单子链保持原深度**，见下方轴向说明）；收起整栏 = 「静息快照 减去 该切面的面板」，这是唯一不并栏的摘法；（增量 removePanel 会漏行、整树重拼会被 dockview 合并 —— 都实测过） */
export function stripPanels(node: any, drop: Set<string>): any | null {
  if (!node || typeof node !== 'object') return node
  if (node.type === 'leaf') {
    const views: string[] = (Array.isArray(node.data?.views) ? node.data.views : []).filter((v: string) => !drop.has(v))
    if (!views.length) return null
    node.data.views = views
    if (node.data.activeView && !views.includes(node.data.activeView)) node.data.activeView = views[0]
    return node
  }
  if (Array.isArray(node.data)) {
    const kids = node.data.map((c: any) => stripPanels(c, drop)).filter((c: any) => c != null)
    if (!kids.length) return null
    /* ⚠️ 单子链**不许上提**（2026-09-26 实测）：dockview 的轴向按**深度**交替（根=列、深 1=行…）；把唯一的子 branch 提到父位 = 整棵子树轴向翻转 —— 「同时收起左右两栏」后中栏的；上下两行当场变成左右两列（用户规格: 收起后该栏的纵向堆叠必须保持堆叠）；tryRestore 里「纯叶根包一层单子 branch」那条防御实测可用 ⇒ 单子 branch 本身是合法形态 */
    node.data = kids
    return node
  }
  return node
}

/** 树里全部面板 id（含占位），供「摘空了没有」判定 */
export function treePanelIds(root: unknown): string[] {
  return leafIdsOf(root)
}

const RAIL_RE = /__rail_(left|center|right)$/

/** 空栏占位面板的 id 形态（派生态，永不进记录、永不进落盘树） */
export function isRailPanel(id: string): ZoneSide | null {
  const m = RAIL_RE.exec(id)
  return m ? (m[1] as ZoneSide) : null
}

const isZoneSide = (v: unknown): v is ZoneSide => v === 'left' || v === 'center' || v === 'right'

/** 读侧车（形态异常一律当没有，绝不让脏数据把布局判定带崩） */
export function readZoneRecord(appLayout: unknown): ZoneRecord {
  const raw = (appLayout as Record<string, unknown> | null | undefined)?.[ZONE_SIDECAR]
  if (!raw || typeof raw !== 'object') return {}
  const out: ZoneRecord = {}
  for (const [id, z] of Object.entries(raw as Record<string, unknown>)) {
    if (isZoneSide(z)) out[id] = z
  }
  return out
}

/** 写侧车（返回新对象；不碰入参 —— dockview 的 json 可能被别处持有） */
export function withZoneRecord<T extends object>(appLayout: T, rec: ZoneRecord): T & { [ZONE_SIDECAR]?: ZoneRecord } {
  return { ...appLayout, [ZONE_SIDECAR]: rec } as T & { [ZONE_SIDECAR]?: ZoneRecord }
}

/* 记录合并 —— 优先级 **override > fresh > prev**（后写覆盖先写）：· override：用户刚拖放/刚放回的落栏意图 —— 此刻 dockview 可能还没把组挪稳；几何量出来仍是旧位置，只有它是硬事实；· fresh：本次落盘的**渲染几何切面**（AppDockLayout.panelSlices）—— 记录跟着几何走；「收起钮摘哪一栏」与「补挂落哪一栏」才是同一份事实。⚠️ 早前规则是 prev 优先；（防按**列序/子树**推导把整片改写成 center），代价是记录与几何永久背离：实测聊天页 3 块记成 center 却坐在左切面里。列序推导从未被采信，几何切面在；撕裂态被 isTornLayout 挡在落盘门外、收起态压根不落盘，可以覆盖 prev；· prev：只服务**此刻不在 dock 里**的面板（暂存区、被收起侧）—— 拖回来直接回原栏；· keep 之外的 id（节点已删）丢弃 */
export function mergeZoneRecord(
  prev: ZoneRecord,
  fresh: ZoneRecord,
  keep: Set<string>,
  override?: ZoneRecord,
): ZoneRecord {
  const out: ZoneRecord = {}
  const put = (id: string, z: ZoneSide | undefined) => { if (isZoneSide(z) && keep.has(id)) out[id] = z }
  for (const [id, z] of Object.entries(prev)) put(id, z)
  for (const [id, z] of Object.entries(fresh)) put(id, z)
  for (const [id, z] of Object.entries(override || {})) put(id, z)
  return out
}

/* 持久化门：dock 里的真实面板集 ≠ 应有的参与者集 = **撕裂态**（对账进行中；emptyDock 窗口），此时落盘会把「空了一栏」的中间态写成真相（用户「过段时间失效」） */
export function isTornLayout(dockPanelIds: string[], participantIds: string[]): boolean {
  const a = dockPanelIds.filter((id) => !isRailPanel(id)).slice().sort()
  const b = participantIds.slice().sort()
  if (a.length !== b.length) return true
  return a.some((id, i) => id !== b[i])
}

/* 应用态布局**规则版本**（2026-11-29 默认摆放改为三栏均衡后立）；旧快照是按「画布几何判栏」那套规则生成的 —— 里面记的是「全部 center」；直接恢复就等于把新规则废掉。版本号缺失或落后 ⇒ 丢弃旧快照、按现行规则重建一次；只丢布局，不丢暂存区（暂存区是用户的选择，与摆放规则无关） */
export const APP_LAYOUT_VERSION = 6
export const LAYOUT_VERSION_KEY = '__aziyaLayoutVersion'

/** 预设锁定标记（2026-12-11 用户拍板）：工作流文档 appLayout 顶层 `presetLocked: true` = 包作者内置预设。
 *  锁定语义：预设（文档）> 用户拖拽（localStorage，按图分键）> 默认三栏；屏上拖拽结果**不写回文档**，预设永不冲掉。 */
export const PRESET_LOCKED_KEY = 'presetLocked'

export function isPresetLocked(appLayout: unknown): boolean {
  return !!(appLayout as Record<string, unknown> | null | undefined)?.[PRESET_LOCKED_KEY]
}

export function readLayoutVersion(appLayout: unknown): number {
  const v = (appLayout as Record<string, unknown> | null | undefined)?.[LAYOUT_VERSION_KEY]
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : 0
}

export function withLayoutVersion<T extends object>(layout: T, version: number = APP_LAYOUT_VERSION): T {
  return { ...layout, [LAYOUT_VERSION_KEY]: version } as T
}

/** 快照是否由现行规则生成（false ⇒ 不能直接恢复，要走重建） */
export function isLayoutVersionCurrent(appLayout: unknown): boolean {
  return readLayoutVersion(appLayout) >= APP_LAYOUT_VERSION
}
