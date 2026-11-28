/**
 * versioning.ts — 工作流版本化 (F6)
 * 纯函数: 序列化 / 创建快照 / 版本比对, 不依赖 DOM, 便于单测。
 * 持久化由 ui-store 通过 localStorage 适配器接入。
 */

interface RawNodeData {
  nodeType?: string;
  widgetValues?: unknown;
  label?: string;
  isExit?: boolean;
}

interface RawNode {
  id?: string;
  type?: string;
  position?: unknown;
  data?: RawNodeData;
}

interface RawEdge {
  id?: string;
  source?: string;
  target?: string;
  sourceHandle?: string;
  targetHandle?: string;
}

interface SerializedNode {
  id?: string;
  type?: string;
  position?: unknown;
  data: {
    nodeType?: string;
    widgetValues: unknown;
    label?: string;
    isExit?: boolean;
  };
}

interface SerializedEdge {
  id?: string;
  source?: string;
  target?: string;
  sourceHandle?: string;
  targetHandle?: string;
}

export interface WorkflowVersion {
  id: string;
  name: string;
  createdAt: number;
  nodes: SerializedNode[];
  edges: SerializedEdge[];
}

export interface VersionDiff {
  added: string[];
  removed: string[];
  changed: string[];
}

/** 深拷贝 + 清洗, 去掉运行期瞬态字段 (如节点状态/选中态) */
function serializeGraph(
  nodes?: RawNode[],
  edges?: RawEdge[],
): { nodes: SerializedNode[]; edges: SerializedEdge[] } {
  const cleanNode = (n: RawNode): SerializedNode => ({
    id: n.id,
    type: n.type,
    position: n.position,
    data: {
      nodeType: n.data?.nodeType,
      widgetValues: JSON.parse(JSON.stringify(n.data?.widgetValues ?? null)),
      label: n.data?.label,
      isExit: n.data?.isExit,
    },
  });
  const cleanEdge = (e: RawEdge): SerializedEdge => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle,
    targetHandle: e.targetHandle,
  });
  return {
    nodes: (nodes || []).map(cleanNode),
    edges: (edges || []).map(cleanEdge),
  };
}

/** 生成版本快照 */
export function createVersion(name?: string, nodes?: RawNode[], edges?: RawEdge[]): WorkflowVersion {
  const { nodes: cn, edges: ce } = serializeGraph(nodes, edges);
  return {
    id: `ver_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: name || `版本 ${new Date().toLocaleString()}`,
    createdAt: Date.now(),
    nodes: cn,
    edges: ce,
  };
}

/** 基于节点 id 比对两个版本 */
