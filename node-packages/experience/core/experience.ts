/**
 * experience.ts — 经验库 / 候选基因 / 计量与胶囊的客户端（起，扩）
 * ============================================================================
 * 与 lib/genes.ts 同一模式：渲染层不直读仓库磁盘，走 mock-server 的镜像路由：
 *   POST /api/experience                  入账一条（单聊/画布回合失败与中断的收尾点调用）
 *   GET  /api/experience/candidates       读候选基因（面板「候选基因（待验证）」数据源）
 *   POST /api/experience/consolidate      手动提炼/追认（与 server 周期 interval 同一实现）
 *   POST /api/genes/candidates/adopt      采纳 = 候选 → 该助手私有基因库（唯一写通路，同拍产胶囊）
 *   GET  /api/gene-stats                  读基因 EMA 计量折叠现状（）
 *   POST /api/gene-stats                  入账计量样本（；回合收尾由前端送同一口）
 *   GET  /api/capsules                    读进化胶囊（；起附 routed 复用计数）
 *   POST /api/capsules/routed             入账胶囊复用事件（；回合收尾由前端送同一口）
 *   GET  /api/evolution/state             读循环状态机现状（；面板读数行）
 *   POST /api/evolution/config            改循环配置（；面板只发 enabled 一个开关）
 *   GET  /api/evolution/events            读进化事件流（；consolidate/adopt/routed 三类，只读）
 * 入账是增益项不是依赖项：后端不可达一律静默（不阻断回合收尾）。
 * 形状唯一真相源 = runtime/multi-agent/experience-core.ts 与 evolution-state-core.ts
 * （本文件只 import type，不重定义）。
 */
import type { ConnectionConfig } from '../../../src/core-types.ts'
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
import { restFetch } from '../../net/core/net-rest.ts'
import type { GeneCandidate, ExperienceInput, GeneSample, GeneStat, Capsule, EvolutionEvent } from './experience-core.ts'
import type { EvolutionSnapshot, EvolutionConfigPatch } from './experience-evolution-state-core.ts'
// D3=A：host 端 snapshot() 带滞老读数（读时算，不落盘）；客户端口回带这格
import type { HygieneReport } from '../../experience/core/core-staleness-core.ts'
export type { GeneCandidate, GeneSample, GeneStat, Capsule, EvolutionSnapshot, EvolutionConfigPatch, EvolutionEvent }

/** 循环现状 + D3=A 滞老读数（host snapshot() 形状；lastHygiene 只读、可空） */
export type EvolutionStateWithHygiene = EvolutionSnapshot & { lastHygiene?: HygieneReport | null }

/** 入账一条经验（fire-and-forget：网络/后端异常一律吞掉，经验库写不上不影响业务） */
export async function recordExperienceFromClient(input: ExperienceInput, cfg?: ConnectionConfig): Promise<boolean> {
  try {
    const c = cfg || buildConnectionConfig()
    const r = (await restFetch(c, '/api/experience', { method: 'POST', body: input })) as { ok?: boolean } | null
    return r?.ok === true
  } catch {
    return false
  }
}

export interface GeneCandidatesResult {
  ok: boolean
  candidates: GeneCandidate[]
  total: number
}

/** 读候选基因（后端不可达 → ok:false + 空表，不造空库假象） */
export async function fetchGeneCandidates(cfg?: ConnectionConfig): Promise<GeneCandidatesResult> {
  try {
    const c = cfg || buildConnectionConfig()
    const r = (await restFetch(c, '/api/experience/candidates')) as
      | { ok?: boolean; candidates?: GeneCandidate[]; total?: number }
      | null
    const candidates = Array.isArray(r?.candidates) ? r!.candidates : []
    return { ok: r?.ok === true, candidates, total: Number(r?.total) || candidates.length }
  } catch {
    return { ok: false, candidates: [], total: 0 }
  }
}

/** 手动提炼（成功返回本轮新增条数与累计总数） */
export async function consolidateGeneCandidates(cfg?: ConnectionConfig): Promise<{ ok: boolean; produced: number; total: number; error?: string }> {
  try {
    const c = cfg || buildConnectionConfig()
    const r = (await restFetch(c, '/api/experience/consolidate', { method: 'POST', body: {} })) as
      | { ok?: boolean; produced?: number; total?: number; error?: string }
      | null
    return { ok: r?.ok === true, produced: Number(r?.produced) || 0, total: Number(r?.total) || 0, error: r?.error }
  } catch (e) {
    return { ok: false, produced: 0, total: 0, error: e instanceof Error ? e.message : String(e) }
  }
}

/** 采纳候选 → 该助手私有基因库（同一候选重复采纳 = 幂等跳过，不是错误）；同拍产一枚进化胶囊 */
export async function adoptGeneCandidate(
  id: string,
  cfg?: ConnectionConfig,
): Promise<{ ok: boolean; alreadyAdopted?: boolean; target?: string; geneId?: string; capsuleId?: string; capsuleError?: string; error?: string }> {
  try {
    const c = cfg || buildConnectionConfig()
    const r = (await restFetch(c, '/api/genes/candidates/adopt', { method: 'POST', body: { id } })) as
      | { ok?: boolean; alreadyAdopted?: boolean; target?: string; geneId?: string; capsule?: { id?: string }; capsuleError?: string; error?: string }
      | null
    return {
      ok: r?.ok === true,
      alreadyAdopted: r?.alreadyAdopted,
      target: r?.target,
      geneId: r?.geneId,
      capsuleId: r?.capsule?.id,
      capsuleError: r?.capsuleError,
      error: r?.error,
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** ：送一批 EMA 计量样本（回合收尾调用；fire-and-forget，后端不可达静默）。
 *  样本可为部分形状（at/key 由后端补齐）—— 调用点只给知道的字段。 */
export async function recordGeneSamples(samples: Array<Partial<GeneSample>>, cfg?: ConnectionConfig): Promise<boolean> {
  if (!Array.isArray(samples) || !samples.length) return true
  try {
    const c = cfg || buildConnectionConfig()
    const r = (await restFetch(c, '/api/gene-stats', { method: 'POST', body: { samples } })) as { ok?: boolean } | null
    return r?.ok === true
  } catch {
    return false
  }
}

export interface GeneStatsResult {
  ok: boolean
  stats: GeneStat[]
  /** 样本总数（折叠前） */
  samples: number
}

/** ：读基因 EMA 计量折叠现状（后端不可达 → ok:false + 空表，不造空库假象） */
export async function fetchGeneStats(cfg?: ConnectionConfig): Promise<GeneStatsResult> {
  try {
    const c = cfg || buildConnectionConfig()
    const r = (await restFetch(c, '/api/gene-stats')) as { ok?: boolean; stats?: GeneStat[]; samples?: number } | null
    return { ok: r?.ok === true, stats: Array.isArray(r?.stats) ? r!.stats : [], samples: Number(r?.samples) || 0 }
  } catch {
    return { ok: false, stats: [], samples: 0 }
  }
}

export interface CapsulesResult {
  ok: boolean
  capsules: Capsule[]
  total: number
}

/** ：读进化胶囊（新→旧；effectiveness 为服务端读时 join 的现时计量，routed = 复用计数） */
export async function fetchCapsules(cfg?: ConnectionConfig): Promise<CapsulesResult> {
  try {
    const c = cfg || buildConnectionConfig()
    const r = (await restFetch(c, '/api/capsules')) as { ok?: boolean; capsules?: Capsule[]; total?: number } | null
    const capsules = Array.isArray(r?.capsules) ? r!.capsules : []
    return { ok: r?.ok === true, capsules, total: Number(r?.total) || capsules.length }
  } catch {
    return { ok: false, capsules: [], total: 0 }
  }
}

/**
 * ：送一批胶囊复用事件（回合收尾调用；fire-and-forget，后端不可达静默）。
 * ids = 本轮装配命中 / 手动复用的胶囊 id（空则不发）；domain = session / workflow / group。
 */
export async function recordCapsuleRouting(
  input: { ids: string[]; domain: string; agentId?: string },
  cfg?: ConnectionConfig,
): Promise<boolean> {
  const ids = Array.isArray(input?.ids) ? input.ids.map((x) => String(x || '')).filter(Boolean) : []
  if (!ids.length) return true
  try {
    const c = cfg || buildConnectionConfig()
    const r = (await restFetch(c, '/api/capsules/routed', {
      method: 'POST',
      body: { ids, domain: String(input.domain || ''), agentId: String(input.agentId || '') },
    })) as { ok?: boolean } | null
    return r?.ok === true
  } catch {
    return false
  }
}

/** ：读循环状态机现状（后端不可达 → ok:false + null，不造假状态）；
 * D3=A 起 state 回带 host 端 snapshot() 的滞老读数 lastHygiene（只读、可空） */
export async function fetchEvolutionState(
  cfg?: ConnectionConfig,
): Promise<{ ok: boolean; state: EvolutionStateWithHygiene | null }> {
  try {
    const c = cfg || buildConnectionConfig()
    const r = (await restFetch(c, '/api/evolution/state')) as { ok?: boolean; state?: EvolutionStateWithHygiene } | null
    return { ok: r?.ok === true, state: r?.state && typeof r.state === 'object' ? r.state : null }
  } catch {
    return { ok: false, state: null }
  }
}

/** ：读进化事件流（新→旧；byType 三类计数；后端不可达 → ok:false + 空表） */
export async function fetchEvolutionEvents(
  cfg?: ConnectionConfig,
): Promise<{ ok: boolean; events: EvolutionEvent[]; total: number; byType: Record<string, number> }> {
  const empty = { consolidate: 0, adopt: 0, routed: 0 }
  try {
    const c = cfg || buildConnectionConfig()
    const r = (await restFetch(c, '/api/evolution/events')) as
      | { ok?: boolean; events?: EvolutionEvent[]; total?: number; byType?: Record<string, number> }
      | null
    const events = Array.isArray(r?.events) ? r!.events : []
    return {
      ok: r?.ok === true,
      events,
      total: Number(r?.total) || events.length,
      byType: r?.byType && typeof r.byType === 'object' ? r.byType : empty,
    }
  } catch {
    return { ok: false, events: [], total: 0, byType: empty }
  }
}

/** ：改循环配置（面板只发 enabled 一个开关；间隔两档是测试/工具面的口）——业务拒绝走 ok:false */
export async function setEvolutionConfig(
  patch: EvolutionConfigPatch,
  cfg?: ConnectionConfig,
): Promise<{ ok: boolean; state?: EvolutionSnapshot; error?: string }> {
  try {
    const c = cfg || buildConnectionConfig()
    const r = (await restFetch(c, '/api/evolution/config', { method: 'POST', body: patch })) as
      | { ok?: boolean; state?: EvolutionSnapshot; error?: string }
      | null
    return { ok: r?.ok === true, state: r?.state, error: r?.error }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}