/**
 * agent-persona.ts — 会话绑定助手 → LLM 人格段装配（nodes-50）
 * ============================================================================
 * 链路：会话 meta.launchAgentId → agentConfigGet 拉取助手档案 →
 *       拼装「身份/意识/对话风格」人格段 + 禁用工具清单 →
 *       App.runNodeSubgraph 经 executeGraph opts.agentPrompt 注入执行引擎 →
 *       execution-engine 传入 buildAgentSystemPrompt（替换默认「编码助手」身份段）。
 *
 * 设计约束：
 *  - 助手未绑定 / 后端不可达 / 配置 404 → 返回空对象，**不阻断发送**（对话零降级）；
 *  - 短 TTL 缓存（5s）—— 同一会话连续发消息不重复拉取，改动配置后 5s 内生效；
 *  - 人格段是「附加段落」而非自由文本：字段缺失时跳过对应小节，不产生空标题。
 */
import { agentConfigGet, type AgentConfig } from './agent-agents.ts'
import { identityText } from './agent-identity.ts'
import { archiveParts, pinsSection, skillsSection } from '../../../src/core-prompt-parts.ts'
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
// -5 (S5): 人格三件的段渲染唯一实现（群聊 context.ts 同源消费，杜绝双份文案）
import { buildMoodImitationSection, buildBeginDialogsSection } from '../../../src/sys-system-prompt.ts'
import { parseToolsAllow } from '../../tool/core/tool-perms.ts'
// platform-29 (B3): 记忆段开关归一唯一实现（memory-loader 导出，群聊 scheduler 同源消费）
import { resolveMemoryEnabled } from '../../memory/core/memory-loader.ts'
const chatConfig = buildConnectionConfig()

export interface AgentPersona {
  /** 人格段文本（含 '# 助手身份' 等小节）；无有效档案时为 undefined */
  prompt?: string
  /** 该助手禁用的工具名清单（如 ['bash']）；无则为 undefined */
  disabledTools?: string[]
  /**
   * b（2026-09-27）：档案 `tools.allow` = 危险工具的**可批准范围**。
   * `null` = 未设（不限制，与存量一致）；数组（含空）= 白名单，只有列出的危险工具还能被批准。
   * 与 `perms.allowTools`（本轮会话是否批准）是两个维度，判定合流在
   * `runtime/agent/tool-perms.ts` 的 `decideToolCall()`。
   */
  allowTools?: string[] | null
  /**
   * V2（2026-09-18）: 助手档案 `agent.style.temperature` → LLM 采样温度。
   * 与 `runtime/multi-agent/scheduler.ts:80` 同源字段；未配置 / 非法值 → undefined
   * （执行引擎回落节点 widget → 兜底 '0.7'，零行为变化）。
   */
  temperature?: number
  /**
   * (MS-4 B1): 经验基因段开关 —— 档案 `gene.enabled` 两态归一。
   * 缺省（无 gene 键）= true（默认开启）；显式 false = 关闭。
   * 未绑定助手 / 档案不可达 → undefined（执行引擎按开启处理，与无 persona 旧行为一致）。
   */
  geneEnabled?: boolean
  /**
   * platform-29 (MS-4 B3): 长期记忆段开关 —— 档案 `memory.enabled`（右栏/设置页记忆开关写入的字段）。
   * 与 gene 相反：**显式 true 才开**（该键历史语义 = 用户手拨开关，未拨 = 未授权进 prompt）。
   * 消费点 = 单聊宿主传 ctx.agentMemoryEnabled → 执行引擎 memory-loader 装配。
   */
  memoryEnabled?: boolean
}

/**
 * : 档案 → 基因段开关（纯函数，两态单测靶点）。
 * 语义：只有显式 false 才关（gene 库默认惠及所有助手；关是逐个档案的例外）。
 */
export function resolveGeneEnabled(cfg: AgentConfig | null | undefined): boolean {
  return cfg?.gene?.enabled !== false
}

const TTL_MS = 5000
const cache = new Map<string, { at: number; data: AgentPersona }>()

/** 回复长度偏好 → 人话 */
function replyLengthText(v: unknown): string | null {
  if (v === 'short') return '回复简短精炼，先给结论再给要点'
  if (v === 'long') return '回复详尽完整，展开说明关键细节'
  if (v === 'medium') return '回复详略适中'
  return null
}

/** AgentConfig → 人格段文本（字段缺失自动跳节） */
export function buildAgentPersonaPrompt(cfg: AgentConfig): string {
  const name = String(cfg?.agent?.name || '').trim()
  // ：identity 实测可能是对象（wq-apprentice）——唯一取数口在 lib/agent-identity.ts，
  // 这里 `String(cfg?.identity)` 会得到 "[object Object]"，等于把假人格喂给模型。
  const identity = identityText(cfg?.identity).trim()
  const ishiki = String(cfg?.ishiki || '').trim()
  // 2026-10-23：派单说明书也进自己的上下文 —— 此前它只出现在「别的助手」的派单名单里，
  // 助手本人看不到「我什么时候该被派活」，自述与实际行为对不上。
  const publicDescription = String(cfg?.publicDescription || '').trim()
  const style = cfg?.agent?.style || {}
  const styleLines: string[] = []
  const len = replyLengthText((style as { replyLength?: string })?.replyLength)
  if (len) styleLines.push(`- 详略：${len}。`)
  styleLines.push(
    (style as { useEmoji?: boolean })?.useEmoji
      ? '- 表情：可以适当使用 emoji 让语气更生动。'
      : '- 表情：不使用 emoji，保持克制专业。',
  )
  const sections: string[] = []
  const head = name ? `你是助手「${name}」。` : '你是用户的专属助手。'
  if (identity) sections.push(`# 助手身份\n${head}\n${identity}`)
  else sections.push(`# 助手身份\n${head}\n\n（该助手未填写身份简介 —— 此为通用兜底，不冒充任何特定人格）\n\n## 核心职责\n- **读代码**：用 read 工具读取 UTF-8 文本文件（支持 offset/limit 分页），不凭记忆或猜测。\n- **改代码**：优先用 edit（精确字符串替换）或 write（整体写入）；少用 shell 命令改写文件。\n- **找文件**：用 glob 匹配路径，不用 ls/find；搜内容用 grep。\n- **验结果**：修改后必须重新 read 验证，确保「改了什么 / 怎么验证的 / 结果」都写在正文回复里。\n\n## 对话风格\n- 结论用中文，简洁直接；不寒暄、不复述用户已说过的话。\n- 代码片段、路径、命令保持原样，不要翻译或改写。\n- 不确定就先查证（读文件、检索、执行命令）；禁止编造文件内容、API、执行结果或测试结论。`,
    )
  if (ishiki) sections.push(`# 性格与态度\n${ishiki}`)
  // pins / skills 此前只有群聊链认 —— 单聊与画布链上，档案里写的这两格到不了模型。
  // 存在性与措辞都改读 `prompt-parts.ts` 那一格（三条链同一判据），这一段补上后 A/B/C 三链一致。
  const keys = archiveParts({
    identity,
    ishiki,
    pins: cfg?.pins,
    skillsEnabled: cfg?.skills?.enabled,
    mood: cfg?.moodImitationDialogs,
    beginDialogs: cfg?.beginDialogs,
    memoryEnabled: cfg?.memory?.enabled,
  })
  if (keys.includes('pins')) sections.push(pinsSection(cfg?.pins).trim())
  if (keys.includes('skills')) sections.push(skillsSection(cfg?.skills?.enabled).trim())
  if (publicDescription) sections.push(`# 派单说明书\n${publicDescription}`)
  sections.push(`# 对话风格\n${styleLines.join('\n')}`)
  // -5 (S5): 语气模仿样本 + 预设开场（档案可空，空 = 不产生段落，零行为变化）
  const mood = buildMoodImitationSection(cfg?.moodImitationDialogs)
  if (mood) sections.push(mood)
  const begins = buildBeginDialogsSection(cfg?.beginDialogs)
  if (begins) sections.push(begins)
  return sections.join('\n\n')
}

/**
 * 取会话绑定助手的人格段 + 禁用工具。
 * 任何失败（未绑定/网络/404）都静默降级为空对象 —— 人格缺失绝不阻断对话。
 */
export async function fetchAgentPersona(agentId: string): Promise<AgentPersona> {
  const id = String(agentId || '').trim()
  if (!id) return {}
  const hit = cache.get(id)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data
  try {
    const cfg = await agentConfigGet(chatConfig, id)
    // V2: GET 端已把存量顶层 style 归一进 agent.style（mock/server.ts），此处单点读取即可
    const rawTemp = (cfg?.agent?.style as { temperature?: unknown } | undefined)?.temperature
    const temp = typeof rawTemp === 'number' && Number.isFinite(rawTemp) ? rawTemp : undefined
    const data: AgentPersona = {
      prompt: buildAgentPersonaPrompt(cfg),
      disabledTools: Array.isArray(cfg?.tools?.disabled) ? cfg.tools.disabled.filter(Boolean) : undefined,
      allowTools: parseToolsAllow(cfg?.tools?.allow).allow,
      temperature: temp,
      geneEnabled: resolveGeneEnabled(cfg),
      // platform-29 (B3): 显式 true 才开（右栏「记忆」开关 → 单聊注入的唯一门）
      memoryEnabled: resolveMemoryEnabled(cfg),
    }
    cache.set(id, { at: Date.now(), data })
    return data
  } catch {
    return {}
  }
}

/** 配置保存后调用可立即生效（RailAssistantPanel/设置页保存时清缓存） */
export function clearAgentPersonaCache(id?: string): void {
  if (id) cache.delete(id)
  else cache.clear()
}
