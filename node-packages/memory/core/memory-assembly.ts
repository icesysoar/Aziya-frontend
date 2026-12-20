/**
 * memory-assembly.ts — 服务端记忆装配口（记忆治理 A+B，B3+）
 * ============================================================================
 * 浏览器无 fs：客户端自拼要读 forgotten.json（memory-forgotten） → 静默吞成空段，
 * 单聊/画布长期无记忆。收口到服务器侧一处：
 *   拉取(服务器) → 治理(遗忘集) → 相关性+衰减+pinned 排序 → 渲染 → 召回读数入账 → 命中加分
 * 纯装配(无 fs)判据 = memory-loader.ts；本模块只做服务器 I/O 接线，与人机契约一致（§1.6）。
 * 直 REST（语音/子运行）此前无 agentId 根本不装配 —— 现在只要带 agentId 即享受。
 */

import { loadMemory, memoryPathOf, bumpMemoryImportance } from './memory-file-store.ts'
import { readForgottenSet } from './memory-forgotten.ts'
import { recordMemoryRecall } from './memory-recall-store.ts'
import { rankMemoryEntries, renderMemoryEntriesFromRanked, resolveMemoryEnabled } from './memory-loader.ts'
export interface AssembleMemoryOptions {
  /** 本轮用户输入（相关性判据） */
  query?: string
  /** 注入时钟（单测确定性） */
  now?: () => number
  /** 截断条数（默认 5） */
  top?: number
  /** 显式开关：true 强制开 / false 强制关 / 缺则读 agentConfigs 档案（B3 显式 true 才开） */
  enabled?: boolean | undefined
  /** 档案表（routes-llm 的 agentConfigs） */
  agentConfigs?: Record<string, any>
}

export interface AssembleMemoryResult {
  section: string
  memoryCountUsed: number
  injectedIds: string[]
  discards: { governance: number; filter: number; budget: number; credit: number }
}

const zeroDiscards = { governance: 0, filter: 0, budget: 0, credit: 0 }

export function assembleMemorySection(
  agentId: string,
  opts: AssembleMemoryOptions = {},
): AssembleMemoryResult | null {
  const id = String(agentId || '').trim()
  if (!id) return null
  // 开关：显式 > 档案（B3 裁定「显式 true 才开」；未拨=未授权进 prompt）
  let enabled: boolean
  if (opts.enabled === true) {
    enabled = true
  } else if (opts.enabled === false) {
    return { section: '', memoryCountUsed: 0, injectedIds: [], discards: zeroDiscards }
  } else {
    enabled = resolveMemoryEnabled(opts.agentConfigs?.[id])
  }
  if (!enabled) return null
  const now = opts.now ? opts.now() : Date.now()
  const key = 'agent:' + id
  try {
    const m = loadMemory(key)
    const entries = (m?.entries || []) as any[]
    if (!entries.length) {
      return { section: '', memoryCountUsed: 0, injectedIds: [], discards: zeroDiscards }
    }
    // 治理：遗忘集（forgotten.json，同 anchor 同源；服务端才有 fs）
    const anchor = memoryPathOf(key).primary
    const forgotten = readForgottenSet(anchor)
    const governance = entries.filter((e) => forgotten.has(String(e?.id || ''))).length
    const viable = entries.filter((e) => !forgotten.has(String(e?.id || '')))
    const ranked = rankMemoryEntries(viable, {
      query: String(opts.query || ''),
      now: opts.now,
      top: opts.top ?? 5,
    })
    const section = renderMemoryEntriesFromRanked(viable, {
      query: String(opts.query || ''),
      now: opts.now,
      top: opts.top ?? 5,
    })
    const injectedIds = ranked.list.map((e) => String(e?.id || '')).filter(Boolean)
    // 命中加分：已注入条目重要度抬升（min(1, imp+bump)），不写日记
    if (injectedIds.length) bumpMemoryImportance(key, injectedIds, now)
    // 召回读数入账（三维丢弃摊平进事件）
    recordMemoryRecall([
      {
        at: now,
        kind: 'injected',
        agentId: id,
        memoryCountUsed: ranked.stats.kept,
        governance,
        filter: ranked.stats.filter,
        budget: ranked.stats.budget, credit: ranked.stats.credit,
      },
    ])
    return {
      section,
      memoryCountUsed: ranked.stats.kept,
      injectedIds,
      discards: { governance, filter: ranked.stats.filter, budget: ranked.stats.budget, credit: ranked.stats.credit },
    }
  } catch (e) {
    // 记忆库不可用/异常 → 静默不注入，发送链路零影响（记忆是增益项，非依赖项）
    console.error('[mock] 记忆装配失败（跳过注入）:', e && (e instanceof Error ? e.message : String(e)))
    return { section: '', memoryCountUsed: 0, injectedIds: [], discards: zeroDiscards }
  }
}

/**
 * 把记忆段注入 LLM payload（服务器侧唯一注入点，路由两处同用）。
 * 有 messages（OpenAI 风格）→ 追加到首条 system 消息（无则 unshift 一条）；
 * 否则 → 拼进 system_prompt。无 agentId / 关闭 / 空段 → 零变化。
 * 注意：payload.agentId 由 routes-llm 从请求体读出（客户端新增字段）。
 * */
export function injectMemorySection(payload: any, opts: AssembleMemoryOptions): void {
  if (!payload || !payload.agentId) return
  const result = assembleMemorySection(String(payload.agentId), opts)
  if (!result || !result.section) return
  const msgs: { role?: string; content?: string }[] | null =
    Array.isArray(payload?.messages) && payload.messages.length ? payload.messages : null
  if (msgs) {
    const idx = msgs.findIndex((m) => m && m.role === 'system')
    if (idx >= 0) {
      msgs[idx].content = (String(msgs[idx].content || '') + '\n\n' + result.section).trim()
    } else {
      msgs.unshift({ role: 'system', content: result.section })
    }
  } else {
    payload.system_prompt = (String(payload.system_prompt || '') + '\n\n' + result.section).trim()
  }
}


/**
 * 前端可直取的装配结果（§1.6 人机同源）：section + 读数（memoryCountUsed / 注入 id / 四维丢弃），
 * 供单聊前端「调前」写进 system_prompt；服务器侧无 fs 顾虑（forgotten.json 同此处处理）。
 */
export function assembleMemorySectionWithStats(agentId: string, opts: AssembleMemoryOptions = {}): {
  section: string
  stats: {
    memoryCountUsed: number
    injectedIds: string[]
    discards: { governance: number; filter: number; budget: number; credit: number }
  }
} {
  const result = assembleMemorySection(agentId, opts)
  return result
    ? {
        section: result.section,
        stats: {
          memoryCountUsed: result.memoryCountUsed,
          injectedIds: result.injectedIds,
          discards: result.discards,
        },
      }
    : {
        section: '',
        stats: {
          memoryCountUsed: 0,
          injectedIds: [],
          discards: { governance: 0, filter: 0, budget: 0, credit: 0 },
        },
      }
}