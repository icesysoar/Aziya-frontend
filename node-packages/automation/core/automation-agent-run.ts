/**
 * automation-agent-run.ts — 「助手执行」这一档：到点跑的是**那位助手的一次无头回合**。
 * ============================================================================
 * 照 IcesyAgent `hub/scheduler.ts` + `executors/agent-run-automation.ts` 的机制（）：
 * 定时作业不是"跑一段脚本"，而是把作业正文当 prompt 交给一个助手会话 —— 人格/模型/意识取自
 * 她的档案，回合之间不串上下文（参照物 executeIsolated 同语义），结果由调用方写进运行历史。
 * 「不许中途再建定时任务」是参照物写死在 prompt 首行的一句，这里同法带上。
 * 权限两旗标不用另造：Node 侧没有 window，call-llm.ts:567 把审批档位恒折成 `never`
 * —— 就是参照物的 permissionMode:'auto' + allowHumanApproval:false（无人值守 ⇒ 不问人）。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { AGENT_HOME_ROOT, PRIVATE_ROOT } from '../../../src/core-runtime-data.ts'
import { agentDirName, readJsonDoc } from '../../agent/core/agent-store.ts'
// ：漂移态投影（automation 链的 system prompt 带性格坐标；群聊 context 链接入后同读一份渲染）
import { readPersonality } from '../../memory/core/memory-personality-store.ts'
import { buildPersonalityDriftSection } from '../../memory/core/memory-personality-state-core.ts'
import { parseToolsAllow } from '../../tool/core/tool-perms.ts'
export interface AssistantProfile {
  id: string
  name: string
  /** 档案 config.json 全文（agent 块 / identity / ishiki / memory / gene / tools） */
  cfg: Record<string, unknown>
}

export interface AssistantTurnResult {
  status: 'success' | 'error' | 'timeout'
  /** 她这轮说的话（无头回合 = 只进运行历史，不上任何聊天窗） */
  text: string
  error?: string
  agentId: string
  agentName: string
  model?: string
  durationMs: number
  toolCalls: number
}

/** 参照物 hub/scheduler.ts 的 prompt 首行：定时回合里再排一个定时 = 自己给自己加活到失控 */
const CRON_PROMPT_PREFIX = '这是系统自动触发的定时任务，不要在执行过程中创建新的定时任务。'
const HEARTBEAT_PROMPT_PREFIX = '这是系统心跳巡检，不要在执行过程中创建新的定时任务。'

/** 一轮最多几趟工具环（与 server 侧子代理同一档，不另造第二个数） */
const MAX_TURNS = 8

/** 同毫秒内连开两轮也要各拿一个会话键 —— 串了上下文就是参照物最反对的那种「她记得上一轮的活」 */
let turnSeq = 0

/** 读一位助手的两份文档；「没有」与「坏了」分开说，坏档不冒充空配置（agent-store 同一条口径） */
export function readAssistant(id: string): AssistantProfile | null {
  const home = pathMod.join(AGENT_HOME_ROOT, agentDirName(id))
  const meta = readJsonDoc(pathMod.join(home, 'agent.json'))
  const cfg = readJsonDoc(pathMod.join(home, 'config.json'))
  if (meta.status === 'corrupt' || meta.status === 'unreadable') return null
  if (cfg.status === 'corrupt' || cfg.status === 'unreadable') return null
  const m = meta.status === 'ok' ? (meta.value as Record<string, unknown>) : null
  const c = cfg.status === 'ok' ? (cfg.value as Record<string, unknown>) : null
  if (!m && !c) return null
  const name = String(m?.name || (c?.name as string) || id)
  return { id, name, cfg: c || {} }
}

/** 名册（只读，不归一也不回写 —— 到点跑一次不该顺手洗别人的档案目录） */
export function scanRoster(): Array<{ id: string; name: string; isPrimary: boolean }> {
  let dirs: string[] = []
  try { dirs = fs.readdirSync(AGENT_HOME_ROOT, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name) } catch { return [] }
  const out: Array<{ id: string; name: string; isPrimary: boolean }> = []
  for (const dir of dirs) {
    const r = readJsonDoc(pathMod.join(AGENT_HOME_ROOT, dir, 'agent.json'))
    if (r.status !== 'ok') continue
    const m = r.value as Record<string, unknown>
    const id = String(m.id || dir)
    if (!id) continue
    out.push({ id, name: String(m.name || id), isPrimary: m.isPrimary === true })
  }
  return out
}

/** 主助手（名册里 isPrimary 那一位；没有则名册第一位）—— 作业没点名由谁执行时的回落 */
export function primaryAssistantId(): string {
  const list = scanRoster()
  return (list.find((a) => a.isPrimary) || list[0] || { id: '' }).id
}

/**
 * 跑一次无头助手回合。调用方（调度器）负责超时之外的全部账：并发闸、游标、退避、历史。
 */
export async function runAssistantTurn(params: {
  agentId?: string
  prompt: string
  prefix?: string
  timeoutMs?: number
  triggeredBy?: 'cron' | 'heartbeat'
  jobId?: string
}): Promise<AssistantTurnResult> {
  const startedAt = Date.now()
  const fail = (error: string, agentName = ''): AssistantTurnResult => ({
    status: 'error', text: '', error, agentId: String(params.agentId || ''), agentName,
    durationMs: Date.now() - startedAt, toolCalls: 0,
  })
  const body = String(params.prompt || '').trim()
  if (!body) return fail('「助手执行」这一档要把任务正文写进 prompt 字段（参照物同一条：空正文当场拒）')

  const id = String(params.agentId || '').trim() || primaryAssistantId()
  if (!id) return fail('没有可执行的助手：作业没点名由谁执行，名册里也没有主助手')
  const prof = readAssistant(id)
  if (!prof) return fail(`助手 ${id} 不在名册里（档案读不到，或那份文档坏了）`)

  const cfg = prof.cfg
  const agent = (cfg.agent && typeof cfg.agent === 'object' ? cfg.agent : {}) as Record<string, any>
  const style = (agent.style && typeof agent.style === 'object' ? agent.style : {}) as Record<string, any>
  const model = String(agent.chatModel || '').trim()
  const disabled = Array.isArray((cfg.tools as any)?.disabled) ? [...(cfg.tools as any).disabled.map(String)] : []
  for (const t of ['ask_user_question', 'subagent', 'subagent_job']) if (!disabled.includes(t)) disabled.push(t)

  const ac = new AbortController()
  let to: ReturnType<typeof setTimeout> | null = null
  if (params.timeoutMs) to = setTimeout(() => ac.abort(), params.timeoutMs)
  try {
    const { executeGraph } = await import('../../../src/core-execution-engine.ts')
    const { buildAgentSystemPrompt } = await import('../../../src/core-context.ts')
    const sessionId = `automation:${params.jobId || 'once'}:${startedAt}:${(++turnSeq).toString(36)}`
    const { results, errors } = await executeGraph(
      [{
        id: 'cron-llm',
        type: 'LLM调用',
        data: { nodeType: 'LLM调用', widgetValues: { enable_tools: true, max_turns: MAX_TURNS, system_prompt: '' } },
      }],
      [],
      {
        userMessage: `${params.prefix || (params.triggeredBy === 'heartbeat' ? HEARTBEAT_PROMPT_PREFIX : CRON_PROMPT_PREFIX)}\n\n${body}`,
        // ：漂移态投影（有观察才拼段 —— 无观察返回空串，零行为变化）
        agentPrompt: buildAgentSystemPrompt(cfg as never) + buildPersonalityDriftSection(readPersonality(prof.id)),
        agentId: prof.id,
        agentMemoryEnabled: (cfg.memory as any)?.enabled === true,
        agentGeneEnabled: (cfg.gene as any)?.enabled !== false,
        agentTemperature: style.temperature,
        ...(model ? { llmModel: model } : {}),
        perms: { allowTools: true, allowNetwork: true },
        agentToolsDisabled: disabled,
        agentToolsAllow: parseToolsAllow((cfg.tools as any)?.allow).allow,
        // 每次触发一个新会话键：回合之间不串上下文（参照物 executeIsolated 的那一条）
        sessionId,
        cwd: PRIVATE_ROOT,
        signal: ac.signal,
        log: () => {},
      },
    )
    const durationMs = Date.now() - startedAt
    if (ac.signal.aborted) {
      return { status: 'timeout', text: '', error: `超过 ${Math.round((params.timeoutMs || 0) / 60000)} 分钟没跑完`, agentId: prof.id, agentName: prof.name, model: model || undefined, durationMs, toolCalls: 0 }
    }
    const err = errors && errors[0]
    if (err) return { status: 'error', text: '', error: String((err as any)?.error || err), agentId: prof.id, agentName: prof.name, model: model || undefined, durationMs, toolCalls: 0 }
    const nodeOut = (results instanceof Map ? results.get('cron-llm') : (results as any)?.['cron-llm']) as
      { RESPONSE?: string; TOOL_CALLS?: unknown[] } | undefined
    return {
      status: 'success',
      text: String(nodeOut?.RESPONSE || '').trim(),
      agentId: prof.id,
      agentName: prof.name,
      model: model || undefined,
      durationMs,
      toolCalls: Array.isArray(nodeOut?.TOOL_CALLS) ? nodeOut!.TOOL_CALLS!.length : 0,
    }
  } catch (e) {
    return { status: 'error', text: '', error: e instanceof Error ? e.message : String(e), agentId: prof.id, agentName: prof.name, durationMs: Date.now() - startedAt, toolCalls: 0 }
  } finally {
    if (to) clearTimeout(to)
  }
}
