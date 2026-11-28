// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
// flow/serializer.ts — vue-flow 工作流序列化器：节点图 → ComfyUI prompt JSON（提交 /api/prompt）。
// 形状：{ "节点ID": { class_type, inputs: { 参数名: widget值 | ["源节点ID", 输出端口序号] } } }。
// 规则：widgetValues 直接作字符串；edges 连到别的节点 → [源id, 端口序号]；widget slot 连线覆盖 widget 值；
// widget_type=none 的纯端口不写 widget 值；跳过 _ 开头的内部字段。

import { getNodeDef } from './node-registry.ts';
import { logger } from './core-logger.ts';

// S 批：REST 一律绝对地址（避免依赖 dev proxy，脱离 dev 时相对地址打 :5173 达 8787 后端失败）
import { getHttpBase } from './core-connection-config.ts';
// 拓扑排序的实现只住在 execution-engine（这里只 re-export，理由见下方那段注释与函数本尊）
import { topologicalSort } from './core-execution-engine.ts';
const REST_BASE = (typeof process !== 'undefined' && process.env && process.env.ALPHA_REST_BASE) || getHttpBase();

/**
 * 序列化 vue-flow 节点图为 ComfyUI prompt JSON
 * @param {Array} nodes vue-flow nodes 数组
 * @param {Array} edges vue-flow edges 数组
 * @returns {Object} ComfyUI prompt JSON { node_id: { class_type, inputs } }
 */
export function graphToPrompt(nodes, edges) {
  const prompt = {};

  // 1. 构建边索引: target_node + target_handle → [source_node, source_output_index]
  //    主端口 Handle id = "type:端口类型", widget slot Handle id = "widget:端口名"
  //    source Handle id = "type:端口类型", 需要按端口名查找输出序号
  const edgeIndex = new Map();  // key = `${targetNodeId}||${targetHandleId}` → [sourceNodeId, sourceOutputIndex]
  for (const edge of edges) {
    const key = edge.target + '||' + (edge.targetHandle || '');
    const sourceOutputIndex = computeOutputIndex(edge.source, edge.sourceHandle, nodes);
    edgeIndex.set(key, [edge.source, sourceOutputIndex]);
  }

  // 2. 为每个节点生成 prompt 条目
  for (const node of nodes) {
    const nodeDef = getNodeDef(node.type);
    if (!nodeDef) {
      console.warn('[Serializer] 跳过未知节点类型:', node.type, '(id=' + node.id + ')');
      continue;
    }

    const inputs = {};
    const widgetValues = node.data?.widgetValues || {};
    const inputOrder = nodeDef.input_order || { required: [], optional: [] };
    const allInputNames = [
      ...(inputOrder.required || []),
      ...(inputOrder.optional || []),
    ].filter(n => !n.startsWith('_'));

    // 收集每个输入的值
    for (const inputName of allInputNames) {
      // 先查连接 (主端口 type:xxx 或 widget slot widget:xxx)
      // 主端口: targetHandle = "type:端口类型", 但同一个输入可能有多个端口类型...
      // 实际上 vue-flow 中一个 Handle 只能连一条边 (单输入单输出), 所以 targetHandle 唯一
      // 我们需要扫描所有可能的 targetHandle 找到这个输入的连接

      // 主端口连接: targetHandle 以 "type:" 开头
      // handle id 约定 (与 node-registry createHandle 一致): "type:端口名:端口类型"
      //   主输入端口: type:<输入名>:<类型>   (如 type:user_prompt:STRING)
      //   widget slot: widget:<输入名>       (如 widget:user_prompt)
      const portType = nodeDef.input_port_types?.[inputName] || 'STRING';
      const mainHandleId = 'type:' + inputName + ':' + portType;
      const widgetHandleId = 'widget:' + inputName;

      const mainKey = node.id + '||' + mainHandleId;
      const widgetKey = node.id + '||' + widgetHandleId;

      const mainConn = edgeIndex.get(mainKey);
      const widgetConn = edgeIndex.get(widgetKey);

      if (mainConn) {
        // 主端口连接: 用连接值覆盖
        inputs[inputName] = mainConn;
      } else if (widgetConn) {
        // widget slot 连接: 用连接值覆盖 widget 值
        inputs[inputName] = widgetConn;
      } else {
        // 无连接: 用 widget 值
        // 跳过纯端口输入 (widget_type="none") — 它们没有 widget 值
        const widget = getWidget(nodeDef, inputName);
        const wtype = widget?.[1]?.widget_type;
        if (wtype === 'none') continue;
        if (widgetValues[inputName] !== undefined && widgetValues[inputName] !== '') {
          inputs[inputName] = String(widgetValues[inputName]);
        }
      }
    }

    prompt[node.id] = {
      class_type: node.type,
      inputs,
    };
  }

  return prompt;
}

/**
 * 计算源节点输出端口的序号
 * vue-flow edge.sourceHandle = "type:端口名:端口类型", 需要查找该端口名在节点输出列表中的位置
 * @param {string} sourceNodeId 源节点 ID
 * @param {string} sourceHandleId 源 Handle id ("type:端口名:端口类型")
 * @param {Array} nodes 节点列表
 * @returns {number} 输出端口序号 (0-based)
 */
function computeOutputIndex(sourceNodeId, sourceHandleId, nodes) {
  const sourceNode = nodes.find(n => n.id === sourceNodeId);
  if (!sourceNode) return 0;
  const nodeDef = getNodeDef(sourceNode.type);
  if (!nodeDef) return 0;

  const outputNames = nodeDef.output_name || nodeDef.output || [];
  // sourceHandleId = "type:端口名:端口类型" → 取第二段 = 端口名
  if (!sourceHandleId || !sourceHandleId.startsWith('type:')) return 0;
  const parts = sourceHandleId.split(':');
  const portName = parts[1] || '';

  // 按输出端口名找到序号 (输出名唯一)
  const idx = outputNames.indexOf(portName);
  return idx >= 0 ? idx : 0;
}

/**
 * 从节点定义中获取指定输入的 widget 配置
 * @param {Object} nodeDef 节点定义
 * @param {string} inputName 输入名
 * @returns {Array|null} widget 配置 [类型, meta]
 */
function getWidget(nodeDef, inputName) {
  if (!nodeDef.input) return null;
  if (nodeDef.input.required && nodeDef.input.required[inputName]) {
    return nodeDef.input.required[inputName];
  }
  if (nodeDef.input.optional && nodeDef.input.optional[inputName]) {
    return nodeDef.input.optional[inputName];
  }
  return null;
}

/**
 * I2: 把页面布局数据并入蓝图工作流对象 (持久化)
 * @param {Object} workflow vue-flow 工作流对象 {version, name, nodes, edges}
 * @param {Object|null} layout 页面布局 { mode, blocks:[{id,x,y,width,height}] }
 * @returns {Object} 含 layout 字段的工作流对象
 */
export function embedLayout(workflow, layout) {
  if (!workflow || typeof workflow !== 'object') return workflow;
  if (!layout) return workflow;
  return { ...workflow, layout: JSON.parse(JSON.stringify(layout)) };
}

/**
 * I2: 从蓝图工作流对象提取页面布局数据 (反序列化还原)
 * @param {Object} workflow 含 layout 字段的工作流对象
 * @returns {Object|null} 页面布局 或 null
 */
export function extractLayout(workflow) {
  if (!workflow || typeof workflow !== 'object') return null;
  return workflow.layout || null;
}

/**
 * 拓扑排序 —— **实现只有一份**，在 `execution-engine.ts`，这里只 re-export。
 * 本文件 2026-10-27 之前自带一份，与那边同名同签名却**语义不同**：就绪表走 FIFO（兄弟按边数组先后跑，
 * 那边刻意非 FIFO）、不跳 `widget:` 伪边、未知节点自动补表。同一张图排出两个顺序，而错序不报错、
 * 只是跑错 —— 这类分歧事后查不出来，是这次合并的唯一理由。锁钉的是 `toBe`（同一个函数对象）。
 * ⚠ 返回值形状跟着变：从前 `string[]`，现在 `{ order, cycle }`。有意为之，依据是零真实消费者
 * （`submitWorkflow` 已不承载执行语义，`AlphaSerializer` 只是 devtools 面，全仓无 import）；
 * 顺手修了 `shims-modules.d.ts` 里把返回写成 `string[]` 的旧声明。附带好处：`cycle` 现在拿得到。
 */
export { topologicalSort };

/**
 * 提交工作流到后端执行
 * @param {Array} nodes vue-flow nodes 数组
 * @param {Array} edges vue-flow edges 数组
 * @returns {Promise<Object>} 后端响应 { prompt_id, result }
 */
export async function submitWorkflow(nodes, edges) {
  // ─── platform-05: 非执行路径声明 ───
  // 本函数 POST /api/prompt 已于 platform-05 改为 410（后端图执行下线，执行统一到前端
  // executeGraph，用户 2026-09-09 拍板）。保留导出仅为 window.AlphaSerializer 调试面兼容，
  // 不再承载任何执行语义。
  const prompt = graphToPrompt(nodes, edges);
  logger.info('Serializer', 'graphToPrompt 输出:', prompt);

  // 携带 vue-flow 原始图 (nodes+edges) 供后端调试查看（后端已 410，不执行）。
  // prompt (ComfyUI 格式) 保留供兼容/调试.
  const body = JSON.stringify({
    prompt,
    nodes: JSON.parse(JSON.stringify(nodes)),
    edges: JSON.parse(JSON.stringify(edges)),
  });

  const resp = await fetch(`${REST_BASE}/api/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });

  if (!resp.ok) {
    const err = await resp.text();
    throw new Error('提交工作流失败: ' + err);
  }

  const result = await resp.json();
  logger.info('Serializer', '后端响应:', result);
  return result;
}

// 暴露调试 API
if (typeof window !== 'undefined') {
  window.AlphaSerializer = {
    graphToPrompt,
    topologicalSort,
    submitWorkflow,
  };
}
