// ui-hda-appearance-attrs.ts — H9：HDA 外观档 DOM 属性与实例 id 的叶子真源
// 独立成叶子的原因：真壳画布节点经 node-registry ← core-execution-engine ← 判据夹具加载，
// 若它静态引入 ui-hda-appearance-injector（→ scripts/aziya-gates.mjs），CLI 闸会形成顶层 await 环。
export const HDA_INSTANCE_SCOPE_ATTR = 'data-hda-instance-id'
export const HDA_APPEARANCE_PROFILE_ATTR = 'data-hda-appearance-profile'
export const HDA_APPEARANCE_STYLE_ATTR = 'data-hda-appearance-scope'
export const HDA_APPEARANCE_SLOT_ATTR = 'data-hda-slot'
export const HDA_APPEARANCE_ACCENT_ATTR = 'data-hda-appearance-accent'

const INSTANCE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/

export function isHdaInstanceId(raw: unknown): raw is string {
  return typeof raw === 'string' && INSTANCE_ID_RE.test(raw)
}
