// @vitest-environment jsdom
/**
 * C01 参数补齐：expression / color4 / button / separator / directory 五类型
 * —— 词表收词、分派到控件、传参形状、组件真交互、expression 安全求值（沿用 core-expr-eval，禁 window/document/process）、
 *    10 个老节点参数规划不回归。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import fs from 'node:fs'
import path from 'node:path'
import {
  UI_TYPE_IDS, UI_TYPES, controlOf, controlProps, planForKind, planWidgetControl, uiTypeOf,
} from './core-registry.ts'
import { planParamRows } from './node-param-plan.ts'
import { nodeDefs as coreNodeDefs } from './core-nodes.ts'

const NEW_TYPES = ['expression', 'color4', 'button', 'separator', 'directory'] as const

describe('C01 词表：5 个新参数类型收词与别名归一', () => {
  it('UI_TYPE_IDS 收下五型，别名落到各自型', () => {
    for (const id of NEW_TYPES) {
      expect(UI_TYPE_IDS).toContain(id)
      expect(uiTypeOf(id)).toBe(id)
    }
    expect(uiTypeOf('expr')).toBe('expression')
    expect(uiTypeOf('rgba')).toBe('color4')
    expect(uiTypeOf('divider')).toBe('separator')
    expect(uiTypeOf('dir')).toBe('directory')
  })

  it('注册表登记五型：组件、锁、属性契约齐', () => {
    for (const id of NEW_TYPES) {
      const spec = (UI_TYPES as any)[id]
      expect(spec, id).toBeTruthy()
      expect(spec.component).toBeTruthy()
      expect(spec.lock).toBeTruthy()
      expect(Array.isArray(spec.props)).toBe(true)
      expect(typeof controlOf(id)).toBe('object')
    }
    expect(UI_TYPES.expression.props).toContain('modelValue')
    expect(UI_TYPES.color4.props).toContain('fallback')
    expect(UI_TYPES.button.props).toContain('label')
    expect(UI_TYPES.separator.props).toContain('label')
    expect(UI_TYPES.directory.props).toContain('title')
  })
})

describe('C01 分派与传参：planWidgetControl / controlProps', () => {
  it('五个参数词都落到对应控件型', () => {
    expect(planForKind('expression')?.type).toBe('expression')
    expect(planForKind('color4')?.type).toBe('color4')
    expect(planForKind('button')?.type).toBe('button')
    expect(planForKind('separator')?.type).toBe('separator')
    expect(planForKind('directory')?.type).toBe('directory')
    expect(planWidgetControl('STRING', { widget_type: 'expression' })?.type).toBe('expression')
    expect(planWidgetControl('STRING', { widget_type: 'color4' })?.type).toBe('color4')
    expect(planWidgetControl('STRING', { widget_type: 'button' })?.type).toBe('button')
    expect(planWidgetControl('STRING', { widget_type: 'separator' })?.type).toBe('separator')
    expect(planWidgetControl('STRING', { widget_type: 'directory' })?.type).toBe('directory')
  })

  it('color4 传 fallback；button 传 label/action；separator 传 text/分组名；directory 传 title', () => {
    const p4 = controlProps(planForKind('color4', { fallback: '#11223380' })!, { value: '#ff000080', fallback: '#11223380' })
    expect(p4.fallback).toBe('#11223380')
    expect(p4.modelValue).toBe('#ff000080')

    const pb = controlProps(planForKind('button', { action: 'run' })!, { value: '', label: '执行' })
    expect(pb.label).toBe('执行')
    expect(pb.action).toBe('run')

    const ps = controlProps(planForKind('separator', { text: '高级选项' })!, { value: '', label: '高级选项' })
    expect(ps.label).toBe('高级选项')

    const pd = controlProps(planForKind('directory', { title: '选输出目录' })!, { value: '/tmp/out' })
    expect(pd.title).toBe('选输出目录')
    expect(pd.modelValue).toBe('/tmp/out')

    const pe = controlProps(planForKind('expression', { placeholder: 'a + 1' })!, { value: 'a+1' })
    expect(pe.modelValue).toBe('a+1')
    expect(pe.placeholder).toBe('a + 1')
  })
})

describe('C01 参数规划：planParamRows 认得五型且不污染 props', () => {
  const def = {
    name: 'c01',
    input_order: { required: ['amount'], optional: ['tint', 'pick', 'expr', 'go', 'sep'] },
    input: {
      required: { amount: ['FLOAT', { widget_type: 'float' }] },
      optional: {
        tint: ['STRING', { widget_type: 'color4', fallback: '#000000ff', label: '主色' }],
        pick: ['STRING', { widget_type: 'directory', title: '选目录' }],
        expr: ['STRING', { widget_type: 'expression', placeholder: 'amount * 2' }],
        go: ['STRING', { widget_type: 'button', action: 'run', label: '执行' }],
        sep: ['STRING', { widget_type: 'separator', text: '高级设置' }],
      },
    },
  }

  it('五行按 input_order 规划出对应 controlKind 与 props', () => {
    const rows = planParamRows(def, { amount: 2 })
    expect(rows.map((r) => r.key)).toEqual(['amount', 'tint', 'pick', 'expr', 'go', 'sep'])
    const by = Object.fromEntries(rows.map((r) => [r.key, r]))
    expect(by.amount.controlKind).toBe('number')
    expect(by.tint.controlKind).toBe('color4')
    expect(by.tint.label).toBe('主色')
    expect(by.pick.controlKind).toBe('directory')
    expect(by.expr.controlKind).toBe('expression')
    expect(by.go.controlKind).toBe('button')
    expect(by.sep.controlKind).toBe('separator')
    expect(by.sep.props.label).toBe('高级设置')
    // meta 不上控件 props（showWhen/help 那类规矩同样适用于新五型）
    expect('widget_type' in by.tint.props).toBe(false)
    expect('widget_type' in by.sep.props).toBe(false)
  })
})

describe('C01 expression：沿用 core-expr-eval，禁访问 window/document/process', () => {
  it('数值表达式与通道表达式照旧可求值', async () => {
    const mod: any = await import('./core-expr-eval.ts')
    expect(typeof mod.evalParamExpression).toBe('function')
    expect(mod.evalParamExpression('a * 2 + 1', { a: 3 })).toBe(7)
    expect(mod.evalParamExpression("ch('merge/count') * 2", {}, (p: string) => (p === 'merge/count' ? 4 : NaN))).toBe(8)
  })

  it('window / document / process 等宿主对象一律拒绝', async () => {
    const mod: any = await import('./core-expr-eval.ts')
    const ev = mod.evalParamExpression
    for (const bad of ['window', 'document', 'process', 'globalThis', 'self', 'require', 'module', 'exports', '__dirname', 'eval', 'Function', 'constructor']) {
      expect(() => ev(bad, { a: 1 }), bad).toThrow()
    }
    expect(() => ev('window', {})).toThrow(/禁止访问/)
    expect(() => ev('document', {})).toThrow(/禁止访问/)
    expect(() => ev('process', {})).toThrow(/禁止访问/)
    for (const bad of ['window.location', 'document.cookie', 'process.env', 'window.alert(1)', 'process.exit(1)', 'document.querySelector("body")', 'Function("return 1")()', 'constructor.constructor("return process")()', 'this']) {
      expect(() => ev(bad, { a: 1 }), bad).toThrow()
    }
  })

  it('表达式求值只读传入变量表：未声明标识符不落到全局', async () => {
    const mod: any = await import('./core-expr-eval.ts')
    // 未提供 vars 里没有 foo：走默认 0，而不是去摸 globalThis.foo
    expect(mod.evalParamExpression('foo + 1', {})).toBe(1)
    expect(mod.evalParamExpression('foo + 1', { foo: 41 })).toBe(42)
  })
})

describe('C01 控件本体：五型组件真交互', () => {
  const origElectron = (window as any).electron
  afterEach(() => { (window as any).electron = origElectron })

  it('color4：RGBA 四通道，输出 #RRGGBBAA 规范 8 位十六进制', async () => {
    const mod: any = await import('./node-color4-picker.ts')
    expect(typeof mod.parseColor4).toBe('function')
    expect(typeof mod.formatColor4).toBe('function')
    expect(mod.parseColor4('#11223380')).toEqual({ r: 17, g: 34, b: 51, a: 128 / 255 })
    expect(mod.formatColor4({ r: 17, g: 34, b: 51, a: 128 / 255 })).toBe('#11223380')

    const w = mount(mod.AnColor4, { props: { modelValue: '#ff000080' } })
    const color = w.find('input[type="color"]')
    const alpha = w.find('input[type="number"]')
    expect(color.exists()).toBe(true)
    expect(alpha.exists()).toBe(true)
    expect((color.element as HTMLInputElement).value).toBe('#ff0000')
    await alpha.setValue('0.25')
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['#ff000040'])
    await color.setValue('#00ff00')
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['#00ff0080'])
    w.unmount()
  })

  it('button：壳标准按钮族，点击发 click，禁用不触发', async () => {
    const mod: any = await import('./node-button.ts')
    const w = mount(mod.AnButton, { props: { label: '执行', action: 'run' } })
    const btn = w.find('button')
    expect(btn.exists()).toBe(true)
    expect(btn.classes()).toContain('azb__btn')
    expect(btn.text()).toContain('执行')
    await btn.trigger('click')
    expect(w.emitted('click')?.length).toBe(1)
    expect(w.emitted('click')?.[0]?.[0]).toMatchObject({ action: 'run' })
    w.unmount()

    const wd = mount(mod.AnButton, { props: { label: '执行', disabled: true } })
    await wd.find('button').trigger('click')
    expect(wd.emitted('click')).toBeFalsy()
    wd.unmount()
  })

  it('separator：分组分隔线（role=separator），带分组名', async () => {
    const mod: any = await import('./node-separator.ts')
    const w = mount(mod.AnSeparator, { props: { label: '高级设置' } })
    const el = w.find('[role="separator"]')
    expect(el.exists()).toBe(true)
    expect(el.classes()).toContain('alpha-widget--separator')
    expect(el.text()).toContain('高级设置')
    w.unmount()
  })

  it('directory：走 electron.pickDirectory 选目录，值=绝对路径', async () => {
    const mod: any = await import('./core-directory-picker.ts')
    ;(window as any).electron = { pickDirectory: async () => '/data/projects' }
    const w = mount(mod.AnDirectory, { props: { modelValue: '', title: '选工作目录' } })
    const btn = w.find('button')
    expect(btn.classes()).toContain('azb__btn')
    expect(btn.text()).toContain('选择目录')
    await btn.trigger('click')
    await new Promise((r) => setTimeout(r, 0))
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['/data/projects'])
    w.unmount()

    const w2 = mount(mod.AnDirectory, { props: { modelValue: '/already/here' } })
    expect(w2.text()).toContain('/already/here')
    w2.unmount()
  })

  it('expression：表达式输入框，值原样双向绑定', async () => {
    const mod: any = await import('./node-expression.ts')
    const w = mount(mod.AnExpression, { props: { modelValue: 'a + 1', placeholder: 'a * 2' } })
    const input = w.find('input')
    expect(input.exists()).toBe(true)
    expect(input.classes()).toContain('alpha-widget--expression')
    expect((input.element as HTMLInputElement).value).toBe('a + 1')
    expect((input.element as HTMLInputElement).placeholder).toBe('a * 2')
    await input.setValue('b * 3')
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['b * 3'])
    w.unmount()
  })
})

describe('C01 10 个老节点参数规划不回归', () => {
  function readJson(rel: string): any {
    return JSON.parse(fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'))
  }
  const legacy = [
    ...['合并', '几何源', '分裂', '循环'].map((k) => ({ name: `core:${k}`, def: (coreNodeDefs as any)[k] })),
    { name: 'pkg:common/seed', def: readJson('node-packages/common/node.json') },
    { name: 'pkg:llm-call', def: readJson('node-packages/llm/nodes/llm-call/node.json') },
    {
      name: 'legacy:text/toggle/color/file',
      def: {
        name: 'legacy-a', input_order: { required: [], optional: ['note', 'flag', 'tint', 'path'] },
        input: { required: {}, optional: {
          note: ['STRING', { widget_type: 'STRING' }], flag: ['BOOLEAN', { widget_type: 'BOOLEAN' }],
          tint: ['STRING', { widget_type: 'color' }], path: ['STRING', { widget_type: 'file' }],
        } },
      },
    },
    {
      name: 'legacy:options-array/textarea',
      def: {
        name: 'legacy-b', input_order: { required: [], optional: ['pick', 'prompt'] },
        input: { required: {}, optional: {
          pick: [['a', 'b'], { widget_type: 'combo' }], prompt: ['STRING', { widget_type: 'textarea', rows: 4 }],
        } },
      },
    },
    {
      name: 'legacy:int/float/slider',
      def: {
        name: 'legacy-c', input_order: { required: [], optional: ['n', 'f', 'sl'] },
        input: { required: {}, optional: {
          n: ['INT', { widget_type: 'int', min: 0, max: 10 }], f: ['FLOAT', { widget_type: 'float', min: 0, max: 1, step: 0.1 }],
          sl: ['FLOAT', { widget_type: 'slider' }],
        } },
      },
    },
    {
      name: 'legacy:string-none-port',
      def: {
        name: 'legacy-d', input_order: { required: [], optional: ['IN', 'label'] },
        input: { required: {}, optional: {
          IN: ['DATA', { widget_type: 'none' }], label: ['STRING', { widget_type: 'string', default: 'x' }],
        } },
      },
    },
  ]

  const EXPECTED: Record<string, Array<[string, string | null]>> = {
    'core:合并': [['IN', null]],
    'core:几何源': [['points', 'text'], ['faces', 'text']],
    'core:分裂': [['IN', null]],
    'core:循环': [['IN', null], ['count', 'number']],
    'pkg:common/seed': [['seed', 'number'], ['control', 'select']],
    'pkg:llm-call': [
      ['user_prompt', 'textarea'], ['system_prompt', 'textarea'], ['model', 'text'],
      ['role', 'select'], ['temperature', 'number'], ['max_tokens', 'number'], ['messages', null],
    ],
    'legacy:text/toggle/color/file': [['note', 'text'], ['flag', 'toggle'], ['tint', 'color'], ['path', 'file']],
    'legacy:options-array/textarea': [['pick', 'select'], ['prompt', 'textarea']],
    'legacy:int/float/slider': [['n', 'number'], ['f', 'number'], ['sl', 'number']],
    'legacy:string-none-port': [['IN', null], ['label', 'text']],
  }

  it('10 个老节点：行顺序与控件类型逐项不变，旧控件仍能从注册表取到', () => {
    expect(legacy.length).toBe(10)
    for (const { name, def } of legacy) {
      const rows = planParamRows(def, {})
      expect(rows.map((r) => [r.key, r.controlKind]), name).toEqual(EXPECTED[name])
      for (const r of rows) {
        if (r.controlKind) expect(typeof controlOf(r.controlKind as any), `${name}/${r.key}`).toBe('object')
      }
    }
  })
})
