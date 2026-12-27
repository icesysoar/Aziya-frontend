// @vitest-environment jsdom
// hda-1to1-lock.test.ts — HDA 1:1 · 锁/写回状态机、三态徽标、会话内存定义（SPEC §4.2）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import {
  allowEditingData, blueprintBadgeOf, blueprintBadgeStateOf, clearSessionBlueprint,
  discardBlueprintEdit, discardSessionBlueprint, getSessionBlueprint, isSessionBlueprintDirty,
  markBlueprintClean, markBlueprintDirty, putSessionBlueprint, resetBlueprintSession,
} from './blueprint-lock-state.ts'
import { useInstanceContainer } from './composable-use-instance-container.ts'
import { withBlueprintHdaMeta, initialBlueprintHdaMeta } from './blueprint-hda.ts'
// 先加载节点注册表：避免 ui-store ⇄ node-registry ⇄ container-node 的循环在动态 import 时先撞上 markRaw(undefined)
import './node-registry.ts'

const def0 = (over: Record<string, unknown> = {}) => withBlueprintHdaMeta({
  id: 'bp1', name: '城市清理', display_name: '城市清理', category: '用户', version: 1,
  inputs: [{ id: 'in1', name: '城市', type: 'STRING' }],
  outputs: [{ id: 'out1', name: '结果', type: 'STRING' }],
  nodes: [{ id: 'n1', type: 'util.text-clean', data: { label: '清理' } }],
  links: [],
  groups: [],
  ...over,
} as Record<string, unknown>, initialBlueprintHdaMeta('user', '1.0.0'))

function makeContainer(over: Record<string, unknown> = {}) {
  const d = def0()
  const node: any = {
    id: 'c1', type: '容器',
    data: {
      blueprintId: 'bp1', blueprintName: '城市清理', locked: true, bpVersion: 1,
      bpAssetVersion: '1.0.0', bpNamespace: 'user',
      subgraph: JSON.parse(JSON.stringify(d)),
      inputs: JSON.parse(JSON.stringify(d.inputs)),
      outputs: JSON.parse(JSON.stringify(d.outputs)),
      ...over,
    },
  }
  const nodes = ref<any[]>([node])
  const edges = ref<any[]>([])
  const statuses: Array<{ text: string; kind?: string }> = []
  const container = useInstanceContainer({
    nodes, edges, batchUpdate: (fn: () => void) => fn(),
    setStatus: (text: string, kind?: string) => statuses.push({ text, kind }),
  })
  return { node, nodes, edges, statuses, container }
}

function jsonResp(obj: unknown) {
  return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(obj) } as any)
}

describe('HDA 1:1 · 三态徽标判据', () => {
  it('locked / unlocked / dirty 三态互斥，默认（未写 locked）为 unlocked（Houdini 未冻结）', () => {
    expect(blueprintBadgeStateOf({})).toBe('unlocked')
    expect(blueprintBadgeStateOf({ locked: true })).toBe('locked')
    expect(blueprintBadgeStateOf({ locked: false })).toBe('unlocked')
    expect(blueprintBadgeStateOf({ locked: false, bpDirty: true })).toBe('dirty')
    expect(blueprintBadgeStateOf({ locked: true, bpDirty: true })).toBe('locked')
  })

  it('徽标图标：锁 / 开锁 / 开锁+未保存点（dirty 用独立 icon 值）', () => {
    expect(blueprintBadgeOf({ locked: true }).icon).toBe('lock')
    expect(blueprintBadgeOf({ locked: false }).icon).toBe('unlock')
    const dirty = blueprintBadgeOf({ locked: false, bpDirty: true })
    expect(dirty.icon).toBe('dirty')
    expect(dirty.state).toBe('dirty')
    expect(dirty.title).toContain('未保存')
  })

  it('容器节点渲染三态徽标：data-badge-state 与未保存点随状态切换', async () => {
    setActivePinia(createPinia())
    const BlueprintNode = (await import('./node-blueprint-container-node.ts')).default
    const baseData = () => ({
      blueprintId: 'bp1', blueprintName: '城市清理', locked: true, bpVersion: 1,
      subgraph: { nodes: [{ id: 'n1', type: 'x' }], inputs: [], outputs: [] },
      inputs: [], outputs: [],
    })
    const mounted = []
    for (const [locked, bpDirty, expected] of [
      [true, false, 'locked'], [false, false, 'unlocked'], [false, true, 'dirty'],
    ] as Array<[boolean, boolean, string]>) {
      const wrapper = mount(BlueprintNode as any, {
        props: { id: 'c1', data: { ...baseData(), locked, bpDirty }, selected: false },
        global: { plugins: [createPinia()] },
      })
      mounted.push(wrapper)
      const btn = wrapper.find('[data-badge-state]')
      expect(btn.exists()).toBe(true)
      expect(btn.attributes('data-badge-state')).toBe(expected)
      expect(btn.find('.alpha-node__bp-dirty-dot').exists()).toBe(expected === 'dirty')
      wrapper.unmount()
    }
    expect(mounted.length).toBe(3)
  })
})

describe('HDA 1:1 · 会话内存定义', () => {
  beforeEach(() => resetBlueprintSession())
  afterEach(() => resetBlueprintSession())

  it('写入/读取会话定义并标未保存，返回隔离副本；清掉后不再有覆盖', () => {
    putSessionBlueprint('bp1', def0(), { dirty: true })
    expect(isSessionBlueprintDirty('bp1')).toBe(true)
    const got = getSessionBlueprint('bp1')!
    expect(got.id).toBe('bp1')
    got.nodes = []
    expect((getSessionBlueprint('bp1')!.nodes as unknown[]).length).toBe(1)
    clearSessionBlueprint('bp1')
    expect(getSessionBlueprint('bp1')).toBe(null)
    expect(isSessionBlueprintDirty('bp1')).toBe(false)
  })

  it('discardSessionBlueprint 与 clearSessionBlueprint 都丢弃覆盖', () => {
    putSessionBlueprint('bp1', def0())
    discardSessionBlueprint('bp1')
    expect(getSessionBlueprint('bp1')).toBe(null)
  })
})

describe('HDA 1:1 · 锁/写回状态机动作', () => {
  beforeEach(() => { resetBlueprintSession(); setActivePinia(createPinia()) })
  afterEach(() => { vi.restoreAllMocks(); resetBlueprintSession() })

  it('Allow Editing of Contents 解锁清 dirty；无未保存时再次切换回锁；有未保存时回锁被拒', () => {
    const { node, container, statuses } = makeContainer()
    expect(blueprintBadgeStateOf(node.data)).toBe('locked')
    expect(container.onToggleBlueprintLock(node)).toBe(true)
    expect(node.data.locked).toBe(false)
    expect(node.data.bpDirty).toBe(false)
    expect(blueprintBadgeStateOf(node.data)).toBe('unlocked')
    expect(statuses.at(-1)?.text).toContain('Allow Editing of Contents')
    // 无 dirty 回锁成功
    expect(container.onToggleBlueprintLock(node)).toBe(true)
    expect(node.data.locked).toBe(true)
    // 解锁后标 dirty，再回锁被拒且保持解锁+未保存
    container.onToggleBlueprintLock(node)
    node.data.bpDirty = true
    expect(container.onToggleBlueprintLock(node)).toBe(false)
    expect(node.data.locked).toBe(false)
    expect(node.data.bpDirty).toBe(true)
    expect(statuses.at(-1)?.text).toContain('Save Node Type')
  })

  it('Save Node Type：落库保留版本号（不自动 +1），清未保存标记并保持解锁', async () => {
    const { node, container, statuses } = makeContainer()
    container.onToggleBlueprintLock(node)
    node.data.subgraph.nodes.push({ id: 'n2', type: 'util.text-trim' })
    node.data.bpDirty = true
    putSessionBlueprint('bp1', node.data.subgraph, { dirty: true })
    const calls: any[] = []
    vi.stubGlobal('fetch', vi.fn((url: string, init?: any) => {
      calls.push({ url: String(url), init })
      if (String(url).includes('/api/subgraph/sync')) return jsonResp({ success: true, id: 'bp1', name: '城市清理', version: 1 })
      if (String(url).includes('/api/subgraph/defs')) return jsonResp({ success: true, defs: { bp1: node.data.subgraph }, name_index: {} })
      return jsonResp({ success: true })
    }))
    const ok = await container.onSaveNodeType(node)
    expect(ok).toBe(true)
    expect(node.data.bpDirty).toBe(false)
    expect(node.data.locked).toBe(false)
    expect(getSessionBlueprint('bp1')).toBe(null)
    expect(statuses.at(-1)?.text).toContain('Save Node Type')
    const sync = calls.find((c) => c.url.includes('/api/subgraph/sync'))
    expect(sync).toBeTruthy()
    const body = JSON.parse(sync.init.body)
    expect(body.definition.version).toBe(1)
    expect(body.definition.nodes.length).toBe(2)
  })

  it('Match Current Definition：丢弃未保存改动回库内定义并重新锁定', async () => {
    const { node, container, statuses } = makeContainer()
    container.onToggleBlueprintLock(node)
    node.data.subgraph.nodes.push({ id: 'dirty1', type: 'x' })
    node.data.bpDirty = true
    putSessionBlueprint('bp1', node.data.subgraph, { dirty: true })
    const libDef = def0({ nodes: [{ id: 'lib1', type: 'util.text-clean' }] })
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (String(url).includes('/api/subgraph/defs')) return jsonResp({ success: true, defs: { bp1: libDef }, name_index: {} })
      return jsonResp({ success: true })
    }))
    const ok = await container.onMatchCurrentDefinition(node)
    expect(ok).toBe(true)
    expect(node.data.locked).toBe(true)
    expect(node.data.bpDirty).toBe(false)
    expect(node.data.subgraph.nodes[0].id).toBe('lib1')
    expect(getSessionBlueprint('bp1')).toBe(null)
    expect(blueprintBadgeStateOf(node.data)).toBe('locked')
    expect(statuses.at(-1)?.text).toContain('Match Current Definition')
  })

  it('纯数据迁移：allow/dirty/clean/discard 四位一致', () => {
    const data: Record<string, unknown> = { locked: true }
    allowEditingData(data)
    expect(blueprintBadgeStateOf(data)).toBe('unlocked')
    markBlueprintDirty(data)
    expect(blueprintBadgeStateOf(data)).toBe('dirty')
    markBlueprintClean(data)
    expect(blueprintBadgeStateOf(data)).toBe('unlocked')
    discardBlueprintEdit(data, def0({ version: 3, nodes: [{ id: 'back' }] }))
    expect(data.locked).toBe(true)
    expect(data.bpDirty).toBe(false)
    expect((data.subgraph as any).nodes[0].id).toBe('back')
  })
})

describe('HDA 1:1 · 退出子图层不写库、只记内存未保存并同步同蓝图引用', () => {
  beforeEach(() => { resetBlueprintSession(); setActivePinia(createPinia()) })
  afterEach(() => { vi.restoreAllMocks(); resetBlueprintSession() })

  it('解锁引用里改内部节点后退出：零后端请求，标未保存，同一 blueprintId 的别颗引用即时看到改动', async () => {
    const { useSubgraphNavigation } = await import('./composable-use-subgraph-navigation.ts')
    const d = def0()
    const make = (id: string) => ({
      id, type: '容器',
      data: {
        blueprintId: 'bp1', blueprintName: '城市清理', locked: false, bpVersion: 1,
        subgraph: JSON.parse(JSON.stringify(d)),
        inputs: JSON.parse(JSON.stringify(d.inputs)),
        outputs: JSON.parse(JSON.stringify(d.outputs)),
      },
    })
    const n1 = make('c1')
    const n2 = make('c2')
    const nodes = ref<any[]>([n1, n2])
    const edges = ref<any[]>([])
    const statuses: string[] = []
    const vm = useSubgraphNavigation({
      nodes, edges, workflowName: ref('页'), batchUpdate: (fn: () => void) => fn(),
      setStatus: (t: string) => statuses.push(t),
    })
    const fetchMock = vi.fn(() => { throw new Error('退出子图层不应请求后端') })
    vi.stubGlobal('fetch', fetchMock)
    const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
    const detail = subgraphEnterDetail(n1 as never)
    expect(detail).toBeTruthy()
    vm.enterSubgraphFromEvent(detail)
    nodes.value.push({ id: 'n_new', type: 'util.text-trim', data: { label: '新节点' } })
    vm.exitSubgraphFromEvent()
    expect(fetchMock).not.toHaveBeenCalled()
    // 退出后画布用顶层快照那批节点（restoreTop 会整体换回）：按它检查才是界面上那颗
    const after = nodes.value as any[]
    const c1 = after.find((x) => x.id === 'c1')
    const c2 = after.find((x) => x.id === 'c2')
    expect(c1.data.bpDirty).toBe(true)
    expect(blueprintBadgeStateOf(c1.data)).toBe('dirty')
    expect(isSessionBlueprintDirty('bp1')).toBe(true)
    const stored = getSessionBlueprint('bp1') as any
    expect(stored.nodes.some((n: any) => n.id === 'n_new')).toBe(true)
    // 同 blueprintId 的另一颗引用即时共享内存定义
    expect((c2.data.subgraph as any).nodes.some((n: any) => n.id === 'n_new')).toBe(true)
    expect(c2.data.bpDirty).toBe(true)
    expect(statuses.some((s) => s.includes('Save Node Type'))).toBe(true)
    expect(n1.data.locked === false && n2.data.locked === false).toBe(true)
  })
})

describe('HDA 1:1 · 右键动作按 HDA 术语与锁态给出', () => {
  function menuFor(nodeData: Record<string, any>) {
    const node: any = { id: 'c1', type: '容器', data: nodeData }
    const contexts: { value: { items: any[] } | null } = { value: null }
    return import('./composable-use-context-menu.ts').then(({ useContextMenu }) => {
      const noop = () => {}
      const menu = useContextMenu({
        nodes: { value: [node] }, edges: { value: [] }, groups: { value: [] }, byCategory: { value: {} },
        contextMenu: contexts, setStatus: noop, pushHistory: noop, addGroup: noop,
        onSetNodeColor: noop, onSetNodeShape: noop, onResetNode: noop, onDuplicateNodes: noop,
        onConvertToSubgraph: noop, onCreateInstanceContainer: noop, onUpdateBlueprint: noop,
        onReloadFromBlueprint: noop, onUnbundle: noop, onExplodeContainer: noop, onToggleBlueprintLock: noop,
        onToggleBypass: noop, onToggleNodeFlag: noop, onOpenNodePage: noop, onFreezeNode: noop,
        onUnfreezeNode: noop, getLastResults: () => null, onRun: noop, enterSubgraphFromEvent: noop,
        createGroupFromSelection: noop, onInterfaceDisconnect: noop, alignSelection: noop,
        distributeHorizontally: noop, autoLayout: noop, pasteClipboard: noop, pasteAtPointer: noop,
        copySelection: noop, cutSelection: noop, flowPointAt: () => ({ x: 0, y: 0 }), getClipboard: () => null,
        onSave: noop, onSaveAsFile: noop, onExportWorkflow: noop, onImportWorkflow: noop,
      })
      menu.onNodeContextMenu({ event: { preventDefault() {}, stopPropagation() {}, clientX: 1, clientY: 1 }, node })
      return (contexts.value?.items || []).filter(Boolean).map((it: any) => String(it.label))
    })
  }

  it('锁定态：Allow Editing of Contents / Match Current Definition / Save Node Type / Type Properties / Increase Minor / Increase Major / Save As…', async () => {
    const labels = await menuFor({
      blueprintId: 'bp1', blueprintName: '演示', locked: true,
      subgraph: { version: 1, nodes: [{ id: 'n1' }], inputs: [], outputs: [] },
    })
    for (const want of [
      'Allow Editing of Contents（允许编辑内容）',
      'Match Current Definition（丢弃未保存改动并回锁）',
      'Save Node Type（保存到蓝图库）',
      'Type Properties…（类型属性）',
      'Increase Minor Version（兼容升级）',
      'Increase Major Version（破坏性改版）',
      'Save As…（另存为新蓝图）',
    ]) expect(labels).toContain(want)
    expect(labels.some((l) => l.includes('解锁这份蓝图'))).toBe(false)
    expect(labels.some((l) => l.startsWith('更新蓝图'))).toBe(false)
  })

  it('解锁态：不再给「解锁」，给「锁定（Lock Type）」与其余动作', async () => {
    const labels = await menuFor({
      blueprintId: 'bp1', blueprintName: '演示', locked: false, bpDirty: true,
      subgraph: { version: 1, nodes: [{ id: 'n1' }], inputs: [], outputs: [] },
    })
    expect(labels).toContain('锁定（Lock Type）')
    expect(labels.some((l) => l.startsWith('Allow Editing of Contents'))).toBe(false)
    expect(labels).toContain('Save Node Type（保存到蓝图库）')
    expect(labels).toContain('Match Current Definition（丢弃未保存改动并回锁）')
  })
})
