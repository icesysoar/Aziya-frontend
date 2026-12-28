// h6-preset-switch.ts — 规范身份判据与老图 shape/title 清理补丁（纯数据，零 IO）
import { H6_PRESET_IDS, resolveH6CanonicalType } from './h6-canonical-alias.ts'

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

/** 显式切换写 h6PresetId；只清挡住预设的存量 shape/title，其它外观与参数字段零改动 */
export function h6PresetSwitchPatch(nodeType: unknown, data: unknown, presetId: unknown): {
  ok: boolean
  patch: Record<string, unknown>
} {
  if (!canonicalOf(nodeType, data)) return { ok: false, patch: {} }
  if (!(H6_PRESET_IDS as readonly string[]).includes(String(presetId))) return { ok: false, patch: {} }
  return { ok: true, patch: { h6PresetId: String(presetId), shape: undefined, title: undefined } }
}
