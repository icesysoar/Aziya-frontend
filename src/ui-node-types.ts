/**
 * src/lib/ui-node-types.ts — UI 复合体节点类型常量 (nodes-52)
 * ============================================================================
 * nodes-52 把 `workflow-engine/ui-node-defs.ts` 的 10 个 UI 节点定义迁移进
 * `src/node-packages/<slug>/node.json` (经 executor-loader 装配进 /object_info),
 * 集中定义文件退役。此处只保留**纯常量与判定函数** (不含定义本体), 供
 * page-renderer / 单测共用 —— 不 import 任何 .vue, 故 node:test 可直接加载。
 *
 * ⚠️ 本族节点 nodes-34 起全部 `deprecated: true`: 已收编进 4 板块能力包, 节点库
 *    隐藏, 仅保留定义供**存量蓝图**渲染。新增 UI 节点请走能力包
 *    (nodes/<slug>/index.ts + Board.vue), 不要往这里加类型。
 * ============================================================================
 */

/** UI 复合体节点类型 → 节点包目录名 (定义落 nodes/<slug>/node.json) */
const UI_NODE_SLUGS: Record<string, string> = {
  AppShell: 'app-shell',
  Sidebar: 'sidebar',
  NavItem: 'nav-item',
  ChatWindow: 'chat-window',
  MessageStream: 'message-stream',
  Composer: 'composer',
  InputBox: 'input-box',
  SendButton: 'send-button',
  AttachmentButton: 'attachment-button',
  OverlayPanel: 'overlay-panel',
};

/** UI 节点类型集合 (迁移前 `ui-node-defs.UI_NODE_TYPES` 的对位) */
const UI_NODE_TYPES: Set<string> = new Set(Object.keys(UI_NODE_SLUGS));

/** AppShell 节点类型名 (布局根节点, 用于 page-renderer 检测整页布局) */
export const APPSHELL_TYPE = 'AppShell';

/** 是否 UI 复合体节点类型 */

/**
 * 判断节点图是否包含 AppShell (即整页 Agent 应用布局)
 * @param {Array} nodes vue-flow 节点数组
 * @returns {boolean}
 */
export function hasAppShell(nodes: unknown): boolean {
  const arr = Array.isArray(nodes) ? nodes : [];
  return arr.some((n: any) => ((n && n.data && n.data.nodeType) || (n && n.type)) === APPSHELL_TYPE);
}
