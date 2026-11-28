// ============================================================================
// P4 巨文件拆分: canvas-panel.ts 画布动作组 (A5 主菜单 / N7 工作流管理 / B-top-3 缩放)
// ============================================================================
// 来源: src/node-editor/canvas-panel.ts setup() 内 1635-1835 行 (重置/导出/刷新/视图/复制删除/缩放/剪贴板)
// 纪律: **零行为变化** —— 函数语义完全保持, 仅搬移位置;
//       外部依赖全部显式注入 (16 项, 但都是直接传引用, 无深度耦合);
//       REST_BASE 由本模块从 config 单一真相源取 (与 CanvasPanel 同源);
//       解构名与原先一致 → TopMenuFull 回调 / 侧栏 action 表 / render 零改动。
// 注意: loadLiteGraphWorkflow 不在此组 (它是 useWorkflowLoader 的 dep, 留在原位以避免 TDZ)。
// ============================================================================
import type { Ref } from 'vue';
import { resolveConfig } from './core-connection-config.ts';
import { loadAndRegisterAll } from './node-registry.ts';
import { saveToServer } from './wf-workflow-storage.ts';
import { confirmDialog } from './ui-ConfirmDialog.vue';
import { logger } from './core-logger.ts';
import { useUiStore } from './ui-store.ts';
import { flushRegisteredDockLayout } from './core-dock-layout-stability.ts';

const REST_BASE = resolveConfig().httpBase;

export interface CanvasActionsDeps {
    nodes: Ref<any[]>;
    edges: Ref<any[]>;
    workflowName: Ref<string>;
    setStatus: (msg: string, kind?: string) => void;
    /** UI store —— 读 pageLayout (复制工作流时落盘) */
    ui: any;
    /** 节点组件注册表 —— 刷新后重建以触发 nodeTypes computed 重算 */
    staticNodeTypes: Ref<any>;
    /** vue-flow fitView (来自 useVueFlow) */
    flowFitView: (opts?: any) => void;
    /** 当前视口 { x, y, zoom } */
    flowViewport: Ref<any>;
    /** vue-flow 实例 (setViewport) */
    flowInstance: any;
    /** 切换队列抽屉 (与运行非同组, 留在 CanvasPanel) */
    onToggleQueue: () => void;
    /** 剪贴板读取 —— 见文件末「历史债」注释 */
    getClipboard: () => any[];
    /** 加载服务端默认工作流 (来自 useWorkflowLoader) */
    loadFromServerDefault: () => void;
    // 侧栏「工作流」子菜单 action 表需要的保存类动作 (来自 useWorkflowPersistence)
    onRenameWorkflow: () => void;
    onSave: () => void;
    onSaveAs: () => void;
    /**
     * : 与保存同一个「这张图现在该怎么存」判据（画布注入 useSubgraphNavigation 那颗）。
     * 导出与复制副本都必须走它 —— 在子图里导出/复制出一份「里面那几颗」当整张工作流，
     * 与按保存的后果同一类（用户以为拿到的是自己那张图）。交回 null = 不在子图里，按屏上的走。
     */
    storable?: () => { nodes: any[]; edges: any[]; name: string } | null;
}

export function useCanvasActions(deps: CanvasActionsDeps) {
    const {
        nodes, edges, workflowName, setStatus, ui, staticNodeTypes,
        flowFitView, flowViewport, flowInstance,
        onToggleQueue, getClipboard, loadFromServerDefault,
        onRenameWorkflow, onSave, onSaveAs, storable,
    } = deps;

    /**
     * : 导出与复制副本都走这一颗 —— 在子图里时交回**顶层**那份整图（导航那一处已把
     * 这一屏写回那颗容器）。留在这里而不是一句 `storable()?.nodes ?? nodes.value` 铺开两处，
     * 是因为这两条路必须同一个答案：一边导出整图、一边导出里面那几颗，用户就只能在
     * 事后从文件里发现少了东西。
     */
    function viewForFile(): { nodes: any[]; edges: any[]; name: string } {
        const top = storable ? storable() : null;
        return top || { nodes: nodes.value, edges: edges.value, name: workflowName.value };
    }

    // ─── 重置画布 ────────────────────────────────────────────────
    async function onReset() {
        if (nodes.value.length === 0) return;
        // J1: 使用自定义确认对话框 (替代原生 confirm)
        const ok = await confirmDialog({
            title: '确认清空画布',
            message: '未保存的修改将丢失, 是否继续?',
            confirmText: '清空',
            cancelText: '取消',
            danger: true,
        });
        if (!ok) return;
        nodes.value = [];
        edges.value = [];
        setStatus('画布已清空', 'info');
    }

    // ─── A5: TopMenuFull 回调 (对齐原版 ComfyUI 主菜单 10 项) ───────
    // Save (API Format): 导出为 ComfyUI API JSON 格式 (prompt 字典, 节点 id 为 key)
    function onExportApi() {
        if (nodes.value.length === 0) {
            setStatus('画布为空, 无可导出', 'error');
            return;
        }
        const apiJson: any = {};
        nodes.value.forEach(n => {
            const widgetValues = n.data?.widgetValues || {};
            apiJson[String(n.id)] = {
                class_type: n.type,
                _title: n.data?.title || n.type,
                inputs: Object.assign({}, widgetValues),
            };
        });
        const blob = new Blob([JSON.stringify(apiJson, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = (workflowName.value || 'workflow') + '_api.json';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        setStatus('已导出 API JSON: ' + a.download, 'success');
    }

    // Refresh: 重新拉取节点定义 (/object_info) 并重建节点组件
    async function onRefreshNodes() {
        setStatus('刷新节点定义中...', 'info');
        try {
            await loadAndRegisterAll();
            // 重建 staticNodeTypes (触发 nodeTypes computed 重算)
            staticNodeTypes.value = Object.assign({}, staticNodeTypes.value);
            setStatus('节点定义已刷新', 'success');
        } catch (e: any) {
            setStatus('刷新失败: ' + (e.message || e), 'error');
            logger.error('[CanvasPanel] 刷新节点定义失败:', e);
        }
    }

    // Clear: 同 onReset (语义化别名)
    function onClear() { onReset(); }

    // Load Default: 加载服务端默认工作流
    function onLoadDefault() { loadFromServerDefault(); }

    // Reset View: 重置画布视口到 100% + 适配视图
    function onResetView() {
        try {
            if (typeof flowFitView === 'function') {
                flowFitView({ padding: 0.2, duration: 200 });
            }
            setStatus('视图已重置', 'info');
        } catch (e: any) {
            setStatus('重置视图失败: ' + (e.message || e), 'error');
        }
    }

    // N7: 导出工作流 (vue-flow JSON 格式, 含节点位置/widgetValues)
    // ⚠️ 与 useWorkflowPersistence 内的 onExportWorkflowFile (ui 六轮版, 已改名) 是两套实现,
    //    CanvasPanel 作用域下「导出」走的是本函数 (详见第 7 刀 commit 说明)。
    function onExportWorkflow() {
        const view = viewForFile();
        if (view.nodes.length === 0) {
            setStatus('画布为空, 无可导出', 'error');
            return;
        }
        const exportData = {
            name: view.name,
            nodes: view.nodes,
            edges: view.edges,
            version: 'vue-flow-1',
        };
        const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = (view.name || 'workflow') + '.json';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        setStatus('已导出工作流: ' + a.download, 'success');
    }

    // N7: 复制工作流 (保存副本, 不改变当前工作流名)
    async function onDuplicateWorkflow() {
        const view = viewForFile();
        if (view.nodes.length === 0) {
            setStatus('画布为空, 无需复制', 'error');
            return;
        }
        const copyName = view.name + '_副本';
        flushRegisteredDockLayout();
        // nodes-66 V2: 应用布局真源 = 节点几何, 复制不带独立 layout。
        const ok = await saveToServer(view.nodes, view.edges, copyName, null, useUiStore().appLayout, useUiStore().groups);
        if (ok) setStatus('已复制为: ' + copyName, 'success');
        else setStatus('复制失败 (服务端未确认)', 'error');
    }

    // N7: 侧栏"工作流"子菜单 → window CustomEvent 桥接 → 调用对应函数
    function onWorkflowAction(e: any) {
        const action = e?.detail;
        if (!action) return;
        const map: Record<string, (() => void) | undefined> = {
            'rename':       onRenameWorkflow,
            'duplicate':    onDuplicateWorkflow,
            'save':         onSave,
            'save-as':      onSaveAs,
            'export':       onExportWorkflow,
            'export-api':   onExportApi,
            'clear':        onClear,
            // ui-40 返工: 'new-empty' 已从本表移除 —— 原实现调 addWorkspace() 只往本组件的
            // System B(workspaces) 加孤儿工作区: 顶栏 tab 不出现、不进持久化、随后任何顶栏
            // 切换都会被 alpha-load-graph 覆盖 → 用户观感「加号点了没反应」。
            // 现由 App.vue 统一监听 alpha-workflow-action('new-empty') → onNewWorkflow('blank')。
        };
        const fn = map[action];
        if (fn) {
            try { fn(); } catch (err) { logger.error('[CanvasPanel] 工作流操作失败:', action, err); }
        } else {
            logger.warn('[CanvasPanel] 未知工作流操作:', action);
        }
    }

    // B-top-3: +/- 缩放按钮 (步长 0.1, 限 0.1-2.0, 对齐原版)
    function onZoomIn() {
        try {
            const cur = flowViewport.value?.zoom || 1;
            const nz = Math.min(2.0, Math.round((cur + 0.1) * 10) / 10);
            flowInstance.setViewport({ x: flowViewport.value?.x || 0, y: flowViewport.value?.y || 0, zoom: nz });
        } catch (e) { logger.warn('[onZoomIn]', e); }
    }
    function onZoomOut() {
        try {
            const cur = flowViewport.value?.zoom || 1;
            const nz = Math.max(0.1, Math.round((cur - 0.1) * 10) / 10);
            flowInstance.setViewport({ x: flowViewport.value?.x || 0, y: flowViewport.value?.y || 0, zoom: nz });
        } catch (e) { logger.warn('[onZoomOut]', e); }
    }

    // View Queue: 切换队列面板 (复用 onToggleQueue)
    function onViewQueue() { onToggleQueue(); }

    // N11: 已移除 onViewHistory (View History 菜单项已删除)

    // Clipspace: 显示剪贴板空间 (当前实现: 弹出已复制节点列表)
    function onClipspace() {
        const _clipboard = getClipboard();
        if (!_clipboard || _clipboard.length === 0) {
            setStatus('剪贴板为空 (先复制节点)', 'info');
            return;
        }
        const names = _clipboard.map((n: any) => n.data?.title || n.type).join(', ');
        setStatus('剪贴板 ' + _clipboard.length + ' 节点: ' + names, 'info');
    }

    return {
        onReset,
        onExportApi,
        onRefreshNodes,
        onClear,
        onLoadDefault,
        onResetView,
        onExportWorkflow,
        onDuplicateWorkflow,
        onWorkflowAction,
        onZoomIn,
        onZoomOut,
        onViewQueue,
        onClipspace,
    };
}
