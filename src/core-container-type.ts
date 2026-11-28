/**
 * container-type.ts — 「容器」实例子图节点类型 id 的唯一定义处（，2026-10-04）。
 * ============================================================================
 * 零依赖叶子，前后端共读：后端执行器（src/mock/stock-pipeline-container.ts）、
 * run-surface 的登记键、前端画布代理（node-packages/stock-pipeline）共用同一常量。
 * 为什么不散写字面量：R18 门禁按 `type: '…'` 形状扫包源码里的中文 id，散写既是对账
 * 噪音也是第二真相源（§0 硬规则 2）。
 * 注：'容器' 是画布内建壳类型的历史 id（CJK，不在 R18 冻结名单也不入 LEGACY_TYPE_NAMES
 * —— 它不是本仓注册过的节点契约，是转换器 useInstanceContainer 落盘的既成形状）。
 * ============================================================================
 */
export const CONTAINER_TYPE = '容器'

/**
 * 「哪些类型该按容器壳画」—— 判据只这一处（画布与锁共读）。
 * 住在这个零依赖叶子里而不是 node-registry：判据只看节点数据、不需要任何组件，
 * 而 registry 那一头连着整串 .vue —— 让一把纯判据的锁去拖那些，等于给下一个改渲染的人添假故障。
 * 条件只有一个：图里真有过带 `data.subgraph` 的那一型。刻意不看类型名白名单 ——
 * 否则每加一颗容器型能力包都要回来改这张表，那就是第二条真相源。
 */
type SubgraphBearingNode = { type?: unknown; data?: { subgraph?: unknown } | null } | null | undefined
export function containerTypeKeysFrom(nodes: readonly SubgraphBearingNode[] | null | undefined): string[] {
  const out: string[] = [];
  for (const n of nodes || []) {
    const t = String(n?.type ?? '');
    if (!t) continue;
    if (out.includes(t)) continue;
    const sg = n?.data?.subgraph;
    if (sg && typeof sg === 'object' && !Array.isArray(sg)) out.push(t);
  }
  return out;
}
