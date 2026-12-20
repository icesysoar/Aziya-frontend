/**
 * src/node-packages/common/executor.ts — 种子 (Seed) 后端执行器
 * ============================================================================
 * 这一颗**不 echo 面板值**：echo 就是「randomize 档每轮重跑同一个数」，也就是这次要合掉的
 * 三份不一致里的其中一份。它调 `seed-core.ts` 那一份求值，并把算出的值按 nodeId 登记 ——
 * 编译层（两个复刻包的 serialize）取登记值而不是再算一次，所以「界面显示的 / 进图的 /
 * 上次种子」三处是同一个数。
 * ============================================================================
 */
import type { ExecutorCtx, ExecutorNode } from '../executor-types.ts'
import { seedValueOf, rememberResolvedSeed } from './seed-core.ts'

export const runtime = 'node'
export const requires: string[] = []
export const type = 'common/seed'

/**
 * 这一颗交回的端口值 —— **唯一一份实现**。
 * 两个 await 面各自薄薄包一层形状：
 *   · 引擎调 capability.executor 的实参是 `(inputs, wv, ctx)`（execution-engine.ts:418）；
 *   · 后端执行器装载的形状是 `(node, inputs, ctx)`（executor-loader.ts 的约定）。
 * 形状不同是引擎定的，不是有两种语义 —— 所以实现只写一遍，两处适配。
 */
export function seedPorts(
  wv: Record<string, unknown> | undefined | null,
  nodeId: unknown,
  log?: ((...a: unknown[]) => void) | undefined,
  inputs?: Record<string, unknown> | null,
): { SEED: number } {
  // 端口声明 seed/control 是可连的输入口 ⇒ 连线值优先；只有没连（inputs 里没这一键）才回面板值。
  // 这两键此前只在 wv 里读，画布上连进来的线会被静默忽略（与本文件「连线值优先」的声明相反）。
  const merged: Record<string, unknown> = { ...(wv || {}) }
  const ins = inputs || {}
  if (ins.seed !== undefined) merged.seed = ins.seed
  if (ins.control !== undefined) merged.control = ins.control
  const out = seedValueOf(merged)
  rememberResolvedSeed(nodeId, out.SEED)
  log?.(`[${type}] 本轮种子 = ${out.SEED}（档位 ${String(merged.control ?? 'randomize')}）`)
  return out
}

export default function run(node: ExecutorNode, inputs: unknown, ctx: ExecutorCtx): { SEED: number } {
  const wv = (node?.data?.widgetValues || {}) as Record<string, unknown>
  return seedPorts(
    wv,
    (node as unknown as { id?: unknown })?.id ?? (ctx as { __currentNode?: { id?: unknown } } | undefined)?.__currentNode?.id,
    ctx?.log,
    (inputs || undefined) as Record<string, unknown> | undefined,
  )
}
