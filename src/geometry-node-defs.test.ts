/**
 * 几何节点定义验收（票 02 def 部分 · D4 已确认）
 * 只测定义声明，不测执行器/画布。一手依据：Houdini Sop/merge 多输入 + 几何源对应物。
 */
import { describe, expect, it } from 'vitest'
import { nodeDefs, MERGE_MAX_INPUTS } from './core-nodes.ts'
import { validateNodeDef } from './node-def-schema.ts'

const SOURCE = nodeDefs['几何源'] as Record<string, any> | undefined
const MERGE = nodeDefs['合并'] as Record<string, any>

describe('几何源节点定义 (N1)', () => {
  it('N1a 几何源节点已登记', () => {
    expect(SOURCE).toBeDefined()
  })

  it('N1b 无数据输入口（source 节点只收参数，不收上游几何）', () => {
    expect(SOURCE?.input?.required ?? {}).toEqual({})
    const opt = SOURCE?.input?.optional ?? {}
    for (const key of Object.keys(opt)) {
      expect(opt[key][1].widget_type).not.toBe('none')
    }
  })

  it('N1c 参数：点坐标 + 面索引，均为可编辑 widget', () => {
    const opt = SOURCE?.input?.optional ?? {}
    expect(opt.points).toBeDefined()
    expect(opt.faces).toBeDefined()
    expect(opt.points[1].widget_type).not.toBe('none')
    expect(opt.faces[1].widget_type).not.toBe('none')
  })

  it('N1d 单输出 GEO，端口类型 DATA（内核 isGeometry 区分几何/旧值）', () => {
    expect(SOURCE?.output_name).toEqual(['GEO'])
    expect(SOURCE?.output_port_types?.GEO).toBe('DATA')
    expect(SOURCE?.zones?.GEO).toBe('bottom')
  })

  it('N1e 定义 schema 合法（color 可缺，按壳色兜底先例）', () => {
    const r = validateNodeDef({ ...SOURCE, color: '#4F8CFF' })
    expect(r.valid).toBe(true)
  })
})

describe('合并节点几何语义定义 (N2)', () => {
  it('N2a 保持单 multi-input 口（D4 已确认：不造 11 个独立口）', () => {
    expect(MERGE.input.optional).toEqual({ IN: ['DATA', { widget_type: 'none' }] })
    expect(MERGE.port_cardinality).toEqual({ IN: 'multiple' })
  })

  it('N2b 上限常量单一真源', () => {
    expect(MERGE.max_inputs).toBe(MERGE_MAX_INPUTS)
    expect(MERGE_MAX_INPUTS).toBe(9999)
  })

  it('N2c 几何语义声明存在（区分 point/primitive/detail 三级）', () => {
    expect(MERGE.merge_semantics).toBe('houdini-sop-merge')
    expect(MERGE.geometry_attributes).toEqual(['point', 'primitive', 'detail'])
  })

  it('N2d description 写明 multi-input 白框与几何合并', () => {
    expect(MERGE.description).toMatch(/几何/)
    expect(MERGE.description).toMatch(/顺序/)
  })
})
