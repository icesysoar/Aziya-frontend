// node-multi-connect.test.ts — S7 多选自动接多头验收
import { describe, expect, it } from 'vitest'
import { multiInputAutoConnect, autoConnectSelected, connectSelectedToMulti } from './node-multi-connect.ts'

type E = { id: string; source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }
let seq = 0
const makeEdge = (sourceId: string, targetId: string, targetHandle: string) => ({
  id: 'auto-' + (++seq), source: sourceId, target: targetId, sourceHandle: null, targetHandle,
})

describe('multiInputAutoConnect', () => {
  it('多于 1 个源时按空闲输入口依次补边', () => {
    const out = multiInputAutoConnect(
      ['a', 'b', 'c'], 'merge', ['in1', 'in2', 'in3'], [], makeEdge as any,
    )
    expect(out.map((e) => `${e.source}>${e.targetHandle}`)).toEqual(['a>in1', 'b>in2', 'c>in3'])
  })

  it('跳过已被占用的目标口', () => {
    const existing: E[] = [{ id: 'old', source: 'x', target: 'merge', targetHandle: 'in2' }]
    const out = multiInputAutoConnect(['a', 'b'], 'merge', ['in1', 'in2', 'in3'], existing, makeEdge as any)
    expect(out.slice(1).map((e) => `${e.source}>${e.targetHandle}`)).toEqual(['a>in1', 'b>in3'])
  })

  it('只有 1 个源时返回原表副本', () => {
    const existing: E[] = [{ id: 'old', source: 'x', target: 'm', targetHandle: 'h' }]
    const out = multiInputAutoConnect(['a'], 'm', ['h', 'h2'], existing, makeEdge as any)
    expect(out).toEqual(existing)
    expect(out).not.toBe(existing)
  })

  it('口不够时停止，不叠同口', () => {
    const out = multiInputAutoConnect(['a', 'b', 'c'], 'm', ['in1'], [], makeEdge as any)
    expect(out.filter((e) => e.target === 'm')).toHaveLength(1)
  })

  it('别名 autoConnectSelected / connectSelectedToMulti 同行为', () => {
    const a = autoConnectSelected(['a', 'b'], 'm', ['i1', 'i2'], [], makeEdge as any)
    const b = connectSelectedToMulti(['a', 'b'], 'm', ['i1', 'i2'], [], makeEdge as any)
    expect(a.map((e) => e.targetHandle)).toEqual(['i1', 'i2'])
    expect(b.map((e) => e.targetHandle)).toEqual(['i1', 'i2'])
  })
})
