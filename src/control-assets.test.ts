// @vitest-environment jsdom
/**
 * 壳控件资产（control-assets）单测：
 * 1) 目录 catalog：searchBar / dropdownPanel / menuShell / button / outputWindow 登记（唯一实现出处、插槽、变体）；
 * 2) searchBarAsset：走 AnSearch 唯一实现（data-control-asset="search"、alpha-select-pop__search* 类、输入/清除/键盘/autoFocus）；
 * 3) dropdownPanelAsset：open 开关、壳身份 + an-control-panel + data-control-asset="dropdown-panel"、token 几何、
 *    header/tabs/search/default/footer 装配、Esc/外点关闭、ignore 触发器不误关、panelRef；
 * 4) 复用证明（静态扫描 + 真实挂载）：
 *    - 三宿主源文件不再自绘搜索 input / 不再自挂 document click/keydown 关闭监听（去注释后断言）；
 *    - AnSelect 与 ProviderModelSelect 真实挂载后，菜单根 = 下拉面板资产、搜索栏 = 搜索栏资产（唯一 input），
 *      过滤、tab、选中/关闭行为不受影响。
 */
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, type VNodeChild } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import {
  CONTROL_ASSET_CATALOG,
  controlAsset,
  dropdownPanelAsset,
  searchBarAsset,
  searchableDropdown,
} from './control-assets.ts'
import { MenuShell as AnMenuPop, selectMenuChildren } from './node-select-menu.ts'
import { AnSelect } from './node-select.ts'
import { ProviderModelSelect } from '../node-packages/llm/core/llm-model-select.ts'

const wrappers: VueWrapper[] = []
afterEach(() => {
  while (wrappers.length) {
    try { wrappers.pop()!.unmount() } catch { /* 已卸载 */ }
  }
  document.body.innerHTML = ''
})

/** 挂载一棵只返回给定 vnode 的宿主；attachTo body 让 document 级监听真有落点 */
function mountVNode(vnode: VNodeChild, attachToBody = false): VueWrapper {
  const w = mount(defineComponent({
    render: () => vnode as never,
  }), attachToBody ? { attachTo: document.body } : {})
  wrappers.push(w)
  return w
}

function track<T extends VueWrapper>(w: T): T {
  wrappers.push(w)
  return w
}

/** AnMenuPop 的 document 监听在 onMounted → nextTick 才注册：等两拍落定 */
async function ready(): Promise<void> {
  await nextTick()
  await nextTick()
}

function pointerdown(target: EventTarget = document.body): Event {
  const ev = new Event('pointerdown', { bubbles: true, cancelable: true })
  target.dispatchEvent(ev)
  return ev
}

function escapeDoc(): KeyboardEvent {
  const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  document.dispatchEvent(ev)
  return ev
}

function keydownOn(target: EventTarget, key: string): KeyboardEvent {
  const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  target.dispatchEvent(ev)
  return ev
}

function typeInto(input: HTMLInputElement, value: string): void {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function labelsIn(root: ParentNode, selector = '.alpha-select-pop__item-label'): string[] {
  return [...root.querySelectorAll(selector)].map((el) => (el.textContent || '').trim())
}

function orderOf(a: Node, b: Node): boolean {
  return !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
}

function readSource(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
}

/** 去掉 // 与 /* *\/ 注释（保留代码字符串里的内容；静态扫描只认脚本文本） */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

describe('CONTROL_ASSET_CATALOG / controlAsset：资产目录登记', () => {
  it('登记 searchBar 与 dropdownPanel 的出处、根类、标记、插槽与变体', () => {
    const search = controlAsset('searchBar')
    expect(search).toBe(CONTROL_ASSET_CATALOG.searchBar)
    expect(search.source).toContain('node-packages/tool/core/tool-searchbar.ts#AnSearch')
    expect(search.dataControlAsset).toBe('search')
    expect(search.rootClass).toContain('alpha-search')
    expect(search.rootClass).toContain('alpha-select-pop__search')
    expect(Array.isArray(search.slots)).toBe(true)
    expect(search.variants).toContain('plain')

    const panel = controlAsset('dropdownPanel')
    expect(panel).toBe(CONTROL_ASSET_CATALOG.dropdownPanel)
    expect(panel.source).toContain('createMenuShell')
    expect(panel.dataControlAsset).toBe('dropdown-panel')
    for (const cls of ['alpha-select-pop', 'an-menu-pop', 'an-control-panel']) {
      expect(panel.rootClass).toContain(cls)
    }
    const slotNames = panel.slots.map((s) => s.name)
    for (const name of ['header', 'tabs', 'search', 'default', 'footer']) {
      expect(slotNames).toContain(name)
    }
    expect(panel.variants).toEqual(expect.arrayContaining(['plain', 'searchable']))
  })

  it('menuShell / button / outputWindow 也在目录里；每条都带 slots 与 variants；未知 id 返回 undefined', () => {
    const keys = ['searchBar', 'dropdownPanel', 'menuShell', 'button', 'outputWindow']
    expect(Object.keys(CONTROL_ASSET_CATALOG)).toEqual(expect.arrayContaining(keys))
    for (const key of keys) {
      const entry = controlAsset(key)
      expect(entry).toBeTruthy()
      expect(typeof entry!.source).toBe('string')
      expect(entry!.source.length).toBeGreaterThan(0)
      expect(Array.isArray(entry!.slots)).toBe(true)
      expect(entry!.variants.length).toBeGreaterThan(0)
    }
    expect(controlAsset('searchBar').slots).toEqual([])
    expect(controlAsset('menuShell').variants).toEqual(expect.arrayContaining(['popover', 'select', 'menu']))
    expect(controlAsset('button').variants).toEqual(expect.arrayContaining(['default', 'primary', 'danger']))
    expect(controlAsset('outputWindow').source).toContain('shellControls.output')
    expect(controlAsset('not-a-real-asset')).toBeUndefined()
  })
})

describe('searchBarAsset：搜索栏资产（唯一实现 AnSearch）', () => {
  it('根带 data-control-asset="search" 与 alpha-select-pop__search*；只有一枚 input；宿主类合并', () => {
    const w = mountVNode(searchBarAsset({
      value: 'abc',
      placeholder: '搜索模型…',
      class: 'an-select__search',
    }))
    const root = w.element as HTMLElement
    expect(root.getAttribute('data-control-asset')).toBe('search')
    expect(root.classList.contains('alpha-search')).toBe(true)
    expect(root.classList.contains('alpha-select-pop__search')).toBe(true)
    expect(root.classList.contains('an-control-search')).toBe(true)
    expect(root.classList.contains('an-select__search')).toBe(true)
    expect(root.querySelectorAll('input').length).toBe(1)
    const input = root.querySelector('input') as HTMLInputElement
    expect(input.classList.contains('alpha-select-pop__search-input')).toBe(true)
    expect(input.value).toBe('abc')
    expect(input.placeholder).toBe('搜索模型…')
    expect(input.getAttribute('aria-label')).toBe('搜索模型…')
    expect(root.querySelector('.alpha-select-pop__search-icon')).toBeTruthy()
  })

  it('输入回调、清除钮回空串、keydown 冒泡到资产根回调', async () => {
    const onInput = vi.fn()
    const onKeydown = vi.fn()
    const w = mountVNode(searchBarAsset({ value: 'abc', onInput, onKeydown }))
    const root = w.element as HTMLElement
    const input = root.querySelector('input') as HTMLInputElement

    typeInto(input, 'abcd')
    expect(onInput).toHaveBeenLastCalledWith('abcd')

    const ev = keydownOn(input, 'ArrowDown')
    expect(onKeydown).toHaveBeenCalledTimes(1)
    expect((onKeydown.mock.calls[0][0] as KeyboardEvent).key).toBe('ArrowDown')
    expect((onKeydown.mock.calls[0][0] as KeyboardEvent).type).toBe('keydown')
    expect(ev.target).toBe(input)

    // 有值才画 × 清除钮；点击交回空串（AnSearch 的既有行为）
    const clear = root.querySelector('button.alpha-search__clear') as HTMLButtonElement
    expect(clear).toBeTruthy()
    expect(clear.getAttribute('title')).toBe('清空')
    clear.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(onInput).toHaveBeenLastCalledWith('')

    // 空值不画清除钮（假开关算缺陷）
    const w2 = mountVNode(searchBarAsset({ value: '' }))
    expect(w2.element.querySelector('.alpha-search__clear')).toBeNull()
  })

  it('disabled 落 input/根态；autoFocus 挂载后聚焦内部 input 并把引用交给 inputRef', async () => {
    const wDisabled = mountVNode(searchBarAsset({ disabled: true }))
    const inputDisabled = wDisabled.element.querySelector('input') as HTMLInputElement
    expect(inputDisabled.disabled).toBe(true)
    expect(wDisabled.element.classList.contains('is-disabled')).toBe(true)

    let got: HTMLInputElement | null = null
    const wAuto = mountVNode(searchBarAsset({
      autoFocus: true,
      inputRef: (el) => { got = el },
    }), true)
    await nextTick()
    const input = wAuto.element.querySelector('input') as HTMLInputElement
    expect(got).toBe(input)
    expect(document.activeElement).toBe(input)
  })
})

describe('dropdownPanelAsset：下拉面板容器资产（唯一实现 createMenuShell/AnMenuPop）', () => {
  it('open 缺省/false → null；open=true → AnMenuPop，根含壳类 + an-control-panel + 宿主类 + 资产标记', () => {
    expect(dropdownPanelAsset({})).toBeNull()
    expect(dropdownPanelAsset({ open: false, children: 'x' })).toBeNull()
    const vnode = dropdownPanelAsset({ open: true, children: 'x' }) as { type?: unknown }
    expect(vnode.type).toBe(AnMenuPop)

    const w = mountVNode(dropdownPanelAsset({
      open: true,
      class: 'an-select__menu',
      style: { minWidth: '123px' },
      title: '候选',
      ariaLabel: '选择候选',
      children: h('div', { class: 'panel-list' }, '项一'),
    }))
    const el = w.element as HTMLElement
    for (const cls of ['alpha-select-pop', 'an-menu-pop', 'an-control-panel', 'an-select__menu']) {
      expect(el.classList.contains(cls)).toBe(true)
    }
    expect(el.getAttribute('data-shell-control')).toBe('popover')
    expect(el.getAttribute('data-control-asset')).toBe('dropdown-panel')
    expect(el.getAttribute('role')).toBe('menu')
    expect(el.getAttribute('title')).toBe('候选')
    expect(el.getAttribute('aria-label')).toBe('选择候选')
    expect(el.querySelector('.panel-list')?.textContent).toBe('项一')
    expect(el.style.minWidth).toBe('123px')
    const css = el.getAttribute('style') || ''
    expect(css).toContain('var(--an-control-radius-md)')
    expect(css).toContain('var(--an-control-pad-menu)')
    expect(css).toContain('var(--an-control-gap)')
    expect(css).toContain('var(--font-family-body, inherit)')
  })

  it('顶部插槽顺序 header → tabs → search → children → footer；search 落 searchBarAsset（唯一 input）', () => {
    const onInput = vi.fn()
    const onKeydown = vi.fn()
    const onTab = vi.fn()
    const w = mountVNode(dropdownPanelAsset({
      open: true,
      header: h('span', { class: 'panel-head' }, '头部'),
      tabs: {
        items: [{ key: 'all', label: '全部' }, { key: 'online', label: '在线' }],
        active: 'online',
        onTab,
      },
      search: {
        value: 'ab',
        placeholder: '搜索模型…',
        class: 'host-search',
        onInput,
        onKeydown,
      },
      children: h('div', { class: 'panel-list' }, '行一'),
      footer: h('span', { class: 'panel-foot' }, '脚注'),
    }))
    const root = w.element as HTMLElement
    const head = root.querySelector('.an-control-panel__header') as HTMLElement
    const tabs = root.querySelector('.alpha-select-pop__tabs') as HTMLElement
    const search = root.querySelector('[data-control-asset="search"]') as HTMLElement
    const list = root.querySelector('.panel-list') as HTMLElement
    const foot = root.querySelector('.an-control-panel__footer') as HTMLElement
    expect(head.textContent).toBe('头部')
    expect(foot.textContent).toBe('脚注')
    expect(tabs.classList.contains('an-control-panel__tabs')).toBe(true)
    for (const [a, b] of [[head, tabs], [tabs, search], [search, list], [list, foot]] as Array<[Node, Node]>) {
      expect(orderOf(a, b)).toBe(true)
    }

    // tabs：active 档高亮，点击回调 onTab
    const btns = [...tabs.querySelectorAll('button')] as HTMLButtonElement[]
    expect(btns.map((b) => b.textContent)).toEqual(['全部', '在线'])
    expect(btns[1].classList.contains('is-on')).toBe(true)
    expect(btns[0].getAttribute('type')).toBe('button')
    btns[0].dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(onTab).toHaveBeenCalledWith('all')

    // search：经 searchBarAsset（AnSearch 唯一实现），宿主类与面板类都落在根上
    expect(search.classList.contains('alpha-select-pop__search')).toBe(true)
    expect(search.classList.contains('an-control-panel__search')).toBe(true)
    expect(search.classList.contains('host-search')).toBe(true)
    expect(root.querySelectorAll('input').length).toBe(1)
    const input = search.querySelector('input.alpha-select-pop__search-input') as HTMLInputElement
    expect(input.value).toBe('ab')
    expect(input.placeholder).toBe('搜索模型…')
    typeInto(input, 'abc')
    expect(onInput).toHaveBeenLastCalledWith('abc')
    keydownOn(input, 'ArrowDown')
    expect(onKeydown).toHaveBeenCalledTimes(1)
  })

  it('Esc → onClose 且 preventDefault；外点 pointerdown → onClose；面板内/ignore 触发器不误关', async () => {
    const trigger = document.createElement('div')
    trigger.className = 'host-trigger'
    document.body.appendChild(trigger)

    const onClose = vi.fn()
    const w = mountVNode(dropdownPanelAsset({
      open: true,
      onClose,
      ignore: () => trigger,
      children: h('div', { class: 'panel-list' }, '项'),
    }), true)
    await ready()

    // 面板内部点 / 外部触发器点：不算「点外部」
    pointerdown(w.element.querySelector('.panel-list') as HTMLElement)
    pointerdown(trigger)
    expect(onClose).not.toHaveBeenCalled()

    // 真正的外部点
    const outside = document.createElement('div')
    document.body.appendChild(outside)
    pointerdown(outside)
    expect(onClose).toHaveBeenCalledTimes(1)

    // 外点已由浮层管理器关闭并注销：再按 Esc 不再二次触发
    expect(escapeDoc().defaultPrevented).toBe(false)
    expect(onClose).toHaveBeenCalledTimes(1)

    // 新开一只面板：Esc → onClose 且 preventDefault
    const onClose2 = vi.fn()
    mountVNode(dropdownPanelAsset({ open: true, onClose: onClose2, children: h('div', { class: 'panel-list' }, '项') }), true)
    await ready()
    const ev = escapeDoc()
    expect(onClose2).toHaveBeenCalledTimes(1)
    expect(ev.defaultPrevented).toBe(true)

    // 非 Esc 不触发
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }))
    expect(onClose2).toHaveBeenCalledTimes(1)
  })

  it('根事件监听透传、panelRef 收到根元素、卸载后不再响应 Esc/外点', async () => {
    const onKeydown = vi.fn()
    const onMousedown = vi.fn()
    const onClick = vi.fn()
    const onContextmenu = vi.fn()
    let panelEl: HTMLElement | null = null
    const onClose = vi.fn()
    const w = mountVNode(dropdownPanelAsset({
      open: true,
      onClose,
      onKeydown,
      onMousedown,
      onClick,
      onContextmenu,
      panelRef: (el) => { panelEl = el },
      children: h('span', { class: 'inside' }, '项'),
    }), true)
    const el = w.element as HTMLElement
    await ready()
    expect(panelEl).toBe(el)

    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    expect(onMousedown).toHaveBeenCalledTimes(1)
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(onContextmenu).toHaveBeenCalledTimes(1)
    expect(onKeydown).toHaveBeenCalledTimes(1)

    w.unmount()
    wrappers.splice(wrappers.indexOf(w), 1)
    pointerdown(document.body)
    escapeDoc()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('searchableDropdown：默认在面板顶部插搜索栏资产；searchable:false 退回 plain 面板；open 缺省 null', () => {
    expect(searchableDropdown({ children: 'x' })).toBeNull()
    const w = mountVNode(searchableDropdown({ open: true, children: h('div', { class: 'l' }, '项') }))
    const root = w.element as HTMLElement
    expect(root.getAttribute('data-control-asset')).toBe('dropdown-panel')
    expect(root.querySelector('[data-control-asset="search"]')).toBeTruthy()

    const wPlain = mountVNode(searchableDropdown({ open: true, searchable: false, children: '项' }))
    expect((wPlain.element as HTMLElement).querySelector('[data-control-asset="search"]')).toBeNull()
    expect(wPlain.element.textContent).toContain('项')
  })
})

describe('selectMenuChildren：搜索行与 tabs 共用资产/单一实现', () => {
  it('filterable:true 时搜索行就是 searchBarAsset（data-control-asset=search + 宿主类），query/keydown/input 透传', () => {
    const onQuery = vi.fn()
    const onKeydown = vi.fn()
    const onPick = vi.fn()
    const w = mountVNode(h('div', { class: 'wrap' }, selectMenuChildren({
      host: 'an-select',
      items: [{ key: 'a', label: '甲' }],
      onPick,
      filterable: true,
      query: 'q',
      placeholder: '搜索候选…',
      onQuery,
      onKeydown,
      tabs: {
        items: [{ key: '', label: '全部' }, { key: '内置', label: '内置' }],
        active: '',
        onTab: vi.fn(),
      },
    }) as never))
    const root = w.element as HTMLElement
    const search = root.querySelector('[data-control-asset="search"]') as HTMLElement
    expect(search).toBeTruthy()
    expect(search.classList.contains('alpha-select-pop__search')).toBe(true)
    expect(search.classList.contains('an-select__search')).toBe(true)
    expect(root.querySelectorAll('input').length).toBe(1)
    const input = search.querySelector('input.alpha-select-pop__search-input') as HTMLInputElement
    expect(input.value).toBe('q')
    expect(input.placeholder).toBe('搜索候选…')
    typeInto(input, 'qq')
    expect(onQuery).toHaveBeenLastCalledWith('qq')
    keydownOn(input, 'ArrowDown')
    expect(onKeydown).toHaveBeenCalledTimes(1)

    // tabs 仍是旧选择器形态（提取为 selectMenuTabsNode 后行为不变）
    const tabs = root.querySelector('.alpha-select-pop__tabs') as HTMLElement
    expect(tabs.classList.contains('an-select__tabs')).toBe(true)
    expect(orderOf(tabs, search)).toBe(true)
    // 列表行仍出
    expect(labelsIn(root)).toEqual(['甲'])
  })

  it('filterable:false 时不渲染搜索行；空候选给提示行；选中行带 is-active/is-cursor', () => {
    const w = mountVNode(h('div', { class: 'wrap' }, selectMenuChildren({
      host: 'provider-model-select',
      items: [],
      onPick: vi.fn(),
      filterable: false,
      emptyText: '(无候选, 可直接输入自定义值)',
    }) as never))
    const root = w.element as HTMLElement
    expect(root.querySelector('[data-control-asset="search"]')).toBeNull()
    expect(root.querySelector('input')).toBeNull()
    expect(labelsIn(root)).toEqual(['(无候选, 可直接输入自定义值)'])

    const w2 = mountVNode(h('div', { class: 'wrap' }, selectMenuChildren({
      host: 'an-select',
      items: [
        { key: 'a', label: '甲', active: true, cursor: true },
        { key: 'b', label: '乙', group: '组' },
      ],
      onPick: vi.fn(),
      filterable: false,
    }) as never))
    const items = [...w2.element.querySelectorAll('.alpha-select-pop__item')]
    expect(items[0].classList.contains('is-active')).toBe(true)
    expect(items[0].classList.contains('is-cursor')).toBe(true)
  })
})

describe('复用证明（静态）：三宿主文件不再自绘搜索 input / 不再自写 document 关闭监听', () => {
  const H_INPUT = /\bh\(\s*['"]input['"]/
  const DOC_CLICK = /document\.addEventListener\(\s*['"]click['"]/
  const DOC_POINTER = /document\.addEventListener\(\s*['"]pointerdown['"]/
  const DOC_KEY = /document\.addEventListener\(\s*['"]keydown['"]/

  it('node-select-menu.ts：无 h(\'input\'、无 document click 关闭监听、无自绘 searchIcon；搜索行走 searchBarAsset', () => {
    const src = stripComments(readSource('src/node-select-menu.ts'))
    expect(src).not.toMatch(H_INPUT)
    expect(src).not.toMatch(DOC_CLICK)
    expect(src).not.toContain('searchIcon')
    expect(src).toContain('searchBarAsset(')
    expect(src).toContain('selectMenuTabsNode(')
    expect(src).toContain('export function createMenuShell')
  })

  it('node-select.ts：无 h(\'input\'、无任何 document.addEventListener 关闭监听；菜单经 dropdownPanelAsset', () => {
    const src = stripComments(readSource('src/node-select.ts'))
    expect(src).not.toMatch(H_INPUT)
    expect(src).not.toContain('document.addEventListener')
    expect(src).toContain('dropdownPanelAsset({')
    expect(src).toContain("class: 'an-select__menu'")
    expect(src).toContain('ignore: () => rootRef.value')
    expect(src).toContain('filterable: false')
  })

  it('llm-model-select.ts：无 document click/pointerdown/keydown 关闭监听；菜单经 dropdownPanelAsset，菜单内不再自绘 input', () => {
    const src = stripComments(readSource('node-packages/llm/core/llm-model-select.ts'))
    expect(src).not.toMatch(DOC_CLICK)
    expect(src).not.toMatch(DOC_POINTER)
    expect(src).not.toMatch(DOC_KEY)
    expect(src).toContain('dropdownPanelAsset({')
    expect(src).toContain("class: 'provider-model-select__menu'")
    expect(src).toContain("class: 'provider-model-select__search'")
    expect(src).toContain('ignore: () => rootRef.value')
    expect(src).toContain('filterable: false')
    expect(src).not.toContain('alpha-select-pop__search-input')

    // 唯一一枚 h('input' 是自由输入触发器（可编辑 combo 的值本身，class alpha-widget--text）；
    // 菜单构造区（dropdownPanelAsset 之后）不得再出现 h('input'。
    const allInputs = [...src.matchAll(new RegExp(H_INPUT.source, 'g'))]
    expect(allInputs.length).toBe(1)
    const menuAt = src.indexOf('dropdownPanelAsset({')
    expect(menuAt).toBeGreaterThan(0)
    expect(allInputs[0].index!).toBeLessThan(menuAt)
    expect(src.slice(menuAt)).not.toMatch(H_INPUT)
    expect(src).toContain('alpha-widget--text')
  })
})

describe('复用证明（真实挂载）：AnSelect 经 dropdownPanelAsset + searchBarAsset', () => {
  const OPTIONS = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta']

  it('打开后菜单根 = 下拉面板资产；搜索栏 = 搜索栏资产；过滤/清除/键盘/Esc/外点/trigger 关闭都走资产', async () => {
    const w = track(mount(AnSelect, {
      props: { modelValue: 'alpha', options: OPTIONS, searchPlaceholder: '搜索候选…' },
      attachTo: document.body,
    }))
    const trigger = w.element.querySelector('.an-select__trigger') as HTMLElement
    expect(trigger).toBeTruthy()

    // 打开
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await ready()
    const panel = document.querySelector('.an-select__menu') as HTMLElement
    expect(panel).toBeTruthy()
    for (const cls of ['alpha-select-pop', 'an-menu-pop', 'an-control-panel', 'an-select__menu']) {
      expect(panel.classList.contains(cls)).toBe(true)
    }
    expect(panel.getAttribute('data-shell-control')).toBe('popover')
    expect(panel.getAttribute('data-control-asset')).toBe('dropdown-panel')
    expect(panel.style.position).toBe('fixed')

    // 搜索栏资产（唯一 input，旧搜索类名仍在）
    const search = panel.querySelector('[data-control-asset="search"]') as HTMLElement
    expect(search).toBeTruthy()
    expect(search.classList.contains('alpha-select-pop__search')).toBe(true)
    expect(search.classList.contains('an-select__search')).toBe(true)
    expect(panel.querySelectorAll('input').length).toBe(1)
    const input = search.querySelector('input.alpha-select-pop__search-input') as HTMLInputElement
    expect(input.placeholder).toBe('搜索候选…')
    expect(labelsIn(panel).length).toBe(6)

    // 输入即过滤
    typeInto(input, 'ga')
    await nextTick()
    expect(labelsIn(panel)).toEqual(['gamma'])

    // 清空（× 清除钮 → searchBarAsset.onInput('')）
    const clear = panel.querySelector('button.alpha-search__clear') as HTMLButtonElement
    expect(clear).toBeTruthy()
    clear.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(labelsIn(panel).length).toBe(6)
    expect((panel.querySelector('input.alpha-select-pop__search-input') as HTMLInputElement).value).toBe('')

    // Esc（文档捕获由 AnMenuPop 负责）关闭
    escapeDoc()
    await nextTick()
    expect(document.querySelector('.an-select__menu')).toBeNull()

    // 再开：点 trigger 不误判「点外部」（ignore）；点外部 pointerdown 关闭
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await ready()
    expect(document.querySelector('.an-select__menu')).toBeTruthy()
    pointerdown(trigger)
    await nextTick()
    expect(document.querySelector('.an-select__menu')).toBeTruthy()
    const outside = document.createElement('div')
    document.body.appendChild(outside)
    pointerdown(outside)
    await nextTick()
    expect(document.querySelector('.an-select__menu')).toBeNull()

    // 再开：点 trigger 自身 toggle 关闭（pointerdown 不先关，click 正常关）
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await ready()
    expect(document.querySelector('.an-select__menu')).toBeTruthy()
    trigger.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(document.querySelector('.an-select__menu')).toBeNull()
  })

  it('选中项仍写回 modelValue 并关闭；分组 tabs 仍由面板顶部渲染且切换生效', async () => {
    const opts = [
      { value: 'a1', label: '甲一', group: '在线 · A' },
      { value: 'a2', label: '甲二', group: '在线 · A' },
      { value: 'a3', label: '甲三', group: '在线 · A' },
      { value: 'b1', label: '乙一', group: '内置 · B' },
      { value: 'b2', label: '乙二', group: '内置 · B' },
    ]
    const w = track(mount(AnSelect, {
      props: { modelValue: '', options: opts },
      attachTo: document.body,
    }))
    const trigger = w.element.querySelector('.an-select__trigger') as HTMLElement
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await ready()
    const panel = document.querySelector('.an-select__menu') as HTMLElement
    const tabs = panel.querySelector('.alpha-select-pop__tabs') as HTMLElement
    expect(tabs).toBeTruthy()
    expect([...tabs.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['全部', '内置', '在线'])
    // tabs 在搜索栏之前（旧顺序）
    expect(orderOf(tabs, panel.querySelector('[data-control-asset="search"]')!)).toBe(true)

    // 切到「内置」档
    const builtinBtn = [...tabs.querySelectorAll('button')].find((b) => b.textContent === '内置') as HTMLButtonElement
    builtinBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(labelsIn(panel)).toEqual(['乙一', '乙二'])

    // 点选一项 → emit 并关闭
    const row = [...panel.querySelectorAll('.alpha-select-pop__item')][0] as HTMLElement
    row.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(w.emitted('update:modelValue')?.[0]).toEqual(['b1'])
    expect(document.querySelector('.an-select__menu')).toBeNull()
  })
})

describe('复用证明（真实挂载）：ProviderModelSelect 经 dropdownPanelAsset + searchBarAsset', () => {
  const OPTS = [
    { id: 'gpt-4o', name: 'GPT-4o', group: '在线 · OpenAI' },
    { id: 'gpt-4', name: 'GPT-4', group: '在线 · OpenAI' },
    { id: 'llama3', name: 'llama3', group: '内置 · llama.cpp' },
    { id: 'llama3-70b', name: 'llama3-70b', group: '内置 · llama.cpp' },
    { id: 'qwen2', name: 'qwen2', group: '在线 · Qwen' },
    { id: 'deepseek', name: 'deepseek', group: '在线 · DeepSeek' },
  ]

  it('打开后菜单根 = 下拉面板资产、搜索栏 = 搜索栏资产（旧类名保留）；搜索过滤/tabs 切换/选中写回', async () => {
    const w = track(mount(ProviderModelSelect, {
      props: { modelValue: '', mode: 'model', options: OPTS },
      attachTo: document.body,
    }))
    const trigger = w.element.querySelector('input.alpha-widget--text') as HTMLInputElement
    expect(trigger).toBeTruthy()
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await ready()

    const panel = document.querySelector('.provider-model-select__menu') as HTMLElement
    expect(panel).toBeTruthy()
    for (const cls of ['alpha-select-pop', 'an-menu-pop', 'an-control-panel', 'provider-model-select__menu']) {
      expect(panel.classList.contains(cls)).toBe(true)
    }
    expect(panel.getAttribute('data-shell-control')).toBe('popover')
    expect(panel.getAttribute('data-control-asset')).toBe('dropdown-panel')
    expect(panel.style.position).toBe('fixed')

    // 搜索栏资产（面板内唯一 input）
    const search = panel.querySelector('[data-control-asset="search"]') as HTMLElement
    expect(search).toBeTruthy()
    expect(search.classList.contains('alpha-select-pop__search')).toBe(true)
    expect(search.classList.contains('provider-model-select__search')).toBe(true)
    expect(panel.querySelectorAll('input').length).toBe(1)
    const input = search.querySelector('input.alpha-select-pop__search-input') as HTMLInputElement
    expect(input.placeholder).toBe('搜索模型…')
    expect(labelsIn(panel).length).toBe(6)

    // tabs 由面板顶部资产渲染（全部 / 内置 / 在线），在搜索栏前
    const tabs = panel.querySelector('.alpha-select-pop__tabs') as HTMLElement
    expect(tabs).toBeTruthy()
    expect([...tabs.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['全部', '内置', '在线'])
    expect(orderOf(tabs, search)).toBe(true)

    // 搜索行输入过滤（经 searchBarAsset.onInput → onFilter）
    typeInto(input, 'gpt')
    await nextTick()
    expect(labelsIn(panel)).toEqual(expect.arrayContaining(['GPT-4o', 'GPT-4']))
    expect(labelsIn(panel)).not.toContain('llama3')

    // 清空后再切 tab（内置）
    typeInto(input, '')
    await nextTick()
    const builtinBtn = [...tabs.querySelectorAll('button')].find((b) => b.textContent === '内置') as HTMLButtonElement
    builtinBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(labelsIn(panel)).toEqual(['llama3', 'llama3-70b'])

    // 点选一项 → 写回 modelValue 并关闭
    const row = [...panel.querySelectorAll('.alpha-select-pop__item')][0] as HTMLElement
    row.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(w.emitted('update:modelValue')?.[0]).toEqual(['llama3'])
    expect(document.querySelector('.provider-model-select__menu')).toBeNull()
  })

  it('开关语义：trigger 不算外部点（ignore）；外点 pointerdown 与 Esc 由壳关闭', async () => {
    const w = track(mount(ProviderModelSelect, {
      props: { modelValue: '', mode: 'model', options: OPTS },
      attachTo: document.body,
    }))
    const trigger = w.element.querySelector('input.alpha-widget--text') as HTMLInputElement
    const openMenu = async (): Promise<void> => {
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await ready()
    }
    const panelNow = (): HTMLElement | null => document.querySelector('.provider-model-select__menu')

    await openMenu()
    expect(panelNow()).toBeTruthy()
    // trigger 上的 pointerdown 不误关（ignore rootRef）
    pointerdown(trigger)
    await nextTick()
    expect(panelNow()).toBeTruthy()

    // 外部 pointerdown → 壳 onClose
    const outside = document.createElement('div')
    document.body.appendChild(outside)
    pointerdown(outside)
    await nextTick()
    expect(panelNow()).toBeNull()

    // 再开 → Esc（文档捕获，AnMenuPop）
    await openMenu()
    expect(panelNow()).toBeTruthy()
    escapeDoc()
    await nextTick()
    expect(panelNow()).toBeNull()

    // 再开 → chevron 点击收盘（宿主自身逻辑保留）
    await openMenu()
    expect(panelNow()).toBeTruthy()
    const chevron = w.element.querySelector('.provider-model-select__chevron') as HTMLElement
    chevron.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(panelNow()).toBeNull()
  })
})
