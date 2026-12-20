/**
 * executor.ts — 白板的面板声明（W1 节点契约线）
 * ============================================================================
 * 白板的真执行器是**前端内联**那一颗（index.ts 的 capability.executor，落卡/取文），
 * 机器面此前没有对应声明 ⇒ 含白板的图（wf-1790331469070）整张被判「缺执行器 ⇒ 不可跑」。
 *
 * 与 kb-graph / verify-observe 同一形状：只导非空 passthroughTypes，无 default、无 executors，
 * 由 executor-loader 登记进 PASSTHROUGH_TYPES；R3 对这种 panelDeclaration 形状豁免 node.json。
 * 机器面按「参数持有块」透传 —— 白板的后端语义（活板登记表、盘上 .canvas 读写）只存在于浏览器侧，
 * 不在这里另造一份（§1.6：一个概念一处实现）。
 */
export const runtime = 'node'
export const requires: string[] = []
export const passthroughTypes = ['canvas-board']
