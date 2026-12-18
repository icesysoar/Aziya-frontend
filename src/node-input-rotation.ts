// node-input-rotation.ts — Shift+R 旋转输入连接（Houdini 21.0.440）。
// 口径逐行抄本机 houdini/python3.11libs/nodegraphutils.py:1098-1129 rotateInputs：
//   first_input = inputs[0] if inputIndex()==0（摘出 0 号口连接）
//   last = max(conn.inputIndex())（剩余连接中的最大口）
//   if last > 0: 对每个 i in 0..last-1，把 i+1 号口的连接挪到 i（缺口则清空）；
//               最后把 first_input 放到 last 号口（没有就清空）。
// 等价表述：已连接口整体向 0 方向循环左移一格，最大已用口作环的回绕点；缺口保持空；只有一个连接时不动。
// 官方页 wire.html → Reordering inputs → "Quickly rotate input order ... Shift+R"。

export interface RotationEdge {
  id?: unknown;
  source?: unknown;
  sourceHandle?: string | null;
  target?: unknown;
  targetHandle?: string | null;
  [k: string]: unknown;
}

/**
 * 旋转某节点已连接输入口（只改这些入边的 targetHandle；端口位置/节点定义/其它边都不动）。
 * @param targetId 选中节点 id
 * @param edges 全量边（只读，不改原对象）
 * @param inputHandles 该节点输入口 handleId 的有序表（槽位 0..n-1，来自 def.input_order）
 * @returns 新边数组；无变化返回原数组引用（便于幂等判定）
 */
export function rotateInputConnections(
  targetId: unknown,
  edges: readonly RotationEdge[],
  inputHandles: readonly string[],
): RotationEdge[] {
  const slotOf = new Map<string, number>();
  inputHandles.forEach((h, i) => slotOf.set(String(h), i));
  const tid = String(targetId);
  // 只看指向目标节点、且 handle 在输入口表里的边；别家节点/出边/脏 handle 原样带走
  const incoming = edges
    .map((e, i) => ({ e, i, slot: slotOf.get(String(e.targetHandle ?? '')) }))
    .filter((x) => String(x.e.target) === tid && x.slot !== undefined)
    .sort((a, b) => (a.slot as number) - (b.slot as number) || a.i - b.i);
  if (incoming.length === 0) return edges as RotationEdge[];

  const first = incoming.find((x) => x.slot === 0);
  // last = 除 0 号口外最大已用口（对齐 rotateInputs：first_input 已从 inputs 摘出再算 last）
  const others = incoming.filter((x) => x.slot !== 0);
  const last = others.length ? (others[others.length - 1].slot as number) : -1;
  if (last <= 0) return edges as RotationEdge[]; // 单连接（含仅 0 口）⇒ Houdini 不动

  const newSlot = new Map<number, number>();
  for (const x of others) newSlot.set(x.slot as number, (x.slot as number) - 1);
  if (first) newSlot.set(0, last);

  return edges.map((e, i) => {
    const hit = incoming.find((x) => x.i === i);
    if (!hit) return e;
    const to = newSlot.get(hit.slot as number);
    if (to === undefined || to === hit.slot) return e;
    return { ...e, targetHandle: inputHandles[to] };
  });
}
