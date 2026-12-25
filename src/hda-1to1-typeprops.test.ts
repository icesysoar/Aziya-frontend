// @vitest-environment jsdom
// hda-1to1-typeprops.test.ts — HDA 1:1 类型属性窗口：Basic/Parameters 提交、Apply/Accept 落库、内部名只读（SPEC §4.4）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import {
  addStandaloneParamInDef, applyTypePropertiesBasic, applyTypePropertiesParams,
  applyTypePropertiesToNodeData, moveParamInDef, promoteInternalParamInDef,
  readTypeProperties, removeParamInDef, updateParamInDef,
} from './blueprint-type-properties.ts'
import { readPromotedParams, readPromotedParams as readParams } from './node-promote.ts'
import BlueprintTypeProperties from './ui-BlueprintTypeProperties.ts'
import { withBlueprintHdaMeta, initialBlueprintHdaMeta, readBlueprintHdaMeta } from './blueprint-hda.ts'
import { canonicalBlueprintDef } from './node-blueprint-ref.ts'
import { useInstanceContainer } from './composable-use-instance-container.ts'

function baseDef(): Record<string, any> {
  return withBlueprintHdaMeta({
    id: 'bp_tp', name: '城市清理', display_name: '城市清理', category: '用户', version: 2,
    inputs: [{ id: 'data_in', name: '数据', type: 'STRING' }],
    outputs: [],
    nodes: [{ id: 'n1', type: 'demo.city', data: { widgetValues: { city: '北京' } } }],
    links: [], groups: [],
  }, { ...initialBlueprintHdaMeta('team', '1.2.0'), typeVersion: 2, icon: '' }) as Record<string, any>
}

describe('HDA 1:1 · 类型属性判据（Basic/Parameters）', () => {
  it('readTypeProperties 读出 Label/图标/分类/Version/最小最大输入口/只读内部名', () => {
    const b = readTypeProperties(baseDef())
    expect(b).toMatchObject({ label: '城市清理', icon: '', category: '用户', version: 2 })
    expect(b.internalName).toBe('team::城市清理::2')
  })

  it('applyTypePropertiesBasic：改 Label/图标/分类/Version/min/max 且保留元数据与内部名；非法值判红', () => {
    let def = applyTypePropertiesBasic(baseDef(), {
      label: '城市清洗', icon: 'box', category: '城市/清洗', version: 3, minInputs: 1, maxInputs: 4,
    })
    const b = readTypeProperties(def)
    expect(b).toMatchObject({ label: '城市清洗', icon: 'box', category: '城市/清洗', version: 3, minInputs: 1, maxInputs: 4 })
    // 内部名由 name 推导，不因 Label 变；归属/typeVersion 保留
    expect(b.internalName).toBe('team::城市清理::2')
    expect(readBlueprintHdaMeta(def)).toMatchObject({ namespace: 'team', typeVersion: 2, icon: 'box' })
    // 经定义形状判据往返仍保留图标/min/max/paramInterface 槽位
    const c = canonicalBlueprintDef(JSON.parse(JSON.stringify(def)))!
    expect(c.minInputs).toBe(1)
    expect(c.maxInputs).toBe(4)
    expect(readBlueprintHdaMeta(c).icon).toBe('box')
    // 清空 min/max = 删字段
    def = applyTypePropertiesBasic(def, { minInputs: '', maxInputs: null })
    expect('minInputs' in def).toBe(false)
    expect('maxInputs' in def).toBe(false)
    // 非法：version 非正整数 / min > max
    expect(() => applyTypePropertiesBasic(baseDef(), { version: 0 })).toThrow()
    expect(() => applyTypePropertiesBasic(baseDef(), { minInputs: 5, maxInputs: 2 })).toThrow()
  })

  it('Parameters 判据：新建/提升/改元数据/排序/删除都改 paramInterface，不动 inputs 端口', () => {
    let def = baseDef()
    def = addStandaloneParamInDef(def, { key: 'threshold', label: '阈值', type: 'number', defaultValue: 3 }).def
    def = promoteInternalParamInDef(def, { nodeId: 'n1', widgetKey: 'city', label: '城市', type: 'select' }).def
    expect(readParams(def).map((p) => p.id)).toEqual(['threshold', 'city'])
    def = updateParamInDef(def, 'city', { group: '位置', help: '要清理的城市', disabledWhen: 'mode == "off"', hiddenWhen: 'x', label: '目标城市' })
    const city = readParams(def).find((p) => p.id === 'city')!
    expect(city).toMatchObject({ name: '目标城市', group: '位置', help: '要清理的城市', disabledWhen: 'mode == "off"', hiddenWhen: 'x' })
    // 排序：city 上移到第一位
    def = moveParamInDef(def, 'city', -1)
    expect(readParams(def).map((p) => p.id)).toEqual(['city', 'threshold'])
    // 删除
    def = removeParamInDef(def, 'threshold')
    expect(readParams(def).map((p) => p.id)).toEqual(['city'])
    // 拆轴：参数不出现在 inputs 端口表
    expect((def.inputs as any[]).map((p) => p.id)).toEqual(['data_in'])
    // 整表写回同样走 paramInterface
    const replaced = applyTypePropertiesParams(def, readParams(def))
    expect((replaced.paramInterface as unknown[]).length).toBe(1)
  })
})

describe('HDA 1:1 · 类型属性窗口渲染与提交', () => {
  it('Basic 页：内部名只读、Label/图标/分类/Version/min/max 改动经 Apply 提交', async () => {
    const wrapper = mount(BlueprintTypeProperties as any, { props: { open: true, definition: baseDef() } })
    expect(wrapper.find('[data-testid="blueprint-type-properties"]').exists()).toBe(true)
    const internal = wrapper.find('[data-field="internalName"]')
    expect(internal.attributes('readonly')).toBeDefined()
    expect((internal.element as HTMLInputElement).value).toBe('team::城市清理::2')
    await wrapper.find('[data-field="label"]').setValue('城市清洗')
    await wrapper.find('[data-field="icon"]').setValue('box')
    await wrapper.find('[data-field="category"]').setValue('城市/清洗')
    await wrapper.find('[data-field="version"]').setValue('4')
    await wrapper.find('[data-field="minInputs"]').setValue('1')
    await wrapper.find('[data-field="maxInputs"]').setValue('3')
    await wrapper.find('[data-action="apply"]').trigger('click')
    const emitted = wrapper.emitted('apply')!
    expect(emitted).toBeTruthy()
    const out = emitted[0][0] as Record<string, any>
    expect(out.display_name).toBe('城市清洗')
    expect(out.category).toBe('城市/清洗')
    expect(out.version).toBe(4)
    expect(out.minInputs).toBe(1)
    expect(out.maxInputs).toBe(3)
    expect(readBlueprintHdaMeta(out)).toMatchObject({ icon: 'box', typeVersion: 2, namespace: 'team' })
    expect(out.name).toBe('城市清理')
    // Apply 不关闭窗口
    expect(wrapper.emitted('close')).toBeFalsy()
    wrapper.unmount()
  })

  it('Accept 同样触发 apply 并关闭；Cancel 只关闭不 apply', async () => {
    const w1 = mount(BlueprintTypeProperties as any, { props: { open: true, definition: baseDef() } })
    await w1.find('[data-field="label"]').setValue('改名')
    await w1.find('[data-action="accept"]').trigger('click')
    expect(w1.emitted('apply')!.length).toBe(1)
    expect(w1.emitted('close')!.length).toBe(1)
    expect((w1.emitted('apply')![0][0] as any).display_name).toBe('改名')
    w1.unmount()
    const w2 = mount(BlueprintTypeProperties as any, { props: { open: true, definition: baseDef() } })
    await w2.find('[data-field="label"]').setValue('不该提交')
    await w2.find('[data-action="cancel"]').trigger('click')
    expect(w2.emitted('apply')).toBeFalsy()
    expect(w2.emitted('close')!.length).toBe(1)
    w2.unmount()
  })

  it('Parameters 页：新建参数、编辑分组/隐藏禁用/帮助/来源、上移，经 Accept 提交新 paramInterface', async () => {
    const wrapper = mount(BlueprintTypeProperties as any, { props: { open: true, definition: baseDef() } })
    await wrapper.find('[data-tab="parameters"]').trigger('click')
    expect(wrapper.find('[data-param-empty="true"]').exists()).toBe(true)
    await wrapper.find('[data-action="add-param"]').trigger('click')
    expect(wrapper.find('[data-param-key="param_1"]').exists()).toBe(true)
    // 提升内部参数
    await wrapper.find('[data-promote="nodeId"]').setValue('n1')
    await wrapper.find('[data-promote="widgetKey"]').setValue('city')
    await wrapper.find('[data-action="promote-internal"]').trigger('click')
    expect(wrapper.find('[data-param-key="city"]').exists()).toBe(true)
    // 编辑 city 条目元数据
    const city = wrapper.find('[data-param-key="city"]')
    await city.find('[data-param-field="label"]').setValue('目标城市')
    await city.find('[data-param-field="group"]').setValue('位置')
    await city.find('[data-param-field="hiddenWhen"]').setValue('hidden==true')
    await city.find('[data-param-field="disabledWhen"]').setValue('mode=="off"')
    await city.find('[data-param-field="help"]').setValue('要清理的城市')
    // city 上移到第一位
    await wrapper.find('[data-param-key="city"] [data-param-action="up"]').trigger('click')
    await wrapper.find('[data-action="accept"]').trigger('click')
    const out = wrapper.emitted('apply')![0][0] as Record<string, any>
    const params = readPromotedParams(out)
    expect(params.map((p) => p.id)).toEqual(['city', 'param_1'])
    expect(params[0]).toMatchObject({
      name: '目标城市', group: '位置', hiddenWhen: 'hidden==true', disabledWhen: 'mode=="off"',
      help: '要清理的城市', promotedFrom: { nodeId: 'n1', widgetKey: 'city' }, source: 'internal',
    })
    expect(params[1]).toMatchObject({ source: 'new', promotedFrom: { nodeId: '', widgetKey: '' } })
    expect((out.inputs as any[]).map((p) => p.id)).toEqual(['data_in'])
    wrapper.unmount()
  })
})

describe('HDA 1:1 · Apply/Accept 落库等价 Save Node Type（保持 unlocked）', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  it('改 Basic + Parameters 后落库：sync 请求体带新 Label/图标/paramInterface/min/max，节点清 dirty 且保持 unlocked', async () => {
    const d = baseDef()
    const node: any = {
      id: 'c1', type: '容器',
      data: {
        blueprintId: 'bp_tp', blueprintName: '城市清理', locked: true, bpVersion: 2,
        subgraph: JSON.parse(JSON.stringify(d)),
        inputs: JSON.parse(JSON.stringify(d.inputs)), outputs: [],
      },
    }
    const nodes = ref<any[]>([node])
    const statuses: string[] = []
    const container = useInstanceContainer({
      nodes, edges: ref([]), batchUpdate: (fn: () => void) => fn(),
      setStatus: (t: string) => statuses.push(t),
    })
    let def = applyTypePropertiesBasic(node.data.subgraph, { label: '城市清洗', icon: 'box', category: '清洗', version: 3, minInputs: 1, maxInputs: 2 })
    def = addStandaloneParamInDef(def, { key: 'threshold', label: '阈值', type: 'number', defaultValue: 3 }).def
    const calls: any[] = []
    vi.stubGlobal('fetch', vi.fn((url: string, init?: any) => {
      calls.push({ url: String(url), init })
      if (String(url).includes('/api/subgraph/sync')) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ success: true, id: 'bp_tp', name: '城市清洗', version: 3 }) })
      if (String(url).includes('/api/subgraph/defs')) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ success: true, defs: { bp_tp: def }, name_index: {} }) })
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ success: true }) })
    }))
    // 模拟 CanvasPanel 的 apply：写节点 data（等价于 Save Node Type 并保持 unlocked）
    applyTypePropertiesToNodeData(node.data, def)
    expect(node.data.locked).toBe(false)
    const ok = await container.onSaveNodeType(node)
    expect(ok).toBe(true)
    const sync = calls.find((c) => c.url.includes('/api/subgraph/sync'))
    expect(sync).toBeTruthy()
    const body = JSON.parse(sync.init.body)
    expect(body.definition.display_name).toBe('城市清洗')
    expect(body.definition.category).toBe('清洗')
    expect(body.definition.version).toBe(3)
    expect(body.definition.minInputs).toBe(1)
    expect(body.definition.maxInputs).toBe(2)
    expect(readBlueprintHdaMeta(body.definition).icon).toBe('box')
    expect((body.definition.paramInterface as any[]).length).toBe(1)
    expect((body.definition.paramInterface as any[])[0]).toMatchObject({ key: 'threshold', label: '阈值' })
    expect(node.data.bpDirty).toBe(false)
    expect(node.data.locked).toBe(false)
    expect(node.data.blueprintName).toBe('城市清洗')
    expect(node.data.bpIcon).toBe('box')
    expect(statuses.some((s) => s.includes('Save Node Type'))).toBe(true)
  })
})
