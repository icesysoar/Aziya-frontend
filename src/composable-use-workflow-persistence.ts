// ============================================================================
// P4 巨文件拆分: canvas-panel.ts 工作流持久化 (文件级导出/导入 + 保存/另存/模板)
// ============================================================================
// 来源: src/node-editor/canvas-panel.ts setup() 内 976-1033 行 (文件级组)
//                                      + 1715-1791 行 (保存组)
// 纪律: **零行为变化** —— 函数语义完全保持, 仅搬移位置;
//       外部依赖显式注入; REST_BASE 由本模块从 config 单一真相源取 (与 CanvasPanel 同源);
//       解构名与原先一致 → onKeyDown / onPaneContextMenu / render 的 action 表零改动。
// 注意: window.__canvasSave = onSave 等调试 API 在 onMounted 闭包内赋值 (挂载后才执行),
//       故本 composable 的调用位置晚于该闭包**不会**触发 TDZ。
// ============================================================================
import type { Ref } from 'vue';
import { resolveConfig } from './core-connection-config.ts';
import { saveToServer } from './wf-workflow-storage.ts';
import { getHydratedTabs } from './wf-tabs.ts';
import { exportWorkflow } from './wf-workflow-io.ts';
import { logger } from './core-logger.ts';
import { useUiStore } from './ui-store.ts';
import { flushRegisteredDockLayout } from './core-dock-layout-stability.ts';

const REST_BASE = resolveConfig().httpBase;

export interface WorkflowPersistenceDeps {
    nodes: Ref<any[]>;
    edges: Ref<any[]>;
    workflowName: Ref<string>;
    /** UI store —— 读写 pageLayout (保存时落盘, 导入时恢复) */
    ui: any;
    setStatus: (msg: string, kind?: string) => void;
    /** 清除未保存星号 */
    clearDirty: () => void;
    /** 标记未保存 (重命名也算修改) */
    markDirty: () => void;
    /** 工作区 tab 列表 (重命名时同步 tab 名) */
    workspaces: Ref<any[]>;
    activeWorkspaceId: Ref<string>;
    /**
     * : 「这张图现在该怎么存」。下钻到子图里时屏上摆的是某颗容器的**内容段**，
     * 直接拿它保存就等于把整页换成里面那几颗（一次双击 = 一次删页）。
     * 画布交回顶层那份（并先把这一屏写回那颗容器）；不在子图里时交回 null ⇒ 行为一字不变。
     */
    storable?: () => { nodes: any[]; edges: any[]; name: string } | null;
}

export function useWorkflowPersistence(deps: WorkflowPersistenceDeps) {
    const {
        nodes, edges, workflowName, ui, setStatus, clearDirty, markDirty,
        workspaces, activeWorkspaceId,
        storable,
    } = deps;

    /** 保存/导出用的那份图 —— 在子图里时是顶层（连名字一起），其余时候就是屏上这份 */
    function saveableView(): { nodes: any[]; edges: any[]; name: string } {
        const s = storable ? storable() : null;
        return s
            ? { nodes: s.nodes, edges: s.edges, name: s.name }
            : { nodes: nodes.value, edges: edges.value, name: workflowName.value };
    }

    // ─── ui 六轮: 文件级保存/导出/导入 (用户标准: 保存 = 用户手动, 像其他文件一样) ───
    // 「另存为」= 以当前工作流名导出 .json 文件; 「导出文档」同通道。
    // 「导入文档」= 选 .json（可多选）→ 交给 App.vue 的导入桥落成**新**文档并自动开 tab
    //   （同名让位、不覆盖当前页）。用户 2026-11-11 定标: 导入入口只放**右键菜单**与
    //   **拖文件进画布**两处，不在库面板加按钮；且导入是「拿别人的图来看」，不该灌进当前画布。
    //   拖放那条路在 App.vue 窗口级 drop，与本入口共用 openaziya:import-workflow-files 桥。
    function downloadWorkflowFile(filename: string) {
        // nodes-66 V2: 应用布局真源 = 节点几何 (position/size), 导出不带独立 layout。
        // : 导出的也必须是整张图 —— 在子图里导一份「里面那三颗」出去，
        //   对方拿到的是一个缺了整页的 .json，而他以为导的是自己那张工作流。
        const g = saveableView();
        const json = exportWorkflow(g.nodes, g.edges, null);
        const blob = new Blob([json], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        setStatus('已导出工作流文件: ' + filename, 'success');
    }

    function onSaveAsFile() {
        // : 文件名跟着「导出的那张图」走 —— 在子图里导出的内容已经是整页了
        //   （downloadWorkflowFile 走 saveableView），名字却还按当前那一层起，
        //   拿到手的就是一份「整页内容 + 子图文件名」的文件，下一次导入认不出是谁。
        const base = (saveableView().name || workflowName.value || '工作流').replace(/[\\/:*?"<>|]/g, '_');
        downloadWorkflowFile(base + '.json');
    }

    // ⚠️ 历史债: CanvasPanel 里原本有**两个同名** onExportWorkflow ——
    //   ① 本函数 (ui 六轮, 走 exportWorkflow 通道, 文件名为 openaziya-workflow-<日期>.json)
    //   ② CanvasPanel setup 内 N7 版 (vue-flow JSON 直出, 文件名为 <工作流名>.json)
    //   同名 function 声明后者覆盖前者 → ①从未生效(死代码), 所有调用点走的都是 ②。
    //   P4 搬移时若仍叫 onExportWorkflow, 会与 ② 形成 const/function 重复声明 → 语法错误。
    //   故 ① 改名 onExportWorkflowFile, CanvasPanel 不解构它 → onExportWorkflow 仍指向 ②, 零行为变化。
    function onExportWorkflowFile() {
        const stamp = new Date().toISOString().slice(0, 10);
        downloadWorkflowFile('openaziya-workflow-' + stamp + '.json');
    }

    function onImportWorkflow() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.multiple = true;
        input.onchange = () => {
            const files = Array.from(input.files || []);
            if (!files.length) return;
            // 与「拖文件进画布」同一条桥：App.vue 落新文档 + 自动开 tab + toast（同名让位）。
            window.dispatchEvent(new CustomEvent('openaziya:import-workflow-files', { detail: { files } }));
        };
        input.click();
    }

    // ─── 保存到服务端 (2026-09-22 读盘唯一真相源: 本地 localStorage 通道已废) ────
    /** 「还没有名字」那个占位串只此一处（CanvasPanel 里 `workflowName` 的初值也读它） */
    const UNTITLED_WORKFLOW_NAME = '默认工作流';
    /** 当前激活 tab 的标签 = 工作流的正式名字；水合文档不可用时返回空串（调用方回落旧 ref） */
    function tabLabelForActive(): string {
        try {
            const doc = getHydratedTabs();
            if (!doc || !Array.isArray(doc.tabs)) return '';
            const page = String((window as unknown as { __NODE_PAGE?: string }).__NODE_PAGE || doc.active || '');
            const tabs = doc.tabs as Array<{ type?: string; label?: string }>;
            const hit = tabs.find((t) => t.type === page) || tabs.find((t) => t.type === doc.active);
            return String(hit?.label || '').trim();
        } catch { return ''; }
    }

    async function onSave() {
        // : 一律按「这张图现在该怎么存」取 —— 在子图里按保存会写回顶层，而不是
        //   把里面那几颗当成整页（那一次点击就把用户的工作流删成了三颗节点）。
        const g = saveableView();
        flushRegisteredDockLayout();
        if (g.nodes.length === 0) {
            setStatus('画布为空,无需保存', 'error');
            return;
        }
        setStatus('保存中...', 'info');
        // 文档名 = 顶栏 tab 的标签（用户眼里的工作流名字）。
        // ⚠ 但「取不到 tab 标签」时**不能**退回 `workflowName.value` 那个内部 ref：
        //   它的初值恒为 '默认工作流'（canvas-panel.ts:309），只有走某条服务端加载路径才被覆盖，
        //   而从「工作流」列表点开图这一条路上它就是空的 ⇒ 旧写法把「还没名字」当成一个名字，
        //   用户存一次盘就把交付图的标题刷成「默认工作流」（实测 docs §33 / 任务 #19）。
        //   现在：tab 标签 > 真名字 > **不上送 name**（`saveToServer` 收到空串就不带这一格，
        //   服务端 `if (w.name)` 保持原样）。至于 tab 标签本身为什么取不到（A 那条修法），
        //   要先定「标题的真相源是索引还是文档」，那是应用层裁定，不在这里顺手改。
        const tabName = tabLabelForActive();
        const name = tabName || (workflowName.value === UNTITLED_WORKFLOW_NAME ? '' : workflowName.value);
        if (name) workflowName.value = name;
        const ok = await saveToServer(g.nodes, g.edges, name, null, useUiStore().appLayout, useUiStore().groups);
        if (ok) {
            setStatus(name ? '已保存: ' + name : '已保存（标题沿用盘上那一份）', 'success');
            clearDirty();  // 清除未保存星号
        } else {
            setStatus('保存失败 (服务端未确认, 查看控制台)', 'error');
        }
    }

    // S5: 另存为 (弹出输入框)
    async function onSaveAs() {
        const g = saveableView();
        flushRegisteredDockLayout();
        if (g.nodes.length === 0) {
            setStatus('画布为空,无需保存', 'error');
            return;
        }
        // : 名字按**整张图**起，不按当前那一层 —— 在子图里另存出来的副本内容也是整张图
        //   （与「保存」同一条口径），拿子图名去命名就是在给一份整页文件起错名字。
        const base = g.name || workflowName.value;
        const name = window.prompt('请输入新工作流名称:', base + '_副本');
        if (!name || !name.trim()) return;
        const newName = name.trim();
        const ok = await saveToServer(g.nodes, g.edges, newName, null, useUiStore().appLayout, useUiStore().groups);
        if (ok) {
            // 只有「另存的就是当前这张图」时才改画布的名字；在子图里改的会是那一层的标题，
            // 而它显示的并不是这份新文档 ⇒ 让 restoreTop 把顶层名字换回来才是对的。
            if (!storable || !storable()) workflowName.value = newName;
            setStatus('已另存为: ' + newName, 'success');
            clearDirty();  // 清除未保存星号
        } else {
            setStatus('另存失败 (服务端未确认)', 'error');
        }
    }

    // S5: 重命名当前工作流
    function onRenameWorkflow() {
        const name = window.prompt('请输入新名称:', workflowName.value);
        if (!name || !name.trim()) return;
        workflowName.value = name.trim();
        const ws = workspaces.value.find((w: any) => w.id === activeWorkspaceId.value);
        if (ws) ws.name = name.trim();
        setStatus('已重命名为: ' + workflowName.value, 'info');
        markDirty();  // 重命名也算修改, 标记未保存
    }

    return {
        // 文件级
        downloadWorkflowFile,
        onSaveAsFile,
        // 改名: 原名 onExportWorkflow, 与 CanvasPanel N7 版同名被覆盖, 详见上方注释
        onExportWorkflowFile,
        onImportWorkflow,
        // 保存级
        onSave,
        onSaveAs,
        onRenameWorkflow,
        // : 交给别的保存口共用同一份「该存哪张图」判据（useCanvasActions 的复制副本就是下一个）
        saveableView,
    };
}
