/**
 * node-flag-family-wiring.test.ts — 族旗标接线的锁测试（2026-12-16）
 * 判据：族表不能只是躺在文件里的数据；瓦片显示与槽点击必须由同一张族表驱动，
 * 族里本仓没实现的旗要点名报出，不许静默回落成 sop 或素板。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  flagFamilyForType,
  flagKeyAtSlot,
  flagMissingReason,
  plateSlotTokensForFamily,
} from './node-flag-family-wiring.ts'

const src = (name: string) => readFileSync(join(process.cwd(), 'src', name), 'utf8')

describe('族旗标接线（node-flag-family-wiring）', () => {
  it('① 本仓类型能解析出 Houdini 族；未登记类型回落 sop', () => {
    expect(flagFamilyForType('comfyui-nodes/load-image')).toBe('sop')
    expect(flagFamilyForType('一个没登记的类型')).toBe('sop')
    expect(flagFamilyForType('')).toBe('sop')
  })

  it('② sop 四槽的本仓状态键与现行点击映射逐位一致（接线不改现有行为）', () => {
    expect(flagKeyAtSlot('sop', 0)).toBe('bypass')
    expect(flagKeyAtSlot('sop', 1)).toBe('locked')
    expect(flagKeyAtSlot('sop', 1, true)).toBe('softlock')
    expect(flagKeyAtSlot('sop', 2)).toBe('muted')
    expect(flagKeyAtSlot('sop', 3)).toBe('display')
  })

  it('③ 族分化真生效：vop 族的 bypass 在槽 3，不是槽 0', () => {
    expect(flagKeyAtSlot('vop', 3)).toBe('bypass')
    expect(flagKeyAtSlot('vop', 0)).toBeNull()
  })

  it('④ 显示令牌随族走：sop 逐位不变，vop 槽 3 亮 bypass 色', () => {
    const sopFlags = ['bypass', 'lock', 'template', 'display'] as const
    expect(plateSlotTokensForFamily(sopFlags, 'sop')).toEqual(['bypass', 'lock', 'template', 'display'])
    expect(plateSlotTokensForFamily(['bypass'], 'vop')[3]).toBe('bypass')
  })

  it('⑤ 族里本仓没接的旗点名报出，不静默回落', () => {
    expect(flagMissingReason('vop', 0)).toMatch(/debug|未接/i)
    expect(flagMissingReason('vopmat', 4)).toMatch(/material|未接/i)
    expect(flagMissingReason('sop', 1)).toBeNull()
  })

  it('⑥ 没接的旗不写进着色令牌（素板，不拿默认色糊过去）', () => {
    expect(plateSlotTokensForFamily(['bypass'], 'vop')[0]).toBeNull()
  })

  it('⑦ 瓦片显示层真消费族表（不是只建了映射没人用）', () => {
    const view = src('node-tile-view.ts')
    expect(view).toMatch(/flagFamilyForType/)
    expect(view).toMatch(/plateSlotTokensForFamily/)
  })

  it('⑧ 点击派发与显示同源（不能显示一套、点下去另一套）', () => {
    const registry = src('node-registry.ts')
    expect(registry).toMatch(/dispatchNodeFlagToggle/)
    expect(registry).toMatch(/node-tile-view/)
    expect(registry).not.toMatch(/const flagMap = \{ 0: 'bypass'/)
  })

  it('⑨ 族里几何放不下的槽点名报出（vopmat 有槽 4，瓦片只有 0–3）', async () => {
    const { flagSlotOverflow } = await import('./node-flag-family-wiring.ts')
    const overflow = flagSlotOverflow('vopmat', 4)
    expect(overflow.some((line) => /槽 4/.test(line) && /material|GraphMaterialFlag/i.test(line))).toBe(true)
    expect(flagSlotOverflow('sop', 4)).toEqual([])
  })
})
