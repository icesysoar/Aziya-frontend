/**
 * fill-layout.ts — 应用形态「最大化铺满」几何推导（nodes-66 复验 P0-1 / ui-12）。
 * ⚠ 2026-09-18 PM 驳回重写：旧版按连线拓扑分层排出的是「数据流图」不是「应用页面」；验收标准 = 按节点类型约定栏位，不得按连线 DAG 重排 UI 板块。
 * 新语义（栏位锚点 = 能力包 usage.layout.zone）：left → 左栏；right → 右栏；其余（main/bottom/未知）→ 中栏，bottom（chat-input）钉在中栏底部。
 * 列内按现有几何 y 升序（尊重用户编辑中拖好的次序，编辑态拖拽/分割条手调不被覆盖）；铺满 = 有节点的栏均分视口、列内等分高度、留 pad 与 gap。
 * 纯函数、零副作用、不 import .vue / node-capability；写回由调用方做（唯一真源仍是节点几何 position/size）。
 */

/** 节点矩形（画布坐标系，像素） */
export interface FillRect {
  x: number
  y: number
  w: number
  h: number
}

/** 铺满输入节点：语义栏位 + 现有几何（排序/宽度参考） */
export interface FillNodeInput {
  id: string
  /** 能力包 usage.layout.zone: 'left' | 'right' | 'main' | 'bottom' | '' (未知 → 中栏) */
  zone?: string
  /** 现有几何（画布坐标）—— 决定列内次序与侧栏宽度参考 */
  rect?: { x: number; y: number; w: number; h: number }
  /** nodes-66 PM 三次驳回 P1: 节点内容最小需要宽度（如 chat-input ≥400）。
   *  栏宽分配不得压过本值；中栏需求不足时收缩侧栏让位。 */
  minW?: number
  /** nodes-66 PM 三次驳回 P1: 节点内容最小需要高度（能力包 usage.layout.height 下限）。
   *  列内分配按 water-filling 钳制——高于水位取下限、其余等分，Σ 恰好填满列可用高
   *  （不溢出视口；下限总和超预算时整体等比收缩）。 */
  minH?: number
}

export interface FillOptions {
  /** 视口四周留白，缺省 16 */
  pad?: number
  /** 节点间距，缺省 12 */
  gap?: number
  /** 单列最小宽，缺省 160 */
  minW?: number
  /** 单节点最小高，缺省 80 */
  minH?: number
  /** 侧栏宽度缺省值（无现有几何参考时），缺省 280 */
  sideW?: number
  /** 底部钉住节点（chat-input 类）缺省高，缺省 96 */
  bottomH?: number
}

export interface FillResult {
  /** id → 铺满矩形（画布坐标） */
  rects: Map<string, FillRect>
  /** 实际栏数（1~3） */
  columns: number
}

/** zone → 栏序号：左 0 / 中 1 / 右 2（未知 zone 一律中栏，不丢节点） */
function colOf(zone?: string): 0 | 1 | 2 {
  if (zone === 'left') return 0
  if (zone === 'right') return 2
  return 1
}

/**
 * nodes-66 PM 三次驳回 P0-2: zone 缺失节点按**现有几何**归栏（纯函数）。
 * 节点中心 x 落在视口 0.4 / 0.6 分界的左中右哪一段就归哪栏 ——
 * 与 PM 实测场景一致（profile/skills/memory 在 x=1060~2240 → 右栏堆叠；
 * 逻辑链节点在左侧 → 左栏）。调用方仅对能力包未声明 zone 的节点使用本函数。
 * w 缺失（fill 确定化：data.width 缺失记 0）时中心 = x 本身（position 锚点）。
 */
export function zoneByGeometry(
  rect: { x: number; y: number; w: number; h: number } | undefined,
  viewportW: number,
): 'left' | 'center' | 'right' {
  if (!rect || !(viewportW > 0)) return 'center'
  const cx = (Number(rect.x) || 0) + (Number(rect.w) || 0) / 2
  if (cx < viewportW * 0.4) return 'left'
  if (cx > viewportW * 0.6) return 'right'
  return 'center'
}

/**
 * 列内高度分配（water-filling 带下限）：高于水位的节点取其 minH，其余等分剩余，
 * Σ 恰好 = avail（不溢出视口）。下限总和超预算时整体等比收缩（保相对比例）。
 */

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi)
}

/**
 * 计算「最大化铺满」几何（语义栏位版）。
 * @param nodes 参与铺满的节点（调用方已过滤编排形态/收起/隐藏节点）
 * @param viewport 视口尺寸（画布容器 clientWidth/Height）
 */

// ─── ui-54 V1/V5: Obsidian 式「拖 tab 到段边缘拆分」纯函数 ──────────────────

/** 拆分方向（拖拽落点相对目标段的方位） */
export type SplitSide = 'left' | 'right' | 'top' | 'bottom'
/** 落点判定：center = 并入堆叠（ui-54 V2），其余 = 按边拆分（V1/V5） */
export type DropSide = SplitSide | 'center'

/**
 * 落点 → 方位判定：把落点在段内归一化为 (nx, ny)∈[0,1]，
 * 中心区（双轴均在 centerBand 内）= center（合并堆叠）；
 * 否则取距边最近者 = 拆分方向（Obsidian splitLeft/Right/Up/Down 同效）。
 */

/**
 * 按方位把段矩形对半拆分：返回 [拖入侧矩形, 原段侧矩形]（画布坐标）。
 * left/right → 纵向对半（拆出新段与原段左右并排）；top/bottom → 横向对半。
 * 两半都不小于 minHalf（防零尺寸）。
 */

/**
 * ─── dockview 序列化树工具（AppDockLayout 与 zone-record 共用，禁各自复制一份）───
 */
/** 收集子树内全部**面板 id**（leaf.data.views 为该组的 tab 面板数组; 兼容 data.panels 对象形态） */
export function leafIdsOf(n: unknown, acc: string[] = []): string[] {
  const node = n as any
  if (!node || typeof node !== 'object') return acc
  if (node.type === 'leaf' && node.data && typeof node.data === 'object') {
    const vs = Array.isArray(node.data.views)
      ? node.data.views
      : Array.isArray(node.data.panels)
        ? node.data.panels.map((p: any) => (typeof p === 'string' ? p : p?.id))
        : []
    for (const v of vs) if (v) acc.push(String(v))
    return acc
  }
  if (node.type === 'branch' && Array.isArray(node.data)) { for (const c of node.data) leafIdsOf(c, acc) }
  return acc
}

/** 列层 = unwrap 单子链后的多列分支; null = 无「列」概念的退化形态（全并单组） */
export function findColumnLayer(root: unknown): any | null {
  let node = root as any
  while (node?.type === 'branch' && Array.isArray(node.data) && node.data.length === 1) node = node.data[0]
  return node?.type === 'branch' && Array.isArray(node.data) && node.data.length >= 2 ? node : null
}
