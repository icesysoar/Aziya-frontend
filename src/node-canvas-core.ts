/**
 * canvas-core.ts — 白板（Obsidian Canvas / jsoncanvas）的纯判据叶子。
 * 白板那颗板要做的都是「算」不是「画」（点中哪颗/进组/线从哪边出/缩放夹取/存出去 Obsidian 能读）；
 * 算写在板里会出现「面板能选、画布选不中」的分裂。
 * 格式走 jsoncanvas 1.0：{nodes:[{id,type,x,y,width,height,color?,text?|file?|url?}],
 * edges:[{id,fromNode,toNode,fromSide?,toSide?,color?,label?}]}；字段与调色板现读 obsidian.asar。
 * 缩放/滚轮常量与框选两条判据（卡挨框即选、组须整框包住）均于 2026-10-11 现读原文，注明抄自哪句。
 */

// 附件的扩展名→类型那张表一处住在 lib/kb-asset-kinds.ts（扫盘那侧与附件读口读同一份）。
// 这儿以前自己列了四行字面量正则 ⇒ 库里出现过三种"哪些算视频"的答法，本仓那条一能力一描述源（§0 硬规则 2）。
import { KB_ASSET_EXT_BY_KIND } from '../node-packages/kb/core/kb-asset-kinds.ts'
export type CanvasSide = 'top' | 'right' | 'bottom' | 'left'
export type CanvasNodeKind = 'text' | 'file' | 'link' | 'group' | 'draw'
type CanvasEnd = 'none' | 'arrow'

export interface CanvasNode {
  id: string
  type: CanvasNodeKind
  /** 左上角（图坐标；他那边原点可以跑负，无限画布） */
  x: number
  y: number
  width: number
  height: number
  /** "1".."6" 或 #rrggbb；缺省 = 没上色 */
  color?: string
  text?: string
  /** file 型：库内相对路径（jsoncanvas 用 `file`） */
  file?: string
  /** file 型里是图片/视频时的分组标题，Obsidian 用它显示卡片副标题 */
  fileGroup?: string
  /** link 型：网址 */
  url?: string
  /** group 的标题（参照物与 jsoncanvas 都写在这一格里 —— **不是** `text`；text 是文本卡的正文） */
  label?: string
  /**
   * draw 型（画笔那一档，**我们自己的扩展**：jsoncanvas 没有自由绘制这一型，参照物本体也没有 ——
   * 它是 Excalidraw 插件的能力，用户 2026-10-17 点名要"让画笔能在我们里面使用"）。
   * 点列存**卡内局部坐标**（左上角为原点），所以拖动这张卡 = 改 x/y，一笔跟着走，不必重算点列。
   */
  points?: number[][]
  /** draw 型的笔宽（世界单位，跟着缩放一起放大 —— 与图里其它东西同一档） */
  strokeWidth?: number
  /** 未知字段原样带住（洗掉别人的键是本仓数过的那类错） */
  [k: string]: unknown
}

export interface CanvasEdge {
  id: string
  fromNode: string
  toNode: string
  fromSide?: CanvasSide
  toSide?: CanvasSide
  fromEnd?: CanvasEnd
  toEnd?: CanvasEnd
  color?: string
  label?: string
  [k: string]: unknown
}

export interface CanvasDoc {
  nodes: CanvasNode[]
  edges: CanvasEdge[]
}

export interface Rect { x: number, y: number, width: number, height: number }

/** 新建一张卡的默认尺寸（Obsidian 双击空白给的就是这一档方块） */
/**
 * 默认尺寸 —— 逐字抄他 canvas 构造里那份 config：
 * `defaultTextNodeDimensions:{width:250,height:60}`、`defaultFileNodeDimensions:{width:400,height:400}`。
 * 那份 config **只有这两组尺寸**（整份是 `{zoomMultiplier:.5, objectSnapDistance:15,
 * minContainerDimension:50, defaultTextNodeDimensions, defaultFileNodeDimensions}`），
 * 所以 link 卡与 file 同档；group 没有自己的默认档 —— 下面那两格是**我们自己的取值，不是他的律**。
 */
export const CANVAS_DEFAULT_SIZE: Record<CanvasNodeKind, { width: number, height: number }> = {
  text: { width: 250, height: 60 },
  file: { width: 400, height: 400 },
  link: { width: 400, height: 400 },
  group: { width: 400, height: 400 },
  // 一笔的尺寸是**点列算出来的**（`makeStrokeNode`），这一格只是让类型表完整 —— 别拿它当默认值用
  draw: { width: 1, height: 1 },
}
/** 他叫 `minContainerDimension:50`（容器=分组的最小边）。拖角拖边的地板沿用这一格，因为那是 config 里唯一的尺寸下限 */
export const CANVAS_NODE_MIN = 50
/**
 * 拖角/拖边的那八枚把手吃哪几个轴 —— 名单与方位照他（现读 `app.css` 里那八条
 * `.canvas-node-resizer[data-resize=...]`：`top/right/bottom/left` 四条**边** +
 * `topright/bottomright/bottomleft/topleft` 四个**角**），判据只在这一处：
 * 板里再写一遍 `corner.includes('e')` 那种字符串猜法，迟早一边认八枚一边只认四枚。
 */
type ResizeHandle = 'top' | 'right' | 'bottom' | 'left' | 'topright' | 'bottomright' | 'bottomleft' | 'topleft'
export const RESIZE_HANDLES: ResizeHandle[] = ['top', 'right', 'bottom', 'left', 'topright', 'bottomright', 'bottomleft', 'topleft']
export function resizeAxes(h: ResizeHandle | string): { n: boolean, e: boolean, s: boolean, w: boolean } {
  return {
    n: h.startsWith('top'),
    s: h.startsWith('bottom') || h === 'bottom',
    w: h.startsWith('left') || h.endsWith('left'),
    e: h.startsWith('right') || h.endsWith('right'),
  }
}

/**
 * 按一个把手把盒子拖到指针那一点（纯函数：给旧盒 + 把手 + 新指针世界坐标，回新盒）。
 * 尺寸下限走 `CANVAS_NODE_MIN`（他那格 `minContainerDimension:50`），对边不动 ⇒
 * 拖 `top` 只改 y 与高，宽一个字不动 —— 这正是八枚把手与四枚的区别所在。
 */
export function resizeBox(
  box: { x: number, y: number, width: number, height: number },
  h: ResizeHandle | string,
  to: { x: number, y: number },
): { x: number, y: number, width: number, height: number } {
  const a = resizeAxes(h)
  const out = { ...box }
  const right = box.x + box.width
  const bottom = box.y + box.height
  if (a.e) out.width = Math.max(CANVAS_NODE_MIN, to.x - box.x)
  if (a.s) out.height = Math.max(CANVAS_NODE_MIN, to.y - box.y)
  if (a.w) { out.x = Math.min(to.x, right - CANVAS_NODE_MIN); out.width = right - out.x }
  if (a.n) { out.y = Math.min(to.y, bottom - CANVAS_NODE_MIN); out.height = bottom - out.y }
  return out
}

/**
 * 拖某一枚把手时"该动的是哪一轴"（他 `O8` 返回的那两位 `resizeX/resizeY`）：
 * 上下边只动 y、左右边只动 x、四个角两个都动。这一位决定吸附准不准碰那一轴，
 * 也决定 `snapOffset` 里那一轴拿到的是 `distance` 还是 `0`（0 = 只认已经对齐的）。
 */
export function resizeAxesMoved(h: ResizeHandle | string): { x: boolean, y: boolean } {
  if (h === 'top' || h === 'bottom') return { x: false, y: true }
  if (h === 'left' || h === 'right') return { x: true, y: false }
  return { x: true, y: true }
}

/**
 * 正在被拖的那条边 / 那个角摊成候选矩形（他 `pv(...)` 那一串）：
 * 上下边 ⇒ 贴在指针 y 上的一条横线（零高），左右边 ⇒ 贴在指针 x 上的一条竖线（零宽），角 ⇒ 就是那一个点。
 * 于是"拖底边"吸的是别的卡的那几根横线（顶 / 中 / 底），"拖角"横竖都吸。
 * 拿整张卡去吸是另一种手感（会把对边也算进去），他那边明确不是这么做的。
 *
 * 顺手一条：这一份候选喂给 `snapOffset` 时，网格那一档吃的是 `unionRect(...)` 的 minX/minY，
 * 而上面这三种形状退化后**正好就是指针坐标** —— 与他 `Math.round(b.x/A)*A - b.x`（吃 `b` = 指针）同一件事。
 */
export function resizeSnapSource(
  box: { x: number, y: number, width: number, height: number },
  h: ResizeHandle | string,
  to: { x: number, y: number },
): { x: number, y: number, width: number, height: number } {
  if (h === 'top' || h === 'bottom') return { x: box.x, y: to.y, width: box.width, height: 0 }
  if (h === 'left' || h === 'right') return { x: to.x, y: box.y, width: 0, height: box.height }
  return { x: to.x, y: to.y, width: 0, height: 0 }
}

/**
 * 按比例锁（他那一段 `if (O && 0 !== u && (F = c / u), 0 !== F) { ... }`）。两条容易猜错的细节：
 *  · 比率吃的是**按下那一刻那张卡的比例**（`c/u` 是手势开始时记下的宽高），不是图片文件的真实比例 ——
 *    图片卡建出来就是按真实比例的，所以两者在他那儿数值相同，但来源不同（我们不必要去读图尺寸）；
 *  · 那一档锁不锁是**翻转**而不是"按住才锁"：`O = 有比例可锁的卡 ? true : false; if (shift) O = !O`
 *    ⇒ 图片卡按 Shift 是**放开**比例，文本卡按 Shift 是**锁上**比例。
 * 角：横竖各按比率算，再取更"撑得开"的那一档（他两个 `Math.max`）；单边：另一边按比率算出来。
 * 拖 left / top 时另一端是钉子 ⇒ 原点要按新尺寸往回收。
 */
export function resizeWithAspect(
  box: { x: number, y: number, width: number, height: number },
  h: ResizeHandle | string,
  next: { x: number, y: number, width: number, height: number },
): { x: number, y: number, width: number, height: number } {
  const ratio = box.height !== 0 ? box.width / box.height : 0
  if (ratio === 0) return next
  const m = resizeAxesMoved(h)
  const a = resizeAxes(h)
  let width = next.width
  let height = next.height
  if (m.x && m.y) {
    const wide = Math.max(width, height * ratio)
    height = Math.max(height, width / ratio)
    width = wide
  } else if (m.x) height = width / ratio
  else if (m.y) width = height * ratio
  const x = a.w ? box.x + box.width - width : next.x
  const y = a.n ? box.y + box.height - height : next.y
  return { x, y, width, height }
}

/* ───────────── 多选那一框整批改尺寸（他 `onResizePointerdown` 里 selection 不止一颗那一条） ─────────────
 * 他那一段的骨架（现读本机 asar，偏移 3926507）：按下时给每颗算两张**相对映射** ——
 *   `g[i] = {width: 卡宽/框宽, height: 卡高/框高}`（拿它算地板：`minContainer / min(g.width)`，
 *   于是"最扁的那颗"不许低于 50，而不是每颗各自 50），
 *   `v[i] = {minX: (卡左边-框左边)/框宽, minY: …, maxX: (卡右边-框**右边**)/框宽, maxY: …}`
 *   ⇒ maxX/maxY 是**负数**，量的是"离框的右/下边有多远"。
 * 每帧他把框收紧（`t.contains("top")` 那四行，带上面那两条地板）→ 需要时按起始框的宽高比解一次
 * （`O = 这批里有没有带固定比的卡`，`Shift` **翻转**它，与他单颗那一条同形）→ 最后逐颗
 * `moveAndResize(新框.minX + v.minX*新宽, …, 新框.maxX + v.maxX*新宽, …)`，也就是**整批等比缩放 + 等比位移**。
 */
export interface BatchMaps {
  ids: string[]
  /** 按下那一刻每颗的矩形（他那句 `m.push(w.rect)`，撤销与 cancel 都回这一份） */
  rects: Rect[]
  rel: { minX: number, minY: number, maxX: number, maxY: number }[]
  ratio: { width: number, height: number }[]
}

/** 给选中的那一批算相对映射（框 = 这些颗的并集；框退化到零宽/零高时不成比例，按 1 走） */
export function batchMaps(doc: CanvasDoc, ids: string[], box: Rect): BatchMaps {
  const w = box.width || 1
  const h = box.height || 1
  const maps: BatchMaps = { ids: [], rects: [], rel: [], ratio: [] }
  for (const id of ids) {
    const n = doc.nodes.find((x) => x.id === id)
    if (!n) continue
    const r = nodeRect(n)
    maps.ids.push(id)
    maps.rects.push(r)
    maps.ratio.push({ width: r.width / w, height: r.height / h })
    maps.rel.push({
      minX: (r.x - box.x) / w,
      minY: (r.y - box.y) / h,
      maxX: (r.x + r.width - (box.x + box.width)) / w,
      maxY: (r.y + r.height - (box.y + box.height)) / h,
    })
  }
  return maps
}

/** 他那两条地板：整框最小宽 = 容器下限 / 最扁那一颗的宽比（高同理） */
export function batchMinSize(maps: BatchMaps, minContainer: number = CANVAS_NODE_MIN): { width: number, height: number } {
  if (!maps.ratio.length) return { width: minContainer, height: minContainer }
  let rw = Infinity
  let rh = Infinity
  for (const g of maps.ratio) {
    if (g.width > 0 && g.width < rw) rw = g.width
    if (g.height > 0 && g.height < rh) rh = g.height
  }
  return { width: minContainer / (rw === Infinity ? 1 : rw), height: minContainer / (rh === Infinity ? 1 : rh) }
}

/** 起始框按把手 + 指针收紧（含那两条地板），需要时再按起始框的宽高比解一次 */
export function batchBoxFor(
  start: Rect, maps: BatchMaps, handle: ResizeHandle | string, pointer: { x: number, y: number },
  opts: { aspect?: number } = {},
): Rect {
  const min = batchMinSize(maps)
  let minX = start.x
  let minY = start.y
  let maxX = start.x + start.width
  let maxY = start.y + start.height
  const a = resizeAxes(handle)
  const m = resizeAxesMoved(handle)
  if (a.n) minY = Math.min(maxY - min.height, pointer.y)
  if (a.w) minX = Math.min(maxX - min.width, pointer.x)
  if (a.s) maxY = Math.max(minY + min.height, pointer.y)
  if (a.e) maxX = Math.max(minX + min.width, pointer.x)
  const box = { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
  const F = opts.aspect || 0
  if (F !== 0) {
    let width = box.width
    let height = box.height
    if (m.x && m.y) {
      const wide = Math.max(width, height * F)
      height = Math.max(height, width / F)
      width = wide
    } else if (m.x) height = width / F
    else if (m.y) width = height * F
    if (a.w) box.x = start.x + start.width - width
    if (a.n) box.y = start.y + start.height - height
    box.width = width
    box.height = height
  }
  return box
}

/** 这批该不该锁比例：他 `O = f.some(node => node.aspectRatio)`，我们的出处 = 这批里有图片卡（与单颗同一条判据） */
export function batchAspectFor(start: Rect, anyFixedRatio: boolean, shift: boolean): number {
  const lock = anyFixedRatio !== !!shift
  if (!lock || start.height === 0) return 0
  return start.width / start.height
}

/** 把每颗按相对映射摆进新框（他最后那一段 `moveAndResize(x8(U))`，四舍五入同他 `Math.round`） */
export function batchResize(doc: CanvasDoc, maps: BatchMaps, next: Rect): CanvasDoc {
  const byId = new Map<string, Rect>()
  for (let i = 0; i < maps.ids.length; i++) {
    const j = maps.rel[i]
    const x0 = next.x + j.minX * next.width
    const y0 = next.y + j.minY * next.height
    const x1 = (next.x + next.width) + j.maxX * next.width
    const y1 = (next.y + next.height) + j.maxY * next.height
    byId.set(maps.ids[i], {
      x: Math.round(x0),
      y: Math.round(y0),
      width: Math.max(1, Math.round(x1 - x0)),
      height: Math.max(1, Math.round(y1 - y0)),
    })
  }
  return {
    ...doc,
    nodes: doc.nodes.map((n) => {
      const r = byId.get(n.id)
      return r ? { ...n, x: r.x, y: r.y, width: r.width, height: r.height } : n
    }),
  }
}

/** 钳位是**读到的**，不是护栏：他那条视口动画每帧都跑 `d = t.tZoom = Math.clamp(d, -4, 1)`
 *  （现读 app.js 偏移 3241037 那一段，`screenshotting` 那一档才跳过）。
 *  log2 空间里 -4..1 ⇒ 屏上就是 **6.25% .. 200%**。从前这里写的是 8（=800%），
 *  按工具栏那三下就能跑到自己都不认识的那一档 —— 用户报的"放大放小不是很好用"有一半是这一格。 */
const CANVAS_ZOOM_MIN = 0.0625
const CANVAS_ZOOM_MAX = 2
/**
 * 他的缩放是**对数空间**存的：`zoomBy(e){ tZoom += e }`，渲染时 `scale = 2**zoom`，
 * 工具栏那一颗放大 = `zoomBy(config.zoomMultiplier)` 而 `zoomMultiplier:.5`
 * ⇒ 一按就是 2^0.5 ≈ **×1.414**（不是我们原先猜的 1.2）。
 */
export const CANVAS_ZOOM_LOG_STEP = 0.5
/** 滚轮：`zoomBy(-deltaY/300, …)` ⇒ 每像素 1/300 个 log2 档（一档 100px 滚轮 ≈ ×1.26） */
const CANVAS_WHEEL_ZOOM_PER_PX = 1 / 300
/** 平移：`ty += deltaY/scale * U6`，而他那句里 `U6=.93` */
const CANVAS_WHEEL_PAN_FACTOR = 0.93
/** `history = new V6(100)` —— 撤销栈 100 步 */
export const CANVAS_UNDO_LIMIT = 100
/**
 * 一次连续手势算**一步**的合并窗口（现读 `app.js`：`requestPushHistory = wc(this.pushHistory.bind(this), 250, !0)`）。
 * 不做这一层的话，方向键微移连按十下就是十步撤销 —— 原版撤一下就把那一整段挪回原位。
 * 我们的取法是**前沿触发 + 窗口滑动**：窗口里第一次调用吃快照（那正是这一段变化**之前**的状态），
 * 之后的调用只把窗口往后推、不再吃快照；不补尾沿那一次，因为它会落一条"撤了等于没撤"的死步。
 */
export const CANVAS_UNDO_COALESCE_MS = 250

export function clampZoom(z: number): number {
  if (!Number.isFinite(z)) return 1
  return Math.min(CANVAS_ZOOM_MAX, Math.max(CANVAS_ZOOM_MIN, z))
}

/** 工具栏那一颗（放大/缩小）：往 log 空间加/减一格 */
export function zoomStep(current: number, dir: 1 | -1): number {
  return clampZoom(current * Math.pow(2, CANVAS_ZOOM_LOG_STEP * dir))
}

/**
 * 滚轮的 `deltaY` 先按 `deltaMode` 折算成像素（他的原样：`DOM_DELTA_LINE → ×40`、
 * `DOM_DELTA_PAGE → ×800`）—— 不折的话， Firefox 那种按行给的滚轮会比 Chrome 慢 40 倍。
 */
export function normalizeWheelDelta(delta: number, deltaMode: number): number {
  return deltaMode === 1 ? delta * 40 : deltaMode === 2 ? delta * 800 : delta
}

/**
 * 滚轮缩放（**只在 ctrl/⌘/按住空格那一档才走这里**，见下面 wheelPans 那条）。
 * 传进来的 `deltaY` 必须是 normalizeWheelDelta 之后的像素值。
 */
export function zoomForWheel(current: number, deltaY: number): number {
  return clampZoom(current * Math.pow(2, -deltaY * CANVAS_WHEEL_ZOOM_PER_PX))
}

/**
 * 滚轮的默认档是**平移**，不是缩放。这一条差点抄反：他 `onWheel` 里那句
 * `if("zoom"!==n||o||(r=!r))` 只有在设置成 "zoom" 时才会翻转，而那颗设置下拉的初值是
 * `setValue(i.defaultWheelBehavior||"pan")` —— **没设过就是 "pan"**（现读 app.js 里那条
 * `optionWheelBehavior` 的下拉，两个选项就是 "pan"/"zoom"）。
 * 于是默认：裸滚轮（不论鼠标一格还是触摸板平滑）= 平移，只有 ctrl/⌘（= 触摸板捏合）
 * 或按住空格才缩放。若用户在设置里选了 "zoom"，则**整格的鼠标滚轮仍走平移**、
 * 只有平滑小步（触摸板）才缩放 —— 那就是他那个 `o` 翻转的意思。
 */
export function wheelZooms(e: {
  ctrlKey?: boolean, metaKey?: boolean, deltaY: number, deltaX?: number, spaceHeld?: boolean,
  behavior?: 'pan' | 'zoom', wheelDeltaY?: number,
}): boolean {
  if (e.ctrlKey || e.metaKey) return true
  if (e.spaceHeld) return true
  if (e.behavior !== 'zoom') return false
  // 他那句是 `o = 240===Math.abs(e.wheelDeltaY) && 0===e.wheelDeltaX` —— 吃的是**旧的 `wheelDeltaY`**
  // （Chromium 里 = -3×deltaY，鼠标一整格多半正好是 240），不是归一化后的 deltaY。
  // 读不到 `wheelDeltaY` 的环境（jsdom 那类）就按"不是整格"处理：这条只影响 "zoom" 那一档设置的手感，
  // 默认 "pan" 档下根本走不到这里。
  const notched = Math.abs(e.wheelDeltaY ?? NaN) === 240 && !(e.deltaX ?? 0)
  return !notched
}

/** 滚轮平移一格走多少屏幕像素：`delta / scale * 0.93` */
export function wheelPan(delta: number, scale: number): number {
  return (delta / (scale || 1)) * CANVAS_WHEEL_PAN_FACTOR
}

/**
 * 网格间距随缩放档跳（他的 `get gridSpacing()` 吃的是 **log2 空间**那个 zoom：
 * `<-3.3→160`、`<-2.16→80`、`<-.91→40`、否则 20 世界单位）。
 * 方向键微移（nudge）一格就是这一格，Shift 是 5 倍 —— 他那句 `e.shiftKey?5*this.gridSpacing:this.gridSpacing`。
 */
export function gridSpacing(zoom: number): number {
  const lz = Math.log2(Math.max(zoom, 1e-6))
  return lz < -3.3 ? 160 : lz < -2.16 ? 80 : lz < -0.91 ? 40 : 20
}
export function nudgeStep(zoom: number, shift: boolean): number {
  return (shift ? 5 : 1) * gridSpacing(zoom)
}

/* ────────────────── 低缩放卸载卡里的内容（他那条 zoomBreakpoint） ────────────────── */
/**
 * 基准那一个常数（现读参照物 `M7=-1.7`）：他的阈值是 `zoomBreakpoint = M7 - 设置值`，
 * 判定是 `canvas.zoom > canvas.zoomBreakpoint || isEditing` —— **越过去就挂内容，退回来就卸掉**
 * （`updateBreakpoint(t){ t ? mountContent() : unmountContent() }`，卡壳与那圈边留着，里面那份 markdown/图片整个 detach）。
 * 设置项的文案是他自己的：「Zoom threshold for hiding card content」
 * /「Lower values will increase performance but hide card content sooner when zooming out」。
 */
export const CANVAS_ZOOM_BREAKPOINT_BASE = -1.7
/** 那根滑杆的区间与默认（现读：`min:-.7, max:2.3999…, step:.01, defaultValue:0`） */
export const CANVAS_ZOOM_BREAKPOINT_SLIDER = { min: -0.7, max: 2.4, step: 0.01, defaultValue: 0 }
/** 阈值在 log2 空间的位置（他 `M7 - (options.zoomBreakpoint || 0)`） */
export function zoomBreakpointLog(option = 0): number {
  return CANVAS_ZOOM_BREAKPOINT_BASE - option
}
/** 同一个阈值折回倍率：默认那一档 = 2^-1.7 ≈ 0.308 ⇒ 缩到 31% 以下就不画卡里的内容了 */
export function breakpointScale(option = 0): number {
  return Math.pow(2, zoomBreakpointLog(option))
}
/** 这一档缩放下该不该挂内容（`zoom` 传的是**倍率**，与他那个 log 值之间就在这一步换算） */
export function contentVisibleAt(scale: number, option = 0): boolean {
  return Math.log2(Math.max(scale, 1e-9)) > zoomBreakpointLog(option)
}
/** 滑杆右边那个读数（他的 `displayFormat` 原样：`round(100 * 1.2^e)` 再加百分号） */
export function zoomBreakpointLabel(option: number): string {
  return `${Math.round(100 * Math.pow(1.2, option))}%`
}

/**
 * 成组那一圈内衬 = **20**（现读参照物那条 `create-group`：
 * `x8(D8(T8(Array.from(selection.values()).map(getBBox)), 20))` —— 先并集、再整圈往外撑 20）。
 * 我第一版写的是自己拍的 24：屏上差 4px 看不出来，但这块板是**两边同看的一个文件**，
 * 他在 Obsidian 里成的组与我们在板上成的组长得不一样，就会被认成"数据被改坏了"。
 */
export const CANVAS_GROUP_INSET = 20
/** 建组时的默认标题（参照物 `labelUntitledGroup: "Untitled group"`，这一格是它的本地化文案） */
export const CANVAS_UNTITLED_GROUP_LABEL = '未命名分组'
/**
 * 标题那一枚选深字还是浅字的判据（现读参照物的 `Ub`：`(299r+587g+114b)/1000 >= 150`）。
 * 亮底 ⇒ 配深字（他那枚 class 叫 `mod-foreground-dark`），暗底 ⇒ 配浅字。
 */
export const CANVAS_LABEL_LUMA_MIN = 150

/* ───────────────────────────── 解析 / 序列化 ───────────────────────────── */

const num = (v: unknown, dflt = 0): number => (Number.isFinite(Number(v)) ? Number(v) : dflt)
const KINDS = new Set<string>(['text', 'file', 'link', 'group', 'draw'])
const SIDES = new Set<string>(['top', 'right', 'bottom', 'left'])

/**
 * 读一份 `.canvas`。**容错但如实**：坏的那一条丢掉并记一句人话，
 * 而不是整份读不出来就回 null（那等于"你的白板打不开"却说不为什么）。
 */
export function parseCanvas(raw: string): { doc: CanvasDoc, problems: string[] } {
  const problems: string[] = []
  let data: unknown
  try { data = JSON.parse(raw) } catch (e) {
    return { doc: { nodes: [], edges: [] }, problems: [`这份文件不是合法 JSON：${String((e as Error)?.message || e)}`] }
  }
  const root = (data || {}) as { nodes?: unknown, edges?: unknown }
  if (!Array.isArray(root.nodes)) problems.push('缺 nodes 数组（按空画布开）')
  if (root.edges !== undefined && !Array.isArray(root.edges)) problems.push('edges 不是数组（按空处理）')

  const seen = new Set<string>()
  const nodes: CanvasNode[] = []
  for (const [i, r] of (Array.isArray(root.nodes) ? root.nodes : []).entries()) {
    const o = (r || {}) as Record<string, unknown>
    const id = String(o.id ?? '') || `n${i}`
    if (!/^[A-Za-z0-9_-]+$/.test(id)) { problems.push(`第 ${i + 1} 个节点的 id「${id}」不是合法字符，跳过`); continue }
    if (seen.has(id)) { problems.push(`id ${id} 重复，后一条跳过`); continue }
    const type = KINDS.has(String(o.type)) ? String(o.type) as CanvasNodeKind : 'text'
    if (!KINDS.has(String(o.type))) problems.push(`节点 ${id} 的类型「${String(o.type)}」不认识，按文本卡画`)
    seen.add(id)
    nodes.push({ ...(o as object), id, type, x: num(o.x), y: num(o.y), width: num(o.width, 10), height: num(o.height, 10) } as CanvasNode)
  }

  const ids = new Set(nodes.map((n) => n.id))
  const edges: CanvasEdge[] = []
  const edgeSeen = new Set<string>()
  for (const [i, r] of (Array.isArray(root.edges) ? root.edges : []).entries()) {
    const o = (r || {}) as Record<string, unknown>
    const id = String(o.id ?? '') || `e${i}`
    const from = String(o.fromNode ?? ''), to = String(o.toNode ?? '')
    if (!ids.has(from) || !ids.has(to)) { problems.push(`线 ${id} 的两端有一头不在画布上（${from}→${to}），跳过`); continue }
    if (from === to) { problems.push(`线 ${id} 自己连自己，跳过`); continue }
    if (edgeSeen.has(`${from}|${to}`)) { problems.push(`线 ${id} 与已有那条两端相同，跳过`); continue }
    edgeSeen.add(`${from}|${to}`)
    const e: CanvasEdge = { ...(o as object), id, fromNode: from, toNode: to } as CanvasEdge
    if (e.fromSide && !SIDES.has(String(e.fromSide))) { problems.push(`线 ${id} 的 fromSide「${String(e.fromSide)}」不认识，改成自动`); delete e.fromSide }
    if (e.toSide && !SIDES.has(String(e.toSide))) { problems.push(`线 ${id} 的 toSide「${String(e.toSide)}」不认识，改成自动`); delete e.toSide }
    edges.push(e)
  }
  return { doc: { nodes, edges }, problems }
}

/**
 * 写回一份 `.canvas`。键序固定（同一份内容两次保存必须逐字节相同 —— 幂等，
 * 也让 git / 别的机器上看不出"只是打开了一下"）；未知键原样带住。
 */
/**
 * 写出去的那一份 —— 逐字节照**参照物自己写的样子**（现读四份真产物，2026-10-11 量）：
 * 缩进一个制表符、节点/边各占一行（行内紧凑 JSON，`":"` 后不带空格）；数组前一行 `\t"nodes":[`
 * （冒号后无空格），空数组写 `\t"edges":[]`；整份**不以换行收尾**；边的键序
 * `id, fromNode, fromSide, toNode, toSide`（fromSide 在 toNode 之前，与第一版不同）。
 * 照抄到字节的原因：这块板两边同看（用户在 Obsidian 里拖、我们板上摆），只改一次格式，
 * 他那边一次保存就把整份重排 —— 「改一颗卡」在 git 上看着像整档重写，
 * 是本仓在 CRLF 与任务书头部上量过的同一族静默归一。
 */
export function serializeCanvas(doc: CanvasDoc): string {
  const nodes = doc.nodes.map((n) => {
    const { id, type, x, y, width, height, ...rest } = n
    const out: Record<string, unknown> = { id, type }
    for (const k of ['file', 'fileGroup', 'url', 'text'] as const) {
      if (rest[k] !== undefined) out[k] = rest[k]
    }
    out.x = x; out.y = y; out.width = width; out.height = height
    if (rest.color !== undefined) out.color = rest.color
    for (const [k, v] of Object.entries(rest)) if (!['file', 'fileGroup', 'url', 'text', 'color'].includes(k)) out[k] = v
    return out
  })
  const edges = doc.edges.map((e) => {
    const { id, fromNode, toNode, fromSide, toSide, fromEnd, toEnd, color, label, ...rest } = e
    // 键序照他那一份：fromSide 紧跟 fromNode，toSide 紧跟 toNode
    const out: Record<string, unknown> = { id, fromNode }
    if (fromSide) out.fromSide = fromSide
    out.toNode = toNode
    if (toSide) out.toSide = toSide
    if (fromEnd) out.fromEnd = fromEnd
    if (toEnd) out.toEnd = toEnd
    if (color) out.color = color
    if (label) out.label = label
    for (const [k, v] of Object.entries(rest)) out[k] = v
    return out
  })
  const block = (key: string, arr: unknown[]): string => {
    if (!arr.length) return `\t"${key}":[]`
    return `\t"${key}":[\n` + arr.map((v) => `\t\t${JSON.stringify(v)}`).join(',\n') + `\n\t]`
  }
  return `{\n${block('nodes', nodes)},\n${block('edges', edges)}\n}`
}

/* ───────────────────────────── id ───────────────────────────── */

/** 16 位十六进制（Obsidian 的节点 id 就是这个形状；纯随机，不依赖 crypto 以便测试可注入） */
export function newCanvasId(rand: () => number = Math.random): string {
  let s = ''
  while (s.length < 16) s += Math.floor(rand() * 16).toString(16)
  return s.slice(0, 16)
}

export function makeNode(kind: CanvasNodeKind, at: { x: number, y: number }, id: string, patch: Partial<CanvasNode> = {}): CanvasNode {
  const size = CANVAS_DEFAULT_SIZE[kind]
  return {
    id,
    type: kind,
    x: Math.round(at.x - size.width / 2),
    y: Math.round(at.y - size.height / 2),
    width: size.width,
    height: size.height,
    ...(kind === 'text' ? { text: '' } : {}),
    ...patch,
  }
}

/* ───────────────────────────── 画笔（draw 型） ───────────────────────────── */
/**
 * 一笔：世界坐标的点列 ⇒ 一张 `draw` 卡。
 * 为什么要 bbox + 局部点列（而不是直接存世界点）：这样**拖动这张卡 = 改 x/y**，
 * 一笔跟着走，不必重算每个点；序列化出去也是自洽的一张卡（jsoncanvas 的节点四要素齐）。
 * 少于两个点不成一笔（点一下画笔什么都不落 —— 不给一个 1×1 的垃圾节点）。
 */
export function makeStrokeNode(id: string, pts: Array<{ x: number, y: number }>, strokeWidth = 2, color?: string): CanvasNode | null {
  const clean = pts.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
  if (clean.length < 2) return null
  const xs = clean.map((p) => p.x)
  const ys = clean.map((p) => p.y)
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
  const pad = Math.max(1, strokeWidth)
  const r = (v: number): number => Math.round(v * 10) / 10
  return {
    id,
    type: 'draw',
    x: Math.round(x0 - pad),
    y: Math.round(y0 - pad),
    width: Math.max(1, Math.round(x1 - x0 + pad * 2)),
    height: Math.max(1, Math.round(y1 - y0 + pad * 2)),
    points: clean.map((p) => [r(p.x - x0 + pad), r(p.y - y0 + pad)]),
    strokeWidth: r(strokeWidth),
    // 颜色走的是**卡片那一套六档**（`color` 那一格，与文本卡/文件卡同一个字段）：
    // 渲染层把 `--canvas-color` 挂在那一枚 `<g>` 上，`.canvas-stroke-path` 吃它 ⇒
    // 画之前选的色与画完之后从卡片菜单上的色是同一条口，不是第二份颜色系统。
    ...(color ? { color } : {}),
  }
}

/**
 * 点列 → 一条**平滑**的 SVG `d`（用户 2026-10-17「画笔能在我们里面使用」那一档的手感部分）。
 *
 * 从前是逐点 `L` 相连：鼠标采样的每一个点都变成一个折角，画一条弧线出来是**锯齿多边形**，
 * 而参照物那边（Excalidraw 的 freedraw）落笔是圆的。这里用"二次贝塞尔 + 采样点当控制点、
 * 相邻采样中点当经过点"那一套标准折法：
 *  · 起点与终点**逐字经过**（不因为平滑把笔尖收回来一点 —— 那会让一笔接不上卡片的框）；
 *  · 只有两个点时退回直线（平滑在这里没有意义，且要保住"一条直线"这条断言）；
 *  · 命中测试（`strokeHit`）仍按折线算：平滑后曲线离折线最多半个采样段，
 *    而擦除/点中的容差是 8 个世界单位，采样密的时候这点差被容差吃掉了。
 */
export function smoothStrokePath(points: Array<Array<number>>): string {
  const pts = (Array.isArray(points) ? points : []).filter((p) => Array.isArray(p) && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
  if (pts.length < 2) return ''
  const n = pts.length
  const at = (i: number): string => `${Number(pts[i][0])} ${Number(pts[i][1])}`
  let d = `M${at(0)}`
  if (n === 2) return `${d} L${at(1)}`
  for (let i = 1; i < n - 1; i++) {
    const mx = (Number(pts[i][0]) + Number(pts[i + 1][0])) / 2
    const my = (Number(pts[i][1]) + Number(pts[i + 1][1])) / 2
    d += ` Q${at(i)} ${Math.round(mx * 10) / 10} ${Math.round(my * 10) / 10}`
  }
  return `${d} L${at(n - 1)}`
}

/** 一张 draw 卡的点列折成 SVG `d`（**卡内局部坐标**；渲染层给整条挂一枚 translate + scale） */
export function strokePathOf(n: CanvasNode): string {
  return smoothStrokePath(Array.isArray(n.points) ? n.points : [])
}

/** 点到一条线段的距离（世界坐标）—— 橡皮要吃这个，不能吃 bbox */
function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/**
 * 这一笔有没有被 (wx,wy) 擦到。**按折线本身判，不按 bbox 判** ——
 * 一条横贯整屏的线，bbox 就是整屏；按 bbox 擦就是"擦一处、整条没了"。
 * `pad` = 橡皮半径（世界单位），再叠上笔宽的一半（粗笔更好擦）。
 */
export function strokeHit(n: CanvasNode, wx: number, wy: number, pad = 8): boolean {
  if (n.type !== 'draw') return false
  const pts = Array.isArray(n.points) ? n.points : []
  if (pts.length < 2) return false
  const reach = pad + ((Number(n.strokeWidth) || 2) / 2)
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i]
    if (distToSegment(wx, wy, n.x + Number(a[0] || 0), n.y + Number(a[1] || 0), n.x + Number(b[0] || 0), n.y + Number(b[1] || 0)) <= reach) return true
  }
  return false
}

/** 一批卡里哪些笔被擦到了（橡皮拖过一整片 ⇒ 一次拿走的都算这一步撤销） */
export function strokesHit(nodes: CanvasNode[], wx: number, wy: number, pad = 8): string[] {
  return nodes.filter((n) => strokeHit(n, wx, wy, pad)).map((n) => n.id)
}

/**
 * 一根线从哪条边拖出来，新卡就用**对面**那条边贴在落点上
 * （现读他 `onConnectionPointerdown` 开头那一个 switch：`right→left`、`left→right`、`top→bottom`、 * 其余（含 `bottom`）→ `top` —— 最后那一档是不对称的，照下来，不"顺手改成对称"）。
 */
export function oppositeSide(side: CanvasSide): CanvasSide {
  if (side === 'right') return 'left'
  if (side === 'left') return 'right'
  if (side === 'top') return 'bottom'
  return 'top'
}

/**
 * 按"某条边的中点落在 `at`"来放一张新卡（他那句 `createTextNode({pos, position: a})` 里的
 * `position` 就是这个意思：卡从落点**往来源的反方向长出去**，不是把落点当中心）。
 */
export function makeNodeAnchored(
  kind: CanvasNodeKind, at: { x: number, y: number }, id: string, anchor: CanvasSide, patch: Partial<CanvasNode> = {},
): CanvasNode {
  const size = CANVAS_DEFAULT_SIZE[kind]
  const x = anchor === 'left' ? at.x : (anchor === 'right' ? at.x - size.width : at.x - size.width / 2)
  const y = anchor === 'top' ? at.y : (anchor === 'bottom' ? at.y - size.height : at.y - size.height / 2)
  return makeNode(kind, { x: x + size.width / 2, y: y + size.height / 2 }, id, patch)
}

/* ───────────────────────────── 几何 ───────────────────────────── */

export function nodeRect(n: CanvasNode): Rect {
  return { x: n.x, y: n.y, width: n.width, height: n.height }
}

export function unionRect(rects: Rect[]): Rect | null {
  if (!rects.length) return null
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const r of rects) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.width); y1 = Math.max(y1, r.y + r.height) }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

export function docBBox(doc: CanvasDoc): Rect | null {
  return unionRect(doc.nodes.filter((n) => n.type !== 'group').map(nodeRect))
}

/**
 * 「从外面送一张卡进来」时的落点：贴着现有内容外接框的正下方（空板 = 原点）。
 * 判据只住这一处 —— 白板自己收卡（`canvas-board/bridge.ts` 的活板路径）与执行器走盘上
 * 兜底（同一文件的读改写）两边共用；两处各算，就会出现「活板落一张、盘上兜底落另一处」
 * 的位置分叉，同一份内容在两个视图里摆不到一起去。
 * 组（group）不进外接框 —— 与 `docBBox` 同一口径：组会跟着孩子动，按它算落点会把新卡
 * 摆到一片谁也不在的空地里去。
 */
export function freeSpotBelow(doc: CanvasDoc, gap = 60): { x: number, y: number } {
  const b = docBBox(doc)
  if (!b) return { x: 0, y: 0 }
  return { x: b.x, y: b.y + b.height + gap }
}

/**
 * 板面文本（白板接生成）：文本卡按文档序、trim 后以空行相连。
 * 活板读数（Board.vue 的 readText）与盘上读数（bridge.readTextViaDisk）都吃这一条 ——
 * 两处各写一遍迟早有一边把分隔符写漂，「引擎拿到哪儿算正文」就成了看运气。
 */
export function boardTextOf(doc: CanvasDoc): string {
  return doc.nodes
    .filter((n) => n.type === 'text')
    .map((n) => String((n as { text?: unknown }).text ?? '').trim())
    .filter(Boolean)
    .join('\n\n')
}

/**
 * 选中那一批的外框（他那条 `zoomToSelection` 吃的是这个，不是整张图的外框）。
 * 与 `docBBox` 的区别是有意义的：选中一颗组时，整图那一档会把别的卡也算进去。
 */
export function nodesBBox(doc: CanvasDoc, ids: string[]): Rect | null {
  const set = new Set(ids)
  return unionRect(doc.nodes.filter((n) => set.has(n.id)).map(nodeRect))
}

/**
 * 复制走的那一张（他帮助面板里那行 `labelCloneCard`：macOS 是 `Alt+拖`、其余是 `Ctrl+拖`）。
 * 语义是"留下原件、拖出副本"，所以副本进选中集而原件不选 —— 与他在屏上的手感一致。
 * id 一律重新发（同 id 的两颗卡在 jsoncanvas 里读回来就是一颗，`parseCanvas` 会点名跳过）。
 */
export function cloneNodes(doc: CanvasDoc, ids: string[], newId: () => string): { doc: CanvasDoc, ids: string[] } {
  const set = new Set(ids)
  const copies: CanvasNode[] = []
  const map: Record<string, string> = {}
  for (const n of doc.nodes) {
    if (!set.has(n.id)) continue
    const id = newId()
    map[n.id] = id
    copies.push({ ...n, id })
  }
  // 两端都在这一批里的线跟着走（他那句 `e.has(u.from.node) && e.has(u.to.node)`）。
  // 只带走一根头 = 复制出来的线上挂着一个查无此卡的端点，读回来那条线就没了（parseCanvas 点名跳过）。
  const edges = doc.edges.filter((e) => map[e.fromNode] && map[e.toNode])
    .map((e) => ({ ...e, id: newId(), fromNode: map[e.fromNode], toNode: map[e.toNode] }))
  return { doc: { ...doc, nodes: [...doc.nodes, ...copies], edges: [...doc.edges, ...edges] }, ids: copies.map((c) => c.id) }
}

export interface CanvasClipboard { nodes: CanvasNode[], edges: CanvasEdge[], center: { x: number, y: number } | null }

/**
 * 复制走的那一份（他 `getSelectionData`）：
 *  · 线只在**两端都在这一批里**时才带上（他先 `getEdgesForNode` 摊开再按 `e.has(from)&&e.has(to)` 筛）；
 *  · `center` = 这一批的外框中心（他那句 `P8(T8(...))`）—— 贴的时候靠它把整批对齐到落点。
 */
export function selectionData(doc: CanvasDoc, ids: string[]): CanvasClipboard {
  const set = new Set(ids)
  // 数组序就是 z 序 ⇒ 带出去的名单按文档序摊开（他那句 `i.sort(A7)` 是同一件事）
  const nodes = doc.nodes.filter((n) => set.has(n.id))
  const edges = doc.edges.filter((e) => set.has(e.fromNode) && set.has(e.toNode))
  const b = unionRect(nodes.map(nodeRect))
  return { nodes, edges, center: b ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null }
}

/**
 * 贴进来（他 `handlePaste` + `cloneData` 那两句）：id 全新、线两端跟着换，
 * 位置 = 原相对位置 + (**落点 - 复制时那一批的中心**) ⇒ 整批的中心正好落在落点上。
 * 没有 `center`（比如那份内容来自外部、没带中心）就原样落回它自己的坐标 —— 不猜一个偏移。
 */
export function pasteCanvas(
  doc: CanvasDoc, clip: CanvasClipboard, at: { x: number, y: number } | null, newId: () => string,
): { doc: CanvasDoc, ids: string[] } {
  const map: Record<string, string> = {}
  const off = at && clip.center ? { x: at.x - clip.center.x, y: at.y - clip.center.y } : { x: 0, y: 0 }
  const nodes = clip.nodes.map((n) => {
    const id = newId()
    map[n.id] = id
    return { ...n, id, x: n.x + off.x, y: n.y + off.y }
  })
  const edges = clip.edges.filter((e) => map[e.fromNode] && map[e.toNode])
    .map((e) => ({ ...e, id: newId(), fromNode: map[e.fromNode], toNode: map[e.toNode] }))
  return { doc: { ...doc, nodes: [...doc.nodes, ...nodes], edges: [...doc.edges, ...edges] }, ids: nodes.map((n) => n.id) }
}

/** 他 `handlePaste` 那一支：纯文本里是网址就开一张 link 卡，否则开一张 text 卡（两条都不许静默吞掉） */
export function isCanvasUrl(text: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(String(text || '').trim())
}

/**
 * 网址卡里那一枚 iframe 真正该装的地址（用户 2026-10-17 目标「还支持网络视频等」的那一格）。
 *
 * 为什么必须有这一道：`youtube.com/watch?v=…` 这种地址直接塞进 iframe 是**播不出来**的 ——
 * 站点用 `X-Frame-Options`/CSP 拒绝被嵌，屏上就是一块空白，而卡上写的地址看着是对的。
 * 参照物那一条是现读的（app.js 偏移 1956826 起那三行）：两条正则 + 一个折法，
 * 命中就换成"可以嵌"那个地址，没命中原样返回。
 *  `sW` youtube/youtu\.be → `https://www.youtube-nocookie.com/embed/<id>`（带 `t`/`start` 就补 `?start=<秒>`）
 *  `lW` twitter/x → `https://platform.twitter.com/embed/Tweet.html?dnt=true&theme=<暗|亮>&id=<id>`
 *
 * 两处**明写的差别**（不是抄漏）：
 * ① 他还有一个分支：页面不是 https 且 UA 里带 "obsidian" 时走 `https://releases.obsidian.md/youtube?v=`，
 *    那是他们自己壳专用的代理；我们的 UA 不含那个字样、也不该去打一个我们不通的地址 ⇒ 只留 nocookie 那一档。
 * ② 折法只喂给渲染那一格：**存进 `.canvas` 的 `url` 仍是原文**（他那边也是存原文、渲染时才折），
 *    所以卡上方那行读数、复制、撤销吃的都还是你贴进去的那一条。
 */
const CANVAS_YOUTUBE_RE = /^(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com|youtu\.be)(?:\/(?:[\w-]+\?(?:.*?\&)*v=|embed\/|v\/)?)([\w-]+)(?:\??&?(?:t|start)=([0-9]+))?(?:\S+)?$/
const CANVAS_TWITTER_RE = /^(?:https?:\/\/)?(?:mobile\.)?(?:twitter|x)\.com\/.+\/(\d+)/
/**
 * 下面三条是**明写的超出参照物**（用户那句「还支持网络视频等」；参照物现读到的只有 youtube 与 twitter 两家）：
 *  · `shorts` 那一档必须先判 —— 照抄的那一份正则会把 `/shorts/<id>` 里的 `shorts` 当成视频 id，
 *    屏上就是一块空白（这一条不是推测：断言写在 `canvas-core.test.ts` ㊵ 组里跑过）。
 *  · vimeo 的「可嵌」地址是它自己文档明写的 `player.vimeo.com/video/<数字 id>`。
 *  · bilibili 走 `player.bilibili.com/player.html?bvid=`，`autoplay=0` 与 `danmaku=0` 是**我们加的**
 *    （卡嵌在板里，不该一上屏就出声、也不该把弹幕盖进来 —— 参照物没这一家，没法照抄）。
 */
const CANVAS_YT_SHORTS_RE = /^(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/shorts\/([\w-]+)/
const CANVAS_VIMEO_RE = /^(?:https?:\/\/)?(?:www\.|player\.)?vimeo\.com\/(?:video\/)?(\d+)/
const CANVAS_BILIBILI_RE = /^(?:https?:\/\/)?(?:www\.|m\.)?bilibili\.com\/video\/(BV\w+)/
export function canvasEmbedUrl(url: string, isDark = false): string {
  const s = String(url || '').trim()
  if (!s) return s
  const sh = CANVAS_YT_SHORTS_RE.exec(s)
  if (sh) return `https://www.youtube-nocookie.com/embed/${sh[1]}`
  const yt = CANVAS_YOUTUBE_RE.exec(s)
  if (yt) return `https://www.youtube-nocookie.com/embed/${yt[1]}${yt[2] ? `?start=${yt[2]}` : ''}`
  const tw = CANVAS_TWITTER_RE.exec(s)
  if (tw) return `https://platform.twitter.com/embed/Tweet.html?dnt=true&theme=${isDark ? 'dark' : 'light'}&id=${tw[1]}`
  const vm = CANVAS_VIMEO_RE.exec(s)
  if (vm) return `https://player.vimeo.com/video/${vm[1]}`
  const bl = CANVAS_BILIBILI_RE.exec(s)
  if (bl) return `https://player.bilibili.com/player.html?bvid=${bl[1]}&autoplay=0&danmaku=0`
  return s
}

/**
 * 拖卡片时按住 Shift = 只沿一个轴走（他那行 `labelConstrainMovementAxis`）。
 * 判据一句话：位移大的那个轴保留、小的归零 —— 与他"锁到主轴"的说法同形。
 */
export function constrainAxis(dx: number, dy: number, shift: boolean): { dx: number, dy: number } {
  if (!shift) return { dx, dy }
  return Math.abs(dx) >= Math.abs(dy) ? { dx, dy: 0 } : { dx: 0, dy }
}

export function rectContains(outer: Rect, inner: Rect, tolerance = 0): boolean {
  return inner.x >= outer.x - tolerance && inner.y >= outer.y - tolerance
    && inner.x + inner.width <= outer.x + outer.width + tolerance
    && inner.y + inner.height <= outer.y + outer.height + tolerance
}

/**
 * 两个矩形有没有交集 —— 他那棵 R-tree 的相交查询（`nodeIndex.search(bbox)`，
 * `getIntersectingNodes` 就是它）。框选与吸附的候选筛选都吃这一句，所以只写在这里一处。
 */
export function rectsIntersect(a: Rect, b: Rect): boolean {
  return b.x < a.x + a.width && b.x + b.width > a.x && b.y < a.y + a.height && b.y + b.height > a.y
}

/**
 * 拖那一批该带走哪些颗（他 `handleSelectionDrag` 开头那一段）：
 * 选中里有组 ⇒ 把组**装着的那些卡**一起加进这一批（`e instanceof K7` 时补 `getContainingNodes(e.getBBox())`）。
 * ⚠ 这一条只在**拖的那一瞬间**生效，不写进选中集 —— 他点选一颗组，屏上选中的还是那一颗组，
 * 把子卡也画成选中就会多出一圈我们解释不了的描边（§1.6）。
 */
export function dragBatch(doc: CanvasDoc, ids: string[]): string[] {
  const out = [...ids]
  const seen = new Set(out)
  for (const id of ids) {
    const n = doc.nodes.find((x) => x.id === id)
    if (!n || n.type !== 'group') continue
    for (const kid of groupChildren(doc, n)) {
      if (seen.has(kid.id)) continue
      seen.add(kid.id)
      out.push(kid.id)
    }
  }
  return out
}

/** 一颗 group 在几何上装着哪些卡（**中心点**落在框里才算，照 Obsidian 的"拖进去"手感） */
export function groupChildren(doc: CanvasDoc, group: CanvasNode): CanvasNode[] {
  if (group.type !== 'group') return []
  const r = nodeRect(group)
  return doc.nodes.filter((n) => n.id !== group.id && n.type !== 'group'
    && n.x + n.width / 2 >= r.x && n.x + n.width / 2 <= r.x + r.width
    && n.y + n.height / 2 >= r.y && n.y + n.height / 2 <= r.y + r.height)
}

/** 命中测试：**数组序就是 z 序**（jsoncanvas 没有 zIndex），后画的在上层 ⇒ 从后往前找 */
export function nodeAt(doc: CanvasDoc, x: number, y: number): CanvasNode | null {
  for (let i = doc.nodes.length - 1; i >= 0; i--) {
    const n = doc.nodes[i]
    if (n.type === 'group') continue
    const r = nodeRect(n)
    if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) return n
  }
  for (let i = doc.nodes.length - 1; i >= 0; i--) {
    const n = doc.nodes[i]
    if (n.type !== 'group') continue
    const r = nodeRect(n)
    if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) return n
  }
  return null
}

/**
 * 框选：与框**有交集**就算（他那边就是交集，不是全包含 —— 2026-10-11 读到原文才敢这么写）。
 * 组那一档不同：`!(e instanceof K7) || A8(box, e.getBBox())` ⇒ **组要被整框包住才选中**，
 * 挨到边上不算。这一条例外是有道理的：框过一个角就把整组选中，松手会带走组里所有卡。
 */
export function selectInRect(doc: CanvasDoc, box: Rect, additive = false, picked: string[] = []): string[] {
  const hits: string[] = []
  const hitIds = new Set<string>()
  for (const n of doc.nodes) {
    const r = nodeRect(n)
    if (!rectsIntersect(box, r)) continue
    if (n.type === 'group' && !rectContains(box, r)) continue
    hits.push(n.id)
    hitIds.add(n.id)
    // 组被整框选中 ⇒ 组里那些卡也进选中集（照他 `e.getBBox().getContainingGroup()`）；
    // 挨到框但没被整框包住的那一组不连带。
    if (n.type === 'group') for (const kid of groupChildren(doc, n)) if (!hitIds.has(kid.id)) { hitIds.add(kid.id); hits.push(kid.id) }
  }
  return additive ? Array.from(new Set([...picked, ...hits])) : hits
}

/* ───────────────────────────── 吸附 ───────────────────────────── */

/** 他 config 那一格 `objectSnapDistance:15` 说的是**屏幕像素** ⇒ 换到世界坐标要除缩放 */
const CANVAS_OBJECT_SNAP_PX = 15

/** 他那句 `Math.ceil(this.config.objectSnapDistance/this.scale)`（`snapDistance` 那格 getter） */
export function snapDistance(scale: number): number {
  return Math.ceil(CANVAS_OBJECT_SNAP_PX / scale)
}

/**
 * 按住那一枚键 = 这一段不吸（他 `canSnap`：macOS 按 Ctrl、其余平台按 Alt）。
 * 两条都真的接在代码里（拖卡、拉线、缩放三处都调它），不是帮助面板上写着而没实现。
 */
export function canSnap(e: { altKey: boolean, ctrlKey: boolean, isMac: boolean }): boolean {
  return e.isMac ? !e.ctrlKey : !e.altKey
}

export interface SnapPoint { x: number, y: number }
interface SnapMatch { src: SnapPoint[], dest: SnapPoint[] }

/** 一张矩形的五个吸附候选点：四角 + 中心（他 `z8`，连给的顺序都照他：左上、左下、右上、右下、正中） */
export function rectSnapPoints(r: Rect): SnapPoint[] {
  return [
    { x: r.x, y: r.y },
    { x: r.x, y: r.y + r.height },
    { x: r.x + r.width, y: r.y },
    { x: r.x + r.width, y: r.y + r.height },
    { x: r.x + r.width / 2, y: r.y + r.height / 2 },
  ]
}

/** 一堆矩形 → 排好序、去掉相邻同点的候选集（他 `q8`；排序键先 x 后 y） */
export function snapCandidates(rects: Rect[]): SnapPoint[] {
  const pts = rects.flatMap(rectSnapPoints).sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y))
  const out: SnapPoint[] = []
  let prev: SnapPoint | null = null
  for (const p of pts) {
    if (!prev || prev.x !== p.x || prev.y !== p.y) { prev = p; out.push(p) }
  }
  return out
}

/**
 * 一轴上的最佳对齐（他 `j8`，逐句照抄）。三条要命的细节都在他原文里，"顺手简化"就会把手感改掉：
 *  · **整批共用一个位移** —— 不是每张卡各找各的最近（否则多选一起拖会散架）；
 *  · 打平时**先找到的那个赢**（比的是严格 `|k| < |o|`，等号不进）；
 *  · `distance = 0` 不是"关掉这一轴"，是"只在已经严丝合缝时才算命中"—— 他关掉一轴时正是传 0。
 * `matches` 里每组 = 同一 key 上的那批源点 + 它们要对齐到的那批目标点（辅助线照着它画）。
 */
export function snapForAxis(
  src: SnapPoint[], dst: SnapPoint[], distance: number, axis: 'x' | 'y',
): { delta: number, matches: SnapMatch[] } | null {
  if (!src.length || !dst.length) return null
  const key = (p: SnapPoint): number => (axis === 'x' ? p.x : p.y)
  const S = [...src].sort((a, b) => key(a) - key(b))
  const D = [...dst].sort((a, b) => key(a) - key(b))
  let best = distance
  const groups: SnapMatch[] = []
  let cur: SnapPoint[] = []
  let dest: SnapPoint[] = []
  let c = Infinity
  for (const p of S) {
    const d = key(p)
    if (d === c) continue
    c = d
    if (cur.length || dest.length) { groups.push({ src: cur, dest }); cur = []; dest = [] }
    let f = 0
    let v = D.length - 1
    while (f <= v) {
      const m = (f + v) >> 1
      const g = d - key(D[m])
      if (g > 0) { f = m + 1; continue }
      if (g === 0) { f = m; v = m; break }
      v = m - 1
    }
    if (f !== v) {
      if (v < 0) v = 0
      else if (f >= D.length - 1) f = D.length - 1
      else {
        const y = key(D[f]) - d
        const b = d - key(D[v])
        if (y === b) { if (y === best) v = f; else f = v }
        else { const pick = y < b ? f : v; f = pick; v = pick }
      }
    }
    const w = key(D[f])
    const k = w - d
    if (k === best || Math.abs(k) < Math.abs(best)) {
      if (k !== best) { groups.length = 0; cur = []; dest = []; best = k }
      while (f > 0 && key(D[f - 1]) === w) f--
      while (v < D.length - 1 && key(D[v + 1]) === w) v++
      cur.push(p)
      for (let i = f; i <= v; i++) dest.push(D[i])
    } else if (cur.length && key(cur[cur.length - 1]) === d) cur.push(p)
  }
  if (cur.length || dest.length) groups.push({ src: cur, dest })
  return groups.length ? { delta: best, matches: groups } : null
}

interface SnapOptions { snapToGrid: boolean, snapToObjects: boolean }

/**
 * 拖那一批卡该被拽过去多少（他 `getSnapping(源那一批的框, 候选的框, 这一轴准不准动, 那一轴准不准动)`）。
 * 优先顺序是他写死的，不是我们挑的：**物体吸附赢的那一轴，网格不再插手**（`if (snapToGrid && (!r || !o))`）。
 * `allowX/allowY` 是他那两个 `0!==s.x`：Shift 锁住的那个轴压根不去吸。
 * 返回的 `snaps` 是给屏上画辅助线用的（他 `renderSnapPoints` 只在**至少吸上一轴**时才画，网格单独生效时不画）。
 */
export function snapOffset(
  srcRects: Rect[], targetRects: Rect[], allowX: boolean, allowY: boolean,
  o: SnapOptions, distance: number, gridSpacing: number,
): { x: number, y: number, snaps: { src: SnapPoint[], dest: SnapPoint[] }[] } {
  if (!srcRects.length) return { x: 0, y: 0, snaps: [] }
  let dx = 0
  let dy = 0
  let sx: { delta: number, matches: SnapMatch[] } | null = null
  let sy: { delta: number, matches: SnapMatch[] } | null = null
  if (o.snapToObjects) {
    const src = snapCandidates(srcRects)
    const dst = snapCandidates(targetRects)
    sx = snapForAxis(src, dst, allowX ? distance : 0, 'x')
    sy = snapForAxis(src, dst, allowY ? distance : 0, 'y')
    if (sx) dx += sx.delta
    if (sy) dy += sy.delta
  }
  if (o.snapToGrid && (!sx || !sy)) {
    const u = unionRect(srcRects)
    if (u) {
      if (!sx && allowX) dx += Math.round(u.x / gridSpacing) * gridSpacing - u.x
      if (!sy && allowY) dy += Math.round(u.y / gridSpacing) * gridSpacing - u.y
    }
  }
  const snaps = [...(sx ? sx.matches : []), ...(sy ? sy.matches : [])]
  return { x: dx, y: dy, snaps }
}

/* ───────────────────────────── 排布（多选卡片那 13 条） ─────────────────────────────
 * 现读 `obsidian.asar` 的 canvas 段（偏移 3936xxx 那四个闭包 n / i / o / a）：
 * align 六条、distribute 两条、justify 两条、arrange 三条。
 * ⚠ 三条容易自己编错的：**作用范围**、**distribute 只挪中间那些**、**arrange 先按 y 分行再按 x 排**。
 */

/**
 * 这一批要排的是哪些颗、以哪个框为准（他那句 `C()`）：
 *  · **只选了一颗组** ⇒ 排的是组里那些卡，框取组的 bbox **往里缩 20**（`D8(bbox, -20)`）——
 *    不然第一张卡会贴着组的边线，看起来像"没对齐"；
 *  · 其余情况 ⇒ 排的就是选中的这些颗，框取它们的外并集。
 */
export function alignScope(doc: CanvasDoc, ids: string[]): { ids: string[], box: Rect | null } {
  const set = new Set(ids)
  const picked = doc.nodes.filter((n) => set.has(n.id))
  if (picked.length === 1 && picked[0].type === 'group') {
    const kids = groupChildren(doc, picked[0])
    const r = nodeRect(picked[0])
    return { ids: kids.map((k) => k.id), box: { x: r.x + 20, y: r.y + 20, width: Math.max(0, r.width - 40), height: Math.max(0, r.height - 40) } }
  }
  return { ids: picked.map((n) => n.id), box: unionRect(picked.map(nodeRect)) }
}

export type AlignKind = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'

/** 六条对齐：全部按**外框**摆，本身那一轴不动（他 `n(kind)`，逐条照抄，含 center 用 (min+max-w)/2 那句） */
export function alignNodes(doc: CanvasDoc, ids: string[], kind: AlignKind): CanvasDoc {
  const scope = alignScope(doc, ids)
  const box = scope.box
  if (!box) return doc
  const set = new Set(scope.ids)
  return {
    ...doc,
    nodes: doc.nodes.map((n) => {
      if (!set.has(n.id)) return n
      if (kind === 'left') return { ...n, x: box.x }
      if (kind === 'right') return { ...n, x: box.x + box.width - n.width }
      if (kind === 'center') return { ...n, x: (box.x + box.x + box.width - n.width) / 2 }
      if (kind === 'top') return { ...n, y: box.y }
      if (kind === 'bottom') return { ...n, y: box.y + box.height - n.height }
      return { ...n, y: (box.y + box.y + box.height - n.height) / 2 }
    }),
  }
}

/**
 * 两条分布（他 `i(dir)`）：间距 = (外框长 - 所有卡宽之和) / (颗数 - 1)，
 * 然后**只有中间那些**被挪（第一颗与最后一颗是锚）—— 而且是一颗接一颗地按"前一颗已经挪好的位置"排，
 * 不是各自按原始位置算。少于两颗什么都不做。
 */
export function distributeNodes(doc: CanvasDoc, ids: string[], dir: 'horizontal' | 'vertical'): CanvasDoc {
  const scope = alignScope(doc, ids)
  const box = scope.box
  if (!box || scope.ids.length <= 1) return doc
  const set = new Set(scope.ids)
  const items = doc.nodes.filter((n) => set.has(n.id))
  const sorted = dir === 'horizontal'
    ? [...items].sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y))
    : [...items].sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x))
  const total = dir === 'horizontal'
    ? sorted.reduce((s, n) => s + n.width, 0)
    : sorted.reduce((s, n) => s + n.height, 0)
  const gap = (dir === 'horizontal' ? box.width : box.height) - total
  const step = sorted.length > 1 ? gap / (sorted.length - 1) : 0
  const moved = new Map<string, { x: number, y: number }>()
  for (let c = 1; c < sorted.length - 1; c++) {
    const prev = sorted[c - 1], cur = sorted[c]
    const p = moved.get(prev.id) ?? { x: prev.x, y: prev.y }
    moved.set(cur.id, dir === 'horizontal'
      ? { x: p.x + prev.width + step, y: cur.y }
      : { x: cur.x, y: p.y + prev.height + step })
  }
  return { ...doc, nodes: doc.nodes.map((n) => (moved.has(n.id) ? { ...n, ...moved.get(n.id)! } : n)) }
}

/** 两条拉伸（他 `o(dir)`）：把每一颗都撑满外框那一轴（另一轴一字不动） */
export function justifyNodes(doc: CanvasDoc, ids: string[], dir: 'horizontal' | 'vertical'): CanvasDoc {
  const scope = alignScope(doc, ids)
  const box = scope.box
  if (!box || scope.ids.length <= 1) return doc
  const set = new Set(scope.ids)
  return {
    ...doc,
    nodes: doc.nodes.map((n) => {
      if (!set.has(n.id)) return n
      return dir === 'horizontal'
        ? { ...n, x: box.x, width: box.width }
        : { ...n, y: box.y, height: box.height }
    }),
  }
}

/**
 * 三条排列（他 `a(mode)`）。两条重点：
 *  · **先按 y 排序再切成"行"**：行的判据是 `m.y < 上一行的下沿 a`（有压线就算同一行，并且行的下沿取
 *    这一行里最矮的那个底 —— 他原文 `c < a && (a = c)` 就是这么写的）；
 *  · 间距吃的是 `gridSpacing(当前缩放)`，不是固定 20。
 * horizontal / vertical 是摊成一条线；grid 是每行从框的左边界起、行与行之间再留一个间距。
 */
export function arrangeNodes(doc: CanvasDoc, ids: string[], mode: 'horizontal' | 'vertical' | 'grid', spacing: number): CanvasDoc {
  const scope = alignScope(doc, ids)
  const box = scope.box
  if (!box || scope.ids.length <= 1) return doc
  const set = new Set(scope.ids)
  const items = doc.nodes.filter((n) => set.has(n.id))
  const byY = [...items].sort((a, b) => a.y - b.y)
  const rows: CanvasNode[][] = []
  let bottom = -Infinity
  for (const n of byY) {
    if (rows.length && n.y < bottom) {
      rows[rows.length - 1].push(n)
      if (n.y + n.height < bottom) bottom = n.y + n.height
    } else {
      rows.push([n])
      bottom = n.y + n.height
    }
  }
  for (const r of rows) r.sort((a, b) => a.x - b.x)
  const next = new Map<string, Partial<CanvasNode>>()
  if (mode === 'grid') {
    let g = box.y
    for (const r of rows) {
      r[0] && next.set(r[0].id, { x: box.x, y: g })
      let rowH = r[0]?.height ?? 0
      for (let v = 1; v < r.length; v++) {
        const prev = next.get(r[v - 1].id) ?? r[v - 1]
        const px = prev.x ?? r[v - 1].x
        const pw = r[v - 1].width
        next.set(r[v].id, { x: px + pw + spacing, y: g })
        rowH = Math.max(rowH, r[v].height)
      }
      g += rowH + spacing
    }
  } else {
    // 他那句 `d = m` 里的 m 是**已经挪好之后**的位置 ⇒ 这是一条链：每一颗都贴着前一颗的新位置，
    // 不是各自按原位算（差别在压线/尺寸不一时会累积出来）。
    const flat = rows.flat()
    let px = flat[0].x
    let py = flat[0].y
    let pw = flat[0].width
    let ph = flat[0].height
    for (let v = 1; v < flat.length; v++) {
      const m = flat[v]
      const at = mode === 'horizontal' ? { x: px + pw + spacing, y: py } : { x: px, y: py + ph + spacing }
      next.set(m.id, at)
      px = at.x
      py = at.y
      pw = m.width
      ph = m.height
    }
  }
  return { ...doc, nodes: doc.nodes.map((n) => (next.has(n.id) ? { ...n, ...next.get(n.id)! } : n)) }
}

interface EdgeAnchor { x: number, y: number, side: CanvasSide, nx: number, ny: number }

/** 一条边的**出发点**在哪个边的中点，以及那条边的外法线 */
export function anchorFor(n: CanvasNode, side: CanvasSide): EdgeAnchor {
  const r = nodeRect(n)
  switch (side) {
    case 'top': return { x: r.x + r.width / 2, y: r.y, side, nx: 0, ny: -1 }
    case 'bottom': return { x: r.x + r.width / 2, y: r.y + r.height, side, nx: 0, ny: 1 }
    case 'left': return { x: r.x, y: r.y + r.height / 2, side, nx: -1, ny: 0 }
    default: return { x: r.x + r.width, y: r.y + r.height / 2, side, nx: 1, ny: 0 }
  }
}

/**
 * 没写 fromSide/toSide 时按两卡的**相对位置**自动挑边（他新建的线就是这个行为：
 * 谁在右边就从左出发到右）。主轴取偏移大的那一轴。
 */
export function autoSides(from: CanvasNode, to: CanvasNode): { fromSide: CanvasSide, toSide: CanvasSide } {
  const dx = (to.x + to.width / 2) - (from.x + from.width / 2)
  const dy = (to.y + to.height / 2) - (from.y + from.height / 2)
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? { fromSide: 'right', toSide: 'left' } : { fromSide: 'left', toSide: 'right' }
  }
  return dy >= 0 ? { fromSide: 'bottom', toSide: 'top' } : { fromSide: 'top', toSide: 'bottom' }
}

export function resolveEdge(doc: CanvasDoc, e: CanvasEdge): { from: EdgeAnchor, to: EdgeAnchor } | null {
  const a = doc.nodes.find((n) => n.id === e.fromNode)
  const b = doc.nodes.find((n) => n.id === e.toNode)
  if (!a || !b) return null
  const auto = autoSides(a, b)
  return { from: anchorFor(a, e.fromSide || auto.fromSide), to: anchorFor(b, e.toSide || auto.toSide) }
}

/**
 * 线的路径：三次贝塞尔，控制点沿各自边的**外法线**推出去，推出量随两端距离走
 * （近处贴边、远处先出方向再绕 —— 与他那几条弯线同一手感）。
 */
export function edgeCurve(from: EdgeAnchor, to: EdgeAnchor): { d: string, cp1: { x: number, y: number }, cp2: { x: number, y: number } } {
  const dist = Math.hypot(to.x - from.x, to.y - from.y)
  const k = Math.max(40, dist / 2)
  const cp1 = { x: from.x + from.nx * k, y: from.y + from.ny * k }
  const cp2 = { x: to.x + to.nx * k, y: to.y + to.ny * k }
  return {
    d: `M ${from.x} ${from.y} C ${cp1.x} ${cp1.y}, ${cp2.x} ${cp2.y}, ${to.x} ${to.y}`,
    cp1,
    cp2,
  }
}

export function edgePath(from: EdgeAnchor, to: EdgeAnchor): string {
  return edgeCurve(from, to).d
}

/**
 * 贝塞尔上 t 处那一点（他 `getCenter` 那一句就是这段三次插值，标签吃 t = 0.5 摆在线上）。
 * ⚠ 不是"两端点的中点"：我们的线是弯的，取端点中点会把标签甩到曲线外面去 —— 这一格是照他原文改的。
 */
export function bezierPoint(from: { x: number, y: number }, cp1: { x: number, y: number }, cp2: { x: number, y: number }, to: { x: number, y: number }, t: number): { x: number, y: number } {
  const a = 1 - t
  const w0 = a * a * a
  const w1 = 3 * t * a * a
  const w2 = 3 * t * t * a
  const w3 = t * t * t
  return {
    x: w0 * from.x + w1 * cp1.x + w2 * cp2.x + w3 * to.x,
    y: w0 * from.y + w1 * cp1.y + w2 * cp2.y + w3 * to.y,
  }
}

/** 他 `createEdgeEnd` 里那枚三角的顶点（尖角在原点，底边在 y = 10.4），CSS 再按缩放乘一倍 */
export const CANVAS_EDGE_ARROW_POINTS = '0,0 6.5,10.4 -6.5,10.4'

/**
 * 箭头按**锚点在哪条边**转多少度（他原文 `J7 = {top:"180", bottom:"0", left:"90", right:"270"}`）。
 * 三角形自身尖朝 -y，所以 bottom 那档不用转、top 转 180，左右各 ±90。
 */
export const CANVAS_ARROW_ROTATION: Record<CanvasSide, number> = { top: 180, bottom: 0, left: 90, right: 270 }

/**
 * 两端各不各带箭头 —— 默认值不是"两边都对称"：他建边就写死 `{from: end:'none', to: end:'arrow'}`
 * （`e9 = "none"` 给 from、`t9 = "arrow"` 给 to），jsoncanvas 规范同一口径。
 * 所以 `toEnd` 缺省 = 有箭头，`fromEnd` 缺省 = 没有。
 */
export function edgeEnds(e: CanvasEdge): { from: boolean, to: boolean } {
  return { from: e.fromEnd === 'arrow', to: e.toEnd === undefined ? true : e.toEnd === 'arrow' }
}

/** 那三档方向（他右键菜单里的 Nondirectional / Unidirectional / Bidirectional，两两对应一组端点写法） */
export function edgeEndsForMode(mode: 'none' | 'to' | 'both'): { fromEnd: CanvasEnd, toEnd: CanvasEnd } {
  if (mode === 'none') return { fromEnd: 'none', toEnd: 'none' }
  if (mode === 'both') return { fromEnd: 'arrow', toEnd: 'arrow' }
  return { fromEnd: 'none', toEnd: 'arrow' }
}

export function edgeMode(e: CanvasEdge): 'none' | 'to' | 'both' {
  const { from, to } = edgeEnds(e)
  if (from && to) return 'both'
  if (to) return 'to'
  return 'none'
}

export function setEdgeEnds(doc: CanvasDoc, id: string, mode: 'none' | 'to' | 'both'): CanvasDoc {
  const next = edgeEndsForMode(mode)
  return { ...doc, edges: doc.edges.map((e) => (e.id === id ? { ...e, ...next } : e)) }
}

export function setEdgeColor(doc: CanvasDoc, id: string, color: string | null): CanvasDoc {
  return { ...doc, edges: doc.edges.map((e) => {
    if (e.id !== id) return e
    if (color === null) {
      const { color: _drop, ...rest } = e
      return rest as CanvasEdge
    }
    return { ...e, color }
  }) }
}

export function setEdgeLabel(doc: CanvasDoc, id: string, label: string): CanvasDoc {
  return { ...doc, edges: doc.edges.map((e) => (e.id === id ? (label ? { ...e, label } : (() => {
    const { label: _drop, ...rest } = e
    return rest as CanvasEdge
  })()) : e)) }
}

/* ───────────────────────────── 批连（他 SoulLens 的批连环框） ─────────────────────────────
 * SoulLens「灵境」那块画布（vue-flow 底座 + 自建 canvas-flow 层）里有一枚
 * `canvas-batch-connection-frame`：多选之后，选中集外框右侧居中一枚圆把手，从它拖出去一根线，
 * 松手落在哪颗卡上，就把框里每一颗各接一根线到那颗卡。现读它安装包里
 * `assets/Canvas-BcbHnIV7.css` 的那几条 `__handle` / `__line` 几何（框 = 1px 虚线 + 2.5% 主色底；
 * 把手 = 32px 命中 + 12px 圆点 + 两档光环），语义那一格是从类名与 `__line` 的结构读出来的。
 * ⚠ **没有在运行时里抓到它落边的那一瞬间**（本机那份后端起不来，见账）⇒ 这里只实现
 *   "框里每颗各出一根线"这一种读法，并由调用侧把"接上几根、跳过几根"说出口，不假装知道更多。
 */

/**
 * 批连这一把要落哪些边。**纯判据**，一个字都不碰 DOM：来源名单**去重、按原序**、只认文档里真有的
 * id（屏幕选中的卡可能刚删掉）；落点须是文档里的卡且**不是组**（组在参照物那边参与不了连线，
 * 四枚连线圆点也不给组）；**一对只接一次**（任一方向已有线就不再接，`skippedDup` 记数）；
 * 落点在来源名单里 = 自己接自己，`skippedSelf` 记数。新边**不写 fromSide/toSide**（拖出那一刻
 * 没有「从哪条边出发」的信息）⇒ 两端由 `autoSides` 现挑（与 `resolveEdge` 同一条判据）。
 * id 不在这里产：`newId` 由调用侧递进来（与 `pasteCanvas` 同形状）—— jsdom 拿计数器逐钉，不必 mock 随机源。
 */
export interface BatchLinkPlan {
  /** 该新添的那些边（调用侧直接接在 `doc.edges` 后面） */
  edges: CanvasEdge[]
  added: number
  skippedSelf: number
  skippedDup: number
}
export function batchLinkPlan(
  doc: CanvasDoc, fromIds: string[], targetId: string, newId: () => string,
): BatchLinkPlan {
  const target = doc.nodes.find((n) => n.id === targetId)
  const nothing: BatchLinkPlan = { edges: [], added: 0, skippedSelf: 0, skippedDup: 0 }
  if (!target || target.type === 'group') return nothing
  const edges: CanvasEdge[] = []
  let skippedSelf = 0
  let skippedDup = 0
  for (const id of Array.from(new Set(fromIds))) {
    const from = doc.nodes.find((n) => n.id === id)
    if (!from) continue
    if (id === target.id) { skippedSelf++; continue }
    const dup = doc.edges.some((e) =>
      (e.fromNode === id && e.toNode === target.id) || (e.fromNode === target.id && e.toNode === id))
    if (dup) { skippedDup++; continue }
    const auto = autoSides(from, target)
    edges.push({ id: newId(), fromNode: id, toNode: target.id, fromSide: auto.fromSide, toSide: auto.toSide })
  }
  return { edges, added: edges.length, skippedSelf, skippedDup }
}

/* ───────────────────────────── 视图 ───────────────────────────── */

export interface Viewport { zoom: number, x: number, y: number }

/** 一根线的某一端在数据上长什么样（改接那一档的最小单位） */
export interface EdgeEndRef { nodeId: string, side: CanvasSide }

/**
 * 他 `H8`：把"拖一个线端"时指针所在的位置折成该吸到哪颗卡的哪条边。
 * 两条判据都照原文：① **第一个落在吸附半径里的边中点就直接返回**（不是全局最近 —— 他那个循环
 * 一命中就 `return`，所以先到先得）；② 一个都没命中才回全局最近的那个。
 * ⇒ 他那边"没吸到"只可能是**候选集为空**（也就是拖在了一片什么都没有的地方），
 * 那正是"松手就把这根线删掉"那一档的入口。
 */
export function nearestEdgeAnchor(
  at: { x: number, y: number }, nodes: CanvasNode[], distance: number,
): EdgeEndRef | null {
  let best: { d: number, hit: EdgeEndRef } | null = null
  for (const n of nodes) {
    for (const side of ['top', 'right', 'bottom', 'left'] as CanvasSide[]) {
      const p = anchorFor(n, side)
      const d = Math.hypot(at.x - p.x, at.y - p.y)
      if (d <= distance) return { nodeId: n.id, side }
      if (!best || d < best.d) best = { d, hit: { nodeId: n.id, side } }
    }
  }
  return best ? best.hit : null
}

/**
 * 一根线的两端。写成现算的联合而不是行内 `'from' | 'to'`：那条行内写法会让
 * repo-hygiene ⑥ 的锚定正则把 `export … end: 'from' | 'to'` 读成一条 `export … from '…'` 导入，
 * 量出一个叫 `|` 的假包名（实测红过一次，判据本身不该由调用方去绕）。
 */
const EDGE_ENDS = ['from', 'to'] as const
type CanvasEdgeEnd = (typeof EDGE_ENDS)[number]

/** 改一根线的某一端（另一端原样）—— 拖线端改接那一档的写口 */
export function setEdgeEnd(doc: CanvasDoc, id: string, end: CanvasEdgeEnd, target: EdgeEndRef): CanvasDoc {
  return {
    ...doc,
    edges: doc.edges.map((e) => {
      if (e.id !== id) return e
      return end === 'from'
        ? { ...e, fromNode: target.nodeId, fromSide: target.side }
        : { ...e, toNode: target.nodeId, toSide: target.side }
    }),
  }
}

/** 图坐标 → 屏幕（他那边原点 = 视口中心，`x = (gx + view.x) * zoom + w/2`） */
export function toScreen(gx: number, gy: number, v: Viewport, size: { width: number, height: number }): { x: number, y: number } {
  return { x: (gx + v.x) * v.zoom + size.width / 2, y: (gy + v.y) * v.zoom + size.height / 2 }
}
export function toWorld(sx: number, sy: number, v: Viewport, size: { width: number, height: number }): { x: number, y: number } {
  return { x: (sx - size.width / 2) / v.zoom - v.x, y: (sy - size.height / 2) / v.zoom - v.y }
}

/** 「缩放到适合」：把整张图框进视口（他右键菜单里那条 Zoom to fit） */
/**
 * 「适合」那一颗 —— 他的 `zoomToBbox` 逐字是：
 * `r = w/(1.1*bw)`、`o = h/(1.1*bh)`、`a = Math.clamp(Math.min(r,o), -4, 1)`、`tZoom = Math.log2(a)`。
 * 两条能落地的读法：**留 10% 的边**（那个 1.1），以及 **fit 从不放大到 100% 以上**（上界 1）。
 * 那个 `-4` 下界加在"比值"上，比值恒为正 ⇒ 实际咬不到，所以我们只对上界负责，下界交给 clampZoom。
 */
export function viewForBbox(b: Rect | null, size: { width: number, height: number }): Viewport {
  if (!b || !b.width || !b.height) return { zoom: 1, x: 0, y: 0 }
  const ratio = Math.min(size.width / (1.1 * b.width), size.height / (1.1 * b.height))
  return { zoom: clampZoom(Math.min(ratio, 1)), x: -(b.x + b.width / 2), y: -(b.y + b.height / 2) }
}

export function fitView(doc: CanvasDoc, size: { width: number, height: number }): Viewport {
  return viewForBbox(docBBox(doc), size)
}

/* ───────────────────────────── 小地图（导航概览） ───────────────────────────── */
/**
 * 小地图把整张图缩成一枚概览，并框出当前视口 —— 这是无限画布类应用（SoulLens「灵境」那种
 * 空间型画布）做长距离导航的标准配件：图一大，靠滚轮/拖拽找卡很累，概览里点一下瞬移过去。
 *
 * 判据只住这一处：投影比例、留白、视口框的换算都是纯几何；视图层（MiniMap.vue）只把 model 画出来、
 * 把点击回成一个世界坐标。两处分头算 = 下一次"概览里能点、画布那颗点不动"那类分裂（§0 硬规则）。
 *
 * 投影取**等比**（不拉伸）：world→map 用同一个 scale，内容在地图框里居中。
 * 没有节点时退化成"只框当前视口"，这样空板也有意义（至少看得到自己在哪）。
 * `draw` 卡（手绘笔迹）不画进概览 —— 概览要的是空间骨架，不是一根根线。
 */
export interface MiniMapNode {
  id: string
  type: CanvasNodeKind
  x: number
  y: number
  width: number
  height: number
  /** 已解析的填充色（未上色 = null，视图层回退到主题灰） */
  color: string | null
}
export interface MiniMapModel {
  /** 地图像素尺寸（与 <svg viewBox> 同值，渲染层按 CSS 缩放） */
  width: number
  height: number
  /** world→map 的等比缩放（px / world unit） */
  scale: number
  /** 留白后的世界区（框出的是这一块；概览内居中） */
  worldRect: Rect
  /** 当前视口（世界坐标）投影到地图坐标后的矩形 */
  viewRect: { x: number, y: number, width: number, height: number }
  nodes: MiniMapNode[]
}
export function minimapModel(
  doc: CanvasDoc, view: Viewport, size: { width: number, height: number },
  opts: { mmW?: number, mmH?: number, pad?: number } = {},
): MiniMapModel {
  const mmW = opts.mmW ?? 200
  const mmH = opts.mmH ?? 150
  const pad = opts.pad ?? 0.1 // 世界区四周留 10%
  const content = doc.nodes.filter((n) => n.type !== 'draw').map(nodeRect)
  // 当前视口覆盖的世界矩形（toWorld 两个对角）
  const tl = toWorld(0, 0, view, size)
  const br = toWorld(size.width, size.height, view, size)
  const viewWorld: Rect = { x: tl.x, y: tl.y, width: br.x - tl.x, height: br.y - tl.y }
  const worldRect = unionRect([...content, viewWorld]) ?? viewWorld
  const w = worldRect.width || 1
  const h = worldRect.height || 1
  // 等比缩放：把 worldRect 塞进地图，留 pad 边
  const sx = mmW / (w * (1 + 2 * pad))
  const sy = mmH / (h * (1 + 2 * pad))
  const scale = Math.min(sx, sy)
  const innerW = w * scale
  const innerH = h * scale
  const ox = (mmW - innerW) / 2
  const oy = (mmH - innerH) / 2
  const toMap = (gx: number, gy: number) => ({
    x: ox + (gx - worldRect.x) * scale,
    y: oy + (gy - worldRect.y) * scale,
  })
  const vp = toMap(viewWorld.x, viewWorld.y)
  return {
    width: mmW,
    height: mmH,
    scale,
    worldRect,
    viewRect: { x: vp.x, y: vp.y, width: viewWorld.width * scale, height: viewWorld.height * scale },
    nodes: doc.nodes
      .filter((n) => n.type !== 'draw')
      .map((n) => {
        const r = nodeRect(n)
        const p = toMap(r.x, r.y)
        return { id: n.id, type: n.type, x: p.x, y: p.y, width: r.width * scale, height: r.height * scale, color: resolveCanvasColor(n.color) }
      }),
  }
}

/** 小地图坐标 → 世界坐标（供点击/拖拽回投到视口中心；与 minimapModel 的投影严格互逆） */
export function minimapToWorld(m: MiniMapModel, mx: number, my: number): { x: number, y: number } {
  const innerW = m.worldRect.width * m.scale
  const innerH = m.worldRect.height * m.scale
  const ox = (m.width - innerW) / 2
  const oy = (m.height - innerH) / 2
  return { x: m.worldRect.x + (mx - ox) / m.scale, y: m.worldRect.y + (my - oy) / m.scale }
}

/** 让视口中心落到 (wx,wy)、缩放保持当前档（小地图点击 = 瞬移导航；与 toScreen 中心律一致） */
export function viewCenteredOn(wx: number, wy: number, zoom: number): Viewport {
  return { zoom, x: -wx, y: -wy }
}

/**
 * 线上那条 `actionFollowConnection`（图标 `lucide-corner-down-right`）：
 * 他那一句是 `fv(点, 起点锚) > fv(点, 终点锚) ? "to" : "from"` 再取**对面**那颗 ——
 * 也就是"从我手边这头，跳到线的那一头"，跳的是**离点击更远**的那个端点所属的卡。
 */
export function fartherEdgeEnd(
  click: { x: number, y: number }, fromPt: { x: number, y: number }, toPt: { x: number, y: number },
): CanvasEdgeEnd {
  const d = (p: { x: number, y: number }): number => Math.hypot(click.x - p.x, click.y - p.y)
  return d(fromPt) > d(toPt) ? 'from' : 'to'
}

/* ───────────────────────────── 操作（纯函数，回新 doc） ───────────────────────────── */

export function moveNodes(doc: CanvasDoc, ids: string[], dx: number, dy: number): CanvasDoc {
  const set = new Set(ids)
  return { ...doc, nodes: doc.nodes.map((n) => (set.has(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n)) }
}

export function resizeNode(doc: CanvasDoc, id: string, box: { x: number, y: number, width: number, height: number }): CanvasDoc {
  return {
    ...doc,
    nodes: doc.nodes.map((n) => n.id === id ? {
      ...n,
      x: box.x,
      y: box.y,
      width: Math.max(CANVAS_NODE_MIN, box.width),
      height: Math.max(CANVAS_NODE_MIN, box.height),
    } : n),
  }
}

/** 删卡**连带**删挂在它两端的线（留一条悬空的线就是画布上一道画不出来的伤） */
export function deleteNodes(doc: CanvasDoc, ids: string[]): CanvasDoc {
  const set = new Set(ids)
  return {
    nodes: doc.nodes.filter((n) => !set.has(n.id)),
    edges: doc.edges.filter((e) => !set.has(e.fromNode) && !set.has(e.toNode)),
  }
}

export function deleteEdges(doc: CanvasDoc, ids: string[]): CanvasDoc {
  const set = new Set(ids)
  return { ...doc, edges: doc.edges.filter((e) => !set.has(e.id)) }
}

/**
 * 把选中的卡包进一个新的 group。
 * 框 = 这些卡的并集往外撑 `CANVAS_GROUP_INSET`（他 `create-group` 那条就是并集 + 20），
 * 标题落 `label` 那一格（他 `createGroupNode` 里 `r || (r = labelUntitledGroup())` ⇒ **没给标题就带默认标题**，
 * 不是留空），并立刻 `focusLabel()` —— 那一步是界面侧的事（见 Board.vue 的 `editingLabelId`）。
 */
export function groupNodes(
  doc: CanvasDoc, ids: string[], groupId: string, color?: string, label?: string,
): { doc: CanvasDoc, group: CanvasNode } {
  const set = new Set(ids)
  const picked = doc.nodes.filter((n) => set.has(n.id) && n.type !== 'group')
  const box = unionRect(picked.map(nodeRect)) || { x: 0, y: 0, width: 400, height: 400 }
  const group: CanvasNode = {
    id: groupId, type: 'group',
    x: box.x - CANVAS_GROUP_INSET, y: box.y - CANVAS_GROUP_INSET,
    width: box.width + CANVAS_GROUP_INSET * 2, height: box.height + CANVAS_GROUP_INSET * 2,
    label: (label || '').trim() || CANVAS_UNTITLED_GROUP_LABEL,
    ...(color ? { color } : {}),
  }
  // group 排在被包的卡**前面**：数组序 = z 序，组必须在底下
  return { doc: { nodes: [group, ...doc.nodes], edges: doc.edges }, group }
}

/** 组的标题（只有 `label` 这一格 —— 文本卡的 `text` 不是它的出处） */
export function groupTitleOf(n: CanvasNode): string {
  return n.type === 'group' ? String(n.label ?? '') : ''
}

/**
 * 卡片上方那行名字的文案（现读参照物 `TFile.getShortName`：
 * `"md" === this.extension ? this.basename : this.name`）——
 * md 笔记去掉扩展名，别的（图片、pdf…）留全名；路径只取最后一段。
 */
export function canvasFileShortName(file: string | undefined | null): string {
  let s = String(file || '').trim()
  while (s.endsWith('/')) s = s.slice(0, -1)
  if (!s) return ''
  const name = s.split('/').pop() || s
  return name.toLowerCase().endsWith('.md') ? name.slice(0, -3) : name
}

/**
 * 一张文件卡那一格（**库内路径**，`folder/名.ext`）拆成寻址那两格。
 * 为什么要有这一处：全仓的身份律是「名字 + 目录」（清单 / 阅读 / 写口 / 检索四条口同一份判据，
 * 库里 18 组同名档就是它的来由），而白板从前在两处各自处理这一格 —— 读正文那处拆对了，
 * 取图片那处把**整串当档名**发给口（子目录里的图永远取不到），打开那处又只取最后一段、
 * **把目录丢掉**（同名两篇就打开另一夹那一篇）。拆法只在这一处，三处共读。
 */
export function canvasFileParts(file: string | undefined | null): { name: string; folder: string } {
  let s = String(file || '').trim()
  while (s.endsWith('/')) s = s.slice(0, -1)
  if (!s) return { name: '', folder: '' }
  const i = s.lastIndexOf('/')
  return i < 0 ? { name: s, folder: '' } : { name: s.slice(i + 1), folder: s.slice(0, i) }
}

/** 反方向：名字 + 目录拼成卡上那一格（拼法只在这一处；库根那一篇不带前导斜杠） */
export function canvasFilePathOf(name: string, folder = ''): string {
  const n = String(name || '').trim()
  const f = String(folder || '').trim().replace(/^\/+|\/+$/g, '')
  return f && n ? `${f}/${n}` : n
}

/**
 * 文件卡里挂哪一件（图 / 视频 / 音频 / pdf / 其余按笔记嵌）。
 * 类名与形状照参照物：现读 app.js 偏移 2383433 那一段按扩展名分派
 * `audio-embed` / `media-embed`+`video-embed` / `pdf-embed`（pdf 那一枚是 `createEl("iframe")` 且
 * `width/height:100%`），而 `.external-embed` 的几何在 app.css 偏移 353422（600×350、max-width:100%）。
 * ⚠ 扩展名这一份名单是**我们自己的**：他那几组在压缩代码里是 `ub`/`hb` 这类变量，
 * 没读出字面量 ⇒ 不假装是抄他的（读不到就说读不到，见 §1.6）。
 */
export type CanvasFileKind = 'image' | 'video' | 'audio' | 'pdf' | 'excalidraw' | 'canvas' | 'note'
const extRe = (list: readonly string[]): RegExp => new RegExp(`\\.(${list.join('|')})$`, 'i')
const CANVAS_FILE_EXT: Array<[Exclude<CanvasFileKind, 'note'>, RegExp]> = [
  ['image', extRe(KB_ASSET_EXT_BY_KIND.image)],
  ['video', extRe(KB_ASSET_EXT_BY_KIND.video)],
  ['audio', extRe(KB_ASSET_EXT_BY_KIND.audio)],
  ['pdf', extRe(KB_ASSET_EXT_BY_KIND.pdf)],
  // Excalidraw 那一份有两型写法：`Drawing ….excalidraw.md`（Obsidian 插件默认）与 `….excalidraw`（纯 JSON）。
  // 必须排在这几条**之后**没问题，但一定要在 note 兜底之前 —— 否则 `.excalidraw.md` 被当普通笔记，
  // 卡上就会摆出一坨 base64（那是 LZString 压过的画板数据，不是给人读的字）。
  ['excalidraw', /\.excalidraw(\.md)?$/i],
  // 另一张画板文件（.canvas 就是我们自己写出去的那一型）。落到 note 兜底会被当 markdown 渲染 ⇒
  // 卡上摊出一整坨 JSON —— 与上一条 base64 是同一类"把数据当内容"。
  ['canvas', /\.canvas$/i],
]

/**
 * Excalidraw 那份文件里**读得出的那一段**：`## Text Elements` 下的几行字。
 * 形状是盘上现读的（`F:\Obsidian\小说创作\Excalidraw\Drawing 2026-10-17 09.29.28.excalidraw.md`）：
 *   头块 → `==⚠ Switch to EXCALIDRAW VIEW …==` → `# Excalidraw Data` → `## Text Elements` → 每行文字
 *   后面跟着插件自己写的块锚 ` ^id` → `%%` → `## Drawing` → 一个 ```compressed-json` 块。
 * 这一条**只管那几行字**。笔迹那一头另有出口：`node-packages/canvas-board/excalidraw-ink.ts` 的 `excalidrawInkPreview`
 * （2026-10-18 把 LZString 解压那一格补上了 —— 这一句原先写的是"这一屏没有口子"，已经不成立，订正在这儿）。
 * 也不把 base64 摊到卡上（那是数据不是内容）。所以这几行说的仍是"这张画板里写了这些字"，一句不多。
 */
export function excalidrawTextLines(raw: string): string[] {
  const s = String(raw || '')
  const head = '## Text Elements'
  const at = s.indexOf(head)
  if (at < 0) return []
  const rest = s.slice(at + head.length)
  // 收尾的两个边界：`%%`（Drawing 那段在它后面）与下一个二级标题，谁先来用谁
  const stop = rest.search(/\r?\n%%|\r?\n##\s/)
  const body = stop < 0 ? rest : rest.slice(0, stop)
  return body.split(/\r?\n/).map((l) => l.replace(/\s+\^[\w-]+\s*$/, '').trim()).filter(Boolean)
}
export function canvasFileKind(file: string | undefined | null): CanvasFileKind {
  const s = String(file || '')
  for (const [k, re] of CANVAS_FILE_EXT) if (re.test(s)) return k
  return 'note'
}

/**
 * 双击**右侧**把手 = 把卡收窄到「内容刚好放得下」的最窄宽度。判据一处（板只管量与落），
 * 形状照参照物 app.js 偏移 3291877 那段：① 内容层压成 1px 高，量**不受宽度约束的全高** `needed`；
 * ② 在 `[下限, 现宽]` 二分 10 轮（改到中间档量内容高度，比 `needed` 高 = 太窄 ⇒ 往上走，区间 <1 收手）；
 * ③ 收手后**再量一次**：最窄仍放不下 ⇒ 整条回退原宽。为什么不能量 `scrollWidth`：内容是会换行的块，
 * scrollWidth 拿到的就是卡片自己的宽度 ⇒ 双击几乎不改（改前正是这样，这条是要补的真偏差）。
 * `measure` 允许异步（板改宽要等一帧），返回 Promise 时 await；纯判据留这里 ⇒ jsdom 拿假量函数逐钉。
 */
export async function fitWidthToContent(o: {
  measure: (width: number) => number | Promise<number>, neededHeight: number, startWidth: number, minWidth?: number, iterations?: number,
}): Promise<number> {
  const min = Math.max(1, Number(o.minWidth ?? CANVAS_NODE_MIN))
  const start = Math.max(min, Math.round(Number(o.startWidth) || min))
  const limit = Number.isFinite(o.neededHeight) && o.neededHeight > 0 ? o.neededHeight : 0
  if (!limit) return start
  let lo = min
  let hi = start
  // 他那两句收口条件一起搬：**最多 10 轮**（`for(o=0;o<10;o++)`）与**区间收到 1 以内就 break**（`p-h<1)break`）
  for (let i = 0; i < (Number.isFinite(o.iterations as number) ? Math.max(1, Math.floor(o.iterations as number)) : 10); i++) {
    const mid = Math.round((lo + hi) / 2)
    if (hi - lo < 1) break
    if (await o.measure(mid) > limit) lo = mid
    else hi = mid
  }
  const fitted = Math.max(min, Math.round(hi))
  return (await o.measure(fitted)) > limit ? start : fitted
}

/**
 * 一张画板文件里**读得出的东西**：卡数、线数，以及那几张文字卡的正文（最多 4 张，每张折成一行）。
 * 判据吃 parseCanvas 那一份（同一处定义，§0 硬规则 2）—— 读不出合法 JSON 就是 0 张卡，
 * 卡那边跟着说一句"读不出内容"，不硬凑一张看着齐全的表（§1.6）。
 * 与参照物不同的一处（写在账上）：他把另一张 .canvas **嵌成一块子画板**；我们这一屏不做嵌套，
 * 只给这份文件自己的读数 —— 摆读数不骗人，摆一块点不动的子画板才骗人。
 */
export function canvasFileSummary(raw: string): { nodes: number, edges: number, texts: string[] } {
  const parsed = parseCanvas(String(raw || ''))
  const nodes = parsed.doc.nodes
  if (!nodes.length) return { nodes: 0, edges: 0, texts: [] }
  const texts = nodes
    .filter((n) => n.type === 'text')
    .slice(0, 4)
    .map((n) => String(n.text || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  return { nodes: nodes.length, edges: parsed.doc.edges.length, texts }
}

/** 改组的标题：给空 = 清掉这一格（他那枚标签 `n.toggle(!!i)`：空标题整枚不显示） */
export function setNodeLabel(doc: CanvasDoc, ids: string[], label: string): CanvasDoc {
  const set = new Set(ids)
  const text = label.trim()
  return {
    ...doc,
    nodes: doc.nodes.map((n) => {
      if (!set.has(n.id)) return n
      const next = { ...n }
      if (text) next.label = text
      else delete next.label
      return next
    }),
  }
}

/** 上色：`"1".."6"` 或 hex；传空 = 取消上色（回到主题那档灰） */
export function setNodeColor(doc: CanvasDoc, ids: string[], color: string | null): CanvasDoc {
  const set = new Set(ids)
  return {
    ...doc,
    nodes: doc.nodes.map((n) => {
      if (!set.has(n.id)) return n
      const next = { ...n }
      if (color) next.color = color
      else delete next.color
      return next
    }),
  }
}

/**
 * 改网址卡的那一条地址（链接卡建错了不必删了重建）。
 * 只认 `type: 'link'` 那一型：给文本卡或文件卡传地址会被整条忽略 ——
 * 不"顺手也写进去"，因为 jsoncanvas 里 `url` 只对链接卡有意义，写错那颗就是造一份对方读不懂的档。
 * 空串 = 把这一格整条摘掉（不是留一个 `url: ""`），卡上于是回"(没填地址)"那一档。
 */
export function setNodeUrl(doc: CanvasDoc, id: string, url: string): CanvasDoc {
  const s = String(url || '').trim()
  return {
    ...doc,
    nodes: doc.nodes.map((n) => {
      if (n.id !== id || n.type !== 'link') return n
      const next = { ...n }
      if (s) next.url = s
      else delete next.url
      return next
    }),
  }
}

/** 置顶/置底：数组序就是 z 序，所以"移到最前"= 移到数组末尾 */
export function raiseNode(doc: CanvasDoc, id: string): CanvasDoc {
  const i = doc.nodes.findIndex((n) => n.id === id)
  if (i < 0 || i === doc.nodes.length - 1) return doc
  const nodes = doc.nodes.slice()
  const [n] = nodes.splice(i, 1)
  nodes.push(n)
  return { ...doc, nodes }
}

/**
 * 置底 = 移到数组开头（与 `raiseNode` 对称）。
 * 这条从前只写在上面那句注释里、函数其实没有 ⇒ 他那一条 `actionLayer` 两头我们只兑现了一头，
 * 卡上要是摆出「置底」那一枚就是假开关（§1.6），所以连菜单一起补，两头都有才算对上那一条。
 */
export function lowerNode(doc: CanvasDoc, id: string): CanvasDoc {
  const i = doc.nodes.findIndex((n) => n.id === id)
  if (i <= 0) return doc
  const nodes = doc.nodes.slice()
  const [n] = nodes.splice(i, 1)
  nodes.unshift(n)
  return { ...doc, nodes }
}

/**
 * 颜色解析：jsoncanvas 允许 "1".."6" 或 #rrggbb。
 * 六枚走 CSS 变量（主题说了算，与 Obsidian 同一档），hex 原样，别的回 null（调用侧按没上色画）。
 */
export function resolveCanvasColor(color: string | undefined | null): string | null {
  if (!color) return null
  const s = String(color).trim()
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    const [r, g, b] = [s[1], s[2], s[3]]
    return `#${r}${r}${g}${g}${b}${b}`
  }
  const n = Number(s)
  if (Number.isInteger(n) && n >= 1 && n <= 6) return `var(--canvas-color-${n})`
  return null
}

/**
 * 把一枚颜色折成 rgb 三分量。参照物那边是 `jb`（hex / rgb() / hsl() 一大族都认）；
 * 这里只接他前景判据真吃得到的那两种写法，认不到就回 null —— 他那一段是
 * `s && (Ub(s) ? … : …)`，**解析不到就不加档**，不是猜一个。
 */
export function canvasColorRgb(color: string): { r: number, g: number, b: number } | null {
  const s = String(color).trim()
  if (s.startsWith('#')) {
    const hex = resolveCanvasColor(s)
    if (!hex || !hex.startsWith('#')) return null
    const v = hex.slice(1)
    return { r: parseInt(v.slice(0, 2), 16), g: parseInt(v.slice(2, 4), 16), b: parseInt(v.slice(4, 6), 16) }
  }
  if (s.startsWith('rgb')) {
    const open = s.indexOf('('), close = s.lastIndexOf(')')
    if (open < 0 || close <= open) return null
    const parts = s.slice(open + 1, close).split(',').map((p) => Number(String(p).trim()))
    if (parts.length < 3 || parts.some((p) => !Number.isFinite(p))) return null
    return { r: parts[0], g: parts[1], b: parts[2] }
  }
  return null
}

/** 他的亮度判据本体（`Ub`：整数加权和 / 1000，不是 HSL 的 L，也不是感知亮度公式） */
export function canvasColorLuma(color: string): number | null {
  const c = canvasColorRgb(color)
  if (!c) return null
  return (299 * c.r + 587 * c.g + 114 * c.b) / 1000
}

/**
 * 组标题那一枚该配深字还是浅字（现读参照物 group render 那一段：
 * `Ub(s) ? addClass("mod-foreground-dark") : addClass("mod-foreground-light")`）。
 * ⚠ 入参必须是**已经折成字面量**的颜色：他那一步读的是元素上的计算值
 * （`getCssPropertyValue("--canvas-color-" + r)`），所以 `"1".."6"` 那六档由调用侧先算好再传。
 */
export function groupLabelForegroundClass(resolvedColor: string | null | undefined): string | null {
  if (!resolvedColor) return null
  const luma = canvasColorLuma(resolvedColor)
  if (luma === null) return null
  return luma >= CANVAS_LABEL_LUMA_MIN ? 'mod-foreground-dark' : 'mod-foreground-light'
}

/** 快照（撤销用）：整份 doc 的浅拷贝 —— 白板一份文档就几百个对象，别为它发明增量 diff */
export function snapshot(doc: CanvasDoc): string {
  return serializeCanvas(doc)
}
export function restore(snap: string): CanvasDoc {
  return parseCanvas(snap).doc
}

/* ───────────────────────────── 虚拟化（性能那一半） ─────────────────────────────
 * 他 `virtualize` 那一段现读 app.js（偏移 3977xxx）：视野外的卡**根本不在 DOM 里**，
 * 新进入视野的每帧最多挂 10 颗，形成一条自续的坡道。这是我们这一版此前完全缺的一档：
 * 满图几十上百张卡时我们每帧都全量渲染，而他只渲染视野内 + 每帧补 10 颗。
 */

/** 每帧新挂载的预算（他那句 `u<10`） */
export const CANVAS_ATTACH_BUDGET = 10

/**
 * 一帧该挂哪些、该摘哪些。四条都照他原文：
 *  · **上一帧就挂着的继续挂、不吃预算**（`last.has(id) ? 继续 : …`）⇒ 平移时不会把整屏重挂一遍；
 *  · **新进入视野的每帧最多 `budget` 颗**，这一帧排不下的从"保住"名单里剔掉，下一帧再来；
 *  · `keepExtra` 是他那句 `1 === selection.size && 是卡` —— 只选了一颗时，就算它在视野外也保住
 *    （否则选中框会凭空消失）；我们把"正在编辑的那颗"也并进这一档（看不见却还在编辑是更坏的形状）；
 *  · 摘掉分两趟（他 `preDetach` 全跑完才 `detach`），让布局只重排一次。
 * `more` = 这一帧用到了预算 ⇒ 还要再来一帧（他那句 `u > 0 && this.requestFrame()`）。
 */
export function virtualizeStep(
  last: Set<string>, visible: string[], keepExtra: string[] = [], budget: number = CANVAS_ATTACH_BUDGET,
): { keep: Set<string>, drop: string[], more: boolean } {
  const keep = new Set(visible)
  let used = 0
  for (const id of visible) {
    if (last.has(id)) continue
    if (used < budget) { used++; continue }
    keep.delete(id)
  }
  for (const id of keepExtra) keep.add(id)
  const drop: string[] = []
  for (const id of last) if (!keep.has(id)) drop.push(id)
  return { keep, drop, more: used > 0 }
}
