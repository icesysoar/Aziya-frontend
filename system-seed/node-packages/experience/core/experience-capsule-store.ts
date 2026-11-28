/**
 * capsule-store.ts — 进化胶囊的落盘单点（）
 * ============================================================================
 * 文件：`.aziya/memory-state/capsules.jsonl`（append-only）。
 * 形状对齐 EvoX `evolver/assets/capsules.jsonl`（实读其字段后裁剪，只留本仓真实有据的）：
 *   EvoX 量的是它的 evolve run（trigger/gene/content/strategy/outcome/effectiveness/
 *   cost_tokens/asset_id=sha256…）；本仓可观测、可判据的等价事件 = **采纳**（候选 → 基因）。
 *   采纳时还没有效果读数 ⇒ outcome.score = null（不造分）；基因被使用后的效果由
 *   读口 join gene-stats 现时折叠值（tokens_ema/goal_ema/run_count，EvoX gene_stats 同字段名）。
 * 幂等：一次成功采纳写一枚胶囊；重复采纳（alreadyAdopted）不写（路由侧判定）。
 */
import crypto from 'node:crypto'
import { CAPSULES_FILE } from '../../../src/core-runtime-data.ts'
import { readJsonl, appendJsonl } from '../../../src/core-jsonl-store.ts'
import { readGeneStats } from './experience-gene-stats-store.ts'
// ：routing 复用计数（读时 join —— 与 effectiveness 同一条「落盘不带、读时算」纪律）
import { readCapsuleRoutedCounts } from './experience-capsule-routing-store.ts'
import type { Capsule, GeneCandidate } from './experience-core.ts'
const SCHEMA_VERSION = 1

/** 内容指纹：决策要点（基因/落点/策略/证据）的 sha256 —— 凭证可复核、天然去重参照 */
function assetIdOf(c: GeneCandidate, target: string): string {
  const payload = JSON.stringify({
    gene: c.id,
    target,
    summary: c.summary,
    strategy: c.strategy,
    evidence: Array.isArray(c.evidence) ? c.evidence : [],
  })
  return 'sha256:' + crypto.createHash('sha256').update(payload).digest('hex')
}

/** 由候选构建胶囊（纯映射 + 现算指纹；时钟/随机可注入便于断言） */
function buildCapsule(
  c: GeneCandidate,
  target: string,
  opt: { now?: () => number; rand?: () => number } = {},
): Capsule {
  const now = opt.now ? opt.now() : Date.now()
  const rand = opt.rand ? opt.rand() : Math.random()
  return {
    type: 'Capsule',
    id: `cap_${now.toString(36)}_${Math.floor(rand * 1679615).toString(36).padStart(4, '0')}`,
    schema_version: SCHEMA_VERSION,
    created_at: new Date(now).toISOString(),
    trigger: Array.isArray(c.signals_match) ? [...c.signals_match] : [],
    gene: String(c.id || ''),
    summary: `已采纳候选：${c.summary || c.id}`,
    content: String(c.strategy || ''),
    strategy: [String(c.strategy || '')],
    confidence: Math.min(0.5, Number(c.confidence) || 0),
    evidence: Array.isArray(c.evidence) ? [...c.evidence] : [],
    agent_id: String(c.agentId || '') || null,
    target,
    outcome: { status: 'adopted', score: null },
    cost_tokens: 0,
    asset_id: assetIdOf(c, target),
    env_fingerprint: { platform: process.platform, arch: process.arch, node_version: process.version },
    // M4/影响半径：采纳时刻的固有读数（证据条数 + 触发信号数；落盘带）
    blast_radius: {
      records: Array.isArray(c.evidence) ? c.evidence.length : 0,
      signals: Array.isArray(c.signals_match) ? c.signals_match.length : 0,
    },
  }
}

/** 写一枚胶囊（采纳成功后由路由调用；同 asset_id 已存在 = 幂等跳过不重复写） */
export function recordCapsule(c: GeneCandidate, target: string): { ok: boolean; capsule?: Capsule; skipped?: boolean; error?: string } {
  const capsule = buildCapsule(c, target)
  const { capsules } = readCapsules()
  if (capsules.some((x) => x.asset_id === capsule.asset_id)) {
    return { ok: true, capsule, skipped: true }
  }
  try {
    appendJsonl(CAPSULES_FILE, [capsule])
    return { ok: true, capsule }
  } catch (e) {
    return { ok: false, error: `胶囊落盘失败: ${e instanceof Error ? e.message : String(e)}` }
  }
}

/** 读全部胶囊（写入序；路由按需倒序） */
export function readCapsules(): { capsules: Capsule[]; badLines: number } {
  const { items, badLines } = readJsonl<Capsule>(CAPSULES_FILE)
  return { capsules: items.filter((c) => c && c.type === 'Capsule' && c.id), badLines }
}

/**
 * 读胶囊 + join 现时读数：按 capsule.gene 找 gene-stats（同基因跨域时取 run_count 最大的那个域 ——
 * 样本最多的域最具代表性；不做跨域平均，那会是编出来的统计量）；
 * 再 join routing 复用计数（每枚胶囊 id → 事件行折叠值；无事件 = 0）。
 */
export function readCapsulesWithStats(): { capsules: Capsule[]; total: number } {
  const { capsules } = readCapsules()
  const { stats } = readGeneStats()
  const { counts } = readCapsuleRoutedCounts()
  const out = capsules.map((c) => {
    const mine = stats.filter((s) => s.gene_id && String(s.gene_id) === String(c.gene))
    const top = mine.sort((a, b) => b.run_count - a.run_count)[0]
    return {
      ...c,
      effectiveness: top ? { tokens_ema: top.tokens_ema, goal_ema: top.goal_ema, run_count: top.run_count } : null,
      routed: counts[String(c.id)] || 0,
    }
  })
  return { capsules: out, total: out.length }
}