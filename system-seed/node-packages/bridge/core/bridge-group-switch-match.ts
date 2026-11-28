/**
 * group-switch-match.ts — rgthree「组开关」那几枚节点管哪几组的**唯一判据**（）
 * ============================================================================
 * 参照物那张整合图里有四枚 `Fast Groups Bypasser (rgthree)`，各自带一条节点属性
 * `properties.matchTitle` = 组名（`提示词-自定义Skill-图像编辑` / `…生图` / `VOSR2-图像放大` / `姿态图生成`），
 * 另有 `matchColors`（按组的颜色筛）。它们**没有输入口、没有 widget**（`widgets_values` 是 undefined）：
 * 原版把「管哪一组」写在属性上，把「忽略态」写在**组员身上**（`mode`），我们同一份忽略态走 `data.bypass`。
 *
 * 语义逐字来自本机装的那份 `rgthree-comfy/web/comfyui/fast_groups_muter.js:118-128`
 * （bypasser 继承它，`BaseFastGroupsModeChanger` 是共用的那一段）：
 *   · `matchTitle` 非空 ⇒ 把它当**不区分大小写的正则**去 `exec(group.title)`，不中就跳过这一组；
 *   · 正则写错 ⇒ 它 `console.error` 之后**也跳过**（不是放行全部）；
 *   · `matchColors` 非空 ⇒ 组的颜色必须在逗号名单里。
 * 两格都空 = 不管（管全部）—— 所以没有这两个属性的旧图一条行为都没变。
 */

export interface GroupSwitchSpec {
  matchTitle: string
  matchColors: string
}

/** 一条组（画布的 NodeGroup 形状：`name` + 可选 `color`） */
export interface SwitchableGroup {
  name?: string
  title?: string
  color?: string
}

/**
 * 从 litegraph 的 `properties` 袋里取出那份筛组规格。
 * 两格都空（或根本没有 properties）⇒ 回 `null`，调用侧据此**不写** `data.groupSwitch`
 * —— 写一份 `{matchTitle:'',matchColors:''}` 上去会让「这枚有没有指定组」这一问有两个答案。
 */
export function matchSpecOf(properties: unknown): GroupSwitchSpec | null {
  const p = properties as Record<string, unknown> | null | undefined
  if (!p) return null
  const matchTitle = String(p.matchTitle ?? '').trim()
  const matchColors = String(p.matchColors ?? '').trim()
  if (!matchTitle && !matchColors) return null
  return { matchTitle, matchColors }
}

/** 这一组的颜色在不在这份逗号名单里（大小写与 `#` 前后空格都不计较） */
function colorHit(list: string, color: unknown): boolean {
  const want = String(color || '').trim().toLowerCase()
  const names = list.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  if (!names.length) return true
  return names.includes(want)
}

/**
 * 这枚开关管不管这一组。
 * `spec` 为空 ⇒ 管全部（旧图、以及我们自己手摆的那一枚都没有这两个属性）。
 */
export function groupMatchesSwitch(group: SwitchableGroup, spec: GroupSwitchSpec | null | undefined): boolean {
  if (!spec) return true
  const title = String(group?.name ?? group?.title ?? '')
  if (spec.matchColors && !colorHit(spec.matchColors, group?.color)) return false
  if (!spec.matchTitle) return true
  try {
    return new RegExp(spec.matchTitle, 'i').test(title)
  } catch {
    // 与原版同一条：正则写错就跳过这一组（放行全部等于把「筛组」这件事静默关掉）
    return false
  }
}
