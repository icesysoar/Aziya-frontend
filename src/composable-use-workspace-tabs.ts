// ============================================================================
// P4 巨文件拆分: canvas-panel.ts 多 tab 工作区 (System B) —— 内聚组提取为 composable
// ============================================================================
// 来源: src/node-editor/canvas-panel.ts setup() 内 257-350 行 (workspaces 组)
// 纪律: **零行为变化** —— 状态/函数语义与签名完全保持, 仅搬移位置;
//       外部依赖 (nodes/edges/workflowName/batchUpdate/setStatus) 改为显式注入,
//       调用方解构出的标识符名与原先一致 → CanvasPanel 其余代码与 render 零改动。
// ============================================================================
import { ref } from 'vue';
import type { Ref } from 'vue';

/** 工作区 tab (System B: 顶部 Workflow Tabs) */
export interface WorkspaceTab {
    id: string;
    name: string;
    nodes: any[];
    edges: any[];
    /** 是否有未保存修改 (tab 标题显示 * 星号) */
    isDirty: boolean;
}

export interface WorkspaceTabsDeps {
    /** 画布节点 —— 外部权威状态, 工作区切换时被整体读写 */
    nodes: Ref<any[]>;
    /** 画布连线 —— 同上 */
    edges: Ref<any[]>;
    /** 当前工作流名 —— 与活动工作区 name 双向同步 */
    workflowName: Ref<string>;
    /** 批量更新包装: 抑制 dirty watch（依赖 _dirtyWatchSuppress, 故由调用方提供） */
    batchUpdate: (fn: () => void) => void;
    /** 状态条提示 */
    setStatus: (msg: string, kind?: string) => void;
}

export function useWorkspaceTabs(deps: WorkspaceTabsDeps) {
    const { nodes, edges, workflowName, batchUpdate, setStatus } = deps;

    // S4: 多 tab 工作区 (对齐 ComfyUI 顶部 Workflow Tabs)
    // isDirty: 跟踪每个工作区是否有未保存修改 (tab 标题显示 * 星号)
    const workspaces = ref<WorkspaceTab[]>([
        { id: 'ws_default', name: '基础工作流', nodes: [], edges: [], isDirty: false },
        { id: 'ws_blank', name: '空白基础工作流', nodes: [], edges: [], isDirty: false },
    ]);
    const activeWorkspaceId = ref('ws_default');
    const editingTabId = ref<string | null>(null);   // 当前正在重命名的 tab id
    const editingTabName = ref('');                  // 重命名临时输入

    // 标记当前活动工作区为已修改 (用于显示未保存星号)
    function markDirty() {
        const ws = workspaces.value.find((w) => w.id === activeWorkspaceId.value);
        if (ws && !ws.isDirty) ws.isDirty = true;
    }

    // 清除当前活动工作区的修改标记 (保存/加载后调用)
    function clearDirty() {
        const ws = workspaces.value.find((w) => w.id === activeWorkspaceId.value);
        if (ws) ws.isDirty = false;
    }

    function saveActiveWorkspace() {
        const ws = workspaces.value.find((w) => w.id === activeWorkspaceId.value);
        if (ws) {
            ws.nodes = nodes.value;
            ws.edges = edges.value;
            ws.name = workflowName.value;
        }
    }

    function switchWorkspace(id: string) {
        if (id === activeWorkspaceId.value) return;
        saveActiveWorkspace();
        const ws = workspaces.value.find((w) => w.id === id);
        if (!ws) return;
        // 用 batchUpdate 抑制 dirty watch, 避免切换工作区后新工作区被标记为未保存
        batchUpdate(() => {
            activeWorkspaceId.value = id;
            nodes.value = ws.nodes;
            edges.value = ws.edges;
            workflowName.value = ws.name;
        });
    }

    function addWorkspace(name = '新工作流') {
        saveActiveWorkspace();
        const id = 'ws_' + Date.now();
        workspaces.value.push({ id, name, nodes: [], edges: [], isDirty: false });
        // 用 batchUpdate 抑制 dirty watch, 避免新建空工作区被标记为未保存
        batchUpdate(() => {
            activeWorkspaceId.value = id;
            nodes.value = [];
            edges.value = [];
            workflowName.value = name;
        });
        setStatus('已创建新画布: ' + name, 'info');
    }

    function startRenameTab(ws: WorkspaceTab) {
        editingTabId.value = ws.id;
        editingTabName.value = ws.name;
    }

    function commitRenameTab(id: string) {
        const name = editingTabName.value.trim();
        if (name) {
            const ws = workspaces.value.find((w) => w.id === id);
            if (ws) ws.name = name;
            if (activeWorkspaceId.value === id) workflowName.value = name;
            markDirty(); // 重命名也算修改, 标记未保存
        }
        editingTabId.value = null;
        editingTabName.value = '';
    }

    function closeWorkspace(id: string) {
        if (workspaces.value.length <= 1) {
            setStatus('至少保留一个工作区', 'error');
            return;
        }
        const idx = workspaces.value.findIndex((w) => w.id === id);
        if (idx === -1) return;
        workspaces.value.splice(idx, 1);
        if (activeWorkspaceId.value === id) {
            const next = workspaces.value[Math.min(idx, workspaces.value.length - 1)];
            // 用 batchUpdate 抑制 dirty watch, 避免关闭 tab 后切换到的工作区被标记未保存
            batchUpdate(() => {
                activeWorkspaceId.value = next.id;
                nodes.value = next.nodes;
                edges.value = next.edges;
                workflowName.value = next.name;
            });
        }
    }

    return {
        workspaces,
        activeWorkspaceId,
        editingTabId,
        editingTabName,
        markDirty,
        clearDirty,
        saveActiveWorkspace,
        switchWorkspace,
        addWorkspace,
        startRenameTab,
        commitRenameTab,
        closeWorkspace,
    };
}
