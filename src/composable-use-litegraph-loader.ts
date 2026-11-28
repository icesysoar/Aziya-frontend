// @ts-nocheck
/**
 * use-litegraph-loader.ts — Q3 加载/转换 LiteGraph 与 vue-flow 工作流
 * 从 canvas-panel.ts 拆出 (超行数文件治理, 纯代码搬移不改行为)。
 * 暴露给 window.__loadLiteGraphWorkflow 供控制台迁移旧 .json 工作流调用。
 */
import {
  deserializeVueFlowWorkflow, detectWorkflowFormat,
} from './wf-workflow-storage.ts';
import { litegraphToVueFlow } from './core-converter.ts';
import { expandWorkflow, loadBlueprintDefs } from './node-blueprint-manager.ts';
import { logger } from './core-logger.ts';
// 导入/转换那两路上屏前的身份折（唯一名 + 唯一 id，判据本体在 lib/node-identity.ts）
import { foldCanvasIdentity } from './node-graph-identity.ts';

export function useLiteGraphLoader(deps) {
  const { nodes, edges, workflowName, nodeDefs, batchUpdate, setStatus, clearDirty } = deps;

        // ─── Q3: 转换 LiteGraph 工作流为 vue-flow 并加载 ──────────────
        // 用于迁移旧 .json 工作流文件 (暴露给 window 供控制台调用)
        async function loadLiteGraphWorkflow(workflowJson) {
            if (!workflowJson || !Array.isArray(workflowJson.nodes)) {
                setStatus('无效的工作流', 'error');
                return false;
            }
            // 格式检测分流: vue-flow 直用; LiteGraph 走 converter
            const fmt = detectWorkflowFormat(workflowJson);
            try {
                if (fmt === 'vue-flow') {
                    // vue-flow 格式: 直接反序列化 (无蓝图展开需求)
                    setStatus('加载工作流中...', 'info');
                    const result = deserializeVueFlowWorkflow(workflowJson);
                    // 导入的文档也要过同一份身份判据（别人的文件里同名同 id 是常态）：
                    // 折在**赋值之前**，界面上从来不出现在撞号那一帧。
                    const folded = foldCanvasIdentity(result.nodes);
                    // 折的两件事现在分开说：`renamedTitles` 是补尾号（安全、幂等），
                    // `renamedIds` 只是**补空 id**（撞号的重编已收进显式入口 —— 改号会把边全丢给第一颗）。
                    // 一次说完（两条 setStatus 连着调，后一条会把前一条盖掉，等于有一条白说）
                    const notes: string[] = [];
                    if (folded.renamedTitles.length) notes.push('补了 ' + folded.renamedTitles.length + ' 个重名尾号');
                    if (folded.renamedIds.length) notes.push(folded.renamedIds.length + ' 个空 id 补了号');
                    if (folded.idConflicts.length) notes.push(folded.idConflicts.length + ' 个 id 撞号（未改，连线仍按原文归属）');
                    if (notes.length) setStatus('导入的图里：' + notes.join('、'), 'warn');
                    batchUpdate(() => {
                        nodes.value = folded.nodes;
                        edges.value = result.edges;
                        workflowName.value = result.name;
                    });
                    setStatus('已加载: ' + nodes.value.length + ' 节点', 'success');
                    clearDirty();  // 加载后清除未保存星号
                    return true;
                }
                // LiteGraph 格式: 展开蓝图引用 + 转 vue-flow
                setStatus('转换 LiteGraph 工作流中...', 'info');
                const expanded = await expandWorkflow(workflowJson, false);
                // 库里那份蓝图清单一起递给转换器：别人文件里的子图正文与用户自己存的蓝图
                // 形状对上时，导入的壳应**指回库里那一份**（），而不是揣着一个查不到的 UUID。
                const { defs } = await loadBlueprintDefs();
                const result = litegraphToVueFlow(expanded, nodeDefs.value, defs);
                // 与上面 vue-flow 那一条同一个口子：转换出来的图先折身份再上屏。
                const folded = foldCanvasIdentity(result.nodes);
                const notes2: string[] = [];
                if (folded.renamedTitles.length) notes2.push('补了 ' + folded.renamedTitles.length + ' 个重名尾号');
                if (folded.renamedIds.length) notes2.push(folded.renamedIds.length + ' 个空 id 补了号');
                if (folded.idConflicts.length) notes2.push(folded.idConflicts.length + ' 个 id 撞号（未改，连线仍按原文归属）');
                if (notes2.length) setStatus('转换的图里：' + notes2.join('、'), 'warn');
                batchUpdate(() => {
                    nodes.value = folded.nodes;
                    edges.value = result.edges;
                    workflowName.value = result.meta?.name || '迁移工作流';
                });
                setStatus('转换成功: ' + nodes.value.length + ' 节点', 'success');
                clearDirty();
                return true;
            } catch (e) {
                setStatus('转换失败: ' + (e.message || e), 'error');
                logger.error('[CanvasPanel] 工作流加载失败:', e);
                return false;
            }
        }

  return { loadLiteGraphWorkflow };
}
