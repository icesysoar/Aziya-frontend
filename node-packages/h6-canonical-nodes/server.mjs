// h6-canonical-nodes 后端入口：只导出 9 个 HDA 原子执行器（旧 codeSpec 静态内核已退役）
import { H6_ATOM_TYPES, h6AtomExecutorOf } from './atoms.mjs'
import {
  H6_SESSION_LIST_SUBGRAPH, H6_CONVERSATION_SUBGRAPH, H6_COMPOSER_SUBGRAPH, H6_CONTEXT_SUBGRAPH,
} from './subgraphs.mjs'

export function h6AtomExecutors() {
  const out = {}
  for (const type of H6_ATOM_TYPES) out[type] = h6AtomExecutorOf(type)
  return out
}

export const executors = h6AtomExecutors()

/** 后端 HDA 容器定义：壳用它识别容器并水合子图（4 规范类型的内部原子图与前端同源） */
export const hdaDefinitions = {
  'canonical::session-list::1': { type: 'canonical::session-list::1', title: '会话列表', subgraph: H6_SESSION_LIST_SUBGRAPH },
  'canonical::conversation::1': { type: 'canonical::conversation::1', title: '主对话', subgraph: H6_CONVERSATION_SUBGRAPH },
  'canonical::composer::1': { type: 'canonical::composer::1', title: '输入栏', subgraph: H6_COMPOSER_SUBGRAPH },
  'canonical::context::1': { type: 'canonical::context::1', title: '上下文侧栏', subgraph: H6_CONTEXT_SUBGRAPH },
}
