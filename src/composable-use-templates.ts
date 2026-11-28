// @ts-nocheck
/**
 * use-templates.ts — K5 节点模板与预设 (内置/自定义模板读写、应用、另存)
 * 从 canvas-panel.ts 拆出 (超行数文件治理, 纯代码搬移不改行为)。
 */
import { computed } from 'vue';
import { builtinTemplates } from './core-builtin-templates.ts';
import { customTemplates, addCustomTemplate, instantiateAny } from './core-template-store.ts';
import { logger } from './core-logger.ts';
// 套模板 = 往画布添一批新节点：身份判据与拖出/克隆/粘贴同一条（唯一名 + 唯一 id）
import { claimNewNode } from './node-graph-identity.ts';

export function useTemplates(deps) {
  const { nodes, edges, flowInstance, setStatus } = deps;

        // ── K5: 节点模板与预设 ──
        // : 自定义模板读写收口 template-store（原局部 loadCustomTemplates 每次现读 localStorage）
        // 内置模板 + 自定义模板（响应式，水合/保存即时生效）
        const templates = computed(() => [...builtinTemplates, ...customTemplates.value]);

        // ui-24 退改: 模板市场浮层 (.tpl-market) 由 NodeEditorShell 持有, 画布侧无法直接切换其显隐 ——
        // 走 window 事件桥请求打开 (与既有 alpha-workflow-action 桥同款: 跨组件不持有对方实例)。
        // 原实现误接 __canvasToggleLeftPanelByMode('market') → 打开的是「节点包市场」(装插件), 与套用模板无关。
        function dispatchOpenTemplateMarket() {
          try {
            window.dispatchEvent(new CustomEvent('alpha-open-template-market'));
          } catch (e) {
            logger.warn('[CanvasPanel] 请求打开模板市场失败:', e);
          }
        }

        // 应用模板到画布 (生成节点 + 连线)
        function applyTemplateToCanvas(tplId) {
          const graph = instantiateAny(tplId);
          if (!graph) return;
          // 偏移避免覆盖现有节点
          const offset = nodes.value.length ? 60 : 0;
          // ⚠ 模板里带的是**存档那一刻的 id**：同一份模板套第二次，id 与名字都整批照抄 ——
          // 于是画布上出现两颗同 id（服务端按 id 装进 Map，后一颗把前一颗静默顶掉）与两行同名。
          // 所以这一路必须逐颗过身份判据，并把**这一团内部的连线**跟着改号（改号不搬边=线断了）。
          const pool = [...(nodes.value as any[])];
          const idMap = new Map();
          const newNodes = (graph.nodes || []).map((n) => {
            const fresh = { ...n, position: { x: (n.position?.x || 0) + offset, y: (n.position?.y || 0) + offset } };
            const before = String(fresh.id ?? '');
            claimNewNode(fresh, pool);
            if (before && String(fresh.id) !== before) idMap.set(before, String(fresh.id));
            pool.push(fresh);
            return fresh;
          });
          const usedEdgeIds = new Set((edges.value as any[]).map((e) => String(e?.id)));
          const newEdges = (graph.edges || []).map((e, i) => {
            const next = { ...e };
            if (next.source != null && idMap.has(String(next.source))) next.source = idMap.get(String(next.source));
            if (next.target != null && idMap.has(String(next.target))) next.target = idMap.get(String(next.target));
            let eid = String(next.id ?? '');
            if (!eid || usedEdgeIds.has(eid)) { eid = 'edge_tpl_' + Date.now() + '_' + i; next.id = eid; }
            usedEdgeIds.add(eid);
            return next;
          });
          if (typeof flowInstance.addNodes === 'function') flowInstance.addNodes(newNodes);
          else nodes.value.push(...newNodes);
          if (typeof flowInstance.addEdges === 'function') flowInstance.addEdges(newEdges);
          else edges.value.push(...newEdges);
          setStatus(`已应用模板：${tplId}`, 'success');
        }

        // 右键节点「保存为模板」: 序列化该类型节点 + 其连线 + widget 值
        function saveNodeAsTemplate(nodeName) {
          const src = nodes.value.find(n => (n.data?.nodeType || n.type) === nodeName);
          if (!src) { setStatus(`未找到节点：${nodeName}`, 'error'); return; }
          const outEdges = edges.value.filter(e => e.source === src.id);
          const tpl = {
            id: 'custom-' + Date.now(),
            name: nodeName + ' 模板',
            description: '由节点「' + nodeName + '」保存的自定义模板',
            category: '自定义',
            nodes: [JSON.parse(JSON.stringify(src))],
            edges: JSON.parse(JSON.stringify(outEdges)),
          };
          addCustomTemplate(tpl);
          setStatus(`已保存模板：${tpl.name}`, 'success');
        }

  return { templates, dispatchOpenTemplateMarket, applyTemplateToCanvas, saveNodeAsTemplate };
}
