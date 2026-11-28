/**
 * knowledge-runtime.ts — 知识库的「读 + 检索」共用运行时（前后端同一实现）
 * ============================================================================
 * 为什么要有这个文件：kb.source / kb.search 今天只有前端实现（打 REST），后端
 * EXECUTOR_MAP 里没有它们 ⇒ 知识库整张图机器面跑不通（capabilities() 实测 7 个类型
 * 全缺执行器），MCP / REST 驱动与工作流引擎都拿不到真知识。§1.6 要求「同一份契约、
 * 两种驱动且两边行为一致」——所以两侧共用本模块，而不是各写一份读取/排序。
 *
 * 边界：只读。写库仍走 routes-knowledge / writeKbDoc（唯一写者不变）。
 */

import { loadKbDocs, type KbDocLike } from './kb-knowledge-store.ts'
import { GLOBAL_KB_ROOT, AGENT_HOME_ROOT, TASKS_ROOT } from '../../../src/core-runtime-data.ts'
import { type RankHit } from '../../../src/core-embed-core.ts'
import { rankWithKbEmbedder } from './kb-embedder.ts'
import { extractInlineTags, normalizeTag } from './kb-links.ts'
import { GLOBAL_OWNER } from './kb-owner.ts'
// 「另一枚仓库」与界面走同一条读法（清单即 allowlist、同一份扫描与同一份 5 秒缓存）。
// 引的是叶子 kb-vault-scan 而不是 kb-vault-read：后者已经 import 本模块的 scoreKbLiteral，
// 反过来引它就是 ESM 环。
import { readVaults, resolveVault, KB_VAULT_ID, TASK_VAULT_ID, KB_VAULTS_FILE, type KbVault } from './kb-vaults.ts'
import { vaultDocs } from './kb-vault-scan.ts'
export type KbRuntimeDoc = KbDocLike

/** 读盘上的知识库（seed 传空数组 = 不内置任何出厂文档，与 server.ts 的 KB_SEED 口径一致） */
function readKbDocs(): KbRuntimeDoc[] {
  return loadKbDocs(GLOBAL_KB_ROOT, AGENT_HOME_ROOT, [])
}

/** 这一次读数落在哪一枚仓库：缺省与内置的 `kb` 那一枚都走原路（逐字节维持存量行为） */
function isExternalVaultId(vaultId: unknown): boolean {
  const s = String(vaultId ?? '').trim()
  return !!s && s !== KB_VAULT_ID
}

/**
 * 外部仓库那一档的读数。**指认不到就抛错点名，绝不回空集** —— 空集在调用方与「这个库里真的没有
 * 内容」长得一模一样，而这一条链的下游是「按读数写盘」，把「我没读到」演成「那里没有」就是假成功。
 * 任务规划链那枚也不在这里代答（真相源是账本 board.json，与 routes-knowledge 那条口同口径）。
 */
function readVaultKbDocs(vaultId: string): { docs: KbRuntimeDoc[]; truncated: boolean; vault: KbVault } {
  const vaults = readVaults(KB_VAULTS_FILE, GLOBAL_KB_ROOT, TASKS_ROOT)
  const v = resolveVault(vaults, vaultId)
  if (!v) {
    throw new Error(`[知识读数] 仓库清单里没有 id 为「${vaultId}」的那一枚 —— 一个字节都没读。挂库请走「管理仓库」那一屏（清单文件 ${KB_VAULTS_FILE || '~/.aziya/settings/kb-vaults.json'}）`)
  }
  if (String(v.id) === TASK_VAULT_ID) {
    throw new Error('[知识读数] 「任务规划链」这枚仓库读的是账本那一条口（/api/tasks/doc*，真相源 = board.json + 任务书），知识库这一条不代答，免得两处各回一份任务清单')
  }
  if (v.missing) {
    throw new Error(`[知识读数] 「${v.name}」这条记录指向的路径已经不在盘上（${v.path}）—— 一个字节都没读`)
  }
  const r = vaultDocs(v)
  return { docs: r.docs as KbRuntimeDoc[], truncated: r.truncated, vault: v }
}


/** limit 容错：widget 是 INT，但经端口/JSON 过来可能是字符串或小数 */
export function clampLimit(raw: unknown, dflt: number, max = 500): number {
  const n = typeof raw === 'number' ? raw : parseFloat(String(raw ?? ''))
  if (!Number.isFinite(n)) return dflt
  return Math.max(1, Math.min(max, Math.floor(n)))
}

/**
 * 按 scope / agentId 过滤知识库文档（纯函数，可单测）。
 * 与前端 REST 端点（routes-knowledge.ts）对齐（§1.6 同一份契约）：
 *   - scope='global'（缺省）：仅全局库（owner === 'global'）—— 两边一致
 *   - scope='agent' + agentId：仅该助手私有库（owner === agentId）—— 两边一致
 *   - scope='agent' 无 agentId：**这里是有意保留的旧节点语义**（返回全部助手库，非 global），
 *     而 REST 端点此时余下空集（`owner === null` 恒假）。两边确实不同，写在这里以免再被
 *     当成「已对齐」：界面上不存在这条路径（kb-store 切到 agent 作用域必然带 agentId），
 *     改任一侧都只会让另一侧的既有锁定用例失真，故按「不回跨助手私有库」取更保守的一侧。
 */
export function filterKbDocs(
  docs: KbRuntimeDoc[],
  scope?: unknown,
  agentId?: unknown,
): KbRuntimeDoc[] {
  const s = String(scope ?? 'global')
  // 'all' = 统一库全部（用户 2026-10-20），与 kbOwnerMatcher 那一档同一个意思
  if (s === 'all') return docs
  if (s !== 'agent') return docs.filter((d) => String(d.owner ?? 'global') === 'global')
  const aid = typeof agentId === 'string' ? agentId.trim() : ''
  if (aid) return docs.filter((d) => String(d.owner ?? 'global') === aid)
  // 无 agentId：兼容旧「全部助手库」语义（不静默降级成 global）
  return docs.filter((d) => String(d.owner ?? 'global') !== 'global')
}

/**
 * kb.source 的共享实现：只读扫描 → 截断 → 产出 DOCS/COUNT。
 * scope='agent' + agentId 时精确过滤到某助手私有库（与前端 REST 的 scope 语义一致）。
 *
 * `vaultId`（2026-11-05 补）：给了非内置的那一枚就按**那一枚外部仓库**读数，与界面打的
 * `/api/knowledge/vault/docs?vaultId=` 是同一条读法（清单即 allowlist、同一份扫描缓存）。
 * 为什么必须在这里也接上：节点侧 `limit` 那一格早就两侧共用同一条优先序，而库位此前只有
 * 界面上「最后切了哪一个」那一份全局记忆 —— 于是「两条画布各挂一个库」做不到（本仓在途症状
 * 「在小说工作流里换了库，知识库工作流那只也跟着换」），而无人值守跑一条链会**静默读到内置
 * 知识库**、还回一份看着像结果的读数。缺省（不给 / 给内置的 `kb`）行为逐字不变。
 * TRUNCATED 必须交回：撞到扫描上限只说「少了几篇」没人会看见（判据住 kb-vault-scan.ts 一处）。
 */
export function runKbSource(opts: {
  limit?: unknown
  scope?: unknown
  agentId?: unknown
  vaultId?: unknown
} = {}): { DOCS: KbRuntimeDoc[]; COUNT: number; TRUNCATED: boolean; VAULT: string } {
  const vaultId = String(opts.vaultId ?? '').trim()
  if (isExternalVaultId(vaultId)) {
    const s = String(opts.scope ?? 'global').trim()
    if (s === 'agent') {
      throw new Error(`[知识读数] vaultId=「${vaultId}」读的是那一枚外部仓库，那一档没有「按助手分私有库」这一维（scope=agent 只适用于内置知识库）—— 两个条件同时给时一个字节都不读，免得回一份看着像结果的空集`)
    }
    const r = readVaultKbDocs(vaultId)
    const out = r.docs.slice(0, clampLimit(opts.limit, 50))
    return { DOCS: out, COUNT: out.length, TRUNCATED: r.truncated, VAULT: r.vault.name }
  }
  const all = readKbDocs()
  const scoped = filterKbDocs(all, opts.scope, opts.agentId)
  const out = scoped.slice(0, clampLimit(opts.limit, 50))
  return { DOCS: out, COUNT: out.length, TRUNCATED: false, VAULT: KB_VAULT_ID }
}

/**
 * literal 检索的**唯一打分实现**（§1.6：REST 端点 routes-knowledge.ts 与 runKbSearch 共用
 * 同一份，不允许各写一套 —— 历史事故：REST 早已是「按空白切词逐条命中」，这里却仍是
 * `body.includes(整串)`，同一条查询「知识 检索」界面 4 条、机器面 0 条，而两侧都自述是契约）。
 * 规则：按空白切词逐词命中计分；整串仍是正文子串 ⇒ 满分（保住精确短语优先的旧语义）。
 * 返回 `terms`（切出的词，供调用方区分「空查询」）与已按 score 降序（同分按文件名）排好的条目。
 */
export interface KbLiteralEntry {
  doc: KbRuntimeDoc
  score: number
  matched: string[]
  exact: boolean
}

/** 查询里一个token解析出来的形状。neg = 前面挂了减号（排除）。 */
export interface KbQueryOp { kind: 'term' | 'phrase' | 'field'; field: string; text: string; neg: boolean }

/**
 * 界面要摆的那份"支持哪些写法"也从这里出（KB_QUERY_HELP）—— 在前端另写一份列表就是第二个真相源，
 * 哪天这里加了一个操作符，界面上那一串不会自己长出来（用户读到的是"提示里写了却不好使"）。
 */
export const KB_QUERY_HELP: Array<{ syntax: string; means: string }> = [
  { syntax: '词1 词2', means: '两个词都参与计分，命中越多排越前（要硬性排除请给前一个加 -，或直接换 tag:）' },
  { syntax: '"一整句"', means: '当一条精确短语在正文里找' },
  { syntax: '-词', means: '排除带这一词的篇' },
  { syntax: 'tag:标签', means: '按标签筛 —— 头部 tags 与正文里的 #标签 都算（取的判据与图谱同一份）' },
  { syntax: 'path:片段 / file:片段', means: '按文件名（含所在路径）筛' },
  { syntax: 'title:片段', means: '只在标题里找' },
  { syntax: 'ext:md', means: '按文件后缀筛' },
  { syntax: 'domain:检索', means: '任意属性键都能这么问（键:值）；多值属性里中一个就算中' },
]

const FIELD_RE = /^([A-Za-z0-9_\u4e00-\u9fa5-]+):(.+)$/
const TOKEN_RE = /"([^"]*)"|(\S+)/g

/**
 * 一条查询串 ⇒ 一组操作。规则照 Obsidian：引号串是一个整体、`-` 前缀是排除、`键:值` 是字段；
 * 认不出键的 `foo:bar` 不当操作符（照普通词处理）—— Obsidian 那边也是"不像操作符就当字面"，
 * 而不是把用户打的字吞掉（吞掉的表现是 0 命中，而 0 命中永远说不清是"没有"还是"我不会查"）。
 */
export function parseKbQuery(raw: unknown): { ops: KbQueryOp[]; terms: string[] } {
  const s = String(raw ?? '').trim()
  const toks: string[] = []
  let m: RegExpExecArray | null
  TOKEN_RE.lastIndex = 0
  while ((m = TOKEN_RE.exec(s)) !== null) toks.push(m[1] !== undefined ? '"' + m[1] + '"' : m[2])
  const ops: KbQueryOp[] = []
  for (const t0 of toks) {
    let t = String(t0)
    let neg = false
    if (t.startsWith('-') && t.length > 1) { neg = true; t = t.slice(1) }
    if (t.length > 1 && t.startsWith('"') && t.endsWith('"')) {
      ops.push({ kind: 'phrase', field: '', text: t.slice(1, -1).toLowerCase(), neg })
      continue
    }
    const fm = FIELD_RE.exec(t)
    if (fm && fm[2]) {
      ops.push({
        kind: 'field',
        field: fm[1].toLowerCase(),
        text: fm[2].replace(/^"|"$/g, '').toLowerCase(),
        neg,
      })
      continue
    }
    ops.push({ kind: 'term', field: '', text: t.toLowerCase(), neg })
  }
  // terms 是"这次真问了多少件事"：字段操作也算问过了 —— 只写 tag:x 也是一条有意图的查询，
  // 拿"没有文字词"当空查询会把筛标签读成"你没问"（调用方那条空查询提示就是给这个用的）
  const terms = ops.filter((o) => !o.neg).map((o) => (o.kind === 'field' ? o.field + ':' + o.text : o.text))
  return { ops, terms }
}

/** 某一篇在某个键上可比的值们（拿不到的键 = 空数组，而不是"空字符串算命中"） */
function kbFieldValues(doc: KbRuntimeDoc, field: string): string[] {
  const fn = String(doc.filename ?? '')
  if (field === 'path' || field === 'file') return [fn]
  if (field === 'ext') return [(fn.split('.').pop() || fn).toLowerCase()]
  if (field === 'title') return [String(doc.title ?? '')]
  if (field === 'tag') {
    const head = Array.isArray(doc.tags) ? doc.tags.map((t) => String(t)) : []
    const inline = extractInlineTags(String(doc.body ?? ''))
    return [...head, ...inline].map((x) => normalizeTag(String(x)).replace(/^#/, '').toLowerCase())
  }
  const v = (doc as Record<string, unknown>)[field]
  if (Array.isArray(v)) return v.map((x) => String(x).toLowerCase())
  if (v === undefined || v === null) return []
  return [String(v).toLowerCase()]
}

function kbOpHits(doc: KbRuntimeDoc, title: string, body: string, op: KbQueryOp, name = ''): boolean {
  if (op.kind === 'field') {
    const vals = kbFieldValues(doc, op.field)
    if (!vals.length) return false
    // tag 认"等于或这一支的下级"（#项目/一期 该被 tag:项目 筛到）；其余键认子串
    if (op.field === 'tag') return vals.some((v) => v === op.text || v.startsWith(op.text + '/'))
    if (op.field === 'ext') return vals.some((v) => v === op.text)
    return vals.some((v) => v.includes(op.text))
  }
  // 文件名也是这篇的**身份**（4361 篇的库里 `006_D0_documentation` 是人的第一把手），
  // 而 2026-10-16 离盘实测：按文件名整串检索回 0 条 —— 因为这一层只比 title 与 body。
  // 参照物那一侧最接近的口是快速切换器（Ctrl+O），它认的就是文件名。
  return title.includes(op.text) || body.includes(op.text) || (!!name && name.includes(op.text))
}

export function scoreKbLiteral(
  docs: KbRuntimeDoc[],
  rawQ: unknown,
): { terms: string[]; entries: KbLiteralEntry[] } {
  const { ops, terms } = parseKbQuery(rawQ)
  if (!ops.length) return { terms, entries: [] }
  const full = String(rawQ ?? '').toLowerCase()
  const posText = ops.filter((o) => !o.neg && o.kind !== 'field')
  const entries = docs
    .map((d) => {
      const title = String(d.title ?? '').toLowerCase()
      const body = String(d.body ?? '').toLowerCase()
      // 文件名去掉 `.md` 再比（参照物那一侧人打的字从来不带扩展名）
      const name = String(d.filename ?? '').toLowerCase().replace(/\.md$/, '')
      // 字段与排除是**筛子**（不中/中了就出局）；文字词仍是**相关度**（老契约：命中几个算几分，
      // 一个都没中才出局）。这里不能顺手把文字词也改成硬性"并且"—— 那正是当年那次事故的相反方向：
      // 「接管 租约 校验」以前整串当一条子串所以 0 命中，修好之后是"中一个词也算、中的越多越前"。
      for (const op of ops) {
        if (op.kind === 'field') { if (!kbOpHits(d, title, body, op, name)) return { doc: d, score: 0, matched: [], exact: false } } else if (op.neg) { if (kbOpHits(d, title, body, op, name)) return { doc: d, score: 0, matched: [], exact: false } }
      }
      const matched = posText.filter((o) => kbOpHits(d, title, body, o, name)).map((o) => o.text)
      if (posText.length && !matched.length) return { doc: d, score: 0, matched: [], exact: false }
      const exact = posText.length > 1 && body.includes(full)
      // 只有 tag:x 这种问法时没有文字词可比：中筛就是 1 分，不该因为"没带词"掉到 0 而凭空消失
      const score = posText.length ? (exact ? 1 : matched.length / posText.length) : 1
      return { doc: d, score, matched, exact }
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || String(a.doc.filename ?? '').localeCompare(String(b.doc.filename ?? '')))
  return { terms, entries }
}

/** 与前端 kb-search 的 CONTEXT 组装完全同形（【标题】(文件名)\n正文摘要） */
function kbContextOf(hits: Array<{ title?: unknown; filename?: unknown; snippet?: unknown }>): string {
  return hits
    .map((h) => `【${h.title ?? h.filename ?? ''}】(${h.filename ?? ''})\n${h.snippet || ''}`)
    .join('\n\n')
}

/**
 * 检索核心（打分 + 组装），被「scope 过滤版」与「可见集版」共用 ——
 * 两版共用同一份打分与同一份 CONTEXT 组装（§1.6 同一契约，不许各写一套）。
 * mode 语义与 REST 端点**逐字对齐**（routes-knowledge.ts 默认 'literal'）：
 *   · 'semantic' → rankDocs 三层降级（内部自己降级并如实记 degraded）
 *   · 其它（含缺省）→ scoreKbLiteral 词袋打分（**与端点共用同一个函数**，不各写一份）
 */
async function searchKbDocs(
  docs: KbRuntimeDoc[],
  opts: { q?: unknown; mode?: unknown; topK?: unknown } = {},
): Promise<{ HITS: RankHit[]; CONTEXT: string; COUNT: number; METHOD: string; DEGRADED: string[] }> {
  const q = String(opts.q ?? '').trim()
  const topK = clampLimit(opts.topK, 8, 50)
  if (!q) {
    return { HITS: [], CONTEXT: '', COUNT: 0, METHOD: 'none', DEGRADED: ['空查询词：不猜意图，返回空（调用方自行提示）'] }
  }
  const mode = String(opts.mode ?? 'literal')
  if (mode !== 'semantic') {
    // 打分与 REST 端点共用 scoreKbLiteral（§1.6）；score 是**这次查询的相关度**，
    // 不再是文档自带的编译分 —— 否则「排序依据」与「显示分数」会各说一套。
    const { entries } = scoreKbLiteral(docs, q)
    const hits = entries.slice(0, topK).map((x) => ({
      filename: String(x.doc.filename ?? ''),
      title: String(x.doc.title ?? x.doc.filename ?? ''),
      domain: x.doc.domain as string | undefined,
      score: Math.round(x.score * 1000) / 1000,
      method: 'literal' as const,
      snippet: String(x.doc.body ?? '').slice(0, 80),
    }))
    return { HITS: hits, CONTEXT: kbContextOf(hits), COUNT: hits.length, METHOD: 'literal', DEGRADED: [] }
  }
  // semantic：走 rankWithKbEmbedder —— 有真 embedding 模型就注入，没有就把语义层
  // 诚实跳过（哈希向量不冒充语义，），DEGRADED 带原因，Jaccard/literal 兜底。
  const r = await rankWithKbEmbedder(docs, q, { topK })
  return {
    HITS: r.results,
    CONTEXT: kbContextOf(r.results),
    COUNT: r.results.length,
    METHOD: r.method_used,
    DEGRADED: r.degraded,
  }
}

/**
 * kb.search 的共享实现（scope 过滤版，REST 端点/工作流节点口径）。
 * 之前这里无条件走 rankDocs，导致"进程内调用的结果 ≠ 界面打的那个端点的结果"，
 * 违反 §1.6「同一份契约、两种驱动且两边行为一致」。空查询仍不猜意图（返回空 + 说明），
 * 这一条是有意与端点不同并在 searchKbDocs 里注明。
 */
export async function runKbSearch(opts: {
  q?: unknown
  mode?: unknown
  scope?: unknown
  agentId?: unknown
  topK?: unknown
  vaultId?: unknown
} = {}): Promise<{ HITS: RankHit[]; CONTEXT: string; COUNT: number; METHOD: string; DEGRADED: string[] }> {
  const vaultId = String(opts.vaultId ?? '').trim()
  const external = isExternalVaultId(vaultId)
  const src = runKbSource({ limit: 500, scope: opts.scope, agentId: opts.agentId, vaultId })
  // 外部仓库那一档**只有字面匹配**（语义索引只建在内置知识库上，与那条 search 路由同一口径）。
  // 这里把它折到 literal 并把这一格**说出来**：静默按 semantic 跑会回 0 条，而 0 条在屏上与
  // 「这个库里没有相关内容」长得一模一样 —— 那是最难查的一类假空结果。
  const r = await searchKbDocs(src.DOCS, external ? { ...opts, mode: 'literal' } : opts)
  if (external) {
    // 措辞与那条 search 路由**同一句**（kb-vault-read.ts 的 `degraded`）：两侧各写一遍，
    // 屏上就会出现两种说法，而它们是同一个事实。
    r.DEGRADED = [...r.DEGRADED, `外部库「${src.VAULT}」这一档只做字面检索（语义索引只建在主库那批上）`]
  }
  return r
}

/* ══════════════ 助手可读集（共享白名单，2026-09-28 接管实测新增） ══════════════
 * 与上面 scope 过滤是**两件事**：scope 是「人在这块界面上选了哪个库」，
 * 可见集是「这位助手能看到哪些库」= 全局 ∪ 自己的私有 ∪ 白名单里别人的私有（只读）。
 * 写侧完全不在这条链上（唯一写者仍是 routes-knowledge 的 POST/PUT/DELETE，按 owner 匹配）。
 */

/** 一篇档对某位读方助手的可读性：null = 读不到（别人的私有库且不在白名单） */
export type KbAccess = 'global' | 'own' | 'shared'

export function docAccessOf(doc: KbRuntimeDoc, agentId?: unknown, allowAgents?: unknown): KbAccess | null {
  const owner = String(doc.owner ?? 'global')
  if (owner === 'global') return 'global'
  const aid = String(agentId ?? '').trim()
  if (!aid) return null
  if (owner === aid) return 'own'
  const allow = Array.isArray(allowAgents) ? allowAgents.map((x) => String(x)) : []
  return allow.includes(owner) ? 'shared' : null
}

/** 可见集过滤（纯函数，可单测）：全局 ∪ 自己 ∪ 白名单只读引用 */
export function kbVisibleDocs(
  docs: KbRuntimeDoc[],
  agentId?: unknown,
  allowAgents?: unknown,
): KbRuntimeDoc[] {
  return docs.filter((d) => docAccessOf(d, agentId, allowAgents) !== null)
}

/**
 * HTTP 那一侧的「这一档 scope 要哪些归属」判据 —— 读四处（清单 / 检索 / 图谱 / 导出）与写一处
 * （PUT/DELETE 指认哪一篇）**共用这一句**，因为它们是同一个问题：这篇档在不在你要看的这一档里。
 * 此前四处各写一遍三元、写侧第五处又写一遍 `x.owner === 'global'`，于是加一档 'all' 要改五处，
 * 漏一处的表现是「列表里有它、点开是 404」或反过来（本仓为 owner/folder 那两族同名病反复过）。
 *
 * 空 scope 交回「都算」= 老调用方的「只按文件名」语义，不制造突然 404 的回归。
 */
export function kbOwnerMatcher(scope?: unknown, agentId?: unknown): (owner: unknown) => boolean {
  const s = String(scope ?? '').trim()
  if (!s || s === 'all') return () => true
  if (s === 'agent') {
    const aid = String(agentId ?? '').trim()
    return (owner) => String(owner ?? '') === aid
  }
  return (owner) => String(owner ?? 'global') === GLOBAL_OWNER
}

/* ─── 按名字读一篇（kb_read）───────────────────────────────────────────────── */

/** 待读篇目的展示形状（给模型看的那一份，含归属与验证态） */
export interface KbReadResult {
  name: string
  title: string
  domain: string
  tags: string[]
  owner: string
  access: KbAccess
  /** true = 只读引用（别人的私有库），明确告知模型「你没有写权，别承诺改稿」 */
  read_only: boolean
  needs_verification: boolean
  truncated: boolean
  body: string
}

/** 名字解析：文件名（含/不含 .md）> 标题 > 别名，同键多篇按 own > global > shared 取 */
function resolveDocFor(
  docs: KbRuntimeDoc[],
  agentId: unknown,
  allowAgents: unknown,
  raw: string,
): { doc: KbRuntimeDoc; access: KbAccess } | { doc: null } {
  const key = raw.trim()
  if (!key) return { doc: null }
  const keyNoExt = key.replace(/\.md$/i, '').toLowerCase()
  const rank: Record<KbAccess, number> = { own: 0, global: 1, shared: 2 }
  let best: { doc: KbRuntimeDoc; access: KbAccess; kind: number } | null = null
  for (const d of docs) {
    const fn = String(d.filename ?? '')
    const title = String(d.title ?? '')
    const aliases = Array.isArray(d.aliases) ? d.aliases.map(String) : []
    let kind = -1
    if (fn.toLowerCase() === key.toLowerCase()) kind = 0
    else if (fn.replace(/\.md$/i, '').toLowerCase() === keyNoExt) kind = 1
    else if (title.toLowerCase() === key.toLowerCase()) kind = 2
    else if (aliases.some((a) => a.toLowerCase() === key.toLowerCase())) kind = 3
    if (kind < 0) continue
    const access = docAccessOf(d, agentId, allowAgents)
    if (!access) continue
    if (!best || kind < best.kind || (kind === best.kind && rank[access] < rank[best.access])) {
      best = { doc: d, access, kind }
    }
  }
  return best ? { doc: best.doc, access: best.access } : { doc: null }
}

/**
 * 读一篇（可见集内）。找不到 / 读不到是**两种不同的失败**，分别如实抛错：
 *   · 全库里都没有这个名字 → 「知识库里没有…（用 kb_search 找）」
 *   · 有，但属于别人的私有库且不在白名单 → 说清是谁的库 + 谁知道（不要用「找不到」冒充）
 */
export function readKbVisibleDoc(opts: {
  name?: unknown
  agentId?: unknown
  allowAgents?: unknown
  maxChars?: unknown
  /** 测试注入用（缺省 = 读盘）；生产调用方不传 */
  docs?: KbRuntimeDoc[]
} = {}): KbReadResult {
  const name = String(opts.name ?? '').trim()
  if (!name) throw new Error('name 不能为空（用 kb_search 拿到文件名/标题）')
  const all = Array.isArray(opts.docs) ? opts.docs : readKbDocs()
  const hit = resolveDocFor(all, opts.agentId, opts.allowAgents, name)
  if (hit.doc) {
    const d = hit.doc
    const max = clampLimit(opts.maxChars, 8000, 40000)
    const body = String(d.body ?? '')
    return {
      name: String(d.filename ?? name),
      title: String(d.title ?? d.filename ?? name),
      domain: String(d.domain ?? ''),
      tags: Array.isArray(d.tags) ? d.tags.map(String) : [],
      owner: String(d.owner ?? 'global'),
      access: hit.access,
      read_only: hit.access === 'shared',
      needs_verification: d.needs_verification === true,
      truncated: body.length > max,
      body: body.slice(0, max),
    }
  }
  // 有这篇、但读不到 —— 与「根本没有」分开报，且指出归属（不泄露正文）
  const owner = findInvisibleOwner(all, name)
  if (owner) {
    throw new Error(
      `「${name}」属于助手 ${owner} 的私有库，未在你的只读引用白名单里 —— 读不到。` +
      `要引用它，请让所有者或用户在知识库面板把它加进你的「只读引用」名单，或由所有者提升到全局库。`,
    )
  }
  throw new Error(`知识库里没有「${name}」（先用 kb_search 检索，它会给出准确文件名）`)
}

/** 该名字在全库里存在、但读方看不见时，返回它的库主（只读不到，不返回正文） */
function findInvisibleOwner(docs: KbRuntimeDoc[], raw: string): string | null {
  const key = raw.trim().toLowerCase()
  const keyNoExt = key.replace(/\.md$/i, '')
  for (const d of docs) {
    const fn = String(d.filename ?? '').toLowerCase()
    const title = String(d.title ?? '').toLowerCase()
    const aliases = Array.isArray(d.aliases) ? d.aliases.map((a) => String(a).toLowerCase()) : []
    if (fn === key || fn.replace(/\.md$/i, '') === keyNoExt || title === key || aliases.includes(key)) {
      return String(d.owner ?? 'global')
    }
  }
  return null
}

/* ─── kb_search / kb_read 两个 Agent 工具的取数实现（形状即模型看到的那一份） ─────
 * 为什么住在这里而不是 runtime/executors/kb-tool.ts：本文件是 Node 侧（读盘），
 * executors 会被打进浏览器包（见 workflow-tools.ts 头注同一笔账）。工具侧只放 schema
 * 与宿主注册口，取数与成形全部留在 mock 侧。
 */

/** 一条命中（含归属与可读档位，模型据此知道哪些是「借来看的」） */
export interface KbToolHit {
  name: string
  title: string
  domain: string
  score: number
  owner: string
  access: KbAccess
  read_only: boolean
  needs_verification: boolean
  snippet: string
}

export interface KbToolSearchResult {
  query: string
  count: number
  method: string
  degraded: string[]
  /** 已知归属分布，模型一眼看出这次结果里有没有「借来的」档 */
  by_access: Record<string, number>
  hits: KbToolHit[]
  /** 命中正文摘要拼接（【标题】(文件名)\n摘要），可直接当上下文引用 */
  context: string
  /** 只在 `count:0` 且确实有篇命中但落在可见集之外时才出现：把「读不到」与「不存在」分开说 */
  hidden_out_of_scope?: { count: number; owners: string[]; note: string }
}

export async function runKbToolSearch(opts: {
  q?: unknown
  mode?: unknown
  topK?: unknown
  agentId?: unknown
  allowAgents?: unknown
  /** 测试注入用（缺省 = 读盘）；生产调用方不传 */
  docs?: KbRuntimeDoc[]
} = {}): Promise<KbToolSearchResult> {
  const docs = kbVisibleDocs(Array.isArray(opts.docs) ? opts.docs : readKbDocs(), opts.agentId, opts.allowAgents)
  const r = await searchKbDocs(docs, opts)
  const byName = new Map(docs.map((d) => [String(d.filename ?? ''), d]))
  const hits: KbToolHit[] = r.HITS.map((h) => {
    const d = byName.get(String(h.filename ?? ''))
    const access = d ? (docAccessOf(d, opts.agentId, opts.allowAgents) ?? 'global') : 'global'
    return {
      name: String(h.filename ?? ''),
      title: String(h.title ?? h.filename ?? ''),
      domain: String(h.domain ?? ''),
      score: Number(h.score ?? 0),
      owner: String(d?.owner ?? 'global'),
      access,
      read_only: access === 'shared',
      needs_verification: d?.needs_verification === true,
      snippet: String(h.snippet ?? ''),
    }
  })
  const by_access: Record<string, number> = {}
  for (const h of hits) by_access[h.access] = (by_access[h.access] || 0) + 1
  /**
   * 「0 命中」不等于「库里没有」（2026-10-23 接管实战：她真循环里跑完 kb_search 之后对用户说
   * 「kb-ops-playbook.md 在知识库和盘上都不存在」—— 而那篇就在 `knowledge/kb/` 下，
   * 只是 `owner=icesy`、不在她的只读引用白名单里，所以压根没进可见集）。
   * `kb_read` 早就分清这两档了（它的描述原文就写着「读不到时错误会分清『库里没有』与
   * 『有但不在你的只读引用白名单里』，别把后者当没有」）—— 检索这一路没有，
   * 于是模型拿 `count:0` 下了一个错误的存在性结论。这一格把那句话说回来。
   * 只在**主查询空手**时多跑一趟：有命中时不该为一个计数把整库再扫一遍。
   */
  let hidden_out_of_scope: { count: number; owners: string[]; note: string } | undefined
  if (hits.length === 0) {
    try {
      const all = Array.isArray(opts.docs) ? opts.docs : readKbDocs()
      if (all.length > docs.length) {
        const wide = await searchKbDocs(all, opts)
        if (wide.HITS.length) {
          const allByName = new Map(all.map((d) => [String(d.filename ?? ''), d]))
          const owners = [...new Set(wide.HITS.map((h) => String(allByName.get(String(h.filename ?? ''))?.owner ?? 'global')))]
          hidden_out_of_scope = {
            count: wide.HITS.length,
            owners,
            note: `另有 ${wide.HITS.length} 篇命中，但不在你的可见集（全局 ∪ 你自己的私有 ∪ 只读引用白名单）里，` +
              `归属：${owners.join(' / ')}。这是**读不到**，不是**不存在** —— ` +
              '要引用它请让所有者提升到全局库、或把你加进 ta 的只读引用名单；别说成「知识库里没有」。',
          }
        }
      }
    } catch { /* 兜底那一趟不许把主查询带崩 */ }
  }
  return {
    query: String(opts.q ?? '').trim(),
    count: hits.length,
    method: r.METHOD,
    degraded: r.DEGRADED,
    by_access,
    hits,
    context: r.CONTEXT,
    ...(hidden_out_of_scope ? { hidden_out_of_scope } : {}),
  }
}
