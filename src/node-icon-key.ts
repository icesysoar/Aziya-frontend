/**
 * node-icon-key.ts —— 「这颗节点该画哪一枚图标」的唯一解析（叶子模块，2026-11-02 从参照物搬来）
 * ============================================================================
 * 为什么要单独一片：同一颗节点在屏上有几处要画**同一枚**字形 —— 画布瓦片、应用态页签、
 * 暂存区瓷砖、节点库条目、右侧属性栏标题。用户 2026-11-02 驳回的正是这件事
 * （「图标是圆形的、对齐了位置」「配色跟节点模式的配色不一样」）：页签那侧绕过解析、
 * 直接把 null 递给工厂 ⇒ 工厂自己按显示名去猜，同一颗节点画布念一个字形、页签念另一个。
 *
 * 判据顺序（只这一处）：
 *   ① 蓝图壳 → BLUEPRINT_ICON_KEY（画布靠 renderNodeTile 的 iconOverride，其余几处靠宿主
 *      注入的类型判定，两边都指向同一枚立方体）；
 *   ② 注册表 / 能力包那一份 def.icon（节点包在 index.ts 里写 `icon: '<名字>'`）；
 *   ③ 类型名显式映射表 → ④ 类型名关键词推断。
 * ⚠ ③④ 一律**按类型**判，不按显示名：显示名是用户随便起的（改名不该换身份），
 *   而画布那侧从来就是按类型推断的 —— 两边同一口径才不会一处一个说法。
 */
import { NODE_TYPE_ICON_MAP, inferTypeIconKey } from './node-widget-renderers.ts'
/**
 * 蓝图壳用哪枚图标 —— **只这一处定义**（「以后改一个图标，关联的地方都会统一修改」）。
 * 画布瓦片、左侧蓝图列表条目、应用态页签、面板身份条都从这一行取。
 * 住在这片叶子而不是瓦片模块里：瓦片要读下面那条键解析，反过来 import 就是一组循环依赖。
 */
export const BLUEPRINT_ICON_KEY = 'blueprint'

export interface NodeIconKeyInput {
  /** 节点类型 id（如 llm.call） */
  type: string
  /** 显示名（仅在类型为空时兜底，不参与字形判定） */
  title?: string
  /** 注册表 / 能力包的 def.icon */
  defIcon?: string | null
  /** 这一颗是不是蓝图壳（判据由宿主给，见 node-content 的 isBlueprintType） */
  blueprint?: boolean
}

export function nodeIconKey(input: NodeIconKeyInput): string {
  if (input.blueprint) return BLUEPRINT_ICON_KEY
  const own = String(input.defIcon || '')
  if (own) return own
  const name = String(input.type || '') || String(input.title || '')
  if (!name) return ''
  return (NODE_TYPE_ICON_MAP as Record<string, string>)[name] || inferTypeIconKey(name)
}
