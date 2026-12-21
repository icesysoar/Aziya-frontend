// @vitest-environment node
/**
 * C02 参数元数据：hint / group / disablewhen / expression
 *  · disablewhen 只按同节点 widget 判断（别的节点的值不参与本节点禁用）
 *  · 每个属性至少在 2 个节点上使用（node-a / node-b 各带四项）
 *  · meta 不污染控件 props；expression 走 core-expr-eval（禁访问 window/document/process）
 */
import { describe, expect, it } from 'vitest'
import * as planMod from './node-param-plan.ts'
import { isParamDisabled, isParamVisible, planParamRows } from './node-param-plan.ts'

const applyParamExpressions: any = (planMod as any).applyParamExpressions

function nodeA() {
  return {
    name: 'node-a',
    input_order: { required: [], optional: ['mode', 'adv', 'scale', 'out'] },
    input: {
      required: {},
      optional: {
        mode: [['A', 'B'], { widget_type: 'combo', default: 'A', group: '基础', hint: '选择运行模式' }],
        adv: ['INT', { widget_type: 'int', group: '基础', disablewhen: [{ key: 'mode', equals: 'B' }], hint: '高级档数值' }],
        scale: ['FLOAT', { widget_type: 'float', default: 1, group: '高级' }],
        out: ['FLOAT', { widget_type: 'float', group: '高级', expression: 'scale * 2' }],
      },
    },
  }
}

function nodeB() {
  return {
    name: 'node-b',
    input_order: { required: [], optional: ['flag', 'limit', 'out'] },
    input: {
      required: {},
      optional: {
        flag: ['BOOLEAN', { widget_type: 'bool', group: '基础', hint: '打开后限制生效' }],
        limit: ['INT', { widget_type: 'int', group: '基础', disablewhen: [{ key: 'flag', equals: 'false' }] }],
        out: ['FLOAT', { widget_type: 'float', group: '输出', expression: 'ch("node-a/scale") + 1' }],
      },
    },
  }
}

describe('C02 hint：Houdini 原生提示词落到行 help（2 节点使用）', () => {
  it('node-a / node-b 的 hint 都能落到行 help，且 help 优先', () => {
    const a = Object.fromEntries(planParamRows(nodeA(), {}).map((r) => [r.key, r]))
    expect(a.mode.help).toBe('选择运行模式')
    expect(a.adv.help).toBe('高级档数值')
    const b = Object.fromEntries(planParamRows(nodeB(), {}).map((r) => [r.key, r]))
    expect(b.flag.help).toBe('打开后限制生效')
    const withHelp = {
      name: 'node-h', input_order: { required: [], optional: ['x'] },
      input: { required: {}, optional: { x: ['INT', { widget_type: 'int', hint: 'hint 词', help: '正式帮助' }] } },
    }
    expect(planParamRows(withHelp, {})[0].help).toBe('正式帮助')
  })
})

describe('C02 group：参数分组名（2 节点使用）', () => {
  it('node-a 分「基础 / 高级」两组，node-b 分「基础 / 输出」两组', () => {
    const a = Object.fromEntries(planParamRows(nodeA(), {}).map((r) => [r.key, r]))
    expect(a.mode.group).toBe('基础')
    expect(a.adv.group).toBe('基础')
    expect(a.scale.group).toBe('高级')
    expect(a.out.group).toBe('高级')
    const b = Object.fromEntries(planParamRows(nodeB(), { flag: 'true' }).map((r) => [r.key, r]))
    expect(b.flag.group).toBe('基础')
    expect(b.limit.group).toBe('基础')
    expect(b.out.group).toBe('输出')
  })

  it('无 group 的行不带分组；group 不混进控件 props', () => {
    const plain = { name: 'p', input_order: { required: [], optional: ['x'] }, input: { required: {}, optional: { x: ['INT', { widget_type: 'int' }] } } }
    const row = planParamRows(plain, {})[0]
    expect((row as any).group ?? '').toBe('')
    const a = Object.fromEntries(planParamRows(nodeA(), {}).map((r) => [r.key, r]))
    expect('group' in a.mode.props).toBe(false)
    expect('hint' in a.mode.props).toBe(false)
  })
})

describe('C02 disablewhen：只按同节点 widget 判断（2 节点使用）', () => {
  it('node-a：mode=B 时 adv 禁用，mode=A 时可用', () => {
    const rowsB = Object.fromEntries(planParamRows(nodeA(), { mode: 'B' }).map((r) => [r.key, r]))
    expect(rowsB.adv.props.disabled).toBe(true)
    expect(rowsB.mode.props.disabled).toBe(false)
    const rowsA = Object.fromEntries(planParamRows(nodeA(), { mode: 'A' }).map((r) => [r.key, r]))
    expect(rowsA.adv.props.disabled).toBe(false)
  })

  it('node-b：flag=false 时 limit 禁用；同节点规则互不串节点', () => {
    const off = Object.fromEntries(planParamRows(nodeB(), { flag: 'false' }).map((r) => [r.key, r]))
    expect(off.limit.props.disabled).toBe(true)
    const on = Object.fromEntries(planParamRows(nodeB(), { flag: 'true' }).map((r) => [r.key, r]))
    expect(on.limit.props.disabled).toBe(false)
    // node-b 的规则看 flag，不看 node-a 的 mode：只给别的节点参数（mode）不能触发 node-b 的禁用
    expect(isParamDisabled([{ key: 'flag', equals: 'false' }], { mode: 'B' })).toBe(false)
    const crossRows = Object.fromEntries(planParamRows(nodeB(), { mode: 'B' }).map((r) => [r.key, r]))
    expect(crossRows.limit.props.disabled).toBe(false)
  })
})

describe('C02 expression：参数级表达式（2 节点使用，走 core-expr-eval 安全求值）', () => {
  it('node-a：out 的表达式 scale * 2 用同节点 scale 求值', () => {
    const rows = planParamRows(nodeA(), { scale: 3 })
    const out = rows.find((r) => r.key === 'out')!
    expect((out as any).expression).toBe('scale * 2')
    expect(typeof applyParamExpressions).toBe('function')
    const vals = applyParamExpressions(rows, { scale: 3 })
    expect(vals.out).toBe(6)
    expect(vals.scale).toBe(3)
  })

  it('node-b：out 的表达式可用 ch() 跨节点引用；无 resolveChannel 时抛错', () => {
    const rows = planParamRows(nodeB(), { flag: 'true' })
    const vals = applyParamExpressions(rows, { flag: 'true' }, (path: string) => (path === 'node-a/scale' ? 4 : NaN))
    expect(vals.out).toBe(5)
    expect(() => applyParamExpressions(rows, { flag: 'true' })).toThrow()
  })

  it('expression 不混进控件 props；恶意表达式（window/document/process）被拒', () => {
    const rows = planParamRows(nodeA(), { scale: 3 })
    const out = rows.find((r) => r.key === 'out')!
    expect('expression' in out.props).toBe(false)
    const evil = (expr: string) => ({
      name: 'evil', input_order: { required: [], optional: ['x'] },
      input: { required: {}, optional: { x: ['FLOAT', { widget_type: 'float', expression: expr }] } },
    })
    for (const expr of ['window', 'document.cookie', 'process.env', 'Function("return 1")()']) {
      const r = planParamRows(evil(expr), {})
      expect(() => applyParamExpressions(r, {}), expr).toThrow()
    }
  })

  it('表达式循环（out 依赖自身）被拒，不会死循环', () => {
    const self = {
      name: 'self', input_order: { required: [], optional: ['x'] },
      input: { required: {}, optional: { x: ['FLOAT', { widget_type: 'float', expression: 'x + 1' }] } },
    }
    const rows = planParamRows(self, { x: 1 })
    expect(() => applyParamExpressions(rows, { x: 1 })).toThrow()
  })
})

describe('C02 每属性 2 节点使用：node-a / node-b 同时带齐四项', () => {
  it('两个节点上 hint / group / disablewhen / expression 四属性均生效', () => {
    const a = Object.fromEntries(planParamRows(nodeA(), { mode: 'B', scale: 2 }).map((r) => [r.key, r]))
    const b = Object.fromEntries(planParamRows(nodeB(), { flag: 'false' }).map((r) => [r.key, r]))
    expect([a.mode.help, b.flag.help].every(Boolean)).toBe(true)
    expect([a.scale.group, b.out.group].every(Boolean)).toBe(true)
    expect([a.adv.props.disabled, b.limit.props.disabled].every(Boolean)).toBe(true)
    expect([(a.out as any).expression, (b.out as any).expression].every(Boolean)).toBe(true)
  })
})
