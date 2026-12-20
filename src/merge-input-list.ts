/**
 * merge-input-list.ts — Houdini Sop/merge 节点下方「multi input 白框」的数据源（票 04 / D4）
 *
 * 一手依据（SideFX 官方论坛 topic/40854，grayOlorin/graham）：
 *   > "Houdini switches the input plug to the multi input, and you get the white box
 * *    at the bottom listing all your inputs and their order"
 * 即：merge 画布上只有**一个** multi-input 口；白框逐行列出已接进来的输入及其顺序，
 *     行数 = 入线数，框随入线变化。
 *
 * 判据：
 *   · 只收 target === mergeNodeId 且落在 IN 口的边（widget 边排除）；
 *   · 顺序 = 边的连接顺序（Houdini "inputs are filled up consecutively"）；
 *   · label = 源节点的显示名（data.label / display_name / type / id 兜底）；
 *   · 上限 MERGE_MAX_INPUTS：超出的行不画（执行器另会抛错），此处只做呈现收口。
 *
 * 纯函数：不碰 Vue、不碰 DOM，便于单测与复用。
 */
import { MERGE_MAX_INPUTS } from './core-nodes.ts';

export interface MergeInputEntry {
  order: number;
  label: string;
  sourceId: string;
  /** 该输入对应的边 id（与边组件按同一顺序匹配，用于把线端点排到长条槽位） */
  edgeId: string;
}

/** 从源节点取显示名：与画布节点名同一口径（data.label → display_name → type → id）。 */
function sourceLabel(node: any, id: string): string {
  const data = node && node.data ? node.data : {};
  const label = data.label || data.display_name || (data.nodeType && String(data.nodeType)) || node?.type || id;
  return String(label || id);
}

/** 边是否落在某输入端口的 handle 上（与 node-bypass.ts 同口径：targetHandle 带 widget: 或 type:名:类型）。 */
export function inputEdgeMatchesPort(e: any, portName: string = 'IN'): boolean {
  const h = String(e && e.targetHandle ? e.targetHandle : '');
  if (h.startsWith('widget:')) return false;
  // 旧边可能没写 targetHandle：只有默认 IN 口认，其它端口不猜
  if (!h) return portName === 'IN';
  // vue-flow 落库的手柄是 `type:IN:DATA`（portHandleId 的真格式）；旧测试里的裸 `IN` / `IN:...` 也认。
  if (h === portName || h.startsWith(portName + ':')) return true;
  if (h.startsWith('type:')) return h.split(':')[1] === portName;
  return false;
}

/** 某节点某输入端口上的全部边，顺序 = 边表连接顺序（multi-input 白框与长条落位共用这一份）。 */
export function inputEdgesForPort(edges: unknown, targetId: string, portName: string = 'IN'): any[] {
  if (!Array.isArray(edges) || !targetId) return [];
  const out: any[] = [];
  for (const e of edges as any[]) {
    if (!e || String(e.target) !== String(targetId)) continue;
    if (!inputEdgeMatchesPort(e, portName)) continue;
    out.push(e);
  }
  return out;
}

/**
 * 生成 merge 节点下方的输入列表。
 * @param edges    vue-flow 的边表（任何带 source/target/targetHandle 的对象数组）
 * @param nodes    vue-flow 的节点表（用于取源节点显示名）
 * @param mergeId  合并节点 id
 * @returns 按连线顺序排列的条目；无入线返回空数组
 */
export function mergeInputList(edges: unknown, nodes: unknown, mergeId: string): MergeInputEntry[] {
  if (!Array.isArray(edges) || !mergeId) return [];
  const nodeMap = new Map<string, any>();
  if (Array.isArray(nodes)) {
    for (const n of nodes) if (n && n.id != null) nodeMap.set(String(n.id), n);
  }
  const out: MergeInputEntry[] = [];
  for (const e of inputEdgesForPort(edges, mergeId, 'IN')) {
    const sourceId = String(e.source ?? '');
    out.push({
      order: out.length + 1,
      label: sourceLabel(nodeMap.get(sourceId), sourceId),
      sourceId,
      edgeId: String(e.id ?? ''),
    });
    if (out.length >= MERGE_MAX_INPUTS) break;
  }
  return out;
}
