/**
 * node-plate-tokens.ts — 板 / 口 / 边 / 布局 的单一真相源（2026-11-17，Houdini 式）
 *
 * 本文件收拢全仓散落的板几何数值；消费侧只从这里取值（或从同值的 CSS --an-*
 * 变量取渲染值），不得在组件 / 测试里另抄一份（§2.8 同名 token 单一落点纪律的几何版）。
 *
 * 段与旧散落处：
 * - PLATE  板默认宽高、Houdini rect 参考比值、角系数、图标区
 *   旧处：auto-layout DEFAULTS 的 260/150、node-size 兜底、蓝图 §2 的比例公式
 * - PORT   端口几何（直径/间距/推出间隙/透明度/加宽/档数上限/扇形槽宽）
 *   旧处：alpha-node-layout-fix.css 各 --an-* 行 + port-shape.ts PORT_STRETCH_MAX
 * - LAYOUT 一键排版默认（方向/层内层间间距/外边距/重心轮数）
 *   旧处：auto-layout DEFAULTS
 * - EDGE   皮带边几何（弧半径/展开联动/上限/导引段/共线判定）
 *   旧处：houdini-edge.ts 局部常量
 *
 * 值来源（Houdini 权威，逐像素对参考图与 NodeGraphCommon.inc 核定）：
 * - PORT.size 9.9 = 2 × GraphConnectorRadius 0.045 × 牌宽 110（1 牌宽 = 1 Houdini 单位；
 *   原 7px 是 67px 参考图上的实测值，没随 110px 牌宽换算，导致所有节点接口偏小；
 *   2026-12-21 用户令：单点与 multi-input 长条统一按源码口径）
 * - PORT.pickSize 33 = 2 × GraphConnectorPickRadius 0.15 × 110
 * - gap 13.5（非锚点回退用）/ offset 5.4 / dim 0.62 / stretch-w 5 / slot-w 88
 *   （行注释见 alpha-node-layout-fix.css）
 * - 接口色：GraphConnector（NodeGraphDark.inc 0.7 0.7 0.7 = #b3b3b3；
 *   NodeGraphLight.inc GREY(0.80) = #cccccc），全部节点统一，不按数据类型着色。
 * - EDGE.R_BASE 20.5 = GraphWireRoundedCurveRadius 0.3（逐像素圆弧拟合 RMS 0.19px）；
 *   EDGE.STUB 16 = GraphWireStubLength 0.20（×77.8≈15.6px）；R_SIZE_RATIO 0.3 /
 *   R_MAX 64 为节点展开联动（ui-57 十九次修正补充）；STRAIGHT_COS = cos60°
 *   （用户「45° 仍有 bug → 改 60°」）。
 * - PLATE 只放图标区与角系数；板的高宽比 0.3 由收起态瓦片承担（110×33，
 *   node-tile.test.ts 锁 CSS × JS × rect.json 三方一致）。260×150 是布局兜底占位，
 *   不是板尺寸，也不参与任何高宽比判定——旧版在此标「aspect 0.577 未对齐」系误标。
 *
 * 改值纪律：JS 改这里 + 同轮改 alpha-node-layout-fix.css 同名 --an-* +
 * node-plate-tokens.test.ts 绿（CSS 抽数与 JS 逐值交叉断言，缺一即红）。
 */

export const PLATE = {
  /** 布局兜底宽高 (px)：无声明尺寸节点时 auto-layout / node-size 的占位估算。
   *  ⚠ 不是「板的形状」——板（收起态瓦片）是 110×33 = 0.3，由 node-tile.test.ts 交叉断言锁住；
   *  这两个数只进布局层间距计算，改它们不会改渲染板形，也不是高宽比来源。 */
  defaultW: 260,
  defaultH: 150,
  /** Houdini corner 纵向跨度（占板高 0.3 的 0.04） */
  cornerSpan: 0.04,
  /** 板角半径系数 = 0.04 / 0.3 ≈ 0.133（角半径 = 板高 × 此系数） */
  cornerFactor: 0.133,
  /** 图标区：Houdini rect.json icon = [[0.38,0.03],[0.62,0.27]]，板高归一 0.3，
    *   故宽 24% 水平居中、y 跨板高 10%→90%（80%）竖直居中 */
  iconZone: { wFrac: 0.24, hFrac: 0.8 },
} as const

export const PORT = {
  /** 接口**视觉**直径 (px)。--an-node-port-size = 2 × GraphConnectorRadius(0.045) × 牌宽 110 = 9.9px。
   *  单点接口与 multi-input 长条共用这一枚（长条就是沿锚点弧排开的一串同径接口）。 */
  size: 9.9,
  /** 接口**命中**直径 (px)。--an-port-hit-size = 2 × GraphConnectorPickRadius(0.15) × 牌宽 110 = 33px。
   *  ★ 与 size 分离：换主题/改视觉点不动命中，改命中不动视觉（Houdini 两度量各自独立）。 */
  pickSize: 33,
  /** 同侧端口间距上限 (px)。--an-port-gap（Houdini 实测） */
  gap: 13.5,
  /** 端口推出板体间隙 (px)：端口圆点完全在板外。--an-port-offset */
  offset: 5.4,
  /** 未连线透明度（默认档；应用形态提亮档在 CSS 另设 0.72）。--an-port-dim */
  dim: 0.62,
  /** 每多一条连接加宽 (px)。--an-port-stretch-w */
  stretchW: 5,
  /** 加宽档数上限（原 PORT_STRETCH_MAX）：再多就不再长 */
  stretchMax: 5,
  /** 二级扇形槽宽 (px)。--an-sgio-slot-w */
  slotW: 88,
} as const

/** 节点头部动作按钮（编排 / 最小化 / 折叠 / 组标题条 / 进子图）共用几何。
 *  CSS 默认档 --an-node-btn-size / --an-node-btn-radius；原先只在 CSS 一行里，
 *  蓝图无按钮章节 ⇒ 各按钮各写各的。纳入令牌 + 交叉断言后以代码为准。 */
export const BUTTON = {
  /** 节点头部动作按钮边长 (px)。统一所有节点头部动作按钮，禁各自写死。 */
  size: 20,
  /** 节点头部动作按钮圆角 (px)。999 = 全胶囊；与同一颗容器上的 −/+ 折叠钮同族。 */
  radius: 999,

  // ── 面板按钮族（2026-12-17 收编散点）：值 = 收编前现网真值，零视觉变化 ──
  /** 面板图标钮边长 (px)。workbench 图形工具条 / --sm 原写死 22px。 */
  iconSize: 22,
  /** 面板图标钮圆角 (px)。原写死 4px。 */
  iconRadius: 4,
  /** 实底图标钮边长 (px)。azb__btn--icon--sq 原写死 24px。 */
  tileSize: 24,
  /** 实底图标钮圆角 (px)。原写死 5px。 */
  tileRadius: 5,
  /** 实底文字钮圆角 (px)。azb__btn--filled / runbar step|continue 原写死 6px。 */
  filledRadius: 6,
  /** 标题栏图标字形边长 (px)。alpha-lib__header-btn svg 原写死 12px。 */
  glyphSize: 12,
} as const

export const LAYOUT = {
  dir: 'TB',
  gapX: 80,
  gapY: 120,
  marginX: 40,
  marginY: 40,
  barycenterPasses: 4,
} as const

export const EDGE = {
  /** 圆弧半径上限 (px) = GraphWireMaxCurveRadius 0.3 × 牌宽 110。
   *  源码公式（libOPUI.dll OPUI_GraphLooks::paintWire 默认线型）：r 先取 min(R_MAX, 距离×0.5)，
   *  再被两端法线投影 |dot(delta,n)|×0.5 收紧，下限 R_MIN，最后不超过 距离×0.25。 */
  R_MAX: 33,
  /** 圆弧半径下限 (px) = GraphWireMinCurveRadius 0.15 × 110。 */
  R_MIN: 16.5,
  /** 连线线宽 (px)：按原版截图覆盖率实测（牌宽 192px 时线宽 ≈1.1px；paintWire 传 0 = Qt cosmetic 1px 细线）
   *  等比换算到本仓 110px 牌宽：1.1 × 110 / 192 ≈ 0.6px（原 1.33px 在 110px 牌宽下约粗 2.2 倍）。 */
  WIDTH: 0.6,
  /** 端口沿法线直导引段 (px) = GraphWireStubLength 0.20 × 110（默认线型无 stub，留作 rounded 档参考）。 */
  STUB: 22,
  /** 共线判定 cos60° 阈值；同向夹角 ≤ 60° 视为近直 → 退化斜直线 */
  STRAIGHT_COS: Math.cos(Math.PI / 3),
} as const

/** 命中区每边外扩 (px) = (命中直径 − 视觉直径)/2。喂 CSS ::before inset。 */
export const portHitInset = () => (PORT.pickSize - PORT.size) / 2

/** 命中区直径 (px)。与视觉直径 PORT.size 分离，各自成令牌。 */
export const portHitDiameter = () => PORT.pickSize

/** 板角半径 (px) = 板高 × Houdini 角系数。 */
export const plateCornerRadius = (h: number) => h * PLATE.cornerFactor

/** 板内图标区矩形（左上角 + 宽高，px）：Houdini icon 区落点公式。 */
export const iconZoneOf = (w: number, h: number) => ({
  x: (w * (1 - PLATE.iconZone.wFrac)) / 2,
  y: (h * (1 - PLATE.iconZone.hFrac)) / 2,
  w: w * PLATE.iconZone.wFrac,
  h: h * PLATE.iconZone.hFrac,
})
