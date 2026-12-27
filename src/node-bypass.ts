// 节点忽略 (Bypass) —— 「这颗这一轮不执行，但它经手的活不该消失」
// 但引擎一个字都不读、存盘白名单也不带它 ⇒ 那是一个**假开关**：切了没反应、刷新还没了。
// 本文件是那缺失的芯。
// 语义取 ComfyUI 的 Bypass：被忽略的节点**不执行**，它的入边按端口**短路**到它的出边，
// 于是下游拿到的仍是真上游值，整图照常跑通。
// 刻意不做「透传到同名端口」那种近似 —— 端口名对不上就是丢数据，而丢数据会一路往下传。
// 纯函数、零 I/O、不依赖 vue。浏览器执行面与机器面 (src/mock/run-surface.ts) 调的是
// 同一个 executeGraph ⇒ 两边自动同形（人机同一契约，§1.6）。

export interface GraphEdgeLike {
  id?: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  [key: string]: unknown;
}

export interface GraphNodeLike {
  id: string;
  data?: Record<string, unknown> | null;
  [key: string]: unknown;
}

export interface BypassResult {
  /** 去掉被忽略节点后的可执行节点集（没命中忽略时**返回原数组引用**，不重造） */
  nodes: GraphNodeLike[];
  /** 短路后的边集（同上） */
  edges: GraphEdgeLike[];
  /** 被忽略的节点 id，供调用方如实上报（日志 / 状态文案 / 清陈旧结果） */
  bypassed: string[];
  /**
   * 被**静音**的节点 id（ComfyUI 的 Mute，`mode:4`）。与 bypassed 分两格报，因为语义不一样：
   * 忽略会把进线短路到出线（下游照拿真上游值），静音**不短路** —— 它的产物就是不存在，
   * 下游必填口拿不到值要报错、可选口回落到自己的缺省值。合并成一格就是拿一种语义说两种事。
   */
  muted: string[];
}

/**
 * 唯一判据：这一颗是不是被静音了（ComfyUI 的 Mute）。同样只认真布尔 true。
 * 来源是导入通路（`converter.ts` 把 lite-graph 的 `mode:4` 写成 `data.muted`），
 * 此前引擎一个字都不读 ⇒ 从别人那张整合图导进来的「他静音掉的那几颗」在我们这照跑，
 * 那就是**两张图行为不一样**（2026-10-10 实测：那张图静音了三颗）。
 */
export function isNodeMuted(node: { data?: Record<string, unknown> | null } | null | undefined): boolean {
  return node?.data?.muted === true;
}

/**
 * 唯一判据：这一颗是不是被用户忽略了。只认真布尔 true，其他一律「没忽略」。
 * 参数刻意只要求 `data` —— 三个消费者（引擎短路 / 存盘读写 / 画布挂类）手里拿的对象形状
 * 各不相同（vue-flow 的 props、盘上文档、画布节点），要求它们都有 `id` 只会逼人绕开这一处。
 */
export function isNodeBypassed(node: { data?: Record<string, unknown> | null } | null | undefined): boolean {
  return node?.data?.bypass === true;
}

/**
 * widget slot 边不参与数据传递（引擎 collectInputs / topologicalSort 都是这么判的）。
 * 判据必须与那两处同一个口径，否则短路出来的边会被下游当成数据边去取值。
 */
function isWidgetEdge(e: GraphEdgeLike): boolean {
  return String(e.targetHandle ?? '').startsWith('widget:');
}

/** 把「这条边已经跨过了谁」并起来（顺序稳定、去重；非数组的一律当没有）。 */
function unionIds(...vals: unknown[]): string[] {
  const out: string[] = [];
  for (const v of vals) {
    const list = Array.isArray(v) ? v : [v];
    for (const id of list) {
      if (typeof id === 'string' && id && !out.includes(id)) out.push(id);
    }
  }
  return out;
}

/**
 * 把被忽略的节点从图里摘掉，并把「进它的边」与「它出去的边」两两短路。
 *
 * 连续多颗被忽略的节点会链式收敛（B1 的入边最终接到 B2 的出边的下游），实现方式是
 * 反复扫描直到没有任何边还碰着被忽略的节点；扫描次数有上界，**环不会让这里死循环**。
 *
 * @param nodes 画布/文档里的节点数组
 * @param edges 对应的边数组
 */
export function applyBypass(
  nodes: GraphNodeLike[],
  edges: GraphEdgeLike[],
): BypassResult {
  const bypassed = (nodes || []).filter(isNodeBypassed).map(n => n.id);
  // 静音那一批单独算，而且**不走下面的短路**：ComfyUI 的 Mute 是「这颗连同它的产物一起没了」，
  // 不是「接线跨过它」。两批都没命中才原样返回引用（不重造数组，调用方按引用判等）。
  const muted = (nodes || []).filter(isNodeMuted).map(n => n.id);
  if (bypassed.length === 0 && muted.length === 0) return { nodes, edges, bypassed: [], muted: [] };

  const off = new Set(bypassed);
  let working = (edges || []).filter(Boolean);
  // 上界：每一趟至少消掉一条「碰着忽略节点」的边，或提前退出。
  let passes = working.length + bypassed.length + 1;
  // 短路边的 id 计数器：id 只活在执行副本上（serializeEdges 的白名单不带它），
  // 但仍要唯一，否则 vue-flow / 测试按 id 去重会吃掉一条边。
  let seq = 0;

  while (passes-- > 0) {
    const hit = bypassed.find(id => working.some(e => e.source === id || e.target === id));
    if (!hit) break;

    let ins = working.filter(e => e.target === hit && !isWidgetEdge(e));
    const outs = working.filter(e => e.source === hit && !isWidgetEdge(e));
    // Houdini Sop/merge: "Bypassing this node causes it to only export the first input."
    // 合并节点被忽略时只短路第一条进线；其余节点仍按 ComfyUI 全进线短路，语义不变。
    // 判据用节点 type（与 cook-acceptance 的 rnode 一致），拿不到就当非合并。
    const hitNode = (nodes || []).find(n => n.id === hit);
    const hitType = hitNode && (hitNode as { type?: unknown }).type;
    const hitNodeType = hitNode && hitNode.data && (hitNode.data as Record<string, unknown>).nodeType;
    if ((hitType === '合并' || hitNodeType === '合并') && ins.length > 1) ins = ins.slice(0, 1);
    // 所有碰着这一颗的边（含 widget slot 边）一律摘除：它不执行，挂在它身上的边就是悬垂边。
    const rest = working.filter(e => e.source !== hit && e.target !== hit);

    const spliced: GraphEdgeLike[] = [];
    for (const i of ins) {
      for (const o of outs) {
        // 上游就是下游自己 ⇒ 短路会造出自环，跳过（宁可丢一条边也不制造环）。
        if (i.source === o.target) continue;
        spliced.push({
          // 出边那一半决定进入目标节点的样式/类型，所以以它为底。
          ...o,
          id: `bp${++seq}:${o.id ?? hit}`,
          source: i.source,
          sourceHandle: i.sourceHandle ?? null,
          // 诊断位：这条边跨过了哪些被忽略的节点。链式短路要**两边并起来**再挂上 hit ——
          // 只记一半会让这份诊断说错话（这条边其实穿过了 B1 和 B2，而它只写得出 B1）。
          bypassedVia: unionIds(
            i.bypassedVia,
            o.bypassedVia,
            hit,
          ),
        });
      }
    }
    working = spliced.length ? [...rest, ...spliced] : rest;
  }

  const gone = new Set([...off, ...muted]);
  return {
    nodes: (nodes || []).filter(n => !gone.has(n.id)),
    // 静音那颗的边必须一起摘：节点已从执行集里没了，留着边就是悬垂边
    // （下游要的是一段根本不存在的产物，而不是「拿到一个空值」—— 那两种情况报错不一样）。
    edges: working.filter(e => !gone.has(e.source) && !gone.has(e.target)),
    bypassed,
    muted,
  };
}

/** 外壳开关驱动的 bypass：按 toggles[nodeId] 给内部节点打/摘 data.bypass，节点与边数组不增删 */
export function applyShellToggleBypass(
  graph: { nodes?: GraphNodeLike[]; edges?: GraphEdgeLike[] },
  toggles: Record<string, boolean> | null | undefined,
): { nodes: GraphNodeLike[]; edges: GraphEdgeLike[]; bypassed: string[] } {
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const edges = Array.isArray(graph?.edges) ? graph.edges : [];
  const map = toggles && typeof toggles === 'object' ? toggles : {};
  const bypassed: string[] = [];
  let changed = false;
  const out = nodes.map((n) => {
    if (!n || typeof n !== 'object') return n;
    const id = String(n.id ?? '');
    if (!Object.prototype.hasOwnProperty.call(map, id)) return n;
    const want = map[id] === true;
    const data = n.data && typeof n.data === 'object' ? n.data : {};
    const currently = data.bypass === true;
    if (want) bypassed.push(id);
    if (want === currently) return n;
    changed = true;
    if (want) return { ...n, data: { ...data, bypass: true } };
    const nextData = { ...data };
    delete nextData.bypass;
    return { ...n, data: nextData };
  });
  return { nodes: changed ? out : nodes, edges, bypassed };
}
