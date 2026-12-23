// D4 节点场合分层测试：geo 对象容器只收 SOP 子网算子，拖错明确报错；旧接口不回归。
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  NODE_CONTEXTS,
  DEFAULT_NODE_CONTEXT,
  contextOfNodeType,
  nodeTypesInContext,
  nodeBelongsToContext,
  registerNodeContext,
  resetNodeContextRegistry,
  validateNodeForContext,
  subnetworkContextOf,
} from './node-context.ts'
import { nodeDefs } from './core-nodes.ts'
import { GEO_CONTAINER_TYPE } from './geo-container-node.ts'

afterEach(() => { resetNodeContextRegistry() })

describe('D4 节点场合分层：枚举与默认归属', () => {
  it('C1 每个内置节点类型都有合法场合，geo 容器属 geo、几何算子属 sop，未知类型回落 global 不崩', () => {
    for (const c of ['geo', 'sop', 'cop', 'obj', 'top', 'global']) expect(NODE_CONTEXTS).toContain(c)
    for (const type of Object.keys(nodeDefs)) {
      const ctx = contextOfNodeType(type)
      expect(NODE_CONTEXTS, type).toContain(ctx)
    }
    expect(contextOfNodeType(GEO_CONTAINER_TYPE)).toBe('geo')
    for (const op of ['合并', '几何源', '分裂', '属性读', '属性原语链']) {
      expect(contextOfNodeType(op), op).toBe('sop')
    }
    expect(contextOfNodeType('决策循环')).toBe('global')
    expect(contextOfNodeType('shell.agent')).toBe('global')
    expect(contextOfNodeType('从未注册过的节点')).toBe(DEFAULT_NODE_CONTEXT)
    expect(contextOfNodeType('')).toBe(DEFAULT_NODE_CONTEXT)
    expect(contextOfNodeType(null as unknown as string)).toBe(DEFAULT_NODE_CONTEXT)
    const sopTypes = nodeTypesInContext('sop')
    expect(sopTypes).toContain('合并')
    expect(sopTypes).toContain('属性读')
    expect(sopTypes).not.toContain(GEO_CONTAINER_TYPE)
    expect(nodeBelongsToContext('合并', 'sop')).toBe(true)
    expect(nodeBelongsToContext('合并', 'geo')).toBe(false)
  })

  it('C2 geo 容器子网只收 SOP 子网算子：合法算子通过，容器自身/全局节点拖入明确报错', () => {
    const inner = subnetworkContextOf(GEO_CONTAINER_TYPE)
    expect(inner).toBe('sop')
    for (const op of ['合并', '几何源', '分裂', '属性读', '属性原语链']) {
      expect(validateNodeForContext(op, inner!)).toMatchObject({ ok: true })
    }
    for (const bad of [GEO_CONTAINER_TYPE, 'shell.agent', '决策循环']) {
      const r = validateNodeForContext(bad, inner!)
      expect(r.ok, bad).toBe(false)
      if (r.ok) continue
      expect(r.error).toContain(bad)
      expect(r.error).toContain('sop')
      expect(r.error).toContain(contextOfNodeType(bad))
    }
    const wrongGlobal = validateNodeForContext('合并', 'geo')
    expect(wrongGlobal.ok).toBe(false)
    if (!wrongGlobal.ok) expect(wrongGlobal.error).toContain('geo')
  })

  it('C3 注册归属唯一：同归幂等、改归报冲突、非法场合/空类型判错', () => {
    const t = 'test.d4.sop.op'
    expect(registerNodeContext(t, 'sop')).toBe('sop')
    expect(contextOfNodeType(t)).toBe('sop')
    expect(nodeBelongsToContext(t, 'sop')).toBe(true)
    expect(nodeTypesInContext('sop')).toContain(t)
    expect(() => registerNodeContext(t, 'sop')).not.toThrow()
    expect(() => registerNodeContext(t, 'global')).toThrowError(/冲突|已属|sop|global/)
    expect(contextOfNodeType(t)).toBe('sop')
    expect(() => registerNodeContext(GEO_CONTAINER_TYPE, 'sop')).toThrow(/冲突|已属/)
    expect(() => registerNodeContext('test.d4.bad', 'nope' as never)).toThrow(/场合非法/)
    expect(() => registerNodeContext('', 'sop')).toThrow()
    resetNodeContextRegistry()
    expect(contextOfNodeType(t)).toBe(DEFAULT_NODE_CONTEXT)
  })

  it('C4 node-registry 接入：def.context 生效，按场合过滤，旧分类/查询接口行为不变', async () => {
    vi.resetModules()
    const sample = {
      name: '示例', display_name: '示例', category: '通用', description: 'x', color: '#4F8CFF',
      input: { required: {}, optional: {} }, output: ['DATA'], output_name: ['OUT'],
      input_port_types: {}, output_port_types: { OUT: 'DATA' }, context: 'cop',
    }
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ 示例: sample }) })))
    try {
      const reg = await import('./node-registry.ts')
      await reg.loadNodeDefs(true)
      expect(reg.getNodeDef(GEO_CONTAINER_TYPE)).toBeTruthy()
      expect(reg.getNodeContext(GEO_CONTAINER_TYPE)).toBe('geo')
      expect(reg.getNodeContext('合并')).toBe('sop')
      expect(reg.getNodeContext('示例')).toBe('cop')
      expect(reg.getNodeContext('不存在类型')).toBe('global')
      const sop = reg.getNodesByContext('sop')
      expect(sop.names).toContain('合并')
      expect(sop.names).toContain('几何源')
      expect(sop.names).not.toContain(GEO_CONTAINER_TYPE)
      expect(sop.defs['合并']).toBeTruthy()
      expect(reg.getNodesByContext('cop').names).toEqual(['示例'])
      const cat = reg.getNodesByCategory()
      const names = Object.values(cat).flatMap((g: any) => g.names as string[])
      expect(names).toContain(GEO_CONTAINER_TYPE)
      expect(names).toContain('示例')
      expect(reg.validateNodeInContext('合并', 'sop')).toMatchObject({ ok: true })
      const bad = reg.validateNodeInContext(GEO_CONTAINER_TYPE, 'sop')
      expect(bad.ok).toBe(false)
      expect(bad.error).toContain(GEO_CONTAINER_TYPE)
      expect(bad.error).toContain('sop')
      expect(bad.error).toContain('geo')
    } finally {
      vi.unstubAllGlobals()
    }
  }, 30000)
})
