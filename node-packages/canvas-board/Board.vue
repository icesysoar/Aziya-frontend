<!--
  canvas-board/Board.vue — 白板（Obsidian Canvas 同型）的画布本体
  ============================================================================
  形状照参照物（现读 obsidian.asar 的 app.css / app.js）：
   · **节点是 DOM，连线是 SVG** —— 他那边文本卡要渲染 markdown、文件卡要嵌笔记/图片，
     用 canvas 2D 画就得自己重做一套文本排版；DOM + SVG 那一对才是他的做法。
   · 图坐标 → 屏幕：`x = (gx + view.x) * zoom + w/2`（原点在中，无限画布可以跑负）。
   · 调色板 "1".."6" 走 `--canvas-color-N`，没上色回主题灰。
  判据一律在 `src/lib/canvas-core.ts`（命中、自动挑边、贝塞尔锚点、成组、缩放夹、jsoncanvas 读写），
  这里只做"接指针 + 摆 DOM"—— 两处各算一遍就是下一次"面板里能点、画布那颗点不动"那类分裂。

  ✔ 注册已在位（`canvas-board/index.ts` 往注册表挂 `canvas-board` 那颗型 + 这块板的渲染器）。
    留意的那条没变：`node-packages` 的装载是 eager 的 glob，这块板一旦被静态拽进客户端图，
    它自己炸就是整张界面白屏（那起）—— 所以每一条判据都有锁，改动请先跑 `canvas-board` 那几把。
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  alignNodes, anchorFor, arrangeNodes, autoSides, batchAspectFor, batchBoxFor, batchLinkPlan, batchMaps, batchResize, bezierPoint, canvasEmbedUrl, canvasFileKind, canvasFileSummary, excalidrawTextLines, canvasFileParts, canvasFileShortName, canvasFilePathOf, CANVAS_DEFAULT_SIZE, CANVAS_EDGE_ARROW_POINTS, CANVAS_ARROW_ROTATION, CANVAS_NODE_MIN, CANVAS_UNDO_LIMIT, CANVAS_UNDO_COALESCE_MS, canSnap, clampZoom, cloneNodes, constrainAxis, deleteEdges, deleteNodes, distributeNodes, dragBatch, edgeCurve, edgeEnds, edgePath, fitView, gridSpacing, groupLabelForegroundClass, justifyNodes,
  groupNodes, groupTitleOf, isCanvasUrl, makeNode, makeNodeAnchored, moveNodes, nearestEdgeAnchor, newCanvasId, nodeRect, oppositeSide, parseCanvas, pasteCanvas, raiseNode, lowerNode, rectContains, rectsIntersect, resizeNode,
  fitWidthToContent, nodesBBox, resolveCanvasColor, resolveEdge, restore, resizeAxesMoved, resizeBox, resizeSnapSource, resizeWithAspect, RESIZE_HANDLES, selectInRect, selectionData, serializeCanvas, setEdgeColor, setEdgeEnds, setEdgeEnd, setEdgeLabel, setNodeColor, setNodeLabel, setNodeUrl, edgeMode, makeStrokeNode, smoothStrokePath, strokePathOf, strokesHit,
  breakpointScale, CANVAS_ZOOM_BREAKPOINT_BASE, CANVAS_ZOOM_BREAKPOINT_SLIDER, contentVisibleAt, fartherEdgeEnd, viewForBbox, zoomBreakpointLabel, zoomBreakpointLog,
  snapDistance, snapOffset, snapshot, toScreen, toWorld, normalizeWheelDelta, nudgeStep, unionRect, virtualizeStep, nodeAt, wheelPan, wheelZooms,
  zoomForWheel, zoomStep, minimapModel, viewCenteredOn, freeSpotBelow, boardTextOf,
  type BatchMaps, type CanvasClipboard, type CanvasDoc, type CanvasEdge, type CanvasNode, type CanvasNodeKind, type CanvasSide, type EdgeEndRef, type SnapPoint, type Viewport, type MiniMapModel,
  type AlignKind,
} from '../../src/node-canvas-core.ts'
// 落盘走与 Base 那几块板同一条 REST 口（连哪儿、怎么带 token 不在这里再算一遍）
import { restFetch } from '../net/core/net-rest.ts'
// 面板里那根「中间一条圆」的原生滑杆换成注册表的数值件（− 数字 + 与彩色滑块同一件）
import { controlOf } from '../../src/core-registry.ts'
const AnNumberStepper = controlOf('number')
import { buildConnectionConfig } from '../../src/core-connection-config.ts'
// 执行引擎与这块板之间的桥：按文件名把自己登记上去，引擎侧执行器
// （`index.ts` 的 capability.executor）就能把上游文本落成卡、把板面文本取走
import { registerBoardView } from './bridge.ts'
// 知识库串联：连线上来的文档 → 落一张 [[双链]] 卡（与 的文本落卡同一条 insertCard 路）
import { registerKbWire, splitKbDocRef } from '../kb/core/kb-wire.ts'
// 参数从**这颗节点**读（宿主 `node-content.ts` 递下来的是 `block`，不是我们自己的 prop ——
// 真浏览器量出来的：只吃 prop 的那一版在应用里永远读到空文件名，于是"板挂上了但一块空白"）
import { nodeParamString, oneOf } from '../../src/node-param.ts'
// 控件图标：几何是从他安装包里的图标注册表抽出来的（名单与出处见 alpha-icons.ts 那段注释）
import { IconAlignCenter, IconAlignLeft, IconAlignRight, IconBringToFront, IconCanvasCard, IconCanvasCreateGroup, IconCanvasEraser, IconCanvasFit, IconCanvasHelp, IconCanvasLock, IconCanvasMedia, IconCanvasMinimap, IconCanvasMore, IconCanvasNote, IconCanvasRedo, IconCanvasReset, IconCanvasSettings, IconCanvasUndo, IconCanvasZoomIn, IconCanvasZoomOut, IconCanvasZoomToSelection, IconChevronRight, IconChevronsUpDown, IconClose, IconEdit, IconFile, IconFilePlus, IconGalleryVertical, IconLayoutGrid, IconLink, IconNodes, IconPalette, IconPencil, IconPlay, IconRefresh, IconSendToBack, IconSortAsc, IconSortDesc, IconTrash } from '../../src/node-alpha-icons.ts'
import NodeColors from './NodeColors.vue'
import { useOverlayDismiss } from '../../src/ui-overlay-manager.ts'
import MiniMap from './MiniMap.vue'
// 文本卡里写的是 markdown，所以渲染与点击跳转都吃**那一份**（阅读器/文件列表同一实现）：
// 自己搓一套"卡片里的 markdown"就是给同一个语法两种结果（§0 硬规则 2）。
// 排版类名**两枚一起挂**，与阅读器那两个渲染容器逐字同形（`cap-kbreader__doc cap-chat-dialog__md cap-md-doc`）：
// `.cap-chat-dialog__md` 是 ui-chat-markdown.css 里那 125 条**结构**规则（段落间距、列表缩进、blockquote 的竖条、
// 行内 code 的底片、表格横滚、链接与嵌入链）唯一的挂载点，`.cap-md-doc` 只有字号阶那一档（9 条）。
// 只挂后面那枚的后果是"正文进来了但没有版式"—— 而 jsdom 不加载那份全局 CSS，测不出这一维（锁只能钉接缝，
// 观感那一半要真浏览器读数；本仓那条口径：机器面绿 ≠ 界面能用）。
import { renderMarkdown, handleMarkdownClick, kbAnchorHit } from '../../src/ui-markdown.ts'
import type { MarkdownEnv } from '../../src/ui-markdown.ts'
import { useKbStore } from '../kb/core/kb-store.ts'
import { kbAssetUrl, kbGet } from '../kb/core/kb-knowledge.ts'
// 文件列表那一行的拖拽载荷：MIME 与编解码判据都在 `kb-doc-list/kb-shelf.ts` 一处（§0 硬规则 2），
// 这块板只解不写第二份 —— 两边各写一遍迟早有一处键名漂掉，表现就是"拖进来一张卡都不建"而说不出为什么。
import { KB_NODE_DRAG_MIME, decodeDragNode } from './kb-shelf.ts'
// 笔记卡顶上那张属性表：判据全在 `lib/kb-props.ts` 那一片叶（阅读器同一份），这块板只摆形状。
// 五枚类型图标也是共用的那一套 —— 同一个键在两个屏上两种图标，就是让读者重新学一遍表。
import { IconBinary, IconCalendar, IconCalendarClock, IconCheckSquare, IconHash, IconList, IconText } from '../../src/node-alpha-icons.ts'
import { chipList, chipUnknown, isChipProp, kindOfProp, propText, propsOf, type PropKind } from '../kb/core/kb-props.ts'
import { excalidrawInkPreview, type ExcalidrawInkPreview } from './excalidraw-ink.ts'
// 「此刻是不是深色」这一格不在这里另列一份皮肤名单（判据住 `stores/theme.ts` 那一处）
import { isDarkThemeId } from '../../src/ui-theme.ts'

const props = defineProps<{
  raw?: string, fileName?: string, readOnly?: boolean,
  /** 宿主（`node-content.ts`）递下来的那颗节点：参数就在它的 `widgetValues` 上 */
  block?: { widgetValues?: Record<string, unknown>; nodeId?: string },
  isRunning?: boolean,
}>()
/**
 * 两块来源合成一格：图上这颗节点的参数是权威（`block.widgetValues`），
 * prop 只给"嵌在别处、没有节点可指"的调用方用（测试、以及以后可能的整窗那份）。
 * 合成在一处，是为了让下面所有读点吃的都是**同一个值** —— 两处各读各的就会出现
 * 「面板上文件名写着 A、板上摆的是 B」。
 */
const fileNameOf = computed(() => String(nodeParamString(props.block, 'fileName') || props.fileName || '').trim())
const readonlyFromParam = computed(() => oneOf(nodeParamString(props.block, 'readOnly'), ['false', 'true'] as const, 'false') === 'true')
const emit = defineEmits<{
  (e: 'change', payload: { raw: string, problems: string[] }): void
  (e: 'save', payload: { fileName: string, raw: string }): void
  (e: 'open-node', payload: CanvasNode): void
}>()

/** 他那两条按平台换键的动作（复制卡片 = macOS 的 Alt+拖 / 其余 Ctrl+拖；关吸附同理）走同一份判据 */
function isMacPlatform(): boolean { return /Mac|iPhone|iPad/i.test(typeof navigator !== 'undefined' ? navigator.userAgent : '') }
const rootEl = ref<HTMLDivElement | null>(null)
// 双链 / #标签 的跳转口就在知识 store 那一条（阅读器、文件列表、图谱都走它；这里再造一条
// 就出现"白板里点了跳转，阅读器与图谱不跟着换"—— 那是本仓数过的第二真相形状）
const kb = useKbStore()
const doc = ref<CanvasDoc>({ nodes: [], edges: [] })
const view = ref<Viewport>({ zoom: 1, x: 0, y: 0 })
const selected = ref<string[]>([])
const selectedEdges = ref<string[]>([])
const editingId = ref<string | null>(null)
const menu = ref<{ x: number, y: number, gx: number, gy: number, w?: number, h?: number } | null>(null)
/** 右键一根线时的那张菜单（与卡片那张是两个入口，共用同一套外壳样式）。
 *  `wx/wy` 存的是**按下那一下的世界坐标** —— 他那条 `actionFollowConnection` 要吃它。 */
const edgeMenu = ref<{ id: string, x: number, y: number, wx: number, wy: number } | null>(null)
/**
 * 拖出一根线、松手在**空白处** —— 他那边不是"什么都不发生"：落点开一张小菜单
 * （`actionAddCard` / `actionAddNote`），选了就把新卡接上这根线，关掉没选 = 那根临时线删掉。
 * 我们没有"悬空的线端"这一档数据（`resolveEdge` 要求两端都是卡），所以这里等于是同一效果：
 * 没选就一根线都不落，盘上不会多出悬空边 —— 差别在内部表示，不在屏上行为。
 */
const edgeDrop = ref<{ fromId: string, side: CanvasSide, wx: number, wy: number, x: number, y: number } | null>(null)
const edgeDropNoteName = ref('')
/**
 * 线上那枚标签的**就地编辑**（他 `i9` 那一个类）。标签不是菜单里的输入框，而是线中点那一枚本身：
 * 点一次 = 只选这根线，再点一次 = 进编辑；失焦时**有字就落盘、空就整枚删掉**
 * （他 `blur(){ this.edge.label ? requestSave() : this.destroy() }`，`destroy` 里 `delete edge.label`）。
 */
const editingEdgeLabel = ref<string | null>(null)
let edgeLabelInitial = ''
const edgeLabelEls = new Map<string, HTMLElement>()
function setEdgeLabelEl(id: string, el: unknown): void {
  const node = el as HTMLElement | null
  if (node) edgeLabelEls.set(id, node)
  else edgeLabelEls.delete(id)
}
const problems = ref<string[]>([])
/** 按住空格 = 他那个 `isHoldingSpace`：滚轮改走缩放、拖背景改走平移（画布类工具通用的一档） */
const spaceHeld = ref(false)
/**
 * 只读有两层：节点参数上那层（`props.readOnly`，图主定的）与板上这一颗按钮定的临时层。
 * 合成一格是因为**每一处动作判据都得吃同一份**，两处各判就会出现「按钮说只读、拖还是能动」。
 */
const localReadonly = ref(false)
const isReadonly = computed(() => readonlyFromParam.value || !!props.readOnly || localReadonly.value)
/**
 * 吸附那两档 —— 他插件的默认值就是 `{snapToObjects:!0, snapToGrid:!0}`（现读 app.js 那句
 * `r.apply(i,o.concat([a.sent()]))` 之前的字面量），所以这里也**两档都默认开**，不是"先关着等用户找"。
 * 落点在**这一张白板**（会话内），不写全局设置：他那边是插件级 `saveOptions()`，我们这块板没有那个存储，
 * 造一个全局开关就是§1.6 那种"界面在说它做不到的事"。
 */
const snapToGrid = ref(true)
const snapToObjects = ref(true)
/**
 * 低缩放卸载卡里的内容 = 他那条 `zoomBreakpoint`（现读：基准 `M7=-1.7`、判定 `zoom > M7 - 设置值 || isEditing`，
 * 设置文案「Zoom threshold for hiding card content」）。这一档与吸附那两档同一个待遇：**落在这一张白板上**，
 * 不去造一个全仓设置（他没有，我们也不假装他有）。
 * `zoomedOut` 是另一件事：他那句 `toggleClass("mod-zoomed-out", u <= M7)` 用的是**不含设置值**的基准，
 * 也就是"缩到 31% 以下连卡上面那行名字都不挂"——两条别混。
 */
const zoomBreakpointOption = ref<number>(CANVAS_ZOOM_BREAKPOINT_SLIDER.defaultValue)
const contentMounted = computed(() => contentVisibleAt(view.value.zoom, zoomBreakpointOption.value))
const zoomedOut = computed(() => Math.log2(Math.max(view.value.zoom, 1e-9)) <= CANVAS_ZOOM_BREAKPOINT_BASE)
/** 小地图的投影模型：判据在 canvas-core.minimapModel 一处，这里只喂入 doc/view/size */
const miniModel = computed(() => minimapModel(doc.value, view.value, size.value, { mmW: 200, mmH: 150 }))
/** 拖拽时算出来的那一段吸附：`ox/oy` 是已经加到卡片位置上的总吸附量（辅助线要吃它），`pairs` 是要画的那些点对 */
const snapState = ref<{ ox: number, oy: number, pairs: { src: SnapPoint[], dest: SnapPoint[] }[] } | null>(null)
/**
 * 这块板自己的剪贴板。为什么不是只用系统剪贴板：浏览器不给自定义 MIME，而他那边写的正是
 * `obsidian/canvas` 那一档（`handleCopy` 一句 `clipboardData.setData("obsidian/canvas", ...)`）。
 * 我们同时把**同一份 JSON** 当纯文本写进系统剪贴板（贴到别处拿到的是真内容），
 * 板内这一份保证"在本板复制过就一定贴得回来"，不出现"看着复制了其实贴不出"那一档。
 */
const canvasClipboard = ref<CanvasClipboard | null>(null)
/** 右上角第一颗（他那边叫 quickSettingsButton）：可编辑时开菜单，只读时那一颗本身就是「解除只读」 */
const settingsOpen = ref(false)
const helpOpen = ref(false)
/** 小地图（导航概览）：照 SoulLens「灵境」那种空间画布做的长距离导航配件，默认关，HUD 那颗开 */
const showMini = ref(false)
/**
 * 帮助那一屏的名单 —— **形状照他，一条散文都不留**（现读 app.js 偏移 3188568 那个 `k8`：
 * 14 行，每行只有「一个词 + 几枚 `setting-hotkey`」，`canvas-instruction-label` 与
 * `canvas-instruction-desc` 两头，中间没有任何句子）。我们从前是 21 行整句说明，
 * 用户 2026-10-17 优化要求 1 点的就是这种字：「去掉那些没用的说明，我们不需要那么多说明」。
 *
 * 三条规矩一起守：
 * ① 只列**屏上真做了**的动作（§1.6）—— 他那 14 行里的 `Mod + 拖出 = 按尺寸新建` 从前没做所以不列，
 *    接上之后这一行回到它原本的位置；
 * ② 顺序与措辞跟他的 label 一一对得上（平移 / 横向平移 / 缩放 / 缩放到适合 / 缩放到选中 / 全选 /
 *    加选减选 / 按尺寸新建 / 复制一张拖走 / 锁在一个轴上 / 关闭拖拽吸附 / 移除卡片 / 撤销 / 重做）；
 * ③ 我们多出来的是**明写的超出参照物**（画笔、橡皮、微移、复制粘贴、右键菜单、改线标签、组标题），
 *    他那边没有这几档，所以放在最后，不与上面那一段混排。
 */
const HELP_ROWS = computed<Array<{ label: string, keys: string[] }>>(() => {
  const mod = isMacPlatform() ? '⌘' : 'Ctrl'
  const cloneKey = isMacPlatform() ? 'Alt' : 'Ctrl'
  const noSnapKey = isMacPlatform() ? 'Ctrl' : 'Alt'
  return [
    { label: '平移', keys: ['空格 + 拖', '滚动', '空格 + 滚动'] },
    { label: '横向平移', keys: ['Shift + 滚动'] },
    { label: '缩放', keys: [`${mod} + 滚动`, '空格 + 滚动'] },
    { label: '缩放到适合', keys: ['Shift + 1'] },
    { label: '缩放到选中', keys: ['Shift + 2'] },
    { label: '全选', keys: [`${mod} + A`] },
    { label: '加选 / 减选', keys: ['Shift + 点', 'Shift + 拖'] },
    { label: '按拖出的尺寸新建', keys: [`${mod} + 拖空白`] },
    { label: '复制一张拖走', keys: [`${cloneKey} + 拖`] },
    { label: '锁在一个轴上', keys: ['Shift + 拖'] },
    { label: '关闭拖拽吸附', keys: [noSnapKey] },
    { label: '移除卡片', keys: ['Backspace', 'Delete'] },
    { label: '撤销', keys: [`${mod} + Z`] },
    { label: '重做', keys: [`${mod} + Y`, `${mod} + Shift + Z`] },
    // 他那一侧**行为**里有这一条（app.js 偏移 3253913：双击背景 = 建一张文字卡并直接进输入），
    // 但他那份帮助清单 14 行里没有它。我们把它写上：这一屏刚补的就是"双击就能打字"，不写等于没人找得到。
    { label: '新建一张卡并直接打字', keys: ['双击空白'] },
    // ↓ 超出参照物那一段（Obsidian 自带画板没有自由绘制，也没有这几条热键）
    { label: '画笔', keys: ['P', 'Esc 关'] },
    { label: '橡皮', keys: ['E'] },
    { label: '微移', keys: ['方向键', 'Shift + 方向键'] },
    { label: '复制 / 剪下 / 贴上', keys: [`${mod} + C`, `${mod} + X`, `${mod} + V`] },
    { label: '卡片菜单 / 线菜单', keys: ['右键'] },
    { label: '改线的标签', keys: ['双击线'] },
    { label: '改组的标题', keys: ['双击组'] },
    // 批连：选中**两颗以上**才谈得上"批"—— 拖选中框右侧那一枚圆把手，框里每一颗各接一根线到落点。
    // 这一条也超出参照物（Obsidian 那 14 行里没有），所以排在最后那一段里。
    { label: '批量连线', keys: ['拖选中框右侧那枚'] },
  ]
})

/** 一次拖拽的手势状态（指针按下去到松手之间的那点事） */
type Gesture =
  | { kind: 'pan', sx: number, sy: number, ox: number, oy: number }
  | { kind: 'move', sx: number, sy: number, ox: number, oy: number, ids: string[], moved: boolean, start: CanvasDoc }
  | { kind: 'resize', id: string, box: { x: number, y: number, width: number, height: number }, corner: string }
  /** 多选那一框的整批改尺寸：`box` = 按下那一刻的并集框，`maps` = 每颗的相对映射（判据在 `canvas-core`） */
  | { kind: 'batch', box: { x: number, y: number, width: number, height: number }, corner: string, maps: BatchMaps }
  | { kind: 'marquee', sx: number, sy: number, box: { x: number, y: number, width: number, height: number }, additive: boolean, bySize: boolean }
  /** 画笔那一档：`pts` = 已经走过的**世界**点列（松手时折成一张 draw 卡） */
  | { kind: 'pen', pts: Array<{ x: number, y: number }> }
  /** 橡皮那一档：擦过的笔累在 `eraseRemoved` 里（一次拖 = 一步撤销），手势本身只标个档 */
  | { kind: 'erase' }
  | { kind: 'edge', fromId: string, side: CanvasSide, gx: number, gy: number }
  /**
   * 拖一根线的某一端改接（他 `CanvasEdgeItem.onConnectionPointerdown`）：
   * `startDoc` 是按下那一刻的整份文档（每一帧都从它重算，避免误差累积），
   * `hit` 是这一帧吸到的那颗卡 —— **松手时没有 hit 就把这根线删掉**（他那条 `end(){ p || removeEdge(t) }`）。
   */
  | { kind: 'reattach', id: string, end: 'from' | 'to', startDoc: CanvasDoc, hit: EdgeEndRef | null }
  /**
   * 批连（他 SoulLens 的 `canvas-batch-connection-frame`）：从选中集外框右侧那一枚把手拖出去一根线，
   * 松手落在哪颗卡上，就把 `ids` 里每一颗各接一根线到那颗卡。
   * `ax/ay` = 把手那一个点（选中集外框的右边中点，世界坐标，钉住不随指针走）；
   * `hit` = 这一帧指针吸到的那颗卡（null = 还没落到任何一张卡上）。
   */
  | { kind: 'batchlink', ids: string[], ax: number, ay: number, gx: number, gy: number, hit: string | null }
/** 拖线端期间：根元素挂 `is-connecting`（他那条 `canvasEl.addClass("is-connecting")`，喂给 hover 那条排除式） */
const connecting = ref(false)
let gesture: Gesture | null = null

/* ───────────── 批连（他 SoulLens「灵境」的 `canvas-batch-connection-frame`）─────────────
 * 这一族**不是 Obsidian 自带的那 14 条**：选中两颗以上，选中集外框就成了一枚批连环框 ——
 * 右侧居中一枚圆把手，从它拖出去一根线，松手落在哪颗卡上，框里每一颗各接一根线到那颗卡
 * （现读它安装包里 `assets/Canvas-BcbHnIV7.css` 的那几条 `__handle` / `__line` 几何）。
 * 判据（该落哪些边、为什么跳过、跳过几对）在 `canvas-core.batchLinkPlan` 一处；
 * 这里只摆 DOM 与接指针，不在这儿算第二遍。
 */
/** 那一枚框亮着的那一档：**选中两颗以上**且这块板不是只读（只读不接，也不给那枚把手） */
const batchFrameOn = computed(() => !isReadonly.value && selected.value.length >= 2)
/** 正在批连（喂给把手那一枚的 `[data-dragging]` 与它外面那一圈光环） */
const batchDragging = ref(false)
/** 批连这一帧指针吸到的那颗卡（null = 还没落到任何一张卡上；只喂描边，一个字都不写进文档） */
const batchTargetId = ref<string | null>(null)

/** 拖拽过程中要**画出来**的那两样（marquee 框 / 还没落下的草稿线）—— 必须是 ref，
 *  普通 `let gesture` 不进依赖收集，计算属性不会重算 ⇒ 框画不出来（本笔实测抓到的） */
const marqueeBox = ref<{ x: number, y: number, width: number, height: number } | null>(null)
/**
 * 正在被拖/被改尺寸的那几颗 —— 他每起一个手势就给这些元素 `addClass("is-dragging")`，
 * `end`/`cleanup` 再摘掉（`handleSelectionDrag` 与 `onResizePointerdown` 两条都是这个形状）。
 * 这一档只喂一条观感：拖起来的那一圈投影（见 CSS 里 `is-dragging` 那条）。
 */
const draggingIds = ref<string[]>([])
const draftD = ref<string | null>(null)
/** 从底部那块面板**拖**出来的一张临时卡（还没松手）：sx/sy 是按下的地方，x/y 跟着指针走 */
const spawnDrag = ref<{ kind: CanvasNodeKind, which?: FilePickKind, sx: number, sy: number, x: number, y: number } | null>(null)
/**
 * 底部面板那两颗（笔记 / 媒体）按下去开的不是"一张空卡"，而是**选件那一格**。
 * 他那边是 `N8` / `B8` 两个 `FileSuggestModal` 变体（现读 app.js 偏移 3222055 那一段）：
 *  · 笔记 `showAttachments(false)` ⇒ 名单里只有笔记，`shift+↵` 还能起个新名（`allowCreateNewFile`）；
 *  · 媒体 `showMarkdownAndCanvas(false)` ⇒ 只有附件。
 * 两条选完都走 `createFileNode({pos, size, file})` —— **落点是点出来的那一个**，所以这里要记住 `at`。
 */
type FilePickKind = 'note' | 'media'
const filePicker = ref<{ which: FilePickKind, at: { x: number, y: number }, q: string, i: number } | null>(null)
const filePickerInput = ref<HTMLInputElement | null>(null)
/**
 * 画笔那一档（用户 2026-10-17 点名：「添加上可以画画的画笔功能」）。
 * ⚠ 参照物本体**没有**这一档 —— 自由绘制是 Excalidraw 插件的能力（盘上那份在
 * `F:\Obsidian\小说创作\.obsidian\plugins\obsidian-excalidraw-plugin`，主文件 5MB 的 React 打包，
 * 我们不移植它，也不嵌它：只把"能在板上画一笔"这一档能力做成我们自己的节点型 `draw`）。
 * 这是一处**明写的超出参照物**，不是照抄漏了什么。
 */
const tool = ref<'select' | 'pen' | 'erase'>('select')
/** 画笔档 / 橡皮档都从这一格算 —— 两个布尔"必须不同真"是迟早会破的那种形状 */
const penMode = computed(() => tool.value === 'pen')
const eraseMode = computed(() => tool.value === 'erase')
/** 再点一次当前那颗 = 回到选择档（他工具栏那几颗就是这个手感） */
function setTool(t: 'pen' | 'erase'): void { tool.value = tool.value === t ? 'select' : t }
/** 正在画的这一笔（**屏幕**坐标的 SVG `d`）：画的过程中就得看得见 */
const draftStroke = ref('')
/**
 * 笔宽与笔色（用户 2026-10-17「画笔能在我们里面使用」那一档剩下的两格）。
 * 三档宽度吃 Excalidraw freedraw 的 strokeWidth（1 / 2 / 4），只是我们存的是**世界单位**、
 * 跟着缩放一起放大，与画里其它东西同一档。颜色**不另造一套**：就是卡片菜单那六档
 * （`--canvas-color-N`），所以"画之前选的色"与"画完之后从菜单上的色"是同一条口、同一个字段。
 */
const PEN_WIDTHS = [{ id: 'thin', label: '细', w: 1 }, { id: 'medium', label: '中', w: 2 }, { id: 'thick', label: '粗', w: 4 }]
/** 默认档 = 中（从前这一格叫 `PEN_WIDTH = 2`，散在三处读） */
const PEN_WIDTH = 2
const penWidth = ref(PEN_WIDTH)
/** 空串 = 不上色（跟着前景色走），与卡片菜单那枚「取消上色」同一语义 */
const penColor = ref('')
const penPickerOpen = ref(false)
function togglePenPicker(): void { penPickerOpen.value = !penPickerOpen.value; settingsOpen.value = false; helpOpen.value = false }
function pickPenWidth(w: number): void { penWidth.value = w; penPickerOpen.value = false }
function pickPenColor(c: string): void { penColor.value = c; penPickerOpen.value = false }
/** 橡皮半径按**屏幕**给（除以缩放才是世界单位）：缩到 20% 也不用把鼠标摆得极准 */
const ERASER_SCREEN = 12
/** 擦掉的那些笔（一次拖 = 一步撤销），以及这一步的撤销快照推过没有 */
let eraseRemoved: string[] = []
let erasePushed = false
function eraseAt(wx: number, wy: number): void {
  const hits = strokesHit(doc.value.nodes, wx, wy, ERASER_SCREEN / (view.value.zoom || 1))
    .filter((id) => !eraseRemoved.includes(id))
  if (!hits.length) return
  if (!erasePushed) { pushUndo(); erasePushed = true }
  eraseRemoved.push(...hits)
  doc.value = deleteNodes(doc.value, hits)
  selected.value = selected.value.filter((id) => !hits.includes(id))
}

const undoStack = ref<string[]>([])
const redoStack = ref<string[]>([])
/** 这一阵合并窗口到点为止、同一个 `burstKey` 不再吃新快照（参照物 `wc(pushHistory, 250, !0)`） */
let undoHoldUntil = 0
let undoHoldKey = ''

/**
 * 吃一份撤销快照。`burstKey` 给了就是"这一段是同一个动作的连续重复"（方向键连按：
 * 同一批选中卡 = 同一个 key）—— 窗口内同 key 只把窗口往后推、不吃第二份快照，
 * 于是"连按五下"撤一步就整段回原位。
 * ⚠ 不给 `burstKey` 的调用**永远各算一步**：合并窗口按墙上时钟掐会把"画一笔 + 立刻擦一笔"
 *   这种两件事并成一步（本仓的锁当场把这形抓出来了：擦除那一步撤回来的是"什么都没画"），
 *   那不是合并手势，那是吃掉别人的动作。参照物那边同一形状靠的是他每段手势自己 request 一次。
 */
function pushUndo(burstKey = ''): void {
  // 他的历史栈是 `new V6(100)` ⇒ 100 步，不是我们先前随手写的 80
  const now = Date.now()
  if (burstKey && now < undoHoldUntil && undoHoldKey === burstKey) {
    undoHoldUntil = now + CANVAS_UNDO_COALESCE_MS
    return
  }
  undoHoldKey = burstKey
  undoHoldUntil = now + CANVAS_UNDO_COALESCE_MS
  undoStack.value = [...undoStack.value.slice(-(CANVAS_UNDO_LIMIT - 1)), snapshot(doc.value)]
  redoStack.value = []
}
function undo(): void {
  const prev = undoStack.value.pop()
  if (!prev) return
  redoStack.value = [...redoStack.value, snapshot(doc.value)]
  doc.value = restore(prev)
  emitChange()
}
function redo(): void {
  const next = redoStack.value.pop()
  if (!next) return
  undoStack.value = [...undoStack.value, snapshot(doc.value)]
  doc.value = restore(next)
  emitChange()
}

function emitChange(): void {
  const raw = serializeCanvas(doc.value)
  emit('change', { raw, problems: problems.value })
}
/**
 * 一次落盘。`emit('save')` 与 POST 不是两条写口：**POST 这一处是唯一写盘的人**，
 * emit 只是把同一份内容通报给宿主（画布那颗节点的执行流要读它的现值，而读不该有第二条盘）。
 */
function commit(readout?: string): void {
  emitChange()
  emit('save', { fileName: fileNameOf.value, raw: serializeCanvas(doc.value) })
  // readout：这一次操作的读数（如批连跳过了几对）。它必须**盖过**落盘那句「已存进 …」，
  // 否则用户永远看不到「为什么少了/没接」（2026-10-29 批连锁实测：读到的总是保存那句）。
  void saveToDisk(readout)
}

/* ─────────────────────────── 落盘（*.canvas 住在统一库根，与 *.md 同根）───────────────────────────
 * 「读不出」与「盘上就是这块板」必须分开说（§1.6）。这一段的危险动作是 pull 失败时把画布刷成空的：
 * 用户看到的就不是「取不到」而是「我的卡片全没了」，而他接下来按一下保存就会真的把盘上那份覆盖掉。
 * 所以三条回路上**没有一条会动 doc** —— 只有真读到原文才 load。
 */
const loadState = ref<'idle' | 'loading' | 'ok' | 'missing' | 'failed'>('idle')
const fileMsg = ref('')
/**
 * 那一行改成了**会自己消失的提示**（他那边同一档是 `Notice`：现读 app.js 偏移 1143245 那一句
 * `function e(e,t){void 0===t&&(t=4e3)` ⇒ 默认 4000 毫秒，`setAutoHide` 里 `mouseenter` 暂停、
 * `mouseleave` 续秒，而 `click` 直接 `hide()`）。
 * 从前它常驻在画布左下角：一句「这块白板还没有名字」会一直压在那儿，直到下一次点击被别的话顶掉
 * —— 用户报的「新建出来后下面那行黑灰色小字一直卡在那儿，要点一下才消失」就是这一格。
 * 话还是要说（那是真读数，不是装饰），说完就走。
 */
const CANVAS_NOTE_MS = 4000
let noteTimer: ReturnType<typeof setTimeout> | null = null
function noteArm(): void {
  if (noteTimer) clearTimeout(noteTimer)
  noteTimer = setTimeout(() => { noteTimer = null; fileMsg.value = '' }, CANVAS_NOTE_MS)
}
function notePause(): void {
  if (noteTimer) { clearTimeout(noteTimer); noteTimer = null }
}
watch(fileMsg, (m) => { notePause(); if (m) noteArm() }, { flush: 'sync' })

async function pull(): Promise<void> {
  const name = fileNameOf.value
  if (!name) { loadState.value = 'idle'; return }
  loadState.value = 'loading'
  fileMsg.value = ''
  try {
    const r = await restFetch(buildConnectionConfig(), '/api/knowledge/canvases') as {
      canvases?: Array<{ name: string; raw?: string, unreadable?: string, problems?: unknown }>
    }
    const hit = (r.canvases || []).find((c) => c.name === name)
    if (!hit) { loadState.value = 'missing'; fileMsg.value = `盘上没有「${name}」这块白板，按保存才会建出文件`; return }
    if (String(hit.unreadable || '')) { loadState.value = 'failed'; fileMsg.value = `读不出「${name}」：${hit.unreadable}，先别按保存`; return }
    load(String(hit.raw || '{"nodes":[],"edges":[]}'))
    loadState.value = 'ok'
    // 「节点显示不全」：从盘上取完把整张图摆进视口（fitView 留 10% 边、zoom 不放大过 1）。
    // 只对**没带 raw** 的挂载生效 —— 带 raw 的是嵌用/测试，人家显式给了文档就由人家决定视图；
    // 真实挂载（参数里指着一份 *.canvas）走的就是这条 pull 路径。空板不摆（fit 空图 = 原点）。
    if (!props.raw) fitSoon()
  } catch (e) {
    loadState.value = 'failed'
    fileMsg.value = `取不到「${name}」：${String((e as Error)?.message || e)}，画布没被覆盖`
  }
}

/* ───────────────── 与执行引擎的桥（：白板从纯视图长出接口）─────────────────
 * 引擎那一侧（`index.ts` 的 capability.executor）要把上游文本落成卡、要把板面文本交给下游，
 * 而文档活在这个组件实例里 —— 按文件名把自己登记给 bridge，那两件事就在这块板上办：
 *  · insertCard：只读拒收（返回 false ⇒ 引擎走盘上兜底）；收了就撤销栈 + 落卡（外接框正下方）
 *    + 照常 commit 落盘 —— 与用户亲手插卡走的是同一条路，不另开写口；
 *  · readText：板面当下文本（boardTextOf 口径，与盘上读数同一条拼接规则）。
 * （二分实验已归档：HEAD 基线同样红 ⇒ 挂载链 rest mock 失效是预存环境问题，与 bridge 无关。）
 */
function fitSoon(): void {
  void nextTick(() => { if (doc.value.nodes.length) fit() })
}
function insertExternalCard(text: string): boolean {
  if (isReadonly.value) return false
  pushUndo()
  doc.value = { nodes: [...doc.value.nodes, makeNode('text', freeSpotBelow(doc.value), newCanvasId(), { text })], edges: doc.value.edges }
  commit()
  return true
}
/**
 * 收一张媒体卡（：生成图片/视频产物落画布）。file 引用原样收下 —— file 卡按扩展名
 * 自动分派 image/video 渲染（canvasFileKind），这里不猜类型、不改写地址。
 * 只读拒收（返回 false ⇒ 引擎走盘上兜底）；收了走撤销栈 + commit，与亲手拖进来同一套路。
 */
function insertExternalMedia(url: string): boolean {
  const ref = String(url ?? '').trim()
  if (isReadonly.value || !ref) return false
  pushUndo()
  doc.value = { nodes: [...doc.value.nodes, makeNode('file', freeSpotBelow(doc.value), newCanvasId(), { file: ref })], edges: doc.value.edges }
  commit()
  return true
}
/* ── 本地媒体上传（用户原话「就是添加图片、添加视频，然后拖动连线自动连上新的画布板块」）────
 * 三条路都从这一节走：① 底部菜单两颗 → 挑文件 → 上传 → 落卡（居中下方）；
 * ② 落点菜单两项 → 挑文件 → 上传 → makeNodeAnchored + 自动连边（照 edgeDropAddNote 全形）；
 * ③ 上传 = base64 → POST /api/knowledge/assets → 库内相对路径（附件/a.png），file 卡按
 *    扩展名自动分派图/视频渲染（canvasFileKind），这里不猜类型、不改写地址。
 * 判据在后端 kb-assets.writeKbAsset 一片叶里（穿越 / 名单 / 上限 / 撞名递增），前端只管收发。 */
const mediaInput = ref<HTMLInputElement | null>(null)
const mediaAccept = ref('image/*')
/** 拖线落点菜单挑文件时记下的落点（menu 形态不落就为 null → 落在视野下方，insertExternalMedia 同位） */
let mediaPickDrop: { fromId: string, side: CanvasSide, wx: number, wy: number } | null = null

function pickLocalMedia(kind: 'image' | 'video', drop: { fromId: string, side: CanvasSide, wx: number, wy: number } | null = null): void {
  if (isReadonly.value) { fileMsg.value = '这块板被钉成只读 ⇒ 图片/视频收不进来'; return }
  mediaAccept.value = kind === 'video' ? 'video/*' : 'image/*'
  mediaPickDrop = drop
  mediaInput.value?.click()
}

/** 把选中的本地文件收进库（后端 → `附件/<名>`，撞名自动递增），失败如实说话、不落卡 */
async function uploadMediaFile(f: File): Promise<string | null> {
  const name = String(f?.name || '')
  if (!name) { fileMsg.value = '没收进库：这个文件没有名字'; return null }
  try {
    // **二进制上行**（content-type: octet-stream，name 走 query）：大视频不能走 base64 JSON ——
    // 512MB 文件 → 683MB 字符串再解码，主进程峰值 >1.5GB。后端两端口都在，这条是大的那条。
    const r = await restFetch(buildConnectionConfig(), `/api/knowledge/assets?name=${encodeURIComponent(name)}`, {
      method: 'POST', rawBody: true, body: f, headers: { 'Content-Type': 'application/octet-stream' },
    }) as { ok?: boolean, path?: string, message?: string }
    if (r?.ok === true && r.path) return String(r.path)
    fileMsg.value = `没收进库：${String(r?.message || '被拒（原因见后端）')}`
    return null
  } catch (e) {
    fileMsg.value = `没收进库：${String((e as Error)?.message || e)}`
    return null
  }
}

/**
 * 落卡：drop 有 = 拖线形态（锚在落点上 + 自动连回来源卡，edgeDropAddNote 同一几何）；
 * 无 = 底部菜单形态（落在视野下方，与 insertExternalCard/insertExternalMedia 同位）。
 */
function placeMediaCard(path: string, drop: { fromId: string, side: CanvasSide, wx: number, wy: number } | null = null): void {
  const ref = String(path ?? '').trim()
  if (!ref) return
  pushUndo()
  const id = newCanvasId()
  if (drop) {
    const anchor = oppositeSide(drop.side)
    const n = makeNodeAnchored('file', { x: drop.wx, y: drop.wy }, id, anchor, { file: ref })
    doc.value = {
      nodes: [...doc.value.nodes, n],
      edges: [...doc.value.edges, { id: newCanvasId(), fromNode: drop.fromId, fromSide: drop.side, toNode: id, toSide: anchor }],
    }
  } else {
    doc.value = { nodes: [...doc.value.nodes, makeNode('file', freeSpotBelow(doc.value), id, { file: ref })], edges: doc.value.edges }
  }
  selected.value = [id]
  selectedEdges.value = []
  commit()
}

async function onMediaChosen(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement | null
  const f = input?.files?.[0]
  if (input) input.value = '' // 同一枚 input 选同名文件也要再触发 change，选完必清
  const drop = mediaPickDrop
  mediaPickDrop = null
  if (!f) return
  const path = await uploadMediaFile(f)
  if (!path) return
  placeMediaCard(path, drop)
  fileMsg.value = `收进库一张：${path}`
}

/** 落点菜单那两条：先关菜单记落点，再开文件挑 —— 线还悬着时菜单是挡挑文件那一步的 */
function edgeDropAddMedia(kind: 'image' | 'video'): void {
  const d = edgeDrop.value
  if (!d) return
  edgeDrop.value = null
  edgeDropNoteName.value = ''
  pickLocalMedia(kind, { fromId: d.fromId, side: d.side, wx: d.wx, wy: d.wy })
}
let unregBoardView: (() => void) | null = null
function syncBoardView(): void {
  unregBoardView?.()
  unregBoardView = registerBoardView(fileNameOf.value, {
    insertCard: insertExternalCard,
    insertMedia: insertExternalMedia,
    readText: () => boardTextOf(doc.value),
  })
}
/* ── 串联：连线上来的文档 → 落一张 [[文档名]] 卡 ─────────────────────────
 * 卡文本用 Obsidian 双链同形（白板读的就是知识库的盘，双链在那边点得回去）。
 * 防刷屏：板上已有同链卡片就不再落第二张（同一篇文档连开几次 = 一张卡）。 */
let unwireBoard: (() => void) | null = null
function syncBoardWire(): void {
  unwireBoard?.()
  unwireBoard = registerKbWire(String(props.block?.nodeId ?? ''), (ref) => {
    const name = splitKbDocRef(ref).name
    if (!name) return
    const link = `[[${name}]]`
    if (doc.value.nodes.some((c) => String((c as { text?: string }).text ?? '').includes(link))) return
    insertExternalCard(link)
  })
}
onBeforeUnmount(() => { unregBoardView?.(); unregBoardView = null; unwireBoard?.(); unwireBoard = null })

async function saveToDisk(readout?: string): Promise<void> {
  const name = fileNameOf.value
  if (!name) {
    // 名字就是这块板的身份（`.canvas` 住在统一库根，Obsidian 打开的是同一份文件），所以要不到名字就不落盘，
    // 而不是先落一个假名再让人去改名 —— 改名要连图上那颗节点的参数一起搬，那是另一件麻烦事。
    fileMsg.value = '还没有名字 ⇒ 没往盘上写，请先在「文件名」那一格起个名字'
    return
  }
  const raw = serializeCanvas(doc.value)
  try {
    const r = await restFetch(buildConnectionConfig(), '/api/knowledge/canvases', {
      method: 'POST', body: { name, text: raw },
    }) as { ok?: boolean, message?: string, problems?: unknown }
    if (r.ok !== true) { loadState.value = 'failed'; fileMsg.value = `没存上「${name}」：${String(r.message || '被拒（原因见后端）')}`; return }
    problems.value = Array.isArray(r.problems) ? r.problems.map(String) : []
    loadState.value = 'ok'
    fileMsg.value = readout ?? `已存进 ${name}${problems.value.length ? `（有 ${problems.value.length} 处读不通，见下）` : ''}`
  } catch (e) {
    loadState.value = 'failed'
    fileMsg.value = `没存上「${name}」：${String((e as Error)?.message || e)}`
  }
}

function load(raw: string): void {
  const r = parseCanvas(raw)
  doc.value = r.doc
  problems.value = r.problems
  undoStack.value = []
  redoStack.value = []
}
onMounted(() => { syncBoardView(); syncBoardWire(); load(props.raw || '{"nodes":[],"edges":[]}'); void pull() })
/**
 * 清单没灌过就要去灌一次：`[[双链]]` 是不是"实锚"由 `kb-store` 的那份 `files` 现算
 * （判据 `resolveKbIndex`）。这张图如果只摆了白板这一块板（没有文件列表那块板顺手把清单取回来），
 * 每一条形似的名字都会被渲染成"还未创建 · 点击创建" —— 屏上说得出口、点下去真会建出一篇重复的文档。
 * 已有清单时一个字不重取（不是"每次挂载都拉一遍全库"）。
 */
onMounted(() => {
  // `kb.files` 从 store 上取下来是个 ref（这个 store 的 computed 都是这个形状，与上面 `mdEnv.value` 同源），
  // 直接 `.length` 编不过也不许猜 —— 判据吃的还是那份清单本身
  if (!((kb.files.value as unknown[]) || []).length) void kb.load()
})
/** 参数栏里改了文件名 ⇒ 换一块板去读（不刷新界面也能切）。刻意**不**做"名字一改就写盘"：
 *  改参数与落盘是两件事，后者只由 commit（保存 / Ctrl+S / 手势结束）触发。 */
watch(fileNameOf, () => { selected.value = []; selectedEdges.value = []; syncBoardView(); syncBoardWire(); void pull() })
defineExpose({ load, commit, undo, redo, doc, view, selected, fit, zoomIn, zoomOut, pull, saveToDisk, loadState, fileMsg, miniModel, showMini, toggleMini, pickLocalMedia, uploadMediaFile, placeMediaCard, mediaAccept, setView })

/* ───────────────────────────── 尺寸与坐标 ───────────────────────────── */
const size = ref({ width: 800, height: 600 })
let ro: ResizeObserver | null = null
onMounted(() => {
  measure()
  if (typeof ResizeObserver !== 'undefined' && rootEl.value) { ro = new ResizeObserver(() => measure()); ro.observe(rootEl.value) }
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerCancel)
  window.addEventListener('keydown', onKey)
  window.addEventListener('keyup', onKeyUp)
})
onBeforeUnmount(() => {
  ro?.disconnect()
  notePause()
  viewTarget = null
  if (viewRaf) { cancelAnimationFrame(viewRaf); viewRaf = 0 }
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', onPointerCancel)
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('keyup', onKeyUp)
})
function measure(): void {
  const el = rootEl.value
  if (!el) return
  const w = el.clientWidth || 0
  const h = el.clientHeight || 0
  if (w > 0 && h > 0) { size.value = { width: w, height: h }; measured.value = true }
}

/** 屏幕（相对画布）→ 图坐标 */
function world(clientX: number, clientY: number): { x: number, y: number } {
  const rect = rootEl.value?.getBoundingClientRect()
  const sx = clientX - (rect?.left || 0)
  const sy = clientY - (rect?.top || 0)
  const v = view.value
  return { x: (sx - size.value.width / 2) / v.zoom - v.x, y: (sy - size.value.height / 2) / v.zoom - v.y }
}
function screenOf(gx: number, gy: number): { x: number, y: number } { return toScreen(gx, gy, view.value, size.value) }
/** 此刻视野里那一块（图坐标）。他那边吸附的候选先按它筛一遍（`getViewportNodes()`），
 *  卡多了的时候不是全库跟着跑 —— 这条既是手感也是性能，两处都省。 */
function viewportRect(): { x: number, y: number, width: number, height: number } {
  const a = toWorld(0, 0, view.value, size.value)
  const b = toWorld(size.value.width, size.value.height, view.value, size.value)
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) }
}

/* ───────────────────────────── 渲染用的派生数据 ───────────────────────────── */
/**
 * 虚拟化（性能那一半，照他 `virtualize` 那一段）：视野外的卡**不进 DOM**，
 * 新进入视野的每帧最多挂 10 颗、用不完下一帧再来（`retarget` 自己续一帧）。
 * 这一档之前完全缺席：满图几十张卡时我们每帧全量渲染。判据在 `virtualizeStep`（canvas-core），
 * 这里只管"什么时候重算"和"挂不上的那一帧别白等"。
 */
const rendered = ref<Set<string>>(new Set())
/** 只有量到真实窗口尺寸才敢裁（jsdom 与未挂载时拿不到，那些环境一律不裁） */
const measured = ref(false)
/** 第一次重算之前一律全画：不做这一格就是"打开白板先空一帧"，那是比慢更坏的手感 */
const virtualized = ref(false)
let vRaf = 0
function retarget(): void {
  vRaf = 0
  // 没量到真实尺寸之前一律全画（`measure()` 拿不到 clientWidth 就是没量到）。
  // 拿一个**假想的** 800×600 去裁剪，真窗口更大时会把用户看得见的卡藏掉 —— 那比不裁更糟。
  if (!measured.value) return
  const vp = viewportRect()
  const visible: string[] = []
  for (const n of doc.value.nodes) {
    // 组永远挂着：它的框是子卡算出来的、标题要一直看得见（他那边组也是一个 DOM 卡，同样按视野筛，
    // 但把标题条裁没会让"分组标题突然消失"，这一处我们选保住）。
    if (n.type === 'group' || rectsIntersect(vp, nodeRect(n))) visible.push(n.id)
  }
  // 只选了一颗 ⇒ 视野外也保住（他那句 `1 === c.size`）；正在编辑的那颗同理（看不见却还在编辑更糟）。
  const keepExtra: string[] = []
  if (selected.value.length === 1) keepExtra.push(selected.value[0])
  if (editingId.value) keepExtra.push(editingId.value)
  const r = virtualizeStep(rendered.value, visible, keepExtra)
  rendered.value = r.keep
  virtualized.value = true
  if (r.more) scheduleRetarget()
}
function scheduleRetarget(): void {
  if (vRaf) return
  if (typeof requestAnimationFrame === 'undefined') { retarget(); return }
  vRaf = requestAnimationFrame(() => retarget())
}
watch([doc, view, size, selected, editingId], () => scheduleRetarget())
onMounted(() => scheduleRetarget())
onBeforeUnmount(() => {
  if (vRaf && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(vRaf)
  vRaf = 0
})

/**
 * 卡片按**世界坐标**摆：left/top/width/height 就是卡在图上的原值，
 * 缩放/平移由世界层那一枚 transform 统一做（`.cap-canvas__world` 的 :style，与 toScreen 同式）。
 * 从前这里全部 ×zoom 折算成屏幕坐标 —— pan/zoom 每帧对**全部可见卡**重算并写 style，
 * 每一颗都触发重排，这就是用户报的「很卡」；现在 pan/zoom 只更新一个合成层属性，卡片零重排。
 */
const nodeEls = computed(() => doc.value.nodes.filter((n) => n.type !== 'draw' && (!virtualized.value || rendered.value.has(n.id))).map((n) => {
  const color = resolveCanvasColor(n.color)
  return {
    n,
    left: n.x,
    top: n.y,
    width: n.width,
    height: n.height,
    color,
    title: groupTitleOf(n),
    // 卡片上方那行名字（他 `updateNodeLabel`：文件卡 = 短名、链接卡 = 网址；文本卡与组没有这一枚）
    cardLabel: n.type === 'file' ? canvasFileShortName(n.file) : (n.type === 'link' ? String(n.url || '') : ''),
    // 他算前景档之前先把颜色折成字面量（读元素上的计算值），所以这里也先算字面量再判亮度
    fg: groupLabelForegroundClass(resolvedColorHex(n.color)),
  }
}))
/**
 * 画出来的那些笔：**在 SVG 那一层画**，不进 DOM 卡片那一圈。
 * 为什么：一张 DOM 卡就是一个元素，几百笔下去把虚拟化那层努力省下来的东西又全还回去了。
 * 每条只挂一枚 `translate + scale`（点存的是卡内局部坐标）⇒ 缩放/平移/跟着卡走三件事一次到位。
 */
const strokeEls = computed(() => doc.value.nodes
  .filter((n) => n.type === 'draw' && (!virtualized.value || rendered.value.has(n.id)))
  .map((n) => {
    const p = screenOf(n.x, n.y)
    return {
      n,
      id: n.id,
      d: strokePathOf(n),
      tx: p.x,
      ty: p.y,
      scale: view.value.zoom,
      w: Number(n.strokeWidth) || PEN_WIDTH,
      color: resolveCanvasColor(n.color),
      selected: selected.value.includes(n.id),
    }
  }))
/**
 * `.canvas-interaction-path` 是 24 单位的**透明命中区**（`pointer-events: stroke`，cursor grab），
 * `.canvas-display-path` 才是那根 2 单位的可见线（`pointer-events: none`）。
 * 我们先前只有一条 var(--an-space-0) 的线还兼着命中区 ⇒ 想点中一根线得压中那 2 个像素，这是他那边明确分开做的事。
 * 箭头按锚点所在边转 `J7` 那几度，标签摆在这条**贝塞尔**的 t=0.5 处（不是两端点的中点 —— 线是弯的）。
 */
const edgeEls = computed(() => doc.value.edges.map((e) => {
  const r = resolveEdge(doc.value, e)
  if (!r) return null
  const a = screenOf(r.from.x, r.from.y)
  const b = screenOf(r.to.x, r.to.y)
  const from = { ...r.from, x: a.x, y: a.y }
  const to = { ...r.to, x: b.x, y: b.y }
  const curve = edgeCurve(from, to)
  const ends = edgeEnds(e)
  const arrows: Array<{ side: string, x: number, y: number, rot: number }> = []
  if (ends.from) arrows.push({ side: from.side, x: from.x, y: from.y, rot: CANVAS_ARROW_ROTATION[from.side] })
  if (ends.to) arrows.push({ side: to.side, x: to.x, y: to.y, rot: CANVAS_ARROW_ROTATION[to.side] })
  const label = String(e.label || '')
  return {
    e,
    d: curve.d,
    arrows,
    hasArrow: ends.from || ends.to,
    label: (label || editingEdgeLabel.value === e.id)
      ? { text: label, at: bezierPoint(from, curve.cp1, curve.cp2, to, 0.5) }
      : null,
    color: resolveCanvasColor(e.color),
  }
}).filter(Boolean) as Array<{
  e: CanvasEdge,
  d: string,
  arrows: Array<{ side: string, x: number, y: number, rot: number }>,
  hasArrow: boolean,
  label: { text: string, at: { x: number, y: number } } | null,
  color: string | null,
}>)
const marqueeStyle = computed(() => {
  const b = marqueeBox.value
  if (!b) return null
  const p = screenOf(b.x, b.y)
  return { left: `${p.x}px`, top: `${p.y}px`, width: `${b.width * view.value.zoom}px`, height: `${b.height * view.value.zoom}px` }
})
/**
 * 吸附辅助线（他 `renderSnapPoints`：每"组"= 同一 key 上那批源点 + 它们对齐的那批目标点，
 * 源点先整体平移吸附量，再把这组点的最外侧连成一条线，每个点上一枚圆）。
 * 我们这块板的每一张卡是**按屏幕坐标摆的**（世界层自己不做 transform），所以这里把点换算到屏幕，
 * 再把他的 `r=4` / `stroke-width:0.0625rem` 那两档按缩放乘回去 —— 不乘就等于他在 200% 时线粗 var(--an-space-0)、我们仍 0.0625rem。
 */
const snapGeo = computed(() => {
  const s = snapState.value
  if (!s) return null
  const z = view.value.zoom
  const lines: Array<{ x1: number, y1: number, x2: number, y2: number }> = []
  const dots: Array<{ cx: number, cy: number }> = []
  for (const m of s.pairs) {
    const pts = [...m.src.map((p) => ({ x: p.x + s.ox, y: p.y + s.oy })), ...m.dest]
    if (!pts.length) continue
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const p of pts) {
      const q = screenOf(p.x, p.y)
      dots.push({ cx: q.x, cy: q.y })
      x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y)
    }
    lines.push({ x1: x0, y1: y0, x2: x1, y2: y1 })
  }
  return { lines, dots, r: 4 * z, lw: Math.max(1 * z, 0.5) }
})
/** 从底部面板拖出来的那张临时卡：跟着指针走，尺寸就是那一档的默认尺寸（他 `dragTempNode` 的读数） */
const ghostBox = computed(() => {
  const s = spawnDrag.value
  if (!s || !rootEl.value) return null
  const w = world(s.x, s.y)
  const p = screenOf(w.x, w.y)
  const d = CANVAS_DEFAULT_SIZE[s.kind]
  return { left: `${p.x - (d.width * view.value.zoom) / 2}px`, top: `${p.y - (d.height * view.value.zoom) / 2}px`, width: `${d.width * view.value.zoom}px`, height: `${d.height * view.value.zoom}px` }
})

/* ───────────────────────────── 交互 ───────────────────────────── */
/**
 * 滚轮 —— 逐条照他的 `onWheel`（现读 obsidian.asar canvas 段）：
 *  · `deltaMode` 先折算成像素（LINE ×40 / PAGE ×800）；
 *  · **裸滚轮是平移**，只有 ctrl/⌘（= 触摸板捏合）或按住空格才缩放；
 *  · 缩放走 log2 空间（`zoomBy(-deltaY/300)`），**放大锚在光标、缩小锚在世界原点 (0,0)**
 *    —— 那条"往一个方向滚过去再滚回来不回到原位"在他的图上实拍到过一次，现在它有了出处，不是我们的 bug；
 *  · Shift + 只有 deltaY 的那一档 = 横向平移（他那句 `e.shiftKey&&0===a` 加的是 tx）。
 */
/* ───────────── 视口缓动（他那条 `markViewportChanged` + rAF 循环） ─────────────
 * 他那一条每帧 `o = 0.984**dt`、`a = 1 - o`，**缩放走 log2 空间插值**（`u += m*a`），
 * 平移 `x += (tx - x)*a`（现读 app.js 偏移 3241037 那一段；`zoomBy` 只写 `tZoom` 与 `zoomCenter`，
 * 真正跳变的是这一条循环）。我们这里同一件事：目标视口由**已有那几条算式**算出来
 * （滚轮锚光标、工具栏锚视口正中、适合整张走 `fitView`……），只把"一步跳过去"换成"逐帧靠过去"。
 * ⚠ 没有 `matchMedia` 的环境（jsdom 那几把锁）拿不到动效偏好 ⇒ 直接落位，不假装在动。
 */
const VIEW_EASE_PER_MS = 0.984
const VIEW_EPS_ZOOM = 1e-4
const VIEW_EPS_PAN = 0.5
let viewTarget: Viewport | null = null
let viewRaf = 0
let viewLast = 0
function viewAnimates(): boolean {
  try {
    return typeof window.matchMedia === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch { return false }
}
/** 一步到位（读档、以及"用户抓住了画面"那两类：平移跟手不许有滞后） */
function setView(v: Viewport): void {
  viewTarget = null
  if (viewRaf) { cancelAnimationFrame(viewRaf); viewRaf = 0 }
  view.value = v
}
/** 逐帧靠过去；已有循环在跑时**只换目标**（连续滚轮因此是一条平滑的加速，而不是十次跳动） */
function glideView(to: Viewport): void {
  if (!viewAnimates()) { setView(to); return }
  viewTarget = to
  if (viewRaf) return
  viewLast = performance.now()
  const step = (now: number): void => {
    const t = viewTarget
    const cur = view.value
    if (!t) { viewRaf = 0; return }
    const dt = Math.max(0, now - viewLast)
    viewLast = now
    const a = 1 - Math.pow(VIEW_EASE_PER_MS, dt)
    const z0 = Math.log2(Math.max(cur.zoom, 1e-9))
    const m = Math.log2(Math.max(t.zoom, 1e-9)) - z0
    if (Math.abs(m) < VIEW_EPS_ZOOM && Math.abs(t.x - cur.x) < VIEW_EPS_PAN && Math.abs(t.y - cur.y) < VIEW_EPS_PAN) {
      viewTarget = null; viewRaf = 0; view.value = { ...t }; return
    }
    view.value = { zoom: Math.pow(2, z0 + m * a), x: cur.x + (t.x - cur.x) * a, y: cur.y + (t.y - cur.y) * a }
    viewRaf = requestAnimationFrame(step)
  }
  viewRaf = requestAnimationFrame(step)
}
/** 增量平移：滚轮平移那一档要**带着还没走完的缩放一起走**，所以目标也得跟着挪，不能把循环掐掉 */
function shiftView(dx: number, dy: number): void {
  view.value = { zoom: view.value.zoom, x: view.value.x + dx, y: view.value.y + dy }
  if (viewTarget) viewTarget = { ...viewTarget, x: viewTarget.x + dx, y: viewTarget.y + dy }
}

function onWheel(e: WheelEvent): void {
  const dy = normalizeWheelDelta(e.deltaY, e.deltaMode)
  const dx = normalizeWheelDelta(e.deltaX, e.deltaMode)
  e.preventDefault()
  const z = view.value.zoom
  if (wheelZooms({ ctrlKey: e.ctrlKey, metaKey: e.metaKey, deltaY: dy, deltaX: dx, spaceHeld: spaceHeld.value, wheelDeltaY: (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY })) {
    const next = zoomForWheel(z, dy)
    if (next === z) return
    const a = dy < 0 ? world(e.clientX, e.clientY) : { x: 0, y: 0 }
    // 目标按**最终那一档缩放**算锚点（放大锚光标、缩小锚世界原点 —— 他那两条），缓动只负责走过去
    glideView({
      zoom: next,
      x: (a.x + view.value.x) * (z / next) - a.x,
      y: (a.y + view.value.y) * (z / next) - a.y,
    })
    return
  }
  const panX = dx === 0 && e.shiftKey ? dy : dx
  shiftView(-wheelPan(panX, z), -wheelPan(dy, z))
}
/**
 * 工具栏那两颗加的是**目标那一档**，不是当前这一帧那一档。
 * 他那一条 `zoomBy(e){ tZoom += e }` 加的就是 `tZoom`（目标），连按两下 = 两档；
 * 从前我们读的是当前值 ⇒ 缓动一起来，手快按两下第二下只到第一档（本笔实测：目标 200% 停在 141%）。
 */
function zoomIntent(): number { return viewTarget ? viewTarget.zoom : view.value.zoom }
function zoomIn(): void { glideView({ ...view.value, zoom: zoomStep(zoomIntent(), 1) }) }
function zoomOut(): void { glideView({ ...view.value, zoom: zoomStep(zoomIntent(), -1) }) }
/** 他那一颗 `lucide-rotate-cw` 的 label 是 Reset zoom，实现是 `zoomBy(-this.zoom)` ⇒ 回到 log2=0，也就是 100% */
function zoomReset(): void { glideView({ ...view.value, zoom: clampZoom(1) }) }
function fit(): void { glideView(fitView(doc.value, size.value)) }
/**
 * Shift+2 = 缩放到**选中那一批**（他那条 `actionZoomToSelection`）。
 * 没选东西时不许"退化成适合整张"—— 那会让一句"选中了 0 张"的界面做出你没要求的动作，
 * 所以给一句人话，不动画面。
 */
function zoomToSelection(): void {
  if (!selected.value.length) { fileMsg.value = '没有选中的卡片可放大（Shift+1 是缩放到适合整张）'; return }
  const b = nodesBBox(doc.value, selected.value)
  if (!b || !b.width || !b.height) return
  glideView({ zoom: clampZoom(Math.min(size.value.width / (1.1 * b.width), size.value.height / (1.1 * b.height), 1)), x: -(b.x + b.width / 2), y: -(b.y + b.height / 2) })
}
/** 小地图开关（HUD 那一颗只管这个布尔，概览本身摆右下角） */
function toggleMini(): void { showMini.value = !showMini.value }
/** 小地图点一下/拖一下：把那点的世界坐标喂给视口缓动，瞬移过去（缩放档不变） */
function onMiniNavigate(wx: number, wy: number): void { glideView(viewCenteredOn(wx, wy, view.value.zoom)) }

/** Mod 那一格怎么读：mac 上是 ⌘、别处是 Ctrl —— 与帮助面板里那几行同一个判据 */
function modHeld(e: MouseEvent): boolean { return isMacPlatform() ? e.metaKey : e.ctrlKey }

function onBackgroundDown(e: PointerEvent): void {
  closePopovers()
  // ★ 右键/中键在背景上不起框选（，用户报「右键功能没有做出来」的成因之一）：
  // 菜单由 contextmenu 那一条摆。从前 button 2 也照起 marquee —— 右键一按先清了选中集
  // 又起一个看不见的框，手势与菜单打架，屏上就是「菜单弹不出来」。
  if (e.button !== 0) return
  // 按住空格拖 = 平移（他那句 `isHoldingSpace` 的另一半；裸拖背景仍是框选）
  if (spaceHeld.value && !isReadonly.value) {
    gesture = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: view.value.x, oy: view.value.y }
    return
  }
  const w = world(e.clientX, e.clientY)
  // 橡皮档：落在背景上的是"擦这一片"，同样不起框选
  if (eraseMode.value) {
    eraseRemoved = []
    erasePushed = false
    gesture = { kind: 'erase' }
    eraseAt(w.x, w.y)
    return
  }
  // 画笔档：落在背景上的是**一笔**，不是框选，也不清选中集（画完这一笔还要看得见刚才选的那批）
  if (penMode.value) {
    const p0 = screenOf(w.x, w.y)
    gesture = { kind: 'pen', pts: [{ x: w.x, y: w.y }] }
    draftStroke.value = `M ${p0.x} ${p0.y}`
    return
  }
  if (!e.shiftKey) { selected.value = []; selectedEdges.value = [] }
  pickedAtStart = e.shiftKey ? selected.value.slice() : []
  gesture = { kind: 'marquee', sx: w.x, sy: w.y, box: { x: w.x, y: w.y, width: 0, height: 0 }, additive: e.shiftKey, bySize: modHeld(e) && !isReadonly.value }
}

function onNodeDown(e: PointerEvent, n: CanvasNode): void {
  if (isReadonly.value) return
  // 正在改这一颗的标题、或正在**打字**的那一颗：落在它身上的鼠标是给光标定位用的，
  // 不能顺手变成"抓住这一组拖"，也不能把编辑态掐掉（从前这两格合成一句只保了标题那一半，
  // 于是新建一张卡刚聚焦、手一碰卡身编辑器就没了 —— 「框里打不了字」的另一半成因）。
  if (editingLabelId.value === n.id || editingId.value === n.id) return
  // ★ 右键不吃左键手势：右键在卡上 = 只把它选上（他 `CanvasNodeInteraction` 同款，
  // 随后的 contextmenu 在卡所在位置摆菜单；已选中的那批保持不动，批量菜单照出）。
  // 从前 button 2 也照起 move 手势 —— 右键轻轻一晃就把卡拖走了，这是「右键功能没有做出来」
  // 的另一半成因。中键不参与这一格（不平移也不拖卡）。
  if (e.button === 2) {
    if (!selected.value.includes(n.id)) selected.value = e.shiftKey ? [...selected.value, n.id] : [n.id]
    return
  }
  if (e.button !== 0) return
  e.stopPropagation()
  closePopovers()
  editingId.value = null
  const w = world(e.clientX, e.clientY)
  let ids = selected.value
  if (!ids.includes(n.id)) ids = e.shiftKey ? [...ids, n.id] : [n.id]
  else if (e.shiftKey) ids = ids.filter((i) => i !== n.id)
  // 拖的那一批 = 选中集 + 组里那些卡（他 `handleSelectionDrag` 开头那一段）。
  // 注意**不改 selected**：他点选一颗组时屏上选中的就是那一颗组，子卡只是被带走。
  const batch = dragBatch(doc.value, ids)
  // 他帮助面板那行 `labelCloneCard`：macOS 是 Alt+拖、其余平台是 Ctrl+拖 ——
  // 语义是"留下原件、拖出副本"，所以选中的是副本，原件不动也不进选中集。
  const cloneMod = isMacPlatform() ? e.altKey : e.ctrlKey
  if (cloneMod) {
    pushUndo()
    const c = cloneNodes(doc.value, batch, newCanvasId)
    doc.value = c.doc
    selected.value = c.ids
    selectedEdges.value = []
    gesture = { kind: 'move', sx: w.x, sy: w.y, ox: w.x, oy: w.y, ids: c.ids, moved: false, start: doc.value }
    draggingIds.value = [...c.ids]
    return
  }
  selected.value = ids
  selectedEdges.value = []
  gesture = { kind: 'move', sx: w.x, sy: w.y, ox: w.x, oy: w.y, ids: batch, moved: false, start: doc.value }
  draggingIds.value = [...batch]
}

function onResizeDown(e: PointerEvent, n: CanvasNode, corner: string): void {
  if (isReadonly.value) return
  e.stopPropagation()
  pushUndo()
  gesture = { kind: 'resize', id: n.id, box: { x: n.x, y: n.y, width: n.width, height: n.height }, corner }
  draggingIds.value = [n.id]
}

/**
 * 多选那一框的八枚把手：按下之后走的是**整批映射**（每颗按相对位置跟着缩放 + 位移），
 * 不是逐颗 resize —— 后者会把一堆卡全钉在各自的左上角，整批的排布当场散掉。
 * 起点框 = 选中那些颗的并集（他那枚跟随选中框的 `interactionEl` 吃的就是这个 bbox）。
 */
function onBatchResizeDown(e: PointerEvent, corner: string): void {
  if (isReadonly.value || selected.value.length < 2) return
  e.stopPropagation()
  const set = new Set(selected.value)
  const box = unionRect(doc.value.nodes.filter((n) => set.has(n.id)).map((n) => nodeRect(n)))
  if (!box) return
  pushUndo()
  const maps = batchMaps(doc.value, selected.value, box)
  gesture = { kind: 'batch', box, corner, maps }
  // 他那一条是给**这一批每一颗**都挂上 is-dragging（cleanup 里逐颗摘），不是只给选中框
  draggingIds.value = [...maps.ids]
}

/**
 * 双击 `bottom` / `right` 那两枚把手 = 按内容收尺寸。他那边**只有这两枚**挂 dblclick
 * （`("bottom"!==e&&"right"!==e)||t.addEventListener("dblclick",…)`），四个角与另两条边都没有 ——
 * 所以这里也照这个不对称形状来，不给八枚都加上（那是八个假开关）。
 * 量的是那张卡**真的占多高/多宽**（`scrollHeight` 换成世界单位），不是猜一个数；
 * 量不到（<=0，例如没有布局的环境）就一个字不改并说一句人话 —— 静默"收好了"是本仓点名的假话形状。
 */
/** 改完宽度之后要等**两样**才量得到新布局：Vue 把 DOM 写完（nextTick），浏览器再排一次布局（rAF）。
 *  他那侧 `render()` 是同步的，所以同一支循环在他那里不需要这一层。 */
function settled(): Promise<void> {
  return new Promise<void>((res) => {
    void nextTick(() => {
      // 两帧：卡的位置与尺寸是我们自己那条 rAF 管线（scheduleRetarget）写进 style 的，
      // 一帧时快时慢 —— 只等一帧会量到**上一档宽度**的布局，二分值因此会收到过窄的那一档（连跑全族时实测到）。
      requestAnimationFrame(() => requestAnimationFrame(() => res()))
    })
  })
}

async function onResizerDblclick(n: CanvasNode, h: string): Promise<void> {
  if (isReadonly.value) return
  if (h !== 'bottom' && h !== 'right') return
  const inner = (): HTMLElement | null => {
    const card = rootEl.value?.querySelector(`[data-node-id="${n.id}"]`)
    return (card?.querySelector('.cap-canvas__text, .cap-canvas__file, .cap-canvas__link') as HTMLElement | null) ?? null
  }
  const el = inner()
  // 卡片按世界坐标布局，scrollHeight 本来就是世界单位的布局值（CSS transform 不参与布局）
  // ⇒ 不再除缩放。从前卡片按屏幕尺寸布局才需要那一除。
  if (!el) { fileMsg.value = '那张卡不在屏上，没改'; return }

  if (h === 'bottom') {
    // 高度这一条一量就够：宽度没动 ⇒ 换行不变，内容占多高就长多高
    const measured = el.scrollHeight || 0
    if (!(measured > 0)) { fileMsg.value = '量不到那张卡的内容尺寸，没改'; return }
    pushUndo()
    doc.value = resizeNode(doc.value, n.id, { x: n.x, y: n.y, width: n.width, height: Math.max(CANVAS_NODE_MIN, Math.round(measured + 24)) })
    commit()
    return
  }

  // 宽度这一条是**搜**出来的（判据在 `fitWidthToContent` 一处）：先压成 0.0625rem 高量出"不受宽度约束的全高"，
  // 再二分找"高度还放得下那个全高的最窄宽度"。搜期间的中间态最后整份擦掉（不留半搜状态）。
  const prevHeight = el.style.height
  el.style.height = '0.0625rem'
  // ⚠ 量到 0 就是**没有布局**（jsdom、卡被虚拟化摘掉、内容还没挂上），不是"内容刚好 0 高"：
  // 他那侧的同类守卫是 `if (!r.isShown()) return`。所以这里先看原始读数再决定，0 直接收口说一句人话。
  let natural = 0
  try { natural = el.scrollHeight || 0 } finally { el.style.height = prevHeight }
  if (!(natural > 0)) { fileMsg.value = '量不到那张卡的内容尺寸，没改'; return }
  const needed = natural + 1
  const startDoc = doc.value
  const start = Math.round(n.width)
  const probe = async (w: number): Promise<number> => {
    doc.value = resizeNode(startDoc, n.id, { x: n.x, y: n.y, width: w, height: n.height })
    await settled()
    const e2 = inner()
    // 同上：量不到就报"永远放不下"，让判据那边整条回退原宽度 —— 绝不在量不到的时候收窄一张卡
    const h2 = e2 ? e2.scrollHeight || 0 : 0
    return h2 > 0 ? h2 : Number.POSITIVE_INFINITY
  }
  const fitted = await fitWidthToContent({ measure: probe, neededHeight: needed, startWidth: start })
  doc.value = startDoc
  if (fitted === start) { fileMsg.value = '已经是最窄放得下的宽度，没改'; return }
  pushUndo()
  doc.value = resizeNode(startDoc, n.id, { x: n.x, y: n.y, width: fitted, height: n.height })
  commit()
}

/** 从某条边的圆点拖出去 = 拉一根新线（他那边的连线手势） */
function onEdgeHandleDown(e: PointerEvent, n: CanvasNode, side: CanvasSide): void {
  if (isReadonly.value) return
  e.stopPropagation()
  const w = world(e.clientX, e.clientY)
  gesture = { kind: 'edge', fromId: n.id, side, gx: w.x, gy: w.y }
}

/* ───────────── 批连手势（他 `canvas-batch-connection-frame` 那一族） ───────────── */
/**
 * 批连这一帧吸到的那颗卡。两条判据：
 *  ① 指针那一点**真的在一张卡上**（`nodeAt`，与单根连线同一个命中判据，不另设一套）；
 *  ② **组不算落点** —— 他那边组参与不了连线（我们这块板的四枚连线圆点也不给组），
 *     而组的框里往往是大片空白：不挑掉的话"落在组里那一块空地"会被算成接到了那颗组。
 * 来源名单里的那些颗也不当落点（那一批自己接自己没有意义，判据在 `batchLinkPlan` 里再数一遍）。
 */
function batchLinkHit(at: { x: number, y: number }): string | null {
  const n = nodeAt(doc.value, at.x, at.y)
  return n && n.type !== 'group' && !selected.value.includes(n.id) ? n.id : null
}

/**
 * 从那枚把手按下去 = 起一个批连手势。
 * 起点 = 选中集外框的**右边中点**（他那枚把手长在框右侧正中，线就从那儿长出）；
 * 这里钉的是世界坐标 —— 指针怎么挪、缩放怎么变，起点都不跟着走（他 `__line` 也是钉在框上的）。
 * ⚠ 这一步**不推撤销**：一根线都没接上的话不许在撤销栈上留一格空的（与 `onResizeDown` 那一族不同，
 * 那里按下就注定要改；这里按下之后完全可能落在空地上）。
 */
function onBatchLinkDown(e: PointerEvent): void {
  if (isReadonly.value || selected.value.length < 2) return
  e.stopPropagation()
  const set = new Set(selected.value)
  const box = unionRect(doc.value.nodes.filter((n) => set.has(n.id)).map(nodeRect))
  if (!box) return
  const w = world(e.clientX, e.clientY)
  connecting.value = true
  batchDragging.value = true
  gesture = { kind: 'batchlink', ids: [...selected.value], ax: box.x + box.width, ay: box.y + box.height / 2, gx: w.x, gy: w.y, hit: null }
}

/** 批连那一句话怎么开口（他只管读数，别的什么都不做） */
function batchLinkReadout(added: number, dup: number, self: number): string {
  const parts = [`接上 ${added} 根线`]
  if (dup) parts.push(`${dup} 对之间已经有线，没接第二根`)
  if (self) parts.push(`${self} 颗是落点自己，跳过`)
  return `批连：${parts.join('；')}`
}

/** 四枚连线圆点挂在哪四条边上（角上没有 —— 他那边 `["top","right","bottom","left"]` 那一圈才建圆点）。
 *  模板与 `CanvasSide` 共读这一份，不在两处各写一遍名单。 */
const EDGE_SIDES: CanvasSide[] = ['top', 'right', 'bottom', 'left']

/**
 * 选中一根线 ⇒ 它的两端各给一枚可拖的把手（他那边是选中框上的那四枚连接点，
 * 由 `fv(点, 起点锚) > fv(点, 终点锚)` 决定改哪一头；我们直接把两枚把手摆在两个锚点上，
 * 抓哪端就改哪端 —— 同一件事，少一层"猜他要哪头"）。
 */
const edgeEndEls = computed(() => {
  if (isReadonly.value) return [] as { id: string, end: 'from' | 'to', x: number, y: number }[]
  const out: { id: string, end: 'from' | 'to', x: number, y: number }[] = []
  for (const id of selectedEdges.value) {
    const e = doc.value.edges.find((x) => x.id === id)
    const r = e ? resolveEdge(doc.value, e) : null
    if (!e || !r) continue
    const a = screenOf(r.from.x, r.from.y)
    const b = screenOf(r.to.x, r.to.y)
    out.push({ id, end: 'from', x: a.x, y: a.y }, { id, end: 'to', x: b.x, y: b.y })
  }
  return out
})

function onEdgeEndDown(e: PointerEvent, id: string, end: 'from' | 'to'): void {
  if (isReadonly.value) return
  e.stopPropagation()
  connecting.value = true
  selected.value = []
  selectedEdges.value = []
  pushUndo()
  gesture = { kind: 'reattach', id, end, startDoc: doc.value, hit: null }
}

function onPointerMove(e: PointerEvent): void {
  if (spawnDrag.value) { spawnDrag.value = { ...spawnDrag.value, x: e.clientX, y: e.clientY }; return }
  if (!gesture) return
  const w = world(e.clientX, e.clientY)
  if (gesture.kind === 'pan') {
    setView({ zoom: view.value.zoom, x: gesture.ox + (e.clientX - gesture.sx) / view.value.zoom, y: gesture.oy + (e.clientY - gesture.sy) / view.value.zoom })
    return
  }
  if (gesture.kind === 'move') {
    const g = gesture
    const dx = w.x - g.sx, dy = w.y - g.sy
    if (!g.moved && Math.hypot(dx, dy) * view.value.zoom < 4) return
    if (!g.moved) { g.moved = true; pushUndo() }
    // 总位移一律从**按下那一刻的位置**算（他 `handleSelectionDrag` 先 `s.set(u, uv(u.x,u.y))` 存起点，
    // 每帧再 `moveTo(起点 + 总位移)`），不是逐帧累加 —— 逐帧累加时吸附会把每一帧的小位移各吸一遍，走出跳变。
    // Shift 锁主轴那条判据吃"从按下到此刻的总位移"，不吃这一帧的小位移（按帧锁会走出阶梯）。
    const raw = constrainAxis(w.x - g.ox, w.y - g.oy, e.shiftKey)
    const moved = new Set(g.ids)
    const srcRects = g.start.nodes.filter((n) => moved.has(n.id)).map(nodeRect)
      .map((r) => ({ ...r, x: r.x + raw.dx, y: r.y + raw.dy }))
    // 候选 = 此刻视野里、没在这批里的**卡**。他那两句筛选都照抄：
    // · `!d.has(e)`：正在拖的那批不给自己当参照；
    // · `0 < 拖的张数 == (e instanceof 组)`：在拖东西时组不当参照（组的位置是子卡算出来的，吸到它身上等于自己追自己）。
    const vp = viewportRect()
    const targetRects = g.start.nodes.filter((n) => n.type !== 'group' && !moved.has(n.id)
      && rectsIntersect(vp, nodeRect(n))).map(nodeRect)
    let off = { x: 0, y: 0 }
    snapState.value = null
    if (canSnap({ altKey: e.altKey, ctrlKey: e.ctrlKey, isMac: isMacPlatform() }) && (snapToGrid.value || snapToObjects.value)) {
      const s = snapOffset(srcRects, targetRects, raw.dx !== 0, raw.dy !== 0,
        { snapToGrid: snapToGrid.value, snapToObjects: snapToObjects.value },
        snapDistance(view.value.zoom), gridSpacing(view.value.zoom))
      off = { x: s.x, y: s.y }
      // 他 `renderSnapPoints` 只在**至少吸上一轴**时调用（`if (r||o)`）—— 只有网格生效时不画辅助线。
      if (s.snaps.length) snapState.value = { ox: off.x, oy: off.y, pairs: s.snaps }
    }
    doc.value = moveNodes(g.start, g.ids, raw.dx + off.x, raw.dy + off.y)
    return
  }
  if (gesture.kind === 'erase') { eraseAt(w.x, w.y); return }
  if (gesture.kind === 'pen') {
    const g = gesture
    const last = g.pts[g.pts.length - 1]
    // 太近的点不收：一笔几百个重复点既不好看也不必要（jsoncanvas 那份文件会白白胀起来）
    if (Math.hypot(w.x - last.x, w.y - last.y) < 1.2) return
    g.pts.push({ x: w.x, y: w.y })
    // 草稿走**同一份**平滑折法：画的时候看见的那条线，就是松手落进文件里的那条线
    // （从前是 `+= ' L x y'` 一路拼直线，于是"看着是折线、落盘也是折线"，弧线出来全是棱角）
    draftStroke.value = smoothStrokePath(g.pts.map((q) => { const p = screenOf(q.x, q.y); return [p.x, p.y] }))
    return
  }
  if (gesture.kind === 'marquee') {
    const b = gesture.box
    b.x = Math.min(gesture.sx, w.x); b.y = Math.min(gesture.sy, w.y)
    b.width = Math.abs(w.x - gesture.sx); b.height = Math.abs(w.y - gesture.sy)
    marqueeBox.value = { ...b }
    selected.value = selectInRect(doc.value, b, gesture.additive, gesture.additive ? pickedAtStart : [])
    return
  }
  if (gesture.kind === 'resize') {
    const g = gesture
    const node = doc.value.nodes.find((x) => x.id === g.id)
    if (!node) return
    // 拖把手也吃同一套吸附（他那句 `onResizePointerdown` 里的 `j8` / `getSnapping`），
    // 但候选的形状换了：不是整张卡，而是**正在被拖的那条边 / 那个角**（`resizeSnapSource`）。
    const axes = resizeAxesMoved(g.corner)
    let off = { x: 0, y: 0 }
    snapState.value = null
    const z = view.value.zoom
    if (canSnap({ altKey: e.altKey, ctrlKey: e.ctrlKey, isMac: isMacPlatform() }) && (snapToGrid.value || snapToObjects.value)) {
      // 他那句 `getViewportNodes(!0)`：视野内、且**不在选中集里**的那些（组也算候选，
      // 与拖整批时"组不当参照"是两条不同的写法，别在这里顺手合并成一条）。
      const inSel = new Set([...selected.value, g.id])
      const vp = viewportRect()
      const targets = doc.value.nodes.filter((t) => !inSel.has(t.id) && rectsIntersect(vp, nodeRect(t))).map(nodeRect)
      const s = snapOffset([resizeSnapSource(g.box, g.corner, w)], targets, axes.x, axes.y,
        { snapToGrid: snapToGrid.value, snapToObjects: snapToObjects.value }, snapDistance(z), gridSpacing(z))
      off = { x: s.x, y: s.y }
      if (s.snaps.length) snapState.value = { ox: s.x, oy: s.y, pairs: s.snaps }
    }
    let next = resizeBox(g.box, g.corner, { x: w.x + off.x, y: w.y + off.y })
    // 比例锁是**翻转**不是"按住才锁"：图卡默认锁、Shift 放开；别的卡默认不锁、Shift 锁上（他那句 `O = !O`）
    const locked = fileIsImage(node.file) !== !!e.shiftKey
    if (locked) next = resizeWithAspect(g.box, g.corner, next)
    doc.value = resizeNode(doc.value, g.id, next)
    return
  }
  if (gesture.kind === 'batch') {
    const g = gesture
    // 整批也吃同一套吸附：候选的形状还是"正在被拖的那条边/那个角"，只不过量的是**选中框**的那一条
    const axes = resizeAxesMoved(g.corner)
    let off = { x: 0, y: 0 }
    snapState.value = null
    const z = view.value.zoom
    if (canSnap({ altKey: e.altKey, ctrlKey: e.ctrlKey, isMac: isMacPlatform() }) && (snapToGrid.value || snapToObjects.value)) {
      const inSel = new Set(g.maps.ids)
      const vp = viewportRect()
      const targets = doc.value.nodes.filter((t) => !inSel.has(t.id) && rectsIntersect(vp, nodeRect(t))).map(nodeRect)
      const s = snapOffset([resizeSnapSource(g.box, g.corner, w)], targets, axes.x, axes.y,
        { snapToGrid: snapToGrid.value, snapToObjects: snapToObjects.value }, snapDistance(z), gridSpacing(z))
      off = { x: s.x, y: s.y }
      if (s.snaps.length) snapState.value = { ox: s.x, oy: s.y, pairs: s.snaps }
    }
    // 他 `O = f.some(node => node.aspectRatio)`：这批里有一张图卡，整批就默认锁比例，Shift 翻转
    const anyImage = g.maps.ids.some((id) => {
      const n = doc.value.nodes.find((x) => x.id === id)
      return !!n && fileIsImage(n.file)
    })
    const nextBox = batchBoxFor(g.box, g.maps, g.corner, { x: w.x + off.x, y: w.y + off.y },
      { aspect: batchAspectFor(g.box, anyImage, e.shiftKey) })
    doc.value = batchResize(doc.value, g.maps, nextBox)
    return
  }
  if (gesture.kind === 'reattach') {
    const g = gesture
    // 他那一条是 `getIntersectingNodes(D8(零尺寸假卡的框, objectSnapDistance))` ⇒ 一个以指针为中心、
    // 半径 = 吸附程的方框里的卡；再把"正在拖的这一端自己那颗卡"摘掉（不许自己接自己那一头）
    const d = snapDistance(view.value.zoom)
    const box = { x: w.x - d, y: w.y - d, width: d * 2, height: d * 2 }
    const cur = g.startDoc.edges.find((x) => x.id === g.id)
    const ownId = g.end === 'from' ? cur?.fromNode : cur?.toNode
    const cands = g.startDoc.nodes.filter((n) => n.id !== ownId && rectsIntersect(box, nodeRect(n)))
    const hit = nearestEdgeAnchor(w, cands, d)
    g.hit = hit
    // 每一帧都从 `startDoc` 重算：吸不到就把这根线放回原样（他那边吸不到时端点跟着零尺寸假卡走，
    // 我们没有那半截画法 —— 明写的偏离，见账）
    doc.value = hit ? setEdgeEnd(g.startDoc, g.id, g.end, hit) : g.startDoc
    return
  }
  if (gesture.kind === 'batchlink') {
    const g = gesture
    g.gx = w.x; g.gy = w.y
    g.hit = batchLinkHit(w)
    batchTargetId.value = g.hit
    // 草稿线 = 把手那一个点 → 指针。锚点先换算到**屏幕**再算路径（SVG 与 DOM 卡片都在屏幕空间里摆），
    // 曲率走 `edgeCurve` 同一套 —— 批连画出来的是"一批边"，可视的那一根不该与单根连线两种弯法。
    const sa = screenOf(g.ax, g.ay)
    const sb = screenOf(g.gx, g.gy)
    draftD.value = edgePath(
      { x: sa.x, y: sa.y, side: 'right', nx: 1, ny: 0 },
      { x: sb.x, y: sb.y, side: 'right', nx: 1, ny: 0 },
    )
    return
  }
  if (gesture.kind === 'edge') {
    // `gesture` 是可变的 let，TS 的收窄进不了回调（vue-tsc 当场点名）⇒ 先抓成一个 const
    const eg = gesture
    eg.gx = w.x; eg.gy = w.y
    const from = doc.value.nodes.find((n) => n.id === eg.fromId)
    if (from) {
      // 锚点先换算到**屏幕**再算路径（SVG 与 DOM 卡片都在屏幕空间里摆）
      const a = anchorFor(from, eg.side)
      const sa = screenOf(a.x, a.y)
      const sb = screenOf(w.x, w.y)
      draftD.value = edgePath(
        { x: sa.x, y: sa.y, side: a.side, nx: a.nx, ny: a.ny },
        { x: sb.x, y: sb.y, side: a.side, nx: a.nx, ny: a.ny },
      )
    }
  }
}
let pickedAtStart: string[] = []

/**
 * 系统把这一笔拿走了（触控板手势被识别成滚动、原生拖拽起头、窗口失焦）⇒ 走**同一条**收尾，
 * 只是不许它"完成"。参照物那一条是现读的：`i.addEventListener("pointerup",l,{signal:a}),
 * i.addEventListener("pointercancel",l,{signal:a})`（app.js 偏移 719830）—— 两枚事件绑的是同一个 handler。
 * 我们从前只有 `pointerup` 这一格出口，而浏览器判成手势时**根本不发 pointerup** ⇒
 * 那个虚线框与那半根线就一直留在屏上，要下一次按下才顺手清掉 ——
 * 用户报的「它会一直卡在那里，你要点击一下才会消失」正是这一格（修的是"松手之后没清"，
 * 这一格是"压根没有松手"，两条是同一种表象的两个成因）。
 */
function onPointerCancel(e: PointerEvent): void { onPointerUp(e, true) }

function onPointerUp(e: PointerEvent, aborted = false): void {
  // 他那两条 cleanup/end 都是逐颗摘 is-dragging；我们这里手势只有一个出口，摘在入口最前面
  draggingIds.value = []
  // **收尾必须在任何分支之前跑完**。从前这一段挂在下面 `spawnDrag` 那一支的 `return` 之后，
  // 于是从底部面板拖出一张卡时**同一次按下顺手起的那个框选手势**永远收不掉：
  // 虚线框留在屏上，而且 `gesture` 还活着 ⇒ 之后每挪一下鼠标都在偷偷改选中集
  // （用户报的「新建出来后有个框卡在那儿，要点一下才消失」「框里打不了字」是同一格 ——
  // 那个框盖在卡片上面，点哪儿都落在它身上）。
  const g = gesture
  gesture = null
  marqueeBox.value = null
  // 他 `end`/`cancel` 两支里都调 `clearSnapPoints`/`endSnapPointRendering` —— 松手以后辅助线必须消失
  snapState.value = null
  draftD.value = null
  connecting.value = false
  // 批连那一圈（把手光环、落点描边）与辅助线同一个待遇：松手／被系统取消都必须在这里收干净，
  // 不留一个"要点一下才没"的状态（§1.6）
  batchDragging.value = false
  batchTargetId.value = null
  if (spawnDrag.value) {
    const s = spawnDrag.value
    spawnDrag.value = null
    // 被系统取消的这一笔**不落卡**：他 `dragTempNode` 那一档拖到画布外也是什么都不建
    if (aborted) return
    const c = rootEl.value?.getBoundingClientRect()
    const inside = !!c && e.clientX >= c.left && e.clientX <= c.right && e.clientY >= c.top && e.clientY <= c.bottom
    const moved = Math.abs(e.clientX - s.sx) > 2 || Math.abs(e.clientY - s.sy) > 2
    // 没挪动 = 一次「点」→ 落在他那句 `posCenter()`（视野正中）；挪动了但松在画布外 = 不落（拖出去取消）
    if (!moved) spawnPalette(s, centreWorld())
    else if (inside) spawnPalette(s, world(e.clientX, e.clientY))
    return
  }
  if (!g) return
  if (g.kind === 'erase') {
    // 一次拖 = 一步撤销：擦完才发这一条 change（没擦到东西就不许发，那会在撤销栈上留一格空的）
    if (eraseRemoved.length) commit()
    eraseRemoved = []
    erasePushed = false
    return
  }
  if (g.kind === 'pen') {
    draftStroke.value = ''
    // 半笔丢掉：取消的那一笔不该落一张卡（他那边一笔的收尾只有"抬手"，没有"半途算一笔"）
    if (aborted) return
    const n = makeStrokeNode(newCanvasId(), g.pts, penWidth.value, penColor.value || undefined)
    // 少于两个点不成一笔 ⇒ 什么都不落（点一下画笔就落一个 1×1 的垃圾节点，那是 §1.6 的反例）
    if (!n) return
    pushUndo()
    doc.value = { nodes: [...doc.value.nodes, n], edges: doc.value.edges }
    selected.value = [n.id]
    selectedEdges.value = []
    commit()
    return
  }
  if (g.kind === 'marquee') {
    pickedAtStart = []
    // Mod + 拖 = 按那个框的尺寸建东西。参照物 app.js 偏移 3253256 那句 `end()` 的 Mod 分支：
    // defaultModDragBehavior 没设时走 default ⇒ 弹出建卡菜单，pos 与 size 都用这个框；
    // 而 `L8(pos, size)`（偏移 3190887）在没有 position 那一格时**不居中** ⇒ 卡的 x/y 就是框的左上角。
    // 我们照这两条：菜单带尺寸、菜单里那两颗按尺寸落卡，左上角不居中。
    // 框小于一枚卡的下限（CANVAS_NODE_MIN）时不接这一档：那样"随手拖一下"会被夹成一张 50×50 的卡，
    // 不如仍按原样只框选 —— 这一处与参照物不同，写在账上。
    if (g.bySize && g.box.width >= CANVAS_NODE_MIN && g.box.height >= CANVAS_NODE_MIN) {
      const r = rootEl.value?.getBoundingClientRect()
      menu.value = {
        x: e.clientX - (r?.left || 0), y: e.clientY - (r?.top || 0),
        gx: g.box.x, gy: g.box.y,
        w: Math.round(g.box.width), h: Math.round(g.box.height),
      }
    }
    emitChange()
    return
  }
  if (g.kind === 'move' && !g.moved) { emitChange(); return }
  if (g.kind === 'move') { commit(); return }
  if (g.kind === 'resize') { commit(); return }
  if (g.kind === 'reattach') {
    // 他那一条：`end(){ p || canvas.removeEdge(t); requestSave() }` ⇒ **松手时没吸到任何卡，这根线就被删掉**
    if (!g.hit) {
      doc.value = deleteEdges(g.startDoc, [g.id])
      fileMsg.value = '这根线没有接到任何卡上 ⇒ 已删掉（Ctrl+Z 可收回）'
    }
    commit()
    return
  }
  if (g.kind === 'batchlink') {
    // 被系统取消（触控板手势、原生拖拽起头、窗口失焦）⇒ 一根都不接：拖到一半被抢走的这一把
    // 不该落下一堆边。这与 `edge` 那一支不同（那里取消也照落）—— **明写的偏离，写在账上**：
    // 一把批连落错地方的代价是十来根线，不是一根。
    if (aborted) return
    if (!g.hit) {
      // 落在地板上、或落在组的框里（组不当落点，见 `batchLinkHit`）⇒ 实话实说，一根都不落
      fileMsg.value = '这根线没落到任何一张卡上 ⇒ 一根都没接（组框里那块空地不算落点）'
      return
    }
    const plan = batchLinkPlan(doc.value, g.ids, g.hit, newCanvasId)
    if (!plan.edges.length) {
      fileMsg.value = plan.skippedDup
        ? `这 ${plan.skippedDup} 对之间已经有线了 ⇒ 一根都没添`
        : '这一批里没有能接的卡'
      return
    }
    pushUndo()
    doc.value = { ...doc.value, edges: [...doc.value.edges, ...plan.edges] }
    // 把读数作为落盘的「成功文案」交下去：saveToDisk 落盘成功时用它替代「已存进 …」
    commit(batchLinkReadout(plan.added, plan.skippedDup, plan.skippedSelf))
    return
  }
  if (g.kind === 'edge') {
    const w = world(e.clientX, e.clientY)
    const target = nodeAt(doc.value, w.x, w.y)
    if (target && target.id !== g.fromId) {
      pushUndo()
      const from = doc.value.nodes.find((n) => n.id === g.fromId)!
      const auto = autoSides(from, target)
      const id = newCanvasId()
      doc.value = { ...doc.value, edges: [...doc.value.edges, { id, fromNode: g.fromId, toNode: target.id, fromSide: g.side, toSide: auto.toSide }] }
      commit()
    } else {
      // 松在空白处（或松在自己那颗卡上）⇒ 他那条落点菜单，不是"这根线凭空消失"
      const rect = rootEl.value?.getBoundingClientRect()
      edgeDropNoteName.value = ''
      edgeDrop.value = { fromId: g.fromId, side: g.side, wx: w.x, wy: w.y, x: e.clientX - (rect?.left || 0), y: e.clientY - (rect?.top || 0) }
    }
  }
}

/* ───────────────────────────── 键盘 ───────────────────────────── */
/**
 * 浮层只有一条"关"的口。真浏览器量到过一处：线的那张菜单在点了画布空白之后**还挂着**
 * （背景那一条只关了卡片菜单与右上那两档），而 Obsidian 的菜单是点哪儿都收。
 * 关浮层这件事写三遍迟早漏一处（§0 硬规则 2），所以收在这一个函数里。
 */
function closePopovers(): void {
  penPickerOpen.value = false
  menu.value = null
  edgeMenu.value = null
  edgeDrop.value = null
  settingsOpen.value = false
  helpOpen.value = false
  closeFilePicker()
}

// 统一浮层管理器：外点/Esc/互斥都走壳那一条（Board 根的 onBackgroundDown 只覆盖板内空白）
useOverlayDismiss({
  id: 'canvas-board-pen', kind: 'menu',
  active: () => penMode.value && penPickerOpen.value,
  root: () => document.querySelector('[data-testid="canvas-pen-menu"]'),
  trigger: () => document.querySelector('[data-testid="canvas-pen-options"]'),
  onDismiss: () => { penPickerOpen.value = false },
})
useOverlayDismiss({
  id: 'canvas-board-settings', kind: 'menu',
  active: () => settingsOpen.value,
  root: () => document.querySelector('[data-testid="canvas-settings-menu"]'),
  trigger: () => document.querySelector('[data-testid="canvas-settings"]'),
  onDismiss: () => { settingsOpen.value = false },
})
useOverlayDismiss({
  id: 'canvas-board-help', kind: 'menu',
  active: () => helpOpen.value,
  root: () => document.querySelector('[data-testid="canvas-help-menu"]'),
  trigger: () => document.querySelector('[data-testid="canvas-help"]'),
  onDismiss: () => { helpOpen.value = false },
})
useOverlayDismiss({
  id: 'canvas-board-menu', kind: 'menu',
  active: () => !!menu.value,
  root: () => document.querySelector('[data-testid="canvas-menu"]'),
  onDismiss: () => { menu.value = null },
})
useOverlayDismiss({
  id: 'canvas-board-edge-menu', kind: 'menu',
  active: () => !!edgeMenu.value,
  root: () => document.querySelector('[data-testid="canvas-edge-menu"]'),
  onDismiss: () => { edgeMenu.value = null },
})
useOverlayDismiss({
  id: 'canvas-board-edge-drop', kind: 'menu',
  active: () => !!edgeDrop.value,
  root: () => document.querySelector('[data-testid="canvas-edge-drop-menu"]'),
  onDismiss: () => { edgeDrop.value = null; edgeDropNoteName.value = '' },
})
useOverlayDismiss({
  id: 'canvas-board-file-picker', kind: 'menu',
  active: () => !!filePicker.value,
  root: () => document.querySelector('[data-testid="canvas-file-prompt"]'),
  onDismiss: () => { closeFilePicker() },
})

/**
 * 落点菜单那两条（他 `onConnectionPointerdown` 的 `end` 分支里那两行 `addItem`）：
 * 新卡用**来源边的对面**那条边贴在落点上（往来源的反方向长出去，不是把落点当中心）。
 * 这条不是猜的：`createTextNode({pos:n, position:a})` 走 `L8(pos,size,position)`，
 * 那里面 `"left"` 一档算出来的是 `{x, y - height/2}` ⇒ **落点落在那条边的中点**上。
 */
function edgeDropAddCard(): void {
  const d = edgeDrop.value
  if (!d) return
  pushUndo()
  const anchor = oppositeSide(d.side)
  const id = newCanvasId()
  const n = makeNodeAnchored('text', { x: d.wx, y: d.wy }, id, anchor)
  doc.value = {
    nodes: [...doc.value.nodes, n],
    edges: [...doc.value.edges, { id: newCanvasId(), fromNode: d.fromId, fromSide: d.side, toNode: id, toSide: anchor }],
  }
  edgeDrop.value = null
  selected.value = [id]
  selectedEdges.value = []
  // 他 `createTextNode({pos, position})` 没传 `focus` ⇒ `!1 !== a` 成立，走的是
  // `attach(); render(); selectOnly(); startEditing()` 那一串 ⇒ 新卡**直接进编辑态**，落完就能打字
  editingId.value = id
  focusCardEditor(id)
  commit()
}

/** 「添加笔记」：他那边开的是"起个名字"的模态（`allowCreateNewFile`）；我们这一格就地收名字，**没名字就不落任何东西** */
async function edgeDropAddNote(): Promise<void> {
  const d = edgeDrop.value
  if (!d) return
  const t = edgeDropNoteName.value.trim()
  if (!t) return
  const path = await kb.createByTitle(t, `# ${t}\n`)
  edgeDrop.value = null
  edgeDropNoteName.value = ''
  if (!path) return
  pushUndo()
  const anchor = oppositeSide(d.side)
  const id = newCanvasId()
  const n = makeNodeAnchored('file', { x: d.wx, y: d.wy }, id, anchor, { file: path })
  doc.value = {
    nodes: [...doc.value.nodes, n],
    edges: [...doc.value.edges, { id: newCanvasId(), fromNode: d.fromId, fromSide: d.side, toNode: id, toSide: anchor }],
  }
  selected.value = [id]
  selectedEdges.value = []
  commit()
}

function onKey(e: KeyboardEvent): void {
  const t = e.target as HTMLElement | null
  const tag = t?.tagName
  // 「正在打字」有三个容器，三条都要让路：input（选件那一屏）、textarea（文本卡）、
  // **contenteditable**（组标题与线上标签就地编辑 —— 他那条 `i9` 用的就是 contenteditable，不是 textarea）。
  // 从前只挡前两样，实测到的后果（锁里一条条钉着）：在组名里按 **Backspace 被 preventDefault ⇒ 一个字都删不掉**、
  // 按 **p / e 把整块板切成画笔橡皮**、按 **Ctrl+A / Ctrl+X 被抢走**（选不了那段字；剪字那一条会走到剪卡片）。
  // 另一条只读到、没在屏上测到：若此刻还选着卡，同一支 Backspace 也走到 `removeSelection()` —— 那是删整张卡。
  // 判据走 `closest('[contenteditable="true"]')` 而不是 `isContentEditable`：jsdom 对后者不保证，
  // 而这一条锁必须真量得动（属性是我们自己逐字绑的 'true'/'false'）。
  if (tag === 'INPUT' || tag === 'TEXTAREA' || t?.closest?.('[contenteditable="true"]')) return
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return }
  // 复制 / 剪下 / 贴上（他 `handleCopy` / `handleCut` / `handlePaste` 那三支的键位）。
  // 上面那两行 `tag === INPUT/TEXTAREA` 就是他那句 `activeElement === wrapperEl` 的同义 ——
  // 正在编辑一张卡的文字时不许把整张卡复制走，那会把用户以为在复制的文字变成在复制卡片。
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') { if (selected.value.length) e.preventDefault(); copySelection(); return }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x') { e.preventDefault(); cutSelection(); return }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') { e.preventDefault(); void pasteClipboard(); return }
  // 他帮助面板里的两条 redo：Mod+Y 与 Mod+Shift+Z（只支持后者就等于在等用户按那一条冷键）
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return }
  // Shift+1 = 缩放到适合；Shift+2 = 缩放到选中那一批（他那两条，两条都要）
  if (e.shiftKey && e.key === '1') { e.preventDefault(); fit(); return }
  if (e.shiftKey && e.key === '2') { e.preventDefault(); zoomToSelection(); return }
  // Ctrl+S 落盘（参照物那边 Cmd+S 存的就是这块 .canvas）。吃掉浏览器自己的保存对话框，
  // 否则"按了 Ctrl+S 出现的是浏览器的存网页"—— 那是本仓点名的假开关形状。
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); commit(); return }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); selected.value = doc.value.nodes.map((n) => n.id); return }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSelection() }
  if (e.key === 'Escape') { closePopovers(); editingId.value = null; selected.value = []; draftStroke.value = ''; tool.value = 'select' }
  // P / E = 画笔与橡皮（参照物没有这一档 —— 自由绘制属于 Excalidraw 插件，我们跟着那条键位习惯走）
  if (e.key.toLowerCase() === 'p' && !e.ctrlKey && !e.metaKey && !e.altKey) { setTool('pen'); return }
  if (e.key.toLowerCase() === 'e' && !e.ctrlKey && !e.metaKey && !e.altKey) { setTool('erase'); return }
  // 空格：他那句 `isHoldingSpace` 让滚轮改走缩放、拖背景改走平移。按住时别让浏览器拿它去滚页
  if (e.code === 'Space' && !e.repeat) { spaceHeld.value = true; e.preventDefault(); return }
  // 方向键微移选中卡片：一格 = `gridSpacing(当前缩放)`，Shift 是 5 倍（他 `nudgeSelection` 的原样）
  const dir = e.key === 'ArrowLeft' ? [-1, 0] : e.key === 'ArrowRight' ? [1, 0] : e.key === 'ArrowUp' ? [0, -1] : e.key === 'ArrowDown' ? [0, 1] : null
  if (dir && selected.value.length && !isReadonly.value) {
    e.preventDefault()
    const step = nudgeStep(view.value.zoom, e.shiftKey)
    // 连着微移同一批卡 = 一段操作（参照物 250ms 合并）；换了一批选中卡就是另一段，各算一步
    pushUndo(`nudge:${[...selected.value].sort().join(',')}`)
    doc.value = moveNodes(doc.value, selected.value, dir[0] * step, dir[1] * step)
    commit()
  }
}
function onKeyUp(e: KeyboardEvent): void {
  if (e.code === 'Space') spaceHeld.value = false
}

/**
 * 卡里那份渲染用的 env：`resolve` 仍旧取 store 那一份（双链解析判据不在这里第二遍，§0 硬规则 2），
 * 只把「图片右下角那枚拖拽缩放角标」关掉 —— 它要的那条委托住在 kb-reader 自己的容器上，这块板里没有，
 * 留着就是"看得见而拖不动"的死控件（§1.6；聊天侧不包它是同一条理由）。
 * 每调一次现取、不缓存：`mdEnv` 是 computed，缓存下来的那份 `resolve` 会跟着旧的索引闭包走。
 * ⚠ 这一枚**不能靠 CSS 摘**：本文件的 style 段是 `scoped`，而 `v-html` 出来的元素没有 scope 属性，
 * 规则永远打不中 —— 2026-10-11 真浏览器实测就是这么露出来的（`display:block / opacity:0 / pointer-events:auto`）。
 */
function cardMdEnv(): MarkdownEnv {
  const base = kb.mdEnv.value as MarkdownEnv
  return { ...base, kb: { ...(base.kb as NonNullable<MarkdownEnv['kb']>), imgResize: false } }
}
/**
 * 文本卡的阅读态 = markdown 渲染（他那边卡片里就是渲染态，双击才进源码）。
 * 传 `kb.mdEnv` 是让 `[[双链]]` 与 `#标签` 出成可点锚 —— 不传就退成纯文本（聊天那一档的同一判据）。
 */
function cardHtml(n: CanvasNode): string {
  if (n.type !== 'text') return ''
  // 空卡那一句要出得来：`v-html` 会吃掉子节点，所以占位由这里给，不写在模板里
  // `kb.mdEnv` 是 store 里的一个 ref（阅读器那边写的也是 `mdEnv.value`）——
  // 直接把 ref 递给渲染器，`env.kb` 判空判的是 ref 本身，于是 [[双链]] 一律不出锚（本笔实测撞到过一次）
  return renderMarkdown(String(n.text || ''), cardMdEnv()) || '<span class="cap-canvas__empty-text">（空）</span>'
}
/** 卡片里的点击：先让渲染器自己那两条（折叠 callout、复制代码块）走，再判跳转锚 */
function onCardClick(ev: MouseEvent): void {
  handleMarkdownClick(ev)
  const hit = kbAnchorHit(ev)
  if (!hit || hit.kind === 'cell') return
  ev.preventDefault()
  if (!hit.target) return
  if (hit.kind === 'tag') kb.setTagFilter(hit.target)
  // 断链 = Obsidian 语义：点下去创建那篇并打开（与阅读器同一条口，不在这另判"该不该建"）
  else if (hit.missing) void kb.createMissingTarget(hit.target)
  else kb.openKbTarget(hit.target, hit.section)
}

/**
 * file 卡摆**图本身**（他那边的卡片就是直接显示图，不是只写一个文件名）。
 * 扩展名白名单的权威判据在服务端那片叶（`mock/kb-assets.ts`）；这里只决定"这张卡挂不挂 `<img>`"。
 * 图取不到时由 `imgFailed` 把坏图撤掉，而文件名那一行一直在 ⇒ 不会出现"一个碎图图标 + 什么话都没说"。
 */
const imgFailed = ref<Record<string, boolean>>({})
/** 图取不到时撤掉碎图，只留文件名那一行 */
function fileIsImage(name?: string): boolean { return canvasFileKind(name) === 'image' }
/** 这一张文件卡该挂哪一件（判据在 canvas-core 的 `canvasFileKind`，这里只取来分派模板） */
function fileKindOf(n: CanvasNode) { return canvasFileKind(n.file) }
/** 他那一条 `iframe.external-embed` 的 sandbox（现读 app.js 偏移 1957524 里 `uW` 那三行 setAttr）。
 *  照抄而不是自搓：`allow-same-origin allow-scripts` 这一对对外部源指的是**它自己那一源**，
 *  少一项就有一类页面（要脚本的播放器、要表单的嵌入）在里面起不来。 */
const LINK_SANDBOX = 'allow-forms allow-presentation allow-same-origin allow-popups-to-escape-sandbox allow-scripts allow-modals allow-popups'
/* ───────────── 文件卡里嵌那一篇的正文（Obsidian 的 file node = 笔记的渲染态） ─────────────
   此前这一格只有文件名那一行（代码里自己写着"我们还没把笔记正文嵌进卡里"）——
   用户这次点名要的就是这一档：「可以把文件 MD 内容摆放上去」。
   三条边界：
   ① **只取进屏的那几颗**：`nodeEls` 已经把范围收到视野内（虚拟化那一档），所以 4000 篇的库
      不会一开图就发 4000 个请求 —— 这正是"跟 Obsidian 同样性能"在这一格的意思；
   ② 按**文件名 + 目录**寻址（`kbGet` 的 `folder` 那一格）：盘上有 18 组跨目录同名档，
      只报文件名就会认错人（同一份判据在写侧，不在这儿再搓一套）；
   ③ 取不到 / 读出来是空的 ⇒ **留着名字那一行并说清**，不给一片空白冒充"这篇没内容"。 */
const fileBodies = ref<Record<string, string>>({})
const fileBodyWhy = ref<Record<string, string>>({})
const fileBodyPending = new Set<string>()
/** 笔记卡顶上那张属性表（Obsidian 的 `.metadata-container` 同形）：键序 = 文件里的顺序 */
const fileProps = ref<Record<string, Array<{ key: string, value: unknown }>>>({})
/**
 * 每一行键名前面那颗类型图标 —— 与阅读器同一张表（`kindOfProp` 一处判档，图标同一批 path）。
 * 同一个 `tags` 在阅读器是 #、在白板变成 A，读者就要重新学一遍这张表（§0 硬规则 2 的界面版）。
 */
const PROP_KIND_ICON: Record<PropKind, typeof IconText> = {
  text: IconText, date: IconCalendar, datetime: IconCalendarClock,
  number: IconBinary, checkbox: IconCheckSquare, list: IconList, tags: IconHash,
}
function propIcon(key: string, value: unknown): typeof IconText {
  return PROP_KIND_ICON[kindOfProp(key, value)] ?? IconText
}
function cardProps(n: CanvasNode): Array<{ key: string, value: unknown }> {
  return fileProps.value[String(n.file || '')] || []
}
function loadFileBody(path: string): void {
  if (!path || fileBodies.value[path] !== undefined || fileBodyWhy.value[path] !== undefined || fileBodyPending.has(path)) return
  fileBodyPending.add(path)
  // 拆法不在这里再写一遍（`canvasFileParts` 一处）：白板那一格存的是**库内路径**，
  // 而全仓寻址是「名字 + 目录」—— 三处（读正文 / 取图 / 打开那一篇）必须同一份判据
  const { name, folder } = canvasFileParts(path)
  const scope = kb.kbScope.value
  kbGet(buildConnectionConfig(), name, { scope, agentId: scope === 'agent' ? kb.kbAgentId.value || undefined : undefined, folder })
    .then((r) => {
      const d = r as { body?: unknown; raw?: unknown; doc?: { body?: unknown, raw?: unknown } }
      const body = String(d?.doc?.body ?? d?.body ?? '')
      if (!body.trim()) fileBodyWhy.value = { ...fileBodyWhy.value, [path]: '这篇读出来是空的' }
      else fileBodies.value = { ...fileBodies.value, [path]: body }
      // 属性表跟着原文走（`propsOf` 明写：没有真头块 = 没有属性，不拿服务端 meta 补一张看着齐全的表）。
      // 所以这一格读不到 `raw` 时留空数组 —— 卡片就只显示正文，不显示一张猜出来的表。
      const raw = String(d?.doc?.raw ?? d?.raw ?? '')
      fileProps.value = { ...fileProps.value, [path]: raw ? propsOf(raw) : [] }
    })
    .catch((e: unknown) => { fileBodyWhy.value = { ...fileBodyWhy.value, [path]: `正文没读到：${String((e as Error)?.message ?? e)}` } })
    .finally(() => { fileBodyPending.delete(path) })
}
/** 要把正文取回来的那两档：笔记（渲染 markdown）与画板文件（取它那几行文字元素）。图/视频那些只取 URL，不取正文 */
const fileShowsBody = (k: ReturnType<typeof canvasFileKind>): boolean => k === 'note' || k === 'excalidraw' || k === 'canvas'
/** 画板文件那一档：卡上摆它读得出的东西 —— 文字元素那几行（判据在 `excalidrawTextLines` 一处） */
function fileDrawLines(n: CanvasNode): string[] {
  if (n.type !== 'file' || canvasFileKind(n.file) !== 'excalidraw') return []
  const body = fileBodies.value[String(n.file || '')]
  return body === undefined ? [] : excalidrawTextLines(body)
}
/**
 * 卡上那张笔迹预览。判据全在 `excalidrawInkPreview`（解压 + 元素映射 + viewBox），这儿只做两件事：
 * ① **正文还没读回来时不预报"读不出"** —— 那一格 `undefined` 与"读回来是空的"是两件事，
 *    把前者说成后者就是让加载中的卡挂一句假话（屏上会先红字再消失，看着像坏了）；
 * ② 按 (那颗卡的路径 → 正文) 缓存一份 —— 模板一次渲染要读它 6 处，而解压那段 base64 不是免费的。
 */
const NOT_YET: ExcalidrawInkPreview = { viewBox: '0 0 1 1', paths: [], skipped: [], problems: [], drawn: false }
const inkMemo = new Map<string, { body: string, ink: ExcalidrawInkPreview }>()
function fileInk(n: CanvasNode): ExcalidrawInkPreview {
  if (n.type !== 'file' || canvasFileKind(n.file) !== 'excalidraw') return NOT_YET
  const path = String(n.file || '')
  const body = fileBodies.value[path]
  if (body === undefined) return NOT_YET
  const hit = inkMemo.get(path)
  if (hit && hit.body === body) return hit.ink
  const ink = excalidrawInkPreview(body)
  inkMemo.set(path, { body, ink })
  return ink
}
/** 那一行"没画全"的话：读不出就说读不出，画不出就报数（§1.6 不许把缺的那几型藏起来） */
function fileDrawReadout(n: CanvasNode): string {
  const ink = fileInk(n)
  const why = ink.problems.length ? ink.problems[0] : ''
  const skip = ink.skipped.length ? `画不出 ${ink.skipped.join('、')}` : ''
  return [why, skip].filter(Boolean).join(' · ')
}
/** 另一张画板文件那一档：读数 + 文字卡正文（判据在 canvasFileSummary 一处） */
function fileCanvasInfo(n: CanvasNode): { nodes: number, edges: number, texts: string[], unreadable: boolean } {
  if (n.type !== 'file' || canvasFileKind(n.file) !== 'canvas') return { nodes: 0, edges: 0, texts: [], unreadable: false }
  const body = fileBodies.value[String(n.file || '')]
  if (body === undefined) return { nodes: 0, edges: 0, texts: [], unreadable: false }
  const s = canvasFileSummary(body)
  return { nodes: s.nodes, edges: s.edges, texts: s.texts, unreadable: s.nodes === 0 }
}
function fileCardHtml(n: CanvasNode): string {
  if (n.type !== 'file' || canvasFileKind(n.file) !== 'note') return ''
  const body = fileBodies.value[String(n.file || '')]
  if (body === undefined) return ''
  return renderMarkdown(body, cardMdEnv()) || ''
}
watch(() => nodeEls.value
  .filter((it) => it.n.type === 'file' && fileShowsBody(canvasFileKind(it.n.file)) && String(it.n.file || ''))
  .map((it) => String(it.n.file)), (paths) => { for (const p of new Set(paths)) loadFileBody(p) }, { immediate: true })
/** 图片那一枚的取图口。⚠ 这里**整串路径就是对的**：`kbAssetUrl(cfg, name, from)` 那一格的语义是
 *  「name 相对 from」，而卡上存的 `file` 本来就是**库内路径**、`from` 为空即按库根算
 *  （判据在服务端 `readKbAsset` 那一处）。我曾把它"顺手"改成 `name + folder` 两格 —— 那是
 *  照 `kbGet` 的口径猜的：改完 `folder` 那一格在 URL 里根本不存在（口的第三格叫 `from`、不叫 `folder`），
 *  于是子目录里的图**从能取变成取不到**。所以这一格保持传整串，只在注释里把为什么写清。 */
function fileImgUrl(file?: string): string { return kbAssetUrl(buildConnectionConfig(), String(file || '')) }
/**
 * 网址卡里那一枚 iframe 真正装的地址：视频/推文要先折成"可以嵌"那一档（判据在 `canvasEmbedUrl` 一处）。
 * 卡上方那行读数、复制、撤销吃的都还是**原文** —— 他那边同样是存原文、渲染时才折。
 * 深浅那一档从 `data-theme` 现读（名单住 `stores/theme.ts`，这里不另列一份）。
 */
function linkEmbedSrc(n: CanvasNode): string {
  return canvasEmbedUrl(String(n.url || ''), isDarkThemeId(document.documentElement.getAttribute('data-theme') || ''))
}
function onImgFail(id: string): void { imgFailed.value = { ...imgFailed.value, [id]: true } }
/** 图上双击 = 打开那一页（与文件名那行同一个口：阅读器/文件列表跟着联动的那一条）。
 *  ⚠ 目录必须跟着走：从前这里 `split('/').pop()` 把目录**丢掉**，库里同名两篇时
 *  打开的是另一夹那一篇（清单/阅读那边的寻址律是「名字 + 目录」）。 */
function openFileCard(n: CanvasNode): void {
  const { name, folder } = canvasFileParts(n.file)
  if (!name) return
  emit('open-node', n)
  kb.select(name, folder)
}

/** 卡上方那一枚悬停标签点一下 = 打开那一篇（他 `onLabelClick`）。链接卡没接：他那边点标签走的是
 *  webview 的标题与打开动作，我们没有那颗 webview，接上去就是一枚假开关（§1.6）。 */
function onCardLabelClick(n: CanvasNode): void {
  if (n.type === 'file') openFileCard(n)
}

/* ───────────────────────────── 动作 ───────────────────────────── */
/** 右上角那颗的两态（照他：只读时它本身就是「解除只读」，可编辑时它开一个设置菜单） */
function onSettingsClick(): void {
  if (isReadonly.value) {
    if (readonlyFromParam.value || props.readOnly) { fileMsg.value = '这块板被节点参数钉成只读，板上这颗解不开'; return }
    localReadonly.value = false
    return
  }
  settingsOpen.value = !settingsOpen.value
  helpOpen.value = false
}
function toggleReadonly(): void {
  if (readonlyFromParam.value || props.readOnly) { fileMsg.value = '这块板被节点参数钉成只读，板上这颗解不开'; return }
  localReadonly.value = !localReadonly.value
  settingsOpen.value = false
}
/** 底部那块的三颗：点 = 在视野正中放一张（他的 `posCenter()`），拖 = 拖到哪放到哪（他的 `dragTempNode`） */
function centreWorld(): { x: number, y: number } {
  const c = rootEl.value?.getBoundingClientRect()
  return world((c?.left || 0) + size.value.width / 2, (c?.top || 0) + size.value.height / 2)
}
/** 面板那三颗松手：文本那颗直接落卡，笔记/媒体那两颗**先开选件**、选完才落（他两条都是这个次序） */
function spawnPalette(s: { kind: CanvasNodeKind, which?: FilePickKind }, at: { x: number, y: number }): void {
  if (s.which) openFilePicker(s.which, at)
  else addNode(s.kind, at)
}
function onPaletteDown(e: PointerEvent, kind: CanvasNodeKind, which?: FilePickKind): void {
  if (isReadonly.value) return
  // 按下不立刻放置：先起一个「拖出临时卡」的手势，松手时才落（他 `mod-draggable` + `dragTempNode` 那一对）
  spawnDrag.value = { kind, which, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY }
}
/* ───────────── 选件那一格（他 `N8` / `B8` 的屏上形状：`.prompt` + 搜索 + 名单 + 底部那行图例） ───────────── */
function openFilePicker(which: FilePickKind, at: { x: number, y: number }): void {
  filePicker.value = { which, at, q: '', i: 0 }
  void nextTick(() => filePickerInput.value?.focus())
}
function closeFilePicker(): void { filePicker.value = null }
/**
 * 名单：笔记那一档吃 kb.files，媒体那一档吃 kb.assets。
 * 媒体那一格今天给得出**四型**（图 / 视频 / 音频 / pdf）—— 这一格从前只给得出图片，因为数据侧那份
 * 清单的 kind 只有 image 一个字面值；把名单收成一处 lib/kb-asset-kinds.ts 之后，
 * 扫盘、附件读口与这块板三侧同进同退（svg 仍**不在**名单里：它能带脚本，读口一直拒着它，
 * 从前只是被清单列了进去 ⇒ 卡上一枚永远 404 的 img）。
 * 每一项折成「目录/名字」整条（身份律 = 名字 + 目录），显示与落盘共读这一条。
 */
const filePickerRows = computed<string[]>(() => {
  const p = filePicker.value
  if (!p) return []
  const src = p.which === 'media'
    ? kb.assets.value.map((a) => canvasFilePathOf(a.name, a.folder))
    : kb.files.value.map((f) => canvasFilePathOf(String((f as { name?: string }).name || ''), String((f as { folder?: string }).folder || '')))
  const q = p.q.trim().toLowerCase()
  const hit = (q ? src.filter((s) => s.toLowerCase().includes(q)) : src).filter(Boolean)
  return hit.slice(0, 200)
})
/** 落一张文件卡到那一个点上（`makeNode` 吃的是**中心**，与他 `createFileNode` 同一档几何） */
function addFileNodeAt(file: string, at: { x: number, y: number }): void {
  if (isReadonly.value) return
  pushUndo()
  const id = newCanvasId()
  doc.value = { nodes: [...doc.value.nodes, makeNode('file', at, id, { file })], edges: doc.value.edges }
  selected.value = [id]
  selectedEdges.value = []
  menu.value = null
  closeFilePicker()
  commit()
}
function filePickerPick(path: string): void {
  const p = filePicker.value
  if (!p || !path) return
  addFileNodeAt(path, p.at)
}
/** 笔记那一档的 `shift+↵`：他 `allowCreateNewFile` 那一条 —— 名单里没有就以这个标题起一篇 */
async function filePickerCreate(): Promise<void> {
  const p = filePicker.value
  if (!p) return
  const t = p.q.trim()
  if (!t) return
  const path = await kb.createByTitle(t, `# ${t}\n`)
  if (!path) { closeFilePicker(); return }
  addFileNodeAt(path, p.at)
}
function onFilePickerInput(e: Event): void {
  const p = filePicker.value
  if (!p) return
  p.q = (e.target as HTMLInputElement).value
  p.i = 0
}
function onFilePickerKey(e: KeyboardEvent): void {
  const p = filePicker.value
  if (!p) return
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFilePicker(); return }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    const n = filePickerRows.value.length
    if (!n) return
    p.i = (p.i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n
    return
  }
  if (e.key !== 'Enter') return
  e.preventDefault()
  if (e.shiftKey && p.which === 'note') { void filePickerCreate(); return }
  const row = filePickerRows.value[p.i]
  if (row) filePickerPick(row)
}
/**
 * 他 `createTextNode` 收尾是 `attach(); render(); selectOnly(); startEditing()`，而 `startEditing`
 * 那一串里含"焦点进文本框 + 原文整条选中"。真浏览器量到过我们只做了一半：卡挂了 `is-editing`、
 * `document.activeElement` 却还是 BODY ⇒ 落完那张卡打不了字，Esc 也打不进文本框自己那一条。
 * 焦点这件事两个落点都要（菜单新建 / 落点菜单新建），所以收在这一处（§0 硬规则 2）。
 * ⚠ 为什么不是 `nextTick` 一次就够：新节点是**下一帧**才进 DOM 的（`scheduleRetarget` 吃 rAF），
 * 那一刻那枚 textarea 还不在页面上，`focus()` 打在一枚不存在的元素上就是静默不落地 ——
 * 而 jsdom 里 retarget 同步就跑完了，nextTick 就能拿到，所以这一格**只有真浏览器量得出来**（实测就是 BODY）。
 */
function focusCardEditor(id: string): void {
  const grab = (tries: number): void => {
    const node = Array.from(rootEl.value?.querySelectorAll('[data-node-id]') || [])
      .find((e) => e.getAttribute('data-node-id') === id)
    const el = node?.querySelector('textarea') as HTMLTextAreaElement | null | undefined
    if (el) {
      el.focus()
      el.select()
      return
    }
    if (tries > 0) window.setTimeout(() => grab(tries - 1), 24)
  }
  void nextTick(() => grab(6))
}

/**
 * 双击空白 = 就地建一张文字卡并**立刻能打字**（用户 2026-10-17「框里面没办法输入文字」与
 * 「打字的功能」那两条的正解；参照物 app.js 偏移 3253913 那一句 `onDoubleClick`）。
 * 他那里四道门，一条不少：defaultPrevented / 落点必须是背景（`targetNode !== wrapperEl`）/
 * 拖拽中（`isDragging`）/ 只读。建出来走 `createTextNode({pos, position:"center"})`，
 * 而 `createTextNode`（偏移 3238771）的 focus 那一格默认成立 ⇒ `startEditing()` ——
 * 所以"建卡"与"进输入"在参照物那里是**同一个动作**，不是两步。我们照这个做：
 * 复用 `addNode('text', …)`，它本来就把 editingId 与光标一起接上。
 * 与他不同的一处（说明白，不冒充他也有）：我们多了画笔与橡皮两档，开着笔或橡皮时双击**不**建卡 ——
 * 那一档里双击的该是"再画一笔/再擦一片"，凭空冒出一张卡没人会预期。按住空格时也跳过：
 * 空格是他的平移档，那两下双击读作"平移途中手抖"，不该建东西。
 */
function onBackgroundDblclick(e: MouseEvent): void {
  if (e.defaultPrevented) return
  const t = e.target as Element | null
  if (!t || t.closest('.cap-canvas__node, .canvas-edges')) return
  if (gesture || penMode.value || eraseMode.value || spaceHeld.value || isReadonly.value) return
  addNode('text', world(e.clientX, e.clientY))
}

function addNode(kind: CanvasNodeKind, at?: { x: number, y: number }, box?: { width: number, height: number }): void {
  if (isReadonly.value) return
  const c = rootEl.value?.getBoundingClientRect()
  const anchor = at || world((c?.left || 0) + size.value.width / 2, (c?.top || 0) + size.value.height / 2)
  pushUndo()
  const id = newCanvasId()
  // 给了尺寸 ⇒ 落点是**左上角**（参照物 L8 在没有 position 时就是这一形）；没给 ⇒ makeNode 居中
  const n = makeNode(kind, anchor, id, box ? { x: Math.round(anchor.x), y: Math.round(anchor.y), width: Math.max(CANVAS_NODE_MIN, Math.round(box.width)), height: Math.max(CANVAS_NODE_MIN, Math.round(box.height)) } : {})
  doc.value = { nodes: [...doc.value.nodes, n], edges: doc.value.edges }
  selected.value = [n.id]
  menu.value = null
  if (kind === 'text') { editingId.value = n.id; focusCardEditor(n.id) }
  commit()
}

/**
 * 拖进来的东西落成卡（用户 2026-10-17 目标 5.「白板内要支持将笔记或图片拖进去」）。
 * 两种来源、两条判据，各自都说得清自己动了什么：
 *  ① **我们自己的文件列表**那一行拖过来 ⇒ 载荷里带着这一行的身份（名字 + 目录；编解码判据在
 *     `kb-doc-list/kb-shelf.ts` 一处），落成一张文件卡，卡的 `file` 存**库内路径** `目录/名字`。
 *     文件夹不落卡：参照物拖文件夹进去是展开成一串，而这一块没有"一次建一串"的口径 ——
 *     宁可一张都不建，也不猜该建哪几张。
 *  ② 从**系统**拖进来的文件 ⇒ 那条口只给得出文件名、给不出库内路径，而这一屏**没有把文件复制进库**
 *     的写口（参照物有，我们没有）。所以只在「此刻这一枚仓库的清单里认得出这个名字」时建卡
 *     （用它自己那一条目录）；认不出、或同名几篇指不出是哪一篇，就把这句话说到读数里，
 *     不静默、也不去盘上猜一个路径（猜错那一篇比不建更坏）。
 * 一次拖进来多张 ⇒ 每张往后错一格：全叠在同一处时屏上只看得见一颗，像是只进来一张。
 */
function onCanvasDragOver(ev: DragEvent): void {
  if (isReadonly.value || !ev.dataTransfer) return
  ev.preventDefault()
  ev.dataTransfer.dropEffect = 'copy'
}
/** 按名字在当前这一条 lane 的清单里认一次（文档与附件并列两份名单，图片不在 `files` 里） */
function resolveKbName(name: string): { path: string } | { why: string } {
  const rows = [...kb.files.value, ...kb.assets.value].filter((r) => String(r.name) === name)
  if (rows.length === 1) return { path: canvasFilePathOf(name, String(rows[0].folder || '')) }
  if (rows.length > 1) return { why: `「${name}」在这一库里有 ${rows.length} 篇同名，指不出是哪一篇` }
  return { why: `「${name}」不在此刻这一枚仓库里` }
}
function onCanvasDrop(ev: DragEvent): void {
  const dt = ev.dataTransfer
  if (!dt) return
  if (isReadonly.value) { fileMsg.value = '这一块板被参数钉成只读 ⇒ 拖进来的东西一张都不落'; return }
  const at = world(ev.clientX, ev.clientY)
  const dragged = decodeDragNode(String(dt.getData(KB_NODE_DRAG_MIME) ?? ''))
  if (dragged?.kind === 'folder') {
    fileMsg.value = `拖进来的是文件夹「${dragged.domain}」，一张都没建`
    return
  }
  const paths: string[] = []
  const missing: string[] = []
  if (dragged?.kind === 'file') paths.push(canvasFilePathOf(dragged.name, dragged.folder || ''))
  else if (dt.files.length) {
    for (const f of Array.from(dt.files)) {
      const r = resolveKbName(String(f.name || ''))
      if ('path' in r) paths.push(r.path)
      else missing.push(r.why)
    }
  } else {
    const text = String(dt.getData('text/uri-list') || dt.getData('text/plain') || '').trim().split(/\r?\n/)[0]
    if (!text) return
    // 拖进来的是一个网址 ⇒ 落一张**网址卡**（他 `handleDrop` 那一档：外部 URL 建的是 link node，
    // 不是"库里找不到这一篇"）。改之前这里只会去 `resolveKbName`，于是拖一个网页地址进来
    // 得到一句"不在此刻这一枚仓库里"—— 那就是用户说的"打开网页把内容放进来我们不行"。
    if (isCanvasUrl(text)) {
      pushUndo()
      const id = newCanvasId()
      doc.value = { nodes: [...doc.value.nodes, makeNode('link', at, id, { url: text })], edges: doc.value.edges }
      selected.value = [id]
      commit()
      fileMsg.value = `拖进来一张网址卡：${text}`
      return
    }
    const r = resolveKbName(text)
    if ('path' in r) paths.push(r.path)
    else missing.push(r.why)
  }
  if (!paths.length) {
    fileMsg.value = `${missing.join('；')}，一张都没建（这一屏没有把文件复制进库的口）`
    return
  }
  pushUndo()
  let nodes = doc.value.nodes
  const ids: string[] = []
  paths.forEach((p, i) => {
    const id = newCanvasId()
    nodes = [...nodes, makeNode('file', { x: at.x + i * 28, y: at.y + i * 28 }, id, { file: p })]
    ids.push(id)
  })
  doc.value = { nodes, edges: doc.value.edges }
  selected.value = ids
  fileMsg.value = ids.length === 1 ? `拖进来一张文件卡：${paths[0]}` : `拖进来 ${ids.length} 张文件卡`
  if (missing.length) fileMsg.value += `；${missing.join('；')} —— 这几张没建`
  commit()
}
function removeSelection(): void {
  if (isReadonly.value) return
  if (!selected.value.length && !selectedEdges.value.length) return
  pushUndo()
  if (selectedEdges.value.length) doc.value = deleteEdges(doc.value, selectedEdges.value)
  if (selected.value.length) doc.value = deleteNodes(doc.value, selected.value)
  selected.value = []; selectedEdges.value = []
  commit()
}
/**
 * 复制 / 剪下（他 `handleCopy` + `handleCut`）：
 *  · **只读时复制是允许的、剪下不是** —— 他那两条的闸不一样（`handleCopy` 只看焦点，`handleCut` 先看 `!readonly`），
 *    照他的不对称形状来，不顺手把两条都拦；
 *  · 名单与线都由 `selectionData` 一处算（线只在两端都在这一批里才带上）；
 *  · 系统剪贴板我们走 `navigator.clipboard.writeText`：浏览器不给自定义 MIME（他那边写的是
 *    `obsidian/canvas`），所以这一份同时存在板内（`canvasClipboard`），贴回来的是**同一份内容**，
 *    不是"看起来复制了但其实没复制"。写不进去（权限、非安全上下文）就只在板内留，且如实说明。
 */
function copySelection(): void {
  if (!selected.value.length && !selectedEdges.value.length) return
  const data = selectionData(doc.value, selected.value)
  if (!data.nodes.length) return
  canvasClipboard.value = data
  const text = JSON.stringify({ nodes: data.nodes, edges: data.edges, center: data.center })
  fileMsg.value = typeof navigator.clipboard?.writeText === 'function'
    ? `已复制 ${data.nodes.length} 张（同一份 JSON 也写进了系统剪贴板）`
    : `已复制 ${data.nodes.length} 张（这台浏览器不给写系统剪贴板，本板内可以贴）`
  try { void navigator.clipboard?.writeText?.(text)?.catch?.(() => { /* 写不进系统剪贴板不改变"板内已经有了"这一事实 */ }) } catch { /* 同上 */ }
}
function cutSelection(): void {
  if (isReadonly.value) return
  copySelection()
  removeSelection()
}
/**
 * 贴上（他 `handlePaste` 那三支）：先贴**板内那一份**（整批按复制时的中心落到视野正中，id 全换新的），
 * 没有就退到系统剪贴板的纯文本 —— 是网址开一张 link 卡，否则开一张 text 卡。
 * 读不到（权限被拒）就说读不到，不装作贴好了。
 */
async function pasteClipboard(): Promise<void> {
  if (isReadonly.value) return
  const rect = rootEl.value?.getBoundingClientRect()
  const at = world((rect?.left || 0) + size.value.width / 2, (rect?.top || 0) + size.value.height / 2)
  const clip = canvasClipboard.value
  if (clip) {
    pushUndo()
    const r = pasteCanvas(doc.value, clip, at, newCanvasId)
    doc.value = r.doc
    selected.value = r.ids
    selectedEdges.value = []
    fileMsg.value = `贴上了 ${r.ids.length} 张（落在视野正中）`
    commit()
    return
  }
  // 板内没有那一份 ⇒ 退到系统剪贴板的纯文本（他那两支：网址开 link 卡、否则开 text 卡）。
  // 就那样挂着 —— 挂着的后果正是"按了 Ctrl+V 一个字都不出、也没一句话"那一族。
  // 所以这一支带一个 1200ms 的兜底：到点就点名"读不到"，不许让这条键静默吞掉。
  let text = ''
  try {
    const p = navigator.clipboard?.readText?.()
    if (!p) throw new Error('no clipboard api')
    text = await Promise.race([p, new Promise<string>((_, rej) => setTimeout(() => rej(new Error('timeout')), 1200))])
  } catch {
    fileMsg.value = '这块板里没复制过卡片，系统剪贴板也读不到'
    return
  }
  if (!text.trim()) { fileMsg.value = '系统剪贴板是空的'; return }
  pushUndo()
  const isUrl = isCanvasUrl(text)
  const id = newCanvasId()
  const n = makeNode(isUrl ? 'link' : 'text', at, id, isUrl ? { url: text.trim() } : { text })
  doc.value = { nodes: [...doc.value.nodes, n], edges: doc.value.edges }
  selected.value = [n.id]
  fileMsg.value = isUrl ? '贴上来的一张网址卡' : '贴上来的一张文本卡'
  commit()
}
function groupSelection(): void {
  if (isReadonly.value || selected.value.length < 2) return
  pushUndo()
  const id = newCanvasId()
  const r = groupNodes(doc.value, selected.value, id)
  doc.value = r.doc
  selected.value = [id, ...selected.value]
  menu.value = null
  commit()
  // 他那一条是建完就 `focusLabel()`：标题带着默认文案直接进编辑态，不用先双击一次
  editGroupLabel(id)
}
function applyColor(color: string | null): void {
  if (isReadonly.value || !selected.value.length) return
  pushUndo()
  doc.value = setNodeColor(doc.value, selected.value, color)
  menu.value = null
  commit()
}
/**
 * 自定义取色器那一枚的初值（他那份也是这么种的）：子菜单打开时，
 * 只有当前这一颗卡**已经是自定义 hex** 才把那个 hex 种进去，否则留空串 ⇒ 浏览器用它的默认值。
 * 多选时不猜（选中集里颜色不同是常事，给他一个"看着像当前色"的初值 = 撒谎）。
 */
function customColorSeed(): string {
  if (selected.value.length !== 1) return ''
  const n = doc.value.nodes.find((x) => x.id === selected.value[0])
  const c = n ? resolveCanvasColor(n.color) : null
  return c && c.startsWith('#') ? c : ''
}
/**
 * 选中卡片**上方那一排浮动按键**（他 `menu.render` 那一支：`createDiv("canvas-menu-container")` 里
 * 一枚 `.canvas-menu`，按钮按 `actionRemove` → `actionSetColor` → `actionZoomToSelection` →
 * `actionCreateGroup` 的顺序摆 —— 现读 app.js 偏移 3201900 那一段）。
 * 从前这一块板只有右键那一张菜单：所有对卡片的动作都要先"右键"才看得见，
 * 而他那边选中就摆在卡片头顶。判据一条不新写，四个动作沿用同一批函数。
 * 两条他有的收放也照过来：只读时**不给**删除与上色（他那句 `if(!r.readonly||o)`，
 * 只有"缩放到选中"带 `o=true`）；正在拖的那一圈不摆（他 `r.isDragging ⇒ detach`）。
 */
const toolbarColorOpen = ref(false)
useOverlayDismiss({
  id: 'canvas-board-toolbar-color', kind: 'menu',
  active: () => toolbarColorOpen.value,
  root: () => document.querySelector('.canvas-toolbar .canvas-submenu'),
  onDismiss: () => { toolbarColorOpen.value = false },
})
const toolbarBox = computed<{ left: number, top: number } | null>(() => {
  if (!selected.value.length) return null
  const set = new Set(selected.value)
  const box = unionRect(doc.value.nodes.filter((n) => set.has(n.id)).map((n) => nodeRect(n)))
  if (!box) return null
  const tl = screenOf(box.x, box.y)
  const br = screenOf(box.x + box.width, box.y + box.height)
  return { left: (tl.x + br.x) / 2, top: tl.y }
})
const toolbarVisible = computed(() => !!toolbarBox.value && !draggingIds.value.length && !spawnDrag.value)
/** 上色那一枚的字面 = 当前这一颗的色（他 `w = h.color` 那一格）；多选或没色 ⇒ 不吃色，走 currentColor */
function toolbarColorDot(): string {
  if (selected.value.length !== 1) return ''
  const n = doc.value.nodes.find((x) => x.id === selected.value[0])
  const c = n ? String(n.color || '') : ''
  return /^[1-6]$/.test(c) ? `var(--canvas-color-${c})` : (/^#[0-9a-fA-F]{3,8}$/.test(c) ? c : '')
}
function toolbarPick(color: string | null): void {
  toolbarColorOpen.value = false
  applyColor(color)
}
/** 选中集里那一颗是不是链接卡 —— 只有它给得出「改网址」那一枚（拿它去改文本卡会写错格子）*/
const linkSelected = computed<CanvasNode | null>(() => {
  if (selected.value.length !== 1) return null
  const n = doc.value.nodes.find((x) => x.id === selected.value[0])
  return n && n.type === 'link' ? n : null
})
/**
 * 选中那一颗是不是**一张指得实文件的卡**（参照物文件卡右键那一条 `actionEditFile`）。
 * 「打开那一篇」我们本来只有两条口：双击卡片、点卡上方那枚悬停标签 —— 功能在，
 * 但菜单里不给这一行，人从右键进去看到的是"只能改网址"（同一族病：没有入口 ≈ 没有功能）。
 * 取不到文件名（例如指着库外/空串）就不摆这一行，宁缺不摆按了不动的钮。
 */
const fileSelected = computed<CanvasNode | null>(() => {
  if (selected.value.length !== 1) return null
  const n = doc.value.nodes.find((x) => x.id === selected.value[0])
  return n && n.type === 'file' && canvasFileParts(n.file).name ? n : null
})
/**
 * 改网址的就地那一格。⚠ 用的是**自己那一个状态**，不是文本卡的 `editingId` ——
 * 那一条是卡片正文的编辑态，拿它去开链接卡会撞上同一串 `v-if` 的第一枝（textarea），
 * 结果就是"点了改网址，屏上什么也没长出来"（第一版就是这么红的，四连红）。
 */
const linkEditId = ref<string | null>(null)
/** 改网址：进就地编辑（输入样式复用文本卡那一枚，不另起一套皮肤）*/
function startLinkEdit(): void {
  const n = linkSelected.value
  if (!n || isReadonly.value) return
  linkEditId.value = n.id
  menu.value = null
}
/** 落地址：与原来一模一样就算"什么都没改"（不记一步空撤销）；空串 = 把那一格整条摘掉 */
function commitLinkUrl(n: CanvasNode, value: string): void {
  linkEditId.value = null
  if (isReadonly.value) return
  const s = String(value || '').trim()
  if (s === String(n.url || '').trim()) return
  pushUndo()
  doc.value = setNodeUrl(doc.value, n.id, s)
  commit()
}
function bringFront(): void {
  if (isReadonly.value || selected.value.length !== 1) return
  pushUndo()
  doc.value = raiseNode(doc.value, selected.value[0])
  menu.value = null
  commit()
}
/** 置底 = 他那一条 `actionLayer` 的另一头（从前只写了注释里那句"置顶/置底"，函数其实没有）*/
function sendToBack(): void {
  if (isReadonly.value || selected.value.length !== 1) return
  pushUndo()
  doc.value = lowerNode(doc.value, selected.value[0])
  menu.value = null
  commit()
}
/* ── 组标题的就地编辑（他那一条：`focusLabel()` + `[contenteditable="true"]`）─────────
 * 参照物读实两件：① 他的组**没有折叠态**（整份 canvas CSS 里搜不到一条组折叠的规则，
 * `collapsed` 与那条 3.875rem 是我们自己加的），② 双击一颗组走的是 `startEditing()` ⇒ **就地改标题**。
 * 所以这里把原来那条「双击 = 折叠」换成「双击 = 改标题」，折叠那一档整块撤掉（留着就是一枚他那边不存在的姿态）。
 * 标题落的数据格也跟着订正成 `label` —— `text` 是文本卡正文那一格，组的标题在 jsoncanvas 与他两边都是 `label`，
 * 以前读 `text` 的后果是：他在 Obsidian 里写的组标题，我们板上一格都不显示（读到了却不画）。
 */
function onNodeDblClick(n: CanvasNode): void {
  if (n.type === 'text') { editingId.value = n.id; return }
  if (n.type === 'group') { editGroupLabel(n.id); return }
  emit('open-node', n)
}

const editingLabelId = ref<string | null>(null)
const labelEls = new Map<string, HTMLElement>()
function setLabelEl(id: string, el: unknown): void {
  const node = el as HTMLElement | null
  if (node) labelEls.set(id, node)
  else labelEls.delete(id)
}
/** 进编辑态 = 他那三步：把现标题灌进这一枚（`setText`）、聚焦、整条选中（省得先按一次全选） */
function editGroupLabel(id: string): void {
  if (isReadonly.value) return
  editingLabelId.value = id
  void nextTick(() => {
    const el = labelEls.get(id)
    if (!el) return
    const found = doc.value.nodes.find((x) => x.id === id)
    el.textContent = found ? groupTitleOf(found) : ''
    el.focus()
    const sel = typeof window !== 'undefined' ? window.getSelection?.() : null
    if (sel && typeof sel.selectAllChildren === 'function') sel.selectAllChildren(el)
  })
}
function commitGroupLabel(n: CanvasNode, e: Event): void {
  if (editingLabelId.value !== n.id) return
  editingLabelId.value = null
  const text = String((e.target as HTMLElement).textContent || '')
  if (text.trim() === groupTitleOf(n)) return
  pushUndo()
  doc.value = setNodeLabel(doc.value, [n.id], text)
  commit()
}
function cancelGroupLabel(): void { editingLabelId.value = null }

/**
 * 主题里那六枚的字面量（他算前景档之前干的就是这一件：`getCssPropertyValue("--canvas-color-N")`）。
 * 读不到就回 null ⇒ 不加那一档，与他 `s && (Ub(s) ? … : …)` 那个短路同一个形状。
 * 缓存按 `data-theme` 分档：换主题必须重读，否则会把亮档的判据带到暗档上。
 */
let paletteCache: { key: string, map: Record<string, string> } | null = null
function canvasPaletteHex(digit: string): string | null {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return null
  const key = document.documentElement.getAttribute('data-theme') || ''
  if (!paletteCache || paletteCache.key !== key) {
    const cs = getComputedStyle(document.documentElement)
    const map: Record<string, string> = {}
    for (const c of ['1', '2', '3', '4', '5', '6']) {
      const v = String(cs.getPropertyValue(`--canvas-color-${c}`) || '').trim()
      if (v) map[c] = v
    }
    paletteCache = { key, map }
  }
  return paletteCache.map[digit] || null
}
/** 把那一格颜色折成能算亮度的字面量：hex 原样，"1".."6" 走主题，别的回 null（按没上色画） */
function resolvedColorHex(raw?: string): string | null {
  if (!raw) return null
  const s = String(raw).trim()
  if (s.startsWith('#')) return resolveCanvasColor(s)
  return canvasPaletteHex(s)
}
function onTextCommit(n: CanvasNode, v: string): void {
  editingId.value = null
  pushUndo()
  doc.value = { ...doc.value, nodes: doc.value.nodes.map((x) => (x.id === n.id ? { ...x, text: v } : x)) }
  commit()
}
function openMenu(e: MouseEvent): void {
  if (isReadonly.value) return
  e.preventDefault()
  edgeMenu.value = null
  const w = world(e.clientX, e.clientY)
  menu.value = { x: e.clientX - (rootEl.value?.getBoundingClientRect().left || 0), y: e.clientY - (rootEl.value?.getBoundingClientRect().top || 0), gx: w.x, gy: w.y }
}
/**
 * 点一根线 = 他那三条判据（现读 `CanvasEdgeItem.onClick`：`0!==button || readonly` 什么都不做；
 * `shiftKey` → 加减选；**这根线已经是唯一选中的** → 就地编辑它的标签（`editLabel()`）；
 * 否则只选这根线）。我们此前只有最后一条，所以"点第二下改标签"与"Shift 加选"在屏上都不存在。
 */
function onEdgeClick(e: PointerEvent, edge: CanvasEdge): void {
  if (isReadonly.value || e.button !== 0) return
  e.stopPropagation()
  edgeMenu.value = null
  if (e.shiftKey) {
    blurEdgeLabel()
    selectedEdges.value = selectedEdges.value.includes(edge.id)
      ? selectedEdges.value.filter((x) => x !== edge.id)
      : [...selectedEdges.value, edge.id]
    return
  }
  if (selectedEdges.value.length === 1 && selectedEdges.value[0] === edge.id && !selected.value.length) {
    focusEdgeLabel(edge.id)
    return
  }
  selected.value = []
  selectedEdges.value = [edge.id]
}
/**
 * 右键一根线 = 他那条边的菜单（现读 app.js 的那一段：`labelLineDirection` 三档 +
 * `actionEditLabel` / `actionRemoveLabel`，上色那一节与删除那一条是跟我们卡片同一套形状）。
 * 判据（三档方向怎么写、清空是摘格子还是写 null）全在 `lib/canvas-core.ts`，这里只摆控件。
 */
function openEdgeMenu(e: MouseEvent, edge: CanvasEdge): void {
  if (isReadonly.value) return
  e.preventDefault()
  e.stopPropagation()
  menu.value = null
  const rect = rootEl.value?.getBoundingClientRect()
  selectedEdges.value = [edge.id]
  selected.value = []
  const at = world(e.clientX, e.clientY)
  edgeMenu.value = {
    id: edge.id,
    x: e.clientX - (rect?.left || 0),
    y: e.clientY - (rect?.top || 0),
    wx: at.x,
    wy: at.y,
  }
}
/**
 * 菜单里那条「沿这根线到另一端」（他 `actionFollowConnection`，图标 `lucide-corner-down-right`）：
 * 跳的是**离我右键那一下更远**的那个端点所属的卡，跳法就是他那条 `zoomToBbox`（与「适合」同一个判据）。
 */
function followConnection(): void {
  const open = edgeMenu.value
  edgeMenu.value = null
  if (!open) return
  const edge = doc.value.edges.find((x) => x.id === open.id)
  const r = edge ? resolveEdge(doc.value, edge) : null
  if (!edge || !r) return
  const side = fartherEdgeEnd({ x: open.wx, y: open.wy }, r.from, r.to)
  const node = doc.value.nodes.find((n) => n.id === (side === 'from' ? edge.fromNode : edge.toNode))
  if (!node) return
  selected.value = [node.id]
  selectedEdges.value = []
  glideView(viewForBbox(nodeRect(node), size.value))
}
function edgeDirMode(): 'none' | 'to' | 'both' {
  const e = doc.value.edges.find((x) => x.id === edgeMenu.value?.id)
  return e ? edgeMode(e) : 'to'
}
function applyEdgeColor(c: string | null): void {
  if (!edgeMenu.value) return
  pushUndo()
  doc.value = setEdgeColor(doc.value, edgeMenu.value.id, c)
  commit()
}
function applyEdgeDir(mode: 'none' | 'to' | 'both'): void {
  if (!edgeMenu.value) return
  pushUndo()
  doc.value = setEdgeEnds(doc.value, edgeMenu.value.id, mode)
  commit()
}
/** 菜单里有没有「删除标签」这一条（有标签才给删除，没有就给「编辑标签」—— 他这两条是分档的） */
const edgeMenuHasLabel = computed(() => !!doc.value.edges.find((x) => x.id === edgeMenu.value?.id)?.label)

/**
 * 他那一条 `i9` 的点击判据：只读什么都不做；Shift + 点 = 收起编辑并加减选这根线；
 * 已经只选了这一根线 ⇒ 再点一次就是进编辑（光标按点击位置放，他 `caretRangeFromPoint`）；
 * 否则先只选这根线（第一次点不是编辑，是选中）。
 */
function onEdgeLabelClick(e: MouseEvent, id: string): void {
  if (isReadonly.value) return
  if (e.shiftKey) {
    blurEdgeLabel()
    selectedEdges.value = selectedEdges.value.includes(id)
      ? selectedEdges.value.filter((x) => x !== id)
      : [...selectedEdges.value, id]
    return
  }
  if (selectedEdges.value.length === 1 && selectedEdges.value[0] === id && !selected.value.length) {
    focusEdgeLabel(id, { x: e.clientX, y: e.clientY })
    return
  }
  selected.value = []
  selectedEdges.value = [id]
}
function focusEdgeLabel(id: string, at?: { x: number, y: number }): void {
  if (isReadonly.value) return
  const edge = doc.value.edges.find((x) => x.id === id)
  if (!edge) return
  pushUndo()
  edgeLabelInitial = String(edge.label || '')
  editingEdgeLabel.value = id
  void nextTick(() => {
    const el = edgeLabelEls.get(id)
    if (!el) return
    el.textContent = edgeLabelInitial
    el.focus()
    const sel = typeof window !== 'undefined' ? window.getSelection?.() : null
    if (!sel) return
    const fromPoint = at && typeof document.caretRangeFromPoint === 'function'
      ? document.caretRangeFromPoint(at.x, at.y)
      : null
    const range = fromPoint || document.createRange()
    if (!fromPoint) range.selectNodeContents(el)
    sel.removeAllRanges()
    sel.addRange(range)
  })
}
/**
 * 他 `input` 那一条是 `edge.label = innerText; requestSave(false)`（每敲一下都排一次写盘）。
 * 我们这侧的落盘是一次 REST POST ⇒ 这里只改文档，**写盘留在失焦那一步** ——
 * 这是明写的偏离：每字一 POST 是写风暴，不是他的手感。
 */
function onEdgeLabelInput(id: string, el: HTMLElement): void {
  doc.value = setEdgeLabel(doc.value, id, el.textContent || '')
}
function blurEdgeLabel(): void {
  const id = editingEdgeLabel.value
  if (!id) return
  editingEdgeLabel.value = null
  const el = edgeLabelEls.get(id)
  const text = el ? String(el.textContent || '') : ''
  const changed = text.trim() !== edgeLabelInitial.trim()
  edgeLabelInitial = ''
  doc.value = setEdgeLabel(doc.value, id, text)
  if (changed) commit()
}
/** Esc = 回到进编辑之前那一版（不写盘：盘上本来就是这个值） */
function cancelEdgeLabel(): void {
  const id = editingEdgeLabel.value
  if (!id) return
  const back = edgeLabelInitial
  editingEdgeLabel.value = null
  edgeLabelInitial = ''
  doc.value = setEdgeLabel(doc.value, id, back)
}
/** 菜单里那一条「编辑标签」（他 `editLabel()`：没有这一枚就先造一枚，再聚焦） */
function editEdgeLabelFromMenu(): void {
  if (!edgeMenu.value) return
  const id = edgeMenu.value.id
  selected.value = []
  selectedEdges.value = [id]
  edgeMenu.value = null
  focusEdgeLabel(id)
}
function clearEdgeLabel(): void {
  if (!edgeMenu.value) return
  pushUndo()
  doc.value = setEdgeLabel(doc.value, edgeMenu.value.id, '')
  edgeMenu.value = null
  commit()
}
function deleteEdgeFromMenu(): void {
  if (!edgeMenu.value) return
  pushUndo()
  doc.value = deleteEdges(doc.value, [edgeMenu.value.id])
  selectedEdges.value = []
  edgeMenu.value = null
  commit()
}
/* 排布那 13 条（他卡片右键菜单里 align / distribute / justify / arrange 那四节）。
   判据全在 canvas-core，这里只负责"按当前缩放算出的间距"传进去 —— 他那三句排列吃的都是 gridSpacing。 */
function withHistory(fn: (d: CanvasDoc, ids: string[]) => CanvasDoc): void {
  if (!selected.value.length) return
  pushUndo()
  doc.value = fn(doc.value, selected.value)
  commit()
}
function applyAlign(kind: AlignKind): void { withHistory((d, ids) => alignNodes(d, ids, kind)) }
function applyDistribute(dir: 'horizontal' | 'vertical'): void { withHistory((d, ids) => distributeNodes(d, ids, dir)) }
function applyJustify(dir: 'horizontal' | 'vertical'): void { withHistory((d, ids) => justifyNodes(d, ids, dir)) }
function applyArrange(mode: 'horizontal' | 'vertical' | 'grid'): void {
  const g = gridSpacing(view.value.zoom)
  withHistory((d, ids) => arrangeNodes(d, ids, mode, g))
}
const selectionBox = computed(() => {
  const set = new Set(selected.value)
  const picked = doc.value.nodes.filter((n) => set.has(n.id))
  const box = unionRect(picked.map((n) => ({ x: n.x, y: n.y, width: n.width, height: n.height })))
  if (!box) return null
  const p = screenOf(box.x, box.y)
  return { left: p.x - 4, top: p.y - 4, width: box.width * view.value.zoom + 8, height: box.height * view.value.zoom + 8 }
})
</script>

<template>
  <div
    ref="rootEl"
    class="azb cap-canvas"
    :class="{ 'is-readonly': readOnly, 'mod-zoomed-out': zoomedOut, 'is-connecting': connecting, 'is-pen': penMode, 'is-erase': eraseMode }"
    data-testid="canvas-board"
    tabindex="0"
    @wheel.prevent="onWheel"
    @dragover="onCanvasDragOver"
    @drop.prevent="onCanvasDrop"
    @pointerdown="onBackgroundDown"
    @dblclick="onBackgroundDblclick"
    @contextmenu="openMenu"
  >
    <!-- 连线与线上标签留在屏幕坐标层：只有卡片层做世界 transform。
         pan/zoom 时连线逐帧重算的是 SVG path 属性（纯重绘、无重排），卡片那侧才是大头。 -->
    <svg
      class="cap-canvas__edges canvas-edges"
        :width="size.width"
        :height="size.height"
        :style="{ '--zoom-multiplier': view.zoom }"
      >
        <g
          v-for="item in edgeEls"
          :key="item.e.id"
          class="canvas-edge"
          :class="{ 'is-focused': selectedEdges.includes(item.e.id) }"
          :style="item.color ? { '--canvas-color': item.color } : undefined"
          data-testid="canvas-edge"
        >
          <!-- 命中区与可见线是两条（他 `canvas-interaction-path` 24 单位透明 + `canvas-display-path` 2 单位）：
               一条 var(--an-space-0) 的线既要看又要点，点中就只剩压中那两个像素。 -->
          <path :d="item.d" class="canvas-interaction-path" data-testid="canvas-edge-hit" @pointerdown="onEdgeClick($event, item.e)" @contextmenu="openEdgeMenu($event, item.e)" />
          <path :d="item.d" class="canvas-display-path" />
          <g
            v-for="(ar, ai) in item.arrows"
            :key="`${item.e.id}-end-${ai}`"
            class="canvas-edge-end"
            :transform="`translate(${ar.x} ${ar.y}) rotate(${ar.rot})`"
            data-testid="canvas-edge-arrow"
          >
            <polygon class="canvas-path-end" :points="CANVAS_EDGE_ARROW_POINTS" />
          </g>
        </g>
        <!-- 还没落下的那一根草稿线：单根连线与批连共用同一支 `draftD`（一笔未落都由它画），
             批连那一档加一档粗细与不透明度 —— 它是**一整批**的线，不该与一根线同一个样子。 -->
        <path v-if="draftD" :d="draftD" class="canvas-display-path is-draft" :class="{ 'is-batch': batchDragging }" data-testid="canvas-draft-line" />
        <!-- 画出来的那些笔（`draw` 型节点）。一条 path 一笔，拐角走圆的（不圆的话每个拐角翘一个尖）。
             外面那条 `canvas-stroke-hit` 是宽的透明命中区 —— 与那两根线同一个做法：
             一条 var(--an-space-0) 的线既要看又要点，点中就得压中那两个像素。 -->
        <g
          v-for="s in strokeEls"
          :key="`stroke-${s.id}`"
          class="canvas-stroke"
          :class="{ 'is-selected': s.selected }"
          :data-node-id="s.id"
          data-testid="canvas-stroke"
          :style="s.color ? { '--canvas-color': s.color } : undefined"
          :transform="`translate(${s.tx} ${s.ty}) scale(${s.scale})`"
        >
          <path :d="s.d" class="canvas-stroke-hit" :stroke-width="s.w + 12" @pointerdown="onNodeDown($event, s.n)" />
          <path :d="s.d" class="canvas-stroke-path" :stroke-width="s.w" />
        </g>
        <path v-if="draftStroke" :d="draftStroke" class="canvas-stroke-path is-draft" />
      </svg>

      <!-- 线上的那段标签（他 `canvas-path-label`，摆在贝塞尔 t=0.5 那一点上）。
           以前带 label 的边在屏上什么都不显示，而 jsoncanvas 里那一格是真数据 —— 那是"读到了却不画"。 -->
      <template v-for="item in edgeEls" :key="`label-${item.e.id}`">
        <!-- v-if 而不是 v-show：没带标签的边**根本不该有标签节点**（留一个空壳在 DOM 里，
             下一个人只会去查"为什么有个空的标签容器"）。 -->
        <div
          v-if="item.label"
          class="canvas-path-label-wrapper"
          :class="{ 'is-themed': !!item.e.color }"
          :style="{ left: `${item.label.at.x}px`, top: `${item.label.at.y}px`, '--canvas-color': item.color || '', '--zoom-multiplier': view.zoom }"
          data-testid="canvas-edge-label"
          @click="onEdgeLabelClick($event, item.e.id)"
        >
          <!-- 就地编辑那一枚（他 `i9` 的 textareaEl）：平时 contenteditable=false，
               进编辑才翻上去并挂 `is-editing`（他那圈 0.1875rem 描边）。编辑期不回填文字 ——
               Vue 重写 textContent 会把光标顶掉，他那边同一句是 `if (!isActiveElement()) setText(...)`。 -->
          <div
            class="canvas-path-label"
            :class="{ 'is-editing': editingEdgeLabel === item.e.id }"
            :contenteditable="editingEdgeLabel === item.e.id ? 'true' : 'false'"
            data-placeholder="添加标签"
            :ref="(el) => setEdgeLabelEl(item.e.id, el)"
            data-testid="canvas-edge-label-text"
            @blur="blurEdgeLabel()"
            @input="onEdgeLabelInput(item.e.id, $event.target as HTMLElement)"
            @keydown.enter.exact.prevent="blurEdgeLabel()"
            @keydown.esc.stop.prevent="cancelEdgeLabel()"
          >{{ editingEdgeLabel === item.e.id ? '' : item.label.text }}</div>
        </div>
      </template>

      <!-- 卡片层 = 世界坐标那一层：唯一带 transform 的元素。
           式子与 canvas-core.toScreen 严格同式：screen = (world + view) × zoom + size/2
           ⇒ translate(size/2) scale(zoom) translate(view)，transform-origin 0 0。
           pan/zoom 只改这一条 style，合成器接管，卡片零重排。 -->
      <div
        class="cap-canvas__world"
        data-testid="canvas-world"
        :style="{ transform: `translate(${size.width / 2}px, ${size.height / 2}px) scale(${view.zoom}) translate(${view.x}px, ${view.y}px)` }"
      >
      <div
        v-for="item in nodeEls"
        :key="item.n.id"
        class="cap-canvas__node"
        :class="[`is-${item.n.type}`, item.n.type === 'group' ? 'canvas-node-group' : '', { 'is-selected': selected.includes(item.n.id), 'is-editing': editingId === item.n.id || editingLabelId === item.n.id, 'is-themed': !!item.n.color, 'is-dragging': draggingIds.includes(item.n.id), 'is-batch-target': batchTargetId === item.n.id }]"
        :style="{
          left: item.left + 'px',
          top: item.top + 'px',
          width: item.width + 'px',
          height: item.height + 'px',
          // 卡片层自带 transform，卡内不再逐项乘缩放（--zoom-multiplier 回落 1）；
          // 把手那格要的是**逆**缩放（屏上恒定大小）⇒ 给 --canvas-inv-zoom（定义在 .cap-canvas__node）。
          '--canvas-inv-zoom': String(1 / (view.zoom || 1)),
          // 他那一条是 `.mod-canvas-color-N { --canvas-color: ... }` 挂在**卡片元素**上，
          ...(item.color ? { '--canvas-color': item.color } : {}),
        }"
        :data-testid="`canvas-node-${item.n.type}`"
        :data-node-id="item.n.id"
        @pointerdown="onNodeDown($event, item.n)"
        @dblclick.stop="onNodeDblClick(item.n)"
      >
        <!-- 组的标题那一枚逐字照他的 `.canvas-group-label`：摆在**框外左上**（top = -var(--an-space-1)×缩放、
             translate(0,-100%) + scale(缩放) 以左下角为原点）、1.5em、单行省略号、
             **空标题整枚不出现**（他 `n.toggle(!!i)`），上色时整枚底色就是那一档色、
             字色按他的亮度判据在深浅两档之间走。以前这一枚画在框**内**、字号走 caption，
             还挂了一枚他自己没有的子卡数量角标 ⇒ 那一格读得到（`label`）却画错了样子。 -->
        <div
          v-if="item.n.type === 'group' && item.title"
          class="canvas-node-label canvas-group-label"
          :class="item.fg || ''"
          data-testid="canvas-group-label"
          :data-node-id="item.n.id"
          :contenteditable="editingLabelId === item.n.id ? 'true' : 'false'"
          :ref="(el) => setLabelEl(item.n.id, el)"
          @blur="commitGroupLabel(item.n, $event)"
          @keydown.enter.exact.prevent="commitGroupLabel(item.n, $event)"
          @keydown.esc.stop.prevent="cancelGroupLabel()"
        >{{ editingLabelId === item.n.id ? '' : item.title }}</div>
        <!-- 卡片可见的那层框 = 他那枚 `.canvas-node-container`：**身体与内容都在这层里，这一层裁切**
             （现读 app.css：`display:flex; flex-direction:column; overflow:hidden; border:0.0625rem solid var(--canvas-color)`）。
             外层那颗 `.canvas-node` 在他那边只是摆位用的（`position:absolute; width:0; height:0`），
             所以组标题、悬停名字、八枚把手和四枚连线圆点**全部挂在外层**，不受这一层的裁切影响。
             我们以前把边框、底色、内衬全挂在外层，外层又没有 overflow ⇒ 卡里正文比卡片高时**整块溢到框外**
             （真浏览器实测：6.25rem 的卡里正文量到 7.875rem，上下各穿出 0.8125rem）—— 那就是「白板内容超出外部」那一条。
             这一层对组也是空的：组的身体靠它摆边框与 7% 染色，组标题仍在外面那一层。 -->
        <div class="canvas-node-container">
          <textarea
            v-if="editingId === item.n.id"
            class="cap-canvas__text-input alpha-widget--textarea nodrag"
            data-testid="canvas-text-input"
            :value="item.n.text || ''"
            @blur="onTextCommit(item.n, ($event.target as HTMLTextAreaElement).value)"
            @keydown.esc.stop="editingId = null" @mousedown.stop @pointerdown.stop
          />
        <!-- 低缩放那一档（他 `updateBreakpoint(t){ t ? mountContent() : unmountContent() }`）：
             卡里的 markdown、图与那枚外部页面**整块不挂**，只留一个 placeholder（他那枚 placeholder 对文件卡
             显示短文件名，对文本卡是空的）。正在编辑的那颗例外 —— 他那句判定里明写 `|| this.isEditing`。
             链接卡今天也照这一档：它的内容是一枚 iframe，缩到 6% 既看不见也白跑一个外部页面。 -->
        <div
          v-else-if="!contentMounted && item.n.type !== 'group'"
          class="canvas-node-placeholder"
          data-testid="canvas-placeholder"
        >{{ item.n.type === 'link' ? (item.n.url || '') : (item.n.type === 'file' ? (item.n.file || '') : '') }}</div>
        <div
          v-else-if="item.n.type === 'text'"
          class="cap-canvas__text cap-chat-dialog__md cap-md-doc"
          data-testid="canvas-card-md"
          @click="onCardClick($event)"
          v-html="cardHtml(item.n)"
        />
        <div v-else-if="item.n.type === 'file'" class="cap-canvas__file" :class="`is-${fileKindOf(item.n)}`">
          <img
            v-if="fileKindOf(item.n) === 'image' && !imgFailed[item.n.id]"
            class="cap-canvas__file-img"
            data-testid="canvas-file-img"
            :src="fileImgUrl(item.n.file)"
            :alt="item.n.file"
            loading="lazy"
            draggable="false"
            @error="onImgFail(item.n.id)"
            @dblclick.stop="openFileCard(item.n)"
          />
          <!-- 视频 / 音频 / pdf：他那边按扩展名分派 `media-embed`+`video-embed` / `audio-embed` / `pdf-embed`
               （现读 app.js 偏移 2383433 那一段），pdf 那一枚就是 `createEl("iframe")` 且宽高 100%。
               源都走 `kbAssetUrl` 那一条（与图同一个口，不在这里再拼一遍 URL）。 -->
          <video
            v-else-if="fileKindOf(item.n) === 'video'"
            class="cap-canvas__file-media canvas-embed media-embed video-embed"
            data-testid="canvas-file-video"
            :src="fileImgUrl(item.n.file)"
            controls
            preload="metadata"
            draggable="false"
          />
          <audio
            v-else-if="fileKindOf(item.n) === 'audio'"
            class="cap-canvas__file-audio canvas-embed audio-embed"
            data-testid="canvas-file-audio"
            :src="fileImgUrl(item.n.file)"
            controls
            preload="metadata"
          />
          <iframe
            v-else-if="fileKindOf(item.n) === 'pdf'"
            class="canvas-embed pdf-embed"
            data-testid="canvas-file-pdf"
            :src="fileImgUrl(item.n.file)"
            frameborder="0"
          />
          <!-- 笔记卡：卡里嵌的就是**那一篇的渲染态**（他 file node 同形）。名字那一行只留三种情况：
               ① 还没取到正文（首帧、在取）；② 取不到 / 读出来是空的（`fileBodyWhy` 那句会显示出来，
               不给一片空白冒充"这篇没内容"）；③ 图取不到的图片卡（碎图撤掉后总得说一句人话）。 -->
          <!-- 笔记卡 = 属性表 + 那一篇的渲染态（他 file node 里这两样都在，从前我们只画了后面那半）。
               外层这一枚走 `display: contents`：它只是模板上的一个接缝，不参与布局 ⇒
               属性表与正文仍是 `.cap-canvas__file` 那根列里的直接子元素，正文原有的几何一格不动
               （这一维 jsdom 量不到，所以宁可让新东西挂在外层已有的那根列上，也不引入一层盒）。
               ⚠ 三处**明写的从简**（不是照抄漏了）：他那几枚标签胶囊能点（点了按标签筛库）、
               每行末尾有一枚 ✕（删这一格属性）、表尾还挂一行「+ 添加笔记属性」。
               这块板没有就地改属性的口子 ⇒ 这三样一律不画，属性表做成只读
               （§1.6：摆一枚按不动的 ✕ 就是假开关）。 -->
          <div
            v-else-if="fileKindOf(item.n) === 'canvas'"
            class="cap-canvas__file-board"
            data-testid="canvas-file-board"
          >
            <span class="cap-canvas__file-name">{{ canvasFileShortName(item.n.file) }}</span>
            <span v-if="fileCanvasInfo(item.n).unreadable" class="cap-canvas__file-board-empty">这份画板文件读不出内容</span>
            <template v-else>
              <span class="cap-canvas__file-board-n" data-testid="canvas-file-board-count">{{ fileCanvasInfo(item.n).nodes }} 张卡 · {{ fileCanvasInfo(item.n).edges }} 根线</span>
              <div
                v-for="(line, li) in fileCanvasInfo(item.n).texts"
                :key="li"
                class="cap-canvas__file-board-line"
                data-testid="canvas-file-board-line"
              >{{ line }}</div>
            </template>
          </div>
          <div
            v-else-if="fileKindOf(item.n) === 'excalidraw'"
            class="cap-canvas__file-draw"
            data-testid="canvas-file-draw"
          >
            <span class="cap-canvas__file-name">{{ canvasFileShortName(item.n.file) }}</span>
            <!-- 笔迹预览：只画 freedraw 那些线（文字仍列在下面 —— 为什么不摆进图里，判据那条注释写了）。
                 viewBox 已经含笔迹外接框 + 一半最粗笔，所以这儿只挂 `meet`，不再算缩放。 -->
            <svg
              v-if="fileInk(item.n).drawn"
              class="cap-canvas__file-ink"
              data-testid="canvas-file-ink"
              :viewBox="fileInk(item.n).viewBox"
              preserveAspectRatio="xMidYMid meet"
            >
              <path
                v-for="(p, pi) in fileInk(item.n).paths"
                :key="pi"
                data-testid="canvas-file-ink-path"
                :d="p.d"
                fill="none"
                :stroke="p.stroke || 'currentColor'"
                :stroke-width="p.width"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
            <div
              v-for="(line, li) in fileDrawLines(item.n)"
              :key="li"
              class="cap-canvas__file-draw-line"
              data-testid="canvas-file-draw-line"
            >{{ line }}</div>
            <span
              v-if="fileInk(item.n).skipped.length || fileInk(item.n).problems.length"
              class="cap-canvas__file-draw-skip"
              data-testid="canvas-file-draw-skip"
            >{{ fileDrawReadout(item.n) }}</span>
          </div>
          <div
            v-else-if="fileKindOf(item.n) === 'note' && (fileCardHtml(item.n) || cardProps(item.n).length)"
            class="cap-canvas__file-note"
            data-testid="canvas-file-note"
          >
            <div v-if="cardProps(item.n).length" class="canvas-node-props" data-testid="canvas-file-props">
              <div class="canvas-node-props__title">笔记属性</div>
              <div v-for="p in cardProps(item.n)" :key="p.key" class="canvas-node-props__row">
                <component :is="propIcon(p.key, p.value)" :size="12" class="canvas-node-props__icon" />
                <span class="canvas-node-props__key">{{ p.key }}</span>
                <span v-if="chipUnknown(p.value)" class="canvas-node-props__value">{{ propText(p.value) }}</span>
                <span v-else-if="isChipProp(p.key, p.value)" class="canvas-node-props__chips">
                  <span v-for="c in chipList(p.value)" :key="c" class="canvas-node-props__chip">{{ c }}</span>
                  <span v-if="!chipList(p.value).length" class="canvas-node-props__empty">（空）</span>
                </span>
                <span v-else class="canvas-node-props__value">{{ propText(p.value) }}</span>
              </div>
            </div>
            <div
              v-if="fileCardHtml(item.n)"
              class="cap-canvas__file-md cap-chat-dialog__md cap-md-doc"
              data-testid="canvas-file-md"
              @click="onCardClick($event)"
              v-html="fileCardHtml(item.n)"
            />
          </div>
          <span v-else class="cap-canvas__file-name">{{ item.n.file || '(没选文件)' }}</span>
        </div>
        <!-- 网址卡：卡里嵌的就是那一个页面（他 `.canvas-node-content .external-embed` 同形，
             几何与 sandbox 两条都照抄，见 `LINK_SANDBOX` 那条注释）。取不到内容时屏上就是空白一块 ——
             那是外部站点自己的决定（`X-Frame-Options`），不是我们没接：地址那一行在卡上方的悬停标签里。 -->
        <div v-else-if="item.n.type === 'link'" class="cap-canvas__link">
          <!-- 「改网址」的就地那一格（从前链接卡建完就改不了 —— 只能删了重建，那是功能缺的不是设计）。
               输入样式复用文本卡那一枚，不另起一套皮肤（共用形状落成皮肤里的类，板只挂类名）。 -->
          <input
            v-if="linkEditId === item.n.id"
            class="cap-canvas__text-input"
            data-testid="canvas-link-input"
            :value="item.n.url || ''"
            @blur="commitLinkUrl(item.n, ($event.target as HTMLInputElement).value)"
            @keydown.enter.prevent="commitLinkUrl(item.n, ($event.target as HTMLInputElement).value)"
            @keydown.esc.stop="linkEditId = null"
          />
          <iframe
            v-if="item.n.url && linkEditId !== item.n.id"
            class="canvas-embed external-embed"
            data-testid="canvas-link-embed"
            :src="linkEmbedSrc(item.n)"
            :sandbox="LINK_SANDBOX"
            allow="fullscreen"
            referrerpolicy="strict-origin-when-cross-origin"
            frameborder="0"
          />
          <span v-else class="cap-canvas__file-name">(没填地址)</span>
        </div>
        </div>

        <!-- 文件卡 / 链接卡上方那一行名字：位置与组标题同一份几何（`.canvas-node-label`），
             但多一枚 `mod-hover-label` ⇒ 平时不透明度 0，鼠标进这张卡才亮（他 `updateNodeLabel` 里
             `n.toggleClass("mod-hover-label", "hover" === 模式)`）。点它 = 打开那一篇（他 `onLabelClick`）。
             文本卡没有这一枚（他的文本卡上方不挂名字），组也没有（组的标题是常显的，不吃 hover）。 -->
        <div
          v-if="item.cardLabel && (item.n.type === 'file' || item.n.type === 'link')"
          class="canvas-node-label mod-hover-label"
          data-testid="canvas-card-label"
          @click="onCardLabelClick(item.n)"
        >{{ item.cardLabel }}</div>

        <!-- 八枚改尺寸的把手（四条边 + 四个角）与四枚连线圆点：选中之后才出现，只读那一档整块不渲染。
             组也要有那八枚 —— 现读他 `.canvas-node-group .canvas-node-resizer{pointer-events:initial}`：
             他那边的组**能拖角改大小**（以前我们整块不给，等于把这一条能力从组上删掉了）。 -->
        <template v-if="selected.includes(item.n.id) && !isReadonly">
          <!-- 逐颗的八枚把手只在**选了一颗**时长在这颗上；选到两颗以上就换到外面那一框上
               （他 `.is-selected .canvas-node-resizer{pointer-events:none}` 关的就是这一档）。
               ⚠ 连线圆点是**这条把手的儿子**，不是它的兄弟 —— 现读他 app.js 的构造：
               `createDiv({cls:"canvas-node-resizer",attr:{"data-resize":e}})` 之后紧接
               `i.createDiv({cls:"canvas-node-connection-point",attr:{"data-side":e}})`，再 `n.append(i)`。
                nesting 就是他那两个手势不打架的办法：命中圆点 ⇒ 儿子那条 `onConnectionPointerdown`；
               命中把手别处 ⇒ 爸爸那条 `onResizePointerdown`。我们从前把圆点摆成兄弟、靠 `z-index:2` 压上去，
               能命中（真浏览器实测过），但那是 var(--an-space-3) 的一枚小点**骑在框外**（`right:-var(--an-space-15)`），
               比他那一枚 var(--an-space-5)×缩放、贴在框内 0.0625rem 的目标小一圈 —— 手感上就是"点不着、连不上"。
               所以这一格改成逐字照他：圆点长在把手里、尺寸吃 `--resizer-size × --zoom-multiplier`、
               四边各一枚、角上没有。 -->
          <template v-if="selected.length === 1">
            <span
              v-for="h in RESIZE_HANDLES"
              :key="h"
              class="canvas-node-resizer"
              :data-resize="h"
              data-testid="canvas-resize"
              @pointerdown="onResizeDown($event, item.n, h)"
              @dblclick.stop="onResizerDblclick(item.n, h)"
            />
          </template>
          <!-- 连线圆点仍然只给卡：他那边的组是**框**，从框上拖不出线（组参与连线靠的是它装的那些卡）。
               ⚠ 这一枚挂在这颗卡上、而不是挂在上面那八枚把手里 —— 两处都是他的形状，但只有一处能照抄：
               他那边每一颗被选中的卡各有一枚 `.canvas-node-interaction-layer`（八枚把手与四枚圆点都在里面），
               而我们是"选到两颗以上时改尺寸那一层整块搬到外面那个并集框上"（㉕ 那条锁钉的就是这一格：
               逐颗的 `canvas-resize` 归零、四枚圆点仍然在）。所以圆点必须独立于逐颗把手存在。
               他那两个手势不打架靠的是 `pointer-events` 的分层（把手 `.is-selected{pointer-events:none}`、
               圆点自己 `pointer-events:all`），我们这里靠 `stopPropagation`：抓到圆点就不起改尺寸手势
               —— 下面那条行为锁钉的是这件事真的成立，不是"元素在不在"。 -->
          <template v-if="item.n.type !== 'group'">
            <span
              v-for="s in EDGE_SIDES"
              :key="s"
              class="canvas-node-connection-point"
              :class="`canvas-node-connection-point--${s}`"
              :data-side="s"
              data-testid="canvas-edge-handle"
              :title="'拖出去连线'"
              @pointerdown="onEdgeHandleDown($event, item.n, s)"
            />
          </template>
        </template>
      </div>
      </div>

      <!-- 选中两颗以上：那八枚把手长在**这一框**上（他那边是一枚跟随选中框的 `interactionEl`，
           同一时刻逐颗的把手被 `.is-selected .canvas-node-resizer{pointer-events:none}` 关掉）。
           拖它 = 整批按相对映射一起缩放（`batchMaps` / `batchResize`）。
           同一颗框在选中两颗以上时还兼作他那枚**批连环框**（`canvas-batch-connection-frame`：
           虚线 + 淡底，右侧居中一枚圆把手）—— 两件事共用一颗框，不在屏上摆第二层同心框。 -->
      <div
        v-if="selectionBox"
        class="cap-canvas__selection"
        :class="{ 'canvas-batch-connection-frame': batchFrameOn }"
        :style="selectionBox"
        data-testid="canvas-selection-box"
      >
        <span
          v-for="h in RESIZE_HANDLES"
          :key="h"
          class="canvas-node-resizer"
          :data-resize="h"
          data-testid="canvas-selection-resize"
          @pointerdown="onBatchResizeDown($event, h)"
        />
        <!-- 批连那一枚把手：他那边是 `position:absolute; right:0; top:50%; translate(50%,-50%)`
             的 var(--an-space-8) 命中区（本体透明，看得见的那 var(--an-space-3) 圆点是 `::after`）—— 见 CSS 那段。
             `<span>` 不是 `<button>`：本板所有拖拽 affordance（八枚把手、四枚连线圆点）都没有
             键盘故事，单独给它一个 tabindex 就是摆一枚"键盘按了没反应"的钮（§1.6）；他那边那枚
             `<button>` 的 focus-visible 光环因此**不抄**（明写的偏离）。 -->
        <span
          v-if="batchFrameOn"
          class="canvas-batch-connection-frame__handle"
          :data-dragging="batchDragging ? 'true' : 'false'"
          data-testid="canvas-batch-handle"
          :title="`拖这一枚：把选中的 ${selected.length} 张卡各接一根线到落点`"
          @pointerdown="onBatchLinkDown($event)"
        />
      </div>
      <div v-if="marqueeStyle" class="cap-canvas__marquee" :style="marqueeStyle" data-testid="canvas-marquee" />
      <!-- 选中一根线 ⇒ 两端各一枚可拖的把手（拖它改这一端接到哪颗卡；松手没吸到任何卡 = 删这根线）。
           类名吃他那两枚：`canvas-node-connection-point`（同一款圆点）+ `is-edge-end`（我们这一档的位置）。 -->
      <span
        v-for="h in edgeEndEls"
        :key="`end-${h.id}-${h.end}`"
        class="canvas-node-connection-point is-edge-end"
        :style="{ left: `${h.x}px`, top: `${h.y}px` }"
        data-testid="canvas-edge-end"
        :title="h.end === 'from' ? '拖这一端改接到别的卡' : '拖这一端改接到别的卡'"
        @pointerdown="onEdgeEndDown($event, h.id, h.end)"
      />
      <div v-if="ghostBox" class="cap-canvas__ghost" :style="ghostBox" data-testid="canvas-ghost" />
      <!-- 吸附辅助线（他 `canvas-snaps` 那层：一类一条 line + 每组一对 circle，z 在卡片之上）。
           只在**真的吸上了**那一帧才有内容 —— 松手与关吸附都回到零颗，屏上不会留一条假线。 -->
      <svg v-if="snapGeo" class="canvas-snaps" data-testid="canvas-snaps" :width="size.width" :height="size.height">
        <line
          v-for="(l, i) in snapGeo?.lines || []"
          :key="`sl-${i}`"
          :x1="l.x1"
          :y1="l.y1"
          :x2="l.x2"
          :y2="l.y2"
          :stroke-width="snapGeo?.lw"
        />
        <circle v-for="(d, i) in snapGeo?.dots || []" :key="`sc-${i}`" :cx="d.cx" :cy="d.cy" :r="snapGeo?.r" />
      </svg>

    <!-- 小地图（他 SoulLens「灵境」那种空间画布的长距离导航配件）：整张图缩成一枚概览、
         当前视口框出来，点一下瞬移过去。**默认收着**，HUD 那一颗开（只读也开 ——
         只读禁的是编辑，不是看与跳）。判据（投影比例、留白、视口框换算）在
         `canvas-core.minimapModel` 一处，这里只挂组件与回投 navigate。 -->
    <MiniMap v-if="showMini" :model="miniModel" :readonly="isReadonly" @navigate="onMiniNavigate" />

    <!-- 小地图开关：不在右上角 `.canvas-controls` 那一列（锁死的 5 组），单独一枚浮钮摆右下角、与概览面板同侧；
         只读也开（只读禁编辑不禁导航）。标题一个词不带括号。判据在 canvas-core.minimapModel，这里只挂钮与回投。 -->
    <button
      class="azb__btn azb__btn--fab canvas-minimap-fab"
      type="button"
      data-testid="canvas-minimap-toggle"
      :class="{ 'is-active': showMini }"
      :aria-pressed="showMini ? 'true' : 'false'"
      :title="showMini ? '收起小地图' : '小地图'"
      @click.stop="toggleMini()"
    >
      <IconCanvasMinimap :size="16" />
    </button>

    <!-- 右上角那一列 = 他的 `.canvas-controls`：**竖排分组**，不是一条横排。
         分组内容按现读到的调用点：① quickSettings（可编辑时开菜单、只读时这一颗就是「解除只读」）
         ② plus / rotate-cw(回到 100%) / maximize(适合) / minus ③ undo-2 / redo-2 ④ help-circle(仅桌面)。
         他那一列**不显示百分比**，这里多出来的 `cap-canvas__readout` 是我们的读数（缩放与张数都是真值，
         不是摆设）—— 这是与参照物有意不同的一处，写在账上，别当"他也有"。
         ⚠ 同一条账上再补两处（2026-11-05 字面读 app.js @3068797–3070527 / app.css）：
         ① 他那一列**没有画笔/橡皮这一组**（1.12.7 的画布控制列里没有 draw 工具）—— 第五组是我们的功能，
            别在对照时记成"他还做了、我们没补"；
         ② 他每组挂的 `mod-raised` 在 app.css 里只服务一条规则（`body.is-screenshotting .mod-raised{visibility:hidden}`），
            是"截图时藏浮层"的标记而不是皮肤；我们没有截图那一档 ⇒ **不抄这个类名**（抄了就是装饰类，
            正是本仓反复数的「标了不生效」）。
         ③ 他 `.canvas-controls` 本体只有 `inset-inline-end/top/gap = var(--an-space-2)` 三条，**没有 align-items** ——
            因为列里没有比钮宽的一件；我们多了那行读数，所以必须自己写 `flex-end`（见下面那条样式）。 -->
    <div class="canvas-controls" data-testid="canvas-hud">
      <div class="canvas-control-group">
        <button
          class="azb__btn azb__btn--ctl canvas-control-item"
          type="button"
          data-testid="canvas-settings"
          :class="{ 'is-active': settingsOpen }"
          :title="isReadonly ? '解除只读' : '画布设置'"
          @click.stop="onSettingsClick"
        >
          <IconCanvasLock v-if="isReadonly" :size="16" />
          <IconCanvasSettings v-else :size="16" />
        </button>
      </div>
      <div class="canvas-control-group">
        <button class="azb__btn azb__btn--ctl canvas-control-item" type="button" data-testid="canvas-zoom-in" title="放大" @click.stop="zoomIn"><IconCanvasZoomIn :size="16" /></button>
        <button class="azb__btn azb__btn--ctl canvas-control-item" type="button" data-testid="canvas-zoom-reset" title="回到 100%" @click.stop="zoomReset"><IconCanvasReset :size="16" /></button>
        <button class="azb__btn azb__btn--ctl canvas-control-item" type="button" data-testid="canvas-fit" title="缩放到适合" @click.stop="fit"><IconCanvasFit :size="16" /></button>
        <button class="azb__btn azb__btn--ctl canvas-control-item" type="button" data-testid="canvas-zoom-out" title="缩小" @click.stop="zoomOut"><IconCanvasZoomOut :size="16" /></button>
      </div>
      <div class="canvas-control-group">
        <button class="azb__btn azb__btn--ctl canvas-control-item" type="button" data-testid="canvas-undo" :class="{ 'is-disabled': !undoStack.length }" :disabled="!undoStack.length" title="撤销" @click.stop="undo"><IconCanvasUndo :size="16" /></button>
        <button class="azb__btn azb__btn--ctl canvas-control-item" type="button" data-testid="canvas-redo" :class="{ 'is-disabled': !redoStack.length }" :disabled="!redoStack.length" title="重做" @click.stop="redo"><IconCanvasRedo :size="16" /></button>
      </div>
      <div class="canvas-control-group">
        <button class="azb__btn azb__btn--ctl canvas-control-item" type="button" data-testid="canvas-help" :class="{ 'is-active': helpOpen }" title="画板帮助" @click.stop="helpOpen = !helpOpen; settingsOpen = false"><IconCanvasHelp :size="16" /></button>
      </div>
      <!-- 小地图开关不在右上角这一列（那一列形状是锁死的 5 组：设置/缩放四颗/撤销重做/帮助/画笔），
           已挪到右下角浮钮 canvas-minimap-toggle，免得动到那条锁。 -->
      <!-- 第五组 = **我们加的**两颗（画笔 / 橡皮）。他那四组是 设置 / 缩放四颗 / 撤销·重做 / 帮助，
           自由绘制不在他的名单里 —— 那是 Excalidraw 插件的能力。摆在这一列最下面、
           不插进他那四组中间，是为了让"哪一组是他的、哪一组是我们的"在屏上一眼分得清。 -->
      <div v-if="!isReadonly" class="canvas-control-group">
        <button
          class="azb__btn azb__btn--ctl canvas-control-item"
          type="button"
          data-testid="canvas-pen"
          :class="{ 'is-active': penMode }"
          :aria-pressed="penMode ? 'true' : 'false'"
          title="画笔"
          @click.stop="setTool('pen')"
        >
          <IconEdit :size="16" />
        </button>
        <button
          class="azb__btn azb__btn--ctl canvas-control-item"
          type="button"
          data-testid="canvas-eraser"
          :class="{ 'is-active': eraseMode }"
          :aria-pressed="eraseMode ? 'true' : 'false'"
          title="橡皮"
          @click.stop="setTool('erase')"
        >
          <IconCanvasEraser :size="16" />
        </button>
        <!-- 这一颗只在**开着笔**的时候出现：关着笔还挂一枚打不开的选项钮，就是用户说的那种多余的东西 -->
        <button
          v-if="penMode"
          class="azb__btn azb__btn--ctl canvas-control-item"
          type="button"
          data-testid="canvas-pen-options"
          :aria-pressed="penPickerOpen ? 'true' : 'false'"
          title="笔宽与笔色"
          @click.stop="togglePenPicker"
        >
          <span class="canvas-pen-dot" :style="penColor ? { background: `var(--canvas-color-${penColor})` } : undefined" />
        </button>
      </div>
      <div class="cap-canvas__readout" data-testid="canvas-readout">{{ Math.round(view.zoom * 100) }}% · {{ doc.nodes.length }} 张卡 · {{ doc.edges.length }} 根线</div>
    </div>

    <div v-if="penMode && penPickerOpen" class="an-menu-pop canvas-popover canvas-popover--pen" data-shell-control="popover" data-testid="canvas-pen-menu" @pointerdown.stop>
      <button
        v-for="o in PEN_WIDTHS"
        :key="o.id"
        class="azb__menu-item azb__menu-item--value"
        :class="{ 'is-active': penWidth === o.w }"
        type="button"
        :data-testid="`canvas-pen-width-${o.id}`"
        @click="pickPenWidth(o.w)"
      >
        <span class="canvas-pen-row__label">{{ o.label }}</span>
        <span class="canvas-pen-row__sample" :style="{ height: o.w + 'px' }" />
      </button>
      <div class="canvas-pen-colors">
        <button
        data-skin-allow="「不涂色」那一枚也是色板圆点那一族（空圈 = 无色的色块），不是命令钮"
          class="azb__btn an-control-btn cap-canvas__swatch is-none"
          data-shell-control="button"
          :class="{ 'is-active': !penColor }"
          type="button"
          data-testid="canvas-pen-color-none"
          title="默认色"
          @click="pickPenColor('')"
        />
        <button
        data-skin-allow="画笔颜色那一排色板圆点（同一族，参照物 .canvas-color-palette .swatch）"
          v-for="c in ['1','2','3','4','5','6']"
          :key="c"
          class="azb__btn an-control-btn cap-canvas__swatch"
          data-shell-control="button"
          :class="{ 'is-active': penColor === c }"
          :style="{ background: `var(--canvas-color-${c})` }"
          type="button"
          :data-testid="`canvas-pen-color-${c}`"
          :title="`第 ${c} 档`"
          @click="pickPenColor(c)"
        />
      </div>
    </div>

    <div v-if="settingsOpen" class="an-menu-pop canvas-popover" data-shell-control="popover" data-testid="canvas-settings-menu" @pointerdown.stop>
      <button class="azb__menu-item azb__menu-item--icon" type="button" data-testid="canvas-save" @click="commit(); settingsOpen = false"><IconFile :size="14" />保存到文件 (Ctrl+S)</button>
      <button class="azb__menu-item azb__menu-item--icon" type="button" data-testid="canvas-reload" @click="pull(); settingsOpen = false"><IconRefresh :size="14" />从盘上重新读取</button>
      <!-- 他那颗齿轮菜单里的三档勾选：`Snap to grid` / `Snap to objects` / `Read only`（现读 `showQuickSettingsMenu`）。
           前两档是真开关 —— 关掉以后拖卡就走 `snapOffset` 里那两条 `if`，一颗都不吸；不是画出来好看的。 -->
      <button class="azb__menu-item azb__menu-item--pick azb__menu-item--icon" :class="{ 'is-on': snapToGrid }" type="button" data-testid="canvas-snap-grid" @click="snapToGrid = !snapToGrid"><IconLayoutGrid :size="14" />吸附到网格</button>
      <button class="azb__menu-item azb__menu-item--pick azb__menu-item--icon" :class="{ 'is-on': snapToObjects }" type="button" data-testid="canvas-snap-objects" @click="snapToObjects = !snapToObjects"><IconCheckSquare :size="14" />吸附到其他卡片</button>
      <!-- 他那根滑杆（现读设置项本体：`min:-.7, max:2.3999…, step:.01, defaultValue:0`，
           文案「Zoom threshold for hiding card content」/「Lower values will increase performance but hide card content sooner when zooming out」）。
           右边两个读数：左边是他自己的 displayFormat（`100 × 1.2^e`），右边是把同一个值折回**看得懂的倍率**
           —— 因为真正生效的是 `2^(-1.7 - e)`，只写他那一个百分数会让人以为"31% 那档是 100%"。 -->
      <label class="azb__menu-item canvas-popover__slider" data-testid="canvas-zoom-breakpoint">
        隐藏卡内容的缩放阈值
        <AnNumberStepper
          class="canvas-popover__stepper"
          :model-value="zoomBreakpointOption"
          :min="CANVAS_ZOOM_BREAKPOINT_SLIDER.min"
          :max="CANVAS_ZOOM_BREAKPOINT_SLIDER.max"
          :step="CANVAS_ZOOM_BREAKPOINT_SLIDER.step"
          label="隐藏卡内容的缩放阈值"
          data-testid="canvas-zoom-breakpoint-input"
          @update:model-value="(v: string) => (zoomBreakpointOption = Number(v))"
        />
        <span class="canvas-popover__hint">（{{ zoomBreakpointLabel(zoomBreakpointOption) }}）</span>
      </label>
      <button class="azb__menu-item azb__menu-item--icon" type="button" data-testid="canvas-toggle-readonly" @click="toggleReadonly"><IconCanvasLock :size="14" />{{ localReadonly ? '解除只读' : '设为只读' }}</button>
    </div>
    <div v-if="helpOpen" class="an-menu-pop canvas-popover canvas-popover--help" data-shell-control="popover" data-testid="canvas-help-menu" @pointerdown.stop>
      <!-- 每行只有「一个词 + 几枚热键」，中间不留句子（判据与名单住在上面那个 `HELP_ROWS`）。 -->
      <div v-for="r in HELP_ROWS" :key="r.label" class="canvas-instruction" data-testid="canvas-help-row">
        <div class="canvas-instruction-label">{{ r.label }}</div>
        <div class="canvas-instruction-desc">
          <span v-for="k in r.keys" :key="k" class="setting-hotkey">{{ k }}</span>
        </div>
      </div>
    </div>

    <!-- 底部正中那块 = 他的 `.canvas-card-menu`：**参照物那三是 3 颗**，全都能点也能拖（`mod-draggable`），
         顺序照他代码（现读 app.js @3067249）：sticky-note（卡片）→ file-text（笔记）→ file-image（媒体），
         三枚字形逐字摘自他自己的图标字典（见 `alpha-icons.ts` 那三条的头注）。
         ⚠ 我们这一排实际是 **5 颗**：后面那两枚（插入图片 / 插入视频，的本地媒体口）是我们的功能，
         参照物没有 —— 它们**不带** `mod-draggable`（不是拖拽源，按下即开文件选择），所以也不吃那一族悬停上浮。
         注释从前写"三颗"而代码是五颗 = 账面比真实少，这一格已按真读数改；颗数与注释的一致性由
         `canvas-card-menu-count` 那把锁钉（注释里的数字必须等于块内真数出来的 `<button>` 数）。
         `@pointerdown.stop` 是必需的：前三颗各自起一个「拖出临时卡」手势，而它的按下原本还会
         冒到最外层那条 `@pointerdown="onBackgroundDown"` 上，同一次按下于是**又起一个框选**。 -->
    <div v-if="!isReadonly" class="an-menu-pop canvas-card-menu" data-shell-control="popover" data-testid="canvas-card-menu" @pointerdown.stop>
      <button class="azb__btn azb__btn--ico an-control-btn canvas-card-menu-button mod-draggable" type="button" data-shell-control="button" data-testid="canvas-palette-card" title="新建卡片" @pointerdown="onPaletteDown($event, 'text')" data-skin-allow="卡片面板那五枚是**拖拽源**（参照物 .canvas-card-menu-button.mod-draggable：按住拖出一张卡、悬停整枚上浮），不是按下即动的命令钮">
        <IconCanvasCard :size="32" />
      </button>
      <button class="azb__btn azb__btn--ico an-control-btn canvas-card-menu-button mod-draggable" type="button" data-shell-control="button" data-testid="canvas-palette-note" title="新建笔记" @pointerdown="onPaletteDown($event, 'file', 'note')" data-skin-allow="卡片面板那五枚是**拖拽源**（参照物 .canvas-card-menu-button.mod-draggable：按住拖出一张卡、悬停整枚上浮），不是按下即动的命令钮">
        <IconCanvasNote :size="32" />
      </button>
      <button class="azb__btn azb__btn--ico an-control-btn canvas-card-menu-button mod-draggable" type="button" data-shell-control="button" data-testid="canvas-palette-media" title="新建媒体" @pointerdown="onPaletteDown($event, 'file', 'media')" data-skin-allow="卡片面板那五枚是**拖拽源**（参照物 .canvas-card-menu-button.mod-draggable：按住拖出一张卡、悬停整枚上浮），不是按下即动的命令钮">
        <IconCanvasMedia :size="32" />
      </button>
      <button class="azb__btn azb__btn--ico an-control-btn canvas-card-menu-button" type="button" data-shell-control="button" data-testid="canvas-palette-image" title="插入图片" @click="pickLocalMedia('image')" data-skin-allow="与上面三枚同一形（取本地媒体的图标格，参照物 .canvas-card-menu-button）">
        <IconGalleryVertical :size="32" />
      </button>
      <button class="azb__btn azb__btn--ico an-control-btn canvas-card-menu-button" type="button" data-shell-control="button" data-testid="canvas-palette-video" title="插入视频" @click="pickLocalMedia('video')" data-skin-allow="与上面四枚同一形（取本地媒体的图标格，参照物 .canvas-card-menu-button）">
        <IconPlay :size="32" />
      </button>
    </div>
    <!-- 本地媒体挑文件那枚：accept 由 pickLocalMedia 按型切，change 后清空 value ——
         同一枚 input 第二次选同名文件也要再触发 change。 -->
    <input
      ref="mediaInput"
      class="canvas-media-input"
      type="file"
      :accept="mediaAccept"
      data-testid="canvas-media-input"
      @change="onMediaChosen"
    >

    <!-- 选件那一格（他 `N8` / `B8` 打开的就是这一档：`.prompt` 挂在最上面、一枚搜索、一份名单、
         底部那行图例）。摆位是**这块板之内**（`.cap-canvas` 自己是包含块），不 Teleport 到 body ——
         那条老坑：搬出去之后坐标与"这块板被收起"两件事都会错。 -->
    <div v-if="filePicker" class="an-menu-pop canvas-prompt" data-shell-control="popover" data-testid="canvas-file-prompt" @pointerdown.stop>
      <!-- 他那一样是「整行输入 + 行尾一枚 ✕」（现读截图与 `.prompt-input` 那一族）：
           ✕ 是真动作（与 esc 同一条 `close`），不是画出来好看的装饰。 -->
      <div class="canvas-prompt__row">
        <input
          ref="filePickerInput"
          class="canvas-prompt__input"
          data-testid="canvas-file-prompt-input"
          type="text"
          :placeholder="filePicker.which === 'media' ? '搜索一个媒体…' : '搜索一篇笔记…'"
          :value="filePicker.q"
          @input="onFilePickerInput"
          @keydown="onFilePickerKey"
        >
        <button class="azb__btn azb__btn--ico canvas-prompt__close" type="button" data-testid="canvas-file-prompt-close" title="关闭" @click="closeFilePicker()">
          <IconClose :size="14" />
        </button>
      </div>
      <div class="canvas-prompt__list" data-testid="canvas-file-prompt-list">
        <button
        data-skin-allow="文件路径补全浮层里的候选行 = 选项行那一族，标准形状在共享弹层皮肤那侧（.alpha-select-pop__item），不是 .azb__btn"
          v-for="(r, i) in filePickerRows"
          :key="r"
          type="button"
          class="azb__menu-item canvas-prompt__item"
          data-shell-control="button"
          :class="{ 'is-selected': i === filePicker.i }"
          :data-testid="`canvas-file-prompt-row-${i}`"
          @click="filePickerPick(r)"
        >{{ r }}</button>
        <div v-if="!filePickerRows.length" class="canvas-prompt__empty" data-testid="canvas-file-prompt-empty">
          {{ filePicker.which === 'media' ? '库里没有对得上的图片' : '库里没有对得上的笔记' }}
        </div>
      </div>
      <!-- 只有笔记那一档给"起个新名"（他那一条 `allowCreateNewFile` 挂在笔记那个模态上，媒体没有） -->
      <button
      data-skin-allow="同一张路径浮层里「就建这一篇」那一行：仍是**一行**（行尾那句才是动作本体），不是命令钮"
        v-if="filePicker.which === 'note'"
        type="button"
        class="azb__menu-item canvas-prompt__item canvas-prompt__create"
        data-shell-control="button"
        data-testid="canvas-file-prompt-create"
        :disabled="!filePicker.q.trim()"
        @click="filePickerCreate()"
      >以这个标题新建：{{ filePicker.q.trim() || '（先打字）' }}</button>
    </div>

    <div v-if="problems.length" class="cap-canvas__problems" data-testid="canvas-problems">{{ problems.join(' · ') }}</div>
    <div
      v-if="fileMsg"
      class="cap-canvas__filemsg"
      :class="`is-${loadState}`"
      data-testid="canvas-filemsg"
      @mouseenter="notePause"
      @mouseleave="noteArm"
      @click="fileMsg = ''"
    >{{ fileMsg }}</div>

    <!-- 选中卡片头顶那一排 = 他的 `.canvas-menu`（挂在 `.canvas-menu-container` 里，
         容器 `position:absolute; width:0; height:0; top:0; left:0`，摆位由现算的选中集外框给：
         水平居中于外框、贴在顶边之上）。几何逐条照 app.css 偏移 532036 那一段。 -->
    <div
      v-if="toolbarVisible && toolbarBox"
      class="an-menu-pop canvas-menu-container"
      data-shell-control="popover"
      :style="{ left: `${toolbarBox.left}px`, top: `${toolbarBox.top}px` }"
      data-testid="canvas-card-tools"
      @pointerdown.stop
    >
      <div class="an-menu-pop canvas-menu" data-shell-control="popover">
        <button v-if="!isReadonly" class="azb__btn azb__btn--ico" type="button" data-testid="canvas-toolbar-delete" title="删除" @click="removeSelection">
          <IconTrash :size="16" />
        </button>
        <button
          v-if="!isReadonly"
          class="azb__btn azb__btn--ico"
          :class="{ 'is-on': toolbarColorOpen }"
          type="button"
          data-testid="canvas-toolbar-color"
          title="上色"
          @click="toolbarColorOpen = !toolbarColorOpen"
        >
          <span class="canvas-menu__dot" :style="toolbarColorDot() ? { background: toolbarColorDot() } : undefined" />
        </button>
        <button class="azb__btn azb__btn--ico" type="button" data-testid="canvas-toolbar-zoom" title="缩放到选中" @click="zoomToSelection">
          <IconCanvasZoomToSelection :size="16" />
        </button>
        <button
          v-if="selected.length >= 2 && !isReadonly"
          class="azb__btn azb__btn--ico"
          type="button"
          data-testid="canvas-toolbar-group"
          title="成组"
          @click="groupSelection"
        >
          <IconCanvasCreateGroup :size="16" />
        </button>
        <NodeColors v-if="toolbarColorOpen" :current="customColorSeed()" @pick="toolbarPick" />
      </div>
    </div>

    <div v-if="menu" class="an-menu-pop cap-canvas__menu" data-shell-control="popover" :style="{ left: menu.x + 'px', top: menu.y + 'px' }" data-testid="canvas-menu" @pointerdown.stop>
      <button class="azb__menu-item azb__menu-item--icon" type="button" data-testid="canvas-add-text" @click="addNode('text', { x: menu.gx, y: menu.gy }, menu.w && menu.h ? { width: menu.w, height: menu.h } : undefined)"><IconText :size="14" />新建卡片（文本）</button>
      <button class="azb__menu-item azb__menu-item--icon" type="button" data-testid="canvas-add-file" @click="addNode('file', { x: menu.gx, y: menu.gy }, menu.w && menu.h ? { width: menu.w, height: menu.h } : undefined)"><IconFilePlus :size="14" />添加文件</button>
      <button class="azb__menu-item azb__menu-item--icon" type="button" data-testid="canvas-add-link" @click="addNode('link', { x: menu.gx, y: menu.gy })"><IconLink :size="14" />添加网址</button>
      <button class="azb__menu-item azb__menu-item--icon" type="button" data-testid="canvas-add-group" @click="addNode('group', { x: menu.gx, y: menu.gy })"><IconCanvasCreateGroup :size="14" />新建分组</button>
      <template v-if="selected.length">
        <div class="cap-canvas__menu-sep" />
        <button class="azb__menu-item azb__menu-item--icon" type="button" data-testid="canvas-front" @click="bringFront"><IconBringToFront :size="14" />置顶</button>
        <button class="azb__menu-item azb__menu-item--icon" type="button" data-testid="canvas-back" @click="sendToBack"><IconSendToBack :size="14" />置底</button>
        <!-- 只有选中一颗链接卡时才给这一枚（给文本卡或文件卡改 url 就是写错格子，宁可不出现）-->
        <button v-if="linkSelected" class="azb__menu-item azb__menu-item--icon" type="button" data-testid="canvas-edit-url" @click="startLinkEdit"><IconEdit :size="14" />改网址</button>
        <!-- 文件卡那一条 = 参照物的 `actionEditFile`。我们以前只有"双击卡片"与"点悬停标签"两条口，
             右键菜单里没有 —— 从菜单进来的人看不到它，读起来就像"这个功能没做"（入口那条老账）。 -->
        <button v-if="fileSelected" class="azb__menu-item azb__menu-item--icon" type="button" data-testid="canvas-edit-note" @click="openFileCard(fileSelected)"><IconPencil :size="14" />编辑那篇笔记</button>
        <!-- 成组在他那边属于**选中卡片的右键菜单**（那一段菜单的 section 名单里有 "action"），
             不属于右上角那一列 `.canvas-controls` —— 所以从 HUD 挪到这里，位置照参照物 -->
        <button v-if="selected.length >= 2" class="azb__menu-item" type="button" data-testid="canvas-group" @click="groupSelection">成组</button>
        <!-- 排布那 13 条。他那边是二级菜单（section: align-h / align-v / arrange / distribute / justify），
             我们这一版是弹层里分三行摆开 —— **少于两颗就不摆**（分布/拉伸/排列 在他那儿第一句就是 `n.length<=1` 直接返回，
             摆一颗按了什么都不发生的钮就是 §1.6 说的假控件）。 -->
        <template v-if="selected.length >= 2">
          <div class="cap-canvas__menu-head">对齐</div>
          <div class="cap-canvas__menu-row">
            <button class="azb__menu-item azb__menu-item--row azb__menu-item--icon" type="button" data-testid="canvas-align-left" title="左对齐" @click="applyAlign('left')"><IconAlignLeft :size="14" />左</button>
            <button class="azb__menu-item azb__menu-item--row azb__menu-item--icon" type="button" data-testid="canvas-align-center" title="水平居中" @click="applyAlign('center')"><IconAlignCenter :size="14" />水平居中</button>
            <button class="azb__menu-item azb__menu-item--row azb__menu-item--icon" type="button" data-testid="canvas-align-right" title="右对齐" @click="applyAlign('right')"><IconAlignRight :size="14" />右</button>
          </div>
          <div class="cap-canvas__menu-row">
            <button class="azb__menu-item azb__menu-item--row" type="button" data-testid="canvas-align-top" title="上对齐" @click="applyAlign('top')">上</button>
            <button class="azb__menu-item azb__menu-item--row" type="button" data-testid="canvas-align-middle" title="垂直居中" @click="applyAlign('middle')">垂直居中</button>
            <button class="azb__menu-item azb__menu-item--row" type="button" data-testid="canvas-align-bottom" title="下对齐" @click="applyAlign('bottom')">下</button>
          </div>
          <div class="cap-canvas__menu-head">分布 · 拉伸 · 排列</div>
          <div class="cap-canvas__menu-row">
            <button class="azb__menu-item azb__menu-item--row" type="button" data-testid="canvas-distribute-h" title="横向等距" @click="applyDistribute('horizontal')">横向等距</button>
            <button class="azb__menu-item azb__menu-item--row" type="button" data-testid="canvas-distribute-v" title="纵向等距" @click="applyDistribute('vertical')">纵向等距</button>
          </div>
          <div class="cap-canvas__menu-row">
            <button class="azb__menu-item azb__menu-item--row" type="button" data-testid="canvas-justify-h" title="横向撑满整批的宽" @click="applyJustify('horizontal')">横向撑满</button>
            <button class="azb__menu-item azb__menu-item--row" type="button" data-testid="canvas-justify-v" title="纵向撑满整批的高" @click="applyJustify('vertical')">纵向撑满</button>
          </div>
          <div class="cap-canvas__menu-row">
            <button class="azb__menu-item azb__menu-item--row" type="button" data-testid="canvas-arrange-h" title="摊成一条横排" @click="applyArrange('horizontal')">横排</button>
            <button class="azb__menu-item azb__menu-item--row" type="button" data-testid="canvas-arrange-v" title="摊成一条竖排" @click="applyArrange('vertical')">竖排</button>
            <button class="azb__menu-item azb__menu-item--row" type="button" data-testid="canvas-arrange-grid" title="按行分行摆成网格" @click="applyArrange('grid')">网格</button>
          </div>
        </template>
        <!-- 上色那一排 = 与卡片头顶同一件 NodeColors（inline ⇒ 嵌在菜单行里）。
             从前这里把六枚圆点 + 自定义 + 取消**又抄了一遍**，几何还是旧那档 1.125rem 无环
             ⇒ 同一件事在两处屏幕样子不同、判据两份。自定义取色是他那份的第七枚
             （现读 app.js：`canvas-color-picker-custom` 里原生 color 控件），
             两条口子都只有 change 落盘（他 input 只改屏不 requestSave，我们不在拖动中写盘）。 -->
        <NodeColors inline :current="customColorSeed()" testid-prefix="canvas-color" @pick="applyColor" />
        <button class="azb__menu-item is-danger azb__menu-item--icon" type="button" data-testid="canvas-delete" @click="removeSelection"><IconTrash :size="14" />删除</button>
      </template>
    </div>

    <!-- 右键一根线的那张菜单。方向那三档照他 `labelLineDirection` 的子菜单
         （Nondirectional / Unidirectional / Bidirectional，当前那一档打勾），
         上色与删除沿用卡片那张的形状；标签那一格是**输入框**（他那边是就地 contentEditable，
         我们不在弹层里做原地编辑，先把"能改、能清、不静默写盘"这三件做对）。 -->
    <div
      v-if="edgeMenu"
      class="an-menu-pop cap-canvas__menu"
      data-shell-control="popover"
      :style="{ left: edgeMenu.x + 'px', top: edgeMenu.y + 'px' }"
      data-testid="canvas-edge-menu"
      @pointerdown.stop
    >
      <div class="cap-canvas__menu-head">线的方向</div>
      <button class="azb__menu-item azb__menu-item--icon" :class="{ 'is-active': edgeDirMode() === 'none' }" type="button" data-testid="canvas-edge-dir-none" @click="applyEdgeDir('none')"><IconLink :size="14" />无向</button>
      <button class="azb__menu-item azb__menu-item--icon" :class="{ 'is-active': edgeDirMode() === 'to' }" type="button" data-testid="canvas-edge-dir-to" @click="applyEdgeDir('to')"><IconChevronRight :size="14" />单向（箭头在另一端）</button>
      <button class="azb__menu-item azb__menu-item--icon" :class="{ 'is-active': edgeDirMode() === 'both' }" type="button" data-testid="canvas-edge-dir-both" @click="applyEdgeDir('both')"><IconChevronsUpDown :size="14" />双向</button>
      <div class="cap-canvas__menu-sep" />
      <div class="cap-canvas__menu-colors">
        <button
        data-skin-allow="色板圆点那一族（一枚色块 = 一个值）：底/描边/指针吃壳 .azb__btn，本板 scoped 把尺寸与圆角钉成色点（--an-control-tile-size / --an-control-radius-pill）"
          v-for="c in ['1','2','3','4','5','6']"
          :key="c"
          class="azb__btn an-control-btn cap-canvas__swatch"
          data-shell-control="button"
          :style="{ background: `var(--canvas-color-${c})` }"
          :data-testid="`canvas-edge-color-${c}`"
          type="button"
          :title="`给这根线上色：第 ${c} 档`"
          @click="applyEdgeColor(c)"
        />
        <button class="azb__btn an-control-btn cap-canvas__swatch is-none" type="button" data-shell-control="button" data-testid="canvas-edge-color-none" title="取消上色" @click="applyEdgeColor(null)" data-skin-allow="色板圆点那一族的「取消上色」（空圈 = 无色的那一块，参照物 .canvas-color-palette .swatch），不是命令钮" />
      </div>
      <div class="cap-canvas__menu-sep" />
      <!-- 他这张菜单里**没有输入框**：标签是就地改的（线中点那一枚本身，见 `onEdgeLabelClick`）。
           有标签 ⇒ 给「删除标签」；没有 ⇒ 给「编辑标签」（他 `editLabel()` 那一条）。 -->
      <button v-if="edgeMenuHasLabel" class="azb__menu-item azb__menu-item--icon" type="button" data-testid="canvas-edge-label-clear" @click="clearEdgeLabel"><IconTrash :size="14" />删除标签</button>
      <button v-else class="azb__menu-item azb__menu-item--icon" type="button" data-testid="canvas-edge-label-edit" @click="editEdgeLabelFromMenu"><IconEdit :size="14" />编辑标签</button>
      <button class="azb__menu-item azb__menu-item--icon" type="button" data-testid="canvas-edge-follow" title="沿线到另一端" @click="followConnection"><IconNodes :size="14" />沿这根线到另一端</button>
      <button class="azb__menu-item is-danger azb__menu-item--icon" type="button" data-testid="canvas-edge-delete" @click="deleteEdgeFromMenu"><IconTrash :size="14" />删除这根线</button>
    </div>

    <!-- 拖出一根线松在**空白处**的那张落点菜单（他 `onConnectionPointerdown` 的 end 分支：
         `(new dy).addSections(["action","file",""])` + 两条 `addItem` —— `actionAddCard`（"Add card"）
         与 `actionAddNote`（"Add note from vault"），都在 `action` 那一节，所以他这里就两行、不带图标）。
         「添加笔记」要一个名字：他开的是 `allowCreateNewFile` 的那个模态（能选现有的、也能起新名），
         我们这一格就地收名字 ⇒ **只走"起新名"那一路**，没名字时那条是 disabled —— 不给一枚点了没动静的按钮（§1.6）。 -->
    <div
      v-if="edgeDrop"
      class="an-menu-pop cap-canvas__menu"
      data-shell-control="popover"
      :style="{ left: `${edgeDrop.x}px`, top: `${edgeDrop.y}px` }"
      data-testid="canvas-edge-drop-menu"
      @pointerdown.stop
    >
      <button class="azb__menu-item azb__menu-item--icon" type="button" data-testid="canvas-edge-drop-card" @click="edgeDropAddCard"><IconCanvasCard :size="14" />添加卡片</button>
      <div class="cap-canvas__menu-sep" />
      <input
        v-model="edgeDropNoteName"
        class="cap-canvas__menu-note"
        type="text"
        placeholder="笔记标题（没有就新建）"
        data-testid="canvas-edge-drop-note-name"
        @keyup.enter="edgeDropAddNote()"
      >
      <button
        class="azb__menu-item azb__menu-item--icon"
        type="button"
        data-testid="canvas-edge-drop-note"
        :disabled="!edgeDropNoteName.trim()"
        @click="edgeDropAddNote()"
      ><IconCanvasNote :size="14" />添加笔记</button>
      <button class="azb__menu-item azb__menu-item--icon" type="button" data-testid="canvas-edge-drop-image" @click="edgeDropAddMedia('image')"><IconCanvasMedia :size="14" />添加图片并接上</button>
      <button class="azb__menu-item azb__menu-item--icon" type="button" data-testid="canvas-edge-drop-video" @click="edgeDropAddMedia('video')"><IconPlay :size="14" />添加视频并接上</button>
    </div>
  </div>
</template>

<style scoped>
/* 形状走共用皮肤（.azb 那套令牌），这一格只留白板自己的差异：
   无限画布的容器、卡片、把手、连线、HUD、右键菜单。 */
.cap-canvas {
  position: relative;
  overflow: hidden;
  min-height: 15rem;
  background: var(--an-bg-soft);
  outline: none;
  user-select: none;
  touch-action: none;
  /* 他那一条在 `.canvas-wrapper` 上（现读 app.css 偏移 512143：`--resizer-size: var(--an-space-5); --zoom-multiplier: 1`），
     改尺寸把手、连线圆点和那枚"线端把手"**共读这一格**。从前它只写在 `.canvas-node-resizer` 上，
     于是长在把手之外的线端那一枚读不到 ⇒ 换成 0 宽（看不见也点不着）。挂在最外层才是他那个形状。 */
  --resizer-size: var(--an-space-5);
  /* 另外两档也在最外层给**默认值**，而不是靠十五处消费各写一遍兜底：
     · `--zoom-multiplier` 由模板在卡片与那条 SVG 的 `:style` 上按当前缩放写（他同一支名字同一挂法），
       没写到的那些件（长在板上的线端把手、HUD）读这一格 = 1；
     · `--canvas-color` 他那边定义在 `body` / `body.theme-dark`（现读 app.css 偏移 511975 / 512022：
       亮/暗两档由 `--an-border` 现推）⇒ 未上色的卡也有一个真值，不是靠 fallback 兜。
       我们这一档跟着主题走（`--an-border` 本身就是分档的），所以挂在这块板的根上，
       上了色的卡仍由那颗 `:style` 覆盖掉它。
     ⚠ 这一格同时是本仓给 R16 记的那笔账：它只看声明、读不到 `:style` 运行时写进去的属性，
     从前把这一族 19 处全列成「悬空消费」。补上参照物自己那份默认值之后，那 19 处不再是悬空 ——
     这是**还账**（R16 的预算只许减），不是把尺子改松。 */
  --zoom-multiplier: 1;
  --canvas-color: var(--an-border);
}
.cap-canvas__world {
  position: absolute;
  inset: 0;
  /* ：pan/zoom 的唯一写入口就是绑在模板上的那一条 transform（与 toScreen 同式）。
     transform-origin 必须是 0 0 —— 式子里的 translate(size/2) 自己承担居中，默认的 50% 中心会加一遍原点偏移。 */
  transform-origin: 0 0;
  will-change: transform;
}
.canvas-edges { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
.canvas-edges > * { pointer-events: initial; }
/* 下面这几条的字面数值是从他 app.css 现读的（`.canvas-display-path` 2 单位、`.canvas-interaction-path` 24 单位、
   选中/悬停那两档加到 5.5 单位），并且一律乘 `--zoom-multiplier` —— 他那层的每一格都跟着缩放走。 */
.canvas-interaction-path { pointer-events: stroke; stroke: transparent; fill: none; stroke-linecap: round; stroke-width: calc(var(--an-space-6) * var(--zoom-multiplier, 1)); cursor: grab; }
.canvas-interaction-path:active { cursor: grabbing; }
.canvas-display-path { pointer-events: none; fill: none; stroke: var(--canvas-color, var(--an-border)); stroke-width: calc(var(--an-space-0) * var(--zoom-multiplier, 1)); transition: stroke-width 100ms ease-out; }
.canvas-edge.is-focused .canvas-display-path, .canvas-edge:hover .canvas-display-path { stroke-width: calc(0.34375rem * var(--zoom-multiplier, 1)); }
.canvas-edge.is-focused .canvas-interaction-path, .canvas-edge:hover .canvas-interaction-path { stroke: var(--canvas-color, var(--an-foreground)); stroke-opacity: 0.1; }
.canvas-path-end { pointer-events: none; fill: var(--canvas-color, var(--an-border)); stroke: var(--canvas-color, var(--an-border)); stroke-width: 0.0625rem; stroke-linecap: round; stroke-linejoin: round; transform-box: fill-box; transform: scale(var(--zoom-multiplier, 1)); }
.canvas-display-path.is-draft { stroke-dasharray: 4 4; opacity: .7; }
/* 批连手里那一根：同一支 `draftD`，但它是**一整批**的线 ⇒ 加粗一档、不提透明度，
   让人看得出"这一根落下去是一片"（与单根连线两种样子，不是两套画法） */
.canvas-display-path.is-draft.is-batch { stroke: var(--an-primary); stroke-width: calc(0.1875rem * var(--zoom-multiplier, 1)); stroke-dasharray: 7 5; opacity: 1; }
/* 线上那枚标签照他那两条（现读本机 app.css）：wrapper 只管摆位（`width/height: fit-content`），
   居中那一格在**标签自己**身上（`transform: translate(-50%,-50%)`）；字号 = `--font-ui-large`(var(--an-space-5)) × 缩放、
   内衬 = `--size-2-3`(var(--an-space-15)) × 缩放、圆角 = `--radius-s`(var(--an-space-1))、行高 = `--line-height-tight`(1.3)、
   底色 = `--background-primary`、最长 `17em × 缩放`（超出是换行，不是省略号）。
   ⚠ wrapper 不再 `pointer-events:none` —— 他那枚是**可以点**的（点一次选中这根线、再点就地编辑、Shift+点加减选），
   把它设成穿透就等于把这三条判据从屏上抹掉。 */
.canvas-path-label-wrapper { position: absolute; width: fit-content; height: fit-content; }
.canvas-path-label {
  font-size: calc(var(--an-space-5) * var(--zoom-multiplier, 1));
  background-color: var(--an-background);
  border-radius: var(--an-radius-sm);
  padding: calc(var(--an-space-15) * var(--zoom-multiplier, 1));
  line-height: 1.3;
  white-space: pre-wrap;
  transform: translate(-50%, -50%);
  text-align: center;
  max-width: calc(17em * var(--zoom-multiplier, 1));
  color: var(--an-foreground);
}
/* 编辑态那一圈（他 `.canvas-path-label.is-editing`）。他那条还写了 `border-color`，
   但这个元素没有边框宽度 ⇒ 那一格在他那边是不生效的，不抄死代码。 */
.canvas-path-label.is-editing { box-shadow: var(--an-shadow-card), 0 0 0 calc(0.1875rem * var(--zoom-multiplier, 1)) var(--canvas-color, var(--an-primary)); outline: none; }
.canvas-path-label[contenteditable="true"] { cursor: text; }
/* 空标签进编辑时那一格提示字（他 `data-placeholder: promptAddText()`） */
.canvas-path-label:empty::before { content: attr(data-placeholder); color: var(--an-muted-foreground); }
/* 吸附辅助线那一层：几何照他 app.css 那三句（`position:absolute` 铺满、`overflow:visible`、
   `pointer-events:none` 不吃点击、整层 `opacity:.6`），颜色吃我们自己的强调色 token 而不是他的 `--color-accent`。 */
.canvas-snaps { position: absolute; left: 0; top: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; opacity: .6; }
.canvas-snaps line { stroke: var(--an-primary); }
.canvas-snaps circle { fill: var(--an-primary); }

/* 卡片是**两层**（现读他 app.css 的解剖，不是我们发明的分层）：
   外层 `.canvas-node` 只管摆位（他那边甚至 `width:0;height:0`），组标题、悬停名字、
   八枚把手与四枚连线圆点都挂在这一层，所以它们**不会被身体那层的裁切吃掉**；
   里层 `.canvas-node-container` 才是看得见的那张卡：边框、圆角、底色、投影、内衬，
   并且 `overflow:hidden` ⇒ 正文比卡片高时**在里面裁掉**，而不是像从前那样整块溢出到框外
   （真浏览器实测：6.25rem 的卡里正文量到 7.875rem ⇒ 上下各穿出 0.8125rem = 用户说的「内容超出外部」）。 */
.cap-canvas__node {
  position: absolute;
  box-sizing: border-box;
  /* 折算只在这里发生一次：卡片在世界层里跟着 transform 缩放，把手要的是**逆**缩放
     （--canvas-inv-zoom 由 :style 给）⇒ 把手在屏上恒定大小，不随 zoom 忽大忽小。 */
  --resizer-live: calc(var(--resizer-size) * var(--canvas-inv-zoom, 1));
}
.canvas-node-container {
  box-sizing: border-box;
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: var(--an-space-2);
  overflow: hidden;
  border: 0.0625rem solid var(--canvas-color, var(--an-border));
  border-radius: var(--an-radius-md);
  background: var(--an-card);
  box-shadow: var(--an-shadow-float);
  color: var(--an-foreground);
  cursor: grab;
}
/* 上色那一档：`--canvas-color` 挂在卡片元素上，被**边框**与组标题共读；`is-themed` 直接用那一档整色边，
   组体/占位/组标题提示底统一吃壳 `--an-bg-soft`。
   以前这里消费的是另一支 `--canvas-node-color` 且只喂 `color:`（字色）—— 他那边没有这一说，
   而全仓又从未定义过那六枚，所以"上了色"在屏上六档彼此分不出来（这一格是本笔实测的因）。
   圆角同一条订正：他的卡片是 `--radius-m: var(--an-space-2)`，我们此前用 var(--an-space-1)。
   ⚠ 状态写在外层、生效在里层（`.canvas-node.is-selected .canvas-node-container`）就是他那两条的形状。 */
.cap-canvas__node.is-themed .canvas-node-container { border-color: var(--canvas-color, var(--an-border)); }
.cap-canvas__node.is-selected .canvas-node-container { border-color: var(--canvas-color, var(--an-primary)); }
/* 拖起来 / 改尺寸那一档的投影（他 `.canvas-node.is-selected.is-dragging .canvas-node-container`：
   `box-shadow: var(--shadow-drag), var(--shadow-border-accent)`，其中
   `--shadow-drag: var(--shadow-l)`、`--shadow-border-accent: 0 0 0 var(--an-space-0) var(--color-accent)`）。
   上色那一档他**不加**这圈大阴影（`.is-themed.is-dragging` 那条与选中态那条一字不差）
   ⇒ 这里用 `:not(.is-themed)` 得到同一效果，不"顺手补全"成两种都有。 */
.cap-canvas__node.is-selected.is-dragging:not(.is-themed) .canvas-node-container { box-shadow: var(--an-shadow-float), 0 0 0 var(--an-space-0) var(--an-primary); }
/* 组的身体：容器透明 + 体内统一吃壳 `--an-bg-soft` 提示底，
   边框是本体那条 `border: 0.0625rem solid var(--canvas-color)` —— **不是虚线**（虚线是我们自己发明的长相），
   上色时边框直接走整色。没上色时 `--canvas-color` 读不到 ⇒ 回主题边框色。 */
.cap-canvas__node.is-group .canvas-node-container {
  padding: 0;
  background: var(--an-bg-soft);
}
/* 上色边与选中边不在这里重复一遍 —— 上面那两条（`.is-themed` / `.is-selected`）是唯一判据处，
   组也是卡片的一种，同一件事写两遍迟早有一处先漂（§0 硬规则 2）。
   他没选中、也没聚焦的组**整枚不吃鼠标**：框里那些卡才是点击目标
   （他 `.canvas-node-group:not(.is-focused):not(.is-selected){pointer-events:none}`），
   只有标题与那八枚把手例外（他 `.canvas-node-group .canvas-node-resizer{pointer-events:initial}`）。 */
.canvas-node-group:not(.is-selected) { pointer-events: none; }
.canvas-node-group .canvas-node-resizer { pointer-events: initial; }
/* 标题那一枚逐字照他的 `.canvas-node-label` + `.canvas-group-label`：摆在**框外左上**、以左下角为原点
   按缩放放大、1.5em、单行省略号。他那边那三个数是 `--size-4-1:var(--an-space-1)` / `--size-4-2:var(--an-space-2)` / `--radius-s:var(--an-space-1)`
   （现读本机 theme 根），所以 top = -var(--an-space-1)×缩放、padding = var(--an-space-1) var(--an-space-2)、radius = var(--an-space-1)。 */
.canvas-node-label {
  position: absolute;
  left: 0;
  top: calc(-1 * var(--an-space-1) * var(--zoom-multiplier, 1));
  transform: translate(0, -100%) scale(var(--zoom-multiplier, 1));
  transform-origin: bottom left;
  max-width: calc(100% / var(--zoom-multiplier, 1));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  pointer-events: initial;
}
.canvas-group-label {
  font-size: 1.5em;
  line-height: 1;
  padding: var(--an-space-1) var(--an-space-2);
  border-radius: var(--an-radius-sm);
  color: var(--an-muted-foreground);
  background-color: var(--an-bg-soft);
}
/* 他那两条 cursor：非只读时这一枚是**抓组**的手（不是"看起来能点但其实没动作"的假控件） */
.cap-canvas:not(.is-readonly) .canvas-group-label { cursor: grab; }
.cap-canvas:not(.is-readonly) .canvas-group-label:active { cursor: grabbing; }
/* 卡片上方那一行名字的配色与"悬停才亮"，照他三条：
   · `--canvas-card-label-color: var(--text-faint)` ⇒ 我们这档就是 `--an-text-faint`；
   · `.canvas-node-label.mod-hover-label{opacity:0}` + `@media (hover: hover)` 里
     `.canvas-node:hover .canvas-node-label.mod-hover-label{opacity:1}`；
   · 标签自己也被悬停时回 `--text-muted`（他那条 `.canvas-node-label:hover`，权重比上面两条低，
     所以这里把 hover 那条写成 `.mod-hover-label:hover` 才压得住 —— 层叠不是装饰，写低了就不生效）。
   触屏那一档（`@media (hover: none)`）他吃的是 `.is-focused`，我们没有"聚焦"这一档，退到选中态。
   低缩放整枚不挂：吃的还是上面那条 `mod-zoomed-out`（组标题与它同一层）。 */
.canvas-node-label.mod-hover-label { color: var(--an-text-faint); opacity: 0; }
@media (hover: hover) {
  .cap-canvas__node:hover .canvas-node-label.mod-hover-label { opacity: 1; }
  .canvas-node-label.mod-hover-label:hover { color: var(--an-muted-foreground); }
}
@media (hover: none) {
  .cap-canvas__node.is-selected .canvas-node-label.mod-hover-label { opacity: 1; }
}
/* 上色时整枚底色就是那一档色（他 `is-themed` 那一条），字色按亮度配深/浅两档 ——
   判据在 `groupLabelForegroundClass`（他 `Ub`：加权 luma ≥150 算亮底）。 */
.cap-canvas__node.is-group.is-themed .canvas-group-label.mod-foreground-light:not([contenteditable="true"]) { color: var(--an-text-on-accent); }
.cap-canvas__node.is-group.is-themed .canvas-group-label.mod-foreground-dark:not([contenteditable="true"]) { color: var(--an-text-on-accent-inverted); }
.cap-canvas__node.is-group.is-themed .canvas-group-label:not([contenteditable="true"]) { background-color: var(--canvas-color, var(--an-border)); }
/* 就地编辑那一态（他 `[contenteditable="true"]`）：回到面板底色 + 那一档色的 var(--an-space-0) 描边、字色回正文色 */
.canvas-group-label[contenteditable="true"] {
  cursor: text;
  background-color: var(--an-card);
  box-shadow: 0 0 0 var(--an-space-0) var(--canvas-color, var(--an-primary));
  color: var(--an-foreground);
  text-overflow: initial;
  outline: none;
}
/* 他那两枚剩下的格子：
   · `.canvas-node-placeholder` = 内容被卸掉以后卡里那一片（现读：满格居中、`--size-4-6`=var(--an-space-6) 内衬、
     var(--an-space-8)、`--font-semibold`=600、底色改用壳提示底 `--an-bg-soft`）。他的世界层是 CSS `scale()` 变换过的，所以 var(--an-space-8)/var(--an-space-6) 是**世界单位**；
     我们这层是自己按倍率算屏幕像素的，故两处都乘 `--zoom-multiplier` 才是同一档观感。
   · `mod-zoomed-out` 那条他判的是 `u <= M7`（**不含设置值**的基准）：缩到那一档以下，连卡上面那行名字都不挂。 */
.canvas-node-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  width: 100%;
  height: 100%;
  overflow: hidden;
  overflow-wrap: anywhere;
  padding: calc(var(--an-space-6) * var(--zoom-multiplier, 1));
  font-size: calc(var(--an-space-8) * var(--zoom-multiplier, 1));
  font-weight: 600;
  background-color: var(--an-bg-soft);
  color: var(--an-foreground);
}
.cap-canvas.mod-zoomed-out .canvas-node-label { display: none; }
/* 阈值那根滑杆：跟着一列走、不另起一套宽度（浏览器默认 range 在这一列里会把弹层撑宽） */
.canvas-popover__slider { display: flex; align-items: center; gap: var(--an-space-2); }
.canvas-popover__stepper { width: 9.375rem; flex: 0 0 auto; }
/* ⚠ `width: 100%` 那一格是必需的，不是装饰：内容那一枚是 flex item，父级（`.canvas-node-container`，
   他那边对应 `.canvas-node-container` 套 `.canvas-node-content{width:100%;height:100%}`）是
   `display:flex` + `align-items:center`，所以内容默认**按内容收缩**。
   真浏览器实测（2026-10-11，离盘沙盒 420×340 的那张笔记卡）：不写这一条时容器只有 9.0625rem 宽。 */
/* 卡里的正文两枚同形（文本卡与文件卡在他那边就是同一个容器：现读 asar 里**根本没有 `.canvas-node-text`
   这个类**，文本节点走的也是 `.canvas-node-content.markdown-embed > .markdown-embed-content >
   .markdown-embed-content > .markdown-preview-view`）。他那一条规则只有两格：`padding: 0 var(--size-4-4)`（= var(--an-space-4) 横向、0 纵向）
   与 `display:flex; flex-direction:column`，**没有任何 text-align** ⇒ 卡里的字是左对齐的。
   我们此前那枚文本卡写着 `text-align: center` 而文件卡是 start —— 两枚自己就不一致，
   那个 center 是自造的（§1.6：观感不能一半照他一半凭手感）。横向内衬也补上他那一档。 */
.cap-canvas__text { width: 100%; font: var(--an-font-body); overflow-wrap: anywhere; text-align: start; padding: 0 var(--an-space-4); }
.cap-canvas__text-input {
  width: 100%;
  height: 100%;
  border: 0;
  background: transparent;
  color: inherit;
  font: var(--an-font-body);
  resize: none;
  outline: none;
}
/* file 卡：图吃满剩下的空间、按比例放（他那边就是 contain —— 卡片尺寸不该由我们改，
   而 `file` 卡的默认尺寸 400×400 是他 config 里那一格，图自己按比例缩） */
.cap-canvas__file { display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 0; }
.cap-canvas__file-img { flex: 1 1 auto; width: 100%; min-height: 0; object-fit: contain; }
.cap-canvas__file-name { font: var(--an-font-caption); color: var(--an-muted-foreground); }
/* 卡里嵌的那几件外部内容（网址 / pdf / 视频 / 音频）。
   `.external-embed` 的 600×350 是**读来的**（现读 app.css 偏移 353422：`width:37.5rem; max-width:100%; height:21.875rem`），
   媒体那两档他给的是 `display:flex` 居中 + 子项 `flex-shrink:0; flex-grow:1`（app.css 偏移 525213），
   这里同一意思写成"吃满卡、按比例装下"—— 卡的尺寸是数据，不许被内容顶大。 */
.canvas-embed { display: block; max-width: 100%; border: none; background: var(--an-background); }
.cap-canvas__link { display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; min-height: 0; }
.cap-canvas__link .external-embed { width: 37.5rem; height: 21.875rem; max-width: 100%; max-height: 100%; }
.cap-canvas__file.is-video,
.cap-canvas__file.is-audio,
.cap-canvas__file.is-pdf { align-items: center; justify-content: center; }
.cap-canvas__file-media { width: 100%; height: 100%; min-height: 0; max-height: 100%; object-fit: contain; }
.cap-canvas__file-audio { width: 100%; }
.cap-canvas__file .pdf-embed { width: 100%; height: 100%; min-height: 0; }
/* 那枚 iframe / video 会把"抓住这张卡拖走"吃掉。他那边是靠一层 `.canvas-node-content-blocker`
   挡住的（现读 app.css：`position:absolute; width:100%; height:100%; z-index:var(--layer-cover)`），
   我们用一条 `pointer-events` 达到同一效果、少一层 DOM：**没选中的时候**内容透传（点它 = 选中这张卡），
   选中之后才把事件交给里面（播放器、页面自己的交互）。 */
.cap-canvas__node:not(.is-selected) .canvas-embed { pointer-events: none; }
/* 笔记卡里那一枚正文容器（落地时只有 DOM、没有这一条 —— 类名挂着而没 CSS 是本仓数过的形状）。
   这里只管**几何**：吃满卡片剩下的空间、超出裁掉。他的 file node 里那枚 preview 就是 fill + 不滚动，
   卡的尺寸是数据（`width/height`），不许被内容顶大 —— 顶大一次，另一台机器上同一张图就长得不一样了。
   排版与结构（段落间距 / 列表缩进 / blockquote 那根竖条 / 行内 code 的底片 / 表格横滚 / 链接）**一条都不在这**，
   它们是全局 ui-chat-markdown.css 里 `.cap-chat-dialog__md` 那 125 条 —— 模板上两枚类名一起挂，与阅读器逐字同形。
   右下角那枚拖拽缩放角标不在这里处理：本段的 style 是 `scoped`，`v-html` 出来的元素没有 scope 属性，
   写在这里**永远打不中**（实测读过 `display:block`）。它是在渲染那一档就关掉的，见 `cardMdEnv()`。 */
.cap-canvas__file-md { flex: 1 1 auto; min-height: 0; overflow: hidden; overflow-wrap: anywhere; padding: 0 var(--an-space-4); }
/* 模板上的接缝，不参与布局（见那一支注释：正文原有的几何一格不动） */
.cap-canvas__file-note { display: contents; }
/* 笔记卡顶上那张属性表：形状照他 `.metadata-container`（标题一行 + 每格一行，行内「图标 键名 值」）。
   ⚠ 每一行都 `flex: none` —— 这一列里正文是 `flex: 1 1 auto`，属性行若跟着伸缩，
   卡一矮就会被压成一条一条的空行（同一族形状在本仓咬过一次：规则 1.125rem、计算值 var(--an-space-2)）。 */
.canvas-node-props {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: var(--an-space-0);
  padding: var(--an-space-25) var(--an-space-4) var(--an-space-15);
  border-bottom: 0.0625rem solid var(--an-border);
}
.canvas-node-props__title {
  margin-bottom: var(--an-space-1);
  color: var(--an-muted-foreground);
  font-size: var(--an-text-sm);
  font-weight: 600;
}
.canvas-node-props__row {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--an-space-15);
  min-width: 0;
  font-size: var(--an-text-base2);
}
.canvas-node-props__icon { flex: none; color: var(--an-muted-foreground); }
.canvas-node-props__key { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--an-muted-foreground); }
.canvas-node-props__value { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; color: var(--an-foreground); }
.canvas-node-props__chips { flex: 1 1 auto; display: flex; flex-wrap: wrap; gap: var(--an-space-1); min-width: 0; }
.canvas-node-props__chip {
  flex: none;
  padding: 0 var(--an-space-2);
  border-radius: var(--an-radius-pill);
  /* 表色不接 --an-muted（那是次级文字色，暗档无定义 ⇒ 这一格在暗主题下会是透明） */
  background-color: var(--an-bg-soft);
  color: var(--an-foreground);
  line-height: 1.125rem;
}
.canvas-node-props__empty { color: var(--an-muted-foreground); }

/* 八枚改尺寸的把手：几何逐字照他 `.canvas-node-resizer[data-resize=…]` 那八条
   （他那八条每一处都把尺寸与偏移都乘上那一档缩放 —— **尺寸与偏移都跟着缩放走**，
   从前我们只给偏移乘了缩放、宽/高没乘，于是缩放 0.5 时那枚 var(--an-space-5) 的透明命中区
   相对卡片变成两倍宽，边正中的一小块被"改尺寸"抢走而不是"连线"。
   四条边那一枚是 `left:0;right:0;width:auto` 或 `top:0;bottom:0;height:auto`，
   所以它是**整条边**都能拖，不是中点一小截。 cursor 四种：ns / ew / nesw / nwse）。
   他那边把手本身不画东西（看得见的是外面那圈选中框），所以这里也**不给底色**。
   ⚠ 折算只在一处发生：`--resizer-live` = `--resizer-size × 缩放`，定义在**拿着 `--zoom-multiplier` 的那两枚**
   身上（卡片与那两枚线端把手），这八条与四枚圆点只消费它。同一条乘律写二十遍，
   就是本仓数过的那种"迟早有一处先漂"（R16 那把尺子也会把这二十处全记成悬空消费）。 */
.canvas-node-resizer {
  position: absolute;
  width: var(--resizer-live);
  height: var(--resizer-live);
}
.canvas-node-resizer[data-resize='top'] { left: 0; right: 0; width: auto; top: calc(var(--resizer-live) * -0.5); cursor: ns-resize; }
.canvas-node-resizer[data-resize='bottom'] { left: 0; right: 0; width: auto; bottom: calc(var(--resizer-live) * -0.5); cursor: ns-resize; }
.canvas-node-resizer[data-resize='left'] { top: 0; bottom: 0; height: auto; left: calc(var(--resizer-live) * -0.5); cursor: ew-resize; }
.canvas-node-resizer[data-resize='right'] { top: 0; bottom: 0; height: auto; right: calc(var(--resizer-live) * -0.5); cursor: ew-resize; }
.canvas-node-resizer[data-resize='topright'] { right: calc(var(--resizer-live) * -0.5); top: calc(var(--resizer-live) * -0.5); cursor: nesw-resize; }
.canvas-node-resizer[data-resize='bottomright'] { bottom: calc(var(--resizer-live) * -0.5); right: calc(var(--resizer-live) * -0.5); cursor: nwse-resize; }
.canvas-node-resizer[data-resize='topleft'] { left: calc(var(--resizer-live) * -0.5); top: calc(var(--resizer-live) * -0.5); cursor: nwse-resize; }
.canvas-node-resizer[data-resize='bottomleft'] { left: calc(var(--resizer-live) * -0.5); bottom: calc(var(--resizer-live) * -0.5); cursor: nesw-resize; }

/* 四条边中点那一枚 = 拖出去连线。现读他 app.css 的完整五条：本体是一枚
   `calc(--resizer-size × 缩放)` 的**透明命中方块**（`pointer-events: all; cursor: pointer`），
   贴在所属边**内侧 0.0625rem**（`top/right/bottom/left: 0.0625rem`，另一轴 `calc(50% - 尺寸/2)` 居中）；
   看得见的圆点是它的 `::after`（`background-color: var(--color-accent)`、
   `border: 0.1875rem solid var(--background-modifier-border)`、圆形、`opacity: 0`），
   他那一条点亮条件是 `.canvas-node-resizer:hover` ⇒ **鼠标进到那条边上就亮出这一枚**，
   而它不亮的时候命中区照样在（这就是"透明但点得着"）。
   从前我们画的是一枚 var(--an-space-3) 常显实心点、还 `right: -var(--an-space-15)` 骑到框外：能命中（真浏览器实测过），
   但目标比他那枚小一圈、又不跟着缩放走 ⇒ 缩放一小就"点不着、连不上"。
   这一档按他改：目标 = `--resizer-size × 缩放`、贴在框内 0.0625rem、本体透明、`::after` 才画那一枚。
   ⚠ 两处**明写的偏离**（不是漏抄）：① 我们这一枚挂在卡片上而不是挂在边把手里，理由是选到两颗以上时
   逐颗把手整块搬到并集框、而四枚圆点必须留下（㉕ 那条锁）；所以要 `z-index: 2` 压在那 var(--an-space-5) 的命中条之上，
   那两个手势抢同一块地方（`stopPropagation` + 下面那条行为锁钉住"抓圆点不起改尺寸"）。
   ② 亮圆点的条件跟着改成"这张卡被悬停"—— 悬挂在把手上的那条选择子在我们这层结构里匹不到。 */
.canvas-node-connection-point {
  position: absolute;
  z-index: 2;
  pointer-events: all;
  width: var(--resizer-live);
  height: var(--resizer-live);
  cursor: pointer;
}
.canvas-node-connection-point--top { top: 0.0625rem; left: calc(50% - var(--resizer-live) / 2); }
.canvas-node-connection-point--right { right: 0.0625rem; top: calc(50% - var(--resizer-live) / 2); }
.canvas-node-connection-point--bottom { bottom: 0.0625rem; left: calc(50% - var(--resizer-live) / 2); }
.canvas-node-connection-point--left { left: 0.0625rem; top: calc(50% - var(--resizer-live) / 2); }
.canvas-node-connection-point::after {
  content: ' ';
  background-color: var(--an-primary);
  border-radius: 50%;
  border: 0.1875rem solid var(--an-border);
  box-sizing: border-box;
  display: block;
  height: var(--resizer-live);
  width: var(--resizer-live);
  opacity: 0;
  position: relative;
  left: 0;
  top: 0;
}
/* 他那一条的完整形式还带一支移动端的（`.is-mobile .canvas-node-interaction-layer …`）——
   我们没有那一档，所以只取桌面这一支；不"顺手补全"成常亮，那会把"边悬停才亮"这一格改成常驻。 */
.cap-canvas__node.is-selected:hover .canvas-node-connection-point::after { opacity: 1; }
/* 拖线端改接那一档：两枚把手摆在**两个锚点上**（不是相对卡片，而是相对整块板），
   所以位置吃内联 left/top，这里只给它居中与抬层；`::after` 必须常亮 —— 手里正拖着的那一枚
   没有"悬停在条上"这回事（它跟着线端走），不点亮就等于拖着一枚看不见的点。 */
.canvas-node-connection-point.is-edge-end {
  --resizer-live: calc(var(--resizer-size) * var(--zoom-multiplier, 1));
  transform: translate(-50%, -50%); z-index: 6; cursor: crosshair;
}
.canvas-node-connection-point.is-edge-end::after { opacity: 1; }
/* 拖线端期间：他那条排除式 `.canvas:not(.is-connecting) .canvas-edges g:hover` —— 正在接线的时候
   别的线不再亮起来，屏上只有手里这一根在动。 */
.cap-canvas.is-connecting .canvas-edge:hover .canvas-interaction-path { stroke: transparent; }

/* 多选那一圈：他是 **var(--an-space-0) 实线**（现读 app.css 偏移 3289457 往上那段 `.canvas-selection`
   = `border: var(--an-space-0) solid var(--color-accent)` + 10% 主色淡底 + `z-index:-1`；
   跟随选中框那圈 `.mod-group-selection` 再粗一档 = 0.1875rem）。
   我们从前是 0.0625rem 虚线 —— 那是一条细线，不是他那一圈。
   ⚠ 只抄实线这一半，**不抄那 10% 的淡填充**：他靠 `z-index:-1` 把整圈压到卡片之下才敢铺底；
   我们这一框还要装跟随选中框的**八枚把手**（下面那段注释），给父级加 -1 就造出一个层叠上下文，
   把手会跟着被压到卡后 ⇒ 批量缩放按不动（"有 DOM 没样式"那一族的反向坑：有样式但被压住）。
   所以底不铺，只把线改成他的粗细与颜色。 */
.cap-canvas__selection,
.cap-canvas__marquee {
  position: absolute;
  pointer-events: none;
  border: 0.0625rem dashed var(--an-primary);
  border-radius: var(--an-radius-sm);
}
.cap-canvas__selection { border: var(--an-space-0) solid var(--an-primary); }
.cap-canvas__marquee { background: var(--an-primary-tint); }

/* ── 批连环框（他 SoulLens「灵境」那份 `.canvas-batch-connection-frame`）──
   几何逐条现读它安装包里 `assets/Canvas-BcbHnIV7.css`（本机那份后端起不来，只有前端 dist 可读）：
   · 框 `border:0.0625rem dashed var(--an-primary-dark)` +
     `background: var(--an-bg-soft)` + `border-radius: var(--radius-md)`
     + `pointer-events:none`（框本身不吃点击，只有那一枚把手吃）；
   · 把手 `position:absolute; right:0; top:50%; width/height:var(--an-space-8); transform:translate(50%,-50%)` +
     `border:0; border-radius:var(--an-radius-pill); background:transparent; cursor:crosshair` —— **命中 var(--an-space-8)、本体透明**；
   · 看得见的圆点是它的 `::after`：var(--an-space-3)、`border:var(--an-space-0) solid var(--card)`、`background:var(--primary)`，
     常态 `box-shadow: 0 0 0 0.1875rem var(--an-primary-tint)`，
     hover 与 `[data-dragging=true]` 两档加到 `0 0 0 0.4375rem var(--an-primary-soft)`。
   两处**明写的偏离**（不是漏抄，写在账上）：
   ① 我们这同一个框上还长着八枚改尺寸把手（右侧那一条是**整条边**都能拖）⇒ 给把手一个 z-index
      压上去；代价是右侧把手当中 20×20 那一块被它占住（四角与左侧不受影响，处处仍能下手）；
   ② 它是 `<span>` 不是 `<button>`：本板所有拖拽 affordance（八枚把手、四枚连线圆点）都没有键盘故事，
      单独给它一个 tabindex 就是摆一枚"键盘按了没反应"的钮（§1.6）⇒ 他那枚 `<button>` 的
      focus-visible 光环因此不抄。 */
.canvas-batch-connection-frame {
  border-style: dashed;
  border-color: var(--an-primary-dark);
  background: var(--an-bg-soft);
}
.canvas-batch-connection-frame__handle {
  position: absolute;
  right: 0;
  top: 50%;
  width: var(--an-space-8);
  height: var(--an-space-8);
  padding: 0;
  border: 0;
  border-radius: var(--an-radius-pill);
  background: transparent;
  pointer-events: auto;
  cursor: crosshair;
  transform: translate(50%, -50%);
  z-index: 3;
}
.canvas-batch-connection-frame__handle::after {
  content: ' ';
  position: absolute;
  left: 50%;
  top: 50%;
  width: var(--an-space-3);
  height: var(--an-space-3);
  transform: translate(-50%, -50%);
  border: var(--an-space-0) solid var(--an-card);
  border-radius: var(--an-radius-pill);
  background: var(--an-primary);
  box-shadow: 0 0 0 0.1875rem var(--an-primary-tint);
}
.canvas-batch-connection-frame__handle:hover::after,
.canvas-batch-connection-frame__handle[data-dragging='true']::after {
  box-shadow: 0 0 0 0.4375rem var(--an-primary-soft);
}
/* 批连这一路上：落点那颗卡描一圈（不进文档、不进撤销，纯手势反馈 —— 松手就收） */
.cap-canvas__node.is-batch-target .canvas-node-container {
  border-color: var(--an-primary);
  box-shadow: var(--an-shadow-float), 0 0 0 var(--an-space-0) var(--an-primary);
}

/* ── 白板控件：几何逐条照他的 app.css（值现读：--size-4-2=var(--an-space-2)、--size-4-4=var(--an-space-4)、
      --radius-s=var(--an-space-1)、--icon-s=var(--an-space-4)、--icon-xl=var(--an-space-8)、--font-ui-medium=0.9375rem），
      颜色一律吃我们自己的 token，这样亮/暗两档都跟着主题走（他的 --background-primary 那套
      我们没有同名格，硬写死颜色 = 换档就花）。
      ⚠ 右上角那一列的**图标钮几何**自 起不在这里 —— 它在规范件 `.azb__btn--ctl`
      （`cap-board-skin.css`，全仓唯一出处）。下面 `.canvas-control-item` 这一枚类名因此是
      **照他类名的结构钩子**：分组按位置读数、`canvas-board.test.ts` 那把锁按名找元素。
      组本体（外框 / 圆角 / 投影 / 竖排）仍属本板的版面，不是件的形状，留在这一处。 */
.canvas-controls {
  position: absolute;
  z-index: 5;
  right: var(--an-space-2);
  top: var(--an-space-2);
  display: flex;
  flex-direction: column;
  /* ⚠ `align-items: flex-end` 是这一列的比例本体，不是装饰：容器默认 `stretch`，
     而下面那行读数（`100% · N 张卡 · N 根线`，我们与参照物有意不同的一处）是同一列里最宽的一件 ——
     不写这一行就是"长文本定列宽 ⇒ 每一组、每一颗图标钮跟着拉成大长条"（用户实拍就是这个形状）。
     参照物那一列没有读数，钮就是贴着 var(--an-space-4) 字形的方钮（`padding: var(--size-4-2)` = var(--an-space-2) ⇒ 约 32 见方）。 */
  align-items: flex-end;
  gap: var(--an-space-2);
  font: var(--an-font-caption);
}
.canvas-control-group {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 0.0625rem solid var(--an-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-card);
  box-shadow: var(--an-shadow-float);
}
.cap-canvas__readout { padding-left: var(--an-space-2); color: var(--an-muted-foreground); font: var(--an-font-micro); }


/* 小地图浮钮：形状与状态全在规范件 .azb__btn + .azb__btn--fab（32 方、描边、有底、投影、
   悬停转中性底、is-active 提主色并点亮描边 —— 逐条照本板原来那三条搬过去），
   这里只留这一枚在本板坐标系里的位置。 */
.canvas-minimap-fab {
  position: absolute;
  right: var(--an-space-3);
  bottom: var(--an-space-3);
  z-index: 7;
}
/* 路径浮层右上角那颗关闭：形状吃件（.azb__btn + --ico，横向内边距走旋钮 var(--an-space-1)），这里只留位置。
   ⚠ 悬停底色从本板那句 --an-bg-soft（4% 白）换工件本体那一档 --an-hover（6% 白）：
   同一族语言里"悬停给一层底"这件事归件，差两成透明度，需实拍验收。 */
.canvas-prompt__close {
  flex: none;
  margin-right: var(--an-space-25);
  --azb-ico-pad-x: var(--an-space-1);
}

/* 底部正中那颗「拖一张卡」的面板 */
/* 画笔那一档（`draw` 型）：可见的那条 2 单位圆头折线 + 一条宽的透明命中区，
   两条同 `d` —— 与那两根线同一套做法（一条 var(--an-space-0) 的线既要看又要点，点中就得压中那两个像素）。
   描边吃 `--canvas-color`（卡菜单里那六档上色对笔也生效），没上色走正文色。 */
.canvas-stroke-path {
  fill: none;
  stroke: var(--canvas-color, var(--an-foreground));
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}
.canvas-stroke-hit {
  fill: none;
  stroke: transparent;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: stroke;
  cursor: grab;
}
/* 笔宽与笔色那一屏（只在开着笔时出现）。类名一条一条给齐 —— 有 DOM 没样式就会被报成"功能没做"。 */
.canvas-popover--pen { max-width: 20em; }
.canvas-pen-dot { width: var(--an-space-3); height: var(--an-space-3); border-radius: 50%; background: var(--an-foreground); border: 0.0625rem solid var(--an-border); }

/* 宽度行的选中态不再自画「和悬停同一个灰底」—— 吃件本体 .azb__menu-item.is-active（主色 + 加粗）：
   悬停灰底 + 选中灰底 = 界面说不出"现在选的是哪一根"。 */
.canvas-pen-row__label { color: var(--an-muted-foreground); }
.canvas-pen-row__sample { display: block; width: 3rem; border-radius: var(--an-radius-2xs); background: currentColor; }
.canvas-pen-colors { display: flex; flex-wrap: wrap; gap: var(--an-control-gap); padding: var(--an-space-15) var(--an-space-2); }
.cap-canvas__swatch.is-active { outline: var(--an-space-0) solid var(--an-foreground); outline-offset: 0.0625rem; }
.canvas-stroke-path.is-draft { fill: none; stroke: var(--an-foreground); stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
.canvas-stroke.is-selected .canvas-stroke-path { filter: drop-shadow(0 0 0.1875rem var(--canvas-color, var(--an-foreground))); }
.cap-canvas.is-pen { cursor: crosshair; }
.cap-canvas.is-erase { cursor: cell; }

/* 底部正中拖卡面板：归壳浮层容器（.an-menu-pop + data-shell-control="popover"）。
   横向五格 + 绝对摆位/居中属版面（保留）；圆角 / 内衬 / gap / 描边宽 / 字体字号吃壳 --an-control-* token。 */
.canvas-card-menu {
  position: absolute;
  z-index: 5;
  bottom: var(--an-space-4);
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: stretch;
  gap: var(--an-control-gap);
  padding: var(--an-control-pad-menu);
  border: var(--an-control-border-width) solid var(--an-border);
  border-radius: var(--an-control-radius-md);
  background: var(--an-card);
  box-shadow: var(--an-shadow-float);
  font-family: var(--font-family-body, inherit);
  font-size: var(--an-control-font-size-base);
}
/* 拖卡面板那五枚吃壳按钮 .azb__btn + --ico（描边透明、悬停中性底、禁用态全归件）；
   本板 scoped 只留版面/手势差异：32 字形 + 8 内衬的方钮（高度随内容）、无描边、抓取手势、
   悬停整枚上浮；悬停字色的语义经壳旋钮 --azb-btn-hover-fg 递成主色（板内不另写 hover 皮肤）。 */
.canvas-card-menu-button {
  --azb-btn-hover-fg: var(--an-primary);
  height: auto;
  padding: var(--an-control-pad-x);
  border: 0;
  line-height: 1;
  cursor: grab;
}
.canvas-card-menu-button:active { cursor: grabbing; }
.canvas-card-menu-button svg { transition: 90ms transform ease-out; }
.canvas-card-menu-button:hover svg { transform: translateY(-var(--an-space-15)); filter: drop-shadow(0 var(--an-space-15) var(--an-space-0) rgba(0, 0, 0, .1)); }

/* 选件那一格：形状照他的 `.prompt`（现读 app.css 偏移 286491 那一条 ——
   `position:absolute; top:5rem; display:flex; flex-direction:column; overflow:hidden;
   border-radius:var(--radius-l); background-color:var(--prompt-background); box-shadow:var(--shadow-l)`，
   而 `input.prompt-input` 是"通宽 + 透明底 + 只留一条下边框"）。
   宽度与最大高用的是我们自己的档（他那两格走 `--prompt-width` / `--prompt-max-height`，
   值在主题变量里，不在这一条规则里 ⇒ 不抄一个猜的数）。 */
/* 选件浮层：归壳容器（.an-menu-pop + data-shell-control="popover"）。
   定位 / 宽 / 最大高 / 裁切属版面（保留）；圆角 / 内衬 / gap / 描边宽 / 菜单字体字号吃壳 --an-control-* token。 */
.canvas-prompt {
  position: absolute;
  z-index: 20;
  top: 5rem;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  gap: var(--an-control-gap);
  width: min(37.5rem, calc(100% - var(--an-space-8)));
  max-height: calc(100% - 6rem);
  overflow: hidden;
  padding: var(--an-control-pad-menu);
  background-color: var(--an-card);
  border: var(--an-control-border-width) solid var(--an-border);
  border-radius: var(--an-control-radius-md);
  box-shadow: var(--an-shadow-float);
  font-family: var(--font-family-body, inherit);
  font-size: var(--an-control-font-size-menu);
}
.canvas-prompt__row {
  flex: none;
  display: flex;
  align-items: center;
  border-bottom: var(--an-control-border-width) solid var(--an-border);
}
.canvas-prompt__input {
  width: 100%;
  padding: var(--an-space-3) var(--an-space-4);
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--an-foreground);
  font: var(--an-font-input);
  outline: none;
}
.canvas-prompt__list { flex: 1 1 auto; overflow-y: auto; padding: var(--an-control-pad-y) 0; }
/* 候选行 / 「以这个标题新建」两枚 = 壳菜单行 .azb__menu-item（整宽、左对齐、悬停底、禁用态、字体字号全归件），
   本板 scoped 只留与选件列表对齐的横向内衬（10 + 6 = 16）与单行省略、选中底色、新建那行的分隔线/主色。 */
.canvas-prompt__item {
  padding: var(--an-control-menu-item-pad-y) calc(var(--an-control-menu-item-pad-x) + var(--an-control-gap-sm));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.canvas-prompt__item.is-selected { background: var(--an-hover); }
.canvas-prompt__create { border-top: var(--an-control-border-width) solid var(--an-border); color: var(--an-primary); }
.canvas-prompt__empty { padding: var(--an-space-25) var(--an-space-4); color: var(--an-muted-foreground); font: var(--an-font-micro); }

/* 从底部面板拖出来的那张临时卡 = 他 `dragTempNode` 里那颗 `is-dummy`（现读两条：
   `.canvas-node.is-dummy{cursor:grabbing}` 与
   `.canvas-node.is-dummy .canvas-node-container{border:var(--an-space-1) solid var(--color-accent);
   box-shadow:0 var(--an-space-0) var(--an-space-25) rgba(0,0,0,.15); background-color: 主色淡底（20%）}`）。
   我们此前是一枚 0.0625rem 虚线框 + 60% 透明 —— 那不是他的形状（他那颗是"一张真卡被 var(--an-space-1) 强调色描着"）。 */
.cap-canvas__ghost {
  position: absolute;
  z-index: 4;
  border: var(--an-space-1) solid var(--an-primary);
  border-radius: var(--an-radius-md);
  background: var(--an-primary-soft);
  box-shadow: 0 var(--an-space-0) var(--an-space-25) rgba(0, 0, 0, 0.15);
  cursor: grabbing;
  pointer-events: none;
}

/* 浮层容器归壳（模板挂 .an-menu-pop + data-shell-control="popover"）：定位/最小宽/换行与摆位属版面；
   圆角 / 内衬 / gap / 描边宽 / 字体字号一律消费壳 --an-control-* token，本板不再写第二套皮肤。 */
.canvas-popover {
  position: absolute;
  z-index: 6;
  top: var(--an-space-2);
  right: 3rem;
  min-width: 12em;
  display: flex;
  flex-direction: column;
  gap: var(--an-control-gap);
  padding: var(--an-control-pad-menu);
  border: var(--an-control-border-width) solid var(--an-border);
  border-radius: var(--an-control-radius-md);
  background: var(--an-card);
  box-shadow: var(--an-shadow-float);
  font-family: var(--font-family-body, inherit);
  font-size: var(--an-control-font-size-base);
}
/* 弹层里的每一行（保存 / 重读 / 两档吸附 / 滑杆 / 只读）自 起吃规范件 .azb__menu-item
   —— 行几何（整宽、内边距、圆角、悬停底、字号）全在那一处，本板不再写第二份。
   ⚠ 屏上不是逐像素不变，如实记：字号从本板那句 font: --an-font-body 统一到件本体那一档
   （菜单行 0.875rem，与其余各板同族一致），需实拍验收。 */
/* 菜单行后面那半句括号里的读数（例如"40 一格"）：淡一档，别和动作本身抢眼神 */
.canvas-popover__hint { color: var(--an-muted-foreground); }

/* 帮助那一屏的形状照他 `.canvas-instruction` 那三条（现读 app.css 偏移 534474）：
   一行两列，左列一个词、右列几枚热键，中间不留句子。宽度从 22em 放宽到 26em ——
   两列排下来比原来那一串整句窄，挤在 22em 里热键会竖着堆起来，反而更读不动。 */
.canvas-popover--help { display: flex; flex-direction: column; gap: var(--an-space-3); max-width: 26em; }
.canvas-instruction { display: flex; align-items: baseline; justify-content: space-between; gap: var(--an-space-3); padding: 0 var(--an-space-2); }
.canvas-instruction-label { color: var(--an-muted-foreground); font: var(--an-font-micro); }
.canvas-instruction-desc { display: flex; flex-wrap: wrap; gap: var(--an-space-1); justify-content: flex-end; }
.canvas-instruction-desc .setting-hotkey {
  display: inline;
  align-self: unset;
  padding: var(--an-space-0) var(--an-space-1);
  margin: 0;
  line-height: 1;
  font-size: var(--an-text-xs);
  background-color: var(--an-hover);
  border-radius: var(--an-radius-sm);
  white-space: nowrap;
}
.cap-canvas__filemsg {
  position: absolute;
  left: var(--an-space-2);
  bottom: 1.75rem;
  max-width: 55%;
  font: var(--an-font-micro);
  color: var(--an-muted-foreground);
}
.cap-canvas__filemsg.is-failed { color: var(--an-warning); }
.cap-canvas__filemsg.is-ok { color: var(--an-primary); }
.cap-canvas__problems {
  position: absolute;
  left: var(--azb-pad);
  bottom: var(--azb-pad);
  max-width: 60%;
  font: var(--an-font-micro);
  color: var(--an-warning);
}
/* 右键/落点菜单容器：归壳浮层（模板挂 .an-menu-pop + data-shell-control="popover"）。
   绝对摆位（内联 left/top）、最小宽属版面（保留）；圆角 / 内衬 / gap / 描边宽 / 菜单字体字号吃壳 token。 */
.cap-canvas__menu {
  position: absolute;
  z-index: 5;
  min-width: 12em;
  display: flex;
  flex-direction: column;
  gap: var(--an-control-gap);
  padding: var(--an-control-pad-menu);
  border: var(--an-control-border-width) solid var(--an-border);
  border-radius: var(--an-control-radius-md);
  background: var(--an-card);
  box-shadow: var(--an-shadow-float);
  font-family: var(--font-family-body, inherit);
  font-size: var(--an-control-font-size-menu);
}




.cap-canvas__menu-head { padding: var(--an-space-1) var(--an-space-2) var(--an-space-0); color: var(--an-muted-foreground); font: var(--an-font-micro); }
/* 排布那几行的容器：一行摆几颗短钮（他有二级菜单，我们没有，行布局是为了不把菜单撑成一米长） */
.cap-canvas__menu-row { display: flex; gap: var(--an-space-0); }

.cap-canvas__menu-sep { height: 0.0625rem; margin: var(--an-space-1) 0; background: var(--an-border); }
/* 落点菜单里那一格"新笔记的标题"：吃菜单自己的底色与正文色，不另起一套控件形状 */
.cap-canvas__menu-note {
  display: block;
  width: calc(100% - var(--an-space-4));
  margin: 0 var(--an-space-2) var(--an-space-1);
  padding: var(--an-space-1) var(--an-space-15);
  border: 0.0625rem solid var(--an-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-bg-soft);
  color: var(--an-foreground);
  font: var(--an-font-body);
}
.cap-canvas__menu-note::placeholder { color: var(--an-muted-foreground); }
/* 没起名字时那条是 disabled：淡下去 + 不给手型（不是"看着能点其实点不动"） */

.cap-canvas__menu-colors { display: flex; gap: var(--an-control-gap); padding: var(--an-space-1) var(--an-space-15); }
.cap-canvas__file-board { display: flex; flex: none; flex-direction: column; gap: var(--an-space-15); padding: var(--an-space-3); overflow: hidden; }
.cap-canvas__file-board-n { flex: none; font-size: var(--an-text-sm); color: var(--an-muted); }
.cap-canvas__file-board-empty { flex: none; font-size: var(--an-text-sm); color: var(--an-muted); }
.cap-canvas__file-board-line { font-size: var(--an-text-base2); line-height: 1.4; color: var(--an-foreground); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: none; }
/* 这一档从前写 `flex: none` ⇒ 高度由内容定：离盘探针（真 Chromium，`.tmp//probe-ink.mjs`）量到
   200×120 那张卡里那枚 SVG 按 viewBox 比例算出 7.875rem，整块**逃出卡框 6.5rem** 被外层裁掉 ⇒
   画只剩上半截、下面那行字完全看不见（与 那一族"内容超出外部"同形，只是换了一档卡）。
   改成能长也能缩（`flex: 1 1 auto` + `min-height: 0`）后同一张卡：图 158×13、两行内容都在框内；
   400×400 那张没受影响（图 358→293、笔迹 286×215 一样）。 */
.cap-canvas__file-draw { display: flex; flex: 1 1 auto; min-height: 0; flex-direction: column; gap: var(--an-space-15); padding: var(--an-space-3); overflow: hidden; }
.cap-canvas__file-draw-line { font-size: var(--an-text-base2); line-height: 1.4; color: var(--an-foreground); white-space: pre-wrap; word-break: break-word; flex: none; }
/* 笔迹那一层：吃掉卡里剩下的空间（`min-height: 0` 是那一条 flex 律 —— 不加会被子项撑破框）。
   `currentColor` 是那些没认出色的一枚的兜底，所以这里必须给前景色。 */
.cap-canvas__file-ink { flex: 1 1 auto; min-height: 0; min-width: 0; width: 100%; height: 100%; color: var(--an-foreground); }
.cap-canvas__file-draw-skip { font-size: var(--an-text-xs); line-height: 1.3; color: var(--an-muted-foreground); flex: none; word-break: break-word; }
/* 色板圆点：模板挂壳按钮 .azb__btn + an-control-btn + data-shell-control="button"，
   底/描边/指针/圆角/禁用态归壳；本板 scoped 只把圆形与尺寸钉成色点（走 --an-control-* token）。 */
.cap-canvas__swatch {
  width: var(--an-control-tile-size);
  height: var(--an-control-tile-size);
  padding: 0;
  border-radius: var(--an-control-radius-pill);
}

/* ── 选中卡片头顶那一排（他的 `.canvas-menu`）──
   几何逐条现读 app.css 偏移 532036：`.canvas-menu` 是 `display:flex` + `gap:0.0625rem` +
   `padding: var(--size-2-1)`(=var(--an-space-0)) + `line-height:1` + `border-radius: var(--radius-s)` +
   `box-shadow: 0 var(--an-space-0) var(--an-space-25) rgba(0,0,0,.07)`，里面每枚 `.clickable-icon` 是
   `padding: var(--size-2-3) var(--size-4-2)`(=var(--an-space-15) var(--an-space-2))。
   摆位是他容器的形状（`.canvas-menu-container` 0×0 贴在左上，菜单自己按选中集外框走）：
   这里给 `left/top` 外框的水平中点与顶边，再用 transform 抬到卡外。 */
.canvas-menu-container {
  position: absolute;
  z-index: 7;
  width: 0;
  height: 0;
  top: 0;
  left: 0;
}
/* 菜单自己往左上偏（transform 在下面那一条末尾）：参照物把这段算式写在 app.js 里，我们写在 CSS 里。
   容器归壳（.an-menu-pop + data-shell-control="popover"）：横向 + 居中摆位属版面，
   圆角 / 内衬 / gap / 描边宽 / 字体字号 / 投影吃壳 --an-control-* 与既有 token。 */
.canvas-menu {
  position: relative;
  width: fit-content;
  height: fit-content;
  display: flex;
  gap: var(--an-control-gap);
  padding: var(--an-control-pad-menu);
  line-height: 1;
  border: var(--an-control-border-width) solid var(--an-border);
  border-radius: var(--an-control-radius-md);
  background: var(--an-background);
  box-shadow: var(--an-shadow-float);
  font-family: var(--font-family-body, inherit);
  font-size: var(--an-control-font-size-base);
  transform: translate(-50%, calc(-100% - var(--an-space-2)));
}
/* 卡片头顶那排浮动按键吃规范件 .azb__btn + .azb__btn--ico（几何全在那一处）。本板只做两件事：
     ① 把件自己的旋钮 --azb-ctl-h / --azb-ico-pad-x 递成参照物的数（现读 .canvas-menu .clickable-icon
        = padding: var(--size-2-3) var(--size-4-2) = var(--an-space-15) var(--an-space-2)，var(--an-space-4) 字形 ⇒ 28 高 · 32 宽，
        比头部那一档的 22 高一级）；递旋钮 = 把值交给件，不跟它抢声明（同一口径见 .azb__select.an-select）。
     ② 悬停那一格如实记：此前本板写的是主色淡底（--an-primary-tint），件那一档是中性悬停底（--an-hover），
        与参照物 --interactive-hover 同一形 ⇒ 换了件，悬停底色转中性，需实拍验收。
     按下那格（上色的浮层开着）此前是 primary-tint 底 + 前景字，件本体 .azb__btn.is-on 就是这两格，逐字不变。 */
.canvas-menu .azb__btn--ico {
  --azb-ctl-h: 1.75rem;
  --azb-ico-pad-x: var(--an-space-2);
}
/* 上色那一枚的字面 = 当前那颗的色；没色时只留一枚描边空圈（画一枚假色 = §1.6 那种假控件）*/
.canvas-menu__dot {
  width: 0.875rem;
  height: 0.875rem;
  border: 0.0625rem solid var(--an-border);
  border-radius: 50%;
}

/* 本地媒体挑文件那枚不占版面 */
.canvas-media-input {
  display: none;
}
</style>
