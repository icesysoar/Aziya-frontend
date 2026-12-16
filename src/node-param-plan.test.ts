// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { planParamRows, isParamVisible } from './node-param-plan.ts'

// 合成 def：壳不硬编码业务节点，试点定义只在测试里给（符合宪法）
function defOf(overrides: any = {}) {
  return {
    name: 'trial',
    input_order: { required: ['mode'], optional: ['seed', 'note', 'adv'] },
    input: {
      required: { mode: [['A', 'B'], { widget_type: 'COMBO', label: '运行模式', help: '选 A 才显示高级项' }] },
      optional: {
        seed: ['INT', { widget_type: 'INT', default: 1 }],
        note: ['STRING', { widget_type: 'STRING' }],
        adv: ['INT', { widget_type: 'INT', showWhen: [{ key: 'mode', equals: 'A' }] }],
      },
    },
    ...overrides,
  }
}

describe('A 片：顺序与控件种类', () => {
  it('行顺序 = input_order（required 在前，optional 在后），跳过下划线开头的口', () => {
    const rows = planParamRows(defOf({ input_order: { required: ['_hidden', 'mode'], optional: ['seed', 'note'] } }), {})
    expect(rows.map((r) => r.key)).toEqual(['mode', 'seed', 'note'])
  })

  it('控件种类来自 meta.widget_type，逐字交给 core-registry 归一', () => {
    const rows = planParamRows(defOf(), {})
    const by = Object.fromEntries(rows.map((r) => [r.key, r]))
    expect(by.mode.controlKind).toBe('select')
    expect(by.seed.controlKind).toBe('number')
    expect(by.note.controlKind).toBe('text')
  })

  it('选项数组形状（无 widget_type）也能定控件', () => {
    const rows = planParamRows(defOf({
      input: { required: {}, optional: { pick: [['x', 'y']] } },
      input_order: { required: [], optional: ['pick'] },
    }), {})
    expect(rows[0].controlKind).toBe('select')
    expect(rows[0].props.options).toEqual(['x', 'y'])
  })
})

describe('B 片：label / help / 条件隐藏', () => {
  it('label/help 从 meta 读，缺字段回落 name / 空帮助', () => {
    const rows = planParamRows(defOf(), { mode: 'A' })
    const by = Object.fromEntries(rows.map((r) => [r.key, r]))
    expect(by.mode.label).toBe('运行模式')
    expect(by.mode.help).toBe('选 A 才显示高级项')
    expect(by.seed.label).toBe('seed')
    expect(by.seed.help).toBe('')
  })

  it('条件隐藏：showWhen 命中才显示，多条件 AND', () => {
    const rows = planParamRows(defOf(), { mode: 'A' })
    const by = Object.fromEntries(rows.map((r) => [r.key, r]))
    expect(by.adv.visible).toBe(true)
    const rows2 = planParamRows(defOf(), { mode: 'B' })
    expect(Object.fromEntries(rows2.map((r) => [r.key, r])).adv.visible).toBe(false)
    // 多条件：两条都中才显示
    const multi = defOf({
      input: { required: {}, optional: { adv: ['INT', { widget_type: 'INT', showWhen: [{ key: 'mode', equals: 'A' }, { key: 'seed', equals: 7 }] }] } },
      input_order: { required: [], optional: ['adv'] },
    })
    expect(planParamRows(multi, { mode: 'A', seed: 7 })[0].visible).toBe(true)
    expect(planParamRows(multi, { mode: 'A', seed: 1 })[0].visible).toBe(false)
  })

  it('isParamVisible 单独可用：无规则恒显示，等值用严格相等', () => {
    expect(isParamVisible(undefined, {})).toBe(true)
    expect(isParamVisible({ key: 'x', equals: 0 }, { x: 0 })).toBe(true)
    expect(isParamVisible({ key: 'x', equals: 0 }, { x: '0' })).toBe(false)
  })
})

describe('C 片：meta 不污染控件 props', () => {
  it('label/help/showWhen 不混进控件 props，label 只作数字控件的契约一格', () => {
    const d = defOf()
    d.input.optional.adv = ['INT', { widget_type: 'INT', label: '高级档', help: '帮助文字', showWhen: [{ key: 'mode', equals: 'A' }] }]
    const rows = planParamRows(d, { mode: 'A' })
    const adv = rows.find((r) => r.key === 'adv')!
    expect(adv.label).toBe('高级档')
    expect(adv.help).toBe('帮助文字')
    expect('help' in adv.props).toBe(false)
    expect('showWhen' in adv.props).toBe(false)
    // number 型的 label 是控件契约里合法的一格，取显示名字符串（不是 meta 对象）
    expect(adv.props.label).toBe('高级档')
    // select 型不吃 label —— meta 的 label 只走行上的 <label>，不混进控件
    const mode = rows.find((r) => r.key === 'mode')!
    expect('label' in mode.props).toBe(false)
  })

  it('缺 def / 缺 input_order / 空 input 不抛错', () => {
    expect(planParamRows(null, {})).toEqual([])
    expect(planParamRows({}, {})).toEqual([])
    expect(planParamRows({ input_order: { required: ['x'] } }, {})).toEqual([])
  })

  it('行带着面板要用的全部字段（label/help/visible/controlKind/props），且 key 与 name 同源', () => {
    const row = planParamRows(defOf(), { mode: 'A' })[0]
    expect(Object.keys(row).sort()).toEqual(
      ['controlKind', 'help', 'key', 'label', 'props', 'required', 'tempComponent', 'visible', 'widget'].sort())
    expect(row.key).toBe('mode')
    expect(typeof row.props).toBe('object')
  })
})
