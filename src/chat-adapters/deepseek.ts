// deepseek.ts — 服务票 07：DeepSeek 族（dsh.chat）本仓适配契约层；仅按基线映射派生，不含包内改造。
import { AGENT_BOARD_CATALOG, BASELINE_TYPE_TO_BOARD, type AgentBoardKind } from '../shell-agent-asset.ts'
import { auditChatContract, chatMinContractOf, type ChatContractDecl, type ChatContractIssue, type ChatMinContract } from '../chat-contract.ts'

export const DEEPSEEK_CHAT_TYPE = 'dsh.chat'

export interface DeepSeekChatAdapter {
  readonly nodeType: string
  readonly family: 'DeepSeek'
  readonly board: AgentBoardKind
  readonly portMap: Readonly<Record<string, string>>
  readonly requiredPorts: readonly string[]
  readonly actionExit: ChatMinContract['actionExit']
  readonly contract: ChatMinContract
  readonly decl: ChatContractDecl
  readonly auditIssues: readonly ChatContractIssue[]
}

const ROLE_OF: Readonly<Record<string, string>> = {
  SESSION: 'session', MESSAGE: 'message', STREAM: 'stream', RESPONSE: 'response',
}

/** 由 BASELINE_TYPE_TO_BOARD / AGENT_BOARD_CATALOG 与最小契约派生 dsh.chat 的端口名、必连口、动作出口映射。 */
export function deepseekChatAdapter(): DeepSeekChatAdapter {
  const nodeType = DEEPSEEK_CHAT_TYPE
  const board = BASELINE_TYPE_TO_BOARD[nodeType]
  const contract = chatMinContractOf(nodeType)
  if (!contract || contract.board !== board || contract.family !== 'DeepSeek' || !board) {
    throw new Error(`[deepseek-chat] 基线映射缺失或契约不一致: ${nodeType}`)
  }
  const ports = AGENT_BOARD_CATALOG[board].ports
  const portMap: Record<string, string> = {}
  for (const port of ports) portMap[ROLE_OF[port] ?? port.toLowerCase()] = port
  const decl: ChatContractDecl = {
    params: [...contract.paramKeys],
    inputs: [...contract.readonlyInputs],
    outputs: [contract.actionExit.port],
    callbacks: contract.actionExit.callbacks.slice(0, 1),
  }
  return {
    nodeType, family: 'DeepSeek', board, portMap,
    requiredPorts: [...contract.requiredPorts],
    actionExit: contract.actionExit,
    contract, decl,
    auditIssues: auditChatContract(nodeType, decl),
  }
}
