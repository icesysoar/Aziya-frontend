/**
 * experience-store.ts — 经验库 / 候选基因的落盘单点（自进化环的 IO 半边）
 * ============================================================================
 * 两份 JSONL，都是 **append-only 追加**（对齐 EvoX 的 swarm_experience_bank.jsonl 语义）：
 *   · 经验库流水：`.aziya/memory-state/experience-bank.jsonl` —— recordExperience() 入账；
 *   · 候选基因：`.aziya/memory-state/gene-candidates.jsonl` —— consolidateCandidates() 提炼。
 * 路径常量收口 runtime-data.ts（本文件不拼 data/ 字面量）；纯逻辑全在
 * runtime/multi-agent/experience-core.ts（本文件只做读写 + 幂等去重）。
 *
 * 红线（用户既定口径）：候选基因**绝不直接写 genes.jsonl** —— 基因库是 append-only 且
 * 由 taskctl 管辖；候选 → 基因的唯一通路是「人点采纳」（routes-experience.ts 的 adopt 口，
 * 经 gene-store.appendGenesToFile 落该助手私有库）。
 */
import { EXPERIENCE_BANK_FILE, GENE_CANDIDATES_FILE } from '../../../src/core-runtime-data.ts'
import { readJsonl, appendJsonl, dedupeById } from '../../../src/core-jsonl-store.ts'
import {
  normalizeExperienceInput,
  consolidate,
  reviseCandidates,
  type ExperienceInput,
  type ExperienceRecord,
  type GeneCandidate,
} from './experience-core.ts'
/** JSONL 逐行解析/追加/去重收口 jsonl-store.ts（起三份流水共用，本文件不再内联一份） */

/** 读全部经验记录（按写入顺序 = 时间顺序） */
export function readExperienceRecords(): { records: ExperienceRecord[]; badLines: number } {
  const { items, badLines } = readJsonl<ExperienceRecord>(EXPERIENCE_BANK_FILE)
  return { records: items, badLines }
}

/**
 * 入账一条经验（各入账点的唯一写口）：非法输入如实拒收（不造半截记录），
 * 落盘异常如实回 ok:false（调用方决定是否可见地提示）。
 */
export function recordExperience(input: ExperienceInput): { ok: boolean; recordId?: string; error?: string } {
  const rec = normalizeExperienceInput(input)
  if (!rec) return { ok: false, error: '经验记录字段非法（origin/domain/summary/verdict 必填且须为已知值）' }
  try {
    appendJsonl(EXPERIENCE_BANK_FILE, [rec])
    return { ok: true, recordId: rec.recordId }
  } catch (e) {
    return { ok: false, error: `经验库落盘失败: ${e instanceof Error ? e.message : String(e)}` }
  }
}

/** 读全部候选基因（同 id 若出现多行取最后一条 —— 正常路径不会重写，防御历史脏档） */
export function readGeneCandidates(): { candidates: GeneCandidate[]; badLines: number } {
  const { items, badLines } = readJsonl<GeneCandidate>(GENE_CANDIDATES_FILE)
  return { candidates: dedupeById(items, (c) => String(c?.id || '')), badLines }
}

/**
 * 提炼（周期 interval 与手动按钮共用本函数）：经验库 → 候选基因。
 * 首版：已提炼过的键（同 id 已在候选文件里）不重复产；产出才追加。
 * 追认：已存在的候选若**同类记录增长** → 追加更新版本行（同 id 取末条），
 * 于是「采纳后同类失败又发生 N 次」在面板上可见（基因库本体 append-only 不改写）。
 */
export function consolidateCandidates(): {
  ok: boolean
  produced: GeneCandidate[]
  revised: GeneCandidate[]
  total: number
  records: number
  error?: string
} {
  const bank = readExperienceRecords()
  const { candidates } = readGeneCandidates()
  const fresh = consolidate(bank.records, candidates.map((c) => String(c.id)))
  const revised = reviseCandidates(bank.records, candidates)
  try {
    appendJsonl(GENE_CANDIDATES_FILE, [...fresh, ...revised])
  } catch (e) {
    return { ok: false, produced: [], revised: [], total: candidates.length, records: bank.records.length, error: `候选基因落盘失败: ${e instanceof Error ? e.message : String(e)}` }
  }
  return { ok: true, produced: fresh, revised, total: candidates.length + fresh.length, records: bank.records.length }
}