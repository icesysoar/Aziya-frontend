import { describe, expect, it } from 'vitest'
import { projectNodeInputs } from './node-port-attributes.ts'
import { asCarrier, isDataCarrier, writeAttribute, type DataCarrier } from './core-data-carrier.ts'

function carrierWith(fields: Record<string, unknown>): DataCarrier {
  const c = asCarrier([1, 2])
  if (!c) throw new Error('asCarrier 应能包裹数组')
  for (const [k, v] of Object.entries(fields)) writeAttribute(c, 'point', 0, k, v)
  return c
}

const defs: Record<string, unknown> = {
  up: { port_attributes: { OUT: { speed: 'NUMBER', color: 'STRING' } } },
  down: { input_attributes: { IN: ['speed'] } },
}

function runProjection(inputs: Record<string, unknown>, nodeType = 'down') {
  const nodeMap = new Map<string, { type?: string }>([
    ['up', { type: 'up' }],
    [nodeType, { type: nodeType }],
  ])
  return projectNodeInputs(
    inputs,
    { id: nodeType, type: nodeType, data: { nodeType } },
    [{ id: 'e', source: 'up', target: nodeType, sourceHandle: 'OUT', targetHandle: 'IN' }],
    { nodeMap, getDef: (t) => defs[t] ?? null },
  )
}

describe('载体输入边界（D2 读侧接线：载体整包透传，消费方经 readAttribute 读出）', () => {
  it('下游声明 input_attributes 但上游是载体：载体整包透传，不按字段投影（锁定契约）', () => {
    const c = carrierWith({ speed: 2.5, color: 'red' })
    const r = runProjection({ IN: c })
    expect(r.errors).toEqual([])
    expect(isDataCarrier(r.inputs.IN)).toBe(true)
    expect(r.inputs.IN).toBe(c)
  })

  it('下游无声明：载体整包透传（老行为不变）', () => {
    const c = carrierWith({ speed: 2.5 })
    const r = runProjection({ IN: c }, 'plain')
    expect(r.errors).toEqual([])
    expect(isDataCarrier(r.inputs.IN)).toBe(true)
    expect(r.inputs.IN).toBe(c)
  })

  it('非载体普通对象仍按声明字段投影（既有行为不回归）', () => {
    const r = runProjection({ IN: { speed: 2.5, color: 'red', extra: 1 } })
    expect(r.errors).toEqual([])
    expect(r.inputs.IN).toEqual({ speed: 2.5 })
  })
})
