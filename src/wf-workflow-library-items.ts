/**
 * workflow-library-items.ts — 工作流库条目的唯一映射口（）
 *
 * 真相源 `GET /api/workflows/index` 的文档形状 { page, name, nodeCount, … } →
 * 面板消费的 { id, file, name, node_count, edge_count, saved_at }。画布加载菜单
 * （useWorkflowLoader）与左侧栏的工作流页（NodeLibraryPanel）共用同一份，避免同一映射各写一遍。
 * 2026-11-12：左栏三件统一后，连线数与保存时间也从这里走 —— 此前那一页直读原始文档的
 * edgeCount/savedAt，那就是第二份隐式映射。盘上不区分「用户 / 预设」，条目一律归 user。
 */

/** /api/workflows/index 返回的单条文档（只声明本模块用到的字段） */
export interface WorkflowDocSummary {
  page?: unknown;
  name?: unknown;
  nodeCount?: unknown;
  edgeCount?: unknown;
  savedAt?: unknown;
  /** 宪法②：节点包系统默认工作流旗标（服务端 listWorkflowDocs 直通） */
  systemDefault?: unknown;
}

/** 工作流库面板消费的条目形状 */
export interface WorkflowLibraryItem {
  id: string;
  file: string;
  name: string;
  node_count: number;
  edge_count: number;
  saved_at: string;
  /** 宪法②：节点包系统默认工作流（seed-package-workflows 播种）—— 工作流库据此隐藏删除/重命名 */
  systemDefault: boolean;
}

/** 文档清单 → 面板条目；page 缺失的记录被丢弃（没有打开 key 就点不动，不保留成死条目） */
export function toLibraryItems(docs: unknown): WorkflowLibraryItem[] {
  if (!Array.isArray(docs)) return [];
  return docs
    .map((d) => {
      const doc = (d || {}) as WorkflowDocSummary;
      const page = String(doc.page ?? '');
      const name = String(doc.name ?? page);
      return {
        id: page,
        file: name || page,
        name: name || page,
        node_count: Number(doc.nodeCount) || 0,
        edge_count: Number(doc.edgeCount) || 0,
        saved_at: String(doc.savedAt ?? ''),
        systemDefault: !!doc.systemDefault,
      };
    })
    .filter((it) => it.id !== '');
}
