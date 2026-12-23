// @ts-nocheck
// C1 · 单节点多原语链数据规格：归一化 / 校验 / 顺序 / 端口拓扑不变
import { describe, expect, it } from 'vitest'
import {
  NODE_EXECUTORS,
  PIPELINE_EXECUTION_SEMANTICS,
  PIPELINE_MAX_STEPS,
  PIPELINE_PRIMITIVES,
  PRIMITIVE_CHAIN_SPEC_VERSION,
  parsePipelineSpec,
  pipelineOrder,
  pipelineSteps,
  validatePipelineSpec,
} from './node-executors.ts'
import { nodeDefs } from './core-nodes.ts'
import { ATTRIBUTE_LEVELS, ATTRIBUTE_TYPES, isDataCarrier, readAttribute } from './core-data-carrier.ts'

const SAMPLE = [
  { op: 'set', params: { level: 'point', name: 'Cd', value: [1, 0, 0], type: 'vector' } },
  { op: 'create', params: { level: 'vertex', targetLevel: 'point', name: 'Cd' } },
  { op: 'rename', params: { name: 'Cd', to: 'color' } },
]

describe('C1 · 原语链规格版本与归一化', () => {
  it('N1 版本标记与原语词表就绪', () => {
    expect(PRIMITIVE_CHAIN_SPEC_VERSION).toBe(1)
    expect(PIPELINE_MAX_STEPS).toBeGreaterThanOrEqual(16)
    expect(PIPELINE_PRIMITIVES).toContain('set')
    expect(Array.isArray(PIPELINE_PRIMITIVES)).toBe(true)
    expect(new Set(PIPELINE_PRIMITIVES).size).toBe(PIPELINE_PRIMITIVES.length)
  })

  it('N2 有序参数列表与 widgets.pipeline 数组/JSON 字符串归一化一致', () => {
    const widgetObj = { pipeline: SAMPLE }
    const fromObj = parsePipelineSpec(widgetObj)
    const fromArray = parsePipelineSpec(SAMPLE)
    const fromJson = parsePipelineSpec(JSON.stringify(SAMPLE))
    expect(fromObj).toEqual(SAMPLE)
    expect(fromArray).toEqual(SAMPLE)
    expect(fromJson).toEqual(SAMPLE)
    expect(fromObj).not.toBe(SAMPLE)
    expect(fromObj[0]).not.toBe(SAMPLE[0])
    expect(SAMPLE[0].params).toEqual({ level: 'point', name: 'Cd', value: [1, 0, 0], type: 'vector' })
  })

  it('N3 widgets.pipeline 逗号/换行字符串与缺省 params 归一化', () => {
    expect(parsePipelineSpec({ pipeline: 'set, create\nrename' })).toEqual([
      { op: 'set', params: {} },
      { op: 'create', params: {} },
      { op: 'rename', params: {} },
    ])
    expect(parsePipelineSpec('set')).toEqual([{ op: 'set', params: {} }])
  })

  it('N4 空值/非法 JSON 回落空链，不抛异常', () => {
    expect(parsePipelineSpec(undefined)).toEqual([])
    expect(parsePipelineSpec(null)).toEqual([])
    expect(parsePipelineSpec('')).toEqual([])
    expect(parsePipelineSpec('{{{')).toEqual([])
    expect(parsePipelineSpec({ pipeline: '' })).toEqual([])
  })
})

describe('C1 · 校验与原语序号定位', () => {
  it('V1 合法链与空链通过校验，level/type 取值来自载体闭表', () => {
    expect(validatePipelineSpec([])).toEqual({ ok: true, errors: [] })
    expect(validatePipelineSpec(SAMPLE)).toEqual({ ok: true, errors: [] })
    for (const level of ATTRIBUTE_LEVELS) {
      expect(validatePipelineSpec([{ op: 'set', params: { level } }]).ok).toBe(true)
    }
    for (const type of ATTRIBUTE_TYPES) {
      expect(validatePipelineSpec([{ op: 'cast', params: { type } }]).ok).toBe(true)
    }
  })

  it('V2 空名 / 未知原语名 / 非对象 params 均报出 1 起原语序号', () => {
    const r = validatePipelineSpec([
      { op: 'set', params: {} },
      { op: '  ', params: {} },
      { op: 'teleport', params: {} },
      { op: 'create', params: 'bad' },
      { op: 'rename', params: [1, 2] },
      { op: 'delete', params: null },
    ])
    expect(r.ok).toBe(false)
    expect(r.errors.some((e) => e.includes('#2') && e.includes('空'))).toBe(true)
    expect(r.errors.some((e) => e.includes('#3') && e.includes('teleport'))).toBe(true)
    expect(r.errors.some((e) => e.includes('#4') && e.includes('params'))).toBe(true)
    expect(r.errors.some((e) => e.includes('#5') && e.includes('params'))).toBe(true)
    expect(r.errors.some((e) => e.includes('#6') && e.includes('params'))).toBe(true)
    expect(r.errors.some((e) => e.includes('#1'))).toBe(false)
  })

  it('V3 非法 level / type 报出所属原语序号（含 writeLevel / castType）', () => {
    const r = validatePipelineSpec([
      { op: 'set', params: { level: 'face', name: 'Cd' } },
      { op: 'cast', params: { type: 'tensor' } },
      { op: 'create', params: { sourceLevel: 'point', writeLevel: 'corner' } },
      { op: 'set', params: { castType: 'blob' } },
    ])
    expect(r.ok).toBe(false)
    expect(r.errors.some((e) => e.includes('#1') && e.includes('level'))).toBe(true)
    expect(r.errors.some((e) => e.includes('#2') && e.includes('type'))).toBe(true)
    expect(r.errors.some((e) => e.includes('#3') && e.includes('writeLevel'))).toBe(true)
    expect(r.errors.some((e) => e.includes('#4') && e.includes('castType'))).toBe(true)
  })

  it('V4 超长链被拒并给出上限与超出序号', () => {
    const long = Array.from({ length: PIPELINE_MAX_STEPS + 3 }, () => ({ op: 'set', params: {} }))
    const r = validatePipelineSpec(long)
    expect(r.ok).toBe(false)
    expect(r.errors.some((e) => e.includes(String(PIPELINE_MAX_STEPS)))).toBe(true)
    expect(r.errors.some((e) => e.includes(`#${PIPELINE_MAX_STEPS + 1}`))).toBe(true)
  })

  it('V5 非数组规格与非对象步骤输入给出明确错误', () => {
    expect(validatePipelineSpec('set').ok).toBe(false)
    expect(validatePipelineSpec([null, 42]).errors.some((e) => e.includes('#1'))).toBe(true)
    expect(validatePipelineSpec([null, 42]).errors.some((e) => e.includes('#2'))).toBe(true)
  })
})

describe('C1 · 执行顺序与 carrier 传递语义', () => {
  it('O1 pipelineSteps / pipelineOrder 严格保持数组顺序且稳定', () => {
    const steps = pipelineSteps(SAMPLE)
    const order = pipelineOrder(SAMPLE)
    expect(steps).toEqual(SAMPLE)
    expect(order).toEqual(['set', 'create', 'rename'])
    expect(pipelineSteps(SAMPLE)).toEqual(steps)
    expect(pipelineOrder(JSON.stringify(SAMPLE))).toEqual(order)
    expect(pipelineOrder([SAMPLE[2], SAMPLE[0]])).toEqual(['rename', 'set'])
  })

  it('O2 语义常量明确上一条返回的 carrier 即下一条入参', () => {
    expect(PIPELINE_EXECUTION_SEMANTICS.signature).toBe('(carrier, params) → carrier')
    expect(PIPELINE_EXECUTION_SEMANTICS.handoff).toContain('上一条返回的 carrier 即下一条入参')
    expect(PIPELINE_EXECUTION_SEMANTICS.portTopology).toBe('unchanged')
  })
})

describe('C1 · 不隐式改端口拓扑与既有执行器行为不变', () => {
  it('T1 归一化/校验/顺序函数不增删 NODE_EXECUTORS 键或节点端口', () => {
    const keysBefore = Object.keys(NODE_EXECUTORS).sort()
    const geoDef = nodeDefs['几何源'] as Record<string, any>
    const mergeDef = nodeDefs['合并'] as Record<string, any>
    const portsOf = (d: Record<string, any>) => ({
      in: [...Object.keys(d.input?.required || {}), ...Object.keys(d.input?.optional || {})],
      out: [...(d.output_name || [])],
      zones: { ...(d.zones || {}) },
    })
    const geoPortsBefore = portsOf(geoDef)
    const mergePortsBefore = portsOf(mergeDef)

    parsePipelineSpec({ pipeline: SAMPLE })
    validatePipelineSpec(SAMPLE)
    pipelineSteps(SAMPLE)
    pipelineOrder(SAMPLE)

    expect(Object.keys(NODE_EXECUTORS).sort()).toEqual(keysBefore)
    expect(portsOf(geoDef)).toEqual(geoPortsBefore)
    expect(portsOf(mergeDef)).toEqual(mergePortsBefore)
  })

  it('T2 几何源与属性读带 pipeline 参数时输出端口键与真实读写均不变', () => {
    const geoOut = NODE_EXECUTORS['几何源']({}, { pipeline: SAMPLE }, { log: () => {} })
    expect(Object.keys(geoOut).sort()).toEqual(['GEO', 'MERGED', 'OUT', '__carrier__'])
    expect(isDataCarrier(geoOut.GEO)).toBe(true)
    expect(readAttribute(geoOut.GEO, 'point', 1, 'P')).toEqual({ value: [1, 0, 0], foundAt: 'point' })
    const readOut = NODE_EXECUTORS['属性读'](
      { IN: geoOut.GEO },
      { name: 'P', level: 'point', element: 1, pipeline: SAMPLE },
      { log: () => {} },
    )
    expect(Object.keys(readOut).sort()).toEqual(['FOUND', 'VALUE'])
    expect(readOut).toMatchObject({ VALUE: [1, 0, 0], FOUND: 'point' })
  })
})
