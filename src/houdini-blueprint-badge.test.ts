// @vitest-environment jsdom
// houdini-blueprint-badge.test.ts — 票05：蓝图壳撤下巴，改 Houdini 名字下一行小圆点徽标
// 锁三条：① DOM/样式无下巴残留、节点高度不被下巴撑高；② 小圆点徽标三态可辨且点击与右键同语义；③ 双击瓦片进子图 / 选中黄框 / 普通节点外观不变。
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { blueprintBadgeOf, toggleBlueprintLock, blueprintBadgeStateOf } from './blueprint-lock-state.ts'
// 先加载节点注册表：避免 ui-store ⇄ node-registry ⇄ container-node 的循环在动态 import 时先撞上 markRaw(undefined)
import './node-registry.ts'

const read = (f: string) => readFileSync(resolve(process.cwd(), 'src', f), 'utf8')

async function mountBlueprint(data: Record<string, unknown>, selected = false) {
  setActivePinia(createPinia())
  const BlueprintNode = (await import('./node-blueprint-container-node.ts')).default
  const props = {
    id: 'bp-node-1',
    selected,
    data: {
      blueprintId: 'bp1',
      blueprintName: '城市清理',
      bpVersion: 1,
      subgraph: { nodes: [{ id: 'n1', type: 'util.text-clean' }], inputs: [], outputs: [] },
      inputs: [],
      outputs: [],
      ...data,
    },
  }
  const wrapper = mount(BlueprintNode as any, {
    props,
    global: { plugins: [createPinia()] },
  })
  return { wrapper, props }
}

describe('票05 · 蓝图壳下巴退役（DOM 与样式零残留）', () => {
  const css = read('node-alpha-node-layout-fix.css')
  const ts = read('node-blueprint-container-node.ts')

  it('CSS 与源码里没有 .alpha-node__bp-chin / chinButton / 下巴两颗钮的残留', () => {
    expect(css).not.toContain('.alpha-node__bp-chin')
    expect(ts).not.toContain('alpha-node__bp-chin')
    expect(ts).not.toContain('chinButton')
    expect(ts).not.toContain('alpha-node__bp-corner')
    expect(ts).not.toContain('alpha-node__bp-lock')
    expect(css).not.toMatch(/\.alpha-node--bp-tile \.alpha-node__bp-(lock|corner|enter)\b/)
  })

  it('蓝图壳规则仍是「同一颗瓦片」：根 height:auto、无下巴段；瓦片固定 --an-tile-h', () => {
    expect(css).toMatch(/\.node-editor-shell \.alpha-node\.alpha-node--bp-tile\s*\{[^}]*height:\s*auto\s*!important[^}]*min-height:\s*0\s*!important/)
    expect(css).toMatch(/\.node-editor-shell \.alpha-node--bp-tile \.alpha-node__tile\s*\{[^}]*flex:\s*0 0 var\(--an-tile-h\)[^}]*height:\s*var\(--an-tile-h\)/)
    // 根的 flex 列里除了瓦片不再有第二段（下巴）参与高度
    expect(css).not.toMatch(/\.alpha-node--bp-tile \.alpha-node__bp-chin/)
  })

  it('组件渲染 DOM 里没有下巴元素，只剩瓦片 + 小圆点徽标', async () => {
    const { wrapper } = await mountBlueprint({ locked: true })
    expect(wrapper.find('.alpha-node__bp-chin').exists()).toBe(false)
    expect(wrapper.find('.alpha-node__bp-lock').exists()).toBe(false)
    expect(wrapper.find('.alpha-node__bp-corner').exists()).toBe(false)
    expect(wrapper.find('.alpha-node__bp-badge').exists()).toBe(true)
    expect(wrapper.findAll('.alpha-node__tile').length).toBe(1)
    wrapper.unmount()
  })
})

describe('票05 · 名字下一行小圆点徽标（三态 + 点击切锁与右键同语义）', () => {
  const css = read('node-alpha-node-layout-fix.css')

  it('CSS：徽标绝对定位在名字下一行（与 Houdini Badges 行同坐标），不占节点高度', () => {
    expect(css).toMatch(/\.alpha-node--bp-tile \.alpha-node__bp-badge\s*\{[^}]*position:\s*absolute[^}]*left:\s*calc\(100% \+ 9px\)[^}]*top:\s*calc\(50% \+ 9px\)/)
    expect(css).toMatch(/\.alpha-node--bp-tile \.alpha-node__bp-badge-dot\s*\{[^}]*width:\s*7px[^}]*height:\s*7px[^}]*border-radius:\s*50%/)
    // 实心 = 锁定；脏态未保存点 = 蓝点
    expect(css).toMatch(/\.alpha-node--bp-tile \.alpha-node__bp-badge--locked \.alpha-node__bp-badge-dot\s*\{[^}]*background:\s*var\(--an-nodeinfo-value\)/)
    expect(css).toMatch(/\.alpha-node--bp-tile \.alpha-node__bp-dirty-dot\s*\{[^}]*border-radius:\s*50%[^}]*background:\s*var\(--an-node-summary\)/)
  })

  it('判据 blueprintBadgeOf：dot 三态互斥（solid/hollow/unsaved），toggle 与右键一致（dirty 不静默丢）', () => {
    const locked = blueprintBadgeOf({ locked: true })
    expect(locked.dot).toBe('solid')
    expect(locked.toggle).toBe('unlock')
    const unlocked = blueprintBadgeOf({ locked: false })
    expect(unlocked.dot).toBe('hollow')
    expect(unlocked.toggle).toBe('lock')
    const dirty = blueprintBadgeOf({ locked: false, bpDirty: true })
    expect(dirty.dot).toBe('unsaved')
    expect(dirty.toggle).toBe(null)
  })

  it('toggleBlueprintLock：锁 → 解锁并清未保存标记；解锁且干净 → 回锁；脏态 → 拒绝且不动数据', () => {
    const a: Record<string, unknown> = { locked: true, bpDirty: true }
    expect(toggleBlueprintLock(a)).toBe('unlock')
    expect(a.locked).toBe(false)
    expect(a.bpDirty).toBe(false)
    expect(toggleBlueprintLock(a)).toBe('lock')
    expect(a.locked).toBe(true)

    const b: Record<string, unknown> = { locked: false, bpDirty: true }
    expect(toggleBlueprintLock(b)).toBe('blocked')
    expect(blueprintBadgeStateOf(b)).toBe('dirty')
    expect(b.locked).toBe(false)
    expect(b.bpDirty).toBe(true)
  })

  it('挂载：徽标随三态显示 data-badge-state 与未保存点（未保存点只在 dirty 出现）', async () => {
    for (const [locked, bpDirty, expected] of [
      [true, false, 'locked'], [false, false, 'unlocked'], [false, true, 'dirty'],
    ] as Array<[boolean, boolean, string]>) {
      const { wrapper } = await mountBlueprint({ locked, bpDirty })
      const badge = wrapper.find('.alpha-node__bp-badge')
      expect(badge.exists()).toBe(true)
      expect(badge.attributes('data-badge-state')).toBe(expected)
      expect(badge.find('.alpha-node__bp-badge-dot').exists()).toBe(true)
      expect(badge.find('.alpha-node__bp-dirty-dot').exists()).toBe(expected === 'dirty')
      expect(badge.classes()).toContain('alpha-node__bp-badge--' + expected)
      expect(badge.classes()).toContain('nodrag')
      // 悬停说明仍读 Houdini 那一份 hint（锁定时提 Allow Editing of Contents）
      expect(String(badge.attributes('title'))).toContain(expected === 'locked' ? 'Allow Editing of Contents' : '已解锁')
      wrapper.unmount()
    }
  })

  it('点击徽标 = 切锁（与右键同一语义）：锁定 → 解锁；解锁干净 → 回锁；脏态点不动、不丢改动', async () => {
    const lockedMount = await mountBlueprint({ locked: true })
    const badgeL = lockedMount.wrapper.find('.alpha-node__bp-badge')
    await badgeL.trigger('click')
    expect((lockedMount.props.data as any).locked).toBe(false)
    expect((lockedMount.props.data as any).bpDirty).toBe(false)
    // 解锁且干净 → 再点回锁
    await badgeL.trigger('click')
    expect((lockedMount.props.data as any).locked).toBe(true)
    lockedMount.wrapper.unmount()

    const dirtyMount = await mountBlueprint({ locked: false, bpDirty: true })
    await dirtyMount.wrapper.find('.alpha-node__bp-badge').trigger('click')
    expect((dirtyMount.props.data as any).locked).toBe(false)
    expect((dirtyMount.props.data as any).bpDirty).toBe(true)
    dirtyMount.wrapper.unmount()
  })
})

describe('票05 · 不进破坏旧交互：双击瓦片进子图、选中黄框/普通外观不变', () => {
  it('双击瓦片仍派发 alpha-enter-subgraph（走 subgraphEnterDetail 同一构造）；双击徽标不触发进入', async () => {
    const { wrapper } = await mountBlueprint({ locked: true })
    const events: Array<Record<string, unknown>> = []
    const onEnter = (e: Event) => events.push((e as CustomEvent).detail as Record<string, unknown>)
    window.addEventListener('alpha-enter-subgraph', onEnter as EventListener)
    try {
      await wrapper.find('.alpha-node__bp-badge').trigger('dblclick')
      expect(events.length).toBe(0)
      await wrapper.find('.alpha-node__tile').trigger('dblclick')
      expect(events.length).toBe(1)
      expect(String(events[0].nodeId)).toBe('bp-node-1')
      expect(String(events[0].blueprintId)).toBe('bp1')
    } finally {
      window.removeEventListener('alpha-enter-subgraph', onEnter as EventListener)
      wrapper.unmount()
    }
  })

  it('选中走普通节点同一条环 token（--an-node-flag-ring），不再用专属黄框', async () => {
    const { wrapper } = await mountBlueprint({ locked: true }, true)
    expect(wrapper.find('.alpha-node').classes()).toContain('alpha-node--selected')
    expect(wrapper.find('.alpha-node').classes()).toContain('alpha-node--blueprint')
    expect(wrapper.find('.alpha-node').classes()).toContain('alpha-node--bp-tile')
    const css = read('node-alpha-node-layout-fix.css')
    expect(css).not.toMatch(/\.alpha-node--bp-tile\.alpha-node--selected \.alpha-node__plate-outline/)
    expect(css).toMatch(/\.alpha-node--bp-tile \.alpha-node__plate-outline\s*\{[^}]*stroke:\s*var\(--an-node-flag-ring,\s*transparent\)/)
    // 普通节点板体规则仍在（--node-bg/--an-card）
    expect(css).toMatch(/\.node-editor-shell \.alpha-node__plate-body\s*\{[^}]*fill:\s*var\(--node-bg,\s*var\(--an-card\)\)/)
    wrapper.unmount()
  })
})
