// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { specOf, consumedOf, projectAttributes, projectNodeInputs } from './node-port-attributes.ts'
import { validateNodeDef } from './node-def-schema.ts'

describe('A 片：读声明（旧节点无声明 = null）', () => {
  it('port_attributes / input_attributes 按端口读出，缺失返回 null', () => {
    const def = {
      port_attributes: { OUT: { color: 'STRING', speed: 'NUMBER' } },
      input_attributes: { IN: ['color'] },
    }
    expect(specOf(def, 'OUT')).toEqual({ color: 'STRING', speed: 'NUMBER' })
    expect(specOf(def, 'IN')).toBe(null)
    expect(consumedOf(def, 'IN')).toEqual(['color'])
    expect(consumedOf(def, 'OUT')).toBe(null)
  })

  it('旧节点没有这两个字段 → 全 null（行为不变的开关）', () => {
    expect(specOf({ name: 'legacy' }, 'OUT')).toBe(null)
    expect(consumedOf({ name: 'legacy' }, 'IN')).toBe(null)
    expect(specOf(null, 'OUT')).toBe(null)
  })
})

describe('B 片：按名取字段', () => {
  const spec = { color: 'STRING', speed: 'NUMBER' }

  it('只保留消费的字段，其余整包丢掉', () => {
    const r = projectAttributes({ color: 'red', speed: 1, extra: 'x' }, spec, ['color'], { port: 'IN', upstreamPort: 'OUT' })
    expect(r.error).toBeUndefined()
    expect(r.value).toEqual({ color: 'red' })
  })

  it('没声明消费（consumed=null）→ 整包原样返回', () => {
    const v = { color: 'red', speed: 1 }
    expect(projectAttributes(v, spec, null, { port: 'IN' }).value).toBe(v)
  })

  it('上游没声明 spec → 整包原样返回（旧节点互操作）', () => {
    const v = { color: 'red' }
    expect(projectAttributes(v, null, ['color'], { port: 'IN' }).value).toBe(v)
  })
})

describe('C 片：人话报错指到端口与字段', () => {
  const spec = { color: 'STRING', speed: 'NUMBER' }

  it('字段名写错：报出不存在的字段与上游可用字段', () => {
    const r = projectAttributes({ color: 'red' }, spec, ['colour'], { port: 'IN', upstreamPort: 'OUT' })
    expect(r.error).toBeTruthy()
    expect(r.error).toContain('IN')
    expect(r.error).toContain('colour')
    expect(r.error).toContain('color')
  })

  it('类型对不上：报出端口、字段、声明类型、实际类型', () => {
    const r = projectAttributes({ color: 123 }, spec, ['color'], { port: 'IN', upstreamPort: 'OUT' })
    expect(r.error).toBeTruthy()
    expect(r.error).toContain('IN')
    expect(r.error).toContain('color')
    expect(r.error).toContain('STRING')
    expect(r.error).toContain('number')
  })

  it('消费的字段在上游值里缺失 → 报出缺哪个', () => {
    const r = projectAttributes({ speed: 1 }, spec, ['color'], { port: 'IN', upstreamPort: 'OUT' })
    expect(r.error).toContain('color')
  })

  it('值不是字段对象（标量/数组）而下游声明了消费 → 报错而不是崩', () => {
    expect(projectAttributes('red', spec, ['color'], { port: 'IN' }).error).toContain('IN')
    expect(projectAttributes([1, 2], spec, ['color'], { port: 'IN' }).error).toContain('对象')
  })
})

describe('D 片：类型口径', () => {
  it('常见别名归一：INT/FLOAT 都是 number，BOOL 是 boolean，DATA 不校验', () => {
    const s = { a: 'INT', b: 'FLOAT', c: 'BOOL', d: 'DATA' }
    const r = projectAttributes({ a: 1, b: 2.5, c: true, d: 'anything' }, s, ['a', 'b', 'c', 'd'], { port: 'IN' })
    expect(r.error).toBeUndefined()
    expect(r.value).toEqual({ a: 1, b: 2.5, c: true, d: 'anything' })
  })
})

// 两个节点最小链路：上游声明 color+speed，下游只消费 color
const upDef = { name: 'up', port_attributes: { OUT: { color: 'STRING', speed: 'NUMBER' } } }
const downDef = { name: 'down', input_attributes: { IN: ['color'] } }
const nodeMap = new Map<string, any>([
  ['a', { id: 'a', type: 'up', data: { nodeType: 'up' } }],
  ['b', { id: 'b', type: 'down', data: { nodeType: 'down' } }],
])
const defs: Record<string, unknown> = { up: upDef, down: downDef }
const ctx = { nodeMap, getDef: (t: string) => defs[t] ?? null }
const edgeAB = [{ id: 'a->b', source: 'a', target: 'b', sourceHandle: 'OUT', targetHandle: 'IN' }]

describe('E 片：两个节点最小链路', () => {
  it('下游只拿到 color，speed 被投影掉；缓存指纹只看消费字段', () => {
    const r = projectNodeInputs({ IN: { color: 'red', speed: 1 } }, nodeMap.get('b'), edgeAB, ctx)
    expect(r.errors).toEqual([])
    expect(r.inputs.IN).toEqual({ color: 'red' })
  })

  it('改了没消费的 speed 不影响投影结果 ⇒ 缓存键命中', () => {
    const r1 = projectNodeInputs({ IN: { color: 'red', speed: 1 } }, nodeMap.get('b'), edgeAB, ctx)
    const r2 = projectNodeInputs({ IN: { color: 'red', speed: 999 } }, nodeMap.get('b'), edgeAB, ctx)
    expect(r1.inputs).toEqual(r2.inputs)
  })

  it('旧节点（无 input_attributes）经过投影原样返回', () => {
    const legacyDefs: Record<string, unknown> = { up: upDef, down: { name: 'down' } }
    const legacyCtx = { nodeMap, getDef: (t: string) => legacyDefs[t] ?? null }
    const r = projectNodeInputs({ IN: { color: 'red', speed: 1 } }, nodeMap.get('b'), edgeAB, legacyCtx)
    expect(r.inputs.IN).toEqual({ color: 'red', speed: 1 })
    expect(r.errors).toEqual([])
  })

  it('链路里字段写错 → 错误指到端口 IN 与上游端口 OUT', () => {
    const wrongDefs: Record<string, unknown> = { up: upDef, down: { name: 'down', input_attributes: { IN: ['colour'] } } }
    const wrongCtx = { nodeMap, getDef: (t: string) => wrongDefs[t] ?? null }
    const r = projectNodeInputs({ IN: { color: 'red' } }, nodeMap.get('b'), edgeAB, wrongCtx)
    expect(r.errors.length).toBe(1)
    expect(r.errors[0]).toContain('IN')
    expect(r.errors[0]).toContain('OUT')
  })
})

describe('G 片：三段 handle（type:端口名:类型）解析', () => {
  const typedEdges = [{ id: 'a->b', source: 'a', target: 'b', sourceHandle: 'type:OUT:DATA', targetHandle: 'type:IN:JSON' }]

  it('三段 handle 也能命中声明并按字段投影（不静默跳过）', () => {
    const r = projectNodeInputs({ IN: { color: 'red', speed: 1 } }, nodeMap.get('b'), typedEdges, ctx)
    expect(r.errors).toEqual([])
    expect(r.inputs.IN).toEqual({ color: 'red' })
  })

  it('三段 handle 的错误信息报端口名（IN/OUT）而不是整串 handle', () => {
    const wrongDefs: Record<string, unknown> = { up: upDef, down: { name: 'down', input_attributes: { IN: ['colour'] } } }
    const wrongCtx = { nodeMap, getDef: (t: string) => wrongDefs[t] ?? null }
    const r = projectNodeInputs({ IN: { color: 'red' } }, nodeMap.get('b'), typedEdges, wrongCtx)
    expect(r.errors.length).toBe(1)
    expect(r.errors[0]).toContain('端口 IN')
    expect(r.errors[0]).toContain('上游端口 OUT')
  })
})

describe('F 片：schema 登记与形状校验', () => {
  const base = { name: 'x', display_name: 'X', category: 'c', description: 'd', color: '#123456' }
  it('合法声明通过校验', () => {
    const r = validateNodeDef({ ...base, port_attributes: { OUT: { color: 'STRING' } }, input_attributes: { IN: ['color'] } })
    expect(r.errors).toEqual([])
  })
  it('形状错报人话', () => {
    const r = validateNodeDef({ ...base, port_attributes: { OUT: { color: 1 } }, input_attributes: { IN: 'color' } })
    expect(r.errors.some((e: string) => e.includes('port_attributes'))).toBe(true)
    expect(r.errors.some((e: string) => e.includes('input_attributes'))).toBe(true)
  })
})
