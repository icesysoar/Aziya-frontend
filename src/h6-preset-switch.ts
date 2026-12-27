// h6-preset-switch.ts — 右栏 5 套外观预设切换判据（纯数据，零 IO）
import { H6_PRESET_IDS, resolveH6CanonicalType } from './h6-canonical-alias.ts'
import { h6NodePresetOf } from './h6-preset-appearance.ts'

export const H6_PRESET_CHOICES = [
  { id: 'fifth', label: '本壳' },
  { id: 'workbuddy', label: 'WorkBuddy' },
  { id: 'deepseek', label: 'DeepSeek' },
  { id: 'trae', label: 'Trae' },
  { id: 'evox', label: 'EvoX' },
] as const

const dataOf = (data: unknown): Record<string, unknown> =>
  (data && typeof data === 'object' ? data : {}) as Record<string, unknown>

function canonicalOf(nodeType: unknown, data: unknown): string | null {
  const r = resolveH6CanonicalType(nodeType)
  if (r && !r.upgraded) return r.canonical
  const d = dataOf(data)
  if (typeof d.h6Canonical === 'string') {
    const viaData = resolveH6CanonicalType(d.h6Canonical)
    if (viaData && !viaData.upgraded) return viaData.canonical
  }
  return null
}

/** 仅 canonical 身份（含已升级老图）提供外观预设切换；未升级旧别名与其它节点不出现 */
export function h6PresetSwitchOf(nodeType: unknown, data: unknown): {
  canonical: string
  presetId: string
  choices: ReadonlyArray<{ id: string; label: string }>
} | null {
  const canonical = canonicalOf(nodeType, data)
  if (!canonical) return null
  return { canonical, presetId: h6NodePresetOf(data), choices: H6_PRESET_CHOICES }
}

/** 显式切换写 h6PresetId；只清挡住预设的存量 shape/title，其它外观与参数字段零改动 */
export function h6PresetSwitchPatch(nodeType: unknown, data: unknown, presetId: unknown): {
  ok: boolean
  patch: Record<string, unknown>
} {
  if (!canonicalOf(nodeType, data)) return { ok: false, patch: {} }
  if (!(H6_PRESET_IDS as readonly string[]).includes(String(presetId))) return { ok: false, patch: {} }
  return { ok: true, patch: { h6PresetId: String(presetId), shape: undefined, title: undefined } }
}
