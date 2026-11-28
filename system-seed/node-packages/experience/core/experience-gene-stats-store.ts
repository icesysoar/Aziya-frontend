/**
 * gene-stats-store.ts — 基因 EMA 计量的落盘单点（）
 * ============================================================================
 * 事件流：`.aziya/memory-state/gene-stats.jsonl`（append-only 样本行）——
 *   {at, key, domain, agentId, geneId, tokens?, goal}
 * 读口折叠出 EvoX 同形现状行：{key, domain, gene_id, tokens_ema, goal_ema, run_count, holdout}
 * （折叠逻辑在 experience-core.foldGeneStats —— 纯函数，本文件只做读写）。
 * 样本来源（三处，全部真实信号，不编）：单聊/画布回合收尾（App.vue）、群成员应答
 * （scheduler → server）、以及 HTTP 口（POST /api/gene-stats，客户端入账用同一口）。
 */
import { GENE_STATS_FILE } from '../../../src/core-runtime-data.ts'
import { readJsonl, appendJsonl } from '../../../src/core-jsonl-store.ts'
import {
  normalizeGeneSample,
  foldGeneStats,
  type GeneSample,
  type GeneStat,
} from './experience-core.ts'
/** 读全部计量样本（写入序 = 时间序；滞老判据读时吃这一份原始流） */
export function readGeneSamples(): { samples: GeneSample[]; badLines: number } {
  const { items, badLines } = readJsonl<GeneSample>(GENE_STATS_FILE)
  return { samples: items, badLines }
}

/** 入账一批样本：逐条 normalize（非法如实拒收并计数），合法的追加落盘 */
export function recordGeneSamples(inputs: Array<Partial<GeneSample>>): { ok: boolean; appended: number; rejected: number; error?: string } {
  const list = Array.isArray(inputs) ? inputs : []
  const good: GeneSample[] = []
  let rejected = 0
  for (const raw of list) {
    const s = normalizeGeneSample(raw)
    if (s) good.push(s)
    else rejected += 1
  }
  if (!good.length) return { ok: rejected === 0, appended: 0, rejected }
  try {
    appendJsonl(GENE_STATS_FILE, good)
    return { ok: true, appended: good.length, rejected }
  } catch (e) {
    return { ok: false, appended: 0, rejected, error: `计量样本落盘失败: ${e instanceof Error ? e.message : String(e)}` }
  }
}

/** 折叠读：每 key 的 EMA 现状（面板读数与胶囊 effectiveness 的共同数据源） */
export function readGeneStats(): { stats: GeneStat[]; samples: number; badLines: number } {
  const { samples, badLines } = readGeneSamples()
  return { stats: foldGeneStats(samples), samples: samples.length, badLines }
}