/**
 * genes.ts — 任务系统基因库客户端（task-gene-design 的 UI 数据源）
 * ============================================================================
 * 数据真相源：`.aziya/agents/me/experience/genes.jsonl`（append-only，taskctl --learn 沉淀；起与「我的」同格）
 * 渲染层无法直读仓库 `.aziya/` 目录（打包后不在 asar），故由 mock-server 提供
 * `GET /api/genes` 镜像读（dev 模式 cwd=仓库根直接可读；打包环境诚实返回 source:'missing'）。
 * 字段结构对齐 EvoX gene（task-gene-design.md §2）：
 *   id / category / summary / strategy / signals_match / confidence / evidence / hits / created
 * ============================================================================
 */
// (MS-4 B1): 必须走 restFetch —— platform-22 鉴权门后裸 fetch 恒 401，
// 基因库/ gene-bank 节点此前在浏览器端其实一直静默失败（B1 真机装配实测暴露）。
import type { ConnectionConfig } from '../../../src/core-types.ts'
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
import { restFetch } from '../../net/core/net-rest.ts'
/**
 * 全局基因库相对仓库根的路径。
 *
 * ⚠️ 这是同一事实的**第二处书写**：后端真相源是 `mock/runtime-data.ts` 的 `GLOBAL_GENES_FILE`，
 * 但本模块会被打进浏览器包，不能 import 那个用 `node:fs` 的后端模块 —— 于是这里只能再写一遍
 * 相对路径（喂给 `auto.fs_read` 节点）。**改一处忘另一处会让验证链对着一个不存在的文件做断言
 * 却照样 PASS**，所以由 `src/tests/unit/genes-path-agree.test.ts` 把两边锁在一起。
 */
export const GLOBAL_GENES_REL_PATH = '.aziya/agents/me/experience/genes.jsonl'

export interface Gene {
  id: string
  /** repair=返工修复 | optimize=流程优化 | explore=探索调研 */
  category: 'repair' | 'optimize' | 'explore' | string
  summary: string
  /** 机器可执行的动作（agent 可直接照做） */
  strategy: string
  signals_match: string[]
  /** 0~1，依据实证轮次（≥3 轮=0.9 / 2 轮=0.7 / 1 次=0.5） */
  confidence: number
  evidence?: string | string[]
  /** 命中次数（自进化计数器） */
  hits?: number
  created?: string
  /** 最近一次验证链实证时刻（/api/genes/hit 回写） */
  verifiedAt?: string
  /** 来源：global=全局库 | agent=该助手私有库（同名时私有覆盖全局）—— 展示用，不落盘 */
  origin?: 'global' | 'agent'
}

/** 基因库读取状态的**唯一口径**（后端给什么形状都归成这三档）。
 *  两档（ok/missing）会把「读不动」压成「这份库还没有基因」—— 这两件事的下一步动作相反，
 *  所以必须分开放（同一条；本卡任务账 Phase 4 ①）。 */
export type GeneSourceState = 'ok' | 'missing' | 'unreadable'

export function normalizeGeneSource(v: unknown): GeneSourceState {
  const s = String(v ?? '').trim()
  // 只认得这两个值就照说；**其余一律说「读不出来」**（包括键缺席与不认识的新值）——
  // 拿一个没见过的标记冒充 'ok'，就是让失败穿着成功的外观进界面（§1.6 的默认方向是保守）
  if (s === 'ok' || s === 'missing') return s
  return 'unreadable'
}

export interface GenesResult {
  ok: boolean
  /** ok=读取成功；missing=数据源不可用（打包环境未携带 .agent/）；unreadable=在但读不出来 */
  source: GeneSourceState
  /** unreadable 时后端给的原因原文（系统码 + message），界面要点名它 */
  error?: string
  /** **合并视图**：全局 ∪ 本助手私有（同 id 私有覆盖全局，每条带 origin） */
  genes: Gene[]
  /** 本助手私有库的读取结果（未带 agent 参数时 = missing/0 条） */
  agentSource: GeneSourceState
  /** 私有库条数（合并前） */
  ownCount: number
  /** 合并前的全局条数 */
  globalCount: number
  /** 实际生效的助手 id（未带 agent / id 非法 → 空串） */
  agent: string
}

/** 同 id 私有覆盖全局（全局 + 私有两条源合并的口径，唯一实现在这里），并给每条标 origin */
export function mergeGeneViews(globalGenes: Gene[], ownGenes: Gene[]): Gene[] {
  const out: Gene[] = []
  const ownIds = new Set(ownGenes.map((g) => String(g.id || '')))
  for (const g of ownGenes) out.push({ ...g, origin: 'agent' })
  for (const g of globalGenes) {
    if (ownIds.has(String(g.id || ''))) continue
    out.push({ ...g, origin: 'global' })
  }
  return out
}

/**
 * 拉取基因库（前端做 category 统计/置信度排序，后端只给原始数组）。
 * opts.agent = 会话绑定助手 id → 后端附上该助手私有库（data/agents/<id>/experience/genes.jsonl），
 * 本函数把它并进合并视图 —— 助手的自进化经验从此在前端可见（此前只读全局库 = 半截视图）。
 */
export async function fetchGenes(cfg?: ConnectionConfig, opts?: { agent?: string }): Promise<GenesResult> {
  const c = cfg || buildConnectionConfig()
  const agent = String(opts?.agent || '').trim()
  const path = agent ? `/api/genes?agent=${encodeURIComponent(agent)}` : '/api/genes'
  const r = (await restFetch(c, path)) as
    | { ok?: boolean; source?: string; error?: string; agent?: string; agent_source?: string; agent_error?: string; genes?: Gene[]; agent_genes?: Gene[] }
    | null
  const globalGenes = Array.isArray(r?.genes) ? r.genes : []
  const ownGenes = Array.isArray(r?.agent_genes) ? r.agent_genes : []
  return {
    ok: r?.ok === true,
    source: normalizeGeneSource(r?.source),
    ...(r?.error ? { error: String(r.error) } : {}),
    genes: mergeGeneViews(globalGenes, ownGenes),
    agentSource: normalizeGeneSource(r?.agent_source),
    ownCount: ownGenes.length,
    globalCount: globalGenes.length,
    agent: String(r?.agent || agent || ''),
  }
}

/** evidence 数组化（库里可能是字符串或数组，验证链回写前统一形状） */
function asEvidence(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String)
  const s = String(v ?? '').trim()
  return s ? [s] : []
}

/**
 * ：用验证链（wf-verify-chain）实测一条基因 —— 覆盖链上 fs_read 的读取对象为
 * 基因库本体、assert 的断言为「该基因在库 + 策略正文非空」，全链跑完返回 gate 裁决。
 * inputs 按 **type** 覆盖（后端 runWorkflow 双键支持），图重构不破调用。
 * V-2（2026-10-02）：existence 通过后追加**行为段** —— tags 含 `gene:<id>` 的绑定用例
 * 真跑（P0 真引擎），其 verdict 即行为判决；无绑定用例如实停在 existence。
 */
export interface GeneVerifyResult {
  ok: boolean
  verdict: 'PASS' | 'WARN' | 'FAIL' | 'REJECT' | ''
  detail: string
  error?: string
  /** V-2（2026-10-02）：验证语义两态 —— behavioral=绑定用例真跑（tags 含 gene:<id>），existence=在库检查 */
  mode?: 'behavioral' | 'existence'
  caseId?: string
}

/** V-2：找绑定该基因的验证用例（约定：case.tags 含 `gene:<id>`；零 schema 变更的绑定面） */
async function findBoundCase(geneId: string, c: ConnectionConfig): Promise<{ id: string; name: string } | null> {
  try {
    const r = (await restFetch(c, '/api/verify/cases')) as { cases?: Array<{ id: string; name: string; tags?: string[] }> } | null
    const tag = 'gene:' + geneId
    const hit = (r?.cases || []).find((x) => Array.isArray(x.tags) && x.tags.includes(tag))
    return hit ? { id: hit.id, name: hit.name } : null
  } catch { return null }
}

export async function verifyGeneViaChain(gene: Pick<Gene, 'id' | 'strategy'>, cfg?: ConnectionConfig): Promise<GeneVerifyResult> {
  const c = cfg || buildConnectionConfig()
  const assertions = [
    { op: 'contains', desc: '基因在库（id 可检索）', expected: gene.id },
    { op: 'contains', desc: '策略正文在库', expected: String(gene.strategy || '').slice(0, 40) },
  ]
  const r = (await restFetch(c, '/api/run/workflow', {
    method: 'POST',
    body: {
      page: 'wf-verify-chain',
      inputs: {
        'auto.fs_read': { path: GLOBAL_GENES_REL_PATH, dry_run: 'false' },
        'verify.assert': { assertions: JSON.stringify(assertions) },
      },
    },
  })) as {
    ok?: boolean
    error?: string
    results?: Record<string, Record<string, unknown>>
  } | null
  if (!r || (r.ok !== true && !r.results)) {
    return { ok: false, verdict: '', detail: '', error: r?.error || '验证链未开跑' }
  }
  // 按 type 找 gate 节点结果（结果键是 nodeId，带随机后缀——遍历按输出形状识别）
  let verdict: GeneVerifyResult['verdict'] = ''
  const errors: string[] = Array.isArray(r.error) ? r.error.map(String) : r.error ? [String(r.error)] : []
  for (const [id, ports] of Object.entries(r.results || {})) {
    const v = String((ports as { VERDICT?: unknown })?.VERDICT || (ports as { GATE_VERDICT?: unknown })?.GATE_VERDICT || '')
    if (id.includes('gate') && v) { verdict = v as GeneVerifyResult['verdict']; break }
  }
  if (!verdict && errors.length) return { ok: false, verdict: '', detail: '', error: errors[0] }
  if (!verdict) return { ok: false, verdict: '', detail: '', error: '链上没有可读的门禁裁决（gate 节点输出缺失）' }
  // 在库检查（existence）不过 = 直接 FAIL，不进行为段
  const existenceOk = verdict === 'PASS'
  if (!existenceOk) {
    return { ok: false, verdict, mode: 'existence', detail: `门禁裁决 ${verdict}（existence：在库/策略非空检查）` }
  }
  // V-2 行为段：存在绑定用例（tags 含 gene:<id>）→ 真跑该用例（P0 真引擎），gate/门禁裁决即行为判决；
  // 无绑定用例 → 停在 existence（如实标注，不冒充行为验证）。
  const bound = await findBoundCase(gene.id, c)
  if (!bound) {
    return { ok: true, verdict, mode: 'existence', detail: '门禁通过（existence：在库/策略非空；未绑定行为用例）' }
  }
  try {
    const run = (await restFetch(c, `/api/verify/cases/${encodeURIComponent(bound.id)}/run`, { method: 'POST' })) as {
      verdict?: string; quality_score?: number; final_output?: string
    } | null
    const bv = String(run?.verdict || '') as GeneVerifyResult['verdict']
    const okB = bv === 'PASS'
    return {
      ok: okB,
      verdict: bv || '',
      mode: 'behavioral',
      caseId: bound.id,
      detail: `行为验证（用例 ${bound.name}）：${bv || '无判决'} ${run?.quality_score ?? ''}/100 —— ${String(run?.final_output || '').slice(0, 120)}`,
    }
  } catch (e) {
    return { ok: false, verdict: '', mode: 'behavioral', caseId: bound.id, detail: '', error: `行为用例跑失败：${e instanceof Error ? e.message : String(e)}` }
  }
}

/** ：验证通过后回写基因（hits+1、evidence 追加、verifiedAt 落时刻——后端原子重写 jsonl）。
 *  opts.agent = 目标库（该助手的私有库）；不传 = 全局库（与旧行为一致）。 */
export async function recordGeneHit(
  geneId: string,
  note: string,
  cfg?: ConnectionConfig,
  opts?: { agent?: string },
): Promise<{ ok: boolean; error?: string }> {
  const c = cfg || buildConnectionConfig()
  const agent = String(opts?.agent || '').trim()
  const r = (await restFetch(c, '/api/genes/hit', {
    method: 'POST',
    body: agent ? { geneId, note, agent } : { geneId, note },
  })) as { ok?: boolean; error?: string } | null
  return { ok: r?.ok === true, error: r?.error }
}
