// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
/**
 * board-connectivity.ts — 板块「可渲染」判定（接口级，nodes-66 V2 收敛后的唯一残留）。
 * - connectedNodeIds：通过节点能力包数据端口接入的节点 id 集合。
 * - renderableBoardIds：可渲染板块 = 已接通 ∪ 声明 standalone（page-renderer 唯一消费方）。
 * 布局真源已统一为节点几何（position/size），旧的栏/段/栅格表示已随 board-layout.ts 退役。
 */

import { getNodeCapability } from './node-capability.ts';

// nodes-31 V1b-2 接口级判定: handle id 约定 "type:端口名:端口类型" (取名段 = index 1)。
function handlePortName(handle) {
  if (!handle || typeof handle !== 'string') return '';
  const parts = handle.split(':');
  return parts.length >= 2 ? parts[1] : '';
}

/**
 * nodes-31 V1b-2 接口级判定: 某节点是否为另一「目标节点」的数据端口 (ports.input 派生,
 * = capabilityToNodeDef 的 input.optional) 输入到该目标节点。
 * 仅当 targetHandle 端口名属于目标节点能力包 canvas.ports.input 时, 该目标节点才算「已接通」;
 * widget 派生端口 (input.required, 配置项) 连线不算数据接口。
 * @param {object} edge 一条边
 * @returns {string|null} 命中的数据端口名; 否则 null
 */
function dataPortHit(edge) {
  if (!edge || edge.target == null) return null;
  const port = handlePortName(edge.targetHandle);
  return port || null;
}

/**
 * nodes-31 V1b-2: 返回「通过数据接口接入」的节点 id 集合 (接口级, 非节点级)。
 * 规则: 存在一条边 target === 节点 id, 且 targetHandle 解析的端口名属于该节点能力包
 * canvas.ports.input (纯数据端口) → 计入。widget 派生连线 (input.required) 不计;
 * 无能力包或非数据端口 → 不计。
 * @param {Array} nodes 画布节点
 * @param {Array} edges 画布边
 * @returns {Set<string>} 通过数据接口接入的节点 id 集合
 */
function connectedNodeIds(nodes, edges) {
  const byId = new Map((nodes || []).map((n) => [n.id, n]));
  const connected = new Set();
  for (const e of edges || []) {
    const targetId = (e && e.target) ?? null;
    if (targetId == null) continue;
    const targetNode = byId.get(targetId);
    // 接口级: 目标节点必须有能力包数据端口, 且该边的 targetHandle 命中它
    if (!targetNode) continue;
    const port = dataPortHit(e);
    if (!port) continue;
    const cap = getNodeCapability(targetNode.data?.nodeType || targetNode.type);
    const inputPorts = cap && cap.canvas && cap.canvas.ports && cap.canvas.ports.input;
    if (inputPorts && typeof inputPorts === 'object' && Object.prototype.hasOwnProperty.call(inputPorts, port)) {
      connected.add(targetId);
    }
  }
  return connected;
}

/**
 * 群聊连线门控: 端口级判定 —— 是否存在一条边 target === nodeId
 * 且 targetHandle 命中指定数据端口名 (比 connectedNodeIds 的「任一端口语义」更严:
 * composer 只接 injection 不算通, 必须接上 channel)。
 * @param {string|null|undefined} nodeId 目标节点 id
 * @param {Array} edges 画布边
 * @param {string} portName 数据端口名 (capability.canvas.ports.input 的 key)
 * @returns {boolean} 该端口是否有真实入线
 */
export function portConnected(nodeId, edges, portName) {
  if (!nodeId || !portName) return false;
  for (const e of edges || []) {
    if (e && e.target === nodeId && handlePortName(e.targetHandle) === portName) return true;
  }
  return false;
}

// ─── nodes-46: 可渲染板块判定 (声明式放行) ────────────────────────────────
/**
 * nodes-46: 某节点类型是否声明「可独立渲染」(无需数据接口连线即参与应用态渲染)。
 * 判据 = 该类型能力包 usage.layout.standalone === true。
 * 语义: 配置型板块 (左右栏等) 由 widget 配置驱动、无上游数据源,
 * 设计上支持「未接通时回落 widget 渲染」(见 page-renderer 板块构建注释),
 * 故不设「必须存在入线」门槛。
 * @param {string|null|undefined} type 节点类型
 * @returns {boolean} 是否声明独立渲染
 */
function isStandaloneRenderable(type) {
  const cap = getNodeCapability(type);
  const layout = cap && cap.usage && cap.usage.layout;
  return !!(layout && layout.standalone === true);
}

/**
 * nodes-46: 返回应用态「可渲染板块」的节点 id 集合
 * = 已通过数据接口接入的节点 (connectedNodeIds) ∪ 声明独立渲染的板块 (usage.layout.standalone)。
 * 调和两条既有规则: 「未接通不占 zone」(nodes-31 V1b) 与「未接通回落 widget」
 * (page-renderer 板块构建)。仅对显式声明 standalone 的配置型板块放行,
 * 其余板块仍保留「未连通不参与排布」的原设计, 避免误伤。
 * 消费方: page-renderer.hasBoardNodes (唯一)。
 * @param {Array} nodes 画布节点
 * @param {Array} edges 画布边
 * @returns {Set<string>} 可渲染板块节点 id 集合
 */
export function renderableBoardIds(nodes, edges) {
  const renderable = connectedNodeIds(nodes, edges);
  for (const n of nodes || []) {
    if (!n || n.id == null) continue;
    if (isStandaloneRenderable(n.data?.nodeType || n.type)) renderable.add(n.id);
  }
  return renderable;
}
