// shell-package-invoke-contract.ts — 菜单动作的执行口契约（闸与测试共读的单一判据）。
// 包在 register 期声明菜单动作（ctx.registerSlot）后，真点击会走 UI → 后端 /api/node-packages/<pkg>/invoke
// → 包 server.mjs 的 invoke(route, body, context)。没有 server.mjs 或没有函数 invoke，点击只能 404。
// 这是「声明即承诺」：宿主不为具体动作写死实现，只要求包兑现执行口。

export interface InvokeExportInput {
  /** 声明的菜单动作条数 */
  slotCount: number
  /** manifest 是否声明 server.mjs */
  hasServer: boolean
  /** server.mjs 导出 invoke 的 typeof（未导出为 'undefined'） */
  invokeType: string
}

export function invokeExportErrors(input: InvokeExportInput): string[] {
  const n = Number(input?.slotCount) || 0
  if (n <= 0) return []
  if (!input?.hasServer) {
    return [`包声明了 ${n} 个菜单动作，但 manifest 未声明 server.mjs：点按无处执行（需 server.mjs 导出 invoke）`]
  }
  if (input.invokeType !== 'function') {
    return [`server.mjs 必须导出函数 invoke(route, body, context)：包声明了 ${n} 个菜单动作，点按无处执行（当前 typeof invoke=${input.invokeType || 'undefined'}）`]
  }
  return []
}
