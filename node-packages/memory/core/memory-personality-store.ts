/**
 * personality-store.ts — 人格漂移态的落盘单点（，EvoX B-7）
 * ============================================================================
 * 每 agent 一份：`.aziya/agents/<id>/personality-state.json`（与 experience/ 同一家目录，
 * 助手删除 = 状态随家目录走，不留孤儿）。真相源盘上；坏档逐字段归一（纯内核 normalize）。
 * 唯一写动作 = driftPersonality（load → apply → persist），只由群聊应答计量链调用 ——
 * 面态无编辑入口：人格是沉淀出来的，不是配置出来的（同基因库「编辑无入口」红线）。
 */
import { agentHome } from '../../../src/core-runtime-data.ts'
import { loadOrSeedState, persistState } from './memory-state-store.ts'
import {
  defaultPersonalityState,
  normalizePersonalityState,
  applyPersonalityDrift,
  personalityLine,
  type PersonalityState,
  type PersonalityDriftOutcome,
} from './memory-personality-state-core.ts'
export type { PersonalityState, PersonalityDriftOutcome }

/** 读某位助手的漂移态（无档案 = 播种中性态；坏档逐字段归一，不整档丢弃） */
export function readPersonality(agentId: string): PersonalityState {
  const home = agentHome(String(agentId || '').trim())
  return normalizePersonalityState(loadOrSeedState(home, 'personality-state', defaultPersonalityState()))
}

/**
 * 按一次群聊应答结果微调（load → apply → persist 原子收口）。
 * agentId 非法（空 / 路径段不安全）如实拒收 —— agentHome 的 safeSegment 会把脏 id 归到
 * 意料外的目录，宁可这一格不漂也不能写错家。
 */
export function driftPersonality(
  agentId: string,
  outcome: PersonalityDriftOutcome,
): { ok: boolean; state?: PersonalityState; line?: string; error?: string } {
  const id = String(agentId || '').trim()
  if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) return { ok: false, error: `助手 id 非法: ${id || '(空)'}` }
  try {
    const home = agentHome(id)
    const cur = normalizePersonalityState(loadOrSeedState(home, 'personality-state', defaultPersonalityState()))
    const next = applyPersonalityDrift(cur, outcome)
    persistState(home, 'personality-state', next)
    return { ok: true, state: next, line: personalityLine(next) }
  } catch (e) {
    return { ok: false, error: `漂移态落盘失败: ${e instanceof Error ? e.message : String(e)}` }
  }
}
