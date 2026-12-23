// @vitest-environment jsdom
// M4-b：资产变体核心 + shell.agent 预设目录 + 属性栏变体选择器
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { setNodeContentHost, NodeContent } from './node-content.ts'
import { AGENT_BOARD_CATALOG, SHELL_AGENT_TYPE, SHELL_AGENT_VERSION, shellAgentDef } from './shell-agent-asset.ts'
import { useNodeOperations } from './composable-use-node-operations.ts'
import {
  AssetVariantRegistry, SHELL_AGENT_VARIANTS, applyAssetVariant,
  createShellAgentVariantWorkflow, defaultAssetVariantRegistry, validateAssetVariant, variantOfNode,
  type AssetVariant,
} from './shell-asset-variants.ts'

function sample(over: Partial<AssetVariant> = {}): AssetVariant {
  return { id: 'v.test', name: '测试变体', assetType: SHELL_AGENT_TYPE, assetVersion: SHELL_AGENT_VERSION, boards: ['chat', 'engine'], widgetValues: { goal: '做点事' }, ...over }
}

describe('M4-b 变体核心：声明校验与注册表', () => {
  it('空 id / 空 name / 非法 assetType / 非法 assetVersion 均判红', () => {
    expect(validateAssetVariant(sample({ id: '' }))).toContain('id')
    expect(validateAssetVariant(sample({ name: '' }))).toContain('name')
    expect(validateAssetVariant(sample({ assetType: 'bad::type!' }))).toContain('assetType')
    expect(validateAssetVariant(sample({ assetVersion: 'x.y' }))).toContain('assetVersion')
    expect(validateAssetVariant(sample())).toBe('')
  })

  it('shell.agent 变体的板块必须全部在目录内，参数必须来自资产定义', () => {
    expect(validateAssetVariant(sample({ boards: [] }))).toContain('boards')
    expect(validateAssetVariant(sample({ boards: ['chat', 'not.a.board'] }))).toContain('未登记板块')
    expect(validateAssetVariant(sample({ widgetValues: { typoParam: 1 } }))).toContain('未提供的参数')
  })

  it('非 shell.agent 资产放行通用 widgetValues，不套 agent 专属判据', () => {
    expect(validateAssetVariant(sample({ assetType: 'my.demo::1.0.0', boards: undefined, widgetValues: { any: 'ok' } }))).toBe('')
  })

  it('注册表按干名索引、拒绝重复 id，带 ::版本 的资产类型归一到干名', () => {
    const reg = new AssetVariantRegistry()
    expect(reg.register(sample({ assetType: 'my.demo::1.0.0' }))).toBe('')
    expect(reg.list('my.demo').map((v) => v.id)).toEqual(['v.test'])
    expect(reg.list('my.demo::2.0.0', '2.0.0')).toEqual([])
    expect(reg.register(sample({ assetType: 'my.demo::1.0.0' }))).toContain('重复')
  })

  it('列出变体时版本不匹配被过滤，未声明版本的变体通配', () => {
    const reg = new AssetVariantRegistry()
    reg.register(sample({ id: 'v1', assetVersion: '1.0.0' }))
    reg.register(sample({ id: 'v2', assetVersion: '2.0.0' }))
    reg.register(sample({ id: 'any', assetVersion: undefined }))
    expect(reg.list(SHELL_AGENT_TYPE, '1.0.0').map((v) => v.id)).toEqual(['v1', 'any'])
    expect(reg.get(SHELL_AGENT_TYPE, 'v2', '1.0.0')).toBeNull()
    expect(reg.get(SHELL_AGENT_TYPE, 'v2', '2.0.0')?.id).toBe('v2')
  })
})

describe('M4-b applyAssetVariant：落到节点副本，身份不动', () => {
  it('只改 widgetValues / variantId / assetVersion，不改原对象与 id/type/position', () => {
    const node = { id: 'a1', type: SHELL_AGENT_TYPE, position: { x: 12, y: 34 }, data: { nodeType: SHELL_AGENT_TYPE, title: '我的 Agent', widgetValues: { boards: 'chat', extra: 'keep' } } }
    const next = applyAssetVariant(node, sample({ boards: ['chat', 'docs'] }))
    expect(node.data.widgetValues).toEqual({ boards: 'chat', extra: 'keep' })
    expect(next.id).toBe('a1')
    expect(next.type).toBe(SHELL_AGENT_TYPE)
    expect(next.position).toEqual({ x: 12, y: 34 })
    expect(next.data.title).toBe('我的 Agent')
    expect((next.data as any).variantId).toBe('v.test')
    expect((next.data as any).assetVersion).toBe(SHELL_AGENT_VERSION)
    expect(next.data.widgetValues).toEqual({ boards: 'chat,docs', extra: 'keep', goal: '做点事' })
    expect(variantOfNode(next)).toBe('v.test')
    expect(variantOfNode(node)).toBe('')
  })

  it('非法变体直接抛错，不静默套用', () => {
    expect(() => applyAssetVariant({ id: 'a1', data: {} }, sample({ boards: ['bad.board'] }))).toThrow()
  })
})

describe('M4-b shell.agent 内置变体目录', () => {
  it('三种变体齐全、id 唯一，且全部通过声明校验', () => {
    expect(SHELL_AGENT_VARIANTS.map((v) => v.id)).toEqual(['agent.research', 'agent.writing', 'agent.coding'])
    for (const v of SHELL_AGENT_VARIANTS) expect(validateAssetVariant(v)).toBe('')
  })

  it('板块全在 AGENT_BOARD_CATALOG 内、参数全在 shellAgentDef 参数接口内、版本一致', () => {
    const opt = (shellAgentDef().input as any).optional || {}
    for (const v of SHELL_AGENT_VARIANTS) {
      expect(v.assetType).toBe(SHELL_AGENT_TYPE)
      expect(v.assetVersion).toBe(SHELL_AGENT_VERSION)
      for (const b of v.boards || []) expect(b in AGENT_BOARD_CATALOG).toBe(true)
      for (const k of Object.keys(v.widgetValues)) expect(k in opt).toBe(true)
    }
  })

  it('按变体创建工作流：单颗 shell.agent 带齐板块/参数/版本/变体来源，未知 id 返回 null', () => {
    const wf = createShellAgentVariantWorkflow({ page: 'm4b-coding' }, 'agent.coding')
    expect(wf).toBeTruthy()
    const node = (wf!.nodes as any[])[0]
    expect(node.type).toBe(SHELL_AGENT_TYPE)
    expect(node.data.variantId).toBe('agent.coding')
    expect(node.data.assetVersion).toBe(SHELL_AGENT_VERSION)
    expect(node.data.widgetValues.boards).toBe('explorer,git,editor,terminal,chat,engine,review')
    expect(node.data.widgetValues.goal).toBe('读代码、改动并验证')
    expect(createShellAgentVariantWorkflow({ page: 'p' }, 'agent.unknown')).toBeNull()
  })
})

describe('M4-b 属性栏变体选择器（渲染级）', () => {
  function setup() {
    const reg = defaultAssetVariantRegistry()
    const applied: string[] = []
    setNodeContentHost({
      getNodeDef: () => shellAgentDef(),
      variantsOf: (node) => reg.list(String(node?.type || '')),
      applyVariant: (_node, id) => applied.push(id),
    })
    return applied
  }

  it('shell.agent 属性栏出现变体下拉，列出自定义与三种预设', () => {
    const applied = setup()
    const wrapper = mount(NodeContent, {
      props: { node: { id: 'a1', type: SHELL_AGENT_TYPE, data: { nodeType: SHELL_AGENT_TYPE, widgetValues: { boards: 'chat,engine', goal: '', maxIterations: 3, budgetMs: 0 } } } },
    })
    const sel = wrapper.find('select.node-content__variant')
    expect(sel.exists()).toBe(true)
    expect(sel.findAll('option').map((o) => o.text())).toEqual(['自定义', '研究型 Agent', '写作型 Agent', '代码型 Agent'])
    expect(sel.attributes('data-variant')).toBe('')
    expect(applied).toEqual([])
  })

  it('选择新变体调用宿主 applyVariant，且当前变体在下拉中回显', async () => {
    const applied = setup()
    const wrapper = mount(NodeContent, {
      props: { node: { id: 'a1', type: SHELL_AGENT_TYPE, data: { nodeType: SHELL_AGENT_TYPE, variantId: 'agent.writing', widgetValues: { boards: 'chat,engine', goal: '', maxIterations: 3, budgetMs: 0 } } } },
    })
    const sel = wrapper.find('select.node-content__variant')
    expect((sel.element as HTMLSelectElement).value).toBe('agent.writing')
    await sel.setValue('agent.research')
    expect(applied).toEqual(['agent.research'])
  })

  it('没有登记变体的节点不出现变体行', () => {
    setup()
    const wrapper = mount(NodeContent, {
      props: { node: { id: 'm1', type: '合并', data: { nodeType: '合并', widgetValues: {} } } },
    })
    expect(wrapper.find('select.node-content__variant').exists()).toBe(false)
  })
})

describe('M4-b 画布唯一写通道 onApplyAssetVariant', () => {
  it('经 patchNodeData 一次写齐 widgetValues / variantId / assetVersion，未知变体不改数据', () => {
    const nodes = { value: [{ id: 'a1', type: SHELL_AGENT_TYPE, data: { nodeType: SHELL_AGENT_TYPE, widgetValues: { boards: 'chat', extra: 'keep' } } }] } as any
    const ops = useNodeOperations({ nodes, edges: { value: [] }, showRightPanel: { value: true } })
    expect(ops.onApplyAssetVariant('a1', 'agent.research')).toBe(true)
    const d = nodes.value[0].data
    expect(d.variantId).toBe('agent.research')
    expect(d.assetVersion).toBe(SHELL_AGENT_VERSION)
    expect(d.widgetValues.boards).toBe('conversation-list,chat,engine,context,docs')
    expect(d.widgetValues.goal).toBe('先收集资料再归纳结论')
    expect(d.widgetValues.extra).toBe('keep')
    expect(ops.onApplyAssetVariant('a1', 'agent.unknown')).toBe(false)
    expect(d.variantId).toBe('agent.research')
  })
})
