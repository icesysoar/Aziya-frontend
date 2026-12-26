/**
 * node-comments.ts — 画布「注释」的唯一形状与判据（零依赖叶子，前端 / 渲染层 / mock 后端共读）
 * ============================================================================
 * 一条事实一处定义：注释（comment）= 画布上一块带文字的矩形卡片，与分组（groups）并列存放。
 * 它不是节点 —— 不进 cook、不可连线、不参与分组归属，所以不能塞进 nodes：否则引擎、类型注册、
 * 包解析都会遇到一颗没有执行器的「节点」。也不是分组 —— 分组框住节点、有标题条/成员计数，
 * 注释只承载一段自由文本。
 *
 * 浏览器安全：只依赖 core-num（零依赖），Node 侧与 vitest/jsdom 都能直读。
 */
import { num } from './core-num.ts'

export interface NodeComment {
  id: string
  text: string
  x: number
  y: number
  width: number
  height: number
  /** Houdini organize.txt 便签字号档：small / normal / large / xlarge */
  fontSize?: 'small' | 'normal' | 'large' | 'xlarge'
  /** 便签底色（空串或 transparent = Hide background 无底大字标签） */
  bgColor?: string
  /** 便签字色 */
  fgColor?: string
  /** 便签最小化（只留标题条，+ 还原） */
  minimized?: boolean
}
export type CommentFontSize = 'small' | 'normal' | 'large' | 'xlarge'
export const COMMENT_FONT_SIZES: readonly CommentFontSize[] = ['small', 'normal', 'large', 'xlarge']
export const COMMENT_FONT_PX: Readonly<Record<CommentFontSize, number>> = { small: 11, normal: 13, large: 18, xlarge: 24 }

/** 新建注释的默认尺寸（与「添加图」空框同一档 240×120，落笔就是一块可读的便签） */
export const COMMENT_DEFAULT_W = 240
export const COMMENT_DEFAULT_H = 120
/** 缩放把手夹紧的最小尺寸（再小就看不到两个字、抓不住把手） */
export const COMMENT_MIN_W = 120
export const COMMENT_MIN_H = 60
/** 文本上限：防一份文档被注释撑爆（超出截断而不是拒绝整条） */
export const COMMENT_MAX_TEXT = 4000

/** 尺寸夹紧：一处判据，归一化/创建/拖拽缩放共用；非正数视为无效回默认档，正数夹到最小档 */
export function clampCommentSize(width: unknown, height: unknown): { width: number; height: number } {
  const w = num(width, COMMENT_DEFAULT_W)
  const h = num(height, COMMENT_DEFAULT_H)
  return {
    width: w > 0 ? Math.max(COMMENT_MIN_W, w) : COMMENT_DEFAULT_W,
    height: h > 0 ? Math.max(COMMENT_MIN_H, h) : COMMENT_DEFAULT_H,
  }
}

/** 新建一条注释（文本超长截断；坐标缺省归 0；尺寸缺省落默认档） */
export function makeComment(
  id: string,
  text: string,
  box: { x?: unknown; y?: unknown; width?: unknown; height?: unknown } = {},
): NodeComment {
  const size = clampCommentSize(box.width, box.height)
  return {
    id: String(id),
    text: typeof text === 'string' ? text.slice(0, COMMENT_MAX_TEXT) : '',
    x: num(box.x, 0),
    y: num(box.y, 0),
    width: size.width,
    height: size.height,
    fontSize: 'normal',
    minimized: false,
  }
}

/** 屏幕矩形（client 坐标），用于求「可见画布」与侧栏的交集 */
export interface CanvasRectBox {
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * 新建便签的落点夹紧（Shift+P）：Houdini 按鼠标位置放便签，但 Aziya 右侧参数栏会盖住画布右段；
 * 若鼠标落在右栏上方，卡片整张藏到侧栏底下，用户看不到也点不到（真机右键菜单/最小化都失效）。
 * 这里只约束「新建那一刻」的落点，不改动用户后续拖动：把可见画布（画布矩形 ∩ 未被侧栏覆盖的矩形）
 * 反算成世界坐标，再把整张卡片（含标题条与留白）夹进可见区；可见区比卡片还窄时退回左上留白。
 */
export function clampCommentAnchorToVisible(
  anchor: { x?: unknown; y?: unknown } | null | undefined,
  vp: { x?: unknown; y?: unknown; zoom?: unknown } | null | undefined,
  flowRect: CanvasRectBox | null | undefined,
  visibleRect?: CanvasRectBox | null,
  card: { width?: unknown; height?: unknown } = {},
): { x: number; y: number } {
  const zoomRaw = num(vp?.zoom, 1)
  const zoom = zoomRaw > 0 ? zoomRaw : 1
  const vx = num(vp?.x, 0)
  const vy = num(vp?.y, 0)
  const fr = flowRect || { left: 0, top: 0, right: 0, bottom: 0 }
  const vr = visibleRect || fr
  const left = Math.max(fr.left, vr.left)
  const top = Math.max(fr.top, vr.top)
  const right = Math.min(fr.right, vr.right)
  const bottom = Math.min(fr.bottom, vr.bottom)
  const w = num(card.width, COMMENT_DEFAULT_W)
  const h = num(card.height, COMMENT_DEFAULT_H)
  const margin = 12
  const minX = (left - fr.left - vx) / zoom + margin
  const minY = (top - fr.top - vy) / zoom + margin
  const maxX = Math.max(minX, (right - fr.left - vx) / zoom - w - margin)
  const maxY = Math.max(minY, (bottom - fr.top - vy) / zoom - h - margin)
  return {
    x: Math.min(Math.max(num(anchor?.x, minX), minX), maxX),
    y: Math.min(Math.max(num(anchor?.y, minY), minY), maxY),
  }
}

/**
 * 归一化一份「注释」数据（盘上文档、服务端响应、导入文件都先过这里）。
 * 坏条目**跳过**而不是猜一个默认值（与 normalizeWorkflowGroups 同一条口径）：
 * 一条连 id 都说不清的注释，画出来就是一块没人认领的卡片。
 * 空文本合法（用户刚添加、还没来得及写）；重复 id 保留第一条。
 */
export function normalizeWorkflowComments(raw: unknown): NodeComment[] {
  if (!Array.isArray(raw)) return []
  const out: NodeComment[] = []
  const seen = new Set<string>()
  for (const c of raw) {
    if (!c || typeof c !== 'object') continue
    const id = typeof (c as any).id === 'string' ? (c as any).id.trim() : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    const size = clampCommentSize((c as any).width, (c as any).height)
    const text = typeof (c as any).text === 'string' ? (c as any).text.slice(0, COMMENT_MAX_TEXT) : ''
    const fontSizeRaw = (c as any).fontSize
    const fontSize = COMMENT_FONT_SIZES.includes(fontSizeRaw) ? fontSizeRaw : undefined
    const bgColor = typeof (c as any).bgColor === 'string' ? (c as any).bgColor : undefined
    const fgColor = typeof (c as any).fgColor === 'string' ? (c as any).fgColor : undefined
    out.push({
      id,
      text,
      x: num((c as any).x, 0),
      y: num((c as any).y, 0),
      width: size.width,
      height: size.height,
      ...(fontSize ? { fontSize } : {}),
      ...(bgColor !== undefined ? { bgColor } : {}),
      ...(fgColor !== undefined ? { fgColor } : {}),
      minimized: (c as any).minimized === true,
    })
  }
  return out
}
