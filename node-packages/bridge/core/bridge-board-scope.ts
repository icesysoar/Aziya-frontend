/**
 * bridge-board-scope.ts — 总线/扇形菜单该不该出现在这一颗节点上（从 src 迁入）
 * ============================================================================
 * 用户裁定：群主不用扇形菜单；里面属性跟群主相关，别把所有菜单/属性弄进群组。
 * 总线那一套（族点→扇形→分线）是给工作流节点输入口用的；群组一族是界面板块。
 * 判据取能力包 usage.block（板块身份），不取标题/分类。
 *
 * 名单只在此处定义；对话板块的标识清单复用 chat 包那一份，避免两本账。
 * ============================================================================
 */
import { CHAT_BUS_BLOCKS } from '../../chat/core/chat-node-lookup.ts'

const GROUP_BOARD_BLOCKS = [
  'group-settings',
  'group-sidebar',
  'group-composer',
  'group-messages',
  'group-genes',
  ...CHAT_BUS_BLOCKS,
  'sidebar-left',
  'sidebar-right',
] as const

/** 兜底：型名尾段落在 group-/chat-/sidebar- 里的也算这一族（包名与型名同源） */
const GROUP_TYPE_TAIL = /^(group|chat|sidebar)-/

function tailOf(type: string): string {
  const t = String(type || '')
  const i = Math.max(t.lastIndexOf('/'), t.lastIndexOf('.'))
  return i >= 0 ? t.slice(i + 1) : t
}

export function isGroupBoard(block: unknown, type: unknown): boolean {
  const b = String(block ?? '')
  if (b && (GROUP_BOARD_BLOCKS as readonly string[]).includes(b)) return true
  const t = tailOf(String(type ?? ''))
  return (GROUP_BOARD_BLOCKS as readonly string[]).includes(t) || GROUP_TYPE_TAIL.test(t)
}
