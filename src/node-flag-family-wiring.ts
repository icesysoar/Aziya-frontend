/**
 * node-flag-family-wiring.ts — 族旗标表（node-flag-family.ts）到瓦片的接线层（2026-12-16）
 * ============================================================================
 * 为什么要有这层：族表建好后全仓除自身测试外零引用（盘点 G2）。此前瓦片显示
 * （node-tile.ts 的 plateSlotTokens）与槽点击（node-registry.ts 的 flagMap）
 * 各写死一份 sop 四槽 —— 表接进来若只改显示、不改点击，就会出现「看到黄旗、
 * 点下去却切了别的位」。本层让**显示与点击都读同一张族表**：
 *   本仓类型 → Houdini 族 → 槽位 → 旗字母 → 本仓状态位 / 着色令牌。
 *
 * 边界（用户规矩）：
 *   · 换肤不动结构：这里只吐令牌名与状态键，不写任何色值；几何仍由形状注册表给。
 *   · 失败可见：族里出现本仓没实现的旗（debug / material / render …）时返回 null
 *     并给出点名理由，不静默回落 sop、不拿默认色糊过去。
 *   · 本仓节点语义都是 SOP 系（图像/视频流程），精确表与前缀表都落 sop；
 *     其余族的表数据保留并可查，等真实节点类型出现再按语义登记，不先拍板。
 * ============================================================================
 */
import { flagFamilyOf } from './node-flag-family.ts'
import { assetTypeStem } from './shell-asset-version.ts'
import type { NodeFlagId } from './node-tile.ts'

/** 本仓类型 → Houdini 族（精确命中优先）。当前节点全是 SOP 系流程，故表项都落 sop。 */
export const EXACT_FAMILY_BY_TYPE: Readonly<Record<string, string>> = {
  // C05a：manifest 可用包节点（核心节点 + 样例包）显式落 SOP 流程族
  '合并': 'sop',
  '几何源': 'sop',
  '分裂': 'sop',
  '循环': 'sop',
  'example.hello': 'sop',
  // C05b：D02/D03 真实新包（13 型）显式落 SOP 流程族
  'pure.date-format': 'sop',
  'pure.text-template': 'sop',
  'pure.json-pick': 'sop',
  'subtext.clean': 'sop',
  'subtext.merge': 'sop',
  'subtext.flow': 'sop',
  'subjson.pick': 'sop',
  'subjson.map': 'sop',
  'subjson.flow': 'sop',
  'subarray.source': 'sop',
  'subarray.filter': 'sop',
  'subarray.merge': 'sop',
  'subarray.flow': 'sop',
  // T6/T8/T12：决策循环 + 通用 Agent 资产 + 24 个 util.* 纯函数工具包显式落 SOP 流程族
  '决策循环': 'sop',
  'shell.agent': 'sop',
  'util.array-chunk': 'sop',
  'util.array-flatten': 'sop',
  'util.array-group': 'sop',
  'util.array-range': 'sop',
  'util.array-sort': 'sop',
  'util.array-uniq': 'sop',
  'util.base64-codec': 'sop',
  'util.date-add': 'sop',
  'util.date-diff': 'sop',
  'util.hash-text': 'sop',
  'util.json-diff': 'sop',
  'util.json-flatten': 'sop',
  'util.json-merge': 'sop',
  'util.json-sort-keys': 'sop',
  'util.num-clamp': 'sop',
  'util.num-round': 'sop',
  'util.num-stats': 'sop',
  'util.text-case': 'sop',
  'util.text-pad': 'sop',
  'util.text-replace': 'sop',
  'util.text-split': 'sop',
  'util.text-stats': 'sop',
  'util.text-trim': 'sop',
  'util.url-build': 'sop',
  'comfyui-nodes/load-image': 'sop',
  'comfyui-nodes/save-image': 'sop',
  'minimax-h3/ksampler-select': 'sop',
  'minimax-h3/save': 'sop',
}

/** 族前缀 → Houdini 族；本仓前缀与 Houdini 族不同源，按 SOP 语义对齐。 */
export const FAMILY_BY_PREFIX: Readonly<Record<string, string>> = {
  'comfyui-nodes': 'sop',
  'minimax-h3': 'sop',
  'qwen21': 'sop',
  'common': 'sop',
  'media-io': 'sop',
  'prompt-enhancer': 'sop',
  'krea2': 'sop',
}

/** 没登记过的类型回落 sop（Houdini 默认流程族），不是「没规划」的空白族。 */
export const FALLBACK_FAMILY = 'sop'

/** 族名解析结果 + 坏配置理由（登记族不存在时点名，不静默吞掉）。 */
export interface FamilyResolution {
  family: string
  issue: string | null
}

export function resolveFamilyForType(type: unknown): FamilyResolution {
  let family = FALLBACK_FAMILY
  if (typeof type === 'string' && type) {
    const exact = EXACT_FAMILY_BY_TYPE[type]
    if (exact) {
      family = exact
    } else {
      // 版本后缀不参与族判定（Houdini：同一算子的不同版本同族）→ 回落干名再查一次
      const stem = assetTypeStem(type)
      const byBase = stem !== type ? EXACT_FAMILY_BY_TYPE[stem] : undefined
      if (byBase) {
        family = byBase
      } else {
        const slash = type.indexOf('/')
        const prefix = slash > 0 ? type.slice(0, slash) : ''
        family = FAMILY_BY_PREFIX[prefix] || FALLBACK_FAMILY
      }
    }
  }
  if (!flagFamilyOf(family)) {
    const issue = `类型 ${String(type)} 解析出的族 ${family} 不在族表里；已回落 ${FALLBACK_FAMILY}`
    return { family: FALLBACK_FAMILY, issue }
  }
  return { family, issue: null }
}

export function flagFamilyForType(type: unknown): string {
  return resolveFamilyForType(type).family
}

/** Houdini 旗字母 → 本仓可保存状态键。没有对应状态的字母不在表里（= 未接）。 */
const STATE_BY_HOUDINI_FLAG: Readonly<Record<string, string>> = {
  b: 'bypass',
  l: 'locked',
  K: 'softlock',
  t: 'muted',
  d: 'display',
  r: 'render',
  f: 'selectableTemplate',
}

/** 本仓旗 id → Houdini 旗字母。frozen 走 sop 槽 1 的第二旗 K（软锁）。 */
const HOUDINI_FLAG_BY_STATE: Readonly<Record<NodeFlagId, string>> = {
  bypass: 'b',
  lock: 'l',
  frozen: 'K',
  template: 't',
  display: 'd',
  render: 'r',
  selectableTemplate: 'f',
}

/** Houdini 语义色名 → 本仓 --an-flag-* 令牌；没令牌的色不写（不硬造颜色）。 */
const TOKEN_BY_HOUDINI_COLOR: Readonly<Record<string, string>> = {
  GraphBypassFlag: 'bypass',
  GraphLockFlag: 'lock',
  GraphSoftLockFlag: 'softlock',
  GraphTemplateFlag: 'template',
  GraphDisplayFlag: 'display',
  GraphRenderFlag: 'render',
  GraphSelectableTemplateFlag: 'selectabletemplate',
  GraphDisplayAndRenderFlag: 'display',
}

/** 槽点击应派发的本仓状态键；族里这槽是本仓没实现的旗则返回 null。 */
export function flagKeyAtSlot(family: string, slot: number, shift = false): string | null {
  const def = flagFamilyOf(family)
  if (!def) return null
  const at = def.slots.find((s) => s.slot === slot)
  if (!at) return null
  const letter = shift && at.secondaryFlag ? at.secondaryFlag : at.flag
  return STATE_BY_HOUDINI_FLAG[letter] || null
}

/** 瓦片旗标槽点击的唯一派发口：普通节点与缺节点错误板共用这一份，保证两边按钮行为一致。 */
export function dispatchNodeFlagToggle(
  nodeId: unknown,
  nodeType: unknown,
  slot: number,
  shift = false,
): boolean {
  const id = String(nodeId || '')
  if (!id) return false
  const family = flagFamilyForType(nodeType)
  const flag = flagKeyAtSlot(family, slot, shift)
  if (!flag) {
    const why = flagMissingReason(family, slot)
    if (why) console.warn(`[节点旗标] ${why}；点击已忽略，未改动任何状态。`)
    return false
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('alpha-node-flag-toggle', { detail: { nodeId: id, flag } }))
  }
  return true
}

/** 没接的旗点名报出：族/槽/字母/色名全带上，避免「点了没反应却不知道为什么」。 */
export function flagMissingReason(family: string, slot: number): string | null {
  const def = flagFamilyOf(family)
  if (!def) return `族 ${family} 未登记（槽 ${slot}）`
  const at = def.slots.find((s) => s.slot === slot)
  if (!at) return null // 空槽是正常状态，不是缺口
  if (STATE_BY_HOUDINI_FLAG[at.flag]) return null
  return `族 ${family} 槽 ${slot} 的旗 ${at.flag}（${at.color}）本壳未接：没有对应执行状态`
}

/**
 * 族里超出瓦片几何槽数的旗点名报出（vopmat 有槽 4，rect.json 只给 0–3 四块）。
 * 不报就是静默丢弃 —— 那颗旗在屏上永远不存在，也没人知道为什么。
 */
export function flagSlotOverflow(family: string, geometrySlotCount: number): string[] {
  const def = flagFamilyOf(family)
  if (!def) return []
  return def.slots
    .filter((s) => s.slot >= geometrySlotCount)
    .map((s) => `族 ${family} 槽 ${s.slot} 的旗 ${s.flag}（${s.color}）超出瓦片的 ${geometrySlotCount} 块几何，无处落`)
}

/** 着色令牌随族走；没接的旗给 null（素板），不拿默认色糊过去。 */
export function plateSlotTokensForFamily(
  flags: ReadonlyArray<NodeFlagId>,
  family: string,
): Array<string | null> {
  const def = flagFamilyOf(family)
  const tokens: Array<string | null> = [null, null, null, null]
  if (!def) return tokens
  for (const id of flags) {
    const wanted = HOUDINI_FLAG_BY_STATE[id]
    if (!wanted) continue
    for (const at of def.slots) {
      // 主旗与副旗都可能承载本仓状态（sop 槽 1 的 K = frozen/软锁）
      const matchedPrimary = at.flag === wanted
      const matchedSecondary = !!at.secondaryFlag && at.secondaryFlag === wanted
      if (!matchedPrimary && !matchedSecondary) continue
      const color = matchedSecondary && at.secondaryColor ? at.secondaryColor : at.color
      const token = TOKEN_BY_HOUDINI_COLOR[color] || null
      if (at.slot < tokens.length && token) tokens[at.slot] = token
    }
  }
  // 硬锁压软锁（sop.json 的 bothcolor）：同槽两个状态都亮时只给硬锁
  if (flags.includes('lock') && tokens[1]) tokens[1] = 'lock'
  if (flags.includes('display') && tokens[3]) tokens[3] = 'display'
  return tokens
}
