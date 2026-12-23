// @ts-nocheck
/**
 * D3 · geo 容器节点验收：真 executeGraph / 真 NODE_EXECUTORS，无注入桩执行器。
 * 覆盖：transform 生效、display 开关、子网进出载体不丢、无载体老行为不变、注册可查。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ defs: {} as Record<string, unknown> }))

vi.mock('./node-registry.ts', () => ({
  getNodeDef: (type: string) => mocks.defs[type] ?? null,
  getAvailability: async () => ({ declared: false, available: true }),
}))
vi.mock('./node-package-registry.ts', () => ({
  nodeRegistry: { getNodeExecutor: () => null },
}))
vi.mock('./core-engine-network.ts', () => ({
  streamLlm: vi.fn(),
  abortOnError: () => {},
  fetchWithTimeout: vi.fn(),
}))
vi.mock('../node-packages/llm/core/llm-error-data.ts', () => ({
  kindOfError: () => ({ errorKind: 'unknown' }),
}))

import { nodeDefs } from './core-nodes.ts'
import { NODE_EXECUTORS } from './node-executors.ts'
import { executeGraph } from './core-execution-engine.ts'
import { isDataCarrier, readAttribute } from './core-data-carrier.ts'
import { isShellBuiltinType } from './shell-builtin-defs.ts'
import { validateNodeDef } from './node-def-schema.ts'
import { GEO_CONTAINER_DEF, GEO_CONTAINER_TYPE, registerGeoContainerExecutor } from './geo-container-node.ts'

const GEO_DEF = nodeDefs['几何源'] as Record<string, unknown>

function rnode(id: string, nodeType: string, widgetValues: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  return { id, type: nodeType, position: { x: 0, y: 0 }, data: { nodeType, widgetValues, ...extra } }
}
function redge(source: string, target: string, sourceHandle = 'OUT', targetHandle = 'IN') {
  return { id: `${source}->${target}`, source, target, sourceHandle, targetHandle }
}
function cook(nodes: unknown[], edges: unknown[]) {
  return executeGraph(nodes, edges, { cache: false })
}
function pointP(carrier: unknown, index: number): unknown {
  return readAttribute(carrier as never, 'point', index, 'P').value
}

beforeEach(() => {
  registerGeoContainerExecutor()
  mocks.defs = { 几何源: GEO_DEF, [GEO_CONTAINER_TYPE]: GEO_CONTAINER_DEF }
})

describe('D3 · geo 容器节点：定义与注册', () => {
  it('G1 节点定义进 core-nodes 表、类型为壳内建、执行器注册进 NODE_EXECUTORS', () => {
    expect(GEO_CONTAINER_TYPE).toBe('geo-container')
    expect(nodeDefs[GEO_CONTAINER_TYPE]).toBe(GEO_CONTAINER_DEF)
    expect(isShellBuiltinType(GEO_CONTAINER_TYPE)).toBe(true)
    expect(GEO_CONTAINER_DEF.display_name).toContain('geo 容器')
    const opt = (GEO_CONTAINER_DEF as Record<string, any>).input.optional
    for (const key of ['IN', 'transform', 'scale', 'translate', 'rotate', 'display', 'render']) {
      expect(opt[key], key).toBeDefined()
    }
    expect((GEO_CONTAINER_DEF as Record<string, any>).output_name).toEqual(['OUT', 'DISPLAY'])
    const sg = (GEO_CONTAINER_DEF as Record<string, any>).subgraph
    expect(Array.isArray(sg?.nodes) && sg.nodes.length).toBeGreaterThan(0)
    expect(sg.inputs.length).toBeGreaterThan(0)
    expect(sg.outputs.length).toBeGreaterThan(0)
    expect(validateNodeDef(GEO_CONTAINER_DEF)).toEqual({ valid: true, errors: [] })
    expect(typeof NODE_EXECUTORS[GEO_CONTAINER_TYPE]).toBe('function')
    expect(registerGeoContainerExecutor()).toBe(NODE_EXECUTORS[GEO_CONTAINER_TYPE])
  })

  it('G2 真实 node-registry：loadNodeDefs 后 getNodeDef(geo-container) 可查到、分类表可见', async () => {
    vi.resetModules()
    vi.doUnmock('./node-registry.ts')
    const sample = {
      name: '示例', display_name: '示例', category: '通用', description: 'x', color: '#4F8CFF',
      input: { required: {}, optional: {} }, output: ['DATA'], output_name: ['OUT'],
      input_port_types: {}, output_port_types: { OUT: 'DATA' },
    }
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ 示例: sample }) })))
    try {
      const reg = await import('./node-registry.ts')
      await reg.loadNodeDefs(true)
      const def = reg.getNodeDef(GEO_CONTAINER_TYPE) as Record<string, any> | null
      expect(def).toBeTruthy()
      expect(def?.display_name).toContain('geo 容器')
      const cat = reg.getNodesByCategory()
      const names = Object.values(cat).flatMap((g: any) => g.names as string[])
      expect(names).toContain(GEO_CONTAINER_TYPE)
    } finally {
      vi.unstubAllGlobals()
    }
  }, 30000)
})

describe('D3 · geo 容器节点：变换与开关', () => {
  it('T1 scale + translate 参数生效：载体 P 被变换写回，上游不被污染，下游读到新值', async () => {
    const r = await cook(
      [
        rnode('src', '几何源'),
        rnode('box', GEO_CONTAINER_TYPE, { scale: 2, translate: '[1,2,3]' }),
        rnode('rd', '属性读', { name: 'P', level: 'point', element: 1 }),
      ],
      [redge('src', 'box', 'GEO', 'IN'), redge('box', 'rd', 'OUT', 'IN')],
    )
    expect(r.errors).toEqual([])
    const box = r.results.get('box')
    const c = box.__carrier__
    expect(c.__carrier__).toBe('aziya.geo.v1')
    expect(isDataCarrier(c)).toBe(true)
    expect(pointP(c, 0)).toEqual([1, 2, 3])
    expect(pointP(c, 1)).toEqual([3, 2, 3])
    expect(r.results.get('rd')).toMatchObject({ VALUE: [3, 2, 3], FOUND: 'point' })
    expect(pointP(r.results.get('src').__carrier__, 1)).toEqual([1, 0, 0])
  })

  it('T2 transform JSON（缩放向量 + 旋转 + 平移）生效：scale→rotate→translate', async () => {
    const r = await cook(
      [
        rnode('src', '几何源'),
        rnode('box', GEO_CONTAINER_TYPE, { transform: '{"scale":[2,1,1],"rotate":[0,0,90],"translate":[0,0,5]}' }),
      ],
      [redge('src', 'box', 'GEO', 'IN')],
    )
    expect(r.errors).toEqual([])
    const p = pointP(r.results.get('box').__carrier__, 1) as number[]
    expect(p[0]).toBeCloseTo(0, 6)
    expect(p[1]).toBeCloseTo(2, 6)
    expect(p[2]).toBeCloseTo(5, 6)
  })

  it('D1 display 开关：false 时 DISPLAY=false 且载体 detail.display=0（载体仍透传），true 时正常', async () => {
    const off = await cook(
      [
        rnode('src', '几何源'),
        rnode('box', GEO_CONTAINER_TYPE, { display: false }),
        rnode('rd', '属性读', { name: 'P', level: 'point', element: 1 }),
      ],
      [redge('src', 'box', 'GEO', 'IN'), redge('box', 'rd', 'OUT', 'IN')],
    )
    expect(off.errors).toEqual([])
    const offBox = off.results.get('box')
    expect(offBox.DISPLAY).toBe(false)
    expect(isDataCarrier(offBox.__carrier__)).toBe(true)
    expect(readAttribute(offBox.__carrier__, 'detail', 0, 'display')).toEqual({ value: 0, foundAt: 'detail' })
    expect(off.results.get('rd')).toMatchObject({ VALUE: [1, 0, 0], FOUND: 'point' })

    const on = await cook(
      [rnode('src', '几何源'), rnode('box', GEO_CONTAINER_TYPE, { display: true })],
      [redge('src', 'box', 'GEO', 'IN')],
    )
    expect(on.errors).toEqual([])
    const onBox = on.results.get('box')
    expect(onBox.DISPLAY).toBe(true)
    expect(readAttribute(onBox.__carrier__, 'detail', 0, 'display')).toEqual({ value: 1, foundAt: 'detail' })
  })
})

describe('D3 · 容器进出载体不丢与老行为不变', () => {
  it('C1 带内部子网的 geo 容器：进出后载体仍为 aziya.geo.v1、四层完整，内部改动与外部变换叠加', async () => {
    const sub = {
      name: 'geo 容器子网',
      inputs: [{ id: 'IN', name: 'IN', type: 'DATA', from: { nodeId: 'inner', handle: 'IN' } }],
      outputs: [{ id: 'OUT', name: 'OUT', type: 'DATA', from: { nodeId: 'inner', handle: 'VALUE' } }],
      nodes: [
        {
          id: 'inner', type: '属性读', position: { x: 0, y: 0 },
          data: {
            nodeType: '属性读',
            widgetValues: { name: 'P', level: 'point', element: 0, writeName: 'stamped', writeLevel: 'point', writeValue: 7 },
          },
        },
      ],
      links: [],
    }
    const r = await cook(
      [
        rnode('src', '几何源'),
        rnode('box', GEO_CONTAINER_TYPE, { scale: 2 }, { subgraph: sub }),
        rnode('rd', '属性读', { name: 'P', level: 'point', element: 1 }),
      ],
      [redge('src', 'box', 'GEO', 'IN'), redge('box', 'rd', 'OUT', 'IN')],
    )
    expect(r.errors).toEqual([])
    const box = r.results.get('box')
    const c = box.__carrier__
    expect(c.__carrier__).toBe('aziya.geo.v1')
    expect(isDataCarrier(c)).toBe(true)
    expect(Object.keys(c.levels).sort()).toEqual(['detail', 'point', 'primitive', 'vertex'])
    expect(Object.keys(c.levels.detail)).toContain('0')
    expect(Object.keys(c.levels.point).length).toBeGreaterThan(0)
    expect(Object.keys(c.levels.primitive).length).toBeGreaterThan(0)
    expect(Object.keys(c.levels.vertex).length).toBeGreaterThan(0)
    expect(c.topology?.vertexPoint).toBeDefined()
    expect(c.topology?.vertexPrim).toBeDefined()
    expect(readAttribute(c, 'point', 0, 'stamped')).toEqual({ value: 7, foundAt: 'point' })
    expect(readAttribute(c, 'detail', 0, 'display')).toEqual({ value: 1, foundAt: 'detail' })
    expect(pointP(c, 1)).toEqual([2, 0, 0])
    expect(r.results.get('rd')).toMatchObject({ VALUE: [2, 0, 0], FOUND: 'point' })
    expect(Object.getOwnPropertyDescriptor(box, '__carrier__')?.enumerable).toBe(false)
  })

  it('L1 无 geo 容器的老图行为逐字节不变（文本模板/JSON解析/合并/分裂/数值运算）', async () => {
    const g1 = '{"points":[{"P":[0,0,0],"cd":1}],"primitives":[{"vertices":[0,1]}]}'
    const g2 = '{"points":[{"P":[1,0,0]}],"primitives":[{"vertices":[0,1]}]}'
    const r = await cook(
      [
        rnode('t1', '文本模板', { template: g1 }),
        rnode('j1', 'JSON解析'),
        rnode('t2', '文本模板', { template: g2 }),
        rnode('j2', 'JSON解析'),
        rnode('m', '合并'),
        rnode('arr', 'ArraySrc', { value: '[3,4]' }),
        rnode('sp', '分裂'),
        rnode('calc', '数值运算', { expr: 'a + b * 2' }),
      ],
      [
        redge('t1', 'j1', 'TEXT', 'data'),
        redge('t2', 'j2', 'TEXT', 'data'),
        redge('j1', 'm', 'RESULT', 'IN'),
        redge('j2', 'm', 'RESULT', 'IN'),
        redge('arr', 'sp', 'ARRAY', 'IN'),
        redge('sp', 'calc', 'OUT1', 'a'),
        redge('sp', 'calc', 'OUT2', 'b'),
      ],
    )
    expect(r.errors).toEqual([])
    const merged = r.results.get('m').MERGED
    expect(merged.points.map((p: any) => p.P)).toEqual([[0, 0, 0], [1, 0, 0]])
    expect(merged.points.map((p: any) => p.cd)).toEqual([1, 0])
    expect(merged.primitives.map((p: any) => p.vertices)).toEqual([[0, 1], [1, 2]])
    expect(r.results.get('m').__carrier__).toBeUndefined()
    expect(r.results.get('sp')).toEqual({ OUT1: 3, OUT2: 4, OUT3: undefined })
    expect(r.results.get('calc').RESULT).toBe(11)
  })

  it('L2 无载体输入进 geo 容器：普通值与老几何原样透传、不崩、不造载体', async () => {
    const geoJson = '{"points":[{"P":[0,0,0]}],"primitives":[]}'
    const r = await cook(
      [
        rnode('arr', 'ArraySrc', { value: '[3,4]' }),
        rnode('boxA', GEO_CONTAINER_TYPE, { scale: 99, translate: '[5,5,5]' }),
        rnode('tpl', '文本模板', { template: geoJson }),
        rnode('json', 'JSON解析'),
        rnode('boxB', GEO_CONTAINER_TYPE, { scale: 99 }),
      ],
      [
        redge('arr', 'boxA', 'ARRAY', 'IN'),
        redge('tpl', 'json', 'TEXT', 'data'),
        redge('json', 'boxB', 'RESULT', 'IN'),
      ],
    )
    expect(r.errors).toEqual([])
    const boxA = r.results.get('boxA')
    expect(boxA.OUT).toEqual([3, 4])
    expect(boxA.DISPLAY).toBe(true)
    expect(boxA.__carrier__).toBeUndefined()
    const boxB = r.results.get('boxB')
    expect(boxB.OUT).toEqual({ points: [{ P: [0, 0, 0] }], primitives: [] })
    expect(boxB.__carrier__).toBeUndefined()
  })
})
