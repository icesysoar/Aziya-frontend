/**
 * node-identity.ts — 「每一颗节点在画布上有自己的名字、自己的 id、自己的参数」的判据本体
 * （纯函数、零依赖，可单测；用户 2026-11-04 定：名词不能重复，每一个名词都是唯一的，
 * 重复的必须在后面加尾缀号；所有节点都要有独立的 ID 与独立的参数）。
 *
 * 名字的**让位规则本身**不在这里重写 —— 那是 `workflow-engine/node-title.ts` 的
 * `uniqueNodeTitle`（用户 2026-10-09 第 11 条定的那一条，锁在那边的 ① 组）。这一片只加两件：
 * id 的同手感让位，和"按声明序把整张图折一遍"的图级折法。
 */

import { uniqueNodeTitle } from './node-title.ts'
// id 尾巴上那串数字（`type_1792_421` 再撞 ⇒ `..._422`，不是 `..._421_2`）。
const ID_TRAILING = /^(.*?)_(\d+)$/

/** 通用让位折法：从 `want` 出发找一个不撞的串，**先剥掉已有尾号再往上找**（与名字那条同手感）。 */
function yieldName(used: Set<string>, want: string, sep: string, trailing: RegExp): string {
  if (!used.has(want)) return want
  const m = trailing.exec(want)
  const stem = m ? m[1] : want
  let n = m ? Number(m[2]) + 1 : 2
  if (!Number.isFinite(n) || n < 2) n = 2
  for (; n <= 999; n++) {
    const cand = `${stem}${sep}${n}`
    if (!used.has(cand)) return cand
  }
  return `${stem}${sep}${n}`
}

/** 一个不撞的节点 id（**区分大小写**：id 是主键，不是给人读的标签）。 */
export function uniqueNodeIdFrom(taken: Iterable<string>, base: string): string {
  const used = new Set<string>()
  for (const t of taken) { const s = String(t ?? ''); if (s) used.add(s) }
  return yieldName(used, String(base ?? '') || 'node', '_', ID_TRAILING)
}

/**
 * 按声明序给整张图折出唯一名：第一颗保名，后面撞名的补尾号。
 * `nameOf` 由调用方给**画布真正念的那一串**（客户端是 `node-content.ts:resolveNodeTitle`）——
 * 这条链不许在这里再写一份，否则"改名让位按 A 串、屏上显示 B 串"（本仓数过的假控件那一族）。
 * `skip` 那一档是**边界不是漏做**：名字住在参数里（板子自己画 `widgetValues.title`）的那些
 * 不许被 `data.title` 劫走 —— 劫走等于"改了参数而画布不跟着改"，且改的是参数不是标签。
 * 被跳过的那些仍然**占名**，所以别的节点不会去撞它们。幂等：折完再跑一遍零改动。
 */
export function dedupeNodeTitles<T extends { id?: string }>(nodes: T[], opts: {
  nameOf: (n: T) => string
  setTitle: (n: T, title: string) => void
  skip?: (n: T) => boolean
}): Array<{ index: number; id: string; from: string; to: string }> {
  const out: Array<{ index: number; id: string; from: string; to: string }> = []
  // 占用表按**小写**存（与 uniqueNodeTitle 那把尺同一档：名字比的是给人看的那一串）
  const used = new Set<string>()
  ;(nodes || []).forEach((n, i) => {
    const name = String(opts.nameOf(n) ?? '').trim() || '节点'
    if (!used.has(name.toLowerCase())) { used.add(name.toLowerCase()); return }
    if (opts.skip?.(n)) return
    const to = uniqueNodeTitle(used, name)
    opts.setTitle(n, to)
    out.push({ index: i, id: String(n?.id ?? ''), from: name, to })
    used.add(to.toLowerCase())
  })
  return out
}

/**
 * 按声明序折出唯一 id：**后出现的那一颗换号**，边一字不动。
 *
 * ⚠ 这把尺**不许**用在「读盘」那条路上（2026-11-04 复盘改）：撞号文档里 `edge.source = 'X'`
 * 分辨不出指的是哪一颗，改号之后那些边**全部落到第一颗**上 —— 第二颗的输入凭空消失、
 * 第一颗多出几条不知从哪来的扇入，而这副残图会在下一次自动保存时**写回盘上**（不可逆）。
 * 读盘只补"没有 id 的那几颗"（`fillMissingIds`），撞号的只点数报出来（`conflictIds`），
 * 一个字节都不改 —— 要人裁的事不能由一次加载替人裁。
 * 仍在用它的地方只有"用户明确要重编"的入口与单测。
 */
export function dedupeNodeIds<T extends { id?: string }>(nodes: T[]): Array<{ index: number; from: string; to: string }> {
  const renamed: Array<{ index: number; from: string; to: string }> = []
  const used = new Set<string>()
  ;(nodes || []).forEach((n, i) => {
    const raw = String(n?.id ?? '')
    let id = raw
    if (raw && used.has(raw)) {
      id = yieldName(used, raw, '_', ID_TRAILING)
      ;(n as { id: string }).id = id
      renamed.push({ index: i, from: raw, to: id })
    }
    if (id) used.add(id)
  })
  return renamed
}

/**
 * 只补**空 id** 的那几颗（读盘路径专用）：给一个图上没被占用的号，已有 id 一个都不动。
 * 与 `dedupeNodeIds` 的分工 —— 那个会改撞号的那一颗（连带把它的边弄丢），这个只填空格。
 */
export function fillMissingIds<T extends { id?: string }>(nodes: T[]): Array<{ index: number; from: string; to: string }> {
  const filled: Array<{ index: number; from: string; to: string }> = []
  const used = new Set<string>()
  for (const n of nodes || []) { const s = String(n?.id ?? ''); if (s) used.add(s) }
  ;(nodes || []).forEach((n, i) => {
    const raw = String(n?.id ?? '')
    if (raw) return
    const id = yieldName(used, 'node', '_', ID_TRAILING)
    ;(n as { id: string }).id = id
    used.add(id)
    filled.push({ index: i, from: '', to: id })
  })
  return filled
}

/**
 * 撞号清点（**只数不改**）：返回同一 id 出现的次数 > 1 的那些 id。
 * 读盘路径拿到它只许 `logger.warn` / 报给用户，不许顺手改号。
 */
export function conflictIds<T extends { id?: string }>(nodes: T[]): string[] {
  const seen = new Map<string, number>()
  for (const n of nodes || []) {
    const s = String(n?.id ?? '')
    if (!s) continue
    seen.set(s, (seen.get(s) || 0) + 1)
  }
  return [...seen.entries()].filter(([, c]) => c > 1).map(([id]) => id)
}

/**
 * 一颗节点自带的**子作用域**（实例容器 / 蓝图壳把内容段揣在自己 data 里）。
 * 折名字要连这一层一起折 —— 钻进去看的那一屏也是画布，用户在那儿同样分不清哪颗是哪颗。
 * 认不出来就回 null（不猜第二份形状）。
 * ⚠ 这一层里的 `links` **不跟着重编号搬**：撞号文档里 `link.source = 'X'` 分辨不出指的是
 *   哪一颗（`X` 这个号此刻仍归第一颗持有），搬过去就是把一条确定的线猜到一个猜的对象上；
 *   不搬则线仍归第一颗 —— 确定、可复核。所以这里没有"连线跟着号走"的那个原语。
 */
export function subgraphScopeOf(node: { data?: Record<string, any> }): { nodes: any[]; links: any[] } | null {
  const sub = node?.data?.subgraph as { nodes?: unknown; links?: unknown } | undefined
  if (!sub || !Array.isArray(sub.nodes)) return null
  return { nodes: sub.nodes as any[], links: Array.isArray(sub.links) ? (sub.links as any[]) : [] }
}

/**
 * 「这一颗此刻念的名字，是从参数那一格来的」的值半边：`data.title` 空（或等于类型串）
 * 而 `widgetValues.title` 有值。名字半边（这一型有没有声明 `title` 控件）由画布那侧补
 * （`node-content.ts:nameComesFromParam` 会去问能力包）—— 这一格是两侧共用的**值**判据，
 * 两条路都先问它，所以同一颗节点在屏上与盘上不会被两种规则对待。
 */
export function nameFromParamValue(node: { type?: string; data?: Record<string, any> }): boolean {
  const d = node?.data || {}
  const type = String(node?.type ?? '')
  const own = String(d.title ?? '').trim()
  if (own && own !== type) return false
  return String(d.widgetValues?.title ?? '').trim() !== ''
}
