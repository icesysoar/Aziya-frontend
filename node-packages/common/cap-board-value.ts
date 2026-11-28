/**
 * common/cap-board-value.ts — 「把一格 widget 值说成文本」只有一份（）
 * ============================================================================
 * 数过：56 只 Board.vue / Readout.vue 各自写着同一句
 *   const v = wv.value[key]; return v === undefined || v === null ? '' : String(v)
 * 形状种类实测就是 1（没有第二种写法），所以这不是"风格统一"，是把同一件事的 56 次重复决定收拢。
 * 为什么值得收：那一格空值的表现是直接写在画布上的 —— 少了这一句判空，界面就显示 "undefined"
 * 或 "null" 给用户看；而 56 份里改 55 份的那次，就是下一次有人只改自己那块板。
 * ⚠ 参数写成 `{ value: ... }` 而不是 `Ref<...>`：`wv` 在各板里既可能是 computed 也可能是普通 ref，
 *   结构上都是「有一个 .value」—— 用 Vue 的 Ref 类型反而会被版本间的可变性差异挡住。
 */

/** widget 值 → 界面文本：没给值（undefined / null）就是空串，别的都按字面显示 */
export function widgetText(source: { value: Record<string, unknown> }, key: string): string {
  const v = source.value[key]
  return v === undefined || v === null ? '' : String(v)
}
