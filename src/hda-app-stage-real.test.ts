// @vitest-environment jsdom
/**
 * 真应用布局舞台端到端契约（模型 + RightPanel + RightSidePanel 转发壳 + AppDockLayout 恢复裁决）：
 * 证明舞台上看到的位置就是切到「应用」模式恢复出来的位置，调整的是同一份 appLayout。
 */
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import RightPanel from './ui-RightPanel.vue'
import RightSidePanel from './ui-RightSidePanel.vue'
import AppLayoutStage from './ui-AppLayoutStage.vue'
import HoudiniParamEditor from './ui-HoudiniParamEditor.vue'
import { NodePagePanel } from './node-content.ts'
import { useUiStore } from './ui-store.ts'
import { APP_LAYOUT_VERSION, isPresetLocked } from './core-zone-record.ts'
import { resolveLayoutToRestore } from './layout-policy.ts'
import {
  buildInitialStageLayout,
  computeStageGeometry,
  mergeStageViews,
  resizeStageSash,
  setStageActiveView,
  swapStageLeaves,
} from './hda-app-stage-model.ts'

function realNodes() {
  return [
    { id: 'n_sidebar', type: 'dsh.side', data: { title: 'DSH 会话导航', widgetValues: {} } },
    { id: 'n_dialog', type: 'dsh.chat', data: { title: 'DSH 对话面板', widgetValues: {} } },
    { id: 'n_input', type: 'dsh.input', data: { title: 'DSH 输入区', widgetValues: {} } },
    { id: 'n_start', type: 'dsh.start', data: { title: 'DSH 开始页', widgetValues: {} } },
  ]
}

/** 与 dsh-workflow 磁盘快照同构：左 280 | 中列(对话 564 + 输入 150) 398 | 右 502，presetLocked: true */
function dshPresetLayout() {
  return {
    presetLocked: true,
    __aziyaLayoutVersion: APP_LAYOUT_VERSION,
    __aziyaZones: { 'panel:n_sidebar': 'left', 'panel:n_dialog': 'center', 'panel:n_input': 'bottom', 'panel:n_start': 'right' },
    grid: {
      width: 1180, height: 714, orientation: 'HORIZONTAL',
      root: {
        type: 'branch',
        data: [
          { type: 'leaf', data: { views: ['panel:n_sidebar'], activeView: 'panel:n_sidebar', id: '201' }, size: 280 },
          {
            type: 'branch', size: 398,
            data: [
              { type: 'leaf', data: { views: ['panel:n_dialog'], activeView: 'panel:n_dialog', id: '202' }, size: 564 },
              { type: 'leaf', data: { views: ['panel:n_input'], activeView: 'panel:n_input', id: '203' }, size: 150 },
            ],
          },
          { type: 'leaf', data: { views: ['panel:n_start'], activeView: 'panel:n_start', id: '204' }, size: 502 },
        ],
      },
    },
    panels: {
      'panel:n_sidebar': { id: 'panel:n_sidebar', contentComponent: 'node-panel', params: { nodeId: 'n_sidebar' }, title: 'DSH 会话导航' },
      'panel:n_dialog': { id: 'panel:n_dialog', contentComponent: 'node-panel', params: { nodeId: 'n_dialog' }, title: 'DSH 对话面板' },
      'panel:n_input': { id: 'panel:n_input', contentComponent: 'node-panel', params: { nodeId: 'n_input' }, title: 'DSH 输入区' },
      'panel:n_start': { id: 'panel:n_start', contentComponent: 'node-panel', params: { nodeId: 'n_start' }, title: 'DSH 开始页' },
    },
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  window.__NODE_PAGE = 'dsh-workflow'
})
afterEach(() => {
  document.body.innerHTML = ''
  localStorage.clear()
})

describe('appLayout 树模型（与 dockview 深度轴向一致）', () => {
  it('1. 矩形比例精确对应 DSH 280 / (564+150) / 502 树结构，分隔线挂在正确边界', () => {
    const g = computeStageGeometry(dshPresetLayout())
    expect(g.leaves.map((l) => [l.activeView, l.rect.x, l.rect.y, l.rect.w, l.rect.h])).toEqual([
      ['panel:n_sidebar', 0, 0, 280, 714],
      ['panel:n_dialog', 280, 0, 398, 564],
      ['panel:n_input', 280, 564, 398, 150],
      ['panel:n_start', 678, 0, 502, 714],
    ])
    expect(g.sashes).toHaveLength(3)
    expect(g.sashes.map((s) => [s.axis, s.pos])).toEqual([['x', 280], ['x', 678], ['y', 564]])
  })

  it('2. resizeStageSash 调整兄弟槽 size 保持总和与拓扑，并保留版本号与 zone 侧车', () => {
    const before = dshPresetLayout()
    const next = resizeStageSash(before, [], 0, 40, 1180)!
    const g = computeStageGeometry(next)
    expect(g.leaves[0].rect.w).toBeCloseTo(320, 5)
    expect(g.leaves[1].rect.x).toBeCloseTo(320, 5)
    expect(g.leaves[1].rect.w).toBeCloseTo(358, 5)
    expect(g.leaves[3].rect.w).toBe(502)
    expect(next.grid.root.data.map((c: any) => c.size).reduce((a: number, b: number) => a + b, 0)).toBeCloseTo(1180, 5)
    expect(next.__aziyaLayoutVersion).toBe(APP_LAYOUT_VERSION)
    expect(next.__aziyaZones['panel:n_sidebar']).toBe('left')
    // 原对象不被 mutate
    expect(before.grid.root.data[0].size).toBe(280)
  })

  it('3. 标签切换 / 模块换位 / 合并标签全部落在真实 views/activeView 且保持分支深度', () => {
    const base = mergeStageViews(dshPresetLayout(), ['panel:n_input'], [1, 1], [1, 0])!
    // n_input 已并入对话所在 leaf，源 leaf 被摘除，中列只剩 1 个 leaf
    const g1 = computeStageGeometry(base)
    expect(g1.leaves).toHaveLength(3)
    expect(g1.leaves[1].views).toEqual(['panel:n_dialog', 'panel:n_input'])
    expect(g1.leaves[1].activeView).toBe('panel:n_input')
    expect(g1.leaves[1].rect.w).toBe(398)
    expect(g1.leaves[1].rect.h).toBe(714)

    expect(g1.leaves[1].path).toEqual([1, 0])
    const tabbed = setStageActiveView(base, g1.leaves[1].path, 'panel:n_dialog')!
    expect(computeStageGeometry(tabbed).leaves[1].activeView).toBe('panel:n_dialog')

    const swapped = swapStageLeaves(tabbed, [0], [2])!
    const gs = computeStageGeometry(swapped)
    // 槽位宽 280/502 留原位，内容互换 → 左栏变成 n_start（宽仍 280）
    expect(gs.leaves[0].activeView).toBe('panel:n_start')
    expect(gs.leaves[0].rect.w).toBe(280)
    expect(gs.leaves[2].activeView).toBe('panel:n_sidebar')
    expect(gs.leaves[2].rect.w).toBe(502)
  })
})

describe('RightPanel + RightSidePanel 真舞台写回与应用恢复同源', () => {
  function mountBlueprint(nodes = realNodes()) {
    const layout = dshPresetLayout()
    const ui = useUiStore()
    ui.setAppLayoutPresetLocked(true)
    ui.setAppLayout(layout)
    return mount(RightPanel, {
      props: {
        nodes: nodes.map((n) => ({ ...n, selected: false })),
        nodeDefs: {}, panelMode: 'node',
        blueprintSelf: { node: nodes[1], appPreview: { ok: true, blocks: [{ type: 'dsh.chat', label: '对话', presetId: 'dsh' }] } },
      },
      attachTo: document.body,
    })
  }

  it('4. 舞台模块数与真实 NodePagePanel 节点一一对应，拖分隔条写回 ui.appLayout 与 layoutAside', async () => {
    const ui = useUiStore()
    const w = mountBlueprint()
    await w.find('[data-rsp-stage-mode="app"]').trigger('click')
    const nps = w.findAllComponents(NodePagePanel)
    expect(nps.map((c) => c.props('node')?.id)).toEqual(['n_sidebar', 'n_dialog', 'n_input', 'n_start'])
    // 同一个真实节点对象引用，不是 JSON 拷贝出来的假块
    for (const np of nps) {
      expect(String(np.props('node')?.id).startsWith('hda-app-preview:')).toBe(false)
    }

    // 模拟左分隔条向右拖 60 屏幕 px（jsdom 下 scrollHost clientWidth=0 → fitScale = 360/1180）
    const sash = w.find('[data-als-sash]')
    expect(sash.exists()).toBe(true)
    const down = new Event('pointerdown')
    Object.assign(down, { clientX: 0, clientY: 0 })
    ;(sash.element as HTMLElement).dispatchEvent(down)
    const screenDelta = 60
    const modelDelta = screenDelta / (360 / 1180)
    const ev = new Event('pointermove')
    Object.assign(ev, { clientX: screenDelta, clientY: 0 })
    window.dispatchEvent(ev)
    window.dispatchEvent(new Event('pointerup'))
    await w.vm.$nextTick()

    const nextTree = ui.appLayout as any
    const geoAfter = computeStageGeometry(nextTree)
    expect(geoAfter.leaves[0].rect.w).toBeCloseTo(280 + modelDelta, 1)
    expect(geoAfter.leaves[1].rect.x).toBeCloseTo(280 + modelDelta, 1)

    // presetLocked 下 AppDockLayout 恢复裁决：source='user' 且 layout 就是舞台刚写的这一棵树
    const aside = localStorage.getItem('openaziya.userAppLayout.dsh-workflow')
    expect(aside).toBeTruthy()
    const resolution = resolveLayoutToRestore({
      preset: ui.appLayout, userAside: aside, locked: true, version: APP_LAYOUT_VERSION,
    })
    expect(resolution.source).toBe('user')
    expect(JSON.stringify(resolution.layout)).toBe(JSON.stringify(nextTree))
    expect(isPresetLocked(nextTree)).toBe(true)
    w.unmount()
  })

  it('5. 模块换位（标题拖到另一模块本体）直接交换 appLayout 槽位，切应用恢复同一布局', async () => {
    const ui = useUiStore()
    const w = mountBlueprint()
    await w.find('[data-rsp-stage-mode="app"]').trigger('click')
    const leaves = w.findAll('[data-als-leaf]')
    expect(leaves).toHaveLength(4)
    // 直接调用内部组件方法等价路径：通过模型 + apply emit 链验证右栏写口
    const next = swapStageLeaves(ui.appLayout, [0], [2])!
    await w.findComponent(AppLayoutStage).vm.$emit('apply', next)
    const after = computeStageGeometry(ui.appLayout)
    expect(after.leaves[0].activeView).toBe('panel:n_start')
    expect(after.leaves[0].rect.w).toBe(280)
    const movedSidebar = after.leaves.find((l) => l.activeView === 'panel:n_sidebar')!
    expect(movedSidebar).toBeTruthy()
    expect(movedSidebar.rect.w).toBe(502)
    expect(movedSidebar.rect.x).toBe(678)
    const resolution = resolveLayoutToRestore({
      preset: ui.appLayout,
      userAside: localStorage.getItem('openaziya.userAppLayout.dsh-workflow'),
      locked: true, version: APP_LAYOUT_VERSION,
    })
    expect(resolution.source).toBe('user')
    expect(computeStageGeometry(resolution.layout).leaves.map((l) => l.activeView))
      .toEqual(after.leaves.map((l) => l.activeView))
    w.unmount()
  })

  it('6. RightSidePanel 转发壳把 blueprintSelf/appPreview 传给 RightPanel（真机入口不再丢参）', async () => {
    const ui = useUiStore()
    const nodes = realNodes().map((n) => ({ ...n, selected: false }))
    const layout = dshPresetLayout()
    ui.setAppLayout(layout)
    const w = mount(RightSidePanel, {
      props: {
        nodes, nodeDefs: {},
        blueprintSelf: { node: nodes[1], appPreview: { ok: true, blocks: [{ type: 'dsh.chat', label: '对话', presetId: 'dsh' }] } },
      },
      attachTo: document.body,
    })
    expect(w.findComponent(RightPanel).props('blueprintSelf')?.node?.id).toBe('n_dialog')
    expect(w.find('[data-rsp-real-app-stage]').exists()).toBe(true)
    expect(w.findAllComponents(NodePagePanel)).toHaveLength(1)
    expect(w.findComponent(NodePagePanel).props('node')?.id).toBe('n_dialog')
    await w.find('[data-rsp-stage-mode="app"]').trigger('click')
    expect(w.findAllComponents(NodePagePanel)).toHaveLength(4)
    w.unmount()
  })

  it('7. 非锁定初始布局模型带标准 contentComponent 与 panel: 前缀 id', () => {
    const init = buildInitialStageLayout(realNodes(), { width: 1200, height: 800 })
    const geo = computeStageGeometry(init)
    expect(geo.leaves.length).toBe(4)
    expect(init.__aziyaLayoutVersion).toBe(APP_LAYOUT_VERSION)
    for (const l of geo.leaves) {
      expect(l.activeView.startsWith('panel:')).toBe(true)
      expect(init.panels[l.activeView]?.contentComponent).toBe('node-panel')
    }
  })

  it('8. 静态守卫：新舞台文件零裸 hex 颜色、零合成节点 id、不写 controlLayout', () => {
    for (const f of ['ui-AppLayoutStage.vue', 'hda-app-stage-model.ts']) {
      const s = readFileSync(`${__dirname}/${f}`, 'utf8')
      expect(s, f).not.toMatch(/#[0-9a-fA-F]{6}\b/)
      expect(s, f).not.toContain('hda-app-preview:')
      expect(s, f).not.toContain('controlLayout')
    }
  })
})
