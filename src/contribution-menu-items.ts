// contribution-menu-items.ts — 第 5 步：把已登记的包菜单贡献转成画布菜单项（ui-menu-schema.MenuItem）。
// 用户定（2026-12-17）：不按模式筛（壳无 observe/edit/cook 状态，全显示降级）；点击走注入的 invoke(word, {nodeId})，不在这里摸后端。
import type { MenuContribution, MenuContext } from './node-mode-slots.ts'
import type { MenuItem } from './ui-menu-schema.ts'

export type ContributionInvoker = (word: string, payload: { nodeId: string | null }) => unknown

/**
 * @param contributions 候选贡献（调用方传 listMenuContributions()）
 * @param context 菜单上下文（node/edge/pane）
 * @param nodeType 当前节点类型（贡献声明 nodeTypes 时按它筛）
 * @param invoke 点击动作（注入，通常是 invokeContribution）
 * @param nodeId 当前节点 id（点击时回传包）
 */
export function contributionMenuItems(
  contributions: readonly MenuContribution[],
  context: MenuContext,
  nodeType: string | undefined,
  invoke: ContributionInvoker,
  nodeId: string | null = null,
): MenuItem[] {
  return contributions
    .filter((c) => c.context === context)
    .filter((c) => !nodeType || !c.nodeTypes || c.nodeTypes.includes(nodeType))
    .map((c) => ({
      label: c.label,
      action: () => { invoke(c.word, { nodeId }) },
    }))
}
