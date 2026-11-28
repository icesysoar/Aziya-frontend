/**
 * common/cap-package.ts —— 「一颗能力包对外要做的两件登记」只有一份（）
 * ============================================================================
 * 盘上实测：81 只节点包的 index.ts 各自抄了同一段四行 apply ——
 *   export function apply(scope) { scope.effect(registerNodeCapability(capability))
 *                                  scope.effect(registerUsageRenderer(ACTION, Board)) }
 * 抄一份 = 多一次只改一边的机会，而这一段改坏的表现代价高：登记顺序、effect 是否入列、
 * 少登记那一半（界面有块、能力没有）都只会在装载期静默发生。
 * 生成器 `src/scripts/gen-rpa-node-packages.ts` 的模板与盘上那批现在共读这一份。
 * ⚠ 只做那**两件事**，不多不少：谁家的 apply 还顺手做了第三件事，就别用这一份（那属它自己的语义）。
 */
import type { Component } from 'vue'
import type { BoardCapability } from '../../src/node-capability.ts'
import { registerNodeCapability } from '../../src/node-capability.ts'
import type { SandboxScope } from '../../src/core-sandbox-scope.ts'
import { registerUsageRenderer } from '../../src/core-capability-renderers.ts'
import { setNodeExecutor } from '../../src/node-executors.ts'

/** 返回那一颗包的 apply：先登记能力，再登记使用态渲染块（两条都挂进 scope.effect，卸载时由沙箱回收） */
export function applyCapabilityAndBoard(capability: BoardCapability, blockType: string, board: Component): (scope: SandboxScope) => void {
  return (scope: SandboxScope): void => {
    scope.effect(registerNodeCapability(capability))
    scope.effect(registerUsageRenderer(blockType, board))
  }
}

/**
 * 遗留那条**直接注册**通道的顺序也只留一份：执行器 → 能力 → 渲染器（缺哪格就跳哪格）。
 * 24 只包的 register() 各自写着同样两到三行（kb-* 七只带能力、verify-* 七只不带、nv-* 十组只两行）。
 * 顺序错的表现为「板块渲染出来了但执行器没挂上」或反过来，而这两条注册各自静默成功 —— 没有任何一处会报错。
 * ⚠ 与上面那条的区别是刻意的：`applyCapabilityAndBoard` 走沙箱（scope.effect，随包卸载回收），
 *   这一格是直接登记（装载期全局）。两条并存是历史形状，退役哪条属人的裁定（已记在 的账上），
 *   这里合并的是「同一条路被抄了 24 遍」，不是「把两条路并成一条」。
 */
export function registerNodePackage(o: { type: string; board: Component; capability?: BoardCapability; executor?: unknown }): void {
  if (o.executor !== undefined) setNodeExecutor(o.type, o.executor as (...args: unknown[]) => unknown)
  if (o.capability) registerNodeCapability(o.capability)
  registerUsageRenderer(o.type, o.board)
}
