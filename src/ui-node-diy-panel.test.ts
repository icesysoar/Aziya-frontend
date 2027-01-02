// @vitest-environment jsdom
/**
 * 全节点通用「游戏式换零件」DIY：
 * - 普通非蓝图/非 DSH 节点也有「DIY」页签，进页签即是该节点真实界面的换装舞台；
 * - 小白全程零代码：点皮肤卡 / 色板圆点 / 滑杆档位即可改，裸 CSS 与手写选择器默认收在折叠高级区；
 * - 支持只改这个 / 改所有同类、撤销重做、零件皮肤存库跨节点复用；
 * - 所有产出颜色严格为壳 var(--an-*) token。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import RightPanel from './ui-RightPanel.vue'
import DiyAppearanceEditor from './ui-DiyAppearanceEditor.vue'
import BlueprintDiyStage from './ui-BlueprintDiyStage.vue'
import { clearDiyAppearanceStyles } from './core-diy-appearance-runtime.ts'
import { useUiStore } from './ui-store.ts'
import { APP_LAYOUT_VERSION } from './core-zone-record.ts'

function assertOnlyShellTokenColors(spec: any): void {
  if (!spec) return
  const maps = [spec.root || {}, ...(Object.values(spec.rules || {}) as Record<string, string>[])]
  for (const m of maps) {
    for (const [prop, val] of Object.entries(m)) {
      if (['color', 'background', 'background-color', 'border-color'].includes(prop)) {
        expect(val, `${prop} 只能是壳 token`).toMatch(/^var\(--an-[a-z0-9-]+\)$/)
      }
      expect(String(val)).not.toMatch(/#[0-9a-fA-F]{3,8}/)
    }
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  clearDiyAppearanceStyles(document)
})
afterEach(() => {
  document.body.innerHTML = ''
  clearDiyAppearanceStyles(document)
  localStorage.clear()
})

describe('全节点通用 DIY 入口（面向所有节点，不只 Agent）', () => {
  it('1. 普通非 DSH 参数/工具节点出现「DIY」页签，舞台渲染该节点真实 data-diy-scope，高级代码默认折叠', async () => {
    const nodes = [
      { id: 'u1', type: 'util.array-sort', data: { title: '数组排序', widgetValues: {} }, selected: true },
      { id: 'u2', type: 'util.text-clean', data: { title: '文本清洗', widgetValues: {} }, selected: false },
    ]
    const w = mount(RightPanel, {
      props: { nodes, nodeDefs: {}, panelMode: 'node' },
      attachTo: document.body,
    })
    const diyTab = w.findAll('.rsp-tab').find((b) => b.text() === 'DIY')
    expect(diyTab, '普通节点应有 DIY 页签').toBeTruthy()
    await diyTab!.trigger('click')
    await w.vm.$nextTick()

    expect(w.find('[data-node-diy-panel]').exists()).toBe(true)
    expect(w.find('[data-bds-canvas]').attributes('data-diy-scope')).toBe('u1')
    const adv = w.find('[data-diy-advanced]')
    expect(adv.exists()).toBe(true)
    expect(adv.attributes('open')).toBeUndefined()
    expect(w.find('[data-diy-skin-list]').exists()).toBe(false) // 未选零件时不显示零件卡

    // 在舞台选中一个按钮零件 → 出现该类型专属皮肤与中文零件名
    w.findComponent(BlueprintDiyStage).vm.$emit('select-selector', 'button.run-btn', {
      borderRadius: '6px', fontSize: '13px', display: 'inline-block',
      partKind: 'button', partLabel: '按钮「运行」', groupSelector: 'button.tool-btn',
    })
    await w.vm.$nextTick()
    expect(w.find('[data-diy-focus-card]').text()).toContain('按钮「运行」')
    expect(w.find('[data-diy-skin-card="builtin:btn-pill-soft"]').exists()).toBe(true)

    // 一键换皮肤卡：直接写回真实节点 n.u1 的 diyAppearance.rules
    await w.find('[data-diy-skin-card="builtin:btn-pill-soft"]').trigger('click')
    let meta = w.emitted('update-node-meta') as any[]
    expect(meta.at(-1)?.[0]).toBe('u1')
    let spec = meta.at(-1)?.[1]?.diyAppearance
    expect(spec?.rules?.['button.run-btn']?.['border-radius']).toBe('999px')
    assertOnlyShellTokenColors(spec)

    // 色板圆点换底色（只点色块，不碰 token 名）
    await w.find('[data-diy-swatch-bg="--an-card"]').trigger('click')
    meta = w.emitted('update-node-meta') as any[]
    spec = meta.at(-1)?.[1]?.diyAppearance
    expect(spec?.rules?.['button.run-btn']?.['background-color']).toBe('var(--an-card)')
    assertOnlyShellTokenColors(spec)

    // 切到「改所有同类」后，修改落到同类分组选择器上
    await w.find('[data-diy-scope-group]').trigger('click')
    await w.find('[data-diy-weight="700"]').trigger('click')
    meta = w.emitted('update-node-meta') as any[]
    expect(meta.at(-1)?.[1]?.diyAppearance?.rules?.['button.tool-btn']?.['font-weight']).toBe('700')

    // 撤销一次：同类加粗被撤掉，只剩单零件的修改
    await w.find('[data-diy-undo]').trigger('click')
    meta = w.emitted('update-node-meta') as any[]
    expect(meta.at(-1)?.[1]?.diyAppearance?.rules?.['button.tool-btn']).toBeUndefined()
    expect(meta.at(-1)?.[1]?.diyAppearance?.rules?.['button.run-btn']?.['border-radius']).toBe('999px')

    // 换目标下拉切到另一个节点 u2，舞台 scope 与 DIY 写回目标同步切换
    await w.find('[data-diy-panel-target-select]').setValue('u2')
    await w.vm.$nextTick()
    expect(w.find('[data-bds-canvas]').attributes('data-diy-scope')).toBe('u2')
    w.findComponent(BlueprintDiyStage).vm.$emit('select-selector', '.txt', { fontSize: '12px', partKind: 'text' })
    await w.vm.$nextTick()
    await w.find('[data-diy-swatch-color="--an-primary"]').trigger('click')
    meta = w.emitted('update-node-meta') as any[]
    expect(meta.at(-1)?.[0]).toBe('u2')
    expect(meta.at(-1)?.[1]?.diyAppearance?.rules?.['.txt']?.color).toBe('var(--an-primary)')
    w.unmount()
  })

  it('2. 画布选中切换节点时 DIY 页签保持打开并自动跟随目标', async () => {
    const nodes = [
      { id: 'a1', type: 'core.file', data: { title: '读文件' }, selected: true },
      { id: 'a2', type: 'core.json', data: { title: '转 JSON' }, selected: false },
    ]
    const w = mount(RightPanel, {
      props: { nodes, nodeDefs: {}, panelMode: 'node' },
      attachTo: document.body,
    })
    const diyTab = w.findAll('.rsp-tab').find((b) => b.text() === 'DIY')!
    await diyTab.trigger('click')
    expect(w.find('[data-bds-canvas]').attributes('data-diy-scope')).toBe('a1')

    await w.setProps({ nodes: [{ ...nodes[0], selected: false }, { ...nodes[1], selected: true }] })
    await w.vm.$nextTick()
    expect(w.find('[data-node-diy-panel]').exists()).toBe(true)
    expect(w.find('[data-bds-canvas]').attributes('data-diy-scope')).toBe('a2')
    w.unmount()
  })
})

describe('零件皮肤复用与撤销重做（纯编辑器）', () => {
  it('2b. 平铺 DSH 布局图选中非布局普通节点时，DIY 页签存在且舞台锁定该普通节点而非默认板块', async () => {
    const ui = useUiStore()
    ui.setAppLayout({
      __aziyaLayoutVersion: APP_LAYOUT_VERSION,
      grid: { width: 1000, height: 600, root: { type: 'leaf', data: { views: ['panel:n_input'], activeView: 'panel:n_input', id: '1' }, size: 1000 } },
      panels: { 'panel:n_input': { id: 'panel:n_input', contentComponent: 'node-panel', params: { nodeId: 'n_input' }, title: '输入区' } },
    })
    const nodes = [
      { id: 'n_input', type: 'canonical::composer::1', data: { title: '输入区' }, selected: false },
      { id: 'n_engine', type: 'dsh.engine', data: { title: '引擎' }, selected: true },
    ]
    const w = mount(RightPanel, { props: { nodes, nodeDefs: {}, panelMode: 'node' }, attachTo: document.body })
    const diyTab = w.findAll('.rsp-tab').find((b) => b.text() === 'DIY')
    expect(diyTab).toBeTruthy()
    await diyTab!.trigger('click')
    await w.vm.$nextTick()
    expect(w.find('[data-node-diy-panel]').exists()).toBe(true)
    expect(w.find('[data-node-diy-panel] [data-bds-canvas]').attributes('data-diy-scope')).toBe('n_engine')
    w.unmount()
  })

  it('3. 当前零件造型可存成自定义皮肤并在另一个节点/零件上一键套用', async () => {
    const e1 = mount(DiyAppearanceEditor, {
      props: {
        nodeId: 'nodeA',
        value: { version: 1, rules: { 'button.go': { 'border-radius': '18px', 'background-color': 'var(--an-primary)', color: 'var(--an-primary-foreground)' } } },
        focusSelector: 'button.go',
        focusElementStyle: { partKind: 'button', partLabel: '按钮「去」', borderRadius: '18px' },
      },
      attachTo: document.body,
    })
    await e1.find('[data-diy-skin-name]').setValue('我的品牌钮')
    await e1.find('[data-diy-save-skin]').trigger('click')
    const stored = JSON.parse(localStorage.getItem('openaziya.diyPartSkins.v1') || '[]')
    expect(stored).toHaveLength(1)
    const skinId = stored[0].id
    e1.unmount()

    // 另一个节点 nodeB 上点选另一个按钮，直接套用刚存的皮肤
    const e2 = mount(DiyAppearanceEditor, {
      props: {
        nodeId: 'nodeB',
        focusSelector: '.other-send',
        focusElementStyle: { partKind: 'button', partLabel: '按钮「发送」', borderRadius: '4px' },
      },
      attachTo: document.body,
    })
    const card = e2.find(`[data-diy-skin-card="${skinId}"]`)
    expect(card.exists()).toBe(true)
    await card.trigger('click')
    const last = (e2.emitted('update') || []).at(-1)?.[0] as any
    expect(last.rules['.other-send']).toMatchObject({
      'border-radius': '18px',
      'background-color': 'var(--an-primary)',
      color: 'var(--an-primary-foreground)',
    })
    assertOnlyShellTokenColors(last)
    e2.unmount()
  })

  it('4. 撤销 / 重做与还原默认完整可逆；面板整体圆角色板直接写 root', async () => {
    const e = mount(DiyAppearanceEditor, {
      props: { nodeId: 'nX', value: { version: 1, root: { 'border-radius': '8px' } } },
      attachTo: document.body,
    })
    await e.find('[data-diy-root-radius="14px"]').trigger('click')
    await e.find('[data-diy-root-radius="0px"]').trigger('click')
    let last = (e.emitted('update') || []).at(-1)?.[0] as any
    expect(last.root['border-radius']).toBe('0px')

    await e.find('[data-diy-undo]').trigger('click')
    last = (e.emitted('update') || []).at(-1)?.[0] as any
    expect(last.root['border-radius']).toBe('14px')

    await e.find('[data-diy-redo]').trigger('click')
    last = (e.emitted('update') || []).at(-1)?.[0] as any
    expect(last.root['border-radius']).toBe('0px')

    await e.find('[data-diy-root-bg-swatch="--an-popover"]').trigger('click')
    last = (e.emitted('update') || []).at(-1)?.[0] as any
    expect(last.root.background).toBe('var(--an-popover)')

    await e.find('[data-diy-reset]').trigger('click')
    expect((e.emitted('update') || []).at(-1)?.[0]).toBeNull()
    e.unmount()
  })
})
