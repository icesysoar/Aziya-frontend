/* 右栏是否另挂 .rsp-nodeview 的唯一判据（票 01 / T01）：
 * 与 src/ui-RightPanel.vue 现行 previewNode 口径对齐，并补上「按 A 方案收成普通节点」的聊天类：
 * - 必须有 usage.block（有能力包界面类板块）；
 * - 参数板例外分类、跳过名单、form:'compose' 一律不另挂（避免双表单）；
 * - 已收成普通节点的聊天类不另挂（三态一体：内容/参数共用同一棵参数树，右栏不再摆第二套界面）。
 * 外置包聊天类经 chatMinContractOf 四族基线契约收编（真机 usage.block = shell:<pkg>:<type>），
 * 与短名板块同一判据，三态共用同一棵参数树。 */
import { chatMinContractOf } from './chat-contract.ts'
import { resolveH6CanonicalType } from './h6-canonical-alias.ts'
const PARAM_BOARD_CATEGORIES = new Set<string>(['自动化', '炒股', '知识', '验证', 'Agent', '3D'])
const PARAM_BOARD_SKIP_TYPES = new Set<string>(['st.trade', 'sandbox.code', 'kb.search'])
/** 已收成普通节点的对话栏板块（基线板块目录中的对话/输入区形态） */
const CONVERGED_CHAT_BLOCKS = new Set<string>(['agent-chat', 'conversation-content', 'chat', 'input-box', 'composer'])

export interface PreviewNode {
  type?: unknown
  data?: Record<string, unknown> | null
  [k: string]: unknown
}

export interface PreviewCapability {
  canvas?: { category?: unknown } | null
  usage?: { block?: unknown } | null
}

/** 已按普通节点契约收编的聊天类：在内容页/节点页呈现「参数区 + 只读内容视口」，右栏不另挂预览 */
export function isConvergedOrdinaryNode(
  node: PreviewNode | null | undefined,
  cap: PreviewCapability | null | undefined,
): boolean {
  const type = String(node?.type || '')
  if (!type || PARAM_BOARD_SKIP_TYPES.has(type)) return false
  const block = cap?.usage ? String(cap.usage.block || '') : ''
  return CONVERGED_CHAT_BLOCKS.has(block) || chatMinContractOf(type) !== null || resolveH6CanonicalType(type) !== null
}

/** 右栏信息页是否渲染 .rsp-nodeview（唯一判据） */
export function shouldShowNodePreview(
  node: PreviewNode | null | undefined,
  cap: PreviewCapability | null | undefined,
): boolean {
  const type = String(node?.type || '')
  if (!type || PARAM_BOARD_SKIP_TYPES.has(type)) return false
  if ((node?.data as any)?.form === 'compose') return false
  const block = cap?.usage ? String(cap.usage.block || '') : ''
  if (!block) return false
  if (isConvergedOrdinaryNode(node, cap)) return false
  const cat = cap?.canvas ? String(cap.canvas.category || '') : ''
  return !PARAM_BOARD_CATEGORIES.has(cat)
}
