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
import { appendTrailPoint, type WireMode } from './houdini-wire-cursor.ts';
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
// 从库里**拖**一张蓝图到画布 = 摆一颗引用壳，与右键「添加到画布」同一个造壳口（blueprint-ref）。
import { blueprintRefNode, findBlueprintDef } from './node-blueprint-ref.ts';
import { loadBlueprintDefs } from './node-blueprint-manager.ts';

/** 本文件已实现处理器的命令 id（编译期约束 commandHandlers 全覆盖，测试逐项核对总表） */
export const COMMAND_HANDLER_IDS = [
    'copy', 'cut', 'paste', 'selectAll', 'duplicate', 'group', 'undo', 'redo',
    'save', 'exportApi', 'load', 'run', 'zoomIn', 'zoomOut', 'zoomReset',
    'exportWorkflow', 'fitView', 'clearCanvas', 'autoLayout', 'deleteSelected',
    'escape', 'openTabMenu', 'runToggle', 'fitViewSingle', 'toggleBypass',
    'rotateInputConnections', 'armWireCut', 'armWireJoin', 'toggleFlipH', 'flipV',
    'toggleWireValues', 'zoomResetSingle', 'queueActive', 'queueFailed', 'queueClose',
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

    // ── Houdini 手势：Y 剪线 / J 顺次连线 / Alt+点线加点 ────────────────
    // 按下 Y/J 只「上膛」；真轨迹在鼠标按下→抬起之间收。抬起 Y/J 但鼠标还没松手，
    // 这一次划线仍然做完（和人手的操作顺序一致）。
    let cutArmed = false;
    let joinArmed = false;
    /** Houdini 21 Y/J 上膛态 → 光标随键切换；抬键或窗口失焦立即恢复（手势已起则做完） */
    const wireCursorMode = ref<WireMode | null>(null);
    /** 划线期间的屏幕轨迹（仅用于跟手虚线反馈；几何判定仍用 gesture.pts 的流坐标） */
    const gestureTrail = ref<Point[]>([]);
    /** 本次划线的模式：抬键后本次划线仍做完，轨迹颜色不能跟着键状态跳变 */
    const gestureTrailMode = ref<WireMode | null>(null);
    let gesture: {
        mode: 'cut' | 'join' | 'dot';
        pts: Point[];
        ids?: string[];
        index?: number;
    } | null = null;

    function disarmWireMode() {
        cutArmed = false;
        joinArmed = false;
        wireCursorMode.value = null;
    }

    function onWindowBlur() {
        if (cutArmed || joinArmed || gestureTrail.value.length) disarmWireMode();
        gestureTrail.value = [];
    }
    if (typeof window !== 'undefined') {
        window.addEventListener('blur', onWindowBlur);
        onScopeDispose(() => window.removeEventListener('blur', onWindowBlur));
    }

    function isTextEntry(target: any) {
        return !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
            || target.tagName === 'SELECT' || target.isContentEditable);
    }

    function bundleIdsForEdge(id: string): string[] {
        const seed = edges.value.filter((e: any) => String(e.id) === id);
        if (!seed.length) return [id];
        return expandToBundle(edges.value as any[], seed as any[]).map((e: any) => String(e.id));
    }

    function onKeyUp(event: any) {
        const k = String(event?.key || '').toLowerCase();
        if (k === 'y' || k === 'j') disarmWireMode();
    }

    function onWireGestureDown(event: any) {
        if (event.button !== 0) return;
        const el = event.target as Element | null;
        if (isTextEntry(el)) return;

        // Alt+点：点在线上是加路由点，点在已有点上是切固定/普通（官方 pin 语义）。
        if (event.altKey) {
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
        if (dotEl && !cutArmed && !joinArmed) {
            const edgeId = dotEl.getAttribute('data-edge-id') || '';
            gesture = {
                mode: 'dot', pts: [], ids: bundleIdsForEdge(edgeId),
                index: parseInt(dotEl.getAttribute('data-dot-index') || '0', 10),
            };
            event.preventDefault(); event.stopPropagation();
            return;
        }

        if (!cutArmed && !joinArmed) return;
        gesture = { mode: cutArmed ? 'cut' : 'join', pts: [flowPointAt(event.clientX, event.clientY)] };
        gestureTrailMode.value = gesture.mode === 'dot' ? null : gesture.mode;
        gestureTrail.value = [{ x: event.clientX, y: event.clientY }];
        event.preventDefault(); event.stopPropagation();
    }

    function onWireGestureMove(event: any) {
        if (!gesture) return;
        const p = flowPointAt(event.clientX, event.clientY);
        if (gesture.mode === 'dot') {
            edges.value = moveWireDot(edges.value, gesture.ids || [], gesture.index ?? 0, p);
            syncWireDotStore(edges.value);
        } else {
            gesture.pts.push(p);
            gestureTrail.value = appendTrailPoint(gestureTrail.value, { x: event.clientX, y: event.clientY });
        }
        event.preventDefault(); event.stopPropagation();
    }

    function onWireGestureUp(event: any) {
        const g = gesture;
        gesture = null;
        gestureTrail.value = [];
        gestureTrailMode.value = null;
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
            const samples = new Map<string, Point[]>();
            document.querySelectorAll('.vue-flow__edge[data-id]').forEach((node) => {
                const id = node.getAttribute('data-id') || '';
                const pathEl = node.querySelector('.vue-flow__edge-path') as SVGPathElement | null;
                if (id) samples.set(id, sampleSvgPath(pathEl));
            });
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
            ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey,
            inInput,
            hasTextSelection,
        });
        if (!hit) return; // 未命中（含输入框内 / 未登记按键）
        if (hit.preventDefault) event.preventDefault();
        if (hit.stopPropagation) event.stopPropagation();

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
            setStatus('已删除 ' + deletable.length + ' 个节点', 'info');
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
        autoLayout: () => { autoLayout(); pushHistory(); },
        deleteSelected: () => { deleteSelection(); },
        escape: () => {
            if (contextMenu.value) { contextMenu.value = null; return; }
            if (showFullMenu.value) { showFullMenu.value = false; return; }
            if (queuePanelOpen.value) { queuePanelOpen.value = false; return; }
            nodes.value = nodes.value.map((n: any) => ({ ...n, selected: false }));
        },
        openTabMenu: () => { if (typeof openTabMenu === 'function') openTabMenu(); },
        runToggle: () => { if (isRunning.value) onCancelRun(); else onRun(); },
        fitViewSingle: () => { onResetView(); },
        toggleBypass: () => { onToggleBypassViaKey(); },
        // 与旧 switch 同名（case 'rotateInputConnections'）：Shift+R 旋转输入连接
        rotateInputConnections: () => { if (typeof onRotateInputConnections === 'function') onRotateInputConnections(); },
        armWireCut: () => { cutArmed = true; wireCursorMode.value = 'cut'; setStatus('按住 Y 拖过要剪断的连线', 'info'); },
        armWireJoin: () => { joinArmed = true; wireCursorMode.value = 'join'; setStatus('按住 J 划过要顺次连接的节点', 'info'); },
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
        gestureTrail,
        gestureTrailMode,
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
