/**
 * node-groups.ts — 画布「分组」的唯一形状与判据（零依赖叶子，前端与 mock 后端共读）
 * ============================================================================
 * 一条事实一处定义（宪法 §0 硬规则 2）：分组 = 画布上一块**有名字的矩形区域**，
 * 「组里有哪些节点」是这块矩形与节点几何的**关系**，不是第二份数据。
 */

/**
 * 为什么要收成几何归属（此前是 group.nodeIds 显式名单）：
 *   旧形状同时存「矩形」和「成员名单」两份真相，而拖动/删除/导入节点都只动其中之一 ——
 *   实测拖动分组时只有节点在走、矩形原地不动（GroupLayer 拖动只 emit move-nodes），
 *   名单里被删掉的节点也永远留在组里。两份迟早对不上，而对不上的表现是
 *   「框还在、里面没人」这种界面说不清的假象（§1.6）。
 *   ComfyUI 的分组也是矩形 + 几何包含（它的 Group 只有 bounding，成员是算出来的），
 *   用户的原话正是「整个板块放在里面就可以一起拖动」——放在里面 = 几何。
 */

/**
 * 浏览器安全：本文件不 import 任何东西，Node 侧与 vitest/jsdom 都能直读。
 */

export interface NodeGroup {
  id: string
  name: string
  color: string
  x: number
  y: number
  width: number
  height: number
  /**
   * 折叠：屏上只留标题条那一条。
   * ⚠ 矩形在数据里**一格不动**（成员是几何现算的，把框收成一条会让「谁在里面」当场改答案，
   * 表现就是展开后人全跑回原位而折叠期间它们不属于这组了）。折叠只影响**画不画**。
   */
  collapsed?: boolean
  /** Houdini organize.txt 网络框独立最小化（Shift+J / Shift+K 还原）：只画标题条 */
  minimized?: boolean
}

/** 成组时矩形比节点外沿多留的一圈（也是「框住」的视觉呼吸位） */
export const GROUP_PAD = 20

/**
 * 标题条的高度：**与节点标题条同一个数**。
 * 参照物那条就是这么定的，不是两个量各挑一个：ComfyUI
 * `src/lib/litegraph/src/LGraphGroup.ts:121` 写的是 `get titleHeight() { return LiteGraph.NODE_TITLE_HEIGHT }`
 * —— 组头直接取节点头那一枚常量，所以整张图扫过去条子一样高。
 * ⚠ 这个数的老家在 CSS：`src/node-editor/alpha-design-tokens.css` 的 `--an-node-header-h: 38px`。
 * 这里必须跟着它走（两边一漂的表现正是用户 2026-10-29 那句「我们的组高度没有跟节点高度一样」），
 * 而「跟着走」这一条由锁 `src/tests/unit/group-header-collapse.test.ts` ① 现读那份 CSS 比出来 ——
 * 一份数写两处迟早有一处先漂，写死之前它已经漂了 18px。
 */
export const GROUP_HEADER_H = 38

/**
 * 顶边那一圈留白：标题条住在「最上面那排节点之上」，所以顶边**至少**要和标题条一样高，
 * 否则组头压在最上面那排节点上、点它就把那颗节点一起挡住（这一维从 GROUP_PAD 分出来的全部理由）。
 * 其余三边照旧是 GROUP_PAD —— 只有头顶需要给条子让位。
 */
export const GROUP_TOP_PAD = Math.max(GROUP_PAD, GROUP_HEADER_H)

/**
 * 人手把框拖到的最小尺寸（**只管交互**，与 normalizeWorkflowGroups 的「这条数据能不能读」
 * 是两件事：归一化不许悄悄把盘上一块本来就小的矩形改大成另一份真相）。
 * 高度的下限 = 顶边留白 + 一圈呼吸位，再小就拖不出「框住一个节点」的形状。
 */
export const GROUP_MIN_W = 120
export const GROUP_MIN_H = GROUP_TOP_PAD + 40

/** 拖动右下角把手时的尺寸夹紧（一处判据：拖到多小都还看得见、还抓得住） */
export function clampGroupSize(width: unknown, height: unknown): { width: number; height: number } {
  return {
    width: Math.max(GROUP_MIN_W, num(width, GROUP_MIN_W)),
    height: Math.max(GROUP_MIN_H, num(height, GROUP_MIN_H)),
  }
}

/** vue-flow 尚未量到尺寸时的兜底（与画布节点默认档一致，成组与归属判定必须同一个数） */
export const GROUP_NODE_FALLBACK_W = 200
export const GROUP_NODE_FALLBACK_H = 80

/** 分组配色（右键「添加图」与成组共读这一份，不再各处抄一份数组） */
export const GROUP_COLORS = [
  '#2D9089', '#8B5CF6', '#F59E0B', '#EF4444', '#22C55E', '#3B82F6', '#EC4899', '#14B8A6',
]

/**
 * 节点配色 = Houdini 原版选色板 36 色（6 列 × 6 行，行优先；末行黑→白灰阶）。
 * 色值直接从 Houdini 21.0.440 节点颜色面板截图逐块采样（2026-12-18，
 * 证据 .scratch/verify-aziya/121429-houdini-color-palette/）；按 Houdini 的理念，
 * 这 36 色是节点可选的**标准色**，不再用旧的 ComfyUI 近似 12 色。
 * 2026-12-18 替换：旧的 12 色（#9c9c9c…）做得不好、不合 Houdini 标准，整组弃用。
 * 消费方四处共读这一份：节点浮窗色板、全局拾色器、右键菜单子菜单、属性栏设置页。
 * 2026-10-16 从 node-editor/node-title-bar.ts 上移：属性栏设置页是第四个消费方，
 * 而它（应用态壳也会挂）不该为了一枚色板把整颗浮窗组件拖进依赖图。
 */
export const DEFAULT_COLORS = [
  // 红系
  '#CC0404', '#FF0000', '#FA4646', '#FEAEAE', '#FF879F', '#9F5465',
  // 橙黄系
  '#925A00', '#B58401', '#F9C743', '#FFF9AA', '#FEEE00', '#FFB900',
  // 绿青系
  '#4D861D', '#79CF34', '#C3FF93', '#9DDEC4', '#25AA8E', '#308775',
  // 蓝系
  '#185EB0', '#4A90E2', '#95C6FF', '#B5C8FF', '#848FBD', '#61688D',
  // 紫洋红系
  '#524294', '#735ECB', '#907EDC', '#E369C2', '#933579', '#622F54',
  // 灰阶
  '#000000', '#4E4E4E', '#7A7A7A', '#999999', '#D6D6D6', '#FFFFFF',
]

// 取数那一句只有一份：同层的 num.ts（typeof 那一支只是少一次 Number() 调用，行为逐字等价）
import { num } from './core-num.ts'
/** 一个节点在画布上的盒子（尺寸取 vue-flow 实测的 dimensions，没量到才用兜底档） */
export function nodeBox(n: any): { x: number; y: number; w: number; h: number } {
  const x = num(n?.position?.x, 0)
  const y = num(n?.position?.y, 0)
  const w = num(n?.dimensions?.width, num(n?.width, GROUP_NODE_FALLBACK_W))
  const h = num(n?.dimensions?.height, num(n?.height, GROUP_NODE_FALLBACK_H))
  return { x, y, w, h }
}

/**
 * 归一化一份「分组」数据（盘上文档、外部 POST、导入文件都先过这里）。
 * 坏条目**跳过**而不是猜一个默认值：一条说不清是哪块矩形的组，画出来就是一个
 * 没人认领的色块；宁可少一条，也不凭空造一条。
 *
 * 第二参 `nodes` 可选：给了就把旧矩形往上抬到「标题条底下不压节点」（见
 * liftGroupTopsForHeader）。**只有载图那一路给** —— 后端读一份没有节点上下文的原始数据时
 * 不许凭几何改别人的坐标。
 */
export function normalizeWorkflowGroups(raw: unknown, nodes?: unknown): NodeGroup[] {
  if (!Array.isArray(raw)) return []
  const out: NodeGroup[] = []
  const seen = new Set<string>()
  for (const g of raw) {
    if (!g || typeof g !== 'object') continue
    const id = typeof (g as any).id === 'string' ? (g as any).id.trim() : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    const width = Math.max(1, num((g as any).width, 240))
    const height = Math.max(1, num((g as any).height, 120))
    out.push({
      id,
      name: typeof (g as any).name === 'string' && (g as any).name.trim()
        ? (g as any).name.trim()
        : '未命名组',
      color: typeof (g as any).color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test((g as any).color)
        ? (g as any).color
        : GROUP_COLORS[0],
      x: num((g as any).x, 0),
      y: num((g as any).y, 0),
      width,
      height,
      ...( (g as any).collapsed === true ? { collapsed: true } : {}),
      ...( (g as any).minimized === true ? { minimized: true } : {}),
    })
  }
  return nodes ? liftGroupTopsForHeader(out, nodes) : out
}

/**
 * 把「按旧 20px 组头摆好的框」往上补到顶边留白够放新组头（用户 2026-10-29 拍板：
 * **节点一格不动，框的上沿自己抬**）。幂等靠几何不靠版本号：抬完后参与校正那批节点的顶
 * 正好落在 `y + GROUP_TOP_PAD`，差值归零 ⇒ 再跑一次一个像素不动，可放心每次载图上路。
 * ⚠ 只认**顶边就在框里**的成员：顶边骑在框沿外的那颗（比框高、故意出界的）不参与 ——
 * 往上补多少都追不平，而「追不平就继续补」会写成每次载图往上爬一档（第一版就这么被锁
 * 当场抓到：3038 → 3076）。没有成员的框也不补（头顶底下没东西，补了等于凭空挪矩形）。
 */
export function liftGroupTopsForHeader(groups: NodeGroup[], nodes: unknown): NodeGroup[] {
  if (!Array.isArray(groups) || !Array.isArray(nodes) || nodes.length === 0) return groups
  return groups.map((g) => {
    let minTop = Infinity
    for (const n of nodes as any[]) {
      if (!nodeCenterInside(n, g)) continue
      const top = num(nodeBox(n).y, Infinity)
      // 顶边在框沿以上 = 这颗本来就骑在框外，追不平 ⇒ 不参与到校正里（见上面那段）
      if (top < g.y) continue
      if (top < minTop) minTop = top
    }
    if (!Number.isFinite(minTop)) return g
    const shift = Math.min(GROUP_TOP_PAD, Math.max(0, g.y + GROUP_TOP_PAD - minTop))
    if (shift <= 0) return g
    return { ...g, y: g.y - shift, height: g.height + shift }
  })
}

/**
 * 「折叠起来就不该在屏上」的那批节点 id。
 * 判据只有一条：**中心落在任意一块 collapsed 的矩形里**。嵌套不用另写 ——
 * 子框在父框里面，父框折叠时里面每颗节点的中心照样在这块大矩形里，一起隐掉。
 * 这一份名单只喂给「画不画」，谁都不许拿它去删 ui.nodes（删了就是按一次折叠 = 少一批节点）。
 */
export function collapsedHiddenNodeIds(groups: unknown, nodes: unknown): Set<string> {
  const hidden = new Set<string>()
  if (!Array.isArray(groups) || !Array.isArray(nodes)) return hidden
  const folded = groups.filter((g) => g && typeof g === 'object' && (g as NodeGroup).collapsed) as NodeGroup[]
  if (folded.length === 0) return hidden
  for (const n of nodes) {
    const id = typeof n?.id === 'string' ? n.id : ''
    if (!id) continue
    for (const g of folded) {
      if (nodeCenterInside(n, g)) { hidden.add(id); break }
    }
  }
  return hidden
}

/** 第 N 个分组的颜色（一处配色轮转，右键与成组同口径） */
export function groupColorAt(index: number): string {
  return GROUP_COLORS[Math.max(0, Math.trunc(index)) % GROUP_COLORS.length]
}

/**
 * 由一批节点算出「把它们都框住」的矩形；一个都算不出来（空选区/坐标全坏）返回 null，
 * 调用方据此如实拒绝成组，而不是画一个 0×0 的框。
 */
export function groupHull(nodes: any[], pad: number = GROUP_PAD): { x: number; y: number; width: number; height: number } | null {
  if (!Array.isArray(nodes) || nodes.length === 0) return null
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  let hit = 0
  for (const n of nodes) {
    if (!n || typeof n !== 'object') continue
    const { x, y, w, h } = nodeBox(n)
    hit++
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x + w > maxX) maxX = x + w
    if (y + h > maxY) maxY = y + h
  }
  if (!hit) return null
  const p = Math.max(0, num(pad, GROUP_PAD))
  // 顶边单独一档：组头住在这条带子里，用四周那一圈（20）去放 38 的条子就会压住最上面那排节点。
  const pt = Math.max(p, GROUP_TOP_PAD)
  return {
    x: minX - p,
    y: minY - pt,
    width: Math.max(GROUP_NODE_FALLBACK_W, maxX - minX + p * 2),
    height: Math.max(GROUP_NODE_FALLBACK_H, maxY - minY + p + pt),
  }
}

/** 新建一个分组（id 唯一由调用方给时间戳，与既有形状兼容） */
/** Houdini organize.txt：网络框收缩到内容（Shift+M）—— 把框缩到成员节点的包围盒 + 标题条高度 */
export function shrinkGroupToFit(
  group: NodeGroup,
  nodes: unknown,
  pad: number = GROUP_PAD,
): { x: number; y: number; width: number; height: number } | null {
  if (!Array.isArray(nodes)) return null
  const members = nodes.filter((n: any) => nodeCenterInside(n, group))
  if (!members.length) return null
  const hull = groupHull(members, pad)
  if (!hull) return null
  return wholeRectToFitNodes(hull)
}

function wholeRectToFitNodes(hull: { x: number; y: number; width: number; height: number }): { x: number; y: number; width: number; height: number } {
  return { x: Math.round(hull.x), y: Math.round(hull.y), width: Math.max(1, Math.round(hull.width)), height: Math.max(1, Math.round(hull.height)) }
}

export function makeGroup(id: string, name: string, box: { x: number; y: number; width: number; height: number }, colorIndex: number): NodeGroup {
  return { id, name, color: groupColorAt(colorIndex), x: box.x, y: box.y, width: box.width, height: box.height }
}

/**
 * 「谁在这个组里」= 节点**中心**落在矩形内。
 * 用中心而不是整块盒子：一个 200×80 的节点压在框边上时，整盒判定会说「不在里面」，
 * 而用户看到的就是它摆在框里 —— 中心点这条判据与眼睛看到的一致，也才符合
 * ComfyUI 的「拖进去就归它」。
 */
export function groupMemberIds(nodes: any[], group: NodeGroup): string[] {
  if (!Array.isArray(nodes) || !group) return []
  const ids: string[] = []
  for (const n of nodes) {
    const id = typeof n?.id === 'string' ? n.id : ''
    if (!id) continue
    if (nodeCenterInside(n, group)) ids.push(id)
  }
  return ids
}

/** 「中心落在这块矩形里」的唯一算式：节点的归属与子框的归属必须是同一个判据 */
function centerInsideRect(cx: number, cy: number, group: NodeGroup): boolean {
  const gx = num(group?.x, 0), gy = num(group?.y, 0)
  return cx >= gx && cx <= gx + Math.max(0, num(group?.width, 0))
    && cy >= gy && cy <= gy + Math.max(0, num(group?.height, 0))
}

export function nodeCenterInside(n: any, group: NodeGroup): boolean {
  const { x, y, w, h } = nodeBox(n)
  return centerInsideRect(x + w / 2, y + h / 2, group)
}

/** 拖动分组：矩形与里面的节点一起走（矩形不动就是「框还在、人已跑」的那个旧病） */
export function translateGroup(group: NodeGroup, dx: number, dy: number): NodeGroup {
  return { ...group, x: group.x + num(dx, 0), y: group.y + num(dy, 0) }
}

/** 一块框占多大（子框判定的排序量，也是画序的唯一依据） */
export function groupArea(g: NodeGroup): number {
  return Math.max(0, num(g?.width, 0)) * Math.max(0, num(g?.height, 0))
}

function groupCenterOf(g: NodeGroup): { cx: number; cy: number } {
  return { cx: num(g?.x, 0) + Math.max(0, num(g?.width, 0)) / 2, cy: num(g?.y, 0) + Math.max(0, num(g?.height, 0)) / 2 }
}

/**
 * 「这一块框挂在谁下面」= 它的中心落在别的框里，而那些框里**面积严格更大**的最小的一个。
 *
 * 为什么父子这一维也是现算、不存 `parentId`（与 ③ 拆掉 `nodeIds` 名单同一条理由）：
 * 存了就要在拖动、缩放、把子框拖出父框、删父框每一条路上一路同步，漏一边就是
 * 「界面上它写着是子框，拖父框时它原地不动」—— 用户 2026-10-04 那句「打组套打组不生效」
 * 看到的正是这个形状。几何现算则把子框拖出去那一刻它自动不再是子框，与眼睛一致。
 */

/**
 * 「严格更大」这一条同时是**无环的证明**：父永远比自己大，顺着父链走必然停。
 * 两块互相咬住中心、面积又相等的框谁也当不了谁的父（各判各的，谁也不带谁走），
 * 不需要额外的 visited —— 但下面的遍历仍然带一份，防盘上出现同 id 的脏数据时白转圈。
 */
export function groupParentId(groups: unknown, group: NodeGroup): string {
  if (!Array.isArray(groups) || !group || !group.id) return ''
  const self = groupArea(group)
  const { cx, cy } = groupCenterOf(group)
  let best: NodeGroup | null = null
  for (const g of groups) {
    if (!g || typeof g !== 'object') continue
    const id = typeof (g as NodeGroup).id === 'string' ? (g as NodeGroup).id : ''
    if (!id || id === group.id) continue
    const a = groupArea(g as NodeGroup)
    if (a <= self) continue
    if (!centerInsideRect(cx, cy, g as NodeGroup)) continue
    if (!best || a < groupArea(best)) best = g as NodeGroup
  }
  return best ? String(best.id) : ''
}

/** 整表的父链（每块的直接父，没有父的是空串）—— 子孙遍历与画序共算这一次 */
function parentMapOf(groups: unknown): Map<string, string> {
  const list = (Array.isArray(groups) ? groups : []) as NodeGroup[]
  const map = new Map<string, string>()
  for (const g of list) {
    const id = g && typeof g.id === 'string' ? g.id : ''
    if (!id || map.has(id)) continue
    map.set(id, groupParentId(list, g))
  }
  return map
}

/**
 * 「拖这一块框要搬走哪些框」= 自己 + 全部子孙。
 * 只返回 id，顺序稳定（由近及远），调用方据此逐块发位置补丁。
 */
export function groupFrameIds(groups: unknown, rootId: string): string[] {
  const list = (Array.isArray(groups) ? groups : []) as NodeGroup[]
  const key = String(rootId ?? '')
  if (!key || !list.some((g) => g && String(g.id) === key)) return []
  const parents = parentMapOf(list)
  const kids = new Map<string, string[]>()
  for (const [id, parent] of parents) {
    if (!parent) continue
    const arr = kids.get(parent)
    if (arr) arr.push(id)
    else kids.set(parent, [id])
  }
  const out: string[] = []
  const seen = new Set<string>()
  const queue = [key]
  while (queue.length) {
    const cur = String(queue.shift())
    if (seen.has(cur)) continue
    seen.add(cur)
    out.push(cur)
    for (const kid of kids.get(cur) || []) queue.push(kid)
  }
  return out
}

/**
 * 一处判据：拖这一组要搬走的**框**与**节点**。
 * 节点按每一块被搬的框各自现算（不是只算根框）：子框整体在根框外面时（中心咬住但
 * 没全包住）里面的节点照样该跟着走 —— 用户看到的是「那一格在人家里」。
 */
export function groupDragSet(groups: unknown, nodes: unknown, rootId: string): { frameIds: string[]; nodeIds: string[] } {
  const list = (Array.isArray(groups) ? groups : []) as NodeGroup[]
  const nodeArr = (Array.isArray(nodes) ? nodes : []) as any[]
  const frameIds = groupFrameIds(list, rootId)
  const nodeIds: string[] = []
  const seen = new Set<string>()
  for (const fid of frameIds) {
    const g = list.find((x) => x && String(x.id) === fid)
    if (!g) continue
    for (const id of groupMemberIds(nodeArr, g)) {
      if (seen.has(id)) continue
      seen.add(id)
      nodeIds.push(id)
    }
  }
  return { frameIds, nodeIds }
}

/** 这一块框现在有几块直接子框（标题条那句话用，别让人拖完才发现带着别人走） */
export function childGroupCount(groups: unknown, parentId: string): number {
  const key = String(parentId ?? '')
  let n = 0
  for (const [, parent] of parentMapOf(groups)) if (parent === key) n++
  return n
}

/**
 * 画序：**大块在前、小块在后**。
 * 两层（后层可见矩形 / 前层吃得动指针的标题条）都必须用同一份顺序，否则「看得见的压在
 * 上面」与「抓得住的在上面」会分家。这条顺序解决的是用户实拍里那一处：新建的内层框被
 * 插到列表队首，于是被后画的父框压住 —— 标题条抓不到，看着就是「套娃没生效」。
 * 面积相同的保持原次序（Array 排序在现代引擎里是稳定的，这里仍按序显式排，不赌引擎）。
 */
export function groupPaintOrder(groups: unknown): NodeGroup[] {
  const list = (Array.isArray(groups) ? groups : []) as NodeGroup[]
  return list
    .map((g, i) => ({ g, i, a: groupArea(g) }))
    .sort((x, y) => (y.a !== x.a ? y.a - x.a : x.i - y.i))
    .map((e) => e.g)
}

export const shrinkToFit = shrinkGroupToFit;
