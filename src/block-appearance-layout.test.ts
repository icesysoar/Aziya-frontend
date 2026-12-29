// @vitest-environment node
/**
 * 输入栏固定槽位布局（composer layout）与菜单顺序/显隐（menu order）归一化契约：
 * 纯函数、白名单清洗、一格一控件、去重与容量、危险键清洗、幂等、layout 与 elements 互不引用。
 */
import { describe, expect, it } from 'vitest'
import {
  COMPOSER_CONTROL_IDS,
  COMPOSER_LAYOUT_SCAN_LIMIT,
  COMPOSER_SLOT_IDS,
  COMPOSER_SLOT_LIMIT,
  MENU_ORDER_KEYS,
  MENU_ORDER_LIMIT,
  MENU_ORDER_SCAN_LIMIT,
  normalizeBlockAppearance,
  normalizeComposerLayout,
  normalizeMenuOrder,
  resolveElementAppearance,
} from '../node-packages/h6-canonical-nodes/block-appearance.mjs'

type MenuOrderItem = { id: string; label?: string; visible?: boolean; disabled?: boolean }
type MenuOrderResult = Partial<Record<'tools' | 'autoMenu' | 'agentMenu' | 'modelMenu', MenuOrderItem[]>>
const asMenuOrder = (value: unknown) => value as MenuOrderResult | null

function fullGrid(controls: Record<string, string>) {
  return {
    slots: COMPOSER_SLOT_IDS.map((id) => (
      controls[id] ? { id, control: controls[id] } : { id }
    )),
  }
}

describe('constants (wave 2 reuse)', () => {
  it('控件白名单/槽位枚举/容量常量冻结且精确', () => {
    expect(COMPOSER_CONTROL_IDS).toEqual(['plus', 'autoApprove', 'agent', 'model', 'microphone', 'send'])
    expect(COMPOSER_SLOT_IDS).toEqual(['col1', 'col2', 'col3', 'col4', 'col5', 'col6'])
    expect(COMPOSER_SLOT_LIMIT).toBe(6)
    expect(COMPOSER_LAYOUT_SCAN_LIMIT).toBe(64)
    expect(MENU_ORDER_KEYS).toEqual(['tools', 'autoMenu', 'agentMenu', 'modelMenu'])
    expect(MENU_ORDER_LIMIT).toBe(40)
    expect(MENU_ORDER_SCAN_LIMIT).toBe(256)
    expect(Object.isFrozen(COMPOSER_CONTROL_IDS)).toBe(true)
    expect(Object.isFrozen(COMPOSER_SLOT_IDS)).toBe(true)
    expect(Object.isFrozen(MENU_ORDER_KEYS)).toBe(true)
  })
})

describe('normalizeComposerLayout', () => {
  it('合法输入归一：乱序输入按固定槽位顺序输出、补齐六格（空槽不带 control）', () => {
    const raw = {
      slots: [
        { id: 'col4', control: 'model' },
        { id: 'col1', control: 'plus' },
        { id: 'col6', control: 'send' },
        { id: 'col2', control: 'autoApprove' },
        { id: 'col3', control: 'agent' },
        { id: 'col5', control: 'microphone' },
      ],
    }
    const expected = fullGrid({
      col1: 'plus', col2: 'autoApprove', col3: 'agent',
      col4: 'model', col5: 'microphone', col6: 'send',
    })
    const normalized = normalizeComposerLayout(raw)
    expect(normalized).toEqual(expected)
    expect(normalized!.slots).toHaveLength(COMPOSER_SLOT_LIMIT)
  })

  it('幂等且不改入参、返回新对象', () => {
    const raw = { slots: [{ id: 'col2', control: 'agent' }, { id: 'col5', control: 'send' }] }
    const snapshot = JSON.stringify(raw)
    const once = normalizeComposerLayout(raw)
    const twice = normalizeComposerLayout(once)
    expect(twice).toEqual(once)
    expect(JSON.stringify(raw)).toBe(snapshot)
    expect(once).not.toBe(raw)
    expect(once!.slots).not.toBe(raw.slots)
    expect(once).toEqual(fullGrid({ col2: 'agent', col5: 'send' }))
  })

  it('一格只放一个控件：非法 control / 重复控件 / 重复槽位均清洗', () => {
    const raw = {
      slots: [
        { id: 'col1', control: 'plus' },
        { id: 'col1', control: 'send' }, // 重复槽位：忽略（先到先得）
        { id: 'col2', control: 'plus' }, // 重复控件：同一控件只能出现一次
        { id: 'col3', control: ['agent'] }, // 非字符串控件
        { id: 'col4', control: 'nope' }, // 非白名单控件
        { id: 'col5', control: 'send' },
        { id: 'col9', control: 'agent' }, // 非白名单槽位
        { id: 'col6', control: 'agent' },
      ],
    }
    expect(normalizeComposerLayout(raw)).toEqual(fullGrid({ col1: 'plus', col5: 'send', col6: 'agent' }))
  })

  it('重复槽位的首次非法控件不阻塞后续同槽合法项；trim 后匹配白名单', () => {
    const raw = {
      slots: [
        { id: 'col1', control: 7 },
        { id: ' col1 ', control: ' plus ' },
        { id: 'col3', control: 'microphone' },
      ],
    }
    expect(normalizeComposerLayout(raw)).toEqual(fullGrid({ col1: 'plus', col3: 'microphone' }))
  })

  it('非法整体/空结果约定：非纯对象或没有任何合法控件分配返回 null', () => {
    expect(normalizeComposerLayout(null)).toBeNull()
    expect(normalizeComposerLayout(undefined)).toBeNull()
    expect(normalizeComposerLayout([])).toBeNull()
    expect(normalizeComposerLayout('plus')).toBeNull()
    expect(normalizeComposerLayout(42)).toBeNull()
    expect(normalizeComposerLayout(true)).toBeNull()
    expect(normalizeComposerLayout(() => ({}))).toBeNull()
    expect(normalizeComposerLayout({})).toBeNull()
    expect(normalizeComposerLayout({ slots: {} })).toBeNull()
    expect(normalizeComposerLayout({ slots: [] })).toBeNull()
    expect(normalizeComposerLayout({ slots: [{ id: 'col1' }] })).toBeNull()
    expect(normalizeComposerLayout({ slots: [{ id: 'col1', control: 'bad' }] })).toBeNull()
    expect(normalizeComposerLayout({ slots: ['plus', null, 3] })).toBeNull()
  })

  it('超限输入上限 64 条扫描；危险键不污染原型且不进入输出', () => {
    const overflow: unknown[] = Array.from(
      { length: COMPOSER_LAYOUT_SCAN_LIMIT },
      (_, i) => ({ id: `bad-${i}`, control: 'plus' }),
    )
    overflow.push({ id: 'col1', control: 'send' })
    expect(normalizeComposerLayout({ slots: overflow })).toBeNull()

    const polluted = JSON.parse(
      '{"slots":[{"id":"col1","control":"plus","__proto__":{"pwned":true},"constructor":"evil","prototype":"x"}]}',
    )
    const normalized = normalizeComposerLayout(polluted)
    expect(normalized).toEqual(fullGrid({ col1: 'plus' }))
    expect(Object.keys(normalized!.slots[0]).sort()).toEqual(['control', 'id'])
    expect(({} as Record<string, unknown>).pwned).toBeUndefined()
  })

  it('layout 与 elements 互不引用：忽略 elements，不产出 elements，且 resolveElementAppearance 不读槽位', () => {
    const layout = normalizeComposerLayout({
      elements: { 'composer.row': { shape: 'circle' }, 'composer.btn.send': { visible: false } },
      slots: [{ id: 'col1', control: 'plus' }],
    })
    expect(layout).toEqual(fullGrid({ col1: 'plus' }))
    expect(layout).not.toHaveProperty('elements')

    const resolved = resolveElementAppearance({
      base: 'fifth',
      layout: { slots: [{ id: 'col1', control: 'plus' }] },
      elements: { 'composer.row': { shape: 'row' } },
    })
    expect(resolved.elements).toEqual({ 'composer.row': { from: 'fifth', shape: 'row' } })
    expect(JSON.stringify(resolved)).not.toContain('col1')
  })
})

describe('normalizeMenuOrder', () => {
  it('合法归一：保留菜单段与条目顺序、label/visible/disabled，未知段与未知字段丢弃', () => {
    const raw = {
      tools: [
        { id: 'attach', label: '  上传附件  ', visible: true, icon: 'drop-me', extra: 1 },
        { id: 'skill', label: '技能', visible: false, disabled: true },
      ],
      modelMenu: [{ id: 'hy4.1-flash', label: 'Hy4.1 flash' }],
      bogus: [{ id: 'x', label: 'X' }],
      elements: { 'menu.tools': { shape: 'panel' } },
    }
    expect(normalizeMenuOrder(raw)).toEqual({
      tools: [
        { id: 'attach', label: '上传附件', visible: true },
        { id: 'skill', label: '技能', visible: false, disabled: true },
      ],
      modelMenu: [{ id: 'hy4.1-flash', label: 'Hy4.1 flash' }],
    })
  })

  it('去重按菜单段各自进行：同段先到先得，跨段同 id 均保留', () => {
    const raw = {
      tools: [
        { id: 'attach', label: '第一次', visible: true },
        { id: 'attach', label: '第二次', visible: false },
        { id: 'skill', label: '技能' },
      ],
      autoMenu: [{ id: 'attach', label: '另一段' }],
    }
    expect(normalizeMenuOrder(raw)).toEqual({
      tools: [
        { id: 'attach', label: '第一次', visible: true },
        { id: 'skill', label: '技能' },
      ],
      autoMenu: [{ id: 'attach', label: '另一段' }],
    })
  })

  it('白名单与容量：每段最多 40 项；非法 id/危险 id/超长 label/非布尔 visible 清洗', () => {
    const many = Array.from({ length: 45 }, (_, i) => ({ id: `m-${i}`, label: `M${i}`, visible: true }))
    const normalized = asMenuOrder(normalizeMenuOrder({
      autoMenu: [
        null,
        'attach',
        { id: '', label: 'blank' },
        { id: 'bad id', label: '空格' },
        { id: '__proto__', label: '危险' },
        { id: 'constructor', label: '危险构造' },
        { id: 'a'.repeat(61), label: '超长id' },
        { id: 'ok-1', label: 'x'.repeat(121), visible: 'yes', disabled: 1 },
        { id: 'ok-2', label: '', visible: false },
        ...many,
      ],
    }))
    expect(normalized!.autoMenu).toHaveLength(MENU_ORDER_LIMIT)
    expect(normalized!.autoMenu![0]).toEqual({ id: 'ok-1' })
    expect(normalized!.autoMenu![1]).toEqual({ id: 'ok-2', visible: false })
    expect(normalized!.autoMenu![2]).toEqual({ id: 'm-0', label: 'M0', visible: true })
    expect(normalized!.autoMenu!.some((item) => item.id === '__proto__')).toBe(false)
    expect(normalized!.autoMenu!.some((item) => item.id === 'constructor')).toBe(false)
    expect(normalized).not.toHaveProperty('bogus')
  })

  it('超限扫描：每段只扫描前 256 条输入、最多 40 项输出，幂等且不改入参', () => {
    const filler = Array.from({ length: MENU_ORDER_SCAN_LIMIT }, (_, i) => ({ id: `f-${i}`, label: `F${i}` }))
    const behindScan = [...filler, { id: 'late', label: '太晚' }]
    const normalized = asMenuOrder(normalizeMenuOrder({ tools: behindScan }))
    expect(normalized!.tools).toHaveLength(MENU_ORDER_LIMIT)
    expect(normalized!.tools!.some((item) => item.id === 'late')).toBe(false)

    // 前 256 条全非法时，第 257 条合法项也不扫描
    const invalidFiller = Array.from({ length: MENU_ORDER_SCAN_LIMIT }, (_, i) => ({ id: `bad id ${i}` }))
    expect(normalizeMenuOrder({ tools: [...invalidFiller, { id: 'valid', label: '合法' }] })).toBeNull()

    const raw = { tools: [{ id: 'attach', label: '附件', visible: true }] }
    const snapshot = JSON.stringify(raw)
    const once = normalizeMenuOrder(raw)
    expect(normalizeMenuOrder(once)).toEqual(once)
    expect(JSON.stringify(raw)).toBe(snapshot)
  })

  it('非法输入约定：非纯对象或没有任何合法菜单项返回 null', () => {
    expect(normalizeMenuOrder(null)).toBeNull()
    expect(normalizeMenuOrder(undefined)).toBeNull()
    expect(normalizeMenuOrder([])).toBeNull()
    expect(normalizeMenuOrder('tools')).toBeNull()
    expect(normalizeMenuOrder(7)).toBeNull()
    expect(normalizeMenuOrder(false)).toBeNull()
    expect(normalizeMenuOrder(() => [] as unknown[])).toBeNull()
    expect(normalizeMenuOrder({})).toBeNull()
    expect(normalizeMenuOrder({ tools: [] })).toBeNull()
    expect(normalizeMenuOrder({ tools: {} })).toBeNull()
    expect(normalizeMenuOrder({ bogus: [{ id: 'a', label: 'A' }] })).toBeNull()
    expect(normalizeMenuOrder({ tools: [{ id: '__proto__' }, { id: '' }, 3] })).toBeNull()
  })

  it('危险键不污染原型，且 menu order 不读写 elements/layout；既有 normalizeBlockAppearance 契约不变', () => {
    const polluted = JSON.parse(
      '{"tools":[{"id":"attach","label":"附件","visible":true,"__proto__":{"polluted":true},"constructor":"x"}],"__proto__":{"x":1}}',
    )
    const normalized = asMenuOrder(normalizeMenuOrder(polluted))
    expect(normalized).toEqual({ tools: [{ id: 'attach', label: '附件', visible: true }] })
    expect(Object.keys(normalized!.tools![0]).sort()).toEqual(['id', 'label', 'visible'])
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()

    const withElements = normalizeMenuOrder({
      tools: [{ id: 'attach', label: '附件' }],
      elements: { 'menu.tools.item': { shape: 'row' } },
    })
    expect(withElements).not.toHaveProperty('elements')
    expect(withElements).toEqual({ tools: [{ id: 'attach', label: '附件' }] })

    // 旧布局字段（align/gap 等）仍按原 normalizeBlockAppearance 清洗，不被新函数劫持
    expect(normalizeBlockAppearance({ layout: { align: 'center', gap: 12 }, elements: { 'composer.row': { shape: 'row' } } })).toEqual({
      layout: { align: 'center', gap: 12 },
      elements: { 'composer.row': { shape: 'row' } },
    })
  })

  it('descriptor layout.slots 经 normalizeBlockAppearance 往返保留、幂等且与 elements 隔离', () => {
    const raw = {
      layout: {
        align: 'center',
        gap: 12,
        slots: [
          { id: 'col4', control: 'model' },
          { id: 'col1', control: 'plus' },
          { id: 'col1', control: 'send' },
          { id: 'col2', control: 'plus' },
          { id: 'col3', control: 'bad' },
          { id: 'col9', control: 'agent' },
        ],
      },
      elements: { 'composer.row': { shape: 'row' } },
    }
    const normalized = normalizeBlockAppearance(raw)
    expect(normalized).toEqual({
      layout: {
        align: 'center',
        gap: 12,
        slots: fullGrid({ col1: 'plus', col4: 'model' }).slots,
      },
      elements: { 'composer.row': { shape: 'row' } },
    })
    expect(normalizeBlockAppearance(normalized)).toEqual(normalized)
    expect(normalizeBlockAppearance(raw)!.elements).toEqual({ 'composer.row': { shape: 'row' } })
    expect(normalized!.layout.slots).toHaveLength(COMPOSER_SLOT_LIMIT)
  })

  it('descriptor layout.slots 非法/缺失时清洗：不产生空 layout、不污染 elements', () => {
    expect(normalizeBlockAppearance({ layout: { slots: [] } })).toBeNull()
    expect(normalizeBlockAppearance({ layout: { slots: [{ id: 'col1', control: 'bad' }] } })).toBeNull()
    expect(normalizeBlockAppearance({ layout: { align: 'center', slots: ['x', null] } })).toEqual({
      layout: { align: 'center' },
    })

    const elementsOnly = normalizeBlockAppearance({
      layout: { slots: [{ id: 'col1', control: 'send' }] },
      elements: { 'composer.btn.send': { shape: 'circle', text: { label: '发送' } } },
    })
    expect(elementsOnly!.elements).toEqual({
      'composer.btn.send': { shape: 'circle', text: { label: '发送' } },
    })
    expect(JSON.stringify(elementsOnly!.elements)).not.toContain('col1')
    expect(elementsOnly!.layout).toEqual(fullGrid({ col1: 'send' }))
  })

  it('menus 项布尔 visible/disabled 经 normalizeBlockAppearance 保留且幂等，非布尔丢弃', () => {
    const normalized = normalizeBlockAppearance({
      menus: {
        tools: [{ id: 'a', label: 'A', visible: false, disabled: true }],
        modelMenu: [
          { id: 'b', label: 'B', visible: 'yes', disabled: 1 },
          { id: 'c', label: 'C', visible: true, disabled: false },
        ],
      },
    })
    expect(normalized).toEqual({
      menus: {
        tools: [{ id: 'a', label: 'A', visible: false, disabled: true }],
        modelMenu: [
          { id: 'b', label: 'B' },
          { id: 'c', label: 'C', visible: true, disabled: false },
        ],
      },
    })
    expect(normalizeBlockAppearance(normalized)).toEqual(normalized)
  })
})
