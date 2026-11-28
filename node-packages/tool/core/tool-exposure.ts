/**
 * tool-exposure.ts — 工具暴露面（常驻 / 场景组 / 按需装载）
 * ============================================================================
 * 背景：此前一次把 108 件工具的 schema 全量发给模型（实测 ≈20.6K token），而裁剪只在
 * 「窗口 × 0.35 装不下」时触发 —— 262K 窗口下永不触发，这笔固定开销等于白付。
 *
 * 本模块只回答一个问题：**这一轮先暴露哪一批、其余怎么按需取**。
 *   - 常驻集：读写/检索/执行/清单/目标/委派/知识这些高频件，任何任务都可能用到；
 *   - 场景组：浏览器、桌面、工作流/媒体、节点包、知识、后台、协作 —— 默认不发；
 *   - 判定：从本轮用户文本里只认**明确关键词**（如「浏览器」「工作流」），不猜、不按 model id 特判；
 *   - 其余留在 `deferred`，由 `load_tools` 工具在循环中装载（见 load-tools-tool.ts）。
 *
 * 这里不裁剪、不排序：绝对预算的裁剪仍由 call-llm 的 `fitToolsToBudget` 做，
 * 被裁掉的那部分会并回 deferred —— 所以模型永远有一条「取回来」的路，而不是静默消失。
 */
import type { AgentTool } from './tool-registry.ts'
import { estimateTokens } from '../../../src/core-token-estimate.ts'
/**
 * 工具 schema 的绝对上限（token）。与窗口无关 —— 窗口再大，工具描述也不许无限膨胀。
 * 取值口径：DSH 实测约 8.3K；我们常驻集按 28 件估算约 6–8K，留一点余量到 9.5K。
 */
export const TOOL_SCHEMA_ABSOLUTE_MAX_TOKENS = 9_500

/** 场景组：一个组对应一类任务，按需整组装载。 */
export type ToolGroupKey = 'browser' | 'desktop' | 'workspace' | 'nodes' | 'knowledge' | 'ops' | 'collab'

export interface ToolGroupDef {
  key: ToolGroupKey
  /** 给模型看的中文名 */
  label: string
  /** 一句话说明「什么时候该装它」 */
  hint: string
  match: (name: string) => boolean
}

/** 组的顺序 = 描述里的展示顺序（重场景在前，读起来像一张菜单）。 */
export const TOOL_GROUP_DEFS: ToolGroupDef[] = [
  {
    key: 'browser',
    label: '网页操控',
    hint: '打开/操作真实网页、读取页面内容',
    match: (n) => n.startsWith('browser_'),
  },
  {
    key: 'desktop',
    label: '桌面操控',
    hint: '截屏、鼠标键盘、应用窗口',
    match: (n) => n.startsWith('computer_'),
  },
  {
    key: 'workspace',
    label: '工作流与媒体',
    hint: '跑工作流、改节点参数、生图/媒体、应用数据',
    match: (n) =>
      n.startsWith('workflow_')
      || n.startsWith('media_')
      || n.startsWith('app_')
      || n === 'page_command'
      || n === 'data_store'
      || n === 'task_update',
  },
  {
    key: 'nodes',
    label: '节点包',
    hint: '列出/安装/卸载画布节点包',
    match: (n) => n.includes('node_package'),
  },
  {
    key: 'knowledge',
    label: '知识与历史',
    hint: '知识库、长期记忆、历史会话、图片',
    match: (n) =>
      n.startsWith('kb_')
      || n.startsWith('history_')
      || n === 'memory'
      || n === 'read_image'
      || n === 'update_self_profile',
  },
  {
    key: 'ops',
    label: '后台与环境',
    hint: '后台任务、预览、环境读数、定时记录',
    match: (n) =>
      n.startsWith('job_')
      || n === 'serve_preview'
      || n === 'preview_check'
      || n === 'check_runtime_env'
      || n.startsWith('scheduled_'),
  },
  {
    key: 'collab',
    label: '协作',
    hint: '私聊其他助手',
    match: (n) => n === 'dm',
  },
]

/**
 * 常驻工具：任何任务都可能用到，默认每一轮都发。
 * 这份名单不是「核心度排名」，而是「为了省一次 load_tools 往返，值得常驻」的那批；
 * 真正被绝对预算裁掉时，非名单内的会先走，名单内的兜底保留（fitToolsToBudget 的既有语义）。
 */
export const ALWAYS_ON_TOOL_NAMES: readonly string[] = [
  // 读写与执行
  'read', 'write', 'edit', 'apply_patch', 'glob', 'grep', 'bash', 'run_python',
  // 清单与问人
  'todo_write', 'todo_create', 'todo_get', 'todo_update', 'todo_list', 'ask_user_question',
  // 目标与委派
  'create_goal', 'get_goal', 'update_goal', 'subagent', 'subagent_job',
  // 网络与技能
  'web_fetch', 'web_search', 'skill', 'now',
  /**
   * 2026-11-07（固定开销治理）：**凡属场景组的件一律不常驻** —— knowledge 六件
   * （kb_search / kb_read / memory / history_search / history_read / read_image）、
   * ops 四件（job_list / job_output / job_kill / check_runtime_env）与无组的 http_request
   * 不再每轮发 schema，改由组关键词（见 GROUP_KEYWORDS）或 `load_tools` 按需装载。
   * 依据：常驻集 35 → 24 件（向 DSH 的量级靠），省的是「不进场也发」的固定开销，不是功能。
   */
]

/** 明确关键词 → 场景组。只认不会在普通编码对话里误撞的词。 */
const GROUP_KEYWORDS: Record<ToolGroupKey, string[]> = {
  browser: ['浏览器', '网页', '网站', 'http://', 'https://', 'browser'],
  desktop: ['桌面', '屏幕', '鼠标', '键盘', '截图', 'computer use'],
  workspace: ['工作流', '画布', '节点参数', '生图', '跑图', '媒体', '应用数据'],
  nodes: ['节点包'],
  knowledge: ['知识库', '长期记忆', '历史会话', '上次聊'],
  ops: ['后台任务', '定时', '预览', '运行环境'],
  collab: ['私聊', '另一位助手'],
}

/** 某个工具属于哪个场景组；不属于任何组的返回空串（= 常驻候选）。 */
export function toolGroupOf(name: string): ToolGroupKey | '' {
  for (const def of TOOL_GROUP_DEFS) {
    if (def.match(name)) return def.key
  }
  return ''
}

/** 从本轮文本里识别要预装的场景组（保守关键词；没有命中就是空数组）。 */
export function detectScenarioGroups(text: string): ToolGroupKey[] {
  const t = String(text || '').toLowerCase()
  if (!t.trim()) return []
  const out: ToolGroupKey[] = []
  for (const def of TOOL_GROUP_DEFS) {
    const words = GROUP_KEYWORDS[def.key] || []
    if (words.some((w) => t.includes(w.toLowerCase()))) out.push(def.key)
  }
  return out
}

export interface ToolExposurePlan {
  /** 这一轮直接发给模型的工具（常驻 + 命中的场景组）；仍需再过绝对预算 */
  resident: AgentTool[]
  /** 其余工具：交给 load_tools 按需装载（永远可达，不会静默消失） */
  deferred: AgentTool[]
  /** 预装命中的场景组 */
  groups: ToolGroupKey[]
}

/**
 * 规划这一轮的工具暴露面。
 * @param all 已经过权限/网络/档案过滤后的全部工具（去重前）
 * @param text 本轮用户文本（用于保守的场景识别）
 * @param extraAlwaysOn 宿主为本轮注入的进程内工具名（群聊频道三工具等）——
 *   它们只在这一轮存在，不能进 deferred：模型拿不到就等于这一轮没有发言的手。
 */
export function planToolExposure(
  all: AgentTool[],
  text: string,
  extraAlwaysOn?: Iterable<string>,
): ToolExposurePlan {
  const byName = new Map<string, AgentTool>()
  for (const t of all) {
    if (t && t.name && !byName.has(t.name)) byName.set(t.name, t)
  }
  const groups = detectScenarioGroups(text)
  const groupSet = new Set(groups)
  const alwaysOn = new Set<string>(ALWAYS_ON_TOOL_NAMES)
  const extraSet = new Set<string>()
  if (extraAlwaysOn) {
    for (const n of extraAlwaysOn) if (n) { alwaysOn.add(n); extraSet.add(n) }
  }

  const resident: AgentTool[] = []
  const deferred: AgentTool[] = []
  const push = (t: AgentTool): void => {
    const g = toolGroupOf(t.name)
    const keep = alwaysOn.has(t.name) || (g !== '' && groupSet.has(g))
    if (keep) resident.push(t)
    else deferred.push(t)
  }
  // 本轮注入的工具排最前：预算真被压缩时它们先被人拿到（模型没有它们就干不了这一轮的事）
  for (const t of byName.values()) if (extraSet.has(t.name)) push(t)
  for (const t of byName.values()) if (!extraSet.has(t.name)) push(t)
  return { resident, deferred, groups }
}

/** 给 load_tools / 系统提示用的一张组菜单（只列真有的组，带件数与示例）。 */
export function renderGroupCatalog(all: AgentTool[]): string {
  const names = Array.from(new Set(all.map((t) => t.name)))
  const lines: string[] = []
  for (const def of TOOL_GROUP_DEFS) {
    const hits = names.filter((n) => def.match(n))
    if (!hits.length) continue
    const examples = hits.slice(0, 3).join('、')
    lines.push(`- ${def.key}（${def.label}，${hits.length} 件）：${def.hint}；例：${examples}`)
  }
  /**
   * 未归组件（如 http_request）：它们不属任何场景组，只会在本菜单里露名字。
   * 不加这一行，模型既看不到名字、也没有组可装载 —— 「改成按需」就变成了「静默删掉」。
   */
  const loose = names.filter((n) => toolGroupOf(n) === '')
  if (loose.length) {
    lines.push(`- 未分组（${loose.length} 件）：用 { tools: [名字] } 单独装载；例：${loose.slice(0, 3).join('、')}`)
  }
  return lines.join('\n')
}

/** 菜单里真有的组 key（给 load_tools 的 enum 用）。 */
export function availableGroupKeys(all: AgentTool[]): ToolGroupKey[] {
  const names = new Set(all.map((t) => t.name))
  return TOOL_GROUP_DEFS.filter((def) => Array.from(names).some((n) => def.match(n))).map((d) => d.key)
}

/** 一组工具 schema 的 token 估算（与 call-llm 的计数口径同一函数）。 */
export function toolSchemaTokens(tools: AgentTool[]): number {
  return estimateTokens(tools)
}
