// 4 个规范节点 + 内部原子的登记入口：定义（HDA 子图与外壳外观预设）全在本包，渲染与执行归壳
import { registerH6Atoms } from './atoms.mjs'
import { createH6AtomBoards } from './atom-boards.mjs'
import { createH6Boards } from './boards.mjs'
import { H6_APPEARANCE_MODULES } from './appearance-modules.mjs'
import { H6_MODULE_SPECS } from './modules.mjs'
import {
  H6_SESSION_LIST_APPEARANCE,
  h6SessionListSubgraph,
  H6_CONVERSATION_APPEARANCE,
  h6ConversationSubgraph,
  H6_COMPOSER_APPEARANCE,
  h6ComposerSubgraph,
  H6_CONTEXT_APPEARANCE,
  h6ContextSubgraph,
} from './subgraphs.mjs'

const BOARD_BY_TYPE = {
  'canonical::session-list::1': 'sessionList',
  'canonical::conversation::1': 'conversation',
  'canonical::composer::1': 'composer',
  'canonical::context::1': 'context',
}

function registerHda(ctx, type, title, subgraph, appearance, renderBoard) {
  ctx.registerNode({
    type,
    title,
    category: '规范',
    description: `${title}（HDA 容器节点；外壳外观预设、内部原子图与应用态界面由本包定义，渲染与执行归壳）`,
    subgraph,
    appearance,
    renderBoard,
  })
}

export function register(ctx) {
  const atomBoards = ctx.h && ctx.defineComponent && ctx.controls ? createH6AtomBoards(ctx) : null
  registerH6Atoms(ctx, atomBoards)
  if (typeof ctx.registerModuleSpec === 'function') {
    for (const spec of [...H6_MODULE_SPECS, ...H6_APPEARANCE_MODULES]) ctx.registerModuleSpec(spec)
  }
  const boards = ctx.h && ctx.defineComponent && ctx.panels ? createH6Boards(ctx) : null
  const rb = (type) => (boards ? (props) => ctx.h(boards[BOARD_BY_TYPE[type]], props) : undefined)
  registerHda(ctx, 'canonical::session-list::1', '会话列表', h6SessionListSubgraph(), H6_SESSION_LIST_APPEARANCE, rb('canonical::session-list::1'))
  registerHda(ctx, 'canonical::conversation::1', '主对话', h6ConversationSubgraph(), H6_CONVERSATION_APPEARANCE, rb('canonical::conversation::1'))
  registerHda(ctx, 'canonical::composer::1', '输入栏', h6ComposerSubgraph(), H6_COMPOSER_APPEARANCE, rb('canonical::composer::1'))
  registerHda(ctx, 'canonical::context::1', '上下文侧栏', h6ContextSubgraph(), H6_CONTEXT_APPEARANCE, rb('canonical::context::1'))
  ctx.log.info('h6-canonical-nodes: 已登记 4 个规范节点（HDA 定义随包）')
}
