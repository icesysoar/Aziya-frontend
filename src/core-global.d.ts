// 画布实时图同步: CanvasPanel watch([nodes, edges]) 深拷贝写入,
// 聊天发送时携带, 后端直接执行画布工作流 (无需点运行)
export {};
declare global {
  interface Window {
    __APP_MOUNTED__?: boolean
    __NODE_PAGE?: string
    __canvasReloadNodeDefs?: () => Promise<void>
    __NODE_GRAPH?: {
      nodes: Array<{ id: string; type: string; position: { x: number; y: number }; data: Record<string, unknown> }>;
      edges: Array<{ id: string; source: string; target: string; sourceHandle: string | null; targetHandle: string | null }>;
    } | null;
    __NODE_GRAPH_AT?: number;
  }
}