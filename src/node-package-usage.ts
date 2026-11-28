/**
 * node-package-usage.ts —— 「这枚包 / 这一组包的节点，被哪几张图用到」这一格（）。
 * 为什么要单独一叶：节点包面板过去只说「开着几只包」，而包与图的关系是用户判断
 * 「关掉它会不会把我的工作流弄坏」的唯一依据 —— 那句他 2026-10-20 明说了：
 * 「看起来它跟其他节点包和工作流是有关联的，现在这个看不出是什么样的」。
 * 判据只有一条：**图上的节点 type（或 data.nodeType）落在包的类型清单里 = 这张图用了它**。
 * 纯函数、两侧共读（后端按盘上文档现算，面板只做匹配），不碰 node API。
 */

/** 一张工作流文档里出现的节点类型（`page` 是打开用的 key，`name` 是屏上那一行） */
export interface WorkflowTypeUsage {
  page: string
  name: string
  types: string[]
}

/** 一条命中：哪张图、用了这组里的几颗 */
export interface UsageHit {
  page: string
  name: string
  /** 命中的具体类型名（面板展开那一行要说"是哪几颗"，不能只报个数） */
  types: string[]
  hits: number
}

/**
 * 从一张工作流文档收节点类型。两条通道都要读 —— 画布剪枝吃的也是这两条
 * （`CanvasPanel` 判隐形时按 `n.type || n.data.nodeType`），只读一条就会漏掉一整类节点。
 */
export function typesOfWorkflowDoc(doc: unknown): string[] {
  const nodes = (doc as { nodes?: unknown })?.nodes
  if (!Array.isArray(nodes)) return []
  const out = new Set<string>()
  for (const n of nodes) {
    const row = n as { type?: unknown; data?: { nodeType?: unknown } }
    for (const raw of [row?.type, row?.data?.nodeType]) {
      const t = String(raw ?? '').trim()
      if (t) out.add(t)
    }
  }
  return [...out].sort()
}

/** 一组成员类型落在哪些图上；按命中颗数多↘少、同数按名字排（最常被动的那张排最前） */
export function pagesUsing(types: Iterable<string>, usage: WorkflowTypeUsage[]): UsageHit[] {
  const want = new Set([...types].map((t) => String(t)).filter(Boolean))
  if (!want.size) return []
  const hits: UsageHit[] = []
  for (const doc of usage || []) {
    const matched = (doc?.types || []).filter((t) => want.has(String(t)))
    if (!matched.length) continue
    hits.push({ page: doc.page, name: doc.name || doc.page, types: matched.sort(), hits: matched.length })
  }
  return hits.sort((a, b) => b.hits - a.hits || a.name.localeCompare(b.name))
}

/**
 * 包没带 `types` 清单时的兜底名（与装载期 `typeNamesOfPackage` 同一口径的那一条：
 * id/slug 与「点 ↔ 杠」两种写法都算它可能的类型名）。只用于**关联读数**（哪张图用到它），
 * 不参与隐形表 —— 隐形表的判据仍在 `node-packages/index.ts` 一处，不在这儿分叉。
 */
export function variantTypeNames(slug: string): string[] {
  const s = String(slug || '').trim()
  if (!s) return []
  return [...new Set([s, s.split('.').join('-'), s.split('-').join('.')])]
}

/** 这组/这枚包的名字里有没有用户想搜的字（组名、包名、类型名都算，大小写不敏感） */
export function matchesQuery(needle: string, fields: Array<string | undefined>): boolean {
  const q = String(needle || '').trim().toLowerCase()
  if (!q) return true
  return fields.some((f) => String(f || '').toLowerCase().includes(q))
}
