// 数据源三份，都是本机 Houdini 21.0.440 的原文，改数值请回抄原值：$HFS/houdini/config/NodeShapes/rect.json       轮廓点 / 图标区 / 端口锚点；$HFS/houdini/config/NodeShapeFlags/sop.json    旗标语义（bypass / lock / template / display）；$HFS/houdini/config/NodeGraphDark.inc          旗标配色（GraphBypassFlag 等）；落点理由：纯数据 + 纯函数，无 Vue 无 DOM（CLAUDE.md §1 的「前端工具函数」格）；视觉那一半（底色、字号、旗标位置）在 CSS，本文件只给「形状与语义」，不写颜色

/** rect.json 的 12 点轮廓，x 归一化 0..1，y 已按板高原点 0.3 归一化到 0..1。 */
const RECT_OUTLINE: ReadonlyArray<readonly [number, number]> = [
  [0, 0.867], [0.0121, 0.961], [0.0406, 1], [0.96, 1], [0.9869, 0.964], [1, 0.867],
  [1, 0.133], [0.9879, 0.039], [0.9594, 0], [0.04, 0], [0.0131, 0.036], [0, 0.133],
]

/* 圆角占板高的比例 = 轮廓左边那条起弧点 (0, 0.133) 到板边的纵向跨度；从轮廓现算，不另抄一个 0.04/0.3 —— 轮廓改了比例自己跟着改 */
const CORNER_RATIO = Math.min(...RECT_OUTLINE.filter(([x]) => x === 0).map(([, y]) => y))

/* 板高 → 圆角像素。CSS 侧 `--an-tile-radius` 必须等于 `tileRadiusPx(--an-tile-h)`：两边分叉（改了板高忘改圆角）就不再是 rect.json 那颗圆角；这条由 `src/tests/unit/node-tile.test.ts` 钉着 */
export function tileRadiusPx(height: number): number {
  const h = Number(height)
  if (!Number.isFinite(h) || h <= 0) return 0
  return Math.round(h * CORNER_RATIO)
}

/* 旗标 id：语义抄 NodeShapeFlags/sop.json 的 0..3 槽位；frozen 走槽 1 的**第二旗**（软锁）；⚠ 运行结果态（done / error）**不是 Houdini 旗标** —— 原文四槽里没有这两支；（2026-11-29 用户裁定「Houdini 没有这个东西」），所以它们不再上牌；改由 `.alpha-node--done / --error` 的板缘环表达；错因留在瓦片 title 上 */
export type NodeFlagId = 'bypass' | 'lock' | 'template' | 'selectableTemplate' | 'display' | 'render' | 'frozen'

/** 旗标顺序 = Houdini 槽位顺序（0 bypass / 1 lock + 软锁 / 2 template / 3 display）。 */
const FLAG_ORDER: NodeFlagId[] = ['bypass', 'lock', 'frozen', 'template', 'selectableTemplate', 'display', 'render']

export interface NodeFlagState {
  /** 忽略（引擎跳过这颗）— Houdini bypass flag */
  bypassed?: boolean
  /** 静音（别人那张图的 mode:4）— 语义同 template：在图上但不参与计算 */
  muted?: boolean
  /** 运行锁 — Houdini lock flag */
  locked?: boolean
  /** Houdini 式冻结：上一轮结果已定在节点上（data.frozen） */
  frozen?: boolean
  /* 输出节点（Houdini display flag：网络里「看这一颗的输出」）；2026-11-29 起是**可保存的状态**（data.display），不再是「跑一下」这个瞬时动作 ——；用户原话「这些都是假功能，按下去没有实际效果」：跑一下屏上什么都不留，读起来就是没反应；现在的落点：整格填蓝 + 停在这颗节点（见 useWorkflowRunner.onRun 的默认 targetIds） */
  display?: boolean
  /** Houdini render flag（独立于 display；GraphRenderFlag） */
  render?: boolean
  /** Houdini selectable template flag（sop 槽 2 副旗 f；GraphSelectableTemplateFlag） */
  selectableTemplate?: boolean
  /** 运行态：idle / running / done / error */
  status?: string
}

/* 状态 → 该亮哪几面旗。颜色与位置归 CSS 的 `--an-flag-*`：NodeGraphDark.inc 是配色唯一真相源，JS 不抄第二份；只在**牌上四槽**里有位置的状态才会出现在这里（Houdini 原文没有 done / error 旗） */
export function nodeFlagsFor(state?: NodeFlagState | null): NodeFlagId[] {
  const s = state || {}
  const on = new Set<NodeFlagId>()
  if (s.bypassed) on.add('bypass')
  if (s.locked) on.add('lock')
  if (s.muted) on.add('template')
  if (s.frozen) on.add('frozen')
  // 槽 3 = display。两个来源：用户自己标的输出节点（data.display），或引擎正在跑这一颗；后者是「临时亮起」，前者是「我就要看它的输出」—— 同一格，同一支旗（sop.json 槽 3）
  if (s.display || s.status === 'running') on.add('display')
  if (s.render) on.add('render')
  if (s.selectableTemplate) on.add('selectableTemplate')
  return FLAG_ORDER.filter((id) => on.has(id))
}

// ── 5 块切板（rect.json 的 `flags` 四块 + 中间身份区）────────────────────────；Houdini 的节点牌不是一块圆角卡片：左右各两块**斜切**旗标块、中间一块留给图标与名字；下面四组多边形抄自 `NodeShapes/rect.json` 的 `flags.0..3`，只把 y 翻成「0 = 顶」；（原文 y 自下而上量到 0.3，这里除以 0.3 再取 1-y，故与 CSS/SVG 的坐标系同向）；⚠ 斜切是真斜切：分隔线从 (0.1108, 底) 走到 (0.1492, 顶)，横移 3.84% —— 屏幕上呈「/」
const FLAG_POLYGONS_RAW: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  // 槽 0（bypass）：左侧圆头 + 第一块
  [[0.1108, 0], [0.04, 0], [0.0131, 0.0107], [0, 0.04], [0, 0.26], [0.0121, 0.2884], [0.0406, 0.3], [0.1492, 0.3]],
  // 槽 1（lock / soft-lock）：左二块
  [[0.2519, 0], [0.1108, 0], [0.1492, 0.3], [0.2894, 0.3]],
  // 槽 2（template）：右二块
  [[0.8508, 0], [0.7108, 0], [0.7492, 0.3], [0.8892, 0.3]],
  // 槽 3（display / render）：右侧圆尾 + 第四块
  [[0.9869, 0.2893], [1, 0.26], [1, 0.04], [0.9879, 0.0116], [0.9594, 0], [0.8508, 0], [0.8892, 0.3], [0.96, 0.3]],
]

/** 同一份多边形，y 已翻成「0 = 顶」，可直接喂 `viewBox="0 0 1 1"` + `preserveAspectRatio="none"`。 */
export const NODE_FLAG_POLYGONS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> =
  FLAG_POLYGONS_RAW.map((poly) => poly.map(([x, y]) => [x, Number((1 - y / 0.3).toFixed(6))] as const))

// 4 条分割线 = rect.json 里每块自带的 `edge`（两个端点，y 自下而上量到 0.3）；⚠ 5 块要有 **4** 条线，只画外侧那一对只会看起来断成 3 段 —— 我第一版就只画了 2 条；四条依次是：0|1 @0.1108↗0.1492、1|中 @0.2519↗0.2894、中|2 @0.7108↗0.7492、2|3 @0.8508↗0.8892；四个都向右偏 3.84%，所以屏上四条都是同向的「/」—— 中间那块是**平行四边形**，不是梯形
const FLAG_EDGES_RAW: ReadonlyArray<readonly [readonly [number, number], readonly [number, number]]> = [
  [[0.1492, 0.3], [0.1108, 0]],   // flags.0.edge
  [[0.2894, 0.3], [0.2519, 0]],   // flags.1.edge
  [[0.7108, 0], [0.7492, 0.3]],   // flags.2.edge
  [[0.8508, 0], [0.8892, 0.3]],   // flags.3.edge
]

/** 四条分割线（y 同样翻成「0 = 顶」）。 */
export const NODE_FLAG_EDGES: ReadonlyArray<readonly [readonly [number, number], readonly [number, number]]> =
  FLAG_EDGES_RAW.map(([a, b]) => [
    [a[0], Number((1 - a[1] / 0.3).toFixed(6))] as const,
    [b[0], Number((1 - b[1] / 0.3).toFixed(6))] as const,
  ] as const)

/** 多边形 → SVG `points` 串（单位 = viewBox 单位，本文件统一 0..1）。 */
export function polygonPoints(poly: ReadonlyArray<readonly [number, number]>, scale = 1): string {
  return poly.map(([x, y]) => `${(x * scale).toFixed(4)},${(y * scale).toFixed(4)}`).join(' ')
}

/* 槽位 → 旗标 id（`NodeShapeFlags/sop.json` 的 0..3 语义）；frozen 与 lock 同占槽 1 —— 原文 `sop.json` 的槽 1 就是「一槽双旗」：`flag: l` + `secondaryflag: K`（软锁），`bothcolor: GraphLockFlag`；本仓的 `data.frozen`（结果定在节点上、不跟随上游）与那颗 `K` 语义一致 */
export const FLAG_SLOT_OF: Readonly<Record<string, number>> = {
  bypass: 0, lock: 1, template: 2, display: 3, frozen: 1, render: 3, selectableTemplate: 2,
}

/* 四槽该铺什么色（渲染层 `data-on` 的唯一取法）；- 返回值是**着色令牌名**，不是旗标 id：槽 1 的软锁在 CSS 里叫 `softlock`；（`GraphSoftLockFlag`），与硬锁 `lock`（`GraphLockFlag`）分开两支才画得出原文那两档色；- 同槽双旗按原文 `bothcolor` 收口：lock + 软锁同亮 ⇒ 用 lock 的色（sop.json 原文如此）；- 没有旗的槽给 `null`（渲染层据此不写 `data-on`，块保持素板） */
export function plateSlotTokens(flags: ReadonlyArray<NodeFlagId>): Array<string | null> {
  const on = new Set(flags)
  const tokens: Array<string | null> = [null, null, null, null]
  if (on.has('bypass')) tokens[0] = 'bypass'
  if (on.has('lock')) tokens[1] = 'lock'
  else if (on.has('frozen')) tokens[1] = 'softlock'
  if (on.has('template')) tokens[2] = 'template'
  else if (on.has('selectableTemplate')) tokens[2] = 'selectabletemplate'
  if (on.has('display')) tokens[3] = 'display'
  else if (on.has('render')) tokens[3] = 'render'
  return tokens
}
