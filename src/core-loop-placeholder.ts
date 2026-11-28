/**
 * loop-placeholder.ts — 「工具循环跑完但模型没给正文」那句占位的唯一判据。
 * ============================================================================
 * 产出方：src/node-packages/llm-call/call-llm.ts（RESPONSE 的兜底文案，走这里的构造口）。
 * 它**不是**一条错误 —— errors[] 里没有它，所以它会正常上屏、被会话侧当「助手说过的话」入库，
 * 下一轮再原样回灌进 chatHistory：模型于是读到一条「我自己宣布没给出正文」的助手发言，
 * 并学会这一句式。群聊侧早就按形状把它排除（scheduler 两处），单聊侧此前没有这道闸，
 * 而那条正则群侧写了两遍 —— 一份判据三处共读，别再各抄一次（宪法 §0 硬规则 2）。
 */

/**
 * 形状锚点 —— 三种都得认：
 *  · `[工具循环 <N> 轮完成：…]`（本文件最初那一条构造口的输出）
 *  · `[工具循环 <N> 轮结束：…]`（主线 2026-10-07 改的措辞）
 *  · `[工具循环轮次用满（<N> 轮）被截断：…]`（主线同日新增：max_turns 是**没跑完**，
 *    不能与"跑完了但没正文"共用一句「N 轮完成」，否则那句话把截断抹平）
 * 后两条当时只写在 `call-llm.ts` 里内联，判据这边不认 ⇒ **主线自己那两处消费方的过滤当场变成
 * 永不动作**（占位被当"助手说过的话"回灌进 chatHistory，模型于是学到这套句式）。
 * 这就是产出方必须从这里取串的理由：措辞可以改，改的地方只能有一处。
 */
const LOOP_PLACEHOLDER_RE = /^\[工具循环(?: \d+ 轮(?:完成|结束)|轮次用满（\d+ 轮）被截断)/

/** 这句占位是不是「本轮其实没有正文」 */
export function isLoopPlaceholder(text: unknown): boolean {
  return LOOP_PLACEHOLDER_RE.test(String(text ?? ''))
}

/**
 * 产出方的构造口 —— 文案与判据同源，改措辞不会把判据洗成永不动作。
 * `truncated` = 轮次用满（`stopped === 'max_turns'`）：那是**没跑完**，话要说清活可能只干了一半。
 */
export function loopPlaceholder(turns: number, opts: { truncated?: boolean } = {}): string {
  const n = Number.isFinite(turns) ? turns : 0
  return opts.truncated
    ? `[工具循环轮次用满（${n} 轮）被截断：模型未给出正文 —— 活可能只干了一半]`
    : `[工具循环 ${n} 轮结束：模型未给出正文]`
}
