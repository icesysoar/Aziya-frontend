/**
 * src/node-editor/app-dock/stack-min-height.ts — 纵栈高度分配的「声明最小高」地板
 * ============================================================================
 * 立卡原因（ui-60，实测非推断）：应用态 dock 的 `applyDefaultProportions()` 按各板**期望高的
 * 比例**分纵向高度。输入栏声明 `usage.layout.height = 150`（= 它内容的自然最小高，见
 * `src/node-packages/chat-input/index.ts` 的注释），而同一纵栈里的「Agent 对话」声明 600 ⇒
 * 输入栏只分到 150/750 ≈ 20% —— 实测中栏总高 498px 时它分到 100px（面板净高 62px），而输入栏
 * 内容自然高 ≈136px ⇒ `.dock-node-panel{overflow:hidden}` 把整条工具行（＋/权限/模型/上下文/
 * **发送**）裁到不可点。用户报的「输入栏里面的功能被遮挡了没法使用」就是这一条。
 *
 * 语义边界：本函数只管「一组纵向兄弟怎么分高度」，地板值由调用方给。dock 侧只对**钉底行**
 * （zone==='bottom'，输入栏那一类）按能力包声明高立地板；普通板块本来就设计成可压缩并走内部
 * 滚动（与 fill-layout 的 water-filling 同一口径），给它们立地板会改变整栏行为。
 */

/** 非地板组的通用下限（像素）：抬输入栏时不许把同栈的对话板块压到看不见 */
export const STACK_GROUP_MIN_PX = 80

/**
 * 带地板的纵向高度分配（water-filling）：
 * ① 按权重比例分；② 谁低于自己的地板就**钉到地板并退出分配**；③ 剩余空间在还在分的组里
 * 按权重重分；④ 循环到无人违反为止。地板之和超过总高时，退化为「按地板比例分」—— 宁可不
 * 满足某个地板，也不返回负高度或把某组裁成 0。
 *
 * @param weights 每组期望高（比例权重，非像素）
 * @param total   可用像素总高
 * @param floors  每组最小像素高（0/缺省 = 无地板）
 * @returns       每组像素高，Σ === total
 */
export function distributeStackHeights(
  weights: number[],
  total: number,
  floors: number[] = [],
): number[] {
  const n = weights.length
  if (!n) return []
  if (!(total > 0)) return weights.map(() => 0)
  const w = weights.map((x) => (Number.isFinite(x) && x > 0 ? x : 0))
  const fl = weights.map((_, i) => (Number.isFinite(Number(floors[i])) ? Math.max(0, Number(floors[i])) : 0))
  const sizes = new Array<number>(n).fill(0)
  const active = new Array<boolean>(n).fill(true)
  let budget = total

  for (let pass = 0; pass < n; pass++) {
    const idx: number[] = []
    for (let i = 0; i < n; i++) if (active[i]) idx.push(i)
    if (!idx.length) break
    const sumW = idx.reduce((a, i) => a + w[i], 0)
    const cand = (i: number) => (sumW > 0 ? (w[i] / sumW) * Math.max(0, budget) : Math.max(0, budget) / idx.length)
    const violating = idx.filter((i) => fl[i] - cand(i) > 0.5)
    if (!violating.length) {
      for (const i of idx) sizes[i] = cand(i)
      break
    }
    for (const i of violating) {
      sizes[i] = fl[i]
      active[i] = false
      budget -= fl[i]
    }
    if (budget < 0) {
      // 地板总和 > 总高：按地板比例分（不假装能满足）
      const s = fl.reduce((a, b) => a + b, 0) || 1
      for (let i = 0; i < n; i++) sizes[i] = (fl[i] / s) * total
      return sizes.map((x) => Math.max(0, x))
    }
  }

  // pass 用尽仍在看板上没人认领的高度：按权重分给还在分的组（正常不出现，兜浮点/病态输入）
  const rest = total - sizes.reduce((a, b) => a + b, 0)
  const still = weights.map((_, i) => i).filter((i) => active[i])
  if (still.length && rest > 0) {
    const sumW = still.reduce((a, i) => a + w[i], 0)
    for (const i of still) sizes[i] = sumW > 0 ? (w[i] / sumW) * rest : rest / still.length
  }
  const drift = total - sizes.reduce((a, b) => a + b, 0)
  if (Math.abs(drift) > 0.01) {
    let at = 0
    for (let i = 1; i < n; i++) if (sizes[i] > sizes[at]) at = i
    sizes[at] += drift
  }
  return sizes.map((x) => Math.max(0, x))
}

/** dockview 序列化里纵向 size 存的是比例（本函数产像素 → 这里换算，Σ=1） */
export function toRatios(sizesPx: number[]): number[] {
  const sum = sizesPx.reduce((a, b) => a + b, 0)
  if (!(sum > 0)) return sizesPx.map(() => 0)
  return sizesPx.map((s) => s / sum)
}
