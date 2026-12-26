// workbuddy.ts — WorkBuddy 四节点三分类适配声明（服务票 04；只读依据 index.mjs / workflows/workbuddy.json）
import { AGENT_BOARD_CATALOG } from '../shell-agent-asset.ts'
import { auditChatContract, chatMinContractOf, type ChatContractDecl, type ChatContractIssue, type ChatMinContract } from '../chat-contract.ts'

/** UI 四节点 → T02 已登记基线类型（真实节点名见 workbuddy.json / index.mjs） */
export const WORKBUDDY_NODE_BASELINE: Readonly<Record<string, string>> = {
  'wb.conversation-content': 'wb.conversation-content',
  'wb.context-panel': 'wb.side-panel',
  'wb.composer': 'wb.input-box',
  'wb.conversation-list': 'wb.conversation-list',
}
/** 欢迎语（welcome.eyebrow）/ 占位提示 / 发送按钮文案的参数键；默认值取自 workbuddy.json */
export const WORKBUDDY_TEXT_KEYS = { welcome: 'empty_text', placeholder: 'placeholder', sendLabel: 'send_label' } as const
export const WORKBUDDY_TEXT_DEFAULTS = {
  welcome: '开始与 Agent 对话',
  placeholder: '发消息或创建任务，/ 调用指令，@ 文件或对话',
  sendLabel: '发送',
} as const

const CALLBACKS: Readonly<Record<string, readonly string[]>> = {
  'wb.conversation-content': ['onHeaderAction', 'onMessageAction', 'onToolToggle', 'onSuggestion'],
  'wb.context-panel': [],
  'wb.composer': ['onSuggestion'],
  'wb.conversation-list': ['onSelectView', 'onNew', 'onToolbarAction'],
}
const OUTPUTS: Readonly<Record<string, readonly string[]>> = {
  'wb.conversation-content': ['SESSION', 'STREAM'],
  'wb.context-panel': ['SUMMARY'],
  'wb.composer': ['MESSAGE'],
  'wb.conversation-list': ['activeSession', 'STREAM'],
}

export interface WorkbuddyNodeClassification {
  readonly node: string
  readonly baseline: string
  readonly contract: ChatMinContract
  /** 三分类声明：params=widgets / inputs=只读输入口 / outputs+callbacks=动作出口双形态 */
  readonly decl: ChatContractDecl
  readonly issues: readonly ChatContractIssue[]
  readonly widgetInputOverlap: readonly string[]
}

export function workbuddyChatAdapter() {
  const nodes: WorkbuddyNodeClassification[] = Object.entries(WORKBUDDY_NODE_BASELINE).map(([node, baseline]) => {
    const contract = chatMinContractOf(baseline)
    if (!contract) throw new Error(`unmapped WorkBuddy baseline: ${baseline}`)
    const params = [...contract.paramKeys]
    const inputs = [...contract.readonlyInputs]
    const decl: ChatContractDecl = {
      params,
      inputs,
      outputs: [...(OUTPUTS[node] ?? [contract.actionExit.port])],
      callbacks: [...(CALLBACKS[node] ?? [])],
    }
    return {
      node, baseline, contract, decl,
      issues: auditChatContract(baseline, decl),
      widgetInputOverlap: params.filter((k) => inputs.includes(k)),
    }
  })
  const widgetPortOverlap = nodes.flatMap((n) =>
    n.decl.params!.filter((k) => AGENT_BOARD_CATALOG[n.contract.board].ports.includes(k)))
  return {
    family: 'WorkBuddy' as const,
    nodes,
    textKeys: WORKBUDDY_TEXT_KEYS,
    textDefaults: WORKBUDDY_TEXT_DEFAULTS,
    issues: nodes.flatMap((n) => n.issues),
    widgetPortOverlap,
  }
}
