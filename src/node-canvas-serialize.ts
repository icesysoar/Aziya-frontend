// canvas-serialize.ts — 画布剪贴板序列化纯函数 (platform-02-7 / W7.3 抽取)
// ============================================================================
// 职责：把 CanvasPanel 里 copySelection / pasteClipboard 的纯数据变换抽为无副作用函数，
//       便于单测与复用。只搬数据形状，不改行为。
//   - serializeClipboardNodes  选中节点 → 剪贴板项（深拷贝 data，剥离响应式代理）
//   - buildPastedNode          剪贴板项 → 新粘贴节点（显式落点优先，否则 30px/次 级联）
//   - anchorPastedPositions    整团剪贴板项 → 各自该落的绝对坐标（团块中心对锚点）
// ============================================================================

export interface SerializableNode {
  type: string
  data?: object
  position?: { x: number; y: number }
}

export interface ClipboardItem {
  type: string
  data: object
  position: { x: number; y: number }
}

export interface PastedNode extends ClipboardItem {
  id: string
  selected: boolean
}

/**
 * 选中节点序列化为剪贴板项（深拷贝 data 与 position）。
 */
export function serializeClipboardNodes(nodes?: SerializableNode[] | null): ClipboardItem[] {
  return (nodes || []).map((n) => ({
    type: n.type,
    data: JSON.parse(JSON.stringify(n.data || {})),
    position: { x: n.position?.x || 0, y: n.position?.y || 0 },
  }))
}

/**
 * 由剪贴板项构造一个新粘贴节点。
 * @param offsetMult 粘贴次数倍率（每次 +30px；仅在给了级联落点时用）
 * @param makeId 节点 id 生成器（默认 时间戳+随机，便于测试注入）
 * @param absolutePosition 显式落点（跟随鼠标那一条路）；给了它就不再加 30px 级联
 */
export function buildPastedNode(
  item?: SerializableNode | null,
  offsetMult = 1,
  makeId?: (type: string) => string,
  absolutePosition?: { x: number; y: number } | null,
): PastedNode {
  const type = item?.type || 'node'
  const id = makeId
    ? makeId(type)
    : `${type}_${Date.now()}_${Math.floor(Math.random() * 1000)}`
  return {
    id,
    type,
    position: absolutePosition
      ? { x: absolutePosition.x, y: absolutePosition.y }
      : {
          x: (item?.position?.x || 0) + 30 * offsetMult,
          y: (item?.position?.y || 0) + 30 * offsetMult,
        },
    data: JSON.parse(JSON.stringify(item?.data ?? {})),
    selected: true,
  }
}

/**
 * 把剪贴板里这一**团**对到锚点上，返回每项该落的绝对坐标（保持团内相对形状）。
 *
 * 为什么锚的是**团块中心**而不是左上角：用户要的是「在鼠标那个位置落下」，光标指着的那一处
 * 应该是这一团的中间；把左上角对到光标上，粘出来的东西整体往右下跑一截，看起来就是没跟住。
 * 单颗时 min === max ⇒ 中心即它自己的 position ⇒ 等价于「左上角落在光标」——剪贴板项只带
 * position 不带实测宽高（宽高是渲染期才有的数），所以这里刻意不猜尺寸，也不另造一份宽高真相。
 *
 * @returns 与 items 等长的坐标数组；无锚点（键盘之外进来的、鼠标位置还不知道）回 null
 *          ⇒ 调用方退回 30px 级联，不去假装知道鼠标在哪
 */
export function anchorPastedPositions(
  items?: ClipboardItem[] | null,
  anchor?: { x: number; y: number } | null,
): Array<{ x: number; y: number }> | null {
  if (!anchor || !items || items.length === 0) return null
  const xs = items.map((i) => i.position?.x || 0)
  const ys = items.map((i) => i.position?.y || 0)
  const midX = (Math.min(...xs) + Math.max(...xs)) / 2
  const midY = (Math.min(...ys) + Math.max(...ys)) / 2
  return items.map((i) => ({
    x: anchor.x + ((i.position?.x || 0) - midX),
    y: anchor.y + ((i.position?.y || 0) - midY),
  }))
}
