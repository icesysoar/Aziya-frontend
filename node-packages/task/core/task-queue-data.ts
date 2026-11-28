// node-editor/queue-data.ts — S2.1 CanvasPanel 队列数据解析纯函数（拆分自 CanvasPanel.js）
// ============================================================================
// 纯函数：将 /api/queue 原始响应归一化为 { stats, tasks }，不依赖任何 UI 状态。
// ============================================================================

interface QueueInfo {
  status?: string;
  [key: string]: unknown;
}

interface QueueStats {
  running: number;
  pending: number;
  completed: number;
  failed: number;
}

interface QueueRaw {
  queue_stats?: Record<string, number>;
  Running?: unknown[];
  Pending?: unknown[];
  Failed?: unknown[];
}

interface QueueResult {
  stats: QueueStats;
  tasks: QueueInfo[];
}

/**
 * 解析队列 API 响应 → 归一化统计与任务列表。
 */
export function parseQueueData(data?: QueueRaw): QueueResult {
  const qs = data?.queue_stats || {};
  const stats: QueueStats = {
    running: qs.running || 0,
    pending: qs.pending || 0,
    completed: qs.completed || 0,
    failed: qs.failed || 0,
  };
  const tasks: QueueInfo[] = [];
  (data?.Running || []).forEach((item) => {
    // item[2] 为任务信息（% 进度 / 任务对象）
    const arr = item as unknown[];
    const info: QueueInfo = (arr[2] as QueueInfo) || {};
    info.status = info.status || 'running';
    tasks.push(info);
  });
  (data?.Pending || []).forEach((item) => {
    const arr = item as unknown[];
    const info: QueueInfo = (arr[2] as QueueInfo) || {};
    info.status = 'pending';
    tasks.push(info);
  });
  (data?.Failed || []).forEach((item) => {
    const arr = item as unknown[];
    const info: QueueInfo = (arr[2] as QueueInfo) || (item as QueueInfo) || {};
    info.status = info.status || 'failed';
    tasks.push(info);
  });
  return { stats, tasks };
}
