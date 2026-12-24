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
 * - EDGE 半径不再用静态常量：node-houdini-edge.ts 按源码公式实时算并 clamp 到
 *   [R_MIN, R_MAX] = [0.15, 0.30] × 牌宽 110 = [16.5, 33]（旧常量 R_BASE 20.5 已删）；
 *   STUB 22 = GraphWireStubLength 0.20 × 110（旧 16 系按 77.8 换算的过期口径，已废）；
 *   WIDTH 0.6 按 110/192 换算；STRAIGHT_COS = cos60°（用户「45° 仍有 bug → 改 60°」）。
 * - PLATE 只放图标区与角系数；板的高宽比 0.3 由收起态瓦片承担（110×33，
 *   node-tile.test.ts 锁 CSS × JS × rect.json 三方一致）。260×150 是布局兜底占位，
 *   不是板尺寸，也不参与任何高宽比判定——旧版在此标「aspect 0.577 未对齐」系误标。
 *
 * 改值纪律：先改 node-plate-tokens.test.ts 的 GOLDEN 与出处注释 → 同轮改这里 +
 * 同名 --an-* CSS 默认档 → 该测试绿（数值锁 + JS×CSS 双源锁，缺一即红）。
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

/** 四类壳控件（dropdown 下拉 / output 输出窗口 / button 按钮 / popover 悬浮弹窗）的
 *  统一几何令牌（T1 对账补齐，2026-12-24）。字段与 CSS `--an-control-<kebab>` 一一对应，
 *  值全部可追溯到本仓已锁定 token 或既有现网真值（零臆造像素档；出处逐条见
 *  .scratch/verify-aziya/021855/06-t1-token-reconcile.md）。
 *  ⚠ 只新增本表，不改 BUTTON / PORT 等已锁数值；现网冲突项（.azb__menu 10px 圆角、
 *  .azb__menu-item 6px 圆角）以本仓锁定半径档为真值，消费侧 T2/T3 按本表收口。 */
export const CONTROL = {
  // ── 圆角（= 已锁 --an-radius-sm / -md / -pill / --an-btn-filled-radius）──
  /** 控件小件圆角 (px)：下拉条目 / 图标钮。= --an-radius-sm(4px)；现网 .alpha-select-pop__item 4px、.azb__btn--icon 4px */
  radiusSm: 4,
  /** 控件表面圆角 (px)：下拉触发框 / 浮层容器 / 输出窗口。= --an-radius-md(8px)；现网 .an-select / .alpha-select-pop / .log-block-node 均 8px */
  radiusMd: 8,
  /** 胶囊按钮圆角 (px)：= --an-radius-pill(999px) = BUTTON.radius；现网 .azb__btn 走 --azb-btn-radius 999px */
  radiusPill: 999,
  /** 实底文字钮圆角 (px)：= --an-btn-filled-radius(6px) = BUTTON.filledRadius */
  radiusFilled: 6,

  // ── 间距 / gap / padding（= 已锁 --an-space-* 档 + 现网真值）──
  /** 浮层列表行间 / 容器内衬基准 gap (px)：= --an-space-1(4px)；现网 .alpha-select-pop gap 4px / padding 4px */
  gap: 4,
  /** 下拉触发器文字与箭头间隙 (px)：= --an-space-15(.375rem=6px)；现网 .an-select__trigger gap 6px */
  gapSm: 6,
  /** 图标菜单行图标与文字间隙 (px)：= --an-space-2(8px)；现网 .azb__menu-item--icon gap 8px */
  gapMd: 8,
  /** 按钮图标与文字间隙 (px)：现网 .azb__btn gap 3px（不在空间阶梯上，收编为现网真值） */
  btnGap: 3,
  /** 控件横向内衬 (px)：= --an-space-2(8px)；现网 .azb__btn / .an-select__trigger / .alpha-select-pop__item 横衬 8px */
  padX: 8,
  /** 控件纵向内衬 (px)：= --an-space-1(4px)；现网 .alpha-select-pop__item / .azb__btn--filled 纵衬 4px */
  padY: 4,
  /** 浮层容器内衬 (px)：= --an-space-1(4px)；现网 .alpha-select-pop / .azb__menu padding 4px */
  padMenu: 4,
  /** 动作菜单行纵向内衬 (px)：= --an-space-15(.375rem=6px)；现网 .azb__menu-item 6px 10px */
  menuItemPadY: 6,
  /** 动作菜单行横向内衬 (px)：= --an-space-25(.625rem=10px)；现网 .azb__menu-item / .azb__btn--filled 横衬 10px */
  menuItemPadX: 10,

  // ── 字体 / 字号（= typography.css 已锁 --an-text-* 阶梯）──
  /** 微字 / 密排按钮字号 (px)：= --an-text-xs(11px)（--an-font-micro 档；现网 .azb__btn font: --an-font-micro） */
  fontSizeMicro: 11,
  /** 控件基准字号 (px)：= --an-text-base(12px)；现网 .an-select / .alpha-select-pop__item / .log-panel 12px */
  fontSizeBase: 12,
  /** 动作菜单行字号 (px)：= --an-text-lg(14px)；现网 .azb__menu-item（2026-11-02 用户实测定档 14px） */
  fontSizeMenu: 14,

  // ── 按钮高度与图标尺寸（= 已锁 --an-widget-h-* / --an-btn-* / BUTTON / 现网）──
  /** 头部小按钮高 (px)：= --azb-ctl-h(22px) = --an-widget-h-sm(22px) = BUTTON.iconSize；现网 .azb__btn height 22px */
  btnHeight: 22,
  /** 下拉默认高度 (px)：= --an-widget-h(28px)；现网 .an-select height var(--an-widget-h) */
  selectHeight: 28,
  /** 下拉紧凑档高度 (px)：= --an-widget-h-md(26px)；现网 .azb__select.an-select / .log-panel__filter 26px */
  selectHeightMd: 26,
  /** 面板图标钮边长 (px)：= --an-btn-icon-size(22px) = BUTTON.iconSize */
  iconSize: 22,
  /** 实底图标钮边长 (px)：= --an-btn-tile-size(24px) = BUTTON.tileSize */
  tileSize: 24,
  /** 图标字形边长 (px)：= --an-btn-glyph-size(12px) = BUTTON.glyphSize */
  glyphSize: 12,
  /** 下拉箭头尺寸 (px)：现网 .an-select__chevron width/height 13px */
  selectChevron: 13,
  /** 下拉选中勾尺寸 (px)：现网 .alpha-select-pop__check width/height 14px */
  selectCheck: 14,

  // ── 边框 / 输出窗口几何（现网真值，零视觉变化）──
  /** 控件描边宽度 (px)：现网四类控件统一 1px（.an-select / .alpha-select-pop / .azb__menu / .azb__btn / .log-block-node） */
  borderWidth: 1,
  /** 输出窗口宽 (px)：现网 .log-block-node width 340px */
  outputWidth: 340,
  /** 输出窗口高 (px)：现网 .log-block-node height 280px */
  outputHeight: 280,
  /** 输出窗口最小宽 (px)：现网 .log-block-node min-width 240px */
  outputMinWidth: 240,
  /** 输出窗口最小高 (px)：现网 .log-block-node min-height 180px */
  outputMinHeight: 180,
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
