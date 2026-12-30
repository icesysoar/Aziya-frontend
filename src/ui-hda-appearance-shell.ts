// ui-hda-appearance-shell.ts — H9：真壳 HDA 实例容器与外观档的最小加法接线
//
// 纪律：
//   · 唯一档位真源仍是 src/hda-appearance-registry.ts 四档闭表；
//   · 变体绑定读 src/blueprint-hda.ts::variantAppearanceBindingsOf，样式注入走
//     src/ui-hda-appearance-injector.ts::injectScopedProfile（每条选择器都带实例作用域）；
//   · 无外观档的老实例一律返回空属性 / null，零属性增加、零注入、零行为变化；
//   · 纯函数解析 + 幂等挂载，不改节点数据、不碰子图内容与 typeVersion。
import {
  hdaVariantInstanceIdOf, readBlueprintHdaMeta, variantAppearanceBindingsOf,
} from './blueprint-hda.ts'
import { getHdaAppearanceProfile, isHdaAppearanceProfileId, type HdaAppearanceProfileId } from './hda-appearance-registry.ts'
import { HDA_APPEARANCE_PROFILE_ATTR, HDA_INSTANCE_SCOPE_ATTR, isHdaInstanceId } from './ui-hda-appearance-attrs.ts'
import type { ScopedInjectionResult } from './ui-hda-appearance-injector.ts'

export interface HdaShellAppearanceBinding {
  readonly instanceId: string
  readonly profileId: HdaAppearanceProfileId
  readonly variantId?: string
}

export interface MountHdaShellAppearanceOptions {
  readonly node: unknown
  readonly def?: unknown
  /** 目标 HDA 实例容器宿主（传入时打上实例 id 与档位标记） */
  readonly host?: Element | null
  /** 目标 document；缺省取全局 document */
  readonly document?: Document | null
}

const obj = (v: unknown): Record<string, unknown> =>
  (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})

function hdaMetaSlotOf(def: unknown): Record<string, unknown> {
  return obj(obj(obj(def).params).__hda)
}

function hasHdaMeta(def: unknown): boolean {
  return Object.keys(hdaMetaSlotOf(def)).length > 0
}

/** 与 node-blueprint-ref::blueprintVariantsOfNode 同源的实例定义来源顺序：bpLatest → subgraph → bpParams */
function definitionSourceOf(node: unknown): { def: Record<string, unknown>; id: string } | null {
  const data = obj(obj(node).data)
  const sub = obj(data.subgraph)
  const candidates = [data.bpLatest, data.subgraph, { params: data.bpParams }]
  for (const candidate of candidates) {
    const def = obj(candidate)
    if (!hasHdaMeta(def)) continue
    const id = String(sub.id || def.id || obj(node).id || '').trim()
    return { def, id }
  }
  return null
}

function activeVariantIdOf(node: unknown): string {
  const data = obj(obj(node).data)
  return String(data.variantId || data.bpVariantId || data.activeVariant || '').trim()
}

/**
 * 解析真壳 HDA 实例的外观档与稳定实例 id；未绑定外观档一律返回 null（不猜档）。
 * · 优先按 H7 变体绑定目录取活动变体档；未指定活动变体且仅一个绑定时用该绑定；
 *   多个绑定且未指定活动变体时取目录首项（确定性默认变体，不猜档名）；
 * · 其次按 H3 蓝图级 appearanceProfile；最后兼容节点实例级 data.appearanceProfile。
 */
export function hdaShellAppearanceBindingOf(node: unknown, def?: unknown): HdaShellAppearanceBinding | null {
  const external = obj(def)
  const source = hasHdaMeta(external)
    ? { def: external, id: String(external.id || obj(node).id || '').trim() }
    : definitionSourceOf(node)
  if (!source) {
    const direct = obj(obj(node).data).appearanceProfile
    const nodeId = String(obj(node).id || obj(node).type || '').trim()
    if (!isHdaAppearanceProfileId(direct) || !nodeId) return null
    const instanceId = hdaVariantInstanceIdOf({ id: nodeId }, 'appearance')
    return isHdaInstanceId(instanceId) ? { instanceId, profileId: direct } : null
  }

  const metaDef = { ...source.def, ...(source.id ? { id: source.id } : {}) }
  const bindings = variantAppearanceBindingsOf(metaDef)
  if (bindings.length > 0) {
    const wantedVariant = activeVariantIdOf(node)
    const hit = wantedVariant
      ? bindings.find((b) => b.variantId === wantedVariant)
      : bindings[0]
    if (hit && isHdaInstanceId(hit.instanceId)) {
      return { instanceId: hit.instanceId, profileId: hit.profileId, variantId: hit.variantId }
    }
    return null
  }

  const meta = readBlueprintHdaMeta(metaDef)
  if (meta.appearanceProfile !== undefined) {
    const base = source.id || String(obj(node).id || obj(node).type || '')
    const instanceId = hdaVariantInstanceIdOf({ id: base }, 'appearance')
    return isHdaInstanceId(instanceId) ? { instanceId, profileId: meta.appearanceProfile } : null
  }

  const direct = obj(obj(node).data).appearanceProfile
  if (isHdaAppearanceProfileId(direct)) {
    const base = source.id || String(obj(node).id || obj(node).type || '')
    const instanceId = hdaVariantInstanceIdOf({ id: base }, 'appearance')
    return isHdaInstanceId(instanceId) ? { instanceId, profileId: direct } : null
  }
  return null
}

/** 真壳 DOM 属性：老实例返回空对象，v-bind 展开后零属性增加 */
export function hdaShellAppearanceAttrsOf(node: unknown, def?: unknown): Record<string, string> {
  const binding = hdaShellAppearanceBindingOf(node, def)
  if (!binding) return {}
  return {
    [HDA_INSTANCE_SCOPE_ATTR]: binding.instanceId,
    [HDA_APPEARANCE_PROFILE_ATTR]: binding.profileId,
  }
}

/** 用户可见档位标题（老实例返回空串，不渲染任何标题节点） */
export function hdaShellAppearanceLabelOf(node: unknown, def?: unknown): string {
  const binding = hdaShellAppearanceBindingOf(node, def)
  return binding ? (getHdaAppearanceProfile(binding.profileId)?.label ?? '') : ''
}

/**
 * 幂等挂载：给带档容器打属性并注入实例作用域样式；老实例返回 null，不产生任何副作用。
 * 注入器按需动态加载以保持 node-registry ← 判据夹具链无静态环。
 */
export async function mountHdaShellAppearance(options: MountHdaShellAppearanceOptions): Promise<ScopedInjectionResult | null> {
  const binding = hdaShellAppearanceBindingOf(options.node, options.def)
  if (!binding) return null
  const { injectScopedProfile } = await import('./ui-hda-appearance-injector.ts')
  return injectScopedProfile({
    profileId: binding.profileId,
    instanceId: binding.instanceId,
    host: options.host,
    document: options.document,
  })
}

/** 移除指定实例的作用域样式（供组件卸载清理；不影响其他实例） */
export async function unmountHdaShellAppearance(node: unknown, def?: unknown): Promise<boolean> {
  const binding = hdaShellAppearanceBindingOf(node, def)
  if (!binding) return false
  const { removeScopedProfile } = await import('./ui-hda-appearance-injector.ts')
  return removeScopedProfile(binding.instanceId)
}
