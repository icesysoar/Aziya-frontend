// @vitest-environment jsdom
// R6：Houdini 21 navigate.txt:67-76 位置历史（Alt+←/→）与 ` 快速切回上一个视图
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick, ref } from 'vue'

function makeContainer(id: string, innerNodes: any[]) {
  return {
    id, type: '容器', position: { x: 0, y: 0 },
    data: {
      subgraph: {
        id: 'sub_' + id, name: id, version: 1, inputs: [], outputs: [],
        nodes: innerNodes, links: [],
      },
    },
  }
}

async function setup() {
  const { useSubgraphNavigation } = await import('./composable-use-subgraph-navigation.ts')
  const { subgraphEnterDetail } = await import('./node-subgraph-container.ts')
  const leaf = { id: 'leaf', type: 'util.text-trim', data: { label: '叶' }, position: { x: 0, y: 0 } }
  const c2 = makeContainer('c2', [leaf])
  const c1 = makeContainer('c1', [c2])
  const nodes = ref<any[]>([c1])
  const edges = ref<any[]>([])
  const statuses: string[] = []
  let viewport: { x: number; y: number; zoom: number } | null = { x: 1, y: 2, zoom: 1 }
  const writes: Array<{ x: number; y: number; zoom: number }> = []
  const vm = useSubgraphNavigation({
    nodes, edges, workflowName: ref('页'),
    batchUpdate: (fn: () => void) => fn(),
    setStatus: (t: string) => statuses.push(t),
    readViewport: () => (viewport ? { ...viewport } : null),
    writeViewport: (vp) => { viewport = { ...vp }; writes.push({ ...vp }) },
  })
  const enter = (node: any) => vm.enterSubgraphFromEvent(subgraphEnterDetail(node))
  const path = () => vm._subgraphStack.value.map((s: any) => s.id).join('>')
  return { vm, nodes, edges, statuses, enter, path, setView: (v: any) => { viewport = v }, viewport: () => viewport, writes }
}

describe('R6 · 位置历史（Alt+← / Alt+→）', () => {
  beforeEach(() => { setActivePinia(createPinia()) })
  afterEach(() => { vi.restoreAllMocks() })

  it('进入两层后 Alt+← 回顶层、Alt+→ 再进回第二层；视口跟着还原', async () => {
    const s = await setup()
    s.enter(s.nodes.value[0])               // 顶层 → c1
    s.setView({ x: 10, y: 20, zoom: 1.5 })
    s.enter(s.nodes.value.find((n: any) => n.id === 'c2')) // c1 → c2
    s.setView({ x: 99, y: 88, zoom: 2 })
    expect(s.path()).toBe('c1>c2')
    expect(s.vm._navHistory.value.map((h: any) => h.layers.map((l: any) => l.id).join('>'))).toEqual(['', 'c1', 'c1>c2'])
    expect(s.vm._navHistoryIndex.value).toBe(2)

    // 退到上一个位置 c1
    expect(await s.vm.navHistoryBack()).toBe(true)
    expect(s.path()).toBe('c1')
    expect(s.vm._navHistoryIndex.value).toBe(1)
    await nextTick()
    expect(s.viewport()).toMatchObject({ x: 10, y: 20, zoom: 1.5 })
    expect(s.statuses.at(-1)).toContain('后退')

    // 再退到顶层
    expect(await s.vm.navHistoryBack()).toBe(true)
    expect(s.path()).toBe('')
    expect(s.nodes.value.some((n: any) => n.id === 'c1')).toBe(true)
    await nextTick()
    expect(s.viewport()).toMatchObject({ x: 1, y: 2, zoom: 1 })
    expect(await s.vm.navHistoryBack()).toBe(false)
    expect(s.statuses.at(-1)).toContain('第一个网络位置')

    // 前进回 c1、再回 c2
    expect(await s.vm.navHistoryForward()).toBe(true)
    expect(s.path()).toBe('c1')
    expect(await s.vm.navHistoryForward()).toBe(true)
    expect(s.path()).toBe('c1>c2')
    await nextTick()
    expect(s.viewport()).toMatchObject({ x: 99, y: 88, zoom: 2 })
    expect(await s.vm.navHistoryForward()).toBe(false)
    expect(s.statuses.at(-1)).toContain('最后一个网络位置')
  })

  it('后退后再新进入一层：前进分支被截断（浏览器语义）', async () => {
    const s = await setup()
    s.enter(s.nodes.value[0])
    await s.vm.navHistoryBack()
    expect(s.vm._navHistoryIndex.value).toBe(0)
    s.enter(s.nodes.value[0]) // 从顶层重新进 c1
    expect(s.path()).toBe('c1')
    expect(s.vm._navHistory.value.map((h: any) => h.layers.map((l: any) => l.id).join('>'))).toEqual(['', 'c1'])
    expect(s.vm._navHistoryIndex.value).toBe(1)
    expect(await s.vm.navHistoryForward()).toBe(false)
  })
})

describe('R6 · ` 快速切回上一个视图（来回切）', () => {
  beforeEach(() => { setActivePinia(createPinia()) })
  afterEach(() => { vi.restoreAllMocks() })

  it('没导航过时给提示；进入后按 ` 回顶层、再按 ` 切回子图与视口', async () => {
    const s = await setup()
    expect(await s.vm.navQuickView()).toBe(false)
    expect(s.statuses.at(-1)).toContain('还没有上一个视图')

    s.enter(s.nodes.value[0])
    s.setView({ x: 30, y: 40, zoom: 1.25 })
    expect(await s.vm.navQuickView()).toBe(true)
    expect(s.path()).toBe('')
    await nextTick()
    expect(s.viewport()).toMatchObject({ x: 1, y: 2, zoom: 1 })
    expect(s.statuses.at(-1)).toContain('上一个视图')

    expect(await s.vm.navQuickView()).toBe(true)
    expect(s.path()).toBe('c1')
    await nextTick()
    expect(s.viewport()).toMatchObject({ x: 30, y: 40, zoom: 1.25 })
  })

  it('窗口事件桥：alpha-nav-history-back / forward / quick-view 真驱动导航', async () => {
    const s = await setup()
    s.enter(s.nodes.value[0])
    window.dispatchEvent(new CustomEvent('alpha-nav-history-back'))
    await nextTick(); await nextTick()
    expect(s.path()).toBe('')
    window.dispatchEvent(new CustomEvent('alpha-nav-history-forward'))
    await nextTick(); await nextTick()
    expect(s.path()).toBe('c1')
    window.dispatchEvent(new CustomEvent('alpha-nav-quick-view'))
    await nextTick(); await nextTick()
    expect(s.path()).toBe('')
  })
})
