// @vitest-environment node
// hda-1to1-source.test.ts — HDA 1:1 来源标记与导入按形状对回库内同一份（SPEC §4.6）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { blueprintShapeOf, matchBlueprintByShape } from './node-blueprint-ref.ts'
import { readBlueprintHdaMeta, withBlueprintHdaMeta, initialBlueprintHdaMeta } from './blueprint-hda.ts'
import { litegraphToVueFlow } from './core-converter.ts'
import { saveSubgraph, syncToBlueprints } from './node-blueprint-manager.ts'
import { resetHdaTypeRegistry } from './hda-type-registry.ts'

function libDef(id: string, name: string, extra: Record<string, unknown> = {}) {
  return withBlueprintHdaMeta({
    id, name, display_name: name, category: '用户', version: 1,
    inputs: [{ id: 'in_1', name: '数据', type: 'STRING' }],
    outputs: [{ id: 'out_1', name: '结果', type: 'STRING' }],
    nodes: [
      { id: 'n1', type: 'media-io/load-image', data: {} },
      { id: 'n2', type: 'demo/city', data: {} },
    ],
    links: [], groups: [],
    ...extra,
  }, initialBlueprintHdaMeta('user', '1.0.0')) as Record<string, any>
}

describe('HDA 1:1 · 导入按形状对回库内同一份（SPEC §4.6）', () => {
  it('形状指纹按「内部类型折叠集合 + 端口名集合」比：节点顺序/端口顺序/家族前缀不影响', () => {
    const a = {
      nodes: [{ type: 'media-io/LoadImage' }, { type: 'demo/City' }],
      inputs: [{ name: '数据' }, { name: '种子' }], outputs: [{ name: '结果' }],
    }
    const b = {
      nodes: [{ type: 'krea2r/City' }, { type: 'LoadImage' }],
      inputs: [{ name: '种子' }, { name: '数据' }], outputs: [{ name: '结果' }],
    }
    expect(blueprintShapeOf(a)).toBe(blueprintShapeOf(b))
    expect(blueprintShapeOf({ nodes: [], inputs: [], outputs: [] })).toBe('')
  })

  it('导入图里现造的 UUID 子图按形状命中库内定义；命中 0 份或 ≥2 份都不猜（null）', () => {
    const lib = libDef('bp_city', '城市清理')
    const imported = {
      id: '77777777-7777-4777-8777-777777777777', name: 'ComfyUI 现造的',
      nodes: [{ type: 'demo/city' }, { type: 'LoadImage' }],
      inputs: [{ name: '数据' }], outputs: [{ name: '结果' }],
    }
    expect(matchBlueprintByShape({ [lib.id]: lib }, imported)).toEqual({ key: 'bp_city', name: '城市清理' })
    // 接口不同 → 不是同一份
    expect(matchBlueprintByShape({ [lib.id]: lib }, { ...imported, outputs: [{ name: '别的' }] })).toBeNull()
    // 库里两份同形状 → 含糊不绑
    const dup = libDef('bp_city2', '城市清理副本')
    expect(matchBlueprintByShape({ [lib.id]: lib, bp_city2: dup }, imported)).toBeNull()
  })

  it('LiteGraph 导入：蓝图容器节点对回库内定义（blueprintId/Name），无命中保留原 UUID 如实报找不到', () => {
    const lib = libDef('bp_city', '城市清理')
    const uuid = '77777777-7777-4777-8777-777777777777'
    const wf = {
      nodes: [{ id: 1, type: uuid, pos: [10, 20], title: '城市处理' }],
      links: [],
      definitions: {
        subgraphs: [{
          id: uuid, name: '图中的子图', nodes: [{ id: 2, type: 'demo/city' }, { id: 3, type: 'LoadImage' }], links: [],
          inputs: [{ name: '数据' }], outputs: [{ name: '结果' }],
        }],
      },
    }
    const hit = litegraphToVueFlow(wf, {}, { bp_city: lib })
    expect(hit.nodes.length).toBe(1)
    const hitData = hit.nodes[0].data as any
    expect(hitData.blueprintId).toBe('bp_city')
    expect(hitData.blueprintName).toBe('城市清理')
    const miss = litegraphToVueFlow(wf, {}, {})
    expect((miss.nodes[0].data as any).blueprintId).toBe(uuid)
  })
})

describe('HDA 1:1 · 来源字段：工作流带入标记（SPEC §4.6 / §4.1）', () => {
  beforeEach(() => resetHdaTypeRegistry())
  afterEach(() => { vi.unstubAllGlobals() })

  it('syncToBlueprints：工作流文档自带的无来源子图落库记 source=workflow；已有显式来源保持原样', async () => {
    const calls: Array<{ url: string; body: any }> = []
    vi.stubGlobal('fetch', async (url: string, init?: any) => {
      calls.push({ url: String(url), body: init && init.body ? JSON.parse(init.body) : null })
      return { ok: true, json: async () => ({ success: true }) } as any
    })
    const rawSub = { id: 'bp_in', name: '带入子图', version: 1, nodes: [{ id: 1, type: 'demo/city' }], links: [], inputs: [], outputs: [] }
    const userSub = libDef('bp_own', '用户蓝图')
    const wf = {
      nodes: [{ id: 'c1', type: 'bp_in' }, { id: 'c2', type: 'bp_own' }],
      definitions: { subgraphs: [rawSub, userSub] },
    }
    const n = await syncToBlueprints(wf, { c1: false, c2: false })
    expect(n).toBe(2)
    const callIn = calls.find((c) => c.url.includes('/api/subgraph/sync') && c.body.name === '带入子图')!
    expect(readBlueprintHdaMeta(callIn.body.definition).source).toBe('workflow')
    expect(callIn.body.definition.params.__hda.source).toBe('workflow')
    // 本地子图同步换成带来源的定义
    expect(readBlueprintHdaMeta(wf.definitions.subgraphs[0]).source).toBe('workflow')
    // 已带显式 user 来源的用户蓝图不因工作流回写被改来源
    const callOwn = calls.find((c) => c.url.includes('/api/subgraph/sync') && c.body.name === '用户蓝图')!
    expect(readBlueprintHdaMeta(callOwn.body.definition).source).toBe('user')
  })

  it('saveSubgraph：meta.source 写进定义 __hda.source 并随请求落库；未给来源保持原样', async () => {
    const calls: Array<any> = []
    vi.stubGlobal('fetch', async (url: string, init?: any) => {
      if (String(url).includes('/api/subgraph/save')) {
        const body = JSON.parse(init.body)
        calls.push(body)
        return { ok: true, json: async () => ({ success: true, id: 'bp_new', name: body.name, display_name: body.display_name }) } as any
      }
      return { ok: true, json: async () => ({ success: true, defs: {}, name_index: {} }) } as any
    })
    const sg = { id: 'bp_new', name: '新蓝图', display_name: '新蓝图', category: '用户', version: 1, nodes: [], links: [], inputs: [], outputs: [] }
    await saveSubgraph(sg, { name: '新蓝图', display_name: '新蓝图', source: 'workflow' })
    expect(calls[0].subgraph.params.__hda.source).toBe('workflow')
    expect(readBlueprintHdaMeta(calls[0].subgraph).source).toBe('workflow')
    // 不传 source：定义没有 __hda 就保持没有（存储层默认回落 user）
    await saveSubgraph(sg, { name: '新蓝图', display_name: '新蓝图' })
    expect(calls[1].subgraph.params).toBeUndefined()
  })
})
