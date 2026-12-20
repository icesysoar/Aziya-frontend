/**
 * chat-node-lookup.ts — 对话节点语义查找（从宿主收回的唯一落点）
 * ============================================================================
 * README §2b 规定：宿主不得再出现已入包节点的类型名字面量。
 * 这里把「输入锚点 / 对话终端」的判据收进 chat 包：
 *   ① 优先读能力包 chat.role（input / terminal）——包卸载即语义消失；
 *   ② 未声明 chat 段的历史板块回落到 usage.block / 旧类型名（仅本文件保留这一份字面量）。
 *
 * App.vue / core-page-renderer.ts / bridge-board-scope.ts 只消费这里的语义函数。
 * ============================================================================
 */
import { getNodeCapability } from '../../../src/node-capability.ts'

function typeOf(node: any): string {
  return String(node?.data?.nodeType || node?.type || '')
}

function roleOf(node: any): string {
  const cap = getNodeCapability(typeOf(node))
  return String((cap?.chat as { role?: string } | undefined)?.role || '')
}

function blockOf(node: any): string {
  const cap = getNodeCapability(typeOf(node))
  return String(cap?.usage?.block || '')
}

/** 历史板块的旧标识（只在包内保留；宿主不得再写这些字符串） */
const LEGACY_INPUT_TYPES = new Set(['chat-input', '用户输入'])
const LEGACY_TERMINAL_TYPES = new Set(['chat-dialog', '聊天输出'])

export function isChatInputNode(node: any): boolean {
  if (roleOf(node) === 'input') return true
  const block = blockOf(node)
  if (block === 'chat-input') return true
  return LEGACY_INPUT_TYPES.has(typeOf(node))
}

export function isChatTerminalNode(node: any): boolean {
  if (roleOf(node) === 'terminal') return true
  const block = blockOf(node)
  if (block === 'chat-dialog') return true
  return LEGACY_TERMINAL_TYPES.has(typeOf(node))
}

export function findChatInputNode<T = any>(nodes: T[] | null | undefined): T | undefined {
  return (nodes || []).find((n) => isChatInputNode(n))
}

export function findChatTerminalNode<T = any>(nodes: T[] | null | undefined): T | undefined {
  return (nodes || []).find((n) => isChatTerminalNode(n))
}

/** 使用态区块判据：宿主不再直接比较 usage.block 字符串 */
export function isChatInputBlock(usageBlock: unknown): boolean {
  return String(usageBlock || '') === 'chat-input'
}

export function isChatTerminalBlock(usageBlock: unknown): boolean {
  return String(usageBlock || '') === 'chat-dialog'
}

/** 端口总线作用域里的对话板块清单（原在宿主 node-port-bus-scope.ts） */
export const CHAT_BUS_NODE_TYPES: readonly string[] = ['chat-dialog', 'chat-input'] as const
/** usage.block 口径的对话板块清单（同上，含历史中文标识） */
export const CHAT_BUS_BLOCKS: readonly string[] = ['chat-dialog', 'chat-input', '聊天输出'] as const
