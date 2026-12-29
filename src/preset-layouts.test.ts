// @vitest-environment node
/**
 * 预设默认槽位布局（PRESET_LAYOUTS）契约：
 * PRESET_IDS 收敛为唯一中性底子 ['neutral']；PRESET_LAYOUTS 保留五套兼容槽位布局且合法；
 * 布局是纯数据、可直接喂给 normalizeComposerLayout 且归一化后与自身相等；
 * 槽位固定 col1..col6 顺序完整；控件全部命中白名单且不重复；布局段不携带 elements/皮肤字段。
 */
import { describe, expect, it } from 'vitest'
import {
  COMPOSER_CONTROL_IDS,
  COMPOSER_SLOT_IDS,
  COMPOSER_SLOT_LIMIT,
  normalizeComposerLayout,
} from '../node-packages/h6-canonical-nodes/block-appearance.mjs'
import {
  NEUTRAL_PRESET_ID,
  PRESET_IDS,
  PRESET_LAYOUTS,
  PRESET_STYLES,
  ELEMENT_STYLES,
} from '../node-packages/h6-canonical-nodes/preset-styles.mjs'

type Slot = { id: string; control?: string }
type Layout = { slots: Slot[] }

const COMPAT_LAYOUT_IDS = ['fifth', 'workbuddy', 'deepseek', 'trae', 'evox']
const LAYOUT_IDS = Object.keys(PRESET_LAYOUTS)

function layoutOf(preset: string): Layout {
  const layouts = (PRESET_LAYOUTS as Record<string, Layout>)[preset]
  expect(layouts, `预设 ${preset} 应有默认槽位布局`).toBeTruthy()
  return layouts
}

function collectKeys(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const entry of value) collectKeys(entry, out)
  } else if (value && typeof value === 'object') {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      out.push(key)
      collectKeys((value as Record<string, unknown>)[key], out)
    }
  }
  return out
}

describe('PRESET_LAYOUTS 形状与覆盖', () => {
  it('PRESET_IDS 只剩中性底子；PRESET_LAYOUTS 保留五套兼容槽位布局', () => {
    expect(PRESET_IDS).toEqual([NEUTRAL_PRESET_ID])
    expect(PRESET_IDS).toEqual(['neutral'])
    expect(PRESET_LAYOUTS).toBeTruthy()
    expect(typeof PRESET_LAYOUTS).toBe('object')
    expect(Array.isArray(PRESET_LAYOUTS)).toBe(false)
    expect(Object.keys(PRESET_LAYOUTS).sort()).toEqual([...COMPAT_LAYOUT_IDS].sort())
    expect(Object.keys(PRESET_LAYOUTS).sort()).toEqual([...LAYOUT_IDS].sort())
  })

  it('五套兼容布局各至少有一套默认布局（结构为 { slots: [...] }）', () => {
    for (const preset of LAYOUT_IDS) {
      const layout = layoutOf(preset)
      expect(Array.isArray(layout.slots), `${preset}.slots 应为数组`).toBe(true)
      expect(layout.slots.length, `${preset} 布局至少分配一个控件`).toBeGreaterThan(0)
    }
  })

  it('布局为纯数据：只含 slots 段，不带 elements / 皮肤字段，也不 import 壳依赖', () => {
    expect(Object.keys(layoutOf('fifth'))).toEqual(['slots'])
    const forbidden = new Set([
      'elements', 'skin', 'style', 'vars', 'css', 'geometry', 'parts', 'text',
      'controls', 'menus', 'layout', 'base', 'order', 'items',
    ])
    for (const preset of LAYOUT_IDS) {
      for (const key of collectKeys(layoutOf(preset))) {
        expect(forbidden.has(key), `${preset} 布局不应包含字段 ${key}`).toBe(false)
      }
      expect(JSON.stringify(layoutOf(preset))).not.toMatch(/var\(--|--an-el-|elements/i)
    }
    // 布局段与皮肤段互不引用：收敛后的中性底子是唯一皮肤数据来源，不含 slots 布局字段
    expect(Object.keys(PRESET_STYLES)).toEqual(PRESET_IDS)
    expect(Object.keys(ELEMENT_STYLES)).toEqual(PRESET_IDS)
    expect((PRESET_STYLES as Record<string, unknown>)[NEUTRAL_PRESET_ID]).toBeTruthy()
    expect(JSON.stringify((PRESET_STYLES as Record<string, unknown>)[NEUTRAL_PRESET_ID])).not.toContain('slots')
    expect((ELEMENT_STYLES as Record<string, unknown>)[NEUTRAL_PRESET_ID]).toBeTruthy()
  })
})

describe('PRESET_LAYOUTS 槽位与归一化契约', () => {
  it('每套布局都是固定 6 槽、按 col1..col6 顺序完整且无重复槽位', () => {
    for (const preset of LAYOUT_IDS) {
      const { slots } = layoutOf(preset)
      expect(slots.length, `${preset} 应满 6 槽`).toBe(COMPOSER_SLOT_LIMIT)
      expect(slots.map((slot) => slot.id), `${preset} 槽位应按 col1..col6 排序`).toEqual([...COMPOSER_SLOT_IDS])
      expect(new Set(slots.map((slot) => slot.id)).size).toBe(COMPOSER_SLOT_LIMIT)
      for (const slot of slots) {
        expect(Object.keys(slot).every((key) => key === 'id' || key === 'control')).toBe(true)
        if (slot.control !== undefined) {
          expect(COMPOSER_CONTROL_IDS, `${preset}.${slot.id} 控件应在白名单内`).toContain(slot.control)
        }
      }
    }
  })

  it('每套布局控件不重复，且至少分配一个控件', () => {
    for (const preset of LAYOUT_IDS) {
      const assigned = layoutOf(preset).slots
        .map((slot) => slot.control)
        .filter((control): control is string => typeof control === 'string')
      expect(assigned.length, `${preset} 至少分配一个控件`).toBeGreaterThan(0)
      expect(new Set(assigned).size, `${preset} 控件不得重复`).toBe(assigned.length)
      for (const control of assigned) {
        expect(COMPOSER_CONTROL_IDS).toContain(control)
      }
    }
  })

  it('每套布局经 normalizeComposerLayout 归一化后与自身深度相等（幂等）', () => {
    for (const preset of LAYOUT_IDS) {
      const layout = layoutOf(preset)
      const snapshot = JSON.stringify(layout)
      const normalized = normalizeComposerLayout(layout)
      expect(normalized, `${preset} 应能归一化`).not.toBeNull()
      expect(normalized, `${preset} 归一化结果应与自身相等`).toEqual(layout)
      expect(normalizeComposerLayout(normalized), `${preset} 二次归一化幂等`).toEqual(layout)
      expect(JSON.stringify(layout), `${preset} 归一化不修改入参`).toBe(snapshot)
    }
  })

  it('不同预设体现差异：五套布局并非完全相同', () => {
    const fingerprints = new Set(
      LAYOUT_IDS.map((preset) => JSON.stringify(layoutOf(preset).slots)),
    )
    expect(fingerprints.size).toBeGreaterThanOrEqual(2)
  })
})
