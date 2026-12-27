// shell-agent-asset.ts — 壳原生「通用 Agent 数字资产」：复合节点 + 参数接口 + 板块选配 + 令牌消费
import { NODE_HELP_CATALOG } from './node-help.ts'
export const SHELL_AGENT_TYPE = 'shell.agent'

/** 通用 Agent 资产的当前版本（M4-a 资产版本化）：Houdini 式 —— 版本是资产身份的一部分（`shell.agent::1.1.0`）；旧版本不删，登记为别名指向新版本，已存盘的工作流仍能解析；资产语义发生不兼容改动时 +1，并在这里登记别名。 */
export const SHELL_AGENT_VERSION = '1.1.0'

/** 旧版本别名（服务票 02）：旧版 `1.0.0` 保留登记，指向当前版本，已存盘工作流照旧可解析。 */
export const SHELL_AGENT_ALIASES: readonly string[] = ['1.0.0']

export type AgentBoardZone = 'left' | 'center' | 'right' | 'bottom'

export type AgentBoardKind =
  | 'conversation-list' | 'input-box' | 'conversation-content' | 'side-panel'
  | 'tasks' | 'explorer' | 'git' | 'editor' | 'chat' | 'context' | 'review' | 'engine' | 'terminal' | 'docs'
  | 'shell' | 'work' | 'composer' | 'start'

export interface AgentBoardDef {
  kind: AgentBoardKind
  title: string
  zone: AgentBoardZone
  tokens: readonly string[]
  ports: readonly string[]
}

const TOKENS = ['--an-surface', '--an-bg-soft', '--an-border', '--an-accent'] as const

// 四条基线板块的并集目录（T2 矩阵逐节点归并）：风格全部走壳令牌，不含任何色值/私有 token
export const AGENT_BOARD_CATALOG: Readonly<Record<AgentBoardKind, AgentBoardDef>> = {
  'conversation-list': { kind: 'conversation-list', title: '对话列表', zone: 'left', tokens: TOKENS, ports: ['SESSION', 'STREAM'] },
  'input-box': { kind: 'input-box', title: '输入区', zone: 'bottom', tokens: TOKENS, ports: ['MESSAGE'] },
  'conversation-content': { kind: 'conversation-content', title: '对话内容', zone: 'center', tokens: TOKENS, ports: ['SESSION', 'MESSAGE', 'STREAM'] },
  'side-panel': { kind: 'side-panel', title: '右侧栏', zone: 'right', tokens: TOKENS, ports: ['SESSION', 'STREAM', 'SUMMARY'] },
  tasks: { kind: 'tasks', title: '任务', zone: 'left', tokens: TOKENS, ports: ['SESSION', 'CWD'] },
  explorer: { kind: 'explorer', title: '资源管理器', zone: 'left', tokens: TOKENS, ports: ['CWD', 'FILES', 'SELECTED'] },
  git: { kind: 'git', title: '源代码管理', zone: 'left', tokens: TOKENS, ports: ['CWD', 'STATUS', 'BRANCH', 'LOG'] },
  editor: { kind: 'editor', title: '代码编辑器', zone: 'center', tokens: TOKENS, ports: ['PATH', 'CONTENT', 'CWD', 'FILE'] },
  chat: { kind: 'chat', title: '对话', zone: 'right', tokens: TOKENS, ports: ['SESSION', 'MESSAGE', 'STREAM', 'RESPONSE'] },
  context: { kind: 'context', title: '上下文', zone: 'right', tokens: TOKENS, ports: ['CONTEXTS'] },
  review: { kind: 'review', title: '执行与改动', zone: 'right', tokens: TOKENS, ports: ['SESSION', 'CHANGES'] },
  engine: { kind: 'engine', title: 'Agent 引擎', zone: 'right', tokens: TOKENS, ports: ['GOAL', 'MESSAGE', 'SESSION', 'CONTEXTS', 'RESPONSE', 'MESSAGES', 'FACTS'] },
  terminal: { kind: 'terminal', title: '终端', zone: 'right', tokens: TOKENS, ports: ['COMMAND', 'CWD', 'OUTPUT'] },
  docs: { kind: 'docs', title: '文档', zone: 'right', tokens: TOKENS, ports: ['DOC', 'PATH'] },
  shell: { kind: 'shell', title: '板块壳', zone: 'left', tokens: TOKENS, ports: ['ACTIVE', 'MODAL'] },
  work: { kind: 'work', title: '工作区', zone: 'center', tokens: TOKENS, ports: ['ACTIVE', 'MODAL', 'ROWS', 'MODE'] },
  composer: { kind: 'composer', title: '输入区 (composer)', zone: 'bottom', tokens: TOKENS, ports: ['activeSession', 'MESSAGE'] },
  start: { kind: 'start', title: '开始页', zone: 'right', tokens: TOKENS, ports: ['SESSIONS', 'SESSION'] },
}

export const BASELINE_TYPE_TO_BOARD: Readonly<Record<string, AgentBoardKind>> = {
  'wb.conversation-list': 'conversation-list',
  'wb.input-box': 'input-box',
  'wb.conversation-content': 'conversation-content',
  'wb.side-panel': 'side-panel',
  'trae.tasks': 'tasks',
  'trae.explorer': 'explorer',
  'trae.git': 'git',
  'trae.editor': 'editor',
  'trae.chat': 'chat',
  'trae.context': 'context',
  'trae.review': 'review',
  'trae.engine': 'engine',
  'trae.terminal': 'terminal',
  'trae.docs': 'docs',
  'evox.shell': 'shell',
  'evox.chat': 'chat',
  'evox.work': 'work',
  'evox.composer': 'composer',
  'evox.engine': 'engine',
  'dsh.start': 'start',
  'dsh.engine': 'engine',
  'dsh.chat': 'chat',
  'dsh.input': 'input-box',
  'dsh.sessions': 'conversation-list',
  '聊天输出': 'chat',
  'chat-dialog': 'chat',
  'assistant': 'chat',
  'sidebar-left': 'conversation-list',
  'group-sidebar': 'conversation-list',
  'task-monitor': 'conversation-list',
  'chat-input': 'input-box',
  'group-settings': 'side-panel',
  'schedule-panel': 'side-panel',
  'platform-panel': 'side-panel',
  'assistant-info': 'side-panel',
  '技能面板': 'side-panel',
}

export function migrateBaselineBoards(nodeTypes: readonly string[]): { boards: AgentBoardKind[]; unmapped: string[] } {
  const boards: AgentBoardKind[] = []
  const unmapped: string[] = []
  for (const type of nodeTypes || []) {
    const kind = BASELINE_TYPE_TO_BOARD[String(type || '')]
    if (!kind) { unmapped.push(String(type || '')); continue }
    boards.push(kind)
  }
  return { boards, unmapped }
}

export function parseAgentBoards(raw: unknown): { boards: AgentBoardKind[]; invalid: string[] } {
  const parts = String(raw ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const boards: AgentBoardKind[] = []
  const invalid: string[] = []
  for (const part of parts) {
    if (part in AGENT_BOARD_CATALOG) boards.push(part as AgentBoardKind)
    else invalid.push(part)
  }
  return { boards, invalid }
}

// 资产外观声明：只允许壳令牌名，不含任何色值/CSS 定义
export function agentAssetAppearance(): { tokensOnly: true; tokens: readonly string[]; boards: Record<string, readonly string[]> } {
  const boards: Record<string, readonly string[]> = {}
  for (const kind of Object.keys(AGENT_BOARD_CATALOG) as AgentBoardKind[]) boards[kind] = AGENT_BOARD_CATALOG[kind].tokens
  return { tokensOnly: true, tokens: TOKENS, boards }
}

export function shellAgentDefaultSubgraph(): Record<string, unknown> {
  return {
    name: '通用 Agent 资产体',
    inputs: [{ id: 'IN', name: 'IN', type: 'DATA', from: { nodeId: 'agent_exec', handle: 'type:IN:DATA' } }],
    outputs: [{ id: 'OUT', name: 'OUT', type: 'DATA', from: { nodeId: 'agent_exec', handle: 'type:MERGED:DATA' } }],
    nodes: [
      { id: 'agent_exec', type: '合并', position: { x: 0, y: 0 }, data: { label: 'Agent 执行体', nodeType: '合并', widgetValues: {} } },
    ],
    links: [],
  }
}

export function shellAgentDef(): Record<string, unknown> {
  return {
    name: SHELL_AGENT_TYPE,
    display_name: '通用 Agent 资产 (Shell Agent)',
    category: '通用',
    description: '壳原生通用 Agent 数字资产：实例化 + 选板块（boards 逗号列表）+ 配参数（goal/maxIterations/budgetMs）+ 连线；决策循环内建，板块外观只消费壳令牌。',
    help: NODE_HELP_CATALOG[SHELL_AGENT_TYPE],
    loopProtocol: 'decision',
    builtinAsset: true,
    assetKind: 'agent',
    // M4-a：资产版本是资产身份的一部分（Houdini 式 `type::version`）；旧版本保留为别名。
    assetVersion: SHELL_AGENT_VERSION,
    boards: Object.keys(AGENT_BOARD_CATALOG),
    appearance: agentAssetAppearance(),
    input: {
      required: {},
      optional: {
        IN: ['DATA', { widget_type: 'none' }],
        INTERRUPT: ['BOOLEAN', { widget_type: 'none' }],
        goal: ['STRING', { widget_type: 'text', default: '' }],
        boards: ['STRING', { widget_type: 'text', default: 'chat,engine' }],
        maxIterations: ['INT', { widget_type: 'int', default: 3, min: 1, max: 100 }],
        budgetMs: ['INT', { widget_type: 'int', default: 0, min: 0, max: 3600000 }],
      },
    },
    output: ['DATA', 'INT', 'STRING', 'STRING'],
    output_name: ['OUT', 'iterations', 'stopReason', 'boards'],
    input_order: { required: [], optional: ['IN', 'INTERRUPT', 'goal', 'boards', 'maxIterations', 'budgetMs'] },
    input_port_types: { IN: 'DATA', INTERRUPT: 'BOOLEAN', goal: 'STRING', boards: 'STRING', maxIterations: 'INT', budgetMs: 'INT' },
    output_port_types: { OUT: 'DATA', iterations: 'INT', stopReason: 'STRING', boards: 'STRING' },
    zones: { IN: 'top', INTERRUPT: 'top', OUT: 'bottom', iterations: 'bottom', stopReason: 'bottom', boards: 'bottom' },
    subgraph: shellAgentDefaultSubgraph(),
  }
}

// 旧版本不删：以 `shell.agent::1.0.0` 登记别名定义，同步进版本表后旧引用解析到当前版本。
// 只登记当前版本；旧版别名由 SHELL_AGENT_ALIASES + syncAssetVersionRegistry 解析，
// 不把 `shell.agent::1.0.0` 塞进 nodeDefs（否则会破坏 T7 壳内置类型接缝）
export const shellAgentDefs: Record<string, unknown> = {
  [SHELL_AGENT_TYPE]: shellAgentDef(),
}

export interface ShellAgentWorkflowOpts {
  name?: string
  page: string
  boards?: readonly string[]
  goal?: string
  maxIterations?: number
  budgetMs?: number
  title?: string
}

// 零内部开发搭图：单颗 shell.agent（参数接口 + 板块选配），连线留给作者
export function createShellAgentWorkflow(opts: ShellAgentWorkflowOpts): Record<string, unknown> {
  const boards = (opts.boards || ['chat', 'engine']).join(',')
  return {
    name: opts.name || '通用 Agent',
    page: opts.page,
    version: 1,
    nodes: [
      {
        id: 'agent',
        type: SHELL_AGENT_TYPE,
        position: { x: 0, y: 0 },
        data: {
          nodeType: SHELL_AGENT_TYPE,
          title: opts.title || '通用 Agent',
          loopProtocol: 'decision',
          // M4-a：实例记下资产版本 —— 资产升版后能知道这张图当年用的是哪一版。
          assetVersion: SHELL_AGENT_VERSION,
          widgetValues: {
            goal: opts.goal || '',
            boards,
            maxIterations: opts.maxIterations ?? 3,
            budgetMs: opts.budgetMs ?? 0,
          },
          subgraph: shellAgentDefaultSubgraph(),
        },
      },
    ],
    edges: [],
  }
}
