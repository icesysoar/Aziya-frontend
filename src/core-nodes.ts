/**
 * core-nodes.ts — 核心节点包 stub（LocalEngine 清壳版）。
 * 原壳的 src/packages/core-nodes/index.ts（Switch/ForEach/HTTP/JSON 等核心节点定义）
 * 在「节点定义源头清零」阶段已随市场目录一并移除；installer.installBuiltin('core-nodes')
 * 的静态握手仍需要这个模块存在，故保留空 nodeDefs 让装配口编译通过。
 * 后续要恢复核心节点时，从这里重新导出真实 nodeDefs 即可。
 */
export const nodeDefs: Record<string, unknown> = {}
export default { nodeDefs }
