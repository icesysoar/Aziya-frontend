/**
 * self-profile-tool.ts — Agent 自主档案调整工具（）
 * ============================================================================
 * 让助手在对话中**更新自己的身份简介/意识**（identity / ishiki），写入
 * 会话绑定助手的档案（与右栏「助手信息」面板、设置→助手 同一份数据
 * = mock 端 agentConfigs，经 PUT /api/agents/:id/config 同源）。
 *
 * 状态归属：档案存储在后端（agentConfigs），故本模块只持有**工具 schema +
 * 注入的执行 handler**（registerSelfProfileHandler 由 mock server 启动时注册，
 * 与 remote.ts「执行在后端 Node 进程」的架构一致）。未注册时诚实抛错。
 *
 * 危险性：不设 dangerous —— 写入面严格限定为「当前会话绑定的那个助手」的
 * 人格字段（由 ctx.agentId 服务端定靶，模型无法指定他人 id），可经面板随时改回。
 * ============================================================================
 */
import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
import { AGENT_FIELD_LABELS, AGENT_TEXT_LIMITS, checkAgentText, type AgentLimitedField } from './agent-profile-limits.ts'
export interface SelfProfilePatch {
  identity?: string
  ishiki?: string
  /** 2026-10-23：四格自述也能由助手自己改（上限住 lib/agent-profile-limits.ts） */
  publicDescription?: string
  moodImitationDialogs?: string
  beginDialogs?: string[]
  customErrorMessage?: string
}

export type SelfProfileHandler = (
  agentId: string,
  patch: SelfProfilePatch,
) => Promise<Record<string, unknown>> | Record<string, unknown>

let handler: SelfProfileHandler | null = null

/** 后端注册写入实现（传 null 可注销，测试/降级用） */
export function registerSelfProfileHandler(h: SelfProfileHandler | null): void {
  handler = h
}

/** 更新自身助手档案（identity/ishiki 至少其一） */
export const updateSelfProfileTool: AgentTool = {
  name: 'update_self_profile',
  description:
    `更新你自己（当前会话绑定的助手）的档案：identity=身份简介（Markdown，首行为个性签名）、ishiki=意识（性格与行事风格）、publicDescription=派单说明书（别的助手何时该把任务派给你）、moodImitationDialogs=语气模仿样本、beginDialogs=预设开场（一行一条）、customErrorMessage=报错人设。至少提供其一，提供的字段**整段替换**，写入即时生效于面板与后续对话的人格。字数上限：派单说明书 ${AGENT_TEXT_LIMITS.publicDescription} 字、语气模仿样本 ${AGENT_TEXT_LIMITS.moodImitationDialogs} 字、预设开场 ${AGENT_TEXT_LIMITS.beginDialogs} 字、报错人设 ${AGENT_TEXT_LIMITS.customErrorMessage} 字，超限写入会被拒。`,
  parameters: {
    type: 'object',
    properties: {
      identity: { type: 'string', description: '新的身份简介全文（Markdown，可省）' },
      ishiki: { type: 'string', description: '新的意识描述全文（可省）' },
      publicDescription: { type: 'string', description: `新的派单说明书全文，最多 ${AGENT_TEXT_LIMITS.publicDescription} 字（可省）` },
      moodImitationDialogs: { type: 'string', description: `新的语气模仿样本，最多 ${AGENT_TEXT_LIMITS.moodImitationDialogs} 字（可省）` },
      beginDialogs: { type: 'array', items: { type: 'string' }, description: `新的预设开场，一行一条，拼起来最多 ${AGENT_TEXT_LIMITS.beginDialogs} 字（可省）` },
      customErrorMessage: { type: 'string', description: `新的报错人设全文，最多 ${AGENT_TEXT_LIMITS.customErrorMessage} 字（可省）` },
    },
    required: [],
  },
  /**
   * 危险（2026-09-27 接管实战复测后补）：它**整段替换**人格档案并立即落盘 —— 当天我自己的
   * 工具矩阵就把星痕翼的 identity 写掉了一次（八位种子助手的 config.json 在 git 里，逐字节复原了；
   * 新建助手与 sessions/memory 不在跟踪范围）。
   * 此前它没标 dangerous，任何拿 token 的进程带个 agentId 就能改「她是谁」；
   * 现在它与其他危险件同一待遇：要会话批准 ∧ 档案 tools.allow 允许。
   */
  dangerous: true,
  execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    if (!handler) throw new Error('自主档案写入未注册（后端不支持该工具）')
    const agentId = String(ctx?.agentId || '').trim()
    if (!agentId) throw new Error('当前会话未绑定助手，无法更新档案')
    const patch: SelfProfilePatch = {}
    if (args.identity != null) patch.identity = String(args.identity)
    if (args.ishiki != null) patch.ishiki = String(args.ishiki)
    const limited: AgentLimitedField[] = ['publicDescription', 'moodImitationDialogs', 'beginDialogs', 'customErrorMessage']
    for (const field of limited) {
      const raw = args[field]
      if (raw == null) continue
      const value = field === 'beginDialogs'
        ? (Array.isArray(raw) ? raw.map((s) => String(s).trim()).filter(Boolean) : String(raw).split('\n').map((s) => s.trim()).filter(Boolean))
        : String(raw)
      const check = checkAgentText(field, value)
      if (!check.ok) throw new Error(check.error || `${AGENT_FIELD_LABELS[field]}超出上限`)
      if (field === 'beginDialogs') patch.beginDialogs = value as string[]
      else if (field === 'publicDescription' || field === 'moodImitationDialogs' || field === 'customErrorMessage') patch[field] = String(value)
    }
    if (!Object.keys(patch).length) {
      throw new Error('至少提供一个字段：identity / ishiki / publicDescription / moodImitationDialogs / beginDialogs / customErrorMessage')
    }
    return handler(agentId, patch)
  },
}
