// P4 巨文件拆分 (CanvasPanel) 第11刀 — 拖拽建节点 + 键盘快捷键 + 剪贴板/对齐分布
// 原属 canvas-panel.ts setup 内 732-942 行区块，零行为变化搬运。
//
// 覆盖: onDragStart/onDrop/onDragOver (拖拽创建节点)
//     + onKeyDown (快捷键分发, 判定下沉 canvas-keymap.matchShortcut)
//     + copySelection/pasteClipboard (剪贴板)
//     + getSelectedNodes/alignSelection/distributeHorizontally (多选对齐与分布)
//
// ⚠️ 解构锚点刻意放在 CanvasPanel 的 useNodeOperations 之后：
//    onKeyDown 依赖 onDuplicateNodes / onSave / onRun / onClear 等由其它 composable
//    以 const 解构产出的符号，必须等它们声明完才能传入（否则 TDZ）。
//    本组函数的引用点（render props / onMounted 回调 / 菜单 action 箭头函数）
//    全部是运行时才求值，故放靠后安全。

import { reactive, ref, onScopeDispose } from 'vue';
import { logger } from './core-logger.ts';
import { appendTrailPoint, HOUDINI_STITCH_DOT_RADIUS_PX, HOUDINI_WIRE_GESTURE_STYLE, type WireMode } from './houdini-wire-cursor.ts';
import {
    applyPickSelection, boxRectOf, boxSelectCursorOf, pickIdsInBox, pickModeOf,
    type BoxRect, type PickItem, type PickMode,
} from './houdini-box-select.ts';
import {
    houdiniAlignConnected, houdiniDistributeSelected, houdiniLineUpSelected, swipeDirectionOf,
    type HoudiniLayoutEdge, type HoudiniLayoutNode, type HoudiniSwipeDir,
} from './houdini-node-layout.ts';
import { createNodeInstance } from './node-registry.ts';
// 节点命名那一份判据（重名自动让尾号；用户 2026-10-09 第 11 条）
import { claimNewNode } from './node-graph-identity.ts';
// 删线按捆断（屏上一根线 = 一捆，见 port-bus-fold.ts）
import { expandToBundle } from './node-port-bus-fold.ts';
import { serializeClipboardNodes, buildPastedNode, anchorPastedPositions } from './node-canvas-serialize.ts';
import { matchShortcut } from './node-canvas-keymap.ts';
import { portHandleId } from './node-port-types.ts';
import {
    edgesCrossedByCut, orderNodesByDraw, planJoinConnections,
    type NodeBox, type Point,
} from './node-wire-gesture.ts';
import { addWireDot, moveWireDot, toggleDotPin, syncWireDotStore } from './node-wire-dots.ts';
import { startNodeDrag, readNodeDragPayload, allowNodeDrop, startBlueprintDrag, readBlueprintDragPayload } from './node-canvas-drag.ts';
import { isInterfaceNodeId } from './node-subgraph-interface.ts';
import { subgraphEnterDetail } from './node-subgraph-container.ts';
// 从库里**拖**一张蓝图到画布 = 摆一颗引用壳，与右键「添加到画布」同一个造壳口（blueprint-ref）。
import { blueprintRefNode, findBlueprintDef } from './node-blueprint-ref.ts';
import { loadBlueprintDefs } from './node-blueprint-manager.ts';
import { describeDeleteScriptResults, runDeleteScripts } from './houdini-parm-toolbar.ts';
import { isNodeInfoOpen } from './node-info.ts';
import { toggleShapePalette, toggleColorPalette } from './node-shape-color-palettes.ts';

/** 本文件已实现处理器的命令 id（编译期约束 commandHandlers 全覆盖，测试逐项核对总表） */
export const COMMAND_HANDLER_IDS = [
    'copy', 'cut', 'paste', 'selectAll', 'duplicate', 'group', 'undo', 'redo',
    'save', 'exportApi', 'load', 'run', 'zoomIn', 'zoomOut', 'zoomReset',
    'exportWorkflow', 'fitView', 'clearCanvas', 'autoLayout', 'deleteSelected',
    'escape', 'openTabMenu', 'runToggle', 'fitViewSingle', 'toggleBypass',
    'rotateInputConnections', 'armWireCut', 'armWireJoin', 'armBoxSelect', 'armLayoutMode',
    'autoLayoutSelected', 'toggleFlipH', 'flipV',
    'toggleWireValues', 'zoomResetSingle', 'queueActive', 'queueFailed', 'queueClose',
    'exitSubgraph', 'enterSubgraph',
    'navHistoryBack', 'navHistoryForward', 'navQuickView',
    'find', 'findNextMatch', 'findPrevMatch', 'quickNavigate',
    'toggleTemplateFlag', 'toggleDisplayFlag', 'toggleRenderFlag', 'toggleSelectableTemplateFlag',
    'quickMark1', 'quickMark2', 'quickMark3', 'quickMark4', 'quickMark5',
    'quickMarkRecall1', 'quickMarkRecall2', 'quickMarkRecall3', 'quickMarkRecall4', 'quickMarkRecall5',
    'selectUpstream', 'selectDownstream', 'selectSiblingPrev', 'selectSiblingNext',
    'toggleColorPalette', 'toggleShapePalette',
    'stickyNote', 'networkBox', 'minimizeItems', 'restoreItems', 'shrinkBox',
    'enterSelectedSubgraph',
] as const;

export type CommandHandlerId = (typeof COMMAND_HANDLER_IDS)[number];

/** 把 SVG path 按弧长等距采样成流坐标点 —— Y 剪线用真画出来的线判相交，不猜边的形状 */
function sampleSvgPath(pathEl: SVGPathElement | null, count = 32): Point[] {
    if (!pathEl || typeof pathEl.getTotalLength !== 'function') return [];
    try {
        const total = pathEl.getTotalLength();
        if (!(total > 0)) return [];
        const pts: Point[] = [];
        for (let i = 0; i <= count; i++) {
            const p = pathEl.getPointAtLength((total * i) / count);
            pts.push({ x: p.x, y: p.y });
        }
        return pts;
    } catch { return []; }
}

/** 点到折线最近的采样点（Alt+点线加点用，落在真的那根线上） */
function nearestOnPath(pts: Point[], at: Point): Point | null {
    let best: Point | null = null, bestD = Infinity;
    for (const p of pts) {
        const d = (p.x - at.x) ** 2 + (p.y - at.y) ** 2;
        if (d < bestD) { bestD = d; best = p; }
    }
    return best;
}

export function useDragAndKeys(deps: any) {
    const {
        nodes, edges, setStatus,
        pushHistory, onUndo, onRedo, onDuplicateNodes,
        onSave, onLoad, onExportApi, onRun, onCancelRun,
        onExportWorkflow, onResetView, onClear,
        onToggleBypassViaKey, onToggleFlipH, autoLayout,
        onToggleWireValues, onRotateInputConnections,
        // Houdini 手势三件：剪线/顺次连线要端口定义与同一个连接闸；加点只写边数据。
        getNodeDef, canConnect, onConnect,
        createGroupFromSelection,
        onInterfaceDisconnect,
        flowViewport, flowInstance,
        // 落点换算与鼠标当前位置都由 CanvasPanel 注入（rect 与视口它手上才有，
        // 公式仍只有一份住 canvas-geometry.screenToFlow —— 这里不重算一遍）
        flowPointAt, pointerAnchor,
        // Tab 节点菜单（Houdini 式，2026-11-21 一期）：开启动作住 CanvasPanel（ref 与渲染在那边）
        openTabMenu,
        contextMenu, showFullMenu, isRunning, queuePanelOpen, queueDrawerTab,
        getClipboard, setClipboard,
    } = deps;

    const quickMarks = new Map<number, { x: number; y: number; zoom: number; nodeId?: string }>();
    const flagHotkeyArmed = ref<string | null>(null);
    const FLAG_BY_KEY: Record<string, string> = { q: 'bypass', w: 'selectableTemplate', e: 'template', r: 'display', t: 'render' };
    function openFindDialog(text = '') { window.dispatchEvent(new CustomEvent('alpha-open-find', { detail: { text } })); }
    function findNextMatch() { window.dispatchEvent(new CustomEvent('alpha-find-next')); }
    function findPrevMatch() { window.dispatchEvent(new CustomEvent('alpha-find-prev')); }
    function quickNavigate() { window.dispatchEvent(new CustomEvent('alpha-open-quick-navigate')); }
    function dispatchFlag(nodeId: string, flag: string) {
        window.dispatchEvent(new CustomEvent('alpha-node-flag-toggle', { detail: { nodeId: String(nodeId), flag } }));
    }
    function toggleFlagOnSelected(key: string) {
        const flag = FLAG_BY_KEY[key];
        flagHotkeyArmed.value = key;
        const selected = (nodes.value as any[]).filter((n: any) => n.selected);
        if (!selected.length) { setStatus('请先选中节点再按旗标热键 ' + key.toUpperCase(), 'warn'); return; }
        for (const n of selected) dispatchFlag(String(n.id), flag);
        setStatus('已切换 ' + selected.length + ' 个节点的旗标：' + flag, 'info');
    }
    function setQuickMark(index: number) {
        const sel = (nodes.value as any[]).find((n: any) => n.selected);
        const vp = flowViewport.value || { x: 0, y: 0, zoom: 1 };
        quickMarks.set(index, { x: vp.x, y: vp.y, zoom: vp.zoom, nodeId: sel ? String(sel.id) : undefined });
        setStatus('已设快标记 ' + index, 'info');
    }
    function gotoQuickMark(index: number) {
        const m = quickMarks.get(index);
        if (!m) { setStatus('快标记 ' + index + ' 还没设置（Ctrl+' + index + ' 设置）', 'warn'); return; }
        if (flowInstance && typeof flowInstance.setViewport === 'function') flowInstance.setViewport({ x: m.x, y: m.y, zoom: m.zoom });
        if (m.nodeId) nodes.value = (nodes.value as any[]).map((n: any) => ({ ...n, selected: String(n.id) === m.nodeId }));
        setStatus('已回到快标记 ' + index, 'info');
    }
    function selectConnected(direction: 'up' | 'down') {
        // Houdini 21 navigate.txt:38-41 / shortcuts.txt: PgUp/PgDn 选当前选中节点直接相连的上游/下游那一颗，不是全部传递祖先
        const selected = (nodes.value as any[]).filter((n: any) => n.selected);
        const cur = selected[selected.length - 1];
        if (!cur) { setStatus('请先选中节点', 'warn'); return; }
        const cid = String(cur.id);
        const neighborIds: string[] = [];
        for (const e of edges.value as any[]) {
            if (direction === 'up' && String(e.target || '') === cid && e.source) neighborIds.push(String(e.source));
            if (direction === 'down' && String(e.source || '') === cid && e.target) neighborIds.push(String(e.target));
        }
        const all = nodes.value as any[];
        const nextId = neighborIds.find((nid) => all.some((n: any) => String(n.id) === nid));
        if (!nextId) { setStatus(direction === 'up' ? '没有上游节点' : '没有下游节点', 'info'); return; }
        nodes.value = all.map((n: any) => ({ ...n, selected: String(n.id) === nextId }));
        const nextNode = all.find((n: any) => String(n.id) === nextId);
        setStatus((direction === 'up' ? '已选上游：' : '已选下游：') + String(nextNode?.data?.title || nextNode?.data?.name || nextId), 'info');
    }
    function selectSibling(dir: -1 | 1) {
        const selected = (nodes.value as any[]).filter((n: any) => n.selected);
        if (!selected.length) { setStatus('请先选中节点', 'warn'); return; }
        const cur = selected[selected.length - 1];
        const parent = cur.parentNode ?? null;
        const sibs = (nodes.value as any[]).filter((n: any) => (n.parentNode ?? null) === parent).slice()
            .sort((a: any, b: any) => ((a.position?.y || 0) - (b.position?.y || 0)) || ((a.position?.x || 0) - (b.position?.x || 0)));
        const idx = sibs.findIndex((n: any) => String(n.id) === String(cur.id));
        if (idx < 0 || !sibs.length) return;
        const next = sibs[(idx + dir + sibs.length) % sibs.length];
        nodes.value = (nodes.value as any[]).map((n: any) => ({ ...n, selected: String(n.id) === String(next.id) }));
        setStatus('已选同级节点：' + String(next.data?.title || next.id), 'info');
    }
    // 拖拽创建节点 (W7.4: DnD 生命周期下沉 canvas-drag.ts)
    function onDragStart(event: any, nodeType: any, kind?: string) {
        // 库里那一栏拖出来的是**一张蓝图**（不是节点类型）—— 载荷必须分开写，
        // 否则落点只能拿 def.id 去 createNodeInstance 查契约，查不到就退成一颗「未知: xxx」空壳。
        if (kind === 'blueprint') startBlueprintDrag(event, String(nodeType ?? ''));
        else startNodeDrag(event, nodeType);
    }

    function onDrop(event: any) {
        event.preventDefault();
        /**
         * 落点 = **松手那一刻鼠标所在的流坐标**。
         * 旧写法只减两个写死的数（侧栏宽、顶栏高）：不除 zoom、不读容器 rect、不加平移量 ⇒
         * 画布缩放 0.2–2.5 之间每缩一格落点就漂一截，侧栏一收起那个「280」也不再是 280。
         * 用户看到的原话是「拖到哪里都不落在那里」。换算公式只留一份（canvas-geometry.screenToFlow），
         * 这里通过 CanvasPanel 注入的 flowPointAt 取用，不在本文件重算一遍。
         */
        const position = flowPointAt(event.clientX, event.clientY);

        // 蓝图那一栏先问（两条载荷各问一次，不猜）：摆的是引用壳，与右键「添加到画布」同一个造壳口。
        const bpId = readBlueprintDragPayload(event);
        if (bpId) {
            void loadBlueprintDefs().then(({ defs }) => {
                const def = findBlueprintDef(defs, bpId);
                if (!def) {
                    // 静默不响就是"我拖了它却没来"。这里也不许退而求其次摆一颗未知节点上去 ——
                    // 那正是这一条修之前的形状（屏上多出一个说不出自己是什么的东西）。
                    setStatus('蓝图库里没找到这一份「' + bpId + '」，画布上没加东西（刷新一下蓝图库再拖）', 'warn');
                    return;
                }
                const shell = blueprintRefNode(def, position);
                // 引用壳也是"造出一颗新节点"：与拖出普通节点同一条身份判据（唯一名 + 唯一 id）。
                // 以前这里一个字都不做 ⇒ 同一份蓝图拖两颗出来，屏上两行一模一样，
                // 而壳的名字还另住在 `data.blueprintName` 那一格（见 claimNewNode 里的 title 让位）。
                nodes.value.push(claimNewNode(shell as never, nodes.value as never[]));
                logger.info('[画布] 从蓝图库拖出引用壳:', bpId, 'id:', shell.id);
            });
            return;
        }
        const nodeType = readNodeDragPayload(event);
        if (!nodeType) return;

        const node = createNodeInstance(nodeType, position);
        if (node) {
            // 从库里拖第二颗同一型出来 ⇒ 名字与 id 一起让位（判据在 `graph-identity.ts` 一处，
            // 与克隆/粘贴/右键添加同一条）。屏上两行同名时，用户分不清刚才调的参数落在哪一颗。
            nodes.value.push(claimNewNode(node, nodes.value as any[]));
            logger.info('[CanvasPanel] 创建节点:', nodeType, 'id:', node.id);
        }
    }

    function onDragOver(event: any) {
        allowNodeDrop(event);
    }

    // ── Houdini 21 画布状态机：Y 剪线 / J 顺次连线 / 框选 / S 锁框 / Alt+点线加点 ──
    // 原版 nodegraph.py:265-296 是互斥的 volatile 状态：按下 Y/J/S 就整条接管事件，
    // 普通框选通道彻底关闭。这里用同一套 capture pointer 状态机保证「Y/J 划线不带框」。
    let cutArmed = false;
    let joinArmed = false;
    let selectArmed = false;
    /** Houdini 21 A 排版手势上膛态（按住划方向，Shift 对齐 / Alt 分布） */
    const layoutArmed = ref(false);
    let layoutSwipe: { start: Point; nodeId: string | null } | null = null;
    let layoutStrokeDone = false;
    /** Houdini 21 Y/J 上膛态 → 光标随键切换；抬键或窗口失焦立即恢复（手势已起则做完） */
    const wireCursorMode = ref<WireMode | null>(null);
    /** 划线期间的屏幕轨迹（实线 4px，几何判定仍用 gesture.pts 的流坐标） */
    const gestureTrail = ref<Point[]>([]);
    /** 本次划线的模式：抬键后本次划线仍做完，轨迹颜色不能跟着键状态跳变 */
    const gestureTrailMode = ref<WireMode | null>(null);
    /** Houdini BoxPickHandler 框选矩形（client 坐标，fill .3 + outline .8 双层浅灰） */
    const boxSelectRect = ref<BoxRect | null>(null);
    /** 框选拖动中的修饰键模式，决定 S 锁框光标 */
    const boxSelectMode = ref<PickMode>('replace');
    /** S 键上膛态：光标换 Houdini 选择光标，任意位置起框 */
    const boxSelectArmed = ref(false);
    /** Y 剪线实时命中的连线（GraphWireCut RED 高亮） */
    const wireCutHighlight = ref<string[]>([]);
    /** J 缝合实时命中的端口圆点（GraphWireStitchStart 绿圆） */
    const wireJoinHighlight = ref<Point[]>([]);
    let gesture: {
        mode: 'cut' | 'join' | 'dot';
        pts: Point[];
        ids?: string[];
        index?: number;
    } | null = null;
    let boxGesture: { start: Point; end: Point; mode: PickMode } | null = null;

    function disarmWireMode() {
        cutArmed = false;
        joinArmed = false;
        wireCursorMode.value = null;
        wireCutHighlight.value = [];
        wireJoinHighlight.value = [];
    }

    function disarmSelectMode() {
        selectArmed = false;
        boxSelectArmed.value = false;
    }

    function disarmLayoutMode() {
        layoutArmed.value = false;
        layoutSwipe = null;
        layoutStrokeDone = false;
    }

    function onWindowBlur() {
        if (cutArmed || joinArmed || gestureTrail.value.length) disarmWireMode();
        if (selectArmed) disarmSelectMode();
        if (layoutArmed.value || layoutSwipe) disarmLayoutMode();
        gestureTrail.value = [];
        gestureTrailMode.value = null;
        boxSelectRect.value = null;
        boxGesture = null;
        setPreselectedDom([]);
    }
    if (typeof window !== 'undefined') {
        window.addEventListener('blur', onWindowBlur);
        onScopeDispose(() => window.removeEventListener('blur', onWindowBlur));
    }

    function isTextEntry(target: any) {
        return !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
            || target.tagName === 'SELECT' || target.isContentEditable);
    }

    // capture 拦下 pointerdown 后，浏览器仍会在 pointerup 补发 click；VueFlow 的 Pane.onClick
    // 会无条件 removeSelectedElements()，把我们刚落下的框选清掉。这里一次性吞掉那颗 click。
    let suppressNextClick = false;
    function swallowClickOnce(ev: MouseEvent) {
        if (!suppressNextClick) return;
        suppressNextClick = false;
        document.removeEventListener('click', swallowClickOnce, true);
        ev.preventDefault();
        ev.stopImmediatePropagation();
    }
    function armClickSuppression() {
        if (suppressNextClick) return;
        suppressNextClick = true;
        document.addEventListener('click', swallowClickOnce, true);
        setTimeout(() => {
            if (!suppressNextClick) return;
            suppressNextClick = false;
            document.removeEventListener('click', swallowClickOnce, true);
        }, 1000);
    }

    function bundleIdsForEdge(id: string): string[] {
        const seed = edges.value.filter((e: any) => String(e.id) === id);
        if (!seed.length) return [id];
        return expandToBundle(edges.value as any[], seed as any[]).map((e: any) => String(e.id));
    }

    /** 读 DOM 上真实渲染的节点矩形 → BoxPickHandler 的命中集合（视觉序排序） */
    function boxPickItems(): PickItem[] {
        const out: PickItem[] = [];
        document.querySelectorAll('.vue-flow__node[data-id]').forEach((node, order) => {
            const id = node.getAttribute('data-id');
            if (!id) return;
            const r = node.getBoundingClientRect();
            if (r.width < 1 || r.height < 1) return;
            const a = flowPointAt(r.left, r.top);
            out.push({
                id,
                rect: { x: r.left, y: r.top, width: r.width, height: r.height },
                visualX: a.x + r.width / 2,
                visualY: a.y + r.height / 2,
                order,
            });
        });
        return out;
    }

    /** 拖中预选高亮（Houdini setPreSelectedItems），落选在 mouseup */
    function setPreselectedDom(ids: readonly string[]) {
        const wanted = new Set(ids);
        document.querySelectorAll('.vue-flow__node[data-id]').forEach((node) => {
            const id = node.getAttribute('data-id') || '';
            node.classList.toggle('houdini-preselected', wanted.has(id));
        });
    }

    function commitBoxSelection(rect: BoxRect, mode: PickMode) {
        const hits = pickIdsInBox(boxPickItems(), rect);
        const before = (nodes.value as any[]).filter((n: any) => n.selected).map((n: any) => String(n.id));
        const after = new Set(applyPickSelection(before, hits, mode));
        const changed = after.size !== before.length || [...after].some((id) => !before.includes(id));
        nodes.value = (nodes.value as any[]).map((n: any) => ({ ...n, selected: after.has(String(n.id)) }));
        if (mode === 'replace' && hits.length) {
            edges.value = (edges.value as any[]).map((e: any) => ({ ...e, selected: false }));
        }
        if (changed) pushHistory();
    }

    /** 边缘自动滚（Houdini autoscroll.startAutoScroll） */
    function autoscrollBox(clientX: number, clientY: number) {
        const canvas = document.querySelector('.np-canvas') as HTMLElement | null;
        if (!canvas || !flowInstance || typeof flowInstance.setViewport !== 'function') return;
        const r = canvas.getBoundingClientRect();
        const edge = 24;
        let dx = 0, dy = 0;
        if (clientX < r.left + edge) dx = edge - (clientX - r.left);
        else if (clientX > r.right - edge) dx = -(clientX - (r.right - edge));
        if (clientY < r.top + edge) dy = edge - (clientY - r.top);
        else if (clientY > r.bottom - edge) dy = -(clientY - (r.bottom - edge));
        if (!dx && !dy) return;
        const vp = flowViewport.value || { x: 0, y: 0, zoom: 1 };
        try { flowInstance.setViewport({ x: vp.x + dx, y: vp.y + dy, zoom: vp.zoom }); } catch { /* 视口不可写时忽略 */ }
    }

    /** 收集 DOM 边 path 采样点，供 Y 手势实时高亮与抬手判交共用一份 */
    function edgeSamples(): Map<string, Point[]> {
        const samples = new Map<string, Point[]>();
        document.querySelectorAll('.vue-flow__edge[data-id]').forEach((node) => {
            const id = node.getAttribute('data-id') || '';
            const pathEl = node.querySelector('.vue-flow__edge-path') as SVGPathElement | null;
            if (id) samples.set(id, sampleSvgPath(pathEl));
        });
        return samples;
    }

    /** DOM 实测尺寸 + 流坐标 → Houdini 排版内核入参（尺寸单一出处仍为 DOM 实测） */
    function measureHoudiniNodes(): HoudiniLayoutNode[] {
        const zoom = deps.flowViewport?.value?.zoom || 1;
        const domSize = new Map<string, { w: number; h: number }>();
        try {
            document.querySelectorAll('.vue-flow__node[data-id]').forEach((el) => {
                const id = el.getAttribute('data-id');
                if (!id) return;
                const r = el.getBoundingClientRect();
                if (r.width > 0 && r.height > 0) domSize.set(id, { w: r.width / zoom, h: r.height / zoom });
            });
        } catch { /* 拿不到 DOM 就回节点数据兜底 */ }
        return (nodes.value as any[]).map((n: any) => {
            const id = String(n.id);
            const s = domSize.get(id);
            return {
                id,
                position: { x: n.position?.x ?? 0, y: n.position?.y ?? 0 },
                width: s?.w ?? n.width ?? n.dimensions?.width ?? 140,
                height: s?.h ?? n.height ?? n.dimensions?.height ?? 70,
            };
        });
    }

    function applyHoudiniPositions(positions: Record<string, { x: number; y: number }>, label: string) {
        const keys = Object.keys(positions);
        if (!keys.length) { setStatus(label + '：没有可排的节点', 'warn'); return; }
        nodes.value = (nodes.value as any[]).map((n: any) =>
            positions[String(n.id)] ? { ...n, position: positions[String(n.id)] } : n);
        pushHistory();
        setStatus(label + '：' + keys.length + ' 个节点', 'success');
    }

    /** Houdini 分支树排版 / 对齐 / 分布（nodegraphalign.py） */
    function runHoudiniLayout(
        ids: string[], direction: HoudiniSwipeDir,
        opts: { shift?: boolean; alt?: boolean; anchor?: Point; anchorId?: string | null; label?: string } = {},
    ) {
        const measured = measureHoudiniNodes();
        const byId = new Set(measured.map((n) => n.id));
        const active = ids.filter((id) => byId.has(id));
        if (!active.length) { setStatus('没有可排的节点', 'warn'); return; }
        const edgeList: HoudiniLayoutEdge[] = (edges.value as any[])
            .filter((e: any) => e.source && e.target)
            .map((e: any) => ({ source: String(e.source), target: String(e.target) }));
        const vertical = direction === 'up' || direction === 'down';
        let positions: Record<string, { x: number; y: number }>;
        let label = opts.label || '已按 Houdini 排版';
        if (opts.shift && opts.alt) {
            const aligned = houdiniLineUpSelected(measured, active, vertical, opts.anchor, opts.anchorId);
            const merged = measured.map((n) => aligned[n.id] ? { ...n, position: aligned[n.id] } : n);
            const distributed = houdiniDistributeSelected(merged, active, vertical);
            positions = { ...aligned, ...distributed };
            label = '已对齐并等距分布';
        } else if (opts.shift) {
            positions = houdiniLineUpSelected(measured, active, vertical, opts.anchor, opts.anchorId);
            label = '已按 Houdini 对齐';
        } else if (opts.alt) {
            positions = houdiniDistributeSelected(measured, active, vertical);
            label = '已按 Houdini 等距分布';
        } else {
            positions = houdiniAlignConnected(measured, edgeList, active, direction, { anchor: opts.anchor, anchorId: opts.anchorId });
            label = '已按 Houdini 分支树排版';
        }
        applyHoudiniPositions(positions, label);
    }

    function onKeyUp(event: any) {
        const k = String(event?.key || '').toLowerCase();
        if (flagHotkeyArmed.value && flagHotkeyArmed.value === k) flagHotkeyArmed.value = null;
        if (k === 'y' || k === 'j') disarmWireMode();
        if (k === 's') disarmSelectMode();
        if (k === 'a') disarmLayoutMode();
    }

    function chainSelectFrom(nodeId: string, mode: 'inputs' | 'outputs' | 'both') {
        const start = String(nodeId || '');
        if (!start) return;
        const adj = new Map<string, string[]>();
        const push = (from: string, to: string) => {
            const arr = adj.get(from) || []; arr.push(to); adj.set(from, arr);
        };
        for (const e of edges.value as any[]) {
            const a = String(e.source || ''), b = String(e.target || '');
            if (!a || !b) continue;
            if (mode === 'inputs' || mode === 'both') push(b, a);
            if (mode === 'outputs' || mode === 'both') push(a, b);
        }
        const seen = new Set<string>([start]);
        const queue = [start];
        while (queue.length) {
            const cur = queue.shift()!;
            for (const nx of adj.get(cur) || []) {
                if (seen.has(nx)) continue;
                seen.add(nx); queue.push(nx);
            }
        }
        nodes.value = (nodes.value as any[]).map((n: any) => ({ ...n, selected: seen.has(String(n.id)) }));
        setStatus((mode === 'inputs' ? '已选该节点及全部输入：' : mode === 'outputs' ? '已选该节点及全部输出：' : '已选该节点及全部上下游：') + seen.size + ' 个节点', 'info');
    }

    function onWireGestureDown(event: any) {
        if (event.button !== 0) return;
        const el = event.target as Element | null;
        if (isTextEntry(el)) return;
        if (typeof deps.isCanvasLocked === 'function' && deps.isCanvasLocked()) return;
        const modAlt = typeof event.getModifierState === 'function' ? event.getModifierState('Alt') : event.altKey;
        const modShift = typeof event.getModifierState === 'function' ? event.getModifierState('Shift') : event.shiftKey;
        const modCtrl = typeof event.getModifierState === 'function' ? event.getModifierState('Control') : event.ctrlKey;
        const modMeta = typeof event.getModifierState === 'function' ? event.getModifierState('Meta') : event.metaKey;
        if (modAlt && (modShift || modCtrl || modMeta)) {
            const nodeEl = el?.closest?.('.vue-flow__node[data-id]') as Element | null;
            const nid = nodeEl?.getAttribute?.('data-id') || '';
            if (nid) {
                const mode = modShift && modCtrl ? 'both' : modShift ? 'inputs' : 'outputs';
                chainSelectFrom(nid, mode);
                armClickSuppression();
                event.preventDefault(); event.stopPropagation();
                return;
            }
        }
        if (flagHotkeyArmed.value) {
            const nodeEl = el?.closest?.('.vue-flow__node[data-id]') as Element | null;
            const nid = nodeEl?.getAttribute?.('data-id') || '';
            if (nid) {
                const key = flagHotkeyArmed.value;
                dispatchFlag(nid, FLAG_BY_KEY[key]);
                setStatus('已切换节点旗标：' + FLAG_BY_KEY[key], 'info');
                armClickSuppression();
                event.preventDefault(); event.stopPropagation();
                return;
            }
            flagHotkeyArmed.value = null;
        }

        // Alt+点：点节点弹端口菜单（Houdini Alt+LMB ports）；点在线上是加路由点，点在已有点上是切固定/普通（官方 pin 语义）。
        if (event.altKey) {
            const altNodeEl = el?.closest?.('.vue-flow__node[data-id]') as Element | null;
            const altNodeId = altNodeEl?.getAttribute?.('data-id') || '';
            if (altNodeId) {
                window.dispatchEvent(new CustomEvent('alpha-connector-menu', { detail: { nodeId: altNodeId, x: event.clientX, y: event.clientY } }));
                armClickSuppression();
                event.preventDefault(); event.stopPropagation();
                return;
            }
            armClickSuppression();
            const dotEl = el?.closest?.('.aziya-wire-dot') as SVGElement | null;
            if (dotEl) {
                const edgeId = dotEl.getAttribute('data-edge-id') || '';
                const idx = parseInt(dotEl.getAttribute('data-dot-index') || '0', 10);
                edges.value = toggleDotPin(edges.value, bundleIdsForEdge(edgeId), idx);
                syncWireDotStore(edges.value);
                pushHistory();
                setStatus('已切换这个点的固定状态', 'info');
                event.preventDefault(); event.stopPropagation();
                return;
            }
            const edgeEl = el?.closest?.('.vue-flow__edge') as SVGElement | null;
            if (!edgeEl) return;
            const edgeId = edgeEl.getAttribute('data-id') || '';
            const pathEl = edgeEl.querySelector('.vue-flow__edge-path') as SVGPathElement | null;
            const pts = sampleSvgPath(pathEl);
            const nearest = pts.length ? nearestOnPath(pts, flowPointAt(event.clientX, event.clientY)) : null;
            if (!edgeId || !nearest) return;
            edges.value = addWireDot(edges.value, bundleIdsForEdge(edgeId), nearest);
            syncWireDotStore(edges.value);
            pushHistory();
            setStatus('已在这根线上加一个路由点（拖它改走向，Alt+点它固定）', 'info');
            event.preventDefault(); event.stopPropagation();
            return;
        }

        // 没按 Alt 点在路由点上 = 拖着它改走向。
        const dotEl = el?.closest?.('.aziya-wire-dot') as SVGElement | null;
        if (dotEl && !cutArmed && !joinArmed && !selectArmed) {
            armClickSuppression();
            const edgeId = dotEl.getAttribute('data-edge-id') || '';
            gesture = {
                mode: 'dot', pts: [], ids: bundleIdsForEdge(edgeId),
                index: parseInt(dotEl.getAttribute('data-dot-index') || '0', 10),
            };
            event.preventDefault(); event.stopPropagation();
            return;
        }

        // A 排版手势：按住 A 后划过节点，一次划动只认一个方向（AlignStateHandler）
        if (layoutArmed.value) {
            armClickSuppression();
            const nodeEl = el?.closest?.('.vue-flow__node[data-id]') as Element | null;
            layoutSwipe = { start: { x: event.clientX, y: event.clientY }, nodeId: nodeEl?.getAttribute('data-id') || null };
            layoutStrokeDone = false;
            boxSelectRect.value = null;
            event.preventDefault(); event.stopPropagation();
            return;
        }

        // Y/J 上膛：capture 阶段拦截 pointerdown，vue-flow 的选框根本不会起（互斥）。
        if (cutArmed || joinArmed) {
            armClickSuppression();
            gesture = { mode: cutArmed ? 'cut' : 'join', pts: [flowPointAt(event.clientX, event.clientY)] };
            gestureTrailMode.value = gesture.mode === 'dot' ? null : gesture.mode;
            gestureTrail.value = [{ x: event.clientX, y: event.clientY }];
            boxSelectRect.value = null;
            event.preventDefault(); event.stopPropagation();
            return;
        }

        const mode = pickModeOf(event);
        const nodeEl = el?.closest?.('.vue-flow__node[data-id]') as Element | null;
        // 端口把手 / 端口名牌 / 控件 / 连线：按下就是连线或调控件，绝不能起框选。
        // vue-flow 的节点与连线都渲染在 .vue-flow__pane 里面，所以「在不在 pane 里」
        // 不能拿来判「点在空白处」——那会把拖端口、拖节点、选线全变成框选。
        const onPort = !!el?.closest?.('.vue-flow__handle, .alpha-node__port-label');
        const edgeEl = el?.closest?.('.vue-flow__edge') as Element | null;
        const onControl = !!el?.closest?.('input, textarea, select, button, [contenteditable="true"], .nodrag');
        if (onPort || onControl) return;
        // Houdini Ctrl+LMB 从选区移除 / Shift+Ctrl+LMB 切换（单击节点）
        if (nodeEl && (mode === 'remove' || mode === 'toggle')) {
            armClickSuppression();
            const id = nodeEl.getAttribute('data-id') || '';
            if (id) {
                const before = (nodes.value as any[]).filter((n: any) => n.selected).map((n: any) => String(n.id));
                const after = applyPickSelection(before, [id], mode);
                nodes.value = (nodes.value as any[]).map((n: any) => ({ ...n, selected: after.includes(String(n.id)) }));
                pushHistory();
                event.preventDefault(); event.stopPropagation();
            }
            return;
        }

        // 框选：S 锁框时任意位置起框（端口/控件除外）；否则只在空白背景起框（Houdini BackgroundMouseHandler）。
        // 节点与连线内部按下交回 vue-flow（拖节点 / 选线），由它处理。
        const onBlankPane = !!el?.closest?.('.vue-flow__pane') && !nodeEl && !edgeEl;
        if ((selectArmed && !edgeEl) || onBlankPane) {
            armClickSuppression();
            boxGesture = { start: { x: event.clientX, y: event.clientY }, end: { x: event.clientX, y: event.clientY }, mode };
            boxSelectMode.value = mode;
            boxSelectRect.value = { x: event.clientX, y: event.clientY, width: 0, height: 0 };
            event.preventDefault(); event.stopPropagation();
        }
    }

    function onWireGestureMove(event: any) {
        if (layoutSwipe && !layoutStrokeDone) {
            const dx = event.clientX - layoutSwipe.start.x;
            const dy = event.clientY - layoutSwipe.start.y;
            const dir = swipeDirectionOf(dx, dy);
            if (dir) {
                layoutStrokeDone = true; // 一笔只认一个方向，直到松手（gman.disable）
                const anchor = flowPointAt(layoutSwipe.start.x, layoutSwipe.start.y);
                const selectedIds = (nodes.value as any[]).filter((n: any) => n.selected).map((n: any) => String(n.id));
                const ids = selectedIds.length ? selectedIds
                    : (layoutSwipe.nodeId ? [layoutSwipe.nodeId] : measureHoudiniNodes().map((n) => n.id));
                runHoudiniLayout(ids, dir, {
                    shift: event.shiftKey, alt: event.altKey, anchor, anchorId: layoutSwipe.nodeId,
                });
            }
            event.preventDefault(); event.stopPropagation();
            return;
        }
        if (boxGesture) {
            boxGesture.end = { x: event.clientX, y: event.clientY };
            boxSelectRect.value = boxRectOf(boxGesture.start, boxGesture.end);
            setPreselectedDom(pickIdsInBox(boxPickItems(), boxSelectRect.value!));
            autoscrollBox(event.clientX, event.clientY);
            event.preventDefault(); event.stopPropagation();
            return;
        }
        if (!gesture) return;
        const p = flowPointAt(event.clientX, event.clientY);
        if (gesture.mode === 'dot') {
            edges.value = moveWireDot(edges.value, gesture.ids || [], gesture.index ?? 0, p);
            syncWireDotStore(edges.value);
        } else {
            gesture.pts.push(p);
            gestureTrail.value = appendTrailPoint(gestureTrail.value, { x: event.clientX, y: event.clientY });
            if (gesture.mode === 'cut') {
                const samples = edgeSamples();
                wireCutHighlight.value = edgesCrossedByCut(edges.value as any[], gesture.pts, (e) => samples.get(String(e.id)) || []);
            } else {
                // J：实时绿圆 = 当前划过节点的可用输出/输入把手（原版 createHighlights）
                const dots: Point[] = [];
                document.querySelectorAll('.vue-flow__node[data-id] .vue-flow__handle').forEach((h) => {
                    const r = h.getBoundingClientRect();
                    if (r.width < 1 || r.height < 1) return;
                    dots.push({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
                });
                wireJoinHighlight.value = dots.filter((d) => {
                    const t = gestureTrail.value;
                    return t.some((q) => Math.abs(q.x - d.x) < 48 && Math.abs(q.y - d.y) < 48);
                });
            }
        }
        event.preventDefault(); event.stopPropagation();
    }

    function onWireGestureUp(event: any) {
        if (layoutSwipe) { layoutSwipe = null; event.preventDefault(); event.stopPropagation(); return; }
        const b = boxGesture;
        boxGesture = null;
        boxSelectRect.value = null;
        setPreselectedDom([]);
        if (b) {
            commitBoxSelection(boxRectOf(b.start, { x: event.clientX, y: event.clientY }), b.mode);
            event.preventDefault(); event.stopPropagation();
            return;
        }
        const g = gesture;
        gesture = null;
        gestureTrail.value = [];
        gestureTrailMode.value = null;
        wireCutHighlight.value = [];
        wireJoinHighlight.value = [];
        if (!g) return;
        if (g.mode === 'dot') {
            syncWireDotStore(edges.value);
            pushHistory();
            setStatus('已移动路由点', 'info');
            event.preventDefault(); event.stopPropagation();
            return;
        }
        if (g.pts.length < 2) return;

        if (g.mode === 'cut') {
            const samples = edgeSamples();
            const crossed = edgesCrossedByCut(edges.value as any[], g.pts, (e) => samples.get(String(e.id)) || []);
            if (!crossed.length) { setStatus('这一划没碰到连线', 'info'); return; }
            const bundle = expandToBundle(
                edges.value as any[],
                edges.value.filter((e: any) => crossed.includes(String(e.id))) as any[],
            ) as any[];
            const ids = new Set(bundle.map((e) => String(e.id)));
            edges.value = edges.value.filter((e: any) => !ids.has(String(e.id)));
            syncWireDotStore(edges.value);
            pushHistory();
            setStatus('已剪断 ' + ids.size + ' 条连线', 'info');
        } else {
            const boxes: Record<string, NodeBox> = {};
            const handles: Record<string, { output: string[]; input: string[] }> = {};
            document.querySelectorAll('.vue-flow__node[data-id]').forEach((node) => {
                const id = node.getAttribute('data-id') || '';
                const r = node.getBoundingClientRect();
                if (!id || r.width < 1 || r.height < 1) return;
                const a = flowPointAt(r.left, r.top);
                const b = flowPointAt(r.right, r.bottom);
                boxes[id] = { id, x1: a.x, y1: a.y, x2: b.x, y2: b.y };
                // 真实渲染的把手：与手写拖拽同一批候选，避免 def 里的 widget 控件名冒充端口
                const idsOf = (sel: string) => Array.from(node.querySelectorAll(sel))
                    .map((h) => h.getAttribute('data-handleid') || '').filter(Boolean);
                handles[id] = { output: idsOf('.vue-flow__handle.source'), input: idsOf('.vue-flow__handle.target') };
            });
            const order = orderNodesByDraw(nodes.value as any[], g.pts, boxes);
            if (order.length < 2) { setStatus('这一划要经过至少两颗节点', 'info'); return; }
            const planned = planJoinConnections(nodes.value as any[], edges.value as any[], order, {
                getNodeDef,
                handleOf: portHandleId,
                canConnect: (p) => typeof canConnect === 'function' && !!canConnect(p),
                handlesOf: (id) => handles[id],
            });
            if (!planned.length) { setStatus('这一划没有连出新线（端口不兼容或已经连过）', 'info'); return; }
            for (const p of planned) onConnect(p);
            syncWireDotStore(edges.value);
            pushHistory();
            setStatus('已顺次连上 ' + planned.length + ' 段', 'info');
        }
        event.preventDefault(); event.stopPropagation();
    }

    // 删除选中节点 + S1: 快捷键 Ctrl+C/V/A + E2: 全套快捷键
    // W7.3 (platform-02-7): 判定下沉到 canvas-keymap.matchShortcut（纯函数，已单测），此处只做动作分发
    function onKeyDown(event: any) {
        // 检查是否在输入框内, 避免误触快捷键
        const target = event.target;
        const inInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
        // 屏上正选着一段文字（阅读档正文、卡片里的 markdown……那些都不是表单控件，`inInput` 判不到）
        // ⇒ c/x/v/a 这四枚交回浏览器，别拿"复制选中节点"把用户的复制吃掉（那一报的根因）。
        let hasTextSelection = false;
        try {
            const sel = typeof window !== 'undefined' ? window.getSelection?.() : null;
            hasTextSelection = !!sel && !sel.isCollapsed && String(sel.toString() || '').length > 0;
        } catch { /* 拿不到选择就当没有：宁可让画布照旧接手，也不要在这里抛穿按键链 */ }

        const hit = matchShortcut({
            key: event.key, code: event.code,
            ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey,
            inInput,
            hasTextSelection,
        });
        if (!hit) return; // 未命中（含输入框内 / 未登记按键）
        if (hit.preventDefault) event.preventDefault();
        if (hit.stopPropagation) event.stopPropagation();

        // 信息窗开着时 Esc 归它关窗（node-info 的 keydown 监听在画布之后注册）——不顺手清空选中节点
        if (hit.action === 'escape' && isNodeInfoOpen()) return;
        const handler = commandHandlers[hit.action];
        if (handler) handler();
    }

    // 删除选中：Delete 键那一条路，以及 的剪切共用这一份。
    // 为什么抽出来而不是在 cut 里再写一遍 filter：这一段的判据不只「删掉那颗」——
    // 里「连入/连出」两块是派生件（删不掉，该拆的是它们连到内部那根线），
    // 两份各写一次迟早有一份先漂。返回值 = 真删掉的节点数（cut 要说得出「已剪切 N 颗」）。
    function deleteSelection(): number {
        const selected = nodes.value.filter((n: any) => n.selected);
        const selectedEdges = edges.value.filter((e: any) => e.selected);
        // 下钻视图里「连入 / 连出」两块是**派生件**（从容器接口段现算出来的），
        // 删它们没有意义 —— 下次进去还在。该删的是它们连到内部那根线：拆线 = 撤销这一格
        // 的提升/落点，判据走 subgraph-interface 那一份，不在这里自己 filter 一遍。
        const ifaceEdges = typeof onInterfaceDisconnect === 'function'
            ? selectedEdges.filter((e: any) => isInterfaceNodeId(e.source) || isInterfaceNodeId(e.target))
            : [];
        if (ifaceEdges.length) {
            for (const e of ifaceEdges) onInterfaceDisconnect(e);
            pushHistory();
            return 0;
        }
        const deletable = selected.filter((n: any) => !isInterfaceNodeId(n.id));
        if (deletable.length !== selected.length) {
            setStatus('连入 / 连出两块是接口视图，删不掉 —— 要断开的是它们连到内部节点的那根线', 'warn');
        }
        if (deletable.length > 0) {
            const selectedIds = new Set(deletable.map((n: any) => n.id));
            nodes.value = nodes.value.filter((n: any) => !selectedIds.has(n.id));
            edges.value = edges.value.filter((e: any) => !selectedIds.has(e.source) && !selectedIds.has(e.target));
            pushHistory();
            // Houdini 21 parms.txt「Edit Deletion Script」：节点被删时执行它的受限表达式脚本，结果/报错写进状态条
            const scriptResults = runDeleteScripts(deletable as any[], { deletedCount: deletable.length });
            const scriptNote = describeDeleteScriptResults(scriptResults);
            setStatus('已删除 ' + deletable.length + ' 个节点' + (scriptNote ? ' · ' + scriptNote : ''), scriptResults.some((r) => !r.ok) ? 'warn' : 'info');
            return deletable.length;
        }
        if (selectedEdges.length > 0) {
            // 选中一根 = 选中屏幕上那一根，而屏上那一根代表**一捆**（同源同目标同族只画一根，
            // 见 port-bus-fold.ts）。只删选中的那一条 ⇒ 另一条接管代表位，线看着没断（用户
            // 「要再断两次它才断」）。所以按捆扩，与画布右键那条写口同一条尺。
            const bundle = expandToBundle(edges.value as any[], selectedEdges as any[]) as any[];
            const edgeIds = new Set(bundle.map((e: any) => e.id));
            edges.value = edges.value.filter((e: any) => !edgeIds.has(e.id));
            pushHistory();
            setStatus('已断开 ' + bundle.length + ' 条连线', 'info');
        }
        return 0;
    }

    // S1: 复制选中节点到剪贴板
    function copySelection() {
        const selected = nodes.value.filter((n: any) => n.selected);
        if (selected.length === 0) return;
        // W7.3 (platform-02-7): 序列化下沉 canvas-serialize.serializeClipboardNodes
        setClipboard(serializeClipboardNodes(selected));
        setStatus('已复制 ' + selected.length + ' 个节点', 'info');
        // 2026-09-22 修复: 原此处调 getLegacyClipboard()(_clipboard 从未声明, 恒抛 ReferenceError)
        //   —— 复制实际已成功但日志必抛错; 现统一走 getClipboard()
        logger.info('[CanvasPanel] 复制:', getClipboard().length, '个节点');
        // 调试暴露: 供测试验证复制是否生效 (闭包变量无法直接访问)
        (window as any).__lastCopyCount = selected.length;
        (window as any).__clipboardSize = getClipboard().length;
    }

    // 剪切（Ctrl+X）= 复制那一个写口 + 删除那一条路，两步都不新造判据。
    // 用户的具体场景是「在蓝图内部想把它剪切到外面」：剪贴板住 CanvasPanel 的 module 级
    // _globalClipboard（跨图、跨下钻层都共享，见 1200 行那条注入），所以剪掉之后走面包屑
    // 退出这一层、再粘贴，那颗就落在外面 —— 此前没有这一步是因为**根本没有剪切这个动作**，
    // 只能先复制再回原地按 Delete，两次手工且没人知道要这么做。
    function cutSelection() {
        const selected = nodes.value.filter((n: any) => n.selected);
        if (selected.length === 0) { setStatus('请先选中节点', 'error'); return; }
        copySelection();
        // 复制没成功就别删（空选区之外还有一层：序列化失败时剪贴板仍是旧的）—— 删了就是丢东西
        if (!getClipboard() || getClipboard().length === 0) { setStatus('剪切没走通，已保留原节点', 'error'); return; }
        const removed = deleteSelection();
        if (removed > 0) setStatus('已剪切 ' + removed + ' 个节点（粘贴会落在鼠标那一处）', 'success');
    }

    // S1: 粘贴剪贴板节点。
    // @param offsetMult 没有锚点时的级联倍率（每次 +30px，保持旧行为）
    // @param anchor 落点（流坐标）：给了它就把**整团的中心**对到这一点，团内相对形状不变
    function pasteClipboard(offsetMult = 1, anchor?: { x: number; y: number } | null) {
        if (!getClipboard() || getClipboard().length === 0) {
            setStatus('剪贴板为空', 'error');
            return;
        }
        // 锚点算在纯函数里（anchorPastedPositions），无锚点回 null ⇒ 退回级联，
        // 不去假装知道鼠标在哪。
        const spots = anchorPastedPositions(getClipboard(), anchor);
        // 取消当前选中, 选中新粘贴的节点
        nodes.value = nodes.value.map((n: any) => ({ ...n, selected: false }));
        const newSelectedIds: string[] = [];
        // 2026-09-22 修复: 原循环迭代 getLegacyClipboard()(恒抛 ReferenceError) → Ctrl+V 必炸;
        //   现统一走 getClipboard()(_globalClipboard), 粘贴恢复可用
        getClipboard().forEach((item: any, i: number) => {
            // W7.3 (platform-02-7): 新节点构造下沉 canvas-serialize.buildPastedNode
            // (buildPastedNode 返回类型收窄为 object, 标注 any 以访问 data.widgetValues —— 零行为变化)
            const newNode: any = buildPastedNode(item, offsetMult, undefined, spots ? spots[i] : null);
            // 让位 + 取号（与拖出/克隆同一条判据、同一份实现）。
            // 一次粘贴一批时**每一颗都要重新算**（下面 push 完 nodes.value 就长了），
            // 拿循环外算好的那一串会粘出三颗同名 —— 那正是这一格要修的东西。
            claimNewNode(newNode, nodes.value as any[]);
            // 重建响应式 widgetValues
            if (newNode.data.widgetValues) {
                newNode.data.widgetValues = reactive(newNode.data.widgetValues);
            }
            nodes.value.push(newNode);
            newSelectedIds.push(newNode.id);
        });
        setStatus('已粘贴 ' + getClipboard().length + ' 个节点', 'success');
        logger.info('[CanvasPanel] 粘贴:', getClipboard().length, '个节点', anchor ? '落在鼠标处' : '(级联偏移)');
    }

    // Ctrl+V 与右键「粘贴」的落点 = 鼠标当前那一处（鼠标没在画布上动过时退回级联偏移）。
    // 为什么用 pointermove 记位置而不是 event 参数：键盘按下那一刻事件里没有坐标，只能提前记。
    // 为什么记的是 client 坐标而不是流坐标：记的时候每次 move 都要读 rect（一次布局查询），
    // 而粘贴是低频动作 —— 把 rect 的代价挪到粘贴那一次，鼠标划过画布时一次都不读。
    function pasteAtPointer() {
        pasteClipboard(1, pointerAnchor ? pointerAnchor() : null);
    }

    // H3: 多选对齐 / 等距分布 / 自动布局 (拓扑分层)
    function getSelectedNodes() {
        return nodes.value.filter((n: any) => n.selected);
    }

    // 对齐: left/hcenter/right/top/vcenter/bottom
    function alignSelection(mode: string) {
        const sel = getSelectedNodes();
        if (sel.length < 2) { setStatus('对齐需至少 2 个选中节点', 'error'); return; }
        const xs = sel.map((n: any) => n.position.x), ys = sel.map((n: any) => n.position.y);
        const minX = Math.min(...xs), maxX = Math.max(...xs), midX = (minX + maxX) / 2;
        const minY = Math.min(...ys), maxY = Math.max(...ys), midY = (minY + maxY) / 2;
        nodes.value = nodes.value.map((n: any) => {
            if (!n.selected) return n;
            const p = { ...n.position };
            if (mode === 'left') p.x = minX;
            else if (mode === 'hcenter') p.x = midX;
            else if (mode === 'right') p.x = maxX;
            else if (mode === 'top') p.y = minY;
            else if (mode === 'vcenter') p.y = midY;
            else if (mode === 'bottom') p.y = maxY;
            return { ...n, position: p };
        });
        setStatus('已对齐: ' + mode, 'success');
    }

    // 水平等距分布 (需 >= 3 个选中)
    function distributeHorizontally() {
        const sel = getSelectedNodes();
        if (sel.length < 3) { setStatus('等距分布需至少 3 个选中节点', 'error'); return; }
        const sorted = [...sel].sort((a: any, b: any) => a.position.x - b.position.x);
        const minX = sorted[0].position.x, maxX = sorted[sorted.length - 1].position.x;
        const step = (maxX - minX) / (sorted.length - 1);
        const map = new Map(sorted.map((n: any, i: number) => [n.id, minX + step * i]));
        nodes.value = nodes.value.map((n: any) => map.has(n.id)
            ? { ...n, position: { ...n.position, x: map.get(n.id) } }
            : n);
        setStatus('已水平等距分布', 'success');
    }

    function stepZoom(delta: number) {
        const vp = flowViewport.value || { x: 0, y: 0, zoom: 1 };
        const newZoom = Math.min(Math.max((vp.zoom || 1) + delta, 0.1), 2.0);
        try { flowInstance.setViewport({ x: vp.x, y: vp.y, zoom: newZoom }); } catch (e) { logger.warn('CanvasPanel', 'setViewport failed', e) }
        setStatus('缩放: ' + Math.round(newZoom * 100) + '%', 'info');
    }

    function resetZoomView() {
        try { flowInstance.setViewport({ x: 0, y: 0, zoom: 1 }); } catch (e) {}
        setStatus('缩放: 100%', 'info');
    }

    // 命令 id → 处理器：每条总表命令一个执行函数（类型约束全覆盖）
    const commandHandlers: Record<string, () => void> = {
        copy: () => { copySelection(); },
        cut: () => { cutSelection(); },
        paste: () => { pasteAtPointer(); pushHistory(); },
        selectAll: () => {
            nodes.value = nodes.value.map((n: any) => ({ ...n, selected: true }));
        },
        duplicate: () => {
            const selected = nodes.value.filter((n: any) => n.selected);
            if (selected.length > 0) { onDuplicateNodes(selected.map((n: any) => n.id)); pushHistory(); }
        },
        group: () => { createGroupFromSelection(); },
        undo: () => { onUndo(); },
        redo: () => { onRedo(); },
        save: () => { onSave(); },
        exportApi: () => { onExportApi(); },
        load: () => { onLoad(); },
        run: () => { onRun(); },
        zoomIn: () => { stepZoom(0.1); },
        zoomOut: () => { stepZoom(-0.1); },
        zoomReset: () => { resetZoomView(); },
        exportWorkflow: () => { onExportWorkflow(); },
        fitView: () => { onResetView(); },
        clearCanvas: () => { onClear(); },
        // Houdini 21 h.pane.wsheet: Shift+L=Layout All / L=Layout Selected（分支树算法）
        autoLayout: () => {
            const measured = measureHoudiniNodes();
            if (!measured.length) { setStatus('画布上没有节点', 'warn'); return; }
            // 锚定首节点当前角点（不传 min 角点），重复按 Shift+L 不漂移。
            runHoudiniLayout(measured.map((n) => n.id), 'down', { label: '已按 Houdini 排布全部节点' });
        },
        autoLayoutSelected: () => {
            const selectedIds = (nodes.value as any[]).filter((n: any) => n.selected).map((n: any) => String(n.id));
            if (!selectedIds.length) { setStatus('请先选中要排布的节点', 'warn'); return; }
            runHoudiniLayout(selectedIds, 'down', { label: '已按 Houdini 排布选中节点' });
        },
        deleteSelected: () => { deleteSelection(); },
        escape: () => {
            if (contextMenu.value) { contextMenu.value = null; return; }
            if (typeof document !== 'undefined' && document.querySelector('.alpha-find-dialog, .alpha-quicknav')) {
                window.dispatchEvent(new CustomEvent('alpha-close-find-overlays')); return;
            }
            if (showFullMenu.value) { showFullMenu.value = false; return; }
            if (queuePanelOpen.value) { queuePanelOpen.value = false; return; }
            nodes.value = nodes.value.map((n: any) => ({ ...n, selected: false }));
        },
        openTabMenu: () => { if (typeof openTabMenu === 'function') openTabMenu(); },
        runToggle: () => { if (typeof deps.isWiring === 'function' && deps.isWiring()) { setStatus('连线中：按住 Space 平移视图', 'info'); return; } if (isRunning.value) onCancelRun(); else onRun(); },
        fitViewSingle: () => { onResetView(); },
        toggleBypass: () => { onToggleBypassViaKey(); },
        // 与旧 switch 同名（case 'rotateInputConnections'）：Shift+R 旋转输入连接
        rotateInputConnections: () => { if (typeof onRotateInputConnections === 'function') onRotateInputConnections(); },
        armWireCut: () => {
            disarmSelectMode(); disarmLayoutMode();
            cutArmed = true; wireCursorMode.value = 'cut'; setStatus('按住 Y 拖过要剪断的连线', 'info');
        },
        armWireJoin: () => {
            disarmSelectMode(); disarmLayoutMode();
            joinArmed = true; wireCursorMode.value = 'join'; setStatus('按住 J 划过要顺次连接的节点', 'info');
        },
        armBoxSelect: () => {
            disarmWireMode(); disarmLayoutMode();
            selectArmed = true; boxSelectArmed.value = true; setStatus('按住 S 在任意位置拖出框选', 'info');
        },
        armLayoutMode: () => {
            disarmWireMode(); disarmSelectMode();
            layoutArmed.value = true; layoutStrokeDone = false;
            setStatus('按住 A 划过节点：上/左排上游、下/右排下游，Shift 对齐 / Alt 分布', 'info');
        },
        // Houdini 21 h.pane.wsheet: U=Jump Up / I=Jump down（进入仍保留双击与右键）
        exitSubgraph: () => { window.dispatchEvent(new CustomEvent('alpha-exit-subgraph')); },
        enterSubgraph: () => {
            const selected = (nodes.value as any[]).filter((n: any) => n.selected);
            if (selected.length !== 1) { setStatus('请选中一个子图节点', 'warn'); return; }
            const detail = subgraphEnterDetail(selected[0]);
            if (!detail) { setStatus('选中的节点不是可进入的子图', 'warn'); return; }
            window.dispatchEvent(new CustomEvent('alpha-enter-subgraph', { detail }));
        },
        // Houdini 21 navigate.txt:67-76：位置历史前后退与 ` 回上一个视图（实现在子图导航组合式，经 window 事件接）
        navHistoryBack: () => { window.dispatchEvent(new CustomEvent('alpha-nav-history-back')); },
        navHistoryForward: () => { window.dispatchEvent(new CustomEvent('alpha-nav-history-forward')); },
        navQuickView: () => { window.dispatchEvent(new CustomEvent('alpha-nav-quick-view')); },
        find: () => { openFindDialog(); },
        findNextMatch: () => { findNextMatch(); },
        findPrevMatch: () => { findPrevMatch(); },
        quickNavigate: () => { quickNavigate(); },
        toggleTemplateFlag: () => { toggleFlagOnSelected('e'); },
        toggleDisplayFlag: () => { toggleFlagOnSelected('r'); },
        toggleRenderFlag: () => { toggleFlagOnSelected('t'); },
        toggleSelectableTemplateFlag: () => { toggleFlagOnSelected('w'); },
        quickMark1: () => { setQuickMark(1); },
        quickMark2: () => { setQuickMark(2); },
        quickMark3: () => { setQuickMark(3); },
        quickMark4: () => { setQuickMark(4); },
        quickMark5: () => { setQuickMark(5); },
        quickMarkRecall1: () => { gotoQuickMark(1); },
        quickMarkRecall2: () => { gotoQuickMark(2); },
        quickMarkRecall3: () => { gotoQuickMark(3); },
        quickMarkRecall4: () => { gotoQuickMark(4); },
        quickMarkRecall5: () => { gotoQuickMark(5); },
        selectUpstream: () => { selectConnected('up'); },
        selectDownstream: () => { selectConnected('down'); },
        selectSiblingPrev: () => { selectSibling(-1); },
        selectSiblingNext: () => { selectSibling(1); },
        toggleColorPalette: () => { toggleColorPalette(); },
        toggleShapePalette: () => { toggleShapePalette(); },
        stickyNote: () => { window.dispatchEvent(new CustomEvent('alpha-create-sticky-note')); },
        networkBox: () => { window.dispatchEvent(new CustomEvent('alpha-create-network-box')); },
        minimizeItems: () => { window.dispatchEvent(new CustomEvent('alpha-minimize-items')); },
        restoreItems: () => { window.dispatchEvent(new CustomEvent('alpha-restore-items')); },
        shrinkBox: () => { window.dispatchEvent(new CustomEvent('alpha-shrink-box')); },
        enterSelectedSubgraph: () => {
            const selected = (nodes.value as any[]).filter((n: any) => n.selected);
            if (selected.length !== 1) { setStatus('请选中一个子图节点', 'warn'); return; }
            const detail = subgraphEnterDetail(selected[0]);
            if (!detail) { setStatus('选中的节点不是可进入的子图', 'warn'); return; }
            window.dispatchEvent(new CustomEvent('alpha-enter-subgraph', { detail }));
        },
        toggleFlipH: () => { onToggleFlipH(); },
        flipV: () => {
            const selected = nodes.value.filter((n: any) => n.selected);
            if (selected.length === 0) { setStatus('请先选中节点', 'error'); return; }
            nodes.value = nodes.value.map((n: any) => n.selected
                ? { ...n, data: { ...n.data, flippedV: !n.data?.flippedV } }
                : n);
            setStatus('已垂直翻转 ' + selected.length + ' 节点', 'info');
        },
        toggleWireValues: () => { onToggleWireValues(); },
        zoomResetSingle: () => { resetZoomView(); },
        queueActive: () => {
            queueDrawerTab.value = 'active';
            queuePanelOpen.value = true;
            setStatus('已打开任务队列 (活动)', 'info');
        },
        queueFailed: () => {
            queueDrawerTab.value = 'failed';
            queuePanelOpen.value = true;
            setStatus('已打开任务队列 (失败)', 'info');
        },
        queueClose: () => {
            queuePanelOpen.value = false;
            setStatus('已关闭任务队列抽屉', 'info');
        },
    } satisfies Record<CommandHandlerId, () => void>;

        return {
            wireCursorMode,
            openFindDialog,
            findNextMatch,
            findPrevMatch,
            quickNavigate,

        gestureTrail,
        gestureTrailMode,
        boxSelectRect,
        boxSelectMode,
        boxSelectArmed,
        layoutArmed,
        wireCutHighlight,
        wireJoinHighlight,
        onDragStart,
        onDrop,
        onDragOver,
        onKeyDown,
        onKeyUp,
        onWireGestureDown,
        onWireGestureMove,
        onWireGestureUp,
        copySelection,
        cutSelection,
        pasteClipboard,
        pasteAtPointer,
        deleteSelection,
        getSelectedNodes,
        alignSelection,
        distributeHorizontally,
        commandHandlers,
    };
}
