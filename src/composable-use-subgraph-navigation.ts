// 外部依赖 (nodes/edges/workflowName/batchUpdate/setStatus) 显式注入;
// window 事件监听仍在 setup 同步上下文中注册 (composable 在 setup 顶层被调用),
// 清理函数照样 push 进 _subgraphCleanups 供 onBeforeUnmount 调用;
// 追加（不是顺手扩范围，是用户这一轮点名的两件事）:
// 下钻视图里长出「连入 / 连出」两块接口（上入下出）与它们到内部节点的派生线，
// 并在里格拉一根线 = **编辑容器接口段**（提升参数 / 记内部落点），不是往内容段塞一条
// 没人执行的边。派生件全部不进文档 —— 写回前 stripInterfaceView 剥掉。
import { ref, computed, nextTick } from 'vue';
import type { Ref } from 'vue';
// HDA 1:1 锁/写回状态机：解锁后的编辑进会话内存定义（未保存），退出子图层不写库。
import { allowEditingData, markBlueprintDirty, putSessionBlueprint } from './blueprint-lock-state.ts';
// 页键的唯一出口（= tab 的 type）。这里要它只为一条判据：顶层快照属于**哪一张图**。
// 不吃 window.__NODE_PAGE 那个内联三元式 —— 那条早已收成 currentPageKey() 一处（workflow-storage.ts:47）。
import { currentPageKey } from './wf-workflow-storage.ts';
import { loadBlueprintDefs } from './node-blueprint-manager.ts';
import { commitContainerView, isNetworkLayerSubgraph, subgraphEnterDetail } from './node-subgraph-container.ts';
import { definitionFromContainer, findBlueprintDef, isBlueprintRef } from './node-blueprint-ref.ts';
import { collectNodeHandleIds, handlePortNameOf, handlePortTypeOf, parsePortName, portHandleId } from './node-port-types.ts';
// 「这一格是插座还是可填字段」两处真事实的取法 —— 把手按浏览器画的那一份认，
// 字段按控件规格那一份认（与外壳那一行、与内部那一屏同一个读法，不再看"用户填没填过"）
import { readWidgetSpec } from './node-widget-spec.ts';
import {
  buildInterfaceView,
  drivenInputIds,
  drivenOutputIds,
  stripInterfaceView,
  applyInterfaceConnect,
  applyInterfaceDisconnect,
  addInterfacePort,
  renameInterfacePort,
  isInterfaceNodeId,
  isFillableWidgetSpec,
  LOCKED_REF_EDIT_HINT,
  isLockedBlueprintRef,
  moveInterfacePort,
} from './node-subgraph-interface.ts';
import { getNodeDef } from './node-registry.ts';
import { useCanvasNavigationStore } from './node-canvas-navigation.ts';
import { logger } from './core-logger.ts';
import {
    availableModulesOf, listModuleSpecs, moduleSpecOf, type AppearanceModuleSpec, type ModuleSpec,
} from './hda-module-spec.ts';
import {
    chainFromSubgraph, insertModuleAt, removeModule, reorderModule, subgraphFromChain, type ModuleChain,
} from './hda-module-compose.ts';
import { appPreviewOf, type AppPreviewResult } from './hda-module-appearance-preview.ts';

export interface SubgraphNavDeps {
    /** 画布节点 —— 下钻时整体替换, 返回时写回 */
    nodes: Ref<any[]>;
    /** 画布连线 —— 同上 */
    edges: Ref<any[]>;
    /** 当前工作流名 —— 与子图名同步 */
    workflowName: Ref<string>;
    /** 批量更新包装: 抑制 dirty watch */
    batchUpdate: (fn: () => void) => void;
    /** 状态条提示 */
    setStatus: (msg: string, kind?: string) => void;
    /**
     * 分组矩形的读与写（①）。为什么做成注入而不是在这里 import ui-store：
     * 这份 composable 被测试直接驱动（不挂整个画布），而分组的真相源住 ui-store 与
     * 工作流文档同域 —— 注入让"换一层就得换一份矩形"这件事可以在这里说清楚，
     * 不必把 store 拖进来当第二个入口。
     */
    readGroups?: () => unknown[];
    writeGroups?: (list: unknown) => void;
    /**
     * 「请重测这几颗节点的把手坐标」。
     *
     * 为什么需要它：vue-flow 画线吃的不是 DOM 现状，而是它自己那份 `handleBounds` 缓存，
     * 而那份缓存**只在节点盒子尺寸变化时**重测（库里那条 `new ResizeObserver(...)` 就是唯一触发口）。
     * 壳的宽是用户定的、接口段加一格时它的盒子**不变** ⇒ 顶边那排点各自挪了位置，
     * 而线还停在旧坐标上 —— 用户实拍的那句「这个连线的时候还是有那个bug就是错位了」量的就是这个。
     * 不注入也行（组件自己拿不到 vue-flow 的 store），所以由 CanvasPanel 把
     * `updateNodeInternals` 递进来 —— 与本文件 `readGroups` 同一手法：判据留在这里，宿主能力注进来。
     */
    remeasure?: (ids: string[]) => void;
    /** 画布当前视口（进入子图前记下、退出时原样恢复 —— Houdini 每个 network 有独立视口） */
    readViewport?: () => { x: number; y: number; zoom: number } | null;
    /** 把视口写回画布（退出到上一层时用） */
    writeViewport?: (vp: { x: number; y: number; zoom: number }) => void;
}

/**
 * 接口视图换上去之后，哪几颗节点的把手需要重测。
 * 单拎成纯函数是为了能测：这一步"该重测谁"是判据，不该只活在一段没人读的副作用里。
 * 三颗都算上：两块边界（格数变了，点会重排）与那颗壳本身（它的盒子不变，最容易留在旧坐标）。
 */
export function remeasureIdsOf(containerId: string, view: { nodes?: Array<{ id?: unknown }> } | null | undefined): string[] {
    const ids = [String(containerId ?? '')]
    for (const n of view?.nodes || []) ids.push(String(n?.id ?? ''))
    return ids.filter(Boolean)
}

/** 面包屑要的**只是**这一份读数（id + 名字），由层栈派生，不再单独存一份 */
interface SubgraphStackEntry {
    id: string;
    name: string;
}

/**
 * 下钻的**一层**。原来这是两份平行数组（面包屑 + 实例容器），靠"长度相等"这个
 * 隐含约定对齐。只要有一条路只 push 其中一个 —— 比如进入一份"蓝图引用"（内容来自共享定义、
 * 没有本页实例容器）—— 两个数组就错位：`exit` 弹出的写落在别人那一层上。而"蓝图套蓝图"
 * 恰恰**每一层都是引用**，所以这个错位只在嵌套时露出来（单层时两数组都只有一格，看不出不对）。
 * 并成一份之后，"任意层级"不再是一条要遵守的纪律，而是**结构上不可能违反**：
 * 进一层 = push 一个条目，退一层 = pop 同一个条目，写回 = 同一个条目上的落点。
 */
interface SubgraphLayer {
    /** 面包屑那一段显示的名字与 id（id 是发起下钻的那颗节点/那份蓝图） */
    id: string;
    name: string;
    /**
     * 这一层的落点种类 —— 只决定"退出时改动去哪"：
     *  · `instance`：内容住在这颗节点自己的 `data.subgraph` 里 ⇒ 写回它；
     *  · `ref`：内容来自共享定义（没有本页实例容器）⇒ 写回那份定义。
     */
    kind: 'instance' | 'ref';
    /** `kind === 'instance'` 才有：本页那颗容器节点（写回落点） */
    containerNode?: any;
    /** 进去那一刻的内容克隆（只用来兜 id/name/version） */
    subgraph?: any;
    /** 外面指进这颗容器的边（接口块灰不灰按它判） */
    outerEdges?: any[];
    blueprintId?: string;
    blueprintName?: string;
    blueprintLocked?: boolean;
    /** 这一层那一屏的视口（进更深一层前记下，退回来时恢复 —— 否则屏上留着里层的缩放/平移，外层节点看着「飞到很远」） */
    viewport?: { x: number; y: number; zoom: number } | null;
    /**
     * 「这一层那一屏」—— 只在**进到更深一层之前**写在上一级条目上，退出时灌回去。
     * 它记的是同一批**活对象**（不是快照），所以更深那一层写进去的值会跟着它一起上来。
     */
    view?: { nodes: any[]; edges: any[]; groups: unknown[] } | null;
}

/** 顶层快照 —— 首次下钻时保存, 回到顶层时恢复 */
interface TopSnapshot {
    nodes: any[];
    edges: any[];
    name: string;
    /** 回到顶层要一起换回来的那一份分组矩形（①：矩形是**按图**的东西，不是全局的） */
    groups: unknown[];
    /**
     * 这份快照是**哪一张图**的（= 进去那一刻的 `currentPageKey()`）。之后必须有这一格：
     * 他在实拍里报「进入蓝图内部忘记出来去点其他工作流直接报废了」—— 切走时这份快照还留着，
     * 而页键已经换成另一张图，于是它被当成"那张图该存的内容"交出去，盘上就出现
     * 「A 图的节点 + B 图的边」这种自相矛盾的文档（实测坏掉的正是 .aziya/workflows/wq.json）。
     */
    page: string;
    /** 顶层那一屏的视口（退出全部子图后恢复） */
    viewport?: { x: number; y: number; zoom: number } | null;
}

export type HdaCanvasView = 'graph' | 'stack';

/**
 * HDA 容器的画布视图记忆（按容器节点 id 存）。
 * 与 ui.canvasViewport 同一纪律：读写都经 sanitize（只认 'graph' | 'stack'，其余回退默认），
 * 模块级 Map 是会话真相源，同步落到带版本前缀的 localStorage 键；
 * jsdom / 隐私模式 / 坏盘数据一律 try/catch 吞掉并回退 'graph'。
 */
const HDA_CANVAS_VIEW_STORAGE_KEY = 'aziya.hda-canvas-view.v1';
const hdaCanvasViewMemory = new Map<string, HdaCanvasView>();

function sanitizeHdaCanvasView(raw: unknown): HdaCanvasView {
    return raw === 'stack' ? 'stack' : 'graph';
}

function loadHdaCanvasViewMemory() {
    let raw: string | null;
    try {
        if (typeof localStorage === 'undefined') return;
        raw = localStorage.getItem(HDA_CANVAS_VIEW_STORAGE_KEY);
    } catch { /* 无存储环境：保留内存记忆 */ return; }
    hdaCanvasViewMemory.clear();
    if (!raw) return;
    try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
        for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof id === 'string' && id) hdaCanvasViewMemory.set(id, sanitizeHdaCanvasView(value));
        }
    } catch { /* 坏盘数据：一律回退默认视图 */ }
}

function persistHdaCanvasViewMemory() {
    try {
        if (typeof localStorage === 'undefined') return;
        localStorage.setItem(HDA_CANVAS_VIEW_STORAGE_KEY, JSON.stringify(Object.fromEntries(hdaCanvasViewMemory)));
    } catch { /* jsdom / 隐私模式写不进去时不影响视图切换 */ }
}

loadHdaCanvasViewMemory();

export function useSubgraphNavigation(deps: SubgraphNavDeps) {
    const { nodes, edges, workflowName, batchUpdate, setStatus, readGroups, writeGroups, remeasure, readViewport, writeViewport } = deps;
    const nav = useCanvasNavigationStore();

    /** 把记下的视口写回画布：等 DOM 换完再写，否则 vue-flow 会按上一屏的尺寸把它夹回去 */
    function restoreViewportOf(vp: { x: number; y: number; zoom: number } | null | undefined) {
        if (!vp || typeof writeViewport !== 'function') return;
        void nextTick(() => { try { writeViewport({ x: vp.x, y: vp.y, zoom: vp.zoom }); } catch { /* 视口写不进时忽略 */ } });
    }
    function currentViewport(): { x: number; y: number; zoom: number } | null {
        if (typeof readViewport !== 'function') return null;
        try { const v = readViewport(); return v ? { x: v.x, y: v.y, zoom: v.zoom } : null; } catch { return null; }
    }

    /**
     * 换一层就换一份分组矩形（①）。用户那句「进入组的内部后，它只把外面打组的那个
     * "组图"送到里面来。而且我在里面移动位置的话，外面也会跟着动」量的就是这件事：
     * 矩形此前是**整页一份**的全局列表，下钻只换 nodes/edges，不换它 ——
     * 于是外面那几块框在里面照样画着（里面节点坐标不同 ⇒ 四块空框），
     * 而在里面拖动一块写回的也是那份全局列表 ⇒ 外面跟着动。
     * 两个口没注进来时这一步就是空操作（测试与别的宿主可以不带分组这一维，不许因此炸）。
     */
    function swapGroups(list: unknown) {
        if (typeof writeGroups !== 'function') return;
        writeGroups(list);
    }

    // ─── PB3: 子图视图栈 (setup 顶层作用域, 事件驱动, 避免响应式 watch 自递归) ───
    // 放在 onMounted 之外, 使模板(面包屑)能访问 _subgraphStack
    let _topSnapshot: TopSnapshot | null = null;
    /**
     * **唯一**的下钻栈。以前这里是两份平行数组（面包屑 + 实例容器）靠"长度相等"
     * 对齐，一条 push 分支漏了就错位 —— 那正是"蓝图套两层"失效的来路。现在一份。
     */
    const _layers = ref<SubgraphLayer[]>([]);
    /** 兼容旧标志：不再由 syncModuleStack 置 true，仅保留导出与 resetModuleMode 清零 */
    const moduleMode = ref(false);
    /** HDA 画布视图：由 setHdaCanvasView 切换，按容器 id 记忆，默认 graph */
    const hdaCanvasView = ref<HdaCanvasView>('graph');
    const moduleChain = ref<ModuleChain | null>(null);
    /** 最近一次从 live 子图解析出的链指纹：切 stack 档时据此判定 graph 档有无增删改，无变更则保留原链引用 */
    let moduleChainFingerprint = '';
    const moduleCatalog = ref<Array<ModuleSpec | AppearanceModuleSpec>>([]);
    const moduleIssues = ref<string[]>([]);
    const inHdaBlueprint = computed<boolean>(() => {
        const entry = _layers.value[_layers.value.length - 1];
        if (!entry || entry.kind !== 'instance') return false;
        const sub = entry.containerNode?.data?.subgraph;
        const type = entry.containerNode?.type || entry.containerNode?.data?.nodeType;
        return isNetworkLayerSubgraph(sub, type);
    });
    const modulePreview = computed<AppPreviewResult | null>(() => {
        if (!moduleChain.value) return null;
        return appPreviewOf(moduleChain.value, moduleCatalog.value, {
            hostType: moduleChain.value.hostType,
            blockAppearance: currentContainer()?.containerNode?.data?.blockAppearance,
        });
    });
    /** 当前下钻的 HDA 容器节点（右栏「蓝图自有属性」的唯一主体来源） */
    const blueprintSelfNode = computed<Record<string, unknown> | null>(() => currentContainer()?.containerNode ?? null);
    /** 面包屑读数（**派生**，不再是一份要跟着 push/pop 的独立状态） */
    const _subgraphStack = computed<SubgraphStackEntry[]>(() =>
        _layers.value.map((l) => ({ id: l.id, name: l.name })));

    function resetModuleMode() {
        moduleMode.value = false;
        moduleChain.value = null;
        moduleIssues.value = [];
        // 清视图但不碰按容器 id 的记忆：进另一个容器时由 syncModuleStack 重载，不串视图
        hdaCanvasView.value = 'graph';
        moduleChainFingerprint = '';
    }

    function currentHdaContainerId(): string {
        const ctx = currentContainer();
        const id = ctx ? String(ctx.containerNode?.id ?? '') : '';
        return id || '';
    }

    function rememberedHdaCanvasView(containerId: string): HdaCanvasView {
        if (!containerId) return 'graph';
        return sanitizeHdaCanvasView(hdaCanvasViewMemory.get(containerId));
    }

    /** 从当前 live 子图解析一份链（与 syncModuleStack 同一口径） */
    function freshModuleChainOf(): ModuleChain | null {
        const ctx = currentContainer();
        if (!ctx) return null;
        const sub = ctx.containerNode.data.subgraph as Record<string, unknown>;
        const hostType = String(ctx.containerNode.type || ctx.containerNode.data?.nodeType || ctx.containerNode.data?.h6Canonical || '');
        const appearanceId = String(ctx.containerNode.data?.h6PresetId || sub.appearanceId || '') || undefined;
        return chainFromSubgraph(sub, { hostType, autoProvided: true, ...(appearanceId ? { appearanceId } : {}) });
    }

    /** 只接受 sanitize 后的视图值；切到 stack 档时按 live 子图判脏，有增删改才重建链 */
    function setHdaCanvasView(v: 'graph' | 'stack') {
        const next = sanitizeHdaCanvasView(v);
        const containerId = currentHdaContainerId();
        if (!containerId) { hdaCanvasView.value = 'graph'; return; }
        hdaCanvasView.value = next;
        hdaCanvasViewMemory.set(containerId, next);
        persistHdaCanvasViewMemory();
        if (next === 'stack') {
            const fresh = freshModuleChainOf();
            const ctx = currentContainer();
            const layer = topLayer();
            const sub = ctx?.containerNode?.data?.subgraph;
            // graph 档的增删改先在屏上（nodes/edges），切档时才由 syncModuleStack 的 commitInstanceEdit 写回；
            // 因此除链指纹外还要对内容段签名，新增/删除节点才能当场在栈里看见
            const liveView = layer?.view || { nodes: nodes.value, edges: edges.value };
            const stripped = stripInterfaceView(liveView.nodes, liveView.edges);
            const liveSig = sub ? contentSigOfDef({ ...sub, nodes: stripped.nodes, links: stripped.edges }) : '';
            const subSig = sub ? contentSigOfDef(sub) : '';
            if (fresh && (JSON.stringify(fresh) !== moduleChainFingerprint || liveSig !== subSig)) syncModuleStack();
        }
    }

    function applyModuleChain(next: ModuleChain): boolean {
        const ctx = currentContainer();
        if (!ctx) return false;
        const subgraph = subgraphFromChain(next);
        ctx.containerNode.data.subgraph = JSON.parse(JSON.stringify(subgraph));
        const inputs = Array.isArray(subgraph.inputs) ? subgraph.inputs : (Array.isArray(ctx.sub.inputs) ? ctx.sub.inputs : []);
        const outputs = Array.isArray(subgraph.outputs) ? subgraph.outputs : (Array.isArray(ctx.sub.outputs) ? ctx.sub.outputs : []);
        syncShellPorts(ctx.containerNode, { inputs, outputs });
        const layer = topLayer();
        const live = { ...JSON.parse(JSON.stringify(subgraph)), __containerId: String(ctx.containerNode.id) };
        loadInstanceSubgraph(live, layer?.name || String(subgraph.name || '子图'), ctx.outerEdges);
        moduleChain.value = next;
        moduleChainFingerprint = JSON.stringify(freshModuleChainOf());
        return true;
    }

    /** 进入 HDA 蓝图即自动建栈（链/目录/预览始终就绪），画布视图由 setHdaCanvasView 决定（按容器 id 记忆，默认 graph）；非 HDA 层一律收起 */
    function syncModuleStack(): boolean {
        resetModuleMode();
        if (!inHdaBlueprint.value) return false;
        const ctx = currentContainer();
        if (!ctx || !isNetworkLayerSubgraph(ctx.sub, ctx.containerNode?.type || ctx.containerNode?.data?.nodeType)) return false;
        const layer = topLayer();
        if (layer) commitInstanceEdit(layer);
        const liveCtx = currentContainer();
        if (!liveCtx) return false;
        const sub = liveCtx.containerNode.data.subgraph as Record<string, unknown>;
        const hostType = String(liveCtx.containerNode.type || liveCtx.containerNode.data?.nodeType || liveCtx.containerNode.data?.h6Canonical || '');
        const appearanceId = String(liveCtx.containerNode.data?.h6PresetId || sub.appearanceId || '') || undefined;
        moduleCatalog.value = listModuleSpecs().slice();
        const chain = chainFromSubgraph(sub, { hostType, autoProvided: true, ...(appearanceId ? { appearanceId } : {}) });
        moduleIssues.value = [];
        moduleChain.value = chain;
        moduleChainFingerprint = JSON.stringify(chain);
        loadHdaCanvasViewMemory();
        hdaCanvasView.value = rememberedHdaCanvasView(String(liveCtx.containerNode?.id ?? ''));
        setStatus('HDA 蓝图：可在画布切换图形 / 模块栈视图，右侧属性栏显示该 HDA 的应用外观', 'info');
        return true;
    }

    function addModuleAt(moduleId: string, index?: number): boolean {
        const chain = moduleChain.value;
        if (!chain) return false;
        const spec = moduleCatalog.value.find((s) => s.id === moduleId) || moduleSpecOf(moduleId);
        if (!spec) { moduleIssues.value = [`missing-module-spec:${moduleId}`]; return false; }
        const r = insertModuleAt(chain, spec as ModuleSpec, index === undefined ? chain.modules.length : index);
        if (!r.ok) {
            moduleIssues.value = r.issues;
            setStatus('模块没接入：' + r.issues.join('；'), 'warn');
            return false;
        }
        moduleIssues.value = [];
        return applyModuleChain(r);
    }

    function moveModuleTo(from: number | string, to: number | string): boolean {
        const chain = moduleChain.value;
        if (!chain) return false;
        const r = reorderModule(chain, from, to);
        if (!r.ok) {
            moduleIssues.value = r.issues;
            setStatus('模块没调序：' + r.issues.join('；'), 'warn');
            return false;
        }
        moduleIssues.value = [];
        return applyModuleChain(r);
    }

    function removeModuleById(idOrIndex: number | string): boolean {
        const chain = moduleChain.value;
        if (!chain) return false;
        const r = removeModule(chain, idOrIndex);
        if (!r.ok) {
            moduleIssues.value = r.issues;
            setStatus('模块没删除：' + r.issues.join('；'), 'warn');
            return false;
        }
        moduleIssues.value = [];
        return applyModuleChain(r);
    }

    function selectHdaAppearance(idOrPreset: string): boolean {
        const chain = moduleChain.value;
        const ctx = currentContainer();
        if (!chain || !ctx) return false;
        const catalog = moduleCatalog.value;
        const hit = catalog.find((s) => s.id === idOrPreset || (s as AppearanceModuleSpec).presetId === idOrPreset || s.id === `appearance:${idOrPreset}`);
        const appearanceId = hit ? hit.id : idOrPreset;
        const next: ModuleChain = { ...chain, appearanceId };
        const presetId = hit ? String((hit as AppearanceModuleSpec).presetId || '') : '';
        if (presetId) ctx.containerNode.data.h6PresetId = presetId;
        const saved = applyModuleChain(next);
        if (saved) {
            const preset = presetId || idOrPreset.replace(/^appearance:/, '');
            setStatus(`外形已切换：${preset}`, 'info');
        }
        return saved;
    }

    function usableModules(): ModuleSpec[] {
        if (!moduleChain.value) return [];
        const functional = moduleCatalog.value.filter((m) => m.kind !== 'appearance' && !(m as AppearanceModuleSpec).presetId) as ModuleSpec[];
        const last = moduleChain.value.modules[moduleChain.value.modules.length - 1];
        const lastSpec = last ? (functional.find((m) => m.id === last.moduleId) || null) : null;
        const outputs = lastSpec ? lastSpec.outputs : [];
        return availableModulesOf(functional, { outputs: outputs || [] }).usable;
    }
    /** 面包屑根名始终取顶层工作流名（下钻时 workflowName 已换成子图名） */
    const rootName = computed(() => _topSnapshot?.name ?? workflowName.value);
    const _subgraphCleanups: Array<() => void> = []; // onBeforeUnmount 时移除事件监听

    // ─── Houdini 21 navigate.txt:67-76：位置历史（Alt+←/→）+ `` ` `` 快速切回上一个视图 ───
    // 一个「位置」= 下钻层路径（id/kind/name）+ 视口；够还原到随意翻过的网络/缩放位置。
    interface NavViewSnapshot {
        layers: Array<{ id: string; name: string; kind: 'instance' | 'ref' }>;
        viewport: { x: number; y: number; zoom: number } | null;
    }
    function snapshotView(viewportOverride?: { x: number; y: number; zoom: number } | null): NavViewSnapshot {
        return {
            layers: _layers.value.map((l) => ({ id: l.id, name: l.name, kind: l.kind })),
            viewport: viewportOverride === undefined ? currentViewport() : viewportOverride,
        };
    }
    function navSig(v: NavViewSnapshot | null | undefined): string {
        return v ? v.layers.map((l) => l.kind + ':' + l.id).join(' > ') : '';
    }
    const _navHistory = ref<NavViewSnapshot[]>([]);
    const _navHistoryIndex = ref(-1);
    let _quickView: NavViewSnapshot | null = null;
    let _restoringNav = false;
    let _navBusy = false;

    /** 一次真导航（进/退）后记账：记 quick view = 离开前那一屏，位置历史截断前进分支再压入新位置 */
    function noteNavigation(prev: NavViewSnapshot, viewportOverride?: { x: number; y: number; zoom: number } | null) {
        if (_restoringNav) return;
        const cur = snapshotView(viewportOverride);
        _quickView = prev;
        if (navSig(prev) === navSig(cur) && JSON.stringify(prev.viewport || null) === JSON.stringify(cur.viewport || null)) return;
        const list = _navHistory.value.slice(0, _navHistoryIndex.value + 1);
        if (!list.length) list.push(prev);
        else list[_navHistoryIndex.value] = prev;
        list.push(cur);
        _navHistory.value = list;
        _navHistoryIndex.value = list.length - 1;
    }

    /** 还原到某个位置：先退到公共前缀深度，再沿目标层逐层重进（引用层要等定义载入） */
    async function restoreLocation(target: NavViewSnapshot): Promise<boolean> {
        if (!target) return false;
        _restoringNav = true;
        try {
            const want = target.layers || [];
            let common = 0;
            while (common < _layers.value.length && common < want.length
                && _layers.value[common].kind === want[common].kind
                && _layers.value[common].id === want[common].id) common++;
            let guard = 32;
            while (_layers.value.length > common && guard-- > 0) {
                const beforeLen = _layers.value.length;
                exitSubgraphFromEvent();
                if (_layers.value.length >= beforeLen) break;
            }
            for (let i = common; i < want.length; i++) {
                const step = want[i];
                if (step.kind === 'ref') {
                    await Promise.resolve(enterSubgraphFromEvent({ uuid: step.id, name: step.name }));
                    await nextTick();
                } else {
                    const container = (nodes.value || []).find((n: any) => String(n?.id) === String(step.id));
                    const detail = container ? subgraphEnterDetail(container) : null;
                    if (!detail) {
                        setStatus('回不到「' + step.name + '」：这一层里已经没有那颗容器了', 'warn');
                        return false;
                    }
                    enterSubgraphFromEvent(detail);
                }
                if (_layers.value.length !== i + 1) {
                    setStatus('回不到「' + step.name + '」：这一层没能载入', 'warn');
                    return false;
                }
            }
            const now = snapshotView();
            if (navSig(now) !== navSig(target)) {
                setStatus('没能回到目标位置', 'warn');
                return false;
            }
            restoreViewportOf(target.viewport || null);
            return true;
        } finally {
            _restoringNav = false;
        }
    }

    /** Alt+←：回到上一个网络位置（像浏览器后退） */
    async function navHistoryBack(): Promise<boolean> {
        if (_navBusy) return false;
        if (_navHistoryIndex.value <= 0) { setStatus('已经是第一个网络位置（没有更早的）', 'warn'); return false; }
        _navBusy = true;
        try {
            const curIndex = _navHistoryIndex.value;
            const target = _navHistory.value[curIndex - 1];
            const here = snapshotView();
            const list = [..._navHistory.value];
            list[curIndex] = here;
            _navHistory.value = list;
            const ok = await restoreLocation(target);
            if (!ok) return false;
            _navHistoryIndex.value = curIndex - 1;
            _quickView = here;
            setStatus('网络位置：后退（Alt+→ 可前进）', 'info');
            return true;
        } finally { _navBusy = false; }
    }

    /** Alt+→：前进到下一个网络位置 */
    async function navHistoryForward(): Promise<boolean> {
        if (_navBusy) return false;
        if (_navHistoryIndex.value < 0 || _navHistoryIndex.value >= _navHistory.value.length - 1) {
            setStatus('已经是最后一个网络位置（没有更新的）', 'warn');
            return false;
        }
        _navBusy = true;
        try {
            const curIndex = _navHistoryIndex.value;
            const target = _navHistory.value[curIndex + 1];
            const here = snapshotView();
            const list = [..._navHistory.value];
            list[curIndex] = here;
            _navHistory.value = list;
            const ok = await restoreLocation(target);
            if (!ok) return false;
            _navHistoryIndex.value = curIndex + 1;
            _quickView = here;
            setStatus('网络位置：前进（Alt+← 可后退）', 'info');
            return true;
        } finally { _navBusy = false; }
    }

    /** `（反引号）：在「当前视图」与「上一个视图」之间来回切（Houdini Quick marks） */
    async function navQuickView(): Promise<boolean> {
        if (_navBusy) return false;
        if (!_quickView) { setStatus('还没有上一个视图（先进入或退出一次网络，或按 ` 前先在别的网络看一眼）', 'warn'); return false; }
        _navBusy = true;
        try {
            const here = snapshotView();
            const target = _quickView;
            _quickView = here;
            const ok = await restoreLocation(target);
            if (!ok) { _quickView = target; return false; }
            setStatus('已切回上一个视图（再按 ` 切回去）', 'info');
            return true;
        } finally { _navBusy = false; }
    }

    async function loadSubgraph(uuid: string, name?: string) {
        // 蓝图型子图没有实例接口段可接管 —— 不把上一颗容器的编辑上下文清掉，内部那一格
        // 就会带着「被谁接管」的旧读数（栈退到蓝图层时最容易出现）。
        nav.beginContainerEdit(null);
        try {
            const defs = await loadBlueprintDefs();
            // 旧写法直接读 `defs[uuid].nodes` —— 而 save 那条口存进去的是带 `{definition:{…}}`
            // 壳的那一份，sync 存的又是没壳的那一份，于是无论谁写这条读法都有一半时候读出空屏。
            // 现在共读 findBlueprintDef 那一处（按 id 或名字，认两种形状）。
            const bp = findBlueprintDef(defs.defs || {}, uuid);
            if (!bp) { setStatus('未找到这份蓝图: ' + uuid + '（按 id 与名字都查过）', 'error'); return; }
            const bpNodes = bp.nodes || [];
            const bpEdges = bp.links || [];
            batchUpdate(() => {
                nodes.value = JSON.parse(JSON.stringify(bpNodes));
                edges.value = JSON.parse(JSON.stringify(bpEdges));
                workflowName.value = bp.display_name || bp.name || name || '子图';
            });
            // 这一层的分组矩形跟着这一层走（①）：定义里没有就是「这一层没有组」，
            // 不是「继续显示上一层那几块」—— 那是他实拍里那四块空框的来路。
            swapGroups((bp as { groups?: unknown }).groups ?? []);
            logger.info('CanvasPanel', `已进入子图 ${bp.name || uuid} (${bpNodes.length} 节点)`);
            setStatus('已进入子图: ' + (bp.name || uuid) + ' (' + bpNodes.length + ' 节点)', 'success');
        } catch (e: any) {
            logger.error('[CanvasPanel] 加载子图失败:', uuid, e);
            setStatus('加载子图失败: ' + (e.message || e), 'error');
        }
    }

    function restoreTop() {
        resetModuleMode();
        const snap = _topSnapshot;
        _layers.value = [];
        nav.beginContainerEdit(null);
        if (snap) {
            batchUpdate(() => {
                nodes.value = snap.nodes;
                edges.value = snap.edges;
                workflowName.value = snap.name;
            });
            swapGroups(snap.groups);
            _topSnapshot = null;
            // 外层那屏的缩放/平移原样恢复：不然屏上还留着里层的视口，外层节点看着像「飞到特别远」
            restoreViewportOf(snap.viewport);
        }
    }

    /** 栈顶那一层（不管它是实例还是引用）—— 退出与写回都只认它 */
    function topLayer(): SubgraphLayer | null {
        return _layers.value[_layers.value.length - 1] || null;
    }

    /**
     * 栈顶那层是**实例子图**时给出它的编辑上下文（接口段住在它的 `data.subgraph` 里）。
     *
     * 刻意只在**栈顶**找，不往下翻：翻下去就会把"我正在引用层里"的接口编辑写到**上一级**
     * 的容器上（那是两层的编辑互相污染）。找不到就交 null，调用方必须出声（见 requireContainer）。
     */
    function currentContainer(): { containerNode: any; sub: any; outerEdges: any[]; layer: SubgraphLayer } | null {
        const entry = topLayer();
        if (!entry || entry.kind !== 'instance') return null;
        const sub = entry.containerNode?.data?.subgraph;
        if (!sub) return null;
        return { containerNode: entry.containerNode, sub, outerEdges: Array.isArray(entry.outerEdges) ? entry.outerEdges : [], layer: entry };
    }

    /**
     * 「这一层没有接口段落点」时该说的那句 —— §1.6：说不通的事当场说，不静默吞掉。
     *
     * 旧写法在这四条口上都是 `return {handled:false}` / `return false`，而调用方
     * （CanvasPanel 的 onConnect）对接口块那一路**无论如何都会 return** —— 于是"没落点"
     * 变成"连上去什么都没有、也没有一个字"。用户在嵌套里遇到的就是这个形状：
     * 线拖上去、松手、没反应、也没有提示，看起来就是"连不上"。
     */
    function noContainerReason(): string {
        const entry = topLayer();
        if (!entry) return '这一屏不是子图视图，接口段没有落点（先双击进入一颗容器）';
        if (entry.kind !== 'instance') {
            return `「${entry.name}」这一层是蓝图定义视图，没有本页实例容器 —— 接口段改不了；要改共享定义请退出后右键「解锁这份蓝图」`;
        }
        return `「${entry.name}」这一层的容器内容还没载入，接口段暂时没有落点`;
    }

    /**
     * 把一层的编辑写回它自己的落点（：**任何层都只有这一个写口**）。
     * 实例层 → 那颗容器的 `data.subgraph`；引用层 → 那份共享定义。
     */
    function commitLayerEdit(entry: SubgraphLayer | null | undefined) {
        if (!entry) return false;
        if (entry.kind === 'ref') return commitRefLayerEdit(entry);
        return commitInstanceEdit(entry);
    }

    /**
     * 引用层（内容来自共享定义、不在本页）的写回。
     *
     * 为什么必须真有这一段：`enterSubgraphFromEvent` 里"按 uuid 进入"那条分支以前**只**
     * push 面包屑、不 push 实例栈，于是它那一层的编辑既没有写回、也不在任何一份数据里，
     * 退出即消失。那一支现在是一等的层（`kind:'ref'`），落点就是那份定义 ——
     * 与实例层同一个契约（`definitionFromContainer` 一处产出形状），不另拼一份。
     */
    function commitRefLayerEdit(entry: SubgraphLayer): boolean {
        const content = stripInterfaceView(nodes.value, edges.value);
        const def = definitionFromContainer(
            {
                data: {
                    blueprintId: entry.id,
                    blueprintName: entry.name,
                    subgraph: {
                        name: entry.name,
                        nodes: JSON.parse(JSON.stringify(content.nodes)),
                        links: JSON.parse(JSON.stringify(content.edges)),
                        groups: JSON.parse(JSON.stringify(typeof readGroups === 'function' ? readGroups() : [])),
                    },
                },
            },
            entry.id,
        );
        if (!def) { setStatus('这一层没有可写回的内容，蓝图没动', 'warn'); return false }
        // HDA 1:1：退出这一层不再写库 —— 改动进会话内存定义并标未保存；
        // 在实例上右键 Save Node Type 才落库，Match Current Definition 丢弃。
        putSessionBlueprint(entry.id, def, { dirty: true });
        setStatus('改动已记入会话内存定义（未保存）—— 在实例上右键 Save Node Type 写进蓝图库', 'info');
        return true;
    }

    /**
     * 用接口段重算两块代理节点与派生线，并**保留当前屏上的内容段**（用户可能刚拖了位置、
     * 改了参数，还没到写回那一刻）。所以这里读的是「现在画布上减去派生件」，不是文档里的旧内容。
     */
    function refreshInterfaceView() {
        const ctx = currentContainer();
        if (!ctx) return;
        const content = stripInterfaceView(nodes.value, edges.value);
        const cid = String(ctx.containerNode.id);
        const driven = drivenInputIds(ctx.sub.inputs, ctx.outerEdges, cid);
        // 输出侧的「外面真在取走」与输入侧是镜像判据（drivenOutputIds 一处），块上要不要
        // 摆那一行、断线后要不要撤掉这一格，两边吃的都必须是同一个答案。
        const drivenOut = drivenOutputIds(ctx.sub.outputs, ctx.outerEdges, cid);
        const view = buildInterfaceView(
            { inputs: ctx.sub.inputs, outputs: ctx.sub.outputs, nodes: content.nodes },
            {
                getHandleIds: (n: unknown) => collectNodeHandleIds(n, getNodeDef) as Set<string>,
                driven, drivenOut,
                // 改名口注给两块边界（④）：组件只调它，接口段仍由这里一处写
                rename: onInterfaceRename,
                // 换序口注给两块边界：同上，顺序只由 moveInterfacePort 一处改
                reorder: onInterfaceReorder,
            },
        );
        batchUpdate(() => {
            nodes.value = [...content.nodes, ...view.nodes];
            edges.value = [...content.edges, ...view.edges];
        });
        /**
         * 换完视图请宿主重测这几颗的把手坐标（，判据见 SubgraphNavDeps.remeasure 的头注）。
         * nextTick 是必须的：DOM 上新的 `left` 还没落下去就重测，量到的还是上一版的坐标。
         */
        void nextTick(() => remeasure?.(remeasureIdsOf(cid, view)));
    }

    // 实例容器: 载入实例子图 (data.subgraph) 为画布节点/连线 (不入蓝图库)
    function loadInstanceSubgraph(sub: any, name?: string, outerEdges?: any[]) {
        const subNodes = Array.isArray(sub?.nodes) ? sub.nodes : [];
        // links 为内部连线真源, 兼容已有 edges 字段; 无则为空
        let subEdges = Array.isArray(sub?.edges) ? sub.edges : [];
        if (!subEdges.length && Array.isArray(sub?.links)) {
            subEdges = sub.links.map((lk: any, i: number) => ({
                id: 'e_' + (lk.id != null ? lk.id : i),
                source: lk.source, target: lk.target,
                sourceHandle: lk.sourceHandle, targetHandle: lk.targetHandle,
            }));
        }
        batchUpdate(() => {
            nodes.value = JSON.parse(JSON.stringify(subNodes));
            edges.value = JSON.parse(JSON.stringify(subEdges));
            workflowName.value = name || sub?.name || '子图';
        });
        // 这一层自己的分组矩形（①）：没有就是「这一层没有组」，绝不继续画外面那几块
        swapGroups(Array.isArray(sub?.groups) ? sub.groups : []);
        // 进去那一刻就把外部供值的快照交给 store（内部那一格的接管态读它），
        // 再把连入/连出两块与派生线铺上屏。outerEdges 缺省按「没有外部连线」处理而不是猜。
        nav.beginContainerEdit({
            containerId: String(sub?.__containerId || ''),
            containerName: String(name || sub?.name || '子图'),
            inputs: Array.isArray(sub?.inputs) ? sub.inputs : [],
            outerEdges: Array.isArray(outerEdges) ? outerEdges : [],
        });
        refreshInterfaceView();
        logger.info('CanvasPanel', `已进入实例子图 ${name || '子图'} (${subNodes.length} 节点)`);
        setStatus('已进入子图: ' + (name || '子图') + ' (' + subNodes.length + ' 节点)', 'success');
    }

    /**
     * 锁定的蓝图引用上，结构编辑**当场拒**（，判据与那句拒因都在 subgraph-interface 一处）。
     *
     * 为什么在这里拦而不是只在退出时出声：退出那一句是状态条里扫过的一行字，而他刚连完的线
     * 在屏上看着是好的 —— 下一次刷新才发现全没了（实拍那句「保存后刷新，线又断掉了，
     * 外面的接口只剩一个」）。动手那一刻说不通的事，就该在动手那一刻拒掉并给出路（§1.6）。
     * 读的是**壳上那份 live 数据**（不是进层时克隆的 entry.blueprintLocked）：
     * 他在外面右键解锁过再进来，就该能改 —— 按快照判会把已经解锁的人继续拦在外面。
     */
    function lockedRefBlock(ctx: { containerNode: any }): string | null {
        return isLockedBlueprintRef(ctx?.containerNode, isBlueprintRef) ? LOCKED_REF_EDIT_HINT : null;
    }

    // 把当前子图编辑视图(内容段)写回容器节点 data.subgraph, 保留接口段(含提升端口)
    function commitInstanceEdit(entry: any) {
        if (!entry || !entry.containerNode || !entry.containerNode.data) return false;
        // 接口段读**活的**那份（下钻里拉线改的就是它）；entry.subgraph 是进去那一刻的克隆，
        // 拿它写回会把这一轮的提升/落点全部丢掉。克隆只用来兜 id/name/version。
        const seeded = entry.subgraph || {};
        const sub = entry.containerNode.data.subgraph || seeded;
        const beforeSig = contentSigOfDef(sub);
        // 派生件绝不进文档：代理节点与它们的线是为这块屏算出来的，写进去就成了第二份接口真相。
        // 多层：这一层的内容段有两种读法 —— 正站在这一层 ⇒ 屏上那份；已经进到更深处 ⇒
        // 进去那一刻留在条目上的**那一屏**（更深处写回的就是这批对象本身，所以读它就读到了
        // 最新值 —— 它是同一批活对象，不是快照）。少了这一支，从第三层按保存就会把
        // 第二层刚收到的改动当没发生。
        const from = entry.view || { nodes: nodes.value, edges: edges.value };
        const content = stripInterfaceView(from.nodes, from.edges);
        const groupsOf = entry.view
            ? (Array.isArray(entry.view.groups) ? entry.view.groups : [])
            : (typeof readGroups === 'function' ? readGroups() : []);
        const view = {
            subgraph: {
                ...sub,
                id: sub.id ?? seeded.id,
                name: sub.name ?? seeded.name,
                version: sub.version || seeded.version || 1,
                inputs: Array.isArray(sub.inputs) ? JSON.parse(JSON.stringify(sub.inputs)) : [],
                outputs: Array.isArray(sub.outputs) ? JSON.parse(JSON.stringify(sub.outputs)) : [],
                nodes: JSON.parse(JSON.stringify(content.nodes)),
                links: JSON.parse(JSON.stringify(content.edges)),
                // 这一层打过的组也写回这一层（①）。没这一行就是「在里面打了组、
                // 退出重进，框没了」—— 与外面那几块空框是同一条病的两面。
                groups: JSON.parse(JSON.stringify(groupsOf)),
            },
        };
        const r = commitContainerView(entry.containerNode.data, view);
        if (!r.saved) {
            logger.warn('CanvasPanel', '实例子图写回被拒:', r.reason);
            setStatus('子图写回失败: ' + (r.reason || ''), 'warn');
            return false;
        }
        logger.info('CanvasPanel', '实例子图编辑已写回容器节点 (接口段保留, 内容段更新, 派生件已剥)');
        // 蓝图引用的那份内容**不落页面文档**（文档里只有 blueprintId，见 blueprint-ref 头注 ②）。
        // HDA 1:1：退出子图层不写库 —— 解锁态改动进会话内存定义并标未保存（退出不清 dirty）；
        // 锁定态哪儿都不去并当场说出来。落库唯一入口 = Save Node Type。
        if (entry.blueprintId) stageBlueprintEdit(entry, view.subgraph, beforeSig);
        return true;
    }

    /** 节点里不属于内容段的运行时字段（选中 / 拖拽 / 尺寸 / 量出来的 handleBounds / vue-flow 包进去的
     *  事件表等）：签指纹前只留「文档真正存得下的那几格」（与 projectGraphForStore 同一口径）。
     *  否则锁定蓝图里点一下节点（改的只是 selected）或 vue-flow 刷新了 handleBounds，都会被判成
     *  「内容变了」→ 每次选中都弹「这份蓝图引用是锁定的…刚才的改动没有落到任何地方」的假告警。 */
    function contentNodeForSig(n: any): any {
        if (!n || typeof n !== 'object') return n;
        return { id: n.id, type: n.type, position: n.position ? { x: n.position.x, y: n.position.y } : undefined, data: n.data };
    }

    /** 边同理：只留文档字段（选中/悬停/动画这些屏上状态不算改动）。 */
    function contentEdgeForSig(e: any): any {
        if (!e || typeof e !== 'object') return e;
        return {
            id: e.id, source: e.source, target: e.target,
            sourceHandle: e.sourceHandle || null, targetHandle: e.targetHandle || null,
            ...(e.data !== undefined ? { data: e.data } : {}),
        };
    }

    /** 内容段指纹（判「这次退出有没有真改动」：没改就不该把引用标成未保存）。 */
    function contentSigOfDef(sub: any): string {
        const o = (sub && typeof sub === 'object') ? sub : {};
        const links = Array.isArray(o.links) ? o.links : (Array.isArray(o.edges) ? o.edges : []);
        return JSON.stringify({
            inputs: Array.isArray(o.inputs) ? o.inputs : [],
            outputs: Array.isArray(o.outputs) ? o.outputs : [],
            nodes: (Array.isArray(o.nodes) ? o.nodes : []).map(contentNodeForSig),
            links: links.map(contentEdgeForSig),
            groups: Array.isArray(o.groups) ? o.groups : [],
        });
    }

    /** 取当前会话里同 blueprintId 的所有容器节点（顶层快照 + 当前屏 + 各层面包屑容器）。 */
    function canvasNodesForSync(): any[] {
        const out: any[] = [];
        const seen = new Set<unknown>();
        const push = (n: any) => { if (n && typeof n === 'object' && !seen.has(n)) { seen.add(n); out.push(n); } };
        for (const n of (_topSnapshot?.nodes || [])) push(n);
        for (const n of (nodes.value || [])) push(n);
        for (const layer of (_layers.value || [])) {
            push(layer?.containerNode);
            for (const n of (layer?.view?.nodes || [])) push(n);
        }
        return out;
    }

    /**
     * HDA 1:1：退出子图层时处理蓝图引用的改动。
     * - 锁定：哪儿都不去，当场说清（原样写进 data.subgraph 会被存盘剥掉）；
     * - 解锁且内容有变：写进**会话内存定义**并标未保存（bpDirty），同步同 blueprintId 的引用；
     * - 不调用后端：落库唯一入口是 Save Node Type。
     */
    function stageBlueprintEdit(entry: any, sub: Record<string, unknown>, beforeSig: string) {
        const data = entry.containerNode?.data;
        if (!data) return;
        // 「没改」要先于「锁没锁」判：屏上演生出的这次写回只是顺手做的（例如点一下节点改的只是
        // selected），内容指纹一字未变就不该弹「刚才的改动没有落到任何地方」的假告警。
        if (contentSigOfDef(sub) === beforeSig) return;
        if (data.locked === true) {
            setStatus(
                `这份蓝图引用是锁定的（「${entry.blueprintName || entry.blueprintId}」）：刚才的改动没有落到任何地方 —— 要改共享定义请先右键「Allow Editing of Contents（允许编辑内容）」，只想改本页就选「解包成本页实例」`,
                'warn',
            );
            return;
        }
        const id = String(entry.blueprintId || data.blueprintId || '');
        if (!id) return;
        const def = definitionFromContainer({ data: { ...data, subgraph: sub } }, id);
        if (!def) { setStatus('这一层里没有可回写的蓝图内容，蓝图没动', 'warn'); return }
        const stored = putSessionBlueprint(id, def, { dirty: true });
        markBlueprintDirty(data);
        // 同会话同 blueprintId 的其他引用：内容即时同步（含本页多颗引用与别的页签里的内存副本）
        for (const n of canvasNodesForSync()) {
            const nd = n?.data;
            if (!nd || String(nd.blueprintId || '') !== id) continue;
            nd.subgraph = JSON.parse(JSON.stringify(stored));
            nd.inputs = JSON.parse(JSON.stringify(Array.isArray(stored.inputs) ? stored.inputs : []));
            nd.outputs = JSON.parse(JSON.stringify(Array.isArray(stored.outputs) ? stored.outputs : []));
            if (nd.bpVersion === undefined) nd.bpVersion = Number(stored.version) || 1;
            if (nd.locked === false) markBlueprintDirty(nd);
        }
        markBlueprintDirty(data);
        setStatus(`改动已记入会话内存定义（未保存）—— 右键 Save Node Type（保存节点类型）才写进蓝图库，Match Current Definition 可丢弃`, 'info');
    }

    /**
     * 接口段改完，把壳上那份端口清单一起换掉（**输入与输出两侧都要**）。
     * 旧写法只同步了 `data.inputs` —— 于是在里面长出一个新输出、退出这一层，外壳上没有那根把手：
     * 内容段里记着这一格（commitInstanceEdit 读的是 sub.outputs），壳上却没有落点，
     * 外面想接它只能去连节点中心（「端点穿节点中心」那一族的接口版）。
     */
    function syncShellPorts(containerNode: any, r: { inputs: unknown[]; outputs: unknown[] }) {
        if (!containerNode?.data) return;
        containerNode.data.inputs = r.inputs as never;
        containerNode.data.outputs = r.outputs as never;
    }

    /**
     * 外部真实连进这颗 HDA 的把手 = 它的接口输入口：补进接口段并绑到内部首原子输入插座。
     * 这样里面才铺得出 `Sub-Network Input #N`，外面与里面的口数说的是同一件事（不硬造空口）。
     */
    function materializeWiredInputs(containerNode: any, outerEdges: any[]) {
        const sub = containerNode?.data?.subgraph;
        if (!sub || !isNetworkLayerSubgraph(sub)) return;
        if (!Array.isArray(sub.inputs)) sub.inputs = [];
        const inputs = sub.inputs as any[];
        const cid = String(containerNode.id ?? '');
        let target: { nodeId: string; handle: string } | null = null;
        for (const n of (Array.isArray(sub.nodes) ? sub.nodes : [])) {
            const ids = collectNodeHandleIds(n, getNodeDef) as Set<string>;
            const def = getNodeDef(n?.type);
            const first = ids.size ? Array.from(ids)[0] : (def ? '' : 'type:INPUT:STRING');
            if (first) { target = { nodeId: String(n?.id ?? ''), handle: first }; break; }
        }
        let changed = false;
        for (const e of outerEdges || []) {
            if (!e || String(e.target ?? '') !== cid) continue;
            const hid = String(e.targetHandle ?? '');
            if (!hid) continue;
            if (inputs.some((p) => p && (String(p.id ?? '') === hid || portHandleId(p.name || p.id, p.type || 'STRING') === hid))) continue;
            const name = handlePortNameOf(hid) || parsePortName(hid) || hid;
            const port: Record<string, unknown> = { id: hid, name, label: name, type: handlePortTypeOf(hid) };
            if (target) port.from = { ...target };
            inputs.push(port);
            changed = true;
        }
        if (changed) syncShellPorts(containerNode, { inputs, outputs: Array.isArray(sub.outputs) ? sub.outputs : [] });
    }

    /**
     * : 里格拉一根线接到「连入 / 连出」块上 = 编辑接口段。
     * 返回值交回 CanvasPanel 决定这条边要不要进内容段（接口线不进，内部线照常进）。
     * : 落在块尾那颗空槽上 = 长出一格（判据与命名都在 applyInterfaceConnect 里，一处）。
     */
    function onInterfaceConnect(params: any): { handled: boolean; note?: string; reason?: string } {
        const ctx = currentContainer();
        if (!ctx) {
            // 「碰到接口块」那一路无论如何都会 return ⇒ 线拖上去、松手、什么都没有、也没字。
            const reason = noContainerReason();
            setStatus(reason, 'warn');
            return { handled: true, reason };
        }
        const touch = isInterfaceNodeId(params?.source) || isInterfaceNodeId(params?.target);
        if (!touch) return { handled: false };
        const blocked = lockedRefBlock(ctx);
        if (blocked) {
            // handled:true 是必须的：这条线归接口口管，交回 false 就会被当普通内部连线塞进内容段
            // —— 那正是要防的"没人执行的边"那一族（本文件头注第②条）。
            setStatus(blocked, 'warn');
            refreshInterfaceView();
            return { handled: true, reason: blocked };
        }
        /**
         * 「内部那份节点清单」必须交**现在屏上那一份**，不是文档里的 `ctx.sub.nodes`
         * （2026-10-06 ，用户实拍：「在子图里面拉一个图片进去，连上去它自己又断了」）。
         * 差在哪：往子图里新拖一颗节点只落在屏上（`useDragAndKeys` 推的是 `nodes.value`），
         * 要到退出/保存那一刻才由 `commitInstanceEdit` 写回 `sub.nodes`。旧写法把旧那一份交给
         * `applyInterfaceConnect` ⇒ 新节点在它眼里"不存在" ⇒ `changed:false, 内部目标节点不在了`
         * ⇒ 这里setStatus('这一格没接上…') 并 refreshInterfaceView() —— 那一次刷新顺手把用户
         * 刚放下的那根线擦了，界面上就是"连上又自动断"。
         * 本文件上面 `refreshInterfaceView` 的头注早就写了同一条规矩（「这里读的是现在画布上减去
         * 派生件，不是文档里的旧内容」），两处以前一条守一条没守，就是两份口径。
         */
        const liveInner = stripInterfaceView(nodes.value, edges.value).nodes;
        const r = applyInterfaceConnect(ctx.sub, params, {
          innerNodes: liveInner,
          // 插座按**浏览器画的那一份**认（与 vue-flow 的 handleBounds 同源），字段按规格认。
          // 少注一个参数就会退回旧判据（"看用户填过没有"），那正是他实拍里那枚「断了」的成因。
          // 字段那一份问的是「填不填得动」而不是「契约里有没有这一格」—— 复刻族的控件格
          // 同时是进口，只看"有没有"会把 IMAGE 那种纯数据口也当参数摆到壳上（那句假控件）。
          // 定义表还没装载时把手集合是**空**而不是"没有" —— 那时不许把"我没查到"说成"它没有把手"
          // 而拒掉这根线（`buildInterfaceView` 里 `handles.size` 那一道同口径守卫就是为这件事写的）。
          socketOf: (n: unknown, handleId: string) => {
            const ids = collectNodeHandleIds(n, getNodeDef) as Set<string>;
            return ids.size ? ids.has(handleId) : true;
          },
          widgetOf: (nodeType: unknown, key: string) => !!key && isFillableWidgetSpec(readWidgetSpec(nodeType, key)),
        });
        if (!r.changed) {
            setStatus('这一格没接上: ' + r.reason, 'warn');
            refreshInterfaceView();
            return { handled: true, reason: r.reason };
        }
        ctx.sub.inputs = r.inputs;
        ctx.sub.outputs = r.outputs;
        // 壳上的 handle 清单与接口段保持同引用（与浮窗「暴露参数」那条既有口径一致）
        syncShellPorts(ctx.containerNode, r);
        refreshInterfaceView();
        setStatus(r.note || '接口已更新', 'success');
        return { handled: true, note: r.note };
    }

    /** 拆掉一条接口线 = 撤销这一格的接管/落点（判据仍走 subgraph-interface 那一份） */
    function onInterfaceDisconnect(edge: any): boolean {
        if (!edge) return false;
        if (!isInterfaceNodeId(edge.source) && !isInterfaceNodeId(edge.target)) return false;
        const ctx = currentContainer();
        if (!ctx) {
            // 同上：这条线归接口口管（回 true 才不会让调用方去删内容段那条线），但必须出声
            setStatus(noContainerReason(), 'warn');
            return true;
        }
        const blocked = lockedRefBlock(ctx);
        if (blocked) {
            // 同样回 true：这条线归接口口管。交回 false 会让调用方去删**内容段**那条线（拆不动还删了东西）。
            setStatus(blocked, 'warn');
            refreshInterfaceView();
            return true;
        }
        const cid = String(ctx.containerNode.id);
        // 断完之后「另一头还有没有线」由同一批判据回答（输入侧 drivenInputIds、输出侧它的镜像），
        // 两头都没有的那一格会被撤掉 —— 这就是他说的「断掉之后那个接口应该减少」。
        const r = applyInterfaceDisconnect(ctx.sub, edge, {
            drivenIn: drivenInputIds(ctx.sub.inputs, ctx.outerEdges, cid),
            drivenOut: drivenOutputIds(ctx.sub.outputs, ctx.outerEdges, cid),
        });
        ctx.sub.inputs = r.inputs;
        ctx.sub.outputs = r.outputs;
        syncShellPorts(ctx.containerNode, r);
        refreshInterfaceView();
        setStatus(r.note || '接口已更新', 'info');
        return true;
    }

    /**
     * 改一格的显示名（④，用户：「每个接口其实是可以改名的…双击接口的名字就可以进行重命名」）。
     * 写只走 renameInterfacePort 那一处（只写 alias、绝不动 id），这里负责的是它周围那三件事：
     * 把壳上的端口清单一起换掉、重画这块屏、把结果那句话出声 —— 三件少一件就是「改了但说不出」。
     */
    function onInterfaceRename(dir: 'in' | 'out', portId: string, name: string) {
        const ctx = currentContainer();
        if (!ctx) {
            // 组件的改名入口只在注进了 rename 时才出现，所以走到这里 = 层换了但组件还挂着旧口。
            // 仍然必须出声：用户按了回车，界面一个字不说，读起来就是"改了没生效"。
            const reason = noContainerReason();
            setStatus(reason, 'warn');
            return { ok: false, inputs: [], outputs: [], note: '', reason };
        }
        const blocked = lockedRefBlock(ctx);
        if (blocked) { setStatus(blocked, 'warn'); return { ok: false, inputs: ctx.sub.inputs || [], outputs: ctx.sub.outputs || [], note: '', reason: blocked } }
        const r = renameInterfacePort(ctx.sub, dir, portId, name);
        if (!r.ok) {
            setStatus('名字没改: ' + (r.reason || ''), 'warn');
            return r;
        }
        ctx.sub.inputs = r.inputs;
        ctx.sub.outputs = r.outputs;
        syncShellPorts(ctx.containerNode, r);
        refreshInterfaceView();
        setStatus(r.note || '接口名已更新', 'success');
        return r;
    }

    /**
     * 拖一格换序（，用户：「参考一下工作流顶部的那个工作流，同样是可以重命名、可以拖动位置的」）。
     * 顺序住在接口段数组里 ⇒ 块上的名字、它下面那颗圆点、壳上顶边那一排点**天然一起跟着走**
     * （三处都按同一个数组摆，没有第二份"谁同步谁"）。id 一字不动，所以外部的线不会失配。
     */
    function onInterfaceReorder(dir: 'in' | 'out', portId: string, beforeId = '') {
        const ctx = currentContainer();
        if (!ctx) {
            const reason = noContainerReason();
            setStatus(reason, 'warn');
            return { ok: false, inputs: [], outputs: [], note: '', reason };
        }
        const blocked = lockedRefBlock(ctx);
        if (blocked) { setStatus(blocked, 'warn'); return { ok: false, inputs: ctx.sub.inputs || [], outputs: ctx.sub.outputs || [], note: '', reason: blocked } }
        const r = moveInterfacePort(ctx.sub, dir, portId, beforeId);
        if (!r.ok) {
            setStatus('顺序没变: ' + (r.reason || ''), 'warn');
            return r;
        }
        ctx.sub.inputs = r.inputs;
        ctx.sub.outputs = r.outputs;
        syncShellPorts(ctx.containerNode, r);
        refreshInterfaceView();
        setStatus(r.note || '接口顺序已更新', 'info');
        return r;
    }

    /**
     * 在下钻里直接摆一块新的 `Sub-Network Input / Output #N` 伪节点（Houdini 21 式：
     * 伪节点是网络里一个独立对象，先摆出来，再把它连到内部节点的插座上）。
     * 写口只有 `addInterfacePort` 一处；这里负责壳体端口同步、重画与出声，与改名/换序同一条路。
     */
    function onInterfaceAdd(dir: 'in' | 'out') {
        const ctx = currentContainer();
        if (!ctx) {
            const reason = noContainerReason();
            setStatus(reason, 'warn');
            return { ok: false, inputs: [], outputs: [], note: '', reason };
        }
        // 右键「新增接口」是用户明确要做的一件事：锁定的蓝图引用若在这里被拒，屏上不会多出任何东西
        // （用户实拍「好像无效，没有真实出来」）。按 Houdini 的流程（先 Allow Editing of Contents 再编辑），
        // 这一步先替用户解锁（只进会话内存定义，退出后要 Save Node Type 才落库），再把新伪节点摆出来。
        const blocked = lockedRefBlock(ctx);
        let unlockedNote = '';
        if (blocked) {
            allowEditingData(ctx.containerNode.data);
            unlockedNote = ' · 蓝图原为锁定，已解锁并记入会话内存定义';
        }
        const r = addInterfacePort(ctx.sub, dir);
        if (!r.ok) {
            setStatus(r.reason || '没能新增接口', 'warn');
            return r;
        }
        ctx.sub.inputs = r.inputs;
        ctx.sub.outputs = r.outputs;
        syncShellPorts(ctx.containerNode, r);
        refreshInterfaceView();
        setStatus((r.note || '已新增接口') + unlockedNote, 'success');
        return r;
    }

    function enterSubgraphFromEvent(detail: any): void | Promise<void> {
        if (!detail || typeof detail !== 'object') return;
        syncModuleStack();
        const prevView = snapshotView();
        const sub = detail.subgraph;
        const name = detail.name || '子图';
        if (!_topSnapshot) {
            _topSnapshot = {
                nodes: JSON.parse(JSON.stringify(nodes.value)),
                edges: JSON.parse(JSON.stringify(edges.value)),
                name: workflowName.value,
                groups: JSON.parse(JSON.stringify(typeof readGroups === 'function' ? readGroups() : [])),
                page: currentPageKey(),
                viewport: currentViewport(),
            };
        }
        // 进入更深一层之前，把「上一级这一屏」留在**上一级那个条目**上：退出时要回来的
        // 就是这一屏（含刚才在更深处写回的那些值），而不是进去那一刻的克隆。
        // 任何一层都一样（实例层与引用层共用这一段）—— 层数在这件事上没有分支。
        const prev = topLayer();
        if (prev) {
            prev.view = {
                nodes: nodes.value,
                edges: edges.value,
                groups: JSON.parse(JSON.stringify(typeof readGroups === 'function' ? readGroups() : [])),
            };
            prev.viewport = currentViewport();
        }
        if (sub) {
            // 实例型下钻: 记录容器节点引用, 返回时写回节点实例子图。
            // 写回落点**按层找**：
            // · 第一层 ⇒ 只认顶层快照里那一份。那条判据一字未松：屏上的对象与
            // `_topSnapshot` 里的是两份克隆，认屏上那份就会把这一轮的编辑写进一个
            // **不在待保存图里**的对象（改了却没保存上）。
            // · 再往里 ⇒ 认「上一级此刻屏上那一批对象」。这批对象在进到更深一层之前被留在
            // 上一级的栈条目上（上面那行 `prev.view`），退出时重新灌回屏的就是这一批 ——
            // 所以往它们身上写的值会跟着上一级的 commit 一起被克隆进它自己的父级，
            // 一层层带到顶层那份图里。嵌套由此自然成立，不需要再加一份数据。
            const pool = prev ? nodes.value : _topSnapshot.nodes;
            const containerNode = pool.find((n: any) => String(n.id) === String(detail.nodeId));
            if (!containerNode) {
                // 找得到层而找不到人 = 这颗容器不在这张图上了（被删了、或图被换过）。
                // 这句要说得出下一步，而不是「未找到容器节点」那种听起来像数据坏了的话。
                setStatus('画布上没有这颗容器了（可能刚被删掉或换了图）—— 退出这一层再试', 'warn');
                // 上面刚把 `prev.view` 记上了，可这一层其实没进去 ⇒ 把这次记账退回去，
                // 否则上一级会带着一份"已经进过更深一层"的读数（`view` 非空 = 屏上不是它）
                if (prev) prev.view = null;
                return;
            }
            // 外面指进这颗容器的边（进去这一刻的快照）：内部那一格灰不灰就按它判。
            // 为什么要带着走：下钻后画布被内容替换，这些线在屏上看不见，
            // 没有它们就只能把「已被接管」猜成「可能没被接管」——那是界面在说假话。
            const outerEdges = (edges.value || []).filter((e: any) => String(e?.target ?? '') === String(detail.nodeId));
            materializeWiredInputs(containerNode, outerEdges);
            // 引用与实例从这一步起分得开 —— 层条目带着「这是哪份蓝图的引用、它锁没锁」，
            // 退出时那一句「改动去哪」就按这两个键决定（实例走 data.subgraph，引用走定义或拒绝）。
            // **面包屑与写回落点是同一个条目**，不再各 push 一份。
            _layers.value = [..._layers.value, {
                id: String(detail.nodeId),
                name,
                kind: 'instance',
                containerNode,
                subgraph: JSON.parse(JSON.stringify(sub)),
                outerEdges,
                blueprintId: String(detail.blueprintId || ''),
                blueprintName: String(detail.blueprintName || detail.name || ''),
                blueprintLocked: !!detail.blueprintLocked,
            }];
            // 接口段必须交**活引用**（容器节点 data.subgraph.inputs），不是刚克隆的那份 ——
            // 里格拉线写的是活的那份，store 里存克隆就永远停在进去那一刻。
            const live = { ...sub, __containerId: String(detail.nodeId) };
            live.inputs = containerNode.data?.subgraph?.inputs ?? sub.inputs ?? [];
            loadInstanceSubgraph(live, name, outerEdges);
            syncModuleStack();
            noteNavigation(prevView);
        } else if (detail.uuid) {
            // 直接进入一份蓝图定义（不是本页某颗容器的内容）—— 它同样是一层，只是落点不同。
            // 之前这条分支**只** push 面包屑、不 push 实例栈 ⇒ 两栈错位，而它那一层的
            // 编辑既没有写回也不在任何数据里（退出即消失）。现在它是 `kind:'ref'` 的一等层。
            _layers.value = [..._layers.value, { id: String(detail.uuid), name, kind: 'ref' }];
            noteNavigation(prevView);
            return loadSubgraph(detail.uuid, name);
        }
    }

    /**
     * : 「这张图现在该怎么存」—— 唯一出口。
     *
     * 为什么必须有这一颗：下钻是把画布的 nodes/edges **整块换成里面那几颗**。而画布有一条
     * watch 会把屏上的图回写进 ui-store（`CanvasPanel.projectGraphForStore`），ui-store 又是
     * 「未保存的星」、tab 快照与「保存」的读数源 —— 于是「双击进去看一眼」这一步本身就会让
     * 下一次保存把**整页**写成子图里那三颗（页面被删掉而界面一句话不说）。
     * 这颗函数把方向掰回来：在子图里 ⇒ 先把这一屏的内容写回那颗容器，再交回**顶层**那份图；
     * 不在子图里 ⇒ 交回 null，调用方按屏上的图走（行为一字不变）。
     *
     * 与 ComfyUI 的口径一致：在它里面那层按 Ctrl+S 存的也是整张工作流，不是当前那层。
     */
    function storableGraph(): { nodes: any[]; edges: any[]; name: string } | null {
        if (!_topSnapshot) return null;
        /**
         * 这份快照不属于当前这张图 ⇒ **不交出去**（实测事故：他在图 A 里下钻没出来，
         * 点了图 B 的 tab，页键先换成 B（`use-workflow-tabs.ts:312` 在 await 之前），
         * 而快照还是 A —— 于是 A 的节点配着 B 的边被存进 B 的桶，盘上出现自相矛盾的文档）。
         * 交回 null 的含义是"屏上那一份就是该存的那一份"，正是此时唯一诚实的答案：
         * 快照里那一页已经不是当前页了，它自己的 tab 快照在切走前由 `saveCurrentWf()` 收过。
         * 顺手把这份过期快照清掉 —— 留着它，下一次投影还会再撞一次这条。
         */
        if (_topSnapshot.page && _topSnapshot.page !== currentPageKey()) {
            logger.warn('[SubgraphNav] 顶层快照属于页 ' + _topSnapshot.page + '，当前页是 ' + currentPageKey()
                + ' —— 不按它存（换了图却没退出蓝图，按这份存会把两张图混成一张）');
            _topSnapshot = null;
            _layers.value = [];
            return null;
        }
        // 栈里每一层都要交回它自己的父级 ⇒ **由最深的一层往浅**逐层 commit：
        // 深层写的对象就住在浅层那一屏里，浅层的 commit 才能把它带走（反过来先浅后深，
        // 浅层克隆走的时候深层还没写，存盘就少最后一轮改动）。
        for (let i = _layers.value.length - 1; i >= 0; i--) commitLayerEdit(_layers.value[i]);
        return {
            nodes: _topSnapshot.nodes,
            edges: _topSnapshot.edges,
            name: _topSnapshot.name,
        };
    }

    /**
     * 换图之前把下钻视图整层退出（：用户实拍「进入蓝图内部忘记出来去点其他工作流直接报废了」）。
     *
     * 与 `exitSubgraphFromEvent()` 的区别：那一颗是面包屑的「上一层」，嵌套三层时要点三次；
     * 换图没有"上一层"可言 —— 要么完整回到这张图的顶层，要么这张图就不该被写。
     * 先逐层 commit 再 restore，所以在里面改的东西不会因为这一步而消失（它们落回那颗容器节点，
     * 而容器节点住在顶层快照里，正是切走前 `saveCurrentWf()` 要收的那一份）。
     */
    function resetSubgraphView() {
        resetModuleMode();
        if (!_topSnapshot && !_layers.value.length) return;
        for (let i = _layers.value.length - 1; i >= 0; i--) commitLayerEdit(_layers.value[i]);
        restoreTop();
        // 换图后旧页的位置历史/快速视图不能拿来还原（会回到另一张图的层）
        _navHistory.value = [];
        _navHistoryIndex.value = -1;
        _quickView = null;
    }

    function exitSubgraphFromEvent() {
        syncModuleStack();
        const prevView = snapshotView();
        const top = topLayer();
        if (!top) { restoreTop(); return }
        // 栈顶那一层先写回它自己的落点（实例 → 容器；引用 → 定义）。任何层都只有这一个写口。
        commitLayerEdit(top);
        const rest = _layers.value.slice(0, -1);
        _layers.value = rest;
        if (!rest.length) {
            const topVp = _topSnapshot?.viewport ?? null;
            restoreTop();
            noteNavigation(prevView, topVp);
            return;
        }
        const up = rest[rest.length - 1];
        if (up.kind === 'instance' && up.containerNode) {
            // 回到上一级要灌的是**上一级那一屏**（进去更深之前留在条目上的那批活对象，
            // 里面已经带着深层写回的值），不是进去那一刻的那份克隆 —— 用克隆就会把
            // 「在第三层里改的东西」在回到第二层的那一刻抹掉（多层写回的关键一步）。
            // 没有 view（这一层从没往下进过）才用容器节点上那份已提交的内容。
            const stored = up.containerNode.data?.subgraph || up.subgraph || {};
            const live: Record<string, unknown> = up.view
                ? {
                    __containerId: String(up.containerNode.id),
                    name: up.name,
                    nodes: up.view.nodes,
                    // 屏上那批里含派生的连入/连出两块与它们的线；loadInstanceSubgraph 收尾
                    // 会 refreshInterfaceView（先 stripInterfaceView 再铺），所以不会双份。
                    edges: up.view.edges,
                    groups: up.view.groups,
                    inputs: stored.inputs ?? [],
                    outputs: stored.outputs ?? [],
                }
                : { ...stored, __containerId: String(up.containerNode.id) };
            loadInstanceSubgraph(live, up.name, up.outerEdges);
            syncModuleStack();
            // 回到这一层了就把这一层的 view 摘掉：屏上现在挂的是重新灌进来的那批**新对象**，
            // 再留着旧 view 会让这一层的 commit 去读一份已经不在屏上的图 ——
            // 表现是「在第二层改了东西、保存时那一下没带上」（清掉就恢复读 nodes.value）。
            up.view = null;
            restoreViewportOf(up.viewport);
            noteNavigation(prevView, up.viewport ?? null);
        } else {
            // 上一级是引用层 ⇒ 内容来自共享定义，重新载入它（这一层自己没有实例容器）
            loadSubgraph(up.id, up.name);
            restoreViewportOf(up.viewport);
            noteNavigation(prevView, up.viewport ?? null);
        }
    }

    // 监听 BlueprintContainerNode 双击派发的事件 (避免 watch store 自递归)
    const _onEnterSub = (e: any) => enterSubgraphFromEvent(e.detail);
    const _onExitSub = () => exitSubgraphFromEvent();
    // 换图那一步要的"一层都不留"（use-workflow-tabs 在切页前派发；见 resetSubgraphView 那段）
    const _onExitAllSub = () => resetSubgraphView();
    const _onNavBack = () => { void navHistoryBack(); };
    const _onNavForward = () => { void navHistoryForward(); };
    const _onNavQuick = () => { void navQuickView(); };
    window.addEventListener('alpha-enter-subgraph', _onEnterSub);
    window.addEventListener('alpha-exit-subgraph', _onExitSub);
    window.addEventListener('alpha-exit-subgraph-all', _onExitAllSub);
    window.addEventListener('alpha-nav-history-back', _onNavBack);
    window.addEventListener('alpha-nav-history-forward', _onNavForward);
    window.addEventListener('alpha-nav-quick-view', _onNavQuick);
    _subgraphCleanups.push(() => {
        window.removeEventListener('alpha-enter-subgraph', _onEnterSub);
        window.removeEventListener('alpha-exit-subgraph', _onExitSub);
        window.removeEventListener('alpha-exit-subgraph-all', _onExitAllSub);
        window.removeEventListener('alpha-nav-history-back', _onNavBack);
        window.removeEventListener('alpha-nav-history-forward', _onNavForward);
        window.removeEventListener('alpha-nav-quick-view', _onNavQuick);
    });

    return {
        // 状态 (面包屑渲染 / onBeforeUnmount 清理需要)
        _subgraphStack,
        rootName,
        _subgraphCleanups,
        // 操作
        loadSubgraph,
        restoreTop,
        loadInstanceSubgraph,
        commitInstanceEdit,
        enterSubgraphFromEvent,
        exitSubgraphFromEvent,
        // Houdini navigate.txt: 位置历史（Alt+←/→）与 ` 快速视图
        _navHistory,
        _navHistoryIndex,
        navHistoryBack,
        navHistoryForward,
        navQuickView,
        restoreLocation,
        // 换图前"一层都不留"地退出（CanvasPanel 之外也要能调，走 alpha-exit-subgraph-all）
        resetSubgraphView,
        storableGraph,
        // 接口段的两条编辑口（CanvasPanel 的连线/拆线处理器在这里问一句「这格是不是接口块」）
        onInterfaceConnect,
        onInterfaceDisconnect,
        onInterfaceAdd,
        // ④: 改名口（边界块与外壳行都注这一个）
        onInterfaceRename,
        onInterfaceReorder,
        refreshInterfaceView,
        // HDA module mode: same subgraph, alternate single-column view
        inHdaBlueprint,
        moduleMode,
        hdaCanvasView,
        setHdaCanvasView,
        moduleChain,
        moduleCatalog,
        moduleIssues,
        modulePreview,
        blueprintSelfNode,
        usableModules,
        syncModuleStack,
        addModuleAt,
        moveModuleTo,
        removeModuleById,
        selectHdaAppearance,
    };
}
