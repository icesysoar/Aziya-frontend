// chat-action-port.ts — 服务票 03 动作出口双形态：既有 publishOutputs 输出发布帧为主 + 专用输出键过渡并存
import { chatMinContractOf } from './chat-contract.ts'

export type ChatActionKind = 'dialogue' | 'suggestion' | 'quick_action'
export interface ChatAction {
  readonly kind: ChatActionKind
  readonly text?: string
  readonly id?: string
  /** 'frame'（默认：复用 publishOutputs 输出发布帧）| 'dedicated'（专用输出键过渡形态） */
  readonly mode?: 'frame' | 'dedicated'
  readonly key?: string
  /** 可选基线类型，用于从 T02 最小契约取 actionExit.port */
  readonly nodeType?: string
  readonly payload?: Record<string, unknown>
}
export interface ChatActionTransport {
  publishOutputs: (nodeId: string, outputs: Record<string, unknown> | null) => void
  /** 专用键直发钩子（可选）；缺省时回落 publishOutputs 单键帧 */
  publishActionKey?: (nodeId: string, key: string, payload: unknown) => boolean | void
}
export const CHAT_ACTION_KEY = 'CHAT_ACTION'
const KINDS: readonly string[] = ['dialogue', 'suggestion', 'quick_action']

/** 发布对话/建议/快捷动作；主路径与专用键并存期间不移除旧路径，返回发布是否成功。 */
export function publishChatAction(node_id: string, action: ChatAction, transport: ChatActionTransport): boolean {
  if (!transport || typeof action?.kind !== 'string' || !KINDS.includes(action.kind)) return false
  const id = action.id ?? action.kind
  const payload = { kind: action.kind, id, text: action.text ?? '', ...(action.payload ?? {}) }
  try {
    if (action.mode === 'dedicated') {
      const key = action.key ?? CHAT_ACTION_KEY
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return false
      if (transport.publishActionKey) return transport.publishActionKey(String(node_id), key, payload) !== false
      transport.publishOutputs(String(node_id), { [key]: payload })
      return true
    }
    // 主路径：信号写 lastAction（面板 on* 回调口径），内容/动作载荷落基线 actionExit 端口
    const port = (action.nodeType && chatMinContractOf(action.nodeType)?.actionExit.port) || CHAT_ACTION_KEY
    transport.publishOutputs(String(node_id), { [port]: payload, lastAction: id })
    return true
  } catch { return false }
}
