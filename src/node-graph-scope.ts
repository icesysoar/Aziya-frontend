// ============================================================================
// 运行范围裁剪 —— 「只跑到这一颗」（ComfyUI 的 Queue Prompt 到指定节点）
// ============================================================================
// 此前画布只有一个「selected」运行模式，而它的实现是**把跨边界的边整条砍掉**
// (use-workflow-runner.ts:82)，于是选中的那颗拿不到上游值 —— 无边即空端口，
// 必填闸当场报「缺少必填输入端口」。那不是「只跑选中」，那是「把选中孤立起来跑」。
//
// 本文件给的是另一半：**目标 ∪ 目标的全部祖先**。上游照常执行（值是真算出来的），
// 目标之外的下游不参与（不烧它们的耗时与配额）。
//
// 纯函数、零 I/O。执行面（浏览器 executeGraph）与机器面（mock/run-surface）共读同一处。
// ============================================================================

import type { GraphEdgeLike } from './node-bypass.ts';

/** widget slot 边不传数据 ⇒ 不参与祖先判定（与 collectInputs / topologicalSort 同口径） */
function isWidgetEdge(e: GraphEdgeLike): boolean {
  return String(e.targetHandle ?? '').startsWith('widget:');
}

/**
 * 从 targetIds 出发，沿边**反向**走一遍，收集所有能影响到它们的节点。
 *
 * @param edges    已经在生效图上的边（调用方应先做完 Bypass 短路再传进来 —— 顺序反了
 *                 就会把「被忽略的那颗」当成祖先去执行，那是用户明确说不要的东西）
 * @param targetIds 要单独输出的节点 id
 * @returns 该跑的节点集合（含 targetIds 本身；环不会死循环，每个 id 只入队一次）
 */
export function ancestorClosure(
  edges: GraphEdgeLike[],
  targetIds: readonly string[],
): Set<string> {
  const keep = new Set<string>();
  // 反向邻接：target → [source…]
  const preds = new Map<string, string[]>();
  for (const e of edges || []) {
    if (!e || isWidgetEdge(e)) continue;
    const list = preds.get(e.target) || [];
    list.push(e.source);
    preds.set(e.target, list);
  }

  const queue: string[] = [];
  for (const id of targetIds || []) {
    if (!id || keep.has(id)) continue;
    keep.add(id);
    queue.push(id);
  }
  while (queue.length) {
    const id = queue.shift() as string;
    for (const p of preds.get(id) || []) {
      if (keep.has(p)) continue;
      keep.add(p);
      queue.push(p);
    }
  }
  return keep;
}
