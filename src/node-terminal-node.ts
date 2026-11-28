/**
 * terminal-node.ts — 「这一型是产出端」的**唯一**判据（选区浮窗那颗 ▶ 按它筛）
 * ============================================================================
 * 来由（用户 2026-10-03 指着 ComfyUI 的实拍图）：
 *   「应该是运行后跟 ComfyUI 那样，选中一些输出的节点后，上面有一个播放按钮」
 * ComfyUI 那边筛的是节点的 `OUTPUT_NODE` 声明（`nodes.py:1694` SaveImage 就写着它，
 * 前端 `nodeFilterUtil.ts:1-21` 读 `nodeData.output_node`）—— 判据源是**契约自己声明**，
 * 不是按类型名猜。而我们此前是 `node-title-bar.ts` 里一条内联正则
 * （`/save|output|preview|…|flow$/i`），于是：
 *   · `media-io/save-image` 能蒙对纯属名字里有个 save —— 名字是给人读的，不是判据；
 *   · 折叠版那颗真正出图的 `qwen21/edit-flow` 全靠 `flow$` 蒙；换任何一个新叫法就静默没有 ▶，
 *     而界面上没有任何一处会说「这一型没被认成产出端」—— 用户只会读成「运行按钮又没了」。
 *
 * 现在的两层，一层比一层权威：
 *   ① 能力包在 `canvas.terminal` 里自己声明 ⇒ 以它为准（新产出端一律走这条）；
 *   ② 没声明的存量类型按下面那份**列在这里**的名字表兜底 —— 兜底只此一处，
 *     不散在界面里；谁把某一型改成声明了，兜底那份就少一种认法，不会互相打脸。
 */
import { getNodeCapability } from './node-capability.ts'
/** 兜底名单（存量类型的历史名字形状）。刻意不删：删了等于当场收回那些类型的 ▶。 */
const LEGACY_TERMINAL_NAMES = /save|output|preview|comparer|text.?display|video|gen-flow|edit-flow|flow$/i

/**
 * 这一型是不是产出端。`type` 传进来什么形状都收（画布节点的 type 可能是 undefined），
 * 认不出就当**不是** —— 宁可少一颗 ▶，也不多一颗按下去什么都不做的按钮。
 */
export function isTerminalNodeType(type: unknown): boolean {
  const t = String(type ?? '')
  if (!t) return false
  const declared = (getNodeCapability(t)?.canvas as { terminal?: unknown } | undefined)?.terminal
  if (declared !== undefined) return declared === true
  return LEGACY_TERMINAL_NAMES.test(t)
}

/** 选区里那些「按下 ▶ 就真的会跑」的节点 id（ComfyUI：跑选中的 output nodes）。 */
export function terminalIdsOf(nodes: Array<{ id?: unknown; type?: unknown; data?: { nodeType?: unknown } } | undefined | null>): string[] {
  const out: string[] = []
  for (const n of nodes || []) {
    if (!n) continue
    const t = n.type ?? n.data?.nodeType
    if (isTerminalNodeType(t)) out.push(String(n.id ?? ''))
  }
  return out.filter((id) => id !== '')
}
