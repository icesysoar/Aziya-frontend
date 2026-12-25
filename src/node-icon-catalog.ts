// @ts-nocheck
/* node-icon-catalog.ts — 壳的**节点图标目录**（2026-11-29 用户令「图标由壳提供，做节点的人来选」）；统一模板的家法（一份目录，三处消费同一份字形）：· 画布瓦片 / 节点库条目 / 暂存区瓷砖 / 应用态页签 / 属性栏芯片 —— 全部走；`createTypeIcon`（键由 node-icon-key.ts 解析）或 `TYPE_ICON_GLYPHS[key]`；字形只有这一份，改一枚全屏跟着变；· 做节点的包**只准选 key**（`canvas.icon: '<key>'`），不许自带 SVG 当节点图标 ——；自带图标 = 第二种样式 = 用户口中「节点样式不统一」的根源；· key 写错（目录里没有）：不画 + 点名告警一次（createTypeIcon），谁没登记一眼可见；· 想加新字形：只改这一个文件（字形 + 不用改别处），key 自然进目录；目录清单见 node-packages/PACKAGE-CONTRACT.md「统一模板与图标」一节（随本表同步更新） */
import { h } from 'vue';
import { logger } from './core-logger.ts';
import { resolveIconAlias } from './node-icon-alias.ts';

/* 节点类型图标 SVG 字形表 (对齐设计稿 type-encoding.html)；Lucide 线性风格; 目录清单见 node-packages/PACKAGE-CONTRACT.md §8.2（随本表同步） */
export const TYPE_ICON_GLYPHS = {
  // DATA_SOURCE 数据源 (蓝)
  data: [
    h('ellipse', { cx: 12, cy: 5, rx: 9, ry: 3 }),
    h('path', { d: 'M21 12c0 1.66-4 3-9 3s-9-1.34-9-3' }),
    h('path', { d: 'M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5' }),
  ],
  // 这三枚 2026-11-02 补登记：包侧早就在声明这三个名字（kb-absorb / kb-doc-list；nv-outline 用 book-open，color-grade 用 box，kb-reader / nv-writer 用 file-text）；而这张表里没有 ⇒ 从前一律静默回落到 `data` 那颗数据库图标 —— 用户读作「图标乱画」；路径不是新画的：box 取自 NodeLibraryPanel 的 IconPackage；⚠ book-open 与 file-text 当时**被登记了两遍**（这一处一遍、下面 CHECK 之后又一遍）；JS 对象字面量后者覆盖前者 ⇒ 前一遍其实从来没生效过，而 vite 只是 warn 一声；2026-11-03 实拍那一轮量到后删掉前面这一遍，留的正是屏上一直有效的那一枚（**屏上一字不变**）；锁：`sfc-style-and-icon-keys.test.ts` ② —— 这张表再有重复键就红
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
  // SUBNET 蓝图/HDA 壳（Houdini 原版 Subnet 节点用橙色文件夹图标）
  subnet: [
    h('path', { d: 'M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z' }),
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
  /* ── 以下 15 枚字形是 2026-10-04 补的：其中 **12 枚是能力包早就在 `canvas.icon`；契约 entry.icon 上写了、而这张表里没有的字形**（git show HEAD 现扫现数：book-open / check；cpu / file-text / gauge / globe / image / sparkles / swap / table / user / warn）；于是这些包一律静默回落到 `TYPE_ICON_GLYPHS.data` 那颗数据库图标；另 3 枚（imageSave / refresh / filter）是这次新命名与名字推断口要用的；用户那句「加载图片和储存图片的图标换成图片类的图标，不用都是数据标志的图标」量的就是这件事；而且它不止 media-io 一家 —— 声明面（包上写着 image）与渲染面（画出来是 data）说的是两件事；没有任何一处会说「这个图标我没画过」。这是本仓反复数的「标了不生效」在图标这一格上的形状；锁见 src/tests/unit/node-icon-glyphs.test.ts（每个被用到的 key 都必须解析得到） */
  // IMAGE 图片 (通用素材 IO 的加载侧) — 相框 + 日 + 山
  image: [
    h('rect', { x: 3, y: 3, width: 18, height: 18, rx: 2, ry: 2 }),
    h('circle', { cx: 8.5, cy: 8.5, r: 1.5 }),
    h('polyline', { points: '21 15 16 10 5 21' }),
  ],
  // IMAGE_SAVE 图片落盘 (通用素材 IO 的储存侧) — 同一只相框 + 往里收的箭头与底线；与 `image` 同族但**不同形**：两颗件同住「通用」，图标若一模一样，用户在画布上就分不出谁是谁
  imageSave: [
    h('rect', { x: 3, y: 3, width: 18, height: 18, rx: 2, ry: 2 }),
    h('polyline', { points: '8 9 12 13 16 9' }),
    h('line', { x1: 12, y1: 4, x2: 12, y2: 13 }),
    h('line', { x1: 7, y1: 17, x2: 17, y2: 17 }),
  ],
  // GRAPH 关系图谱（kb-graph 板）— 三个节点 + 两条连线：这块板说的是「谁和谁相连」；图标画成那颗数据库就是「标了不生效」在图标这一格上的老形状（锁见 node-icon-glyphs）
  graph: [
    h('circle', { cx: 6, cy: 18, r: 2.4 }),
    h('circle', { cx: 12, cy: 6, r: 2.4 }),
    h('circle', { cx: 18.5, cy: 15, r: 2.4 }),
    h('line', { x1: 7, y1: 16, x2: 11, y2: 8 }),
    h('line', { x1: 13.6, y1: 7.4, x2: 17, y2: 13 }),
    h('line', { x1: 8.4, y1: 18, x2: 16.1, y2: 15.6 }),
  ],
  // LAYOUT 白板画布（canvas-board 板）— 一张纸分几块：这枚 key 是包上 `canvas.icon` 早就写着的；而表里没有 ⇒ 静默回落到那颗数据库图标（声明面说"白板"、渲染面画"数据"，两件事各说各话）；与上面 `graph` 同一族，锁见 src/tests/unit/node-icon-glyphs.test.ts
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
  // BOOK_OPEN 目录 / 大纲（key 必须与包上写的 `book-open` 逐字一致 —— 查表是精确匹配；用驼峰键名就是"画了但查不到"，正好是这组图标当初漏掉的那件事）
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
  // SWAP 交易 / 换向；2026-11-29 收编：包侧已在声明的两个 key（calendar：契约示例/计划类；puzzle：壳；注册运行时的缺省图标）—— 不收编就会「库面画 data、画布不画」两副面孔
  calendar: [
    h('rect', { x: 3, y: 4, width: 18, height: 18, rx: 2 }),
    h('line', { x1: 16, y1: 2, x2: 16, y2: 6 }),
    h('line', { x1: 8, y1: 2, x2: 8, y2: 6 }),
    h('line', { x1: 3, y1: 10, x2: 21, y2: 10 }),
  ],
  puzzle: [
    h('path', { d: 'M4 7h5V5a2 2 0 1 1 4 0v2h4v5h2a2 2 0 1 1 0 4h-2v4h-4v-2a2 2 0 1 0-4 0v2H4v-5H2a2 2 0 1 1 0-4h2z' }),
    h('line', { x1: 12, y1: 7, x2: 12, y2: 12 }),
    h('line', { x1: 9, y1: 12, x2: 15, y2: 12 }),
  ],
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
  // LIST 清单 / 侧栏列表（kb-side-panel 自 2026-10-06 就声明了 `icon: 'list'`，而这张表里；一直没有它 ⇒ 那颗节点静默回落成数据库图标 —— 正是本仓「有名字没字形」那一族；锁 node-icon-glyphs ① 天天点名，这次补上）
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
  // BRIDGE 发送（纸飞机）—— bridge-send 声明了 `icon:'send'`，此前字形表里没有这个 key；于是那颗节点头上一直静默画成回落的 `data`（node-icon-glyphs ① 抓到的就是这个）；与 chat 的气泡刻意不同形：一个是「说话」，一个是「投递出去」
  send: [
    h('line', { x1: 22, y1: 2, x2: 11, y2: 13 }),
    h('polygon', { points: '22 2 15 22 11 13 2 9 22 2' }),
  ],
  // EDIT 改写（st-alphaedit）：铅笔 + 笔锋。与 file-text 刻意不同形 —— 一个是「读」一个是「改」。
  edit: [
    h('path', { d: 'M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z' }),
    h('line', { x1: 15, y1: 5, x2: 19, y2: 9 }),
  ],
  // DATABASE 库（st-alphalib）：三格书架 + 底线，与 data 那颗圆柱刻意不同形；否则「Alpha 库」和「数据源」在画布上是同一颗图标（node-icon-glyphs ① 判的就是这个）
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
  // ── 常用节点图标扩充（2026-12-19）：WQ 节点 register.js 声明的 key，字形目录此前缺 ──
  // 全部 currentColor / stroke 由 createTypeIcon 统一注入（颜色铁律：图标不自定义色，跟主题走）
  // PYRAMID 金字塔 / 分层（wq/pyramid 声明 icon:'pyramid'）：三角 + 中线分层
  pyramid: [
    h('path', { d: 'M12 3 2 20h20L12 3z' }),
    h('line', { x1: 7, y1: 12, x2: 17, y2: 12 }),
    h('line', { x1: 4.5, y1: 16, x2: 19.5, y2: 16 }),
  ],
  // WRENCH 扳手 / 修复（wq/repair 声明 icon:'wrench'）：开口扳手
  wrench: [
    h('path', { d: 'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-3 3-2.9-2.9 3-3z' }),
  ],
  // ── WQ register.js 实际声明、但目录此前缺失的 4 枚（2026-12-19）：此前画兜底 data ──
  // LOCK 锁 / 加固（wq/harden 声明 icon:'lock'）
  lock: [
    h('rect', { x: 4, y: 10, width: 16, height: 11, rx: 2 }),
    h('path', { d: 'M8 10V7a4 4 0 0 1 8 0v3' }),
  ],
  // SEARCH 搜索 / 范围（wq/scope 声明 icon:'search'）
  search: [
    h('circle', { cx: 11, cy: 11, r: 7 }),
    h('line', { x1: 16.2, y1: 16.2, x2: 21, y2: 21 }),
  ],
  // VAULT 保险库 / 金库（wq/vault 声明 icon:'vault'）：圆门 + 辐条
  vault: [
    h('circle', { cx: 12, cy: 12, r: 9 }),
    h('circle', { cx: 12, cy: 12, r: 3 }),
    h('line', { x1: 12, y1: 3, x2: 12, y2: 9 }),
    h('line', { x1: 12, y1: 15, x2: 12, y2: 21 }),
    h('line', { x1: 3, y1: 12, x2: 9, y2: 12 }),
    h('line', { x1: 15, y1: 12, x2: 21, y2: 12 }),
  ],
  // ZAP 闪电 / 快速启动（wq/launcher / wq/digging 声明 icon:'zap'）
  zap: [
    h('polygon', { points: '13 2 3 14 12 14 11 22 21 10 12 10 13 2' }),
  ],
  // 合并节点不再自画图标（2026-12-21 用户裁定「用我们节点已有的图标」）：
  // 旧的自画 merge 弧线已删除；核心「合并」改走目录里已有的 graph 字形（多节点汇流语义），
  // 老包若仍声明 icon:'merge'，由 node-icon-alias.ts 归一到 graph，不再造第二枚字形。
};

/* 节点名 → 类型图标 key 显式映射 (覆盖已知节点类型) */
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
  '合并': 'graph', // 壳内置核心节点；复用目录已有的多节点汇流字形（不自画 merge）
  // C05a：manifest 可用包节点（核心节点 + 样例包）显式登记到壳图标目录已有 key
  '几何源': 'box',
  '分裂': 'layout',
  '循环': 'refresh',
  'example.hello': 'sparkles',
  // C05b：D02/D03 真实新包（13 型）显式登记，key 与包声明 def.icon 同一枚（都在本目录已登记）
  'pure.date-format': 'calendar',
  'pure.text-template': 'text',
  'pure.json-pick': 'code',
  'subtext.clean': 'text',
  'subtext.merge': 'graph',
  'subtext.flow': 'text',
  'subjson.pick': 'code',
  'subjson.map': 'table',
  'subjson.flow': 'blueprint',
  'subarray.source': 'list',
  'subarray.filter': 'filter',
  'subarray.merge': 'graph',
  'subarray.flow': 'blueprint',
  // T6/T8/T12：决策循环 + 通用 Agent 资产显式登记；24 个 util.* 登记到包声明 def.icon 同一枚目录 key
  '决策循环': 'refresh',
  'shell.agent': 'sparkles',
  'util.array-chunk': 'list',
  'util.array-flatten': 'list',
  'util.array-group': 'table',
  'util.array-range': 'list',
  'util.array-sort': 'list',
  'util.array-uniq': 'list',
  'util.base64-codec': 'code',
  'util.date-add': 'calendar',
  'util.date-diff': 'calendar',
  'util.hash-text': 'code',
  'util.json-diff': 'code',
  'util.json-flatten': 'code',
  'util.json-merge': 'code',
  'util.json-sort-keys': 'code',
  'util.num-clamp': 'code',
  'util.num-round': 'code',
  'util.num-stats': 'table',
  'util.text-case': 'text',
  'util.text-pad': 'text',
  'util.text-replace': 'text',
  'util.text-split': 'list',
  'util.text-stats': 'text',
  'util.text-trim': 'text',
  'util.url-build': 'code',
  // 2026-09-24 旧文档兼容退役: 参数/Python/数据源 + UI 复合体九件套的图标行随其执行器删去；(见 node-executors.ts 头注)。仍留在表里的是当前有定义通道的类型
  // WQ 图标不走这里：各节点 register.js 已用 def.icon 声明（nodeIconKey 优先级 def.icon > 本表 > infer），
  // 真正缺的是字形目录里没有 lock/search/vault/zap 四枚（已在 TYPE_ICON_GLYPHS 补齐），不是映射表。
};

/* 关键词启发式兜底 (未显式映射的新节点)；@param {string} name 节点类型名；@returns {string} TYPE_ICON_GLYPHS 的 key */
export function inferTypeIconKey(name) {
  const n = name || '';
  if (/参数|param/i.test(n)) return 'param';
  if (/python|py\b/i.test(n)) return 'python';
  if (/聊天|chat|对话|llm|输出/i.test(n)) return 'chat';
  if (/日志|log/i.test(n)) return 'log';
  if (/图形|chart|图表|可视/i.test(n)) return 'chart';
  // 图片类要排在「输出 / 输入」那两条之前 —— 「储存图片」「加载图片」同时命中；输出|输入 与 图片，谁先判谁赢；按用户的口径（这两颗要一眼认出是图片件）图片优先
  if (/储存图片|保存图片|输出图片|save.?image/i.test(n)) return 'imageSave';
  if (/加载图片|载入图片|读取图片|图片文件|load.?image|image.?load/i.test(n)) return 'image';
  if (/文本|text|输入/i.test(n)) return 'text';
  if (/代码|code|脚本/i.test(n)) return 'code';
  if (/工具|tool|蓝图|blueprint|容器/i.test(n)) return 'blueprint';
  if (/记忆|memory|读写/i.test(n)) return 'data';
  if (/简介|资料|profile|画像/i.test(n)) return 'chart';
  return 'data'; // 默认数据源图标 (与历史行为一致)
}

/* 创建节点类型图标 SVG (对齐设计稿 type-encoding.html)；按节点类型名映射 10 种类型图标, 镂空效果由 CSS stroke: var(--an-background) 实现；N2.1: 支持能力包显式指定图标 (iconOverride 优先于名称映射)；@param {string} nodeName 节点类型名；@param {string|null} [iconOverride] 显式图标 key (来自能力包 canvas.icon)；@returns {Object} VNode (svg) */
const _warnedIconKeys = new Set<string>();

export function createTypeIcon(nodeName, iconOverride, className = 'alpha-node__type-icon') {
  const key = iconOverride || NODE_TYPE_ICON_MAP[nodeName] || inferTypeIconKey(nodeName);
  // 2026-11-29 用户令「图标必须统一」：认不出的 key **所有面画同一枚兜底；（catalogGlyph：DEFAULT=data + 点名告警一次）。此前画布「不画」、库面「画 data」；—— 同一颗节点两副面孔（用户读作「拖出来的图标跟实际的不一样」）
  const hit = catalogGlyph(key);
  const glyph = hit.glyph;
  if (!hit.known) {
    if (!_warnedIconKeys.has(String(key))) {
      _warnedIconKeys.add(String(key));
      try { logger.warn('NodeIcon', '图标 key 未登记，画兜底：' + String(key) + '（加到 node-icon-catalog.ts）'); } catch (e) { /* 日志不可用不影响渲染 */ }
    }
  }
  // 第三参是**类名**：芯片那一族（node-chip.ts）要的是 `.an-chip__icon`，画布旧那枚仍吃；`.alpha-node__type-icon` —— 缺一颗默认值就是让所有老调用点一起改，那是另一种不一致；⚠ 字形色不许等于底色：旧 CSS 这里想做"镂空"（stroke: var(--bg)），**从未生效** ——；本函数给 svg 本体带了 stroke="currentColor" 这个呈现属性，它压得过继承来的值 ⇒；字形色 = 底色 = 画了看不见。芯片那一族现在把字色钉成白（--an-node-chip-ink）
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


// ─── 统一读数（2026-11-29 用户令「图标必须统一」）────────────────────────────；「指到目录里没有的 key」时，**所有消费面画同一枚兜底**（DEFAULT_ICON_KEY）；此前两副面孔：库面 `|| TYPE_ICON_GLYPHS.data` 画数据库，画布 createTypeIcon 不画；—— 同一颗节点两边长得不一样，用户读作「拖出来的图标跟实际的不一样」；规则改成：一律画兜底 + 点名告警一次（谁没登记日志可见，屏上不再有两种说法）
export const DEFAULT_ICON_KEY = 'data'

const _warnedKeys = new Set<string>()

export function catalogGlyph(key: unknown): { glyph: any[] | null; key: string; known: boolean } {
  const raw = String(key || '').trim() || DEFAULT_ICON_KEY
  const k = resolveIconAlias(raw)
  const glyph = (TYPE_ICON_GLYPHS as Record<string, any>)[k]
  if (glyph) return { glyph, key: k, known: true }
  if (!_warnedKeys.has(k)) {
    _warnedKeys.add(k)
    try { logger.warn('NodeIcon', '图标 key 未登记，画兜底（' + DEFAULT_ICON_KEY + '）：' + k + '（加到 node-icon-catalog.ts）') } catch (e) { /* 日志不可用不影响渲染 */ }
  }
  return { glyph: (TYPE_ICON_GLYPHS as Record<string, any>)[DEFAULT_ICON_KEY], key: DEFAULT_ICON_KEY, known: false }
}
