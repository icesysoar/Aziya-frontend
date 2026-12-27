// chat-contract.ts — 对话栏最小契约（票 03）：按 BASELINE_TYPE_TO_BOARD 真实基线映射派生
// 参数键（P4：配置只走 widgets）/ 只读输入口（P6：必连口）/ 动作出口双形态（回调信号 + 基线端口载荷）。
import { AGENT_BOARD_CATALOG, BASELINE_TYPE_TO_BOARD, type AgentBoardKind } from './shell-agent-asset.ts'
import { WORKBENCH_PANELS, type WorkbenchPanelId } from './workbench-panel-types.ts'

export type ChatFamily = 'WorkBuddy' | 'DeepSeek' | 'Trae' | 'EvoX' | 'Fifth'
export type ChatBucket = 'param' | 'content' | 'actionExit'

export interface ChatMinContract {
  readonly nodeType: string
  readonly family: ChatFamily
  readonly board: AgentBoardKind
  readonly panel: WorkbenchPanelId | null
  readonly paramKeys: readonly string[]
  readonly readonlyInputs: readonly string[]
  readonly requiredPorts: readonly string[]
  readonly actionExit: {
    readonly port: string
    readonly forms: readonly ['signal', 'payload']
    readonly semantics: string
    readonly callbacks: readonly string[]
  }
}
export interface ChatContractDecl {
  readonly params?: readonly string[]
  readonly inputs?: readonly string[]
  readonly outputs?: readonly string[]
  readonly callbacks?: readonly string[]
}
export interface ChatContractIssue {
  readonly bucket: ChatBucket
  readonly key: string
  readonly reason: string
}

const FAMILY_OF: Readonly<Record<string, ChatFamily>> = {
  wb: 'WorkBuddy', dsh: 'DeepSeek', trae: 'Trae', evox: 'EvoX',
  '聊天输出': 'Fifth', 'chat-dialog': 'Fifth', 'assistant': 'Fifth',
  'sidebar-left': 'Fifth', 'group-sidebar': 'Fifth', 'task-monitor': 'Fifth',
  'chat-input': 'Fifth', 'group-settings': 'Fifth', 'schedule-panel': 'Fifth',
  'platform-panel': 'Fifth', 'assistant-info': 'Fifth', '技能面板': 'Fifth',
}
const BOARD_PANEL: Readonly<Partial<Record<AgentBoardKind, WorkbenchPanelId>>> = {
  'conversation-list': 'workbench.taskList', tasks: 'workbench.taskList', start: 'workbench.taskList',
  'input-box': 'workbench.agentChat', 'conversation-content': 'workbench.agentChat',
  chat: 'workbench.agentChat', composer: 'workbench.agentChat',
  'side-panel': 'workbench.context', context: 'workbench.context',
  engine: 'workbench.engine', review: 'workbench.review', explorer: 'workbench.explorer',
  git: 'workbench.sourceControl', editor: 'workbench.editor', terminal: 'workbench.terminal',
}
// 参数键均取自真实基线 widgetValues（workbuddy.json / index.mjs）与 shellAgentDef 参数接口
const PARAMS: Readonly<Partial<Record<AgentBoardKind, readonly string[]>>> = {
  'conversation-list': ['title', 'search'], tasks: ['title', 'search'], start: ['title'],
  'input-box': ['placeholder', 'send_label'], composer: ['placeholder', 'send_label'],
  'conversation-content': ['title', 'empty_text', 'placeholder', 'send_label'],
  chat: ['title', 'empty_text', 'placeholder', 'send_label'],
  'side-panel': ['title'], context: ['title'],
  engine: ['goal', 'maxIterations', 'budgetMs'],
}
const INPUT_NAMES = new Set(['SESSION', 'MESSAGE', 'STREAM', 'CONTEXTS', 'activeSession', 'CWD', 'GOAL', 'SESSIONS', 'PATH', 'CONTENT', 'COMMAND', 'DOC'])
const SOURCE_BOARDS = new Set<AgentBoardKind>(['conversation-list', 'input-box', 'start', 'tasks', 'explorer', 'git', 'docs', 'shell', 'work'])
const REQUIRED: Readonly<Partial<Record<AgentBoardKind, readonly string[]>>> = {
  'conversation-content': ['SESSION', 'MESSAGE'], chat: ['SESSION', 'MESSAGE'],
  'side-panel': ['SESSION', 'STREAM'], engine: ['SESSION', 'MESSAGE'], review: ['SESSION'],
}
const ACTION_PRIORITY = ['SUMMARY', 'RESPONSE', 'STREAM', 'MESSAGE', 'SESSION', 'OUTPUT', 'FILE', 'CHANGES', 'SELECTED', 'STATUS', 'DOC', 'ACTIVE', 'CONTEXTS']
const ACTION_OVERRIDE: Readonly<Partial<Record<AgentBoardKind, string>>> = { 'conversation-list': 'SESSION', review: 'CHANGES' }
const ACTION_ALIASES: Readonly<Record<string, readonly string[]>> = { SESSION: ['activeSession'] }

/** 未登记的基线类型返回 null；已登记类型四族均有最小契约。 */
export function chatMinContractOf(nodeType: string): ChatMinContract | null {
  const board = BASELINE_TYPE_TO_BOARD[String(nodeType || '')]
  if (!board) return null
  const family = FAMILY_OF[String(nodeType).split('.')[0]]
  if (!family) return null
  const ports = AGENT_BOARD_CATALOG[board].ports
  const actionPort = ACTION_OVERRIDE[board] || ACTION_PRIORITY.find((p) => ports.includes(p)) || ports[ports.length - 1]
  const readonlyInputs = SOURCE_BOARDS.has(board) ? [] : ports.filter((p) => INPUT_NAMES.has(p) && p !== actionPort)
  const requiredPorts = (REQUIRED[board] || []).filter((p) => readonlyInputs.includes(p))
  const panel = BOARD_PANEL[board] ?? null
  const callbacks = panel ? WORKBENCH_PANELS[panel].params.filter((k) => k.startsWith('on')) : []
  return {
    nodeType, family, board, panel,
    paramKeys: PARAMS[board] || ['title'],
    readonlyInputs, requiredPorts,
    actionExit: {
      port: actionPort,
      forms: ['signal', 'payload'],
      semantics: `${family}：交互出口双形态 = 面板 on* 回调只发信号（写出口表 lastAction）+ 基线端口 ${actionPort} 承载内容/动作载荷，不直调壳能力`,
      callbacks,
    },
  }
}

/** 三分类核对：param（参数键）/ content（只读输入口与内容出口）/ actionExit（交互出口双形态）。返回违规清单，空 = 合规。 */
export function auditChatContract(nodeType: string, decl: ChatContractDecl = {}): ChatContractIssue[] {
  const c = chatMinContractOf(nodeType)
  if (!c) return [{ bucket: 'content', key: nodeType, reason: 'unmapped-baseline-type' }]
  const issues: ChatContractIssue[] = []
  const params = decl.params ?? [], inputs = decl.inputs ?? [], outputs = decl.outputs ?? [], callbacks = decl.callbacks ?? []
  const boardPorts = new Set<string>(AGENT_BOARD_CATALOG[c.board].ports)
  const aliases = ACTION_ALIASES[c.actionExit.port] ?? []
  for (const k of params) {
    if (k.startsWith('on')) issues.push({ bucket: 'param', key: k, reason: 'callback-in-params' })
    else if (!c.paramKeys.includes(k)) issues.push({ bucket: 'param', key: k, reason: 'unknown-param' })
    if (inputs.includes(k)) issues.push({ bucket: 'param', key: k, reason: 'P4-widget-as-port' })
  }
  for (const k of inputs) if (!c.readonlyInputs.includes(k)) issues.push({ bucket: 'content', key: k, reason: 'non-readonly-input' })
  for (const k of c.requiredPorts) if (!inputs.includes(k)) issues.push({ bucket: 'content', key: k, reason: 'required-input-unwired' })
  for (const k of outputs) {
    if (!boardPorts.has(k) && !aliases.includes(k)) issues.push({ bucket: 'content', key: k, reason: 'unknown-content-port' })
    if (c.paramKeys.includes(k)) issues.push({ bucket: 'content', key: k, reason: 'P4-widget-as-port' })
  }
  if (!callbacks.some((k) => c.actionExit.callbacks.includes(k)) && !outputs.some((k) => k === c.actionExit.port || aliases.includes(k)))
    issues.push({ bucket: 'actionExit', key: c.actionExit.port, reason: 'missing-action-exit' })
  for (const k of callbacks) if (typeof k !== 'string' || !k.startsWith('on') || !c.actionExit.callbacks.includes(k)) issues.push({ bucket: 'actionExit', key: String(k), reason: 'unknown-action-callback' })
  return issues
}
