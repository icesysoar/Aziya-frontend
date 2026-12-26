// ============================================================================
// P4 巨文件拆分: canvas-panel.ts 工作流加载组 (Q2/Q3/Q4 / S2)
// ============================================================================
// 来源: src/node-editor/canvas-panel.ts setup() 内 1791-1941 行 (加载工作流组)
// 纪律: **零行为变化** —— 状态/函数语义完全保持, 仅搬移位置;
//       外部依赖 (nodes/edges/workflowName/batchUpdate/setStatus/clearDirty/
//       setPageLayout/contextMenu/closeContextMenu/loadLiteGraphWorkflow) 显式注入;
//       工作流清单走 lib/rest.ts 的 restFetch (带鉴权) + /api/workflows/index 单一真相源;
//       workflowList ref 照常暴露 → onPaneContextMenu 的「节点模板 ▸」子菜单零改动。
// ============================================================================
import { ref } from 'vue';
import type { Ref } from 'vue';
import { buildConnectionConfig } from './core-connection-config.ts';
import { restFetch } from '../node-packages/net/core/net-rest.ts';
import { toLibraryItems, type WorkflowLibraryItem } from './wf-workflow-library-items.ts';
import { loadFromServer } from './wf-workflow-storage.ts';
import { logger } from './core-logger.ts';
import { useUiStore } from './ui-store.ts';
// 装载体检（接线标准读时半环）：载入后播报「必连口没接线」
import { wireAudit } from './node-port-types.ts';
// M3-a 运行时：载图后播报「文档用的是旧版资产/旧版类型」，不静默改写文档
import { auditAssetVersions } from './shell-asset-version-runtime.ts';

export interface WorkflowLoaderDeps {
    /** 画布节点 —— 加载后整体替换 */
    nodes: Ref<any[]>;
    /** 画布连线 —— 加载后整体替换 */
    edges: Ref<any[]>;
    /** 当前工作流名 —— 加载后同步 */
    workflowName: Ref<string>;
    /** 批量更新包装: 抑制 dirty watch */
    batchUpdate: (fn: () => void) => void;
    /** 状态条提示 */
    setStatus: (msg: string, kind?: string) => void;
    /** 清除未保存星号 (来自工作区 tabs composable) */
    clearDirty: () => void;
    /** 右键/弹出菜单状态 —— onLoad 复用其机制弹菜单 */
    contextMenu: Ref<any>;
    /** 关闭弹出菜单 */
    closeContextMenu: () => void;
    /** 打开弹出菜单（统一浮层管理器登记；缺省回退直写 contextMenu） */
    openContextMenu?: (x: number, y: number, items: any[]) => void;
    /** 节点定义读取口（wireAudit 体检判必连口用，只此 registry 一份） */
    getNodeDef: (type: string) => any;
    /** 已登记节点定义表（M3-a 资产版本别名表同步用；缺省则只认壳内置资产版本） */
    assetDefs?: () => Readonly<Record<string, any>>;
    /** LiteGraph 工作流 → vue-flow 载入 (含蓝图展开) */
    loadLiteGraphWorkflow: (workflowJson: any) => Promise<boolean> | boolean;
}

export function useWorkflowLoader(deps: WorkflowLoaderDeps) {
    const {
        nodes, edges, workflowName, batchUpdate, setStatus, clearDirty,
        contextMenu, closeContextMenu, openContextMenu, getNodeDef, assetDefs, loadLiteGraphWorkflow,
    } = deps;

    // 实现要点: 工作流列表在 onMounted 中预加载到 workflowList ref,
    //           onLoad 是同步函数, 立即弹出菜单 (避免 async 时序问题)
    const workflowList = ref<{ user: WorkflowLibraryItem[]; preset: WorkflowLibraryItem[] }>({ user: [], preset: [] });

    async function _preloadWorkflowList() {
        try {
            // /api/workflow/list 恒回空数组已退役 410；清单真相源 = /api/workflows/index。
            // 盘上 (data/workflows/) 不存在「用户/预设」之分 ⇒ 全部归 user，preset 如实留空。
            const data = (await restFetch(buildConnectionConfig(), '/api/workflows/index', { timeout: 5000 })) as any;
            const user = toLibraryItems(data?.workflows);
            workflowList.value = { user, preset: [] };
            logger.info('[CanvasPanel] 工作流列表预加载:', user.length, '条 (data/workflows)');
        } catch (e) {
            logger.warn('[CanvasPanel] 工作流列表预加载失败:', e);
        }
    }

    function onLoad() {
        const userWfs = (workflowList.value as any).user || [];
        const presetWfs = (workflowList.value as any).preset || [];
        const items: any[] = [];

        // 服务端默认 (2026-09-22 读盘唯一真相源: 本地缓存 (localStorage) 加载项退役)
        items.push({ label: '服务端默认工作流 (含蓝图展开)', action: _loadFromServerDefault });

        // 弹出菜单 (复用统一右键菜单机制, 定位到屏幕中央偏上) —— 外点/Esc/互斥由浮层管理器统一收
        const x = window.innerWidth / 2 - 120;
        const y = 120;
        if (openContextMenu) openContextMenu(x, y, items);
        else contextMenu.value = { x, y, items };
    }

    // S2 辅助: 从服务端默认工作流加载 (loadFromServer, 已含蓝图展开)
    async function _loadFromServerDefault() {
        setStatus('加载服务端默认工作流中...', 'info');
        try {
            const data = await loadFromServer();
            if (data && data.nodes && data.nodes.length > 0) {
                // batchUpdate 抑制 dirty watch, 避免 clearDirty 被随后的 watch 覆盖
                batchUpdate(() => {
                    nodes.value = data.nodes;
                    edges.value = data.edges || [];
                    workflowName.value = data.name || '服务端工作流';
                });
                // nodes-66 PM 四次驳回: 载图后恢复应用形态瓦片布局快照
                // PM 六次驳回修复: 快照无 appLayout 时保留现值, 不抹掉已恢复布局
                if (data.appLayout) useUiStore().setAppLayout(data.appLayout);
                setStatus('已加载 (' + data.nodes.length + ' 节点): ' + workflowName.value, 'success');
                // 装载体检（接线标准读时半环，2026-11-21 重放）：必连口没接线就在加载
                // 时播报出来 —— 判据与执行闸同一套（checkRequiredInputs），这里只说不拦。
                const audit = wireAudit(data.nodes, data.edges || [], getNodeDef);
                if (audit.text) setStatus(audit.text, 'warn');
                // M3-a 资产版本体检：旧版资产/旧版类型引用如实播报，不静默改写文档
                const versionAudit = auditAssetVersions(data.nodes, getNodeDef, assetDefs?.() || {});
                if (versionAudit.text) setStatus(versionAudit.text, 'warn');
                clearDirty();  // 双保险: 清除未保存星号
                return;
            }
            setStatus('无已保存工作流', 'error');
        } catch (e: any) {
            setStatus('加载失败: ' + (e.message || e), 'error');
            logger.error('[CanvasPanel] 加载服务端默认失败:', e);
        }
    }

    return {
        // 状态 (onPaneContextMenu「节点模板 ▸」子菜单需要)
        workflowList,
        // 操作
        _preloadWorkflowList,
        onLoad,
        _loadFromServerDefault,
    };
}
