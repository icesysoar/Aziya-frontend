// @vitest-environment jsdom
/**
 * composer 浮窗（＋ / 审批 / 助手 / 模型）单控制器行为：真 DOM 挂载验证
 * 互斥开关/外部点击/Escape/滚动/resize 关闭、fixed 定位、子菜单 120ms 悬停、搜索过滤与空态、footer 回传。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { shellWorkbenchPanels } from './workbench-panels.ts'

const wrappers: VueWrapper[] = []
afterEach(() => {
  while (wrappers.length) wrappers.pop()!.unmount()
  document.body.innerHTML = ''
  vi.useRealTimers()
})

function mountChat(composer: Record<string, unknown>) {
  const w = mount(defineComponent({
    render: () => shellWorkbenchPanels.agentChat({ composer, send: {} } as any) as any,
  }), { attachTo: document.body })
  wrappers.push(w)
  return w
}

function richMenu(): any[] {
  return [
    { id: 'attach', label: '上传附件', icon: 'attach', kind: 'action' },
    {
      id: 'project-files', label: 'Aziya_frontend 的文件', icon: 'projectFiles', kind: 'submenu',
      submenu: { items: [{ id: 'file-a', label: 'src/a.ts', description: '工作区文件' }], emptyText: '暂无文件' },
    },
    {
      id: 'my-artifacts', label: '我的产物', icon: 'myArtifacts', kind: 'submenu',
      submenu: { items: [{ id: 'artifact-1', label: 'report.png', description: '图片' }], emptyText: '暂无产物', emptyDescription: '完成任务后会出现在这里' },
    },
    { id: 'sep-1', label: '', separator: true },
    { id: 'command', label: '命令', icon: 'command', kind: 'action' },
    { id: 'app', label: '插件', icon: 'app', kind: 'action' },
    {
      id: 'skill', label: '技能', icon: 'skill', kind: 'submenu', presentation: 'tree',
      submenu: {
        searchable: true, searchPlaceholder: '搜索技能', maxHeight: 260,
        items: [
          { id: 'skill-review', label: '代码审查', description: '审查当前改动', icon: 'skill' },
          { id: 'skill-doc', label: '飞书文档', description: '写入飞书文档', icon: 'larkDoc' },
          { id: 'skill-test', label: '测试助手', description: '生成并运行测试', icon: 'app' },
        ],
        emptyText: '没有匹配的技能', emptyDescription: '换个关键词试试',
        footer: [{ id: 'manage-skills', label: '管理技能', icon: 'settings' }, { id: 'explore-skills', label: '探索更多技能', icon: 'explore' }],
      },
    },
    { id: 'sep-2', label: '', separator: true },
    { id: 'lark-doc', label: '飞书文档', icon: 'larkDoc', kind: 'action' },
    { id: 'lark-contact', label: '飞书通讯录', icon: 'larkContact', kind: 'action' },
  ]
}

function fourMenus(calls: string[]): Record<string, unknown> {
  return {
    value: '',
    menu: richMenu(),
    onMenuSelect: (id: string) => calls.push(`plus:${id}`),
    autoApprove: {
      label: '完全访问', menuTitle: '如何批准 Agent 的操作？',
      menu: [
        { id: 'manual', label: '手动审批', description: '每次询问', icon: 'approvalManual' },
        { id: 'full', label: '完全访问', description: '不询问', icon: 'approvalFullAccess', active: true },
      ],
      onMenuSelect: (id: string) => calls.push(`approve:${id}`),
    },
    agent: {
      label: '兴恒意',
      menu: [{ id: 'coder', label: 'Coder', description: '通用编程' }],
      onMenuSelect: (id: string) => calls.push(`agent:${id}`),
    },
    model: {
      label: 'sensenova',
      menu: [{ id: 'm1', label: 'Model One', description: 'provider' }],
      onMenuSelect: (id: string) => calls.push(`model:${id}`),
    },
  }
}

function setRect(el: Element, rect: Partial<DOMRect>): void {
  Object.defineProperty(el, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}), ...rect }),
  })
}

describe('composer 浮窗单控制器 + ＋子菜单', () => {
  it('＋菜单：8 项主结构 + 2 分隔线 + 子菜单 chevronRight；子面板含搜索/空态/footer', () => {
    const w = mountChat({ value: '', menu: richMenu(), onMenuSelect: () => {} })
    const panel = w.find('[data-composer-menu="plus"]')
    expect(panel.exists()).toBe(true)
    expect(panel.attributes('hidden'), '初始 hidden').toBeDefined()
    expect(w.find('[data-composer-menu-trigger="plus"]').exists(), '触发器标记').toBe(true)

    const items = panel.findAll('.an-wb__more-item')
    expect(items).toHaveLength(8)
    expect(items.map((i) => i.attributes('data-action'))).toEqual([
      'attach', 'project-files', 'my-artifacts', 'command', 'app', 'skill', 'lark-doc', 'lark-contact',
    ])
    expect(panel.findAll('.an-wb-composer-sep')).toHaveLength(2)
    expect(items[0].findAll('.an-wb-orig-icon[data-orig-icon="attach"]').length).toBe(1)
    expect(items[1].findAll('.an-wb-orig-icon[data-orig-icon="projectFiles"]').length).toBe(1)
    expect(items[5].findAll('.an-wb-orig-icon[data-orig-icon="skill"]').length).toBe(1)
    expect(items[7].findAll('.an-wb-orig-icon[data-orig-icon="larkContact"]').length).toBe(1)
    // 子菜单父项右侧 chevronRight 原版图标
    expect(items[5].findAll('.an-wb-composer-item__chevron .an-wb-orig-icon[data-orig-icon="chevronRight"]').length).toBe(1)
    expect(items[4].find('.an-wb-composer-item__chevron').exists(), '叶子项不画 chevron').toBe(false)

    const skillSub = w.find('[data-submenu-for="skill"]')
    expect(skillSub.exists()).toBe(true)
    expect(skillSub.attributes('hidden')).toBeDefined()
    expect(skillSub.find('.an-wb-composer-sub__input').attributes('placeholder')).toBe('搜索技能')
    expect(skillSub.findAll('.an-wb-composer-sub__item')).toHaveLength(3)
    expect(skillSub.find('.an-wb-composer-sub__ico, .an-wb-composer-sub__search-ico [data-orig-icon="search"]').exists()).toBe(true)
    const footer = skillSub.findAll('.an-wb-composer-subfooter-item')
    expect(footer.map((f) => f.attributes('data-action'))).toEqual(['manage-skills', 'explore-skills'])
    expect(skillSub.findAll('.an-wb-orig-icon[data-orig-icon="settings"], .an-wb-orig-icon[data-orig-icon="explore"]').length).toBe(2)
    expect(w.find('[data-submenu-for="project-files"] .an-wb-composer-sub__list').attributes('data-max-height')).toBe('')
  })

  it('互斥：任意触发器互关，只显示一个；点击外部/Escape/滚动消息区/resize 全关', async () => {
    const calls: string[] = []
    const w = mountChat(fourMenus(calls))
    const panelOf = (key: string) => w.find(`[data-composer-menu="${key}"]`)
    const triggerOf = (key: string) => w.find(`[data-composer-menu-trigger="${key}"]`)
    const visibleKeys = () => ['plus', 'approve', 'agent', 'model'].filter((k) => panelOf(k).attributes('hidden') === undefined)
    const clickTrigger = async (key: string) => { triggerOf(key).element.dispatchEvent(new MouseEvent('click', { bubbles: true })) }

    await clickTrigger('plus')
    expect(visibleKeys()).toEqual(['plus'])
    expect(panelOf('plus').classes()).toContain('is-open')
    expect(triggerOf('plus').attributes('aria-expanded')).toBe('true')

    await clickTrigger('approve')
    expect(visibleKeys(), '开审批时 ＋ 自动关闭').toEqual(['approve'])
    expect(triggerOf('plus').attributes('aria-expanded')).toBe('false')

    await clickTrigger('agent')
    expect(visibleKeys()).toEqual(['agent'])
    await clickTrigger('model')
    expect(visibleKeys()).toEqual(['model'])
    await clickTrigger('model')
    expect(visibleKeys(), '再点当前触发器收起').toEqual([])

    // 点菜单外部
    await clickTrigger('plus')
    expect(visibleKeys()).toEqual(['plus'])
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    expect(visibleKeys(), 'document pointerdown 外部关闭').toEqual([])

    // Escape
    await clickTrigger('plus')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(visibleKeys(), 'Escape 关闭').toEqual([])

    // 滚动消息区
    await clickTrigger('plus')
    const scroll = w.find('.an-wb-chat__scroll').element
    scroll.dispatchEvent(new Event('scroll'))
    expect(visibleKeys(), '滚动消息区关闭').toEqual([])

    // 窗口 resize
    await clickTrigger('plus')
    window.dispatchEvent(new Event('resize'))
    expect(visibleKeys(), 'resize 关闭').toEqual([])
  })

  it('子菜单：悬停 120ms 才切换、同一时刻只开一个、父项不触发 onMenuSelect（project-files 打开时刷新一次）', async () => {
    vi.useFakeTimers()
    const calls: string[] = []
    const w = mountChat(fourMenus(calls))
    w.find('[data-composer-menu-trigger="plus"]').element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const item = (id: string) => w.find(`.an-wb-composer-menu[data-composer-menu="plus"] [data-action="${id}"]`)
    const subOf = (id: string) => w.find(`[data-submenu-for="${id}"]`)
    const hover = (id: string) => item(id).element.dispatchEvent(new Event('pointerenter', { bubbles: false }))
    const openSubs = () => ['project-files', 'my-artifacts', 'skill'].filter((id) => subOf(id).attributes('hidden') === undefined)

    hover('skill')
    vi.advanceTimersByTime(119)
    expect(openSubs(), '119ms 未切').toEqual([])
    vi.advanceTimersByTime(1)
    expect(openSubs(), '120ms 后打开技能子面板').toEqual(['skill'])
    expect(item('skill').attributes('aria-expanded')).toBe('true')

    hover('project-files')
    vi.advanceTimersByTime(120)
    expect(openSubs(), '同时只开一个子面板').toEqual(['project-files'])
    expect(calls, '打开 project-files 子菜单调用一次 onMenuSelect 刷新').toEqual(['plus:project-files'])
    // 已打开时点击父项不重复调用
    item('project-files').element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(calls).toEqual(['plus:project-files'])

    // 点击父项立即打开（不等 120ms），不触发 onMenuSelect
    item('skill').element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(openSubs()).toEqual(['skill'])
    expect(calls, '普通父项点击不触发 onMenuSelect').toEqual(['plus:project-files'])

    // hover 叶子动作关闭子面板
    hover('command')
    expect(openSubs(), '悬停叶子项收起子面板').toEqual([])

    // 点击叶子动作：回传 id 并关闭浮层
    item('command').element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(calls).toEqual(['plus:project-files', 'plus:command'])
    expect(w.find('[data-composer-menu="plus"]').attributes('hidden')).toBeDefined()
  })

  it('搜索过滤实时生效、无结果显示空态、footer/叶子回传并关闭、重开搜索与列表复位', () => {
    const calls: string[] = []
    const w = mountChat({ value: '', menu: richMenu(), onMenuSelect: (id: string) => calls.push(id) })
    const openSkill = () => {
      w.find('[data-composer-menu-trigger="plus"]').element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      w.find('.an-wb-composer-menu[data-composer-menu="plus"] [data-action="skill"]').element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    }
    openSkill()
    const sub = w.find('[data-submenu-for="skill"]')
    const input = sub.find('.an-wb-composer-sub__input').element as HTMLInputElement
    const items = () => sub.findAll('.an-wb-composer-sub__item').map((x) => x.element as HTMLElement)
    const setQuery = (q: string) => {
      input.value = q
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    expect(sub.find('.an-wb-composer-sub__list').attributes('data-max-height')).toBe('260')

    setQuery('飞书')
    expect(items().map((e) => e.hasAttribute('hidden'))).toEqual([true, false, true])
    expect(sub.find('.an-wb-composer-sub__empty').attributes('hidden')).toBeDefined()

    setQuery('不存在的技能')
    expect(items().every((e) => e.hasAttribute('hidden'))).toBe(true)
    expect(sub.find('.an-wb-composer-sub__list').attributes('hidden'), '无结果隐藏列表').toBeDefined()
    const empty = sub.find('.an-wb-composer-sub__empty')
    expect(empty.attributes('hidden'), '显示空态').toBeUndefined()
    expect(empty.find('.an-wb-composer-sub__empty-title').text()).toBe('没有匹配的技能')
    expect(empty.find('.an-wb-composer-sub__empty-desc').text()).toBe('换个关键词试试')

    // footer 入口：回传 id 并关闭
    sub.findAll('.an-wb-composer-subfooter-item')[1].element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(calls).toEqual(['explore-skills'])
    expect(w.find('[data-composer-menu="plus"]').attributes('hidden')).toBeDefined()

    // 重开：搜索已重置、列表恢复、空态隐藏
    openSkill()
    const input2 = w.find('[data-submenu-for="skill"] .an-wb-composer-sub__input').element as HTMLInputElement
    expect(input2.value, '重开搜索框清空').toBe('')
    expect(w.findAll('[data-submenu-for="skill"] .an-wb-composer-sub__item').map((x) => x.element.hasAttribute('hidden'))).toEqual([false, false, false])
    expect(w.find('[data-submenu-for="skill"] .an-wb-composer-sub__empty').attributes('hidden')).toBeDefined()

    // 叶子项：回传并关闭
    w.find('[data-submenu-for="skill"] [data-action="skill-doc"]').element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(calls).toEqual(['explore-skills', 'skill-doc'])
    expect(w.find('[data-composer-menu="plus"]').attributes('hidden')).toBeDefined()
  })

  it('fixed 定位：优先上方左对齐 + 含 containing-block 修正；空间不足下方；子面板右/左/整体平移不裁切', () => {
    const w = mountChat({ value: '', menu: richMenu(), onMenuSelect: () => {} })
    const rootEl = w.element as HTMLElement
    const trigger = w.find('[data-composer-menu-trigger="plus"]').element as HTMLElement
    const panel = w.find('[data-composer-menu="plus"]').element as HTMLElement
    setRect(rootEl, { left: 100, top: 50, right: 630, bottom: 760, width: 530, height: 710 })
    setRect(trigger, { left: 112, top: 700, right: 140, bottom: 724, width: 28, height: 24 })
    Object.defineProperty(panel, 'offsetWidth', { configurable: true, value: 208 })
    Object.defineProperty(panel, 'offsetHeight', { configurable: true, value: 250 })
    // 模拟 fixed 包含块落在面板 (100,50) 的情形：真实视口位 = base + 内联 left/top
    Object.defineProperty(panel, 'getBoundingClientRect', {
      configurable: true,
      value: () => {
        const left = 100 + (parseFloat(panel.style.left) || 0)
        const top = 50 + (parseFloat(panel.style.top) || 0)
        return { left, top, right: left + 208, bottom: top + 250, width: 208, height: 250, x: left, y: top, toJSON: () => ({}) }
      },
    })
    const open = () => trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const close = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

    open()
    let r = panel.getBoundingClientRect()
    expect({ left: r.left, top: r.top }, '上方展开、左对齐触发器').toEqual({ left: 112, top: 444 })
    expect(panel.style.left, '含 containing-block 偏移修正').toBe('12px')

    // 子面板：默认贴右侧
    const sub = w.find('[data-submenu-for="skill"]').element as HTMLElement
    Object.defineProperty(sub, 'offsetWidth', { configurable: true, value: 300 })
    Object.defineProperty(sub, 'offsetHeight', { configurable: true, value: 200 })
    setRect(sub, { top: 444, bottom: 644, left: 320, right: 620, width: 300, height: 200 })
    w.find('.an-wb-composer-menu[data-composer-menu="plus"] [data-action="skill"]').element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    r = panel.getBoundingClientRect()
    expect(r.left, '右侧放得下不平移').toBe(112)
    expect(sub.classList.contains('is-left')).toBe(false)

    // 窄面板、右侧放不下 → 整体左移保证子面板不越界
    close()
    setRect(trigger, { left: 300, top: 700, right: 328, bottom: 724, width: 28, height: 24 })
    open()
    expect(panel.getBoundingClientRect().left, '左对齐触发器').toBe(300)
    w.find('.an-wb-composer-menu[data-composer-menu="plus"] [data-action="skill"]').element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    r = panel.getBoundingClientRect()
    expect({ left: r.left, right: r.right }, '整体左移使 main+sub 落在面板内').toEqual({ left: 118, right: 326 })
    expect(326 + 300, '子面板右缘不越过面板右界').toBeLessThanOrEqual(630 - 4)
    expect(sub.classList.contains('is-left')).toBe(false)

    // 更宽面板、右侧放不下且左侧放得下 → 子面板发到左侧
    close()
    setRect(rootEl, { left: 100, top: 50, right: 800, bottom: 760, width: 700, height: 710 })
    setRect(trigger, { left: 416, top: 700, right: 444, bottom: 724, width: 28, height: 24 })
    open()
    expect(panel.getBoundingClientRect().left).toBe(416)
    w.find('.an-wb-composer-menu[data-composer-menu="plus"] [data-action="skill"]').element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(sub.classList.contains('is-left'), '空间不够时子面板放左侧').toBe(true)
    expect(panel.getBoundingClientRect().left, '放左侧时不移动主面板').toBe(416)

    // 上方空间不足 → 下方展开
    close()
    setRect(trigger, { left: 112, top: 120, right: 140, bottom: 144, width: 28, height: 24 })
    open()
    expect(panel.getBoundingClientRect().top, '上方不足开在下方').toBe(144 + 6)
  })
})
