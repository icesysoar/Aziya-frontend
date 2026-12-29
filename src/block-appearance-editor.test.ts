// @vitest-environment jsdom
/**
 * T3 板块外观自由编辑器：
 * 基底预设 / 积木零件 / 控件（显隐·文案·图标·调序·菜单项）/ 几何布局 / CSS 变量与自定义 CSS /
 * 重置 / 归一化白名单 / props.value 同步。
 */
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import BlockAppearanceEditor from './ui-BlockAppearanceEditor.vue'

function mountEditor(props: Record<string, unknown> = {}) {
  return mount(BlockAppearanceEditor, { props: { blockType: 'composer', ...props } })
}

function lastUpdate(wrapper: ReturnType<typeof mountEditor>): any {
  const events = wrapper.emitted('update') as unknown[][] | undefined
  if (!events || !events.length) return undefined
  const last = events[events.length - 1]
  return last ? last[0] : undefined
}

describe('BlockAppearanceEditor 控件表与基底预设', () => {
  it('1. 4 种板块（canonical 身份）各渲染自己的控件表，不串台', () => {
    const tables: Array<[string, string, string[]]> = [
      ['canonical::composer::1', 'composer', ['plus', 'autoApprove', 'agent', 'model', 'microphone', 'send', 'footer']],
      ['canonical::session-list::1', 'sessionList', ['search', 'new', 'nav', 'footer']],
      ['canonical::conversation::1', 'conversation', ['header', 'welcome', 'ideShortcuts', 'empty']],
      ['canonical::context::1', 'context', ['quickActions', 'files', 'tools', 'tabs', 'empty']],
    ]
    const allIds = ['plus', 'autoApprove', 'agent', 'model', 'microphone', 'send', 'search', 'new', 'nav', 'footer', 'header', 'welcome', 'ideShortcuts', 'empty', 'quickActions', 'files', 'tools', 'tabs']
    for (const [blockType, short, ids] of tables) {
      const wrapper = mountEditor({ blockType })
      expect(wrapper.find('[data-block-appearance-editor]').exists()).toBe(true)
      expect(wrapper.find('[data-block-appearance-editor]').attributes('data-bae-block')).toBe(short)
      for (const id of ids) {
        expect(wrapper.find(`[data-bae-control="${short}.${id}"]`).exists(), `${short}.${id} 应渲染`).toBe(true)
        expect(wrapper.find(`[data-bae-visible="${short}.${id}"]`).exists(), `${short}.${id} 显隐`).toBe(true)
      }
      for (const id of allIds.filter((x) => !ids.includes(x))) {
        expect(wrapper.find(`[data-bae-control="${short}.${id}"]`).exists(), `${short}.${id} 不应串台`).toBe(false)
      }
      wrapper.unmount()
    }
  })

  it('2. 短名（sessionList/conversation/composer/context）兼容，5 套基底预设可选，presetId 作初始显示', () => {
    const wrapper = mountEditor({ blockType: 'sessionList', presetId: 'workbuddy', blockLabel: '我的会话栏' })
    expect(wrapper.find('[data-block-appearance-editor]').attributes('data-bae-block')).toBe('sessionList')
    expect(wrapper.text()).toContain('我的会话栏')
    const base = wrapper.find('[data-bae-base]')
    expect(base.exists()).toBe(true)
    const optionValues = base.findAll('option').map((o) => o.attributes('value'))
    expect(optionValues).toEqual(['fifth', 'workbuddy', 'deepseek', 'trae', 'evox'])
    expect((base.element as HTMLSelectElement).value).toBe('workbuddy')
    wrapper.unmount()
  })

  it('3. 切换基底预设写入 base，输出经归一化', async () => {
    const wrapper = mountEditor({ blockType: 'composer' })
    await wrapper.find('[data-bae-base]').setValue('trae')
    expect(lastUpdate(wrapper)).toEqual({ base: 'trae' })
    await wrapper.find('[data-bae-base]').setValue('deepseek')
    expect(lastUpdate(wrapper)).toEqual({ base: 'deepseek' })
    wrapper.unmount()
  })

  it('4. 零件/皮肤：按板块列适用子集，skin 与 parts 各自落位', async () => {
    const wb = mountEditor({ blockType: 'composer' })
    expect(wb.find('[data-bae-part="composer"]').exists()).toBe(true)
    expect(wb.find('[data-bae-part="actions"]').exists()).toBe(true)
    expect(wb.find('[data-bae-part="welcome"]').exists()).toBe(false)
    expect(wb.find('[data-bae-part="head"]').exists()).toBe(false)
    await wb.find('[data-bae-skin]').setValue('spacious')
    await wb.find('[data-bae-part="composer"]').setValue('pill')
    await wb.find('[data-bae-part="actions"]').setValue('vertical')
    await wb.find('[data-bae-part="density"]').setValue('compact')
    await wb.find('[data-bae-part="radius"]').setValue('lg')
    await wb.find('[data-bae-part="brand"]').setValue('MyShell')
    await wb.find('[data-bae-part="footer"]').setValue(true)
    const payload = lastUpdate(wb)
    expect(payload.skin).toBe('spacious')
    expect(payload.parts).toMatchObject({
      composer: 'pill', actions: 'vertical', density: 'compact', radius: 'lg', brand: 'MyShell', footer: true,
    })
    expect(payload.parts.head).toBeUndefined()
    wb.unmount()

    const ctx = mountEditor({ blockType: 'context' })
    expect(ctx.find('[data-bae-part="empty"]').exists()).toBe(true)
    expect(ctx.find('[data-bae-part="composer"]').exists()).toBe(false)
    expect(ctx.find('[data-bae-part="nav"]').exists()).toBe(false)
    ctx.unmount()
  })
})

describe('BlockAppearanceEditor 控件显隐 / 文案 / 调序 / 菜单项', () => {
  it('5. 切换显隐 emit 出嵌套 controls.<id>.visible', async () => {
    const wrapper = mountEditor({ blockType: 'canonical::composer::1' })
    const mic = wrapper.find('[data-bae-visible="composer.microphone"]')
    expect((mic.element as HTMLInputElement).checked).toBe(true)
    await mic.setValue(false)
    let payload = lastUpdate(wrapper)
    expect(payload.controls.microphone.visible).toBe(false)
    expect(payload.controls.microphone).not.toHaveProperty('label')

    await wrapper.find('[data-bae-visible="composer.send"]').setValue(false)
    payload = lastUpdate(wrapper)
    expect(payload.controls.send.visible).toBe(false)
    expect(payload.controls.microphone.visible).toBe(false)

    await wrapper.find('[data-bae-visible="composer.microphone"]').setValue(true)
    payload = lastUpdate(wrapper)
    expect(payload.controls.microphone.visible).toBe(true)
    expect(payload.controls.send.visible).toBe(false)
    wrapper.unmount()
  })

  it('6. 改文案与图标 emit 到 controls.<id>.label / icon', async () => {
    const wrapper = mountEditor({ blockType: 'composer' })
    await wrapper.find('[data-bae-label="composer.send"]').setValue('发送吧')
    let payload = lastUpdate(wrapper)
    expect(payload.controls.send.label).toBe('发送吧')
    await wrapper.find('[data-bae-icon="composer.plus"]').setValue('plus-icon')
    payload = lastUpdate(wrapper)
    expect(payload.controls.plus.icon).toBe('plus-icon')
    expect(payload.controls.send.label).toBe('发送吧')
    wrapper.unmount()
  })

  it('7. sessionList / context 的显隐与文案同样落到各自 controls', async () => {
    const wb = mountEditor({ blockType: 'sessionList' })
    await wb.find('[data-bae-visible="sessionList.search"]').setValue(false)
    await wb.find('[data-bae-label="sessionList.new"]').setValue('新建任务')
    const p1 = lastUpdate(wb)
    expect(p1.controls.search.visible).toBe(false)
    expect(p1.controls.new.label).toBe('新建任务')
    wb.unmount()

    const ctx = mountEditor({ blockType: 'context' })
    await ctx.find('[data-bae-visible="context.tabs"]').setValue(false)
    const p2 = lastUpdate(ctx)
    expect(p2.controls.tabs.visible).toBe(false)
    ctx.unmount()
  })

  it('8. 旧上下移按钮已移除，composer 由 C1 槽位网格写回 layout.slots 且保留既有 layout 字段与 order', async () => {
    const order = ['plus', 'autoApprove', 'agent', 'model', 'microphone', 'send', 'footer']
    const wrapper = mountEditor({
      blockType: 'composer',
      value: {
        order,
        layout: {
          align: 'center',
          gap: 8,
          slots: [
            { id: 'col1', control: 'plus' },
            { id: 'col2', control: 'send' },
          ],
        },
      },
    })
    expect(wrapper.find('[data-bae-up]').exists()).toBe(false)
    expect(wrapper.find('[data-bae-down]').exists()).toBe(false)
    expect(wrapper.find('[data-composer-slot-grid]').exists()).toBe(true)
    expect(wrapper.find('[data-composer-slot="col1"] [data-composer-slot-control="plus"]').exists()).toBe(true)
    expect(wrapper.find('[data-composer-slot="col2"] [data-composer-slot-control="send"]').exists()).toBe(true)

    await wrapper.find('[data-composer-slot-clear="col1"]').trigger('click')
    const payload = lastUpdate(wrapper)
    expect(payload.order).toEqual(order)
    expect(payload.layout.align).toBe('center')
    expect(payload.layout.gap).toBe(8)
    expect(payload.layout.slots).toEqual([
      { id: 'col1' },
      { id: 'col2', control: 'send' },
      { id: 'col3' },
      { id: 'col4' },
      { id: 'col5' },
      { id: 'col6' },
    ])
    wrapper.unmount()

    // 非 composer 板块不渲染槽位网格
    const fresh = mountEditor({ blockType: 'conversation' })
    expect(fresh.find('[data-composer-slot-grid]').exists()).toBe(false)
    fresh.unmount()
  })

  it('9. composer 菜单项增 / 改 / 删（tools / autoMenu / agentMenu / modelMenu）', async () => {
    const wrapper = mountEditor({
      blockType: 'composer',
      value: { menus: { tools: [{ id: 'attach', label: '附件' }] } },
    })
    expect(wrapper.find('[data-bae-menu-item="tools.0"]').exists()).toBe(true)
    expect((wrapper.find('[data-bae-menu-label="tools.0"]').element as HTMLInputElement).value).toBe('附件')

    await wrapper.find('[data-bae-menu-label="tools.0"]').setValue('上传附件')
    expect(lastUpdate(wrapper).menus.tools[0].label).toBe('上传附件')

    await wrapper.find('[data-bae-menu-add="tools"]').trigger('click')
    await nextTick()
    expect(wrapper.findAll('[data-bae-menu-item^="tools."]').length).toBe(2)
    await wrapper.find('[data-bae-menu-id="tools.1"]').setValue('skill')
    await wrapper.find('[data-bae-menu-label="tools.1"]').setValue('技能')
    await wrapper.find('[data-bae-menu-desc="tools.1"]').setValue('调用技能')
    await wrapper.find('[data-bae-menu-group="tools.1"]').setValue('工具')
    let payload = lastUpdate(wrapper)
    expect(payload.menus.tools[1]).toEqual({ id: 'skill', label: '技能', description: '调用技能', group: '工具' })

    await wrapper.find('[data-bae-menu-remove="tools.1"]').trigger('click')
    payload = lastUpdate(wrapper)
    expect(payload.menus.tools).toEqual([{ id: 'attach', label: '上传附件' }])

    // autoMenu / agentMenu / modelMenu 都挂到各自菜单键
    await wrapper.find('[data-bae-menu-add="autoMenu"]').trigger('click')
    await wrapper.find('[data-bae-menu-id="autoMenu.0"]').setValue('auto')
    await wrapper.find('[data-bae-menu-label="autoMenu.0"]').setValue('自动审批')
    await wrapper.find('[data-bae-menu-add="agentMenu"]').trigger('click')
    await wrapper.find('[data-bae-menu-id="agentMenu.0"]').setValue('default')
    await wrapper.find('[data-bae-menu-label="agentMenu.0"]').setValue('默认 Agent')
    await wrapper.find('[data-bae-menu-add="modelMenu"]').trigger('click')
    await wrapper.find('[data-bae-menu-id="modelMenu.0"]').setValue('hy4.1-flash')
    await wrapper.find('[data-bae-menu-label="modelMenu.0"]').setValue('Hy4.1 flash')
    await wrapper.find('[data-bae-menu-group="modelMenu.0"]').setValue('腾讯混元')
    payload = lastUpdate(wrapper)
    expect(payload.menus.autoMenu).toEqual([{ id: 'auto', label: '自动审批' }])
    expect(payload.menus.agentMenu).toEqual([{ id: 'default', label: '默认 Agent' }])
    expect(payload.menus.modelMenu).toEqual([{ id: 'hy4.1-flash', label: 'Hy4.1 flash', group: '腾讯混元' }])
    wrapper.unmount()

    // 非 composer 板块不出现菜单编辑
    const sl = mountEditor({ blockType: 'sessionList' })
    expect(sl.find('[data-bae-menu-add]').exists()).toBe(false)
    sl.unmount()
  })
})

describe('BlockAppearanceEditor 几何布局 / 样式 / 重置 / 同步', () => {
  it('10. 几何与布局：align / gap / padding / radius / height 写入 layout 与 geometry', async () => {
    const wrapper = mountEditor({ blockType: 'composer' })
    await wrapper.find('[data-bae-align]').setValue('center')
    await wrapper.find('[data-bae-gap]').setValue('12')
    await wrapper.find('[data-bae-padding]').setValue('8px 12px')
    await wrapper.find('[data-bae-radius]').setValue('pill')
    await wrapper.find('[data-bae-height]').setValue('44px')
    const payload = lastUpdate(wrapper)
    expect(payload.layout).toEqual({ align: 'center', gap: 12, padding: '8px 12px' })
    expect(payload.geometry).toEqual({ radius: 'pill', height: '44px' })
    wrapper.unmount()

    const custom = mountEditor({ blockType: 'composer' })
    await custom.find('[data-bae-radius-custom]').setValue('10px')
    expect(lastUpdate(custom).geometry).toEqual({ radius: '10px' })
    await custom.find('[data-bae-radius]').setValue('xl')
    expect(lastUpdate(custom).geometry).toEqual({ radius: 'xl' })
    custom.unmount()
  })

  it('11. CSS 变量键值对增 / 改 / 删写入 style.vars', async () => {
    const wrapper = mountEditor({ blockType: 'composer' })
    await wrapper.find('[data-bae-var-add]').trigger('click')
    await wrapper.find('[data-bae-var-key="0"]').setValue('--an-surface')
    await wrapper.find('[data-bae-var-value="0"]').setValue('var(--an-card)')
    expect(lastUpdate(wrapper).style.vars).toEqual({ '--an-surface': 'var(--an-card)' })

    await wrapper.find('[data-bae-var-add]').trigger('click')
    await wrapper.find('[data-bae-var-key="1"]').setValue('--an-gap')
    await wrapper.find('[data-bae-var-value="1"]').setValue('8px')
    expect(lastUpdate(wrapper).style.vars).toEqual({ '--an-surface': 'var(--an-card)', '--an-gap': '8px' })

    await wrapper.find('[data-bae-var-key="0"]').setValue('--an-panel')
    expect(lastUpdate(wrapper).style.vars).toEqual({ '--an-panel': 'var(--an-card)', '--an-gap': '8px' })

    await wrapper.find('[data-bae-var-remove="0"]').trigger('click')
    expect(lastUpdate(wrapper).style.vars).toEqual({ '--an-gap': '8px' })
    wrapper.unmount()
  })

  it('12. 自定义 CSS 写入 style.css，危险片段被归一化剔除', async () => {
    const wrapper = mountEditor({ blockType: 'conversation' })
    const textarea = wrapper.find('[data-bae-css]')
    expect(textarea.exists()).toBe(true)
    expect(textarea.attributes('placeholder') || '').toContain('本板块')
    await textarea.setValue('.card { color: var(--an-card-foreground); }')
    expect(lastUpdate(wrapper).style.css).toBe('.card { color: var(--an-card-foreground); }')

    await textarea.setValue('.x { color: var(--an-card-foreground); } </style><script>alert(1)</script>')
    const css = lastUpdate(wrapper).style.css
    expect(css).toContain('.x { color: var(--an-card-foreground); }')
    expect(css).not.toMatch(/<\/style|<script/i)
    wrapper.unmount()
  })

  it('13. 非法输入归一化后不进输出（非法变量名 / 非法 gap / 未知字段）', async () => {
    const wrapper = mountEditor({ blockType: 'composer', value: { base: 'fifth' } })
    await wrapper.find('[data-bae-var-add]').trigger('click')
    await wrapper.find('[data-bae-var-key="0"]').setValue('bad-key')
    await wrapper.find('[data-bae-var-value="0"]').setValue('1px')
    let payload = lastUpdate(wrapper)
    expect(payload).toEqual({ base: 'fifth' })
    expect(payload.style).toBeUndefined()

    await wrapper.find('[data-bae-gap]').setValue('10px; color:red')
    payload = lastUpdate(wrapper)
    expect(payload).toEqual({ base: 'fifth' })
    expect(payload.layout).toBeUndefined()

    await wrapper.find('[data-bae-radius-custom]').setValue('2xl')
    payload = lastUpdate(wrapper)
    expect(payload).toEqual({ base: 'fifth' })
    wrapper.unmount()
  })

  it('14. 重置为预设默认：清空内部状态并 emit update(null)', async () => {
    const wrapper = mountEditor({
      blockType: 'composer',
      presetId: 'workbuddy',
      value: {
        base: 'trae',
        controls: { microphone: { visible: false, label: '语音' } },
        style: { vars: { '--an-gap': '4px' }, css: '.a{}' },
      },
    })
    expect((wrapper.find('[data-bae-visible="composer.microphone"]').element as HTMLInputElement).checked).toBe(false)
    await wrapper.find('[data-bae-reset]').trigger('click')
    const events = wrapper.emitted('update') as unknown[][]
    expect(events[events.length - 1]).toEqual([null])
    expect((wrapper.find('[data-bae-base]').element as HTMLSelectElement).value).toBe('workbuddy')
    expect((wrapper.find('[data-bae-visible="composer.microphone"]').element as HTMLInputElement).checked).toBe(true)
    expect((wrapper.find('[data-bae-css]').element as HTMLTextAreaElement).value).toBe('')
    wrapper.unmount()
  })

  it('15. props.value 变化后内部显示同步（显隐 / 文案 / 几何 / CSS / 变量）', async () => {
    const wrapper = mountEditor({
      blockType: 'composer',
      value: {
        base: 'deepseek',
        controls: { microphone: { visible: false, label: '语音输入' } },
        geometry: { radius: 'md' },
        style: { vars: { '--an-gap': '4px' }, css: '.x { color: var(--an-primary); }' },
      },
    })
    expect((wrapper.find('[data-bae-base]').element as HTMLSelectElement).value).toBe('deepseek')
    expect((wrapper.find('[data-bae-visible="composer.microphone"]').element as HTMLInputElement).checked).toBe(false)
    expect((wrapper.find('[data-bae-label="composer.microphone"]').element as HTMLInputElement).value).toBe('语音输入')
    expect((wrapper.find('[data-bae-radius]').element as HTMLSelectElement).value).toBe('md')
    expect((wrapper.find('[data-bae-css]').element as HTMLTextAreaElement).value).toBe('.x { color: var(--an-primary); }')
    expect((wrapper.find('[data-bae-var-key="0"]').element as HTMLInputElement).value).toBe('--an-gap')

    await wrapper.setProps({
      value: {
        base: 'trae',
        controls: { microphone: { visible: true, label: '说话' } },
        geometry: { radius: '10px', height: '40px' },
        layout: { align: 'right' },
        style: { vars: { '--an-surface': 'var(--an-card)' }, css: '.y { color: var(--an-muted-foreground); }' },
      },
    })
    await nextTick()
    expect((wrapper.find('[data-bae-base]').element as HTMLSelectElement).value).toBe('trae')
    expect((wrapper.find('[data-bae-visible="composer.microphone"]').element as HTMLInputElement).checked).toBe(true)
    expect((wrapper.find('[data-bae-label="composer.microphone"]').element as HTMLInputElement).value).toBe('说话')
    expect((wrapper.find('[data-bae-radius-custom]').element as HTMLInputElement).value).toBe('10px')
    expect((wrapper.find('[data-bae-height]').element as HTMLInputElement).value).toBe('40px')
    expect((wrapper.find('[data-bae-align]').element as HTMLSelectElement).value).toBe('right')
    expect((wrapper.find('[data-bae-css]').element as HTMLTextAreaElement).value).toBe('.y { color: var(--an-muted-foreground); }')
    expect((wrapper.find('[data-bae-var-key="0"]').element as HTMLInputElement).value).toBe('--an-surface')
    wrapper.unmount()
  })
})

describe('BlockAppearanceEditor 元素级混搭', () => {
  it('1. 添加元素行 → 上抛 elements 条目；改「取自/形状/显示/高度」逐步落进 payload', async () => {
    const wrapper = mountEditor({ blockType: 'composer' })
    const picker = wrapper.find('[data-bae-element-picker]')
    expect(picker.exists()).toBe(true)
    await picker.setValue('composer.btn.send')
    await wrapper.find('[data-bae-element-add]').trigger('click')
    const row = wrapper.find('[data-bae-element="composer.btn.send"]')
    expect(row.exists()).toBe(true)
    // 空条目过不了白名单归一化：没配任何字段前不上抛（节点数据保持干净）
    expect(lastUpdate(wrapper)).toBeNull()

    await wrapper.find('[data-bae-element-from="composer.btn.send"]').setValue('workbuddy')
    expect(lastUpdate(wrapper)).toEqual({ elements: { 'composer.btn.send': { from: 'workbuddy' } } })

    const shapeSelect = wrapper.find('[data-bae-element-shape="composer.btn.send"]')
    expect(shapeSelect.exists()).toBe(true)
    await shapeSelect.setValue('pill')
    expect(lastUpdate(wrapper)).toEqual({ elements: { 'composer.btn.send': { from: 'workbuddy', shape: 'pill' } } })

    await wrapper.find('[data-bae-element-visible="composer.btn.send"]').setValue(false)
    const payload = lastUpdate(wrapper)
    expect(payload.elements['composer.btn.send']).toEqual({ from: 'workbuddy', shape: 'pill', visible: false })

    await wrapper.find('[data-bae-element-height="composer.btn.send"]').setValue('40px')
    expect(lastUpdate(wrapper).elements['composer.btn.send'].geometry).toEqual({ height: '40px' })

    await wrapper.find('[data-bae-element-side="composer.btn.send"]').setValue('right')
    await wrapper.find('[data-bae-element-align="composer.btn.send"]').setValue('center')
    expect(lastUpdate(wrapper).elements['composer.btn.send'].position).toEqual({ side: 'right', align: 'center' })

    await wrapper.find('[data-bae-element-remove="composer.btn.send"]').trigger('click')
    expect(wrapper.find('[data-bae-element="composer.btn.send"]').exists()).toBe(false)
    expect(lastUpdate(wrapper)).toBeNull()
    wrapper.unmount()
  })

  it('2. 传入 value 时已有混搭条目回显（取自/形状选中、隐藏态勾选）', async () => {
    const wrapper = mountEditor({
      blockType: 'composer',
      value: { base: 'fifth', elements: { 'menu.model': { from: 'deepseek', shape: 'floating', visible: false } } },
    })
    const row = wrapper.find('[data-bae-element="menu.model"]')
    expect(row.exists()).toBe(true)
    expect((wrapper.find('[data-bae-element-from="menu.model"]').element as HTMLSelectElement).value).toBe('deepseek')
    expect((wrapper.find('[data-bae-element-shape="menu.model"]').element as HTMLSelectElement).value).toBe('floating')
    expect((wrapper.find('[data-bae-element-visible="menu.model"]').element as HTMLInputElement).checked).toBe(false)
    wrapper.unmount()
  })
})
