// node-ring-hover.ts — 节点环（扇形菜单）的悬停触发与持久环判据。
// 口径逐条抄 Houdini 21.0.440 源码（不是估的）：
//  · $HFS/houdini/python3.11libs/nodegraphdisplay.py:
//      PendingDecorateAction(editor, 0.1, item) ⇒ 鼠标停在节点上 0.1s 后才 setDecoratedItem(item, True) 弹 node ring；
//      set_now=True（Ctrl 按住 / network dot）才立刻显示；离开节点 setDecoratedItem(None) 立即撤。
//  · $HFS/houdini/python3.11libs/nodegraph.py:364-387
//      指针在 flyout 部件（theFlyoutParts）或 flyout 展开区（theFlyoutExpansions）上保持不关；
//      :421-425  Ctrl 按住 ⇒ set_now=True（立即）；interactive = !Ctrl。
//  · $HFS/houdini/help/network.zip → flags.txt:
//      显示旗（display）开 ⇒ 板外一圈蓝环（GraphDisplayFlag #308DFF）；
//      渲染旗（render）开 ⇒ 紫色圆盘（GraphRenderFlag #A779FF）；
//      SOP 里点击显示旗默认把显示+渲染一起点亮（nodegraphflags.py handleFlagClick drmatch 分支）——
//      本仓 display 位就是这颗「合并显示旗」，所以环/盘同亮，与用户实拍 Houdini 一致。
// 持久环属于**旗标**，悬停环属于**指针**：二者互不依赖，也不依赖选中。

export const NODE_RING_HOVER_DELAY_MS = 100;

// ── Show Ring 缩放阈值（官方 options.html，实访 2026-12-18）────────────────
// 原文：Show Ring = Always / At or Below Zoom Level / Never；
//       "Show Ring Below ... is the highest zoom level at which the ring will appear" ⇒ zoom <= 阈值才显示。
// 本仓此前无 zoom 概念，planRingHover 只有两参 ⇒ 恒等于 Always。
export type RingShowMode = 'always' | 'atOrBelow' | 'never';

export interface RingZoomGate {
  mode: RingShowMode;
  /** Show Ring Below：环出现的最高 zoom（含等号） */
  threshold: number;
  /** 网络编辑器当前 zoom */
  zoom: number;
}

/** 三档判定；zoom 非正/NaN 视为不允许（防脏值把环打开）。 */
export function ringAllowedAtZoom(gate: Pick<RingZoomGate, 'mode' | 'threshold'>, zoom: number): boolean {
  if (gate.mode === 'never') return false;
  if (gate.mode === 'always') return true;
  if (!(zoom > 0) || !Number.isFinite(gate.threshold)) return false;
  return zoom <= gate.threshold;
}

export interface RingHoverState {
  hoverId: string | null;
  open: boolean;
}

export type RingHoverInput =
  | { kind: 'fan' }
  | { kind: 'other' }
  | { kind: 'node'; nodeId: string; ctrl?: boolean };

export interface RingHoverPlan {
  state: RingHoverState;
  /** 'start' = 调用方起一个 NODE_RING_HOVER_DELAY_MS 计时器，到点且 hoverId 未变再弹环 */
  timer: 'none' | 'start';
}

/**
 * 指针输入的纯状态转移：同入参同出参，组件只负责挂/清计时器。
 * @param gate 可选 Show Ring 缩放闸；缺省 = 旧行为（恒 Always），保证向后兼容。
 */
export function planRingHover(cur: RingHoverState, input: RingHoverInput, gate?: RingZoomGate): RingHoverPlan {
  // 缩放闸优先于一切指针语义：栏位关闭/zoom 超阈值时不开环、不起计时，已开的要收。
  // 官方 Never / At or Below Zoom Level 高于阈值的语义一致（档位优先于 Ctrl set_now）。
  if (gate && !ringAllowedAtZoom(gate, gate.zoom)) {
    if (cur.hoverId === null && !cur.open) return { state: cur, timer: 'none' };
    return { state: { hoverId: null, open: false }, timer: 'none' };
  }
  if (input.kind === 'fan') {
    // 在环/扇形上：保持原状（否则从节点移到扇形必经过空隙时会被关掉）
    return { state: cur, timer: 'none' };
  }
  if (input.kind === 'other') {
    if (cur.hoverId === null && !cur.open) return { state: cur, timer: 'none' };
    return { state: { hoverId: null, open: false }, timer: 'none' };
  }
  if (cur.hoverId === input.nodeId) {
    // 同一颗节点：不重置计时、不闪断
    return { state: cur, timer: 'none' };
  }
  if (input.ctrl) {
    // Ctrl 立即显示（set_now=true）
    return { state: { hoverId: input.nodeId, open: true }, timer: 'none' };
  }
  return { state: { hoverId: input.nodeId, open: false }, timer: 'start' };
}

/**
 * 持久显示盘：显示旗开 → 圆盘（+ 紫芯，同一颗渲染旗盘；本仓 display 与 render 合并）。
 * ⚠ 2026-12-21 修正：原版没有套在盘外的亮蓝描边环；#308DFF 是旗标色（节点右侧小旗），
 * 不是盘边框。持久态 = 与 hover 底座同一颗 disc+core（GraphDisplayHighlight / RenderHighlight）。
 */
export function nodeHaloForNode(data: unknown): { disc: boolean } {
  return { disc: !!(data && (data as { display?: unknown }).display === true) };
}
