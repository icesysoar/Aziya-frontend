// @vitest-environment jsdom
/**
 * 预览舞台 = DIY 外观工作台集成契约：
 * - 舞台与参数页共用真实模块、真实 nodeId（data-diy-scope）；
 * - DIY 外观编辑器写回真实节点 node.data.diyAppearance（update-node-meta）；
 * - 同一描述符编译出的作用域 CSS 同时作用在舞台模块与应用模式面板上。
 */
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import RightPanel from './ui-RightPanel.vue'
import DiyAppearanceEditor from './ui-DiyAppearanceEditor.vue'
import BlueprintDiyStage from './ui-BlueprintDiyStage.vue'
import { NodePagePanel } from './node-content.ts'
import { useUiStore } from './ui-store.ts'
import { APP_LAYOUT_VERSION } from './core-zone-record.ts'
import { clearDiyAppearanceStyles } from './core-diy-appearance-runtime.ts'
import { selectorForElement } from './stage-element-selector.ts'

function realNodes() {
  return [
    { id: 'n_sidebar', type: 'dsh.side', data: { title: '会话导航', widgetValues: {} } },
    { id: 'n_dialog', type: 'dsh.chat', data: { title: '对话面板', widgetValues: {} } },
    { id: 'n_input', type: 'dsh.input', data: { title: '输入区', widgetValues: {} } },
    { id: 'n_start', type: 'dsh.start', data: { title: '开始页', widgetValues: {} } },
  ]
}

function presetLayout() {
  return {
    presetLocked: true,
    __aziyaLayoutVersion: APP_LAYOUT_VERSION,
    grid: {
      width: 1180, height: 714,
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
      'panel:n_sidebar': { id: 'panel:n_sidebar', contentComponent: 'node-panel', params: { nodeId: 'n_sidebar' }, title: '会话导航' },
      'panel:n_dialog': { id: 'panel:n_dialog', contentComponent: 'node-panel', params: { nodeId: 'n_dialog' }, title: '对话面板' },
      'panel:n_input': { id: 'panel:n_input', contentComponent: 'node-panel', params: { nodeId: 'n_input' }, title: '输入区' },
      'panel:n_start': { id: 'panel:n_start', contentComponent: 'node-panel', params: { nodeId: 'n_start' }, title: '开始页' },
    },
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  window.__NODE_PAGE = 'dsh-workflow'
  clearDiyAppearanceStyles(document)
})
afterEach(() => {
  document.body.innerHTML = ''
  clearDiyAppearanceStyles(document)
  localStorage.clear()
})

describe('ui-DiyAppearanceEditor 通用造型编辑器', () => {
  it('1. 背景表面下拉只写壳 token var(--an-*)；圆角输入自由值直接写 root', async () => {
    const w = mount(DiyAppearanceEditor, { props: { nodeId: 'n_input', nodeTitle: '输入区' } })
    const bg = w.find('[data-diy-token-bg]')
    await bg.setValue('--an-bg-soft')
    let events = w.emitted('update') || []
    expect(events.at(-1)?.[0]).toMatchObject({ root: { background: 'var(--an-bg-soft)' } })

    const radius = w.find('[data-diy-quick="radius"]')
    await radius.setValue('24px')
    events = w.emitted('update') || []
    expect(events.at(-1)?.[0]).toMatchObject({ root: { 'border-radius': '24px' } })
  })

  it('2. 规则里写裸颜色会被颜色铁律过滤掉，而 var(--an-*) 保留；重置 emit null', async () => {
    const w = mount(DiyAppearanceEditor, { props: { nodeId: 'n1', value: { version: 1, root: { 'border-radius': '8px' } } } })
    await w.find('[data-diy-add-rule]').trigger('click')
    // 加规则默认是 .card border-radius 12px；修改选择器与属性
    const selInput = w.find('[data-diy-rule-selector="0"]')
    await selInput.setValue('.inner-btn')
    const propInput = w.find('[data-diy-decl-prop="0-0"]')
    await propInput.setValue('color')
    const valInput = w.find('[data-diy-decl-val="0-0"]')
    await valInput.setValue('#123456')
    let last = (w.emitted('update') || []).at(-1)?.[0] as any
    expect(last.rules?.['.inner-btn']).toBeUndefined()

    await valInput.setValue('var(--an-primary)')
    last = (w.emitted('update') || []).at(-1)?.[0] as any
    expect(last.rules?.['.inner-btn']?.color).toBe('var(--an-primary)')

    await w.find('[data-diy-reset]').trigger('click')
    expect((w.emitted('update') || []).at(-1)?.[0]).toBeNull()
  })

  it('3. 套用内置 DSH 造型方案与保存自定义方案到方案库', async () => {
    const w = mount(DiyAppearanceEditor, { props: { nodeId: 'n1' } })
    const sel = w.find('[data-diy-preset-select]')
    await sel.setValue('builtin:dsh-1to1')
    await w.find('[data-diy-apply-preset]').trigger('click')
    const spec = (w.emitted('update') || []).at(-1)?.[0] as any
    expect(spec).toBeTruthy()
    expect(spec.rules['[data-az-el="composer.frame"], .composer-card, [class*="composerFrame"]']['border-radius']).toBe('20px')

    await w.setProps({ value: spec })
    await w.find('[data-diy-preset-name]').setValue('复用方案甲')
    await w.find('[data-diy-save-preset]').trigger('click')
    expect(JSON.stringify(localStorage.getItem('openaziya.diyAppearancePresets.v1'))).toContain('复用方案甲')
  })
})

describe('RightPanel 舞台 + 外观 DIY 集成', () => {
  it('4. 参数页真舞台下方挂外观 DIY：默认目标为首个舞台模块，写回走 update-node-meta 到真实节点 id', async () => {
    const ui = useUiStore()
    ui.setAppLayout(presetLayout())
    const nodes = realNodes()
    const w = mount(RightPanel, {
      props: {
        nodes: nodes.map((n) => ({ ...n, selected: false })),
        nodeDefs: {}, panelMode: 'node',
        blueprintSelf: { node: nodes[1], appPreview: { ok: true, blocks: [{ type: 'dsh.chat', label: '对话', presetId: 'dsh' }] } },
      },
      attachTo: document.body,
    })
    expect(w.find('[data-rsp-real-app-stage]').exists()).toBe(true)
    expect(w.find('[data-rsp-stage-diy]').exists()).toBe(true)
    // 默认只摆对应的那一个蓝图板块（blueprintSelf.node = n_dialog），其画布带真实 nodeId 的 data-diy-scope
    expect(w.findAll('.als-panel')).toHaveLength(0)
    const bdsCanvas = w.find('[data-bds-canvas]')
    expect(bdsCanvas.exists()).toBe(true)
    expect(bdsCanvas.attributes('data-diy-scope')).toBe('n_dialog')

    // 切目标下拉换到 n_input 这一块
    const targetSel = w.find('[data-diy-target-select]')
    expect((targetSel.element as HTMLSelectElement).value).toBe('n_dialog')
    await targetSel.setValue('n_input')

    const editor = w.findComponent(DiyAppearanceEditor)
    expect(editor.exists()).toBe(true)
    expect(editor.props('nodeId')).toBe('n_input')
    editor.vm.$emit('update', { version: 1, root: { 'border-radius': '28px' } })
    await w.vm.$nextTick()
    const meta = w.emitted('update-node-meta') as any[]
    expect(meta.at(-1)).toEqual(['n_input', { diyAppearance: { version: 1, root: { 'border-radius': '28px' } } }])
  })

  it('5. 把 diyAppearance 写到节点后，运行时样式表立即生成对应作用域 CSS（舞台与应用同源）', async () => {
    const ui = useUiStore()
    ui.setAppLayout(presetLayout())
    const nodes = realNodes()
    const w = mount(RightPanel, {
      props: {
        nodes: nodes.map((n) => ({
          ...n, selected: false,
          data: { ...n.data, diyAppearance: n.id === 'n_dialog' ? { version: 1, root: { 'border-radius': '18px', background: 'var(--an-bg-soft)' } } : undefined },
        })),
        nodeDefs: {}, panelMode: 'node',
        blueprintSelf: { node: nodes[1], appPreview: { ok: true, blocks: [{ type: 'dsh.chat', label: '对话', presetId: 'dsh' }] } },
      },
      attachTo: document.body,
    })
    await w.vm.$nextTick()
    const sheet = document.head.querySelector('style[data-diy-appearance-sheet]') as HTMLStyleElement
    expect(sheet).toBeTruthy()
    expect(sheet.textContent).toContain('[data-diy-scope="n_dialog"]')
    expect(sheet.textContent).toContain('border-radius:18px')
    expect(sheet.textContent).toContain('background:var(--an-bg-soft)')
    expect(w.findAllComponents(NodePagePanel).map((c) => c.props('node')?.id)).toContain('n_dialog')

    // 应用模式面板壳与舞台共用同一属性钩子与同一 runtime
    const dockSrc = readFileSync('src/ui-DockNodePanel.vue', 'utf8')
    expect(dockSrc).toContain(':data-diy-scope="panelNodeId"')
    expect(dockSrc).toContain('upsertDiyAppearanceScope')
  })
})

describe('舞台与首次应用恢复同源裁决', () => {
  it('6. locked 布局存在旧 layoutAside 时，舞台直接显示应用模式将恢复的 layoutAside 而非 preset', async () => {
    const ui = useUiStore()
    const preset = presetLayout()
    ui.setAppLayout(preset)
    ui.appLayoutPresetLocked = true
    const asideLayout = JSON.parse(JSON.stringify(preset))
    asideLayout.grid.root.data[0].size = 310
    asideLayout.grid.root.data[2].size = 472
    localStorage.setItem('openaziya.userAppLayout.dsh-workflow', JSON.stringify(asideLayout))

    const nodes = realNodes()
    const w = mount(RightPanel, {
      props: {
        nodes: nodes.map((n) => ({ ...n, selected: false })),
        nodeDefs: {}, panelMode: 'node',
        blueprintSelf: { node: nodes[1], appPreview: { ok: true, blocks: [{ type: 'dsh.chat', label: '对话', presetId: 'dsh' }] } },
      },
      attachTo: document.body,
    })
    await w.find('[data-rsp-stage-mode="app"]').trigger('click')
    const firstLeaf = w.find('.als-leaf')
    // 左列宽应为 310 而非 preset 的 280（rect-w 属性记录模型像素宽度）
    expect(Number(firstLeaf.attributes('data-rect-w'))).toBe(310)
  })
})

describe('单蓝图板块舞台点选元素 DIY（点哪改哪）', () => {
  it('7. selectorForElement 优先 data-az 属性、过滤状态类、生成直接父子链', () => {
    const root = document.createElement('div')
    root.innerHTML = '<section class="wrap"><button class="btn primary is-active">A</button><button class="btn">B</button></section>'
    document.body.appendChild(root)
    const btnA = root.querySelector('button')!
    const sel = selectorForElement(btnA, root)
    expect(sel).toBe('section.wrap > button.btn.primary:nth-of-type(1)')
    expect(selectorForElement(root, root)).toBe('')

    const b2 = document.createElement('div')
    b2.innerHTML = '<div data-az-el="composer.btn.send" class="x">S</div>'
    document.body.appendChild(b2)
    expect(selectorForElement(b2.querySelector('[data-az-el]'), b2)).toBe('[data-az-el="composer.btn.send"]')
    document.body.innerHTML = ''
  })

  it('8. 舞台点选内部元素上抛 selector 与当前样式；编辑器一键圆角/背景立即改 rules[selector]', async () => {
    const node = { id: 'mod_x', type: 'canonical::composer::1', data: { title: '板块X', widgetValues: {} } }
    const stage = mount(BlueprintDiyStage, { props: { node }, attachTo: document.body })
    // 模拟内部真实元素
    const canvas = stage.find('[data-bds-canvas]').element as HTMLElement
    const inner = document.createElement('button')
    inner.className = 'inner-send'
    inner.style.borderRadius = '10px'
    inner.textContent = '发送'
    canvas.appendChild(inner)

    let outsideClicked = 0
    const onBodyClick = (): void => { outsideClicked++ }
    document.body.addEventListener('click', onBodyClick)
    await stage.vm.$nextTick()
    const evt = new MouseEvent('click', { bubbles: true, cancelable: true })
    inner.dispatchEvent(evt)
    await stage.vm.$nextTick()
    document.body.removeEventListener('click', onBodyClick)
    expect(outsideClicked).toBe(0)

    const emitted = stage.emitted('select-selector') as any[]
    expect(emitted.length).toBeGreaterThan(0)
    const [sel, summary] = emitted.at(-1)
    expect(sel).toContain('inner-send')
    expect(summary.borderRadius).toBeTruthy()
    expect(document.querySelector('[data-bds-picked-box]')).toBeTruthy()
    stage.unmount()

    // 编辑器消费 focusSelector：圆角 +4 与选壳背景 token
    const ed = mount(DiyAppearanceEditor, {
      props: { nodeId: 'mod_x', focusSelector: sel, focusElementStyle: { borderRadius: '10px', padding: '8px', fontSize: '13px', display: 'flex' } },
      attachTo: document.body,
    })
    await ed.find('[data-diy-focus-radius-inc]').trigger('click')
    let last = (ed.emitted('update') || []).at(-1)?.[0] as any
    expect(last.rules[sel]['border-radius']).toBe('14px')

    await ed.find('[data-diy-focus-bg]').setValue('--an-bg-soft')
    last = (ed.emitted('update') || []).at(-1)?.[0] as any
    expect(last.rules[sel]['background-color']).toBe('var(--an-bg-soft)')

    await ed.find('[data-diy-focus-toggle-hide]').trigger('click')
    last = (ed.emitted('update') || []).at(-1)?.[0] as any
    expect(last.rules[sel]['display']).toBe('none')

    await ed.find('[data-diy-focus-clear]').trigger('click')
    last = (ed.emitted('update') || []).at(-1)?.[0] as any
    expect(last?.rules?.[sel]).toBeUndefined()
    expect(outsideClicked).toBe(0)
    ed.unmount()
  })

  it('9. RightPanel 默认蓝图板块舞台里选中元素 DIY 写回该蓝图节点的 diyAppearance', async () => {
    const ui = useUiStore()
    ui.setAppLayout(presetLayout())
    const nodes = realNodes()
    const w = mount(RightPanel, {
      props: {
        nodes: nodes.map((n) => ({ ...n, selected: false })),
        nodeDefs: {}, panelMode: 'node',
        blueprintSelf: { node: nodes[1], appPreview: { ok: true, blocks: [{ type: 'dsh.chat', label: '对话', presetId: 'dsh' }] } },
      },
      attachTo: document.body,
    })
    expect(w.findAllComponents(NodePagePanel)).toHaveLength(1)
    expect(w.findComponent(NodePagePanel).props('node')?.id).toBe('n_dialog')

    w.findComponent(BlueprintDiyStage).vm.$emit('select-selector', '.composer-card', { borderRadius: '12px', padding: '10px', fontSize: '14px', display: 'block' })
    await w.vm.$nextTick()
    expect(w.find('[data-diy-focus-card]').exists()).toBe(true)
    await w.find('[data-diy-focus-radius-pill]').trigger('click')
    const meta = w.emitted('update-node-meta') as any[]
    expect(meta.at(-1)?.[0]).toBe('n_dialog')
    expect(meta.at(-1)?.[1]?.diyAppearance?.rules?.['.composer-card']?.['border-radius']).toBe('999px')
  })
})
