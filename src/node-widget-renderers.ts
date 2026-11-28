// @ts-nocheck
/**
 * node-widget-renderers.ts — 节点端口/图标/widget 的 VNode 渲染助手
 * 从 node-registry.ts 拆出（超行数文件治理，纯代码搬移不改行为）。
 * 只依赖叶子模块 (vue / @vue-flow/core Handle+Position / port-types / widgets)，
 * 不 import node-registry —— 保持注册表 → 渲染助手单向依赖, 杜绝 ESM 环
 * (本目录历史上因 rollup 环内 TDZ 两次白屏, 见 node-registry.ts L96 注)。
 */

import { h } from 'vue';
import { Handle, Position } from '@vue-flow/core';
import { getPortColor , getPortShape } from './node-port-types.ts';
import { portShapeAttrs } from './node-port-shape.ts';

// 无障碍：端口按数据类型形状区分（色盲友好）的开关。本文件是纯叶子模块（不碰 store），
// 故由持有 store 的调用方（CanvasPanel）置一次：setColorBlindShapes(ui.colorBlindShapes)。
// 缺省 false ⇒ createHandle/createWidgetHandle 不给 type-shape 类 ⇒ 端口点仍是圆（默认视图零变化）。
let _colorBlindShapes = false
export function setColorBlindShapes(v: unknown) {
  _colorBlindShapes = v === true
}
/** 给端口点叠数据类型形状类（gated _colorBlindShapes）；widget 口无独立类型时回落 rect。 */
function typeShapeClass(portType: unknown): string | null {
  if (!_colorBlindShapes) return null
  return 'alpha-node__handle--type-' + getPortShape(String(portType || 'STRING'))
}
import { logger } from './core-logger.ts';
// ：控件只从注册表取（分派 + 传参两张表都在 registry.ts 一处）
import { controlOf, planWidgetControl, controlProps } from './core-registry.ts';

// 由 zone + 端口方向决定 Handle 在节点的哪条边
export function zonePosition(type, zone) {
  switch (zone) {
    case 'top': return Position.Top;
    case 'bottom': return Position.Bottom;
    case 'left': return Position.Left;
    case 'right': return Position.Right;
    case 'overlay':
    case 'main':
    default:
      // 保持现状: 输入在顶部, 输出在底部
      return type === 'target' ? Position.Top : Position.Bottom;
  }
}


/**
 * 节点类型图标 SVG 字形表 (对齐设计稿 type-encoding.html)
 * 10 种类型编码, Lucide 线性风格, 镂空效果由 CSS stroke: var(--an-background) 实现.
 * 芯片底色 = 类型色 (CSS .alpha-node__type-icon background: var(--node-color)).
 */
export const TYPE_ICON_GLYPHS = {
  // DATA_SOURCE 数据源 (蓝)
  data: [
    h('ellipse', { cx: 12, cy: 5, rx: 9, ry: 3 }),
    h('path', { d: 'M21 12c0 1.66-4 3-9 3s-9-1.34-9-3' }),
    h('path', { d: 'M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5' }),
  ],
  // 这三枚 2026-11-02 补登记：包侧早就在声明这三个名字（kb-absorb / kb-doc-list /
  // nv-outline 用 book-open，color-grade 用 box，kb-reader / nv-writer 用 file-text），
  // 而这张表里没有 ⇒ 从前一律静默回落到 `data` 那颗数据库图标 —— 用户读作「图标乱画」。
  // 路径不是新画的：box 取自 NodeLibraryPanel 的 IconPackage。
  // ⚠ book-open 与 file-text 当时**被登记了两遍**（这一处一遍、下面 CHECK 之后又一遍），
  // JS 对象字面量后者覆盖前者 ⇒ 前一遍其实从来没生效过，而 vite 只是 warn 一声。
  // 2026-11-03 实拍那一轮量到后删掉前面这一遍，留的正是屏上一直有效的那一枚（**屏上一字不变**）。
  // 锁：`sfc-style-and-icon-keys.test.ts` ② —— 这张表再有重复键就红。
  box: [
    h('path', { d: 'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z' }),
    h('path', { d: 'M3.3 7L12 12l8.7-5M12 22V12' }),
  ],
  // PARAMETER 参数 (绿) — sliders
  param: [
    h('line', { x1: 4, y1: 21, x2: 4, y2: 14 }),
    h('line', { x1: 4, y1: 10, x2: 4, y2: 3 }),
    h('line', { x1: 12, y1: 21, x2: 12, y2: 12 }),
    h('line', { x1: 12, y1: 8, x2: 12, y2: 3 }),
    h('line', { x1: 20, y1: 21, x2: 20, y2: 16 }),
    h('line', { x1: 20, y1: 12, x2: 20, y2: 3 }),
    h('line', { x1: 1, y1: 14, x2: 7, y2: 14 }),
    h('line', { x1: 9, y1: 8, x2: 15, y2: 8 }),
    h('line', { x1: 17, y1: 16, x2: 23, y2: 16 }),
  ],
  // PYTHON (橙) — code chevrons
  python: [
    h('polyline', { points: '16 18 22 12 16 6' }),
    h('polyline', { points: '8 6 2 12 8 18' }),
  ],
  // BLUEPRINT 蓝图容器 (青) — box
  blueprint: [
    h('path', { d: 'M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z' }),
    h('polyline', { points: '3.27 6.96 12 12.01 20.73 6.96' }),
    h('line', { x1: 12, y1: 22.08, x2: 12, y2: 12 }),
  ],
  // CHAT 聊天 (粉) — message square
  chat: [
    h('path', { d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' }),
  ],
  // LOG 日志 (棕) — file text
  log: [
    h('path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' }),
    h('polyline', { points: '14 2 14 8 20 8' }),
    h('line', { x1: 16, y1: 13, x2: 8, y2: 13 }),
    h('line', { x1: 16, y1: 17, x2: 8, y2: 17 }),
  ],
  // CHART 图形 (浅蓝) — bar
  chart: [
    h('line', { x1: 18, y1: 20, x2: 18, y2: 10 }),
    h('line', { x1: 12, y1: 20, x2: 12, y2: 4 }),
    h('line', { x1: 6, y1: 20, x2: 6, y2: 16 }),
  ],
  // TEXT_INPUT 文本 (紫) — type
  text: [
    h('polyline', { points: '4 7 4 4 20 4 20 7' }),
    h('line', { x1: 9, y1: 20, x2: 15, y2: 20 }),
    h('line', { x1: 12, y1: 4, x2: 12, y2: 20 }),
  ],
  // CODE_INPUT 代码 (靛) — code <>
  code: [
    h('polyline', { points: '4 17 10 11 4 5' }),
    h('line', { x1: 12, y1: 19, x2: 20, y2: 19 }),
  ],
  /* ── 以下 15 枚字形是 2026-10-04 补的：其中 **12 枚是能力包早就在 `canvas.icon` /
     契约 entry.icon 上写了、而这张表里没有的字形**（git show HEAD 现扫现数：book-open / check /
     cpu / file-text / gauge / globe / image / sparkles / swap / table / user / warn），
     于是这些包一律静默回落到 `TYPE_ICON_GLYPHS.data` 那颗数据库图标。
     另 3 枚（imageSave / refresh / filter）是这次新命名与名字推断口要用的。
     用户那句「加载图片和储存图片的图标换成图片类的图标，不用都是数据标志的图标」量的就是这件事，
     而且它不止 media-io 一家 —— 声明面（包上写着 image）与渲染面（画出来是 data）说的是两件事，
     没有任何一处会说「这个图标我没画过」。这是本仓反复数的「标了不生效」在图标这一格上的形状。
     锁见 src/tests/unit/node-icon-glyphs.test.ts（每个被用到的 key 都必须解析得到）。 */
  // IMAGE 图片 (通用素材 IO 的加载侧) — 相框 + 日 + 山
  image: [
    h('rect', { x: 3, y: 3, width: 18, height: 18, rx: 2, ry: 2 }),
    h('circle', { cx: 8.5, cy: 8.5, r: 1.5 }),
    h('polyline', { points: '21 15 16 10 5 21' }),
  ],
  // IMAGE_SAVE 图片落盘 (通用素材 IO 的储存侧) — 同一只相框 + 往里收的箭头与底线
  // 与 `image` 同族但**不同形**：两颗件同住「通用」，图标若一模一样，用户在画布上就分不出谁是谁
  imageSave: [
    h('rect', { x: 3, y: 3, width: 18, height: 18, rx: 2, ry: 2 }),
    h('polyline', { points: '8 9 12 13 16 9' }),
    h('line', { x1: 12, y1: 4, x2: 12, y2: 13 }),
    h('line', { x1: 7, y1: 17, x2: 17, y2: 17 }),
  ],
  // GRAPH 关系图谱（kb-graph 板）— 三个节点 + 两条连线：这块板说的是「谁和谁相连」，
  // 图标画成那颗数据库就是「标了不生效」在图标这一格上的老形状（锁见 node-icon-glyphs）
  graph: [
    h('circle', { cx: 6, cy: 18, r: 2.4 }),
    h('circle', { cx: 12, cy: 6, r: 2.4 }),
    h('circle', { cx: 18.5, cy: 15, r: 2.4 }),
    h('line', { x1: 7, y1: 16, x2: 11, y2: 8 }),
    h('line', { x1: 13.6, y1: 7.4, x2: 17, y2: 13 }),
    h('line', { x1: 8.4, y1: 18, x2: 16.1, y2: 15.6 }),
  ],
  // LAYOUT 白板画布（canvas-board 板）— 一张纸分几块：这枚 key 是包上 `canvas.icon` 早就写着的，
  // 而表里没有 ⇒ 静默回落到那颗数据库图标（声明面说"白板"、渲染面画"数据"，两件事各说各话）。
  // 与上面 `graph` 同一族，锁见 src/tests/unit/node-icon-glyphs.test.ts。
  layout: [
    h('rect', { x: 3, y: 3, width: 18, height: 18, rx: 2, ry: 2 }),
    h('line', { x1: 3, y1: 9, x2: 21, y2: 9 }),
    h('line', { x1: 9, y1: 21, x2: 9, y2: 9 }),
  ],
  // USER 助手 / 用户输入
  user: [
    h('path', { d: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2' }),
    h('circle', { cx: 12, cy: 7, r: 4 }),
  ],
  // SPARKLES 生成 / 增强（LLM 产出类）
  sparkles: [
    h('path', { d: 'M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z' }),
    h('path', { d: 'M19 14.5l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z' }),
  ],
  // CHECK 通过 / 断言
  check: [h('polyline', { points: '20 6 9 17 4 12' })],
  // BOOK_OPEN 目录 / 大纲（key 必须与包上写的 `book-open` 逐字一致 —— 查表是精确匹配，
  // 用驼峰键名就是"画了但查不到"，正好是这组图标当初漏掉的那件事）
  'book-open': [
    h('path', { d: 'M2 4h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z' }),
    h('path', { d: 'M22 4h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z' }),
  ],
  // FILE_TEXT 正文 / 写作（key 同样必须逐字等于包上写的 `file-text`）
  'file-text': [
    h('path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' }),
    h('polyline', { points: '14 2 14 8 20 8' }),
    h('line', { x1: 16, y1: 13, x2: 8, y2: 13 }),
    h('line', { x1: 16, y1: 17, x2: 8, y2: 17 }),
    h('line', { x1: 10, y1: 9, x2: 8, y2: 9 }),
  ],
  // CPU 模型 / 算力档位
  cpu: [
    h('rect', { x: 4, y: 4, width: 16, height: 16, rx: 2, ry: 2 }),
    h('rect', { x: 9, y: 9, width: 6, height: 6 }),
    h('line', { x1: 9, y1: 1, x2: 9, y2: 4 }), h('line', { x1: 15, y1: 1, x2: 15, y2: 4 }),
    h('line', { x1: 9, y1: 20, x2: 9, y2: 23 }), h('line', { x1: 15, y1: 20, x2: 15, y2: 23 }),
    h('line', { x1: 20, y1: 9, x2: 23, y2: 9 }), h('line', { x1: 20, y1: 14, x2: 23, y2: 14 }),
    h('line', { x1: 1, y1: 9, x2: 4, y2: 9 }), h('line', { x1: 1, y1: 14, x2: 4, y2: 14 }),
  ],
  // GAUGE 监控 / 评分
  gauge: [
    h('path', { d: 'M12 14l4-4' }),
    h('path', { d: 'M3.34 18a9 9 0 1 1 17.32 0' }),
  ],
  // TABLE 订单 / 列表
  table: [
    h('rect', { x: 3, y: 3, width: 18, height: 18, rx: 2, ry: 2 }),
    h('line', { x1: 3, y1: 9, x2: 21, y2: 9 }),
    h('line', { x1: 3, y1: 15, x2: 21, y2: 15 }),
    h('line', { x1: 9, y1: 3, x2: 9, y2: 21 }),
  ],
  // WARN 风险 / 告警
  warn: [
    h('path', { d: 'M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z' }),
    h('line', { x1: 12, y1: 9, x2: 12, y2: 13 }),
    h('line', { x1: 12, y1: 17, x2: 12.01, y2: 17 }),
  ],
  // SWAP 交易 / 换向
  swap: [
    h('polyline', { points: '16 3 20 7 16 11' }),
    h('line', { x1: 4, y1: 7, x2: 20, y2: 7 }),
    h('polyline', { points: '8 13 4 17 8 21' }),
    h('line', { x1: 20, y1: 17, x2: 4, y2: 17 }),
  ],
  // REFRESH 循环 / 重跑
  refresh: [
    h('polyline', { points: '23 4 23 10 17 10' }),
    h('polyline', { points: '1 20 1 14 7 14' }),
    h('path', { d: 'M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15' }),
  ],
  // FILTER 调度 / 筛选
  filter: [h('polygon', { points: '22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3' })],
  // LIST 清单 / 侧栏列表（kb-side-panel 自 2026-10-06 就声明了 `icon: 'list'`，而这张表里
  // 一直没有它 ⇒ 那颗节点静默回落成数据库图标 —— 正是本仓「有名字没字形」那一族，
  // 锁 node-icon-glyphs ① 天天点名，这次补上）
  list: [
    h('line', { x1: 8, y1: 6, x2: 21, y2: 6 }),
    h('line', { x1: 8, y1: 12, x2: 21, y2: 12 }),
    h('line', { x1: 8, y1: 18, x2: 21, y2: 18 }),
    h('line', { x1: 3, y1: 6, x2: 3.01, y2: 6 }),
    h('line', { x1: 3, y1: 12, x2: 3.01, y2: 12 }),
    h('line', { x1: 3, y1: 18, x2: 3.01, y2: 18 }),
  ],
  // GLOBE 浏览器 / 外网
  globe: [
    h('circle', { cx: 12, cy: 12, r: 10 }),
    h('line', { x1: 2, y1: 12, x2: 22, y2: 12 }),
    h('path', { d: 'M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z' }),
  ],
  // BRIDGE 发送（纸飞机）—— bridge-send 声明了 `icon:'send'`，此前字形表里没有这个 key，
  // 于是那颗节点头上一直静默画成回落的 `data`（node-icon-glyphs ① 抓到的就是这个）。
  // 与 chat 的气泡刻意不同形：一个是「说话」，一个是「投递出去」。
  send: [
    h('line', { x1: 22, y1: 2, x2: 11, y2: 13 }),
    h('polygon', { points: '22 2 15 22 11 13 2 9 22 2' }),
  ],
  // EDIT 改写（st-alphaedit）：铅笔 + 笔锋。与 file-text 刻意不同形 —— 一个是「读」一个是「改」。
  edit: [
    h('path', { d: 'M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z' }),
    h('line', { x1: 15, y1: 5, x2: 19, y2: 9 }),
  ],
  // DATABASE 库（st-alphalib）：三格书架 + 底线，与 data 那颗圆柱刻意不同形，
  // 否则「Alpha 库」和「数据源」在画布上是同一颗图标（node-icon-glyphs ① 判的就是这个）。
  database: [
    h('line', { x1: 4, y1: 4, x2: 4, y2: 20 }),
    h('line', { x1: 10, y1: 4, x2: 10, y2: 20 }),
    h('polyline', { points: '14 4 20 20' }),
    h('line', { x1: 2, y1: 20, x2: 22, y2: 20 }),
  ],
  // WALLET 账户（st-mxaccount）：钱包 + 卡位。
  wallet: [
    h('path', { d: 'M21 12V7H5a2 2 0 0 1 0-4h14v4' }),
    h('path', { d: 'M3 5v14a2 2 0 0 0 2 2h16v-5' }),
    h('path', { d: 'M18 12a2 2 0 0 0 0 4h4v-4z' }),
  ],
};

/**
 * 节点名 → 类型图标 key 显式映射 (覆盖已知节点类型)
 */
export const NODE_TYPE_ICON_MAP = {
  '记忆读写': 'data',
  '工具调用': 'blueprint',
  '简介': 'chart',
  '记忆面板': 'data',
  '技能面板': 'text',
  '自动化配置': 'python',
  '蓝图容器': 'blueprint',
  '聊天节点': 'chat',
  '日志节点': 'log',
  '图形节点': 'chart',
  '文本输入': 'text',
  '代码输入': 'code',
  // 2026-09-24 旧文档兼容退役: 参数/Python/数据源 + UI 复合体九件套的图标行随其执行器删去
  // (见 node-executors.ts 头注)。仍留在表里的是当前有定义通道的类型。
};

/**
 * 关键词启发式兜底 (未显式映射的新节点)
 * @param {string} name 节点类型名
 * @returns {string} TYPE_ICON_GLYPHS 的 key
 */
export function inferTypeIconKey(name) {
  const n = name || '';
  if (/参数|param/i.test(n)) return 'param';
  if (/python|py\b/i.test(n)) return 'python';
  if (/聊天|chat|对话|llm|输出/i.test(n)) return 'chat';
  if (/日志|log/i.test(n)) return 'log';
  if (/图形|chart|图表|可视/i.test(n)) return 'chart';
  // 图片类要排在「输出 / 输入」那两条之前 —— 「储存图片」「加载图片」同时命中
  // 输出|输入 与 图片，谁先判谁赢；按用户的口径（这两颗要一眼认出是图片件）图片优先。
  if (/储存图片|保存图片|输出图片|save.?image/i.test(n)) return 'imageSave';
  if (/加载图片|载入图片|读取图片|图片文件|load.?image|image.?load/i.test(n)) return 'image';
  if (/文本|text|输入/i.test(n)) return 'text';
  if (/代码|code|脚本/i.test(n)) return 'code';
  if (/工具|tool|蓝图|blueprint|容器/i.test(n)) return 'blueprint';
  if (/记忆|memory|读写/i.test(n)) return 'data';
  if (/简介|资料|profile|画像/i.test(n)) return 'chart';
  return 'data'; // 默认数据源图标 (与历史行为一致)
}

/**
 * 创建节点类型图标 SVG (对齐设计稿 type-encoding.html)
 * 按节点类型名映射 10 种类型图标, 镂空效果由 CSS stroke: var(--an-background) 实现.
 * N2.1: 支持能力包显式指定图标 (iconOverride 优先于名称映射).
 * @param {string} nodeName 节点类型名
 * @param {string|null} [iconOverride] 显式图标 key (来自能力包 canvas.icon)
 * @returns {Object} VNode (svg)
 */
const _warnedIconKeys = new Set<string>();

export function createTypeIcon(nodeName, iconOverride, className = 'alpha-node__type-icon') {
  const key = iconOverride || NODE_TYPE_ICON_MAP[nodeName] || inferTypeIconKey(nodeName);
  const glyph = TYPE_ICON_GLYPHS[key];
  // ⚠ 未登记的图标**不许伪装成 data**（旧行为 `|| TYPE_ICON_GLYPHS.data` 会把
  //   "声明了一个没画过的图标"静默画成数据库图标 —— 用户读作「图标乱画」）。
  //   现在：不画（留空）+ 点名一次，谁没登记一眼看得出来。
  if (!glyph) {
    if (!_warnedIconKeys.has(String(key))) {
      _warnedIconKeys.add(String(key));
      try { logger.warn('NodeIcon', '图标未登记，不画：' + String(key) + '（加到 TYPE_ICON_GLYPHS）'); } catch (e) { /* 日志不可用不影响渲染 */ }
    }
    return null;
  }
  // 第三参是**类名**：芯片那一族（node-chip.ts）要的是 `.an-chip__icon`，画布旧那枚仍吃
  // `.alpha-node__type-icon` —— 缺一颗默认值就是让所有老调用点一起改，那是另一种不一致。
  // ⚠ 字形色不许等于底色：旧 CSS 这里想做"镂空"（stroke: var(--bg)），**从未生效** ——
  //   本函数给 svg 本体带了 stroke="currentColor" 这个呈现属性，它压得过继承来的值 ⇒
  //   字形色 = 底色 = 画了看不见。芯片那一族现在把字色钉成白（--an-node-chip-ink）。
  return h('svg', {
    class: className,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 2,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  }, glyph);
}


/**
 * portLeft — 端口在节点边缘的水平位置。**唯一口径 = 固定 px 等距**（对参考图逐像素量化后确认的 Houdini 同法），不准用百分比均分：
 * 那会让同一张图上的端口疏密随节点宽度漂移。也不准回退成「固定 18px + CSS 夹取」—— calc 无法对「±偏移」施加「绝对值不超过 K」的
 * 夹取（min/max 只对单值单调），8 输入节点（LLM调用 w=107）实测左右各溢 9.2px，端口跑到板外。
 * 节点宽度是**内容驱动**（`minWidth` + CSS `width:auto`，渲染期未知），JS 侧拿不到像素宽度，故定位全部交给 CSS：
 *   left = calc(50% + PF * min(var(--an-port-gap), (100% - C) / (N - 1)))，PF = index - (N-1)/2 ⇒ 围绕**节点真实中心**对称；
 *   这里 `100%` 的基准 = handle 的包含块 padding box = 节点 clientWidth（不含节点自身 padding）。
 *   --an-port-gap 是**间距上限**（13.5px）：节点够宽就用满它、再宽也不放大；不够宽则等比压缩，且首末端口圆心距边缘恒为 --an-port-margin。
 * C = 2 × max(R_O, M) 是「首末端口不越界」的约束跨度：R_O = 端口外半径（含光晕/命中区外扩 → 相邻端口不粘连），M = 最小边缘留距（不贴圆角）。
 * index 是 0-based 端口序号，total 是端口总数；返回 CSS 定位值（calc 表达式），单端口（total<=1）回落 50%。
 */
export function portLeft(index: number, total: number) {
  if (total <= 1) return '50%';
  // 围绕节点真实中心对称：第 index 个端口的倍数系数 (可正可负, 半整数)
  const factor = index - (total - 1) / 2;
  if (factor === 0) return '50%';
  // 约束跨度 C：端口外半径与边缘留距取大者的 2 倍（CSS 侧变量, 带 px 兜底）
  // 兜底值必须与令牌真值逐字相同（真值 = alpha-node-layout-fix.css 的 --an-node-port-size: 7px）。
  // 这里原本写 9px，是一个「兜底与真值不等」的 R16 漂移：令牌没解析到的场合（页面模式等壳外
  // 渲染）会按 9px 算跨度，而端口实际画 7px —— 间距与视觉差 2px，且没有任何一处会说出来。
  const C = '2 * max(var(--an-node-port-size, 7px), var(--an-port-margin, 6px))';
  const span = `(100% - ${C}) / ${total - 1}`;
  // 唯一口径（用户 2026-10-01 第二轮口径，覆盖上一版的「宽卡片整宽均分」）：
  // 「从中间开始平均往外扩散；间距以 Houdini 那个宽度为**上限**，再宽也不放大，
  //   只有放不下才按比例压缩。」⇒ min(上限, 可用跨度) 就是这句话的直译。
  // 上一版给应用形态宽卡片另开过一档 'spread'（丢掉 min() 直接铺满整宽），实测那正是
  // 「宽度不是这样的」的成因：铺满之后接口与接口之间空得没有边界，反而读不出「一组」。
  return `calc(50% + ${factor} * min(var(--an-port-gap, 13.5px), ${span}))`;
}

/**
 * 创建 vue-flow Handle 元素 (定位在节点上/下边缘)
 * @param {string} type 'target' (输入) | 'source' (输出)
 * @param {string} name 端口名
 * @param {string} portType 端口类型 (Expression/SimID/...)
 * @param {number} index 端口序号 (用于水平分布定位)
 * @param {number} total 同侧端口总数 (用于水平分布定位)
 * @param {Object} [shape] { allowsMultiple, count } —— 椭圆胶囊的判据输入（port-shape.ts）。
 *        省略 = 一律按圆渲染（旧调用点零行为变化）；但四条渲染路径都**不该**省略，
 *        漏一条就是那一处的接口永远不会变椭圆。
 *        （上一版这里还有一个 layout 参数给宽卡片开「整宽均分」档，2026-10-01 第二轮
 *        按用户口径撤掉：间距只能是上限，铺满不是均分。)
 * @returns {Object} VNode
 */
export function createHandle(type, name, portType, index, total, color, zone, shape) {
  // Handle id 格式: "type:端口名:端口类型" (唯一 ID, 供 isValidConnection 解析类型)
  // 例: 输入 user_prompt → "type:user_prompt:STRING"; 输出 RESPONSE → "type:RESPONSE:STRING"
  // 统一端口名约定后, 后端执行器 portOf() 取第二段=端口名, 种子边缘按此渲染.
  const handleId = 'type:' + name + ':' + portType;
  // ui-10: 端口色默认走数据类型 token (var(--an-type-datatype-*)) 随主题换肤;
  // 仅当调用方传入的已是 CSS var 主题覆盖时放行, 后端/nodeDef 硬编码 hex 不回灌端口(否则短路 token 导致端口不随主题)
  const isThemeVar = typeof color === 'string' && color.indexOf('var(') === 0;
  const portColor = isThemeVar ? color : getPortColor(portType);
  // Z3.1: zone 决定 Handle 贴在节点的哪条边; 左右边时偏移轴从 left 改为 top
  const pos = zonePosition(type, zone);
  const offsetStyle = (pos === Position.Left || pos === Position.Right)
    ? { top: portLeft(index, total) }
    : { left: portLeft(index, total) };
  const attrs = portShapeAttrs(
    !!(shape && shape.allowsMultiple),
    Number(shape && shape.count) || 0,
    !!(shape && (shape as { missing?: boolean }).missing),
  );
  // （2026-11-22 用户裁定：一颗端口恒为一颗点，多线汇同一颗点 —— 散点装饰退役，
  //   Houdini 原版没有那个样式；反向锁在 R12，复活 = 门禁当场红。）

  // ui-57: 端口名标注改为**悬停才显示**（用户口径: 鼠标指到接口才出现, Houdini 同款）。
  // 实现 = CSS ::after 读 data-label/data-porttype（见 alpha-node-layout-fix.css 末节）,
  // 因此这里不再写原生 `title`（否则浏览器原生 tooltip 会与自绘提示框叠两层）。
  // ⚠️ 回归修复: 此处原写成 `'aria-label': title` —— 本函数作用域**没有** title 参数
  //    (删原生 title 时误留引用)，运行时 ReferenceError: title is not defined 会让
  //    整个画布渲染崩溃 → 全局错误边界接管。改用 portType 自身构造无障碍标签。
  return h(Handle, {
    type: type,  // 'target' | 'source'
    id: handleId,
    position: pos,
    'aria-label': name + ' (' + portType + ')' + (attrs.capsuleLabel || ''),
    'data-label': name,
    'data-porttype': portType,
    class: [
      'alpha-node__handle',
      'alpha-node__handle--' + type,
      ...attrs.cls,
      typeShapeClass(portType),
    ],
    style: {
      background: portColor,
      borderColor: portColor,
      ...attrs.style,
      ...offsetStyle,
    },
  });
}

/**
 * 创建 widget input slot Handle（widget 与 slot 共存，对齐原版 ComfyUI）
 * 原版行为（promotionUtils-Da2kvHUk.js L11896-11910）：默认隐藏；悬停对应 widget 显示；
 * 已连接永久显示并禁用控件（值来自外部）；拖线靠近显示。
 * vue-flow 实现：Handle id = "widget:端口名"（主 input 是 "type:端口类型"）；CSS 默认 opacity=0、
 * .alpha-node__widget:hover 显示；已连接加 .connected 永久显示。
 * @param name 端口名（与 widget name 一致） @param portType 端口类型
 * @param isConnected 是否已连接（控制永久显示+禁用 widget） @returns VNode
 */
export function createWidgetHandle(name, portType, isConnected, index, total, color, shape) {
  // 2026-09-27 把手 id 统一：widget 行与纯端口行、与「应用形态壳」(renderAppFormShell 的
  // createHandle) 一律 'type:名:类型'。原为 'widget:' + name —— 同一端口在编排形态(widget:)
  // 与应用形态(type:)下 id 不同源，而一条边只能存一种形态 ⇒ 混合形态画布上必有一态接不上
  // （用户「连线没有接到接口上」的一种成因）。'widget:' 前缀保留给历史文档兼容：
  // execution-engine 的输入收集跳过、converter 的旧文档转换、normalizeEdgesForNodes 的归一
  // 都仍认它，历史边会在渲染前被修成 type: 形态。
  const handleId = 'type:' + name + ':' + portType;
  // ui-10: 端口色默认走数据类型 token (var(--an-type-datatype-*)) 随主题换肤;
  // 仅放行已是 CSS var 的主题覆盖, 硬编码 hex 不回灌端口(否则短路 token)
  const isThemeVar = typeof color === 'string' && color.indexOf('var(') === 0;
  const portColor = isThemeVar ? color : getPortColor(portType);
  // ：连接数优先取调用方给的（它已经把 edges 扫过一遍了），没给才退回布尔 ——
  // 布尔换算成 1 条，于是「已连接」永远只能画一个圆的：widget 口要变胶囊，
  // 必须拿到真实条数，而不是在渲染层用 true/false 猜一个。
  const given = Number(shape && shape.count)
  const count = Number.isFinite(given) ? given : (isConnected ? 1 : 0)
  const attrs = portShapeAttrs(!!(shape && shape.allowsMultiple), count);
  // （2026-11-22 用户裁定：widget 口同样一颗口一颗点 —— 散点装饰退役。）
  // widget 口是配置项的输入槽，扇入语义与数据口不同 ⇒ 允许多连与否只由 shape 说
  // ui-57: 与 createHandle 同口径 —— 悬停提示走 CSS ::after(data-label/data-porttype),
  // 不写原生 title (避免双层 tooltip)。widget 端口类型名无独立类型时回落 STRING。
  return h(Handle, {
    type: 'target',
    id: handleId,
    position: Position.Top,
    'aria-label': name + ' (配置项 widget)' + attrs.capsuleLabel,
    'data-label': name,
    'data-porttype': portType || 'STRING',
    class: [
      'alpha-node__handle',
      'alpha-node__handle--target',
      'alpha-node__handle--widget',
      ...attrs.cls,
      typeShapeClass(portType),
    ],
    style: {
      background: portColor,
      borderColor: portColor,
      ...attrs.style,
      left: portLeft(index, total),
    },
  });
}

/**
 * 创建 widget 控件（元数据来自 /object_info；widget_type 与 node_defs/*.json 的 "widget" 字段一致）。
 * 选择策略：Array<string>/combo → AnSelect（修原生 select 点击冲突）；slider/int/float/number →
 * AnNumberStepper（2026-10-16 统一令）；bool/toggle → AnToggle；其他保持原生控件。
 * COMFY_AUTOGROW_V3 只显示端口不渲染控件；locked=true 时控件 disabled 只读（nodes-15 V3c/V3f）。
 */
export function createWidget(inp, widgetValues, nodeId, isWidgetConnected, nodeColor, locked = false, takeover: { portId?: string; label?: string; driven?: boolean } | null = null) {
  const widget = inp.widget;
  if (!Array.isArray(widget) || widget.length < 1) {
    return h('span', { class: 'alpha-node__widget-placeholder' }, '?');
  }

  const widgetType = widget[0];
  const meta = widget[1] || {};
  const wtype = meta.widget_type || 'auto';
  const name = inp.name;
  const val = widgetValues[name];

  // 判断 widget 是否已连接外部输入 (连接后禁用控件) 或处于运行锁态 (nodes-15 V3c/V3f 只读)
  // ：第三种「这一格不再由我说了算」= 子图里被壳端口接管（外部真在供值）。
  // 两条来源在这里**合并成一个布尔**，不是两处各判一遍 —— 接管关系由
  // subgraph-interface 的 widgetTakeover 算（它只认接口段），连线由调用方那条
  // isWidgetConnected 算（它只认真存在的边），谁也不许把自己那份判据抄进对方。
  const takenOver = !!(takeover && takeover.driven);
  const connected = locked || takenOver || (nodeId && isWidgetConnected
    ? isWidgetConnected(nodeId, name)
    : false);

  // COMFY_AUTOGROW_V3 多输入: 不渲染 widget, 只显示端口
  if (widgetType === 'COMFY_AUTOGROW_V3') {
    return h('span', { class: 'alpha-node__autogrow-hint' }, '(多输入)');
  }

  // 分派只此一处（registry.planWidgetControl）：画布与属性栏读同一张表，控件本体也同一件。
  // 2026-10-21 用户裁定「所有节点的参数样式全部规范化」= 这里不再按 widget_type 自己 switch。
  const plan = planWidgetControl(widgetType, meta);
  if (!plan) return null;
  // 数值缺省值旧口径：有声明边界取 min，否则 0（'' 视作未填）
  const value = plan.type === 'number'
    ? (val !== undefined && val !== '' ? val : (plan.min !== undefined ? plan.min : 0))
    : (plan.type === 'select' && (val === undefined || val === '')
      ? (plan.options && plan.options[0]) || ''
      : val);
  const props = controlProps(plan, {
    value,
    disabled: connected,
    label: name,
    nodeColor,
    fallback: '#2D9089',
  });
  return h(controlOf(plan.type), {
    ...props,
    'onUpdate:modelValue': (v) => { widgetValues[name] = v; },
  });
}
