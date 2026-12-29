// @vitest-environment jsdom
// core-appearance-template-store.test.ts — T3 外观模板库：存 / 列 / 删 / 套 + 跨板块逐项丢弃清单
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { COMPOSER_CONTROL_IDS, COMPOSER_SLOT_IDS } from '../node-packages/h6-canonical-nodes/block-appearance.mjs'
import { restWriteGuard } from '../node-packages/net/core/net-rest-write-guard.ts'
import { clearHydratedUserSettings, USER_SYNC_KEYS } from './core-user-settings.ts'
import {
  APPEARANCE_TEMPLATES_STORAGE_KEY,
  applyAppearanceTemplate,
  deleteAppearanceTemplate,
  listAppearanceTemplates,
  sanitizeAppearanceTemplates,
  saveAppearanceTemplate,
} from './core-appearance-template-store.ts'

type AppliedDescriptor = {
  layout?: { slots?: Array<{ id: string; control?: string }> }
  controls?: Record<string, unknown>
}

const COMPOSER_DESCRIPTOR = {
  parts: { composer: 'card', density: 'compact' },
  controls: { send: { visible: true }, model: { visible: true } },
  layout: {
    slots: [
      { id: 'col1', control: 'send' },
      { id: 'col2', control: 'model' },
      { id: 'col3' },
      { id: 'col4' },
      { id: 'col5' },
      { id: 'col6' },
    ],
  },
  menus: { tools: [{ id: 'tools', label: '工具' }] },
  elements: { 'composer.btn.send': { shape: 'circle', visible: true } },
  content: { placeholder: '说点什么', labels: { send: '发送' } },
  behavior: { hover: { enabled: true, opacity: 0.9 } },
}

function resetStore() {
  clearHydratedUserSettings()
  localStorage.clear()
  restWriteGuard.current = () => ({ ok: true })
}

beforeEach(resetStore)
afterEach(() => { restWriteGuard.current = undefined; resetStore() })

describe('T3 外观模板库', () => {
  it('1. 模板套到不认这些键的板块上，返回的丢弃列表非空', () => {
    expect(saveAppearanceTemplate({ id: 'tpl-composer', name: '输入栏样式', descriptor: COMPOSER_DESCRIPTOR })).not.toBeNull()
    const res = applyAppearanceTemplate('tpl-composer', 'sessionList')
    expect(res.ok).toBe(true)
    expect(res.droppedKeys.length).toBeGreaterThan(0)
    expect(res.droppedKeys).toContain('layout.slots.col1.control=send')
    expect(res.droppedKeys).toContain('controls.send')
    expect(res.droppedKeys).toContain('parts.composer')
    expect(res.droppedKeys).toContain('menus.tools')
    expect(res.droppedKeys).toContain('elements.composer.btn.send')
    expect(res.droppedKeys).toContain('content.placeholder')
    const descriptor = res.descriptor!
    expect(descriptor.layout).toBeUndefined()
    expect(descriptor.menus).toBeUndefined()
    expect(descriptor.behavior).toEqual({ hover: { enabled: true, opacity: 0.9 } })
  })

  it('2. 存 / 列 / 删 / 套四动作与落盘键登记', () => {
    expect((USER_SYNC_KEYS as readonly string[])).toContain(APPEARANCE_TEMPLATES_STORAGE_KEY)
    const saved = saveAppearanceTemplate({ id: 'tpl-1', name: '我的输入栏', descriptor: COMPOSER_DESCRIPTOR })
    expect(saved?.id).toBe('tpl-1')
    expect(saved?.name).toBe('我的输入栏')
    expect(saved?.descriptor.base).toBeUndefined()
    expect(listAppearanceTemplates()).toHaveLength(1)
    expect(localStorage.getItem(APPEARANCE_TEMPLATES_STORAGE_KEY)).toBeTruthy()

    const applied = applyAppearanceTemplate('tpl-1', 'composer')
    expect(applied.ok).toBe(true)
    expect(applied.droppedKeys).toEqual([])
    expect(applied.descriptor?.content).toEqual({ placeholder: '说点什么', labels: { send: '发送' } })
    expect((applied.descriptor as AppliedDescriptor | null)?.layout?.slots?.[0]).toEqual({ id: 'col1', control: 'send' })
    expect((applied.descriptor as AppliedDescriptor | null)?.controls?.send).toEqual({ visible: true })

    expect(deleteAppearanceTemplate('tpl-1')).toBe(true)
    expect(listAppearanceTemplates()).toHaveLength(0)
    expect(applyAppearanceTemplate('tpl-1', 'composer').ok).toBe(false)
  })

  it('3. 同 id 覆盖', () => {
    saveAppearanceTemplate({ id: 'dup', name: '第一版', descriptor: { parts: { density: 'compact' } } })
    saveAppearanceTemplate({ id: 'dup', name: '第二版', descriptor: { parts: { density: 'spacious' } } })
    const list = listAppearanceTemplates()
    expect(list).toHaveLength(1)
    expect(list[0].name).toBe('第二版')
    expect(list[0].descriptor.parts).toEqual({ density: 'spacious' })
  })

  it('4. 坏数据返回空不抛', () => {
    localStorage.setItem(APPEARANCE_TEMPLATES_STORAGE_KEY, '{not json')
    expect(() => listAppearanceTemplates()).not.toThrow()
    expect(listAppearanceTemplates()).toEqual([])
    expect(sanitizeAppearanceTemplates(null)).toEqual([])
    expect(sanitizeAppearanceTemplates(123)).toEqual([])
    expect(sanitizeAppearanceTemplates([null, 'bad', {}, { id: 'x', name: '空', descriptor: {} }])).toEqual([])
    expect(() => saveAppearanceTemplate({ id: '', name: '', descriptor: null })).not.toThrow()
    expect(saveAppearanceTemplate({ id: '', name: '', descriptor: null })).toBeNull()
  })

  it('5. 幂等：重复存 / 重复套 / 重复删结果一致', () => {
    const tpl = { id: 'idem', name: '幂等', descriptor: COMPOSER_DESCRIPTOR }
    saveAppearanceTemplate(tpl)
    const first = listAppearanceTemplates()
    saveAppearanceTemplate(tpl)
    expect(listAppearanceTemplates()).toEqual(first)

    const a1 = applyAppearanceTemplate('idem', 'conversation')
    const a2 = applyAppearanceTemplate('idem', 'conversation')
    expect(a1).toEqual(a2)
    expect(a1.droppedKeys.length).toBeGreaterThan(0)

    expect(deleteAppearanceTemplate('idem')).toBe(true)
    expect(deleteAppearanceTemplate('idem')).toBe(false)
    expect(listAppearanceTemplates()).toEqual([])
  })

  it('6. 输入栏槽位/控件白名单逐项校验，不认的键点名丢弃', () => {
    const bad = {
      layout: { slots: [{ id: 'col1', control: 'send' }, { id: 'col9', control: 'teleport' }, { id: 'col2', control: 'unknown' }] },
      controls: { send: { visible: true }, nonexistent: { visible: true } },
    }
    saveAppearanceTemplate({ id: 'tpl-bad', name: '含越界项', descriptor: bad })
    const res = applyAppearanceTemplate('tpl-bad', 'composer')
    expect(res.ok).toBe(true)
    expect(res.droppedKeys).toContain('layout.slots.col9.control=teleport')
    expect(res.droppedKeys).toContain('layout.slots.col2.control=unknown')
    expect(res.droppedKeys).toContain('controls.nonexistent')
    expect(COMPOSER_SLOT_IDS).toContain('col1')
    expect(COMPOSER_CONTROL_IDS).toContain('send')
    expect((res.descriptor as AppliedDescriptor | null)?.layout?.slots?.[0]).toEqual({ id: 'col1', control: 'send' })
  })
})
