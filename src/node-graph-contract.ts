/**
 * graph-contract.ts —— 图内连线的端口契约校验（纯函数，零依赖，可单测）
 * ============================================================================
 * 补的是全仓的一个空档：端口这件事过去只有三段管控 ——
 *   R10 端口类型色 ↔ CSS token、R12 端口画布呈现数学、canvas↔node.json 镜像测。
 * **没有任何一处**检查「workflow 文档里每条边的 sourceHandle / targetHandle
 * 是否真的存在于两端节点的端口表上」。于是画布上可以存在"看着连上了、其实接在
 * 一个不存在的口上"的边（2026-09-26 实测：聊天图有一条指向 `聊天输出.RESPONSE`
 * 的边，而该类型声明的入端口只有 text / render_mode）。
 *
 * 用户 2026-09-26 的原始观察：「节点有些还缺少接口，还有些连接线没有连接到接口上」。
 * 本模块把这句话变成可跑的数：错配边数、以及因端点类型根本没有 node.json 契约
 * 而**无法核验**的边数（后者单独记账，不混进"通过"里冒充干净）。
 */

export interface PortTable {
  [type: string]: { input: string[]; output: string[]; src: string }
}

export interface EdgeIssue {
  file: string
  edgeId: string
  /**
   * `node_missing` 与两类端口错配都是 HARD（锁按 `kind !== 'type_unverifiable'` 数），
   * 所以「边指向已经不存在的节点」这一族今天是有机器闸的 —— 2026-10-09 实测：
   * 把交付采集图摘掉的 3 条悬空线放回去，本模块当场报出 3 条 `node_missing`。
   * 另记一笔已量的盲区（**留给下一次清场提交，不是本笔的账**）：`auto.*` 那 70 个型的端口
   * 只长在 `automation-actions` 单表里，而调用方（R15 的 buildPortTable）只读 node.json 与
   * capability ⇒ 盘上 21 张图共 295 条边读成 `type_unverifiable`；把单表折进端口表能降到 246，
   * 但**逻辑容器（auto.if / auto.foreach / auto.retry）故意不在单表里**，它们的口在 capability 上 ——
   * 两张来源必须一起合，且合完 `type_unverifiable` 的冻结预算要按 21 张图（含别人那几张）一起重算。
   */
  kind: 'source_port_missing' | 'target_port_missing' | 'node_missing' | 'type_unverifiable' | 'duplicate_edge'
  detail: string
}

/** vue-flow 的 handle 形如 `type:<端口>:<类型>`；也兼容裸端口名与空 handle */
export function portOfHandle(handle: unknown): string {
  const s = String(handle ?? '')
  const m = s.match(/^type:([^:]+)/)
  if (m) return m[1]
  return s || '(空 handle)'
}

/** 节点类型：data.nodeType 优先（画布真实类型），回落 node.type */
export function typeOfNode(node: { type?: unknown; data?: { nodeType?: unknown } } | null | undefined): string {
  const nt = node && node.data && node.data.nodeType
  return String(nt || (node && node.type) || '(无类型)')
}

/**
 * 「这一份子图内容是不是炒股流水线」—— 容器该由**谁**执行的那道闸（立，搬）。
 * 住在前后端共读的这一叶，而不是只住后端：画布那侧的代理必须先问这一句才知道要不要发 HTTP，
 * 而它发出去的那一跳会把外层边与外层值全丢掉（见 container-executor 头注）。原来这份判据住在
 * `mock/stock-pipeline-container.ts`，前端 import 它就是一根 客户端→Node 违规边 —— 判据本身
 * 只看节点数据，零依赖，本来就该在共读的这一层。
 */
export function isStockPipelineSubgraph(sub: unknown): boolean {
  const nodes = (sub as { nodes?: unknown } | null | undefined)?.nodes
  return Array.isArray(nodes) && nodes.some((n) => typeOfNode(n as never).startsWith('st.'))
}

/**
 * 一颗节点的端口表：普通节点查契约表；**容器（子图）节点的端口真源是它自己的接口段**
 * （`data.subgraph.inputs[]` / `outputs[]` 的端口 id），不查表也不查 node.json —— 壳上那两份
 * 数组就是它对外声明的全部接口。
 *
 * 为什么必须在这一处认：不认的话有两层错。① 接进容器的边全被记成 `type_unverifiable`
 * （「看不见」被当成一种通过，那张图里其实一条口都没核）；② 反过来若按普通类型去查表，
 * 容器没有契约 ⇒ 直接判 `target_port_missing`，等于门禁说「这条边接在一个不存在的口上」
 * 而它在画布上就是接在壳的把手上 —— 闸说假话比不说更糟（§1.6 / 那一族）。
 * 容器没有接口段（新建还没接线）时交回空清单：那就是「还没有口」，边接上来确实是错。
 *
 * ⚠ 2026-10-07 补的第三型，前两条注释都没写它：**混合型节点**（auto.if 的成立分支体、
 * auto.foreach 的循环体）既带 `data.subgraph`（双击进得去的那段），又有自己那份 node.json
 * 契约（`VALUE` 入、`RESULT/BRANCH/OK` 出）。上一版在这里是「有子图就只认接口段」，
 * 于是 auto.if 的接口段为空 ⇒ 交回一份空清单 ⇒ 闸把「把被判断的值接到 VALUE」这根真在工作
 * 的边判成「接在一个不存在的口上」（R15 实测红在 `rpa-branch.json#e_open_if`）。
 * 现在两样**并集**：纯壳（无契约）照旧只认接口段，普通节点照旧只认契约，混合型两个来源都算声明过。
 * 这不是把闸放松 —— 「接口段被剥掉而外面还接着边」那种错照样抓（并集里两边都空就是空清单）。
 */
function portsFor(node: unknown, table: PortTable): { input: string[]; output: string[] } | null {
  const data = (node as { data?: Record<string, unknown> } | null | undefined)?.data
  const sub = data?.subgraph as
    | { inputs?: Array<Record<string, unknown>>; outputs?: Array<Record<string, unknown>> }
    | undefined
  const iface = sub && typeof sub === 'object' && (Array.isArray(sub.inputs) || Array.isArray(sub.outputs))
    ? {
      input: (Array.isArray(sub.inputs) ? sub.inputs : []).map((p) => portOfHandle(p?.id ?? p?.name)).filter(Boolean),
      output: (Array.isArray(sub.outputs) ? sub.outputs : []).map((p) => portOfHandle(p?.id ?? p?.name)).filter(Boolean),
    }
    : null
  const own = table[typeOfNode(node as never)] || null
  if (!iface) return own
  if (!own) return iface
  return {
    input: [...new Set([...iface.input, ...own.input])],
    output: [...new Set([...iface.output, ...own.output])],
  }
}

/**
 * 校验一张图：每条边的两端端口都必须在表里存在。
 * 表里没有该类型 ⇒ 记 type_unverifiable（如实承认"看不见"，不当它通过）。
 */
export function checkWorkflowEdges(doc: { nodes?: unknown[]; edges?: unknown[] }, file: string, table: PortTable): EdgeIssue[] {
  const out: EdgeIssue[] = []
  const nodes = Array.isArray(doc.nodes) ? doc.nodes as Array<{ id?: string }> : []
  const byId = new Map(nodes.map((n) => [String((n as { id?: string }).id ?? ''), n]))
  for (const raw of (Array.isArray(doc.edges) ? doc.edges : [])) {
    const e = raw as { id?: string; source?: string; target?: string; sourceHandle?: unknown; targetHandle?: unknown }
    const s = byId.get(String(e.source ?? ''))
    const t = byId.get(String(e.target ?? ''))
    if (!s || !t) {
      out.push({ file, edgeId: String(e.id ?? '?'), kind: 'node_missing', detail: `边指向不存在的节点 (${e.source} → ${e.target})` })
      continue
    }
    const st = typeOfNode(s as never)
    const tt = typeOfNode(t as never)
    // : 端口表按**节点**取，不按类型名取 —— 容器（子图）节点的接口写在它自己身上
    //   （`data.subgraph.inputs/outputs`），拿 '容器' 去查契约表永远查不到，
    //   于是接进壳口的边会被记成「看不见」（一张其实一条口都没核的图，看起来像过了）。
    const sp = portsFor(s, table)
    const tp = portsFor(t, table)
    if (!sp || !tp) {
      // 注意：这里不能写 `sp && sp.src` 之类的收窄表达式 —— 在 `!sp` 分支里 TS 已把 sp 收窄成
      // never，取 .src 直接编译失败。缺契约就是缺契约，不必假装能报出它"本该在哪"。
      const missing = [!sp ? st : '', !tp ? tt : ''].filter(Boolean).join(' / ')
      out.push({ file, edgeId: String(e.id ?? '?'), kind: 'type_unverifiable', detail: `端点类型无端口契约，无法核验：${missing}` })
      continue
    }
    const sh = portOfHandle(e.sourceHandle)
    const th = portOfHandle(e.targetHandle)
    if (!sp.output.includes(sh)) {
      out.push({ file, edgeId: String(e.id ?? '?'), kind: 'source_port_missing', detail: `${e.source}[${st}] 出端口不存在：${sh}（声明的出端口: ${sp.output.join(',') || '（无）'}）` })
    }
    if (!tp.input.includes(th)) {
      out.push({ file, edgeId: String(e.id ?? '?'), kind: 'target_port_missing', detail: `${e.target}[${tt}] 入端口不存在：${th}（声明的入端口: ${tp.input.join(',') || '（无）'}）` })
    }
  }
  // 真重复边：四元组 (源节点, 源端口, 目标节点, 目标端口) 全同，或两条边共用同一个 id。
  // 判据刻意**必须带端口**——同 source→target 而 sourceHandle 不同是合法扇入（kb.compile 的
  // 一个节点用两个出端口接同一个下游，实测就是这样）。按二元组判会把这种
  // 正常接线报成脏数据，还会诱导人去"删掉"一条真在工作的边（本轮我差点就这么做错并已留下锁）。
  const seen = new Map<string, string>()
  for (const raw of (Array.isArray(doc.edges) ? doc.edges : [])) {
    const e = raw as { id?: string; source?: string; target?: string; sourceHandle?: unknown; targetHandle?: unknown }
    const id = String(e.id ?? '?')
    const quad = [String(e.source ?? ''), portOfHandle(e.sourceHandle), String(e.target ?? ''), portOfHandle(e.targetHandle)].join('\u0000')
    const dupById = id !== '?' && seen.has('id:' + id)
    const dupByQuad = seen.has('q:' + quad)
    if (dupById || dupByQuad) {
      out.push({
        file, edgeId: id, kind: 'duplicate_edge',
        detail: dupById
          ? `两条边共用同一个 id「${id}」—— 删除/改名时只认 id 就会一条动两条跟着`
          : `完全同口的重复边（${e.source}[${portOfHandle(e.sourceHandle)}] → ${e.target}[${portOfHandle(e.targetHandle)}]），另一条 id=${seen.get('q:' + quad)}`,
      })
      continue
    }
    seen.set('q:' + quad, id)
    if (id !== '?') seen.set('id:' + id, id)
  }
  return out
}

/** 汇总多张图，按 kind 分桶 */
export function summarize(all: EdgeIssue[]): Record<EdgeIssue['kind'], number> {
  const z: Record<EdgeIssue['kind'], number> = { source_port_missing: 0, target_port_missing: 0, node_missing: 0, type_unverifiable: 0, duplicate_edge: 0 }
  for (const i of all) z[i.kind]++
  return z
}
