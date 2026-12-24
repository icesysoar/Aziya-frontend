// control-assets.ts — 壳控件资产目录（catalog）与组合装配入口
// 资产 = 宿主可直接复用的**唯一实现**：搜索栏（AnSearch 资产化）与下拉面板容器（createMenuShell 资产化）。
// 规则：新增控件只能从本目录装配 —— 宿主不得再自写 search input / 菜单容器 / 文档级关闭监听 / 新样式。
// 形状与几何全部来自既有实现与 --an-control-* token；本文件只写装配，不写死颜色、不造新 px 档。
// 目录数据（CONTROL_ASSET_CATALOG）可被测试与 docs/control-assets.md 直接引用。
import { h, type VNode, type VNodeChild } from 'vue'
import { AnSearch } from '../node-packages/tool/core/tool-searchbar.ts'
import {
  createMenuShell,
  selectMenuTabsNode,
  type MenuShellKind,
  type SelectMenuTabs,
} from './node-select-menu.ts'

export interface ControlAssetSlot {
  /** 插槽名（宿主/资产可填充的位置） */
  readonly name: string
  readonly description: string
}

export interface ControlAssetEntry {
  readonly id: string
  readonly label: string
  /** 唯一实现出处：`<仓内相对路径>#<符号>` */
  readonly source: string
  /** 根元素稳定类名（空格分隔） */
  readonly rootClass: string
  /** 根元素 `data-control-asset` 标记值；无标记为 null */
  readonly dataControlAsset: string | null
  /** 可装配插槽（叶资产无插槽） */
  readonly slots: readonly ControlAssetSlot[]
  readonly variants: readonly string[]
}

export const CONTROL_ASSET_CATALOG = {
  searchBar: {
    id: 'searchBar',
    label: '搜索栏',
    source: 'node-packages/tool/core/tool-searchbar.ts#AnSearch',
    rootClass: 'alpha-search alpha-select-pop__search an-control-search',
    dataControlAsset: 'search',
    slots: [],
    variants: ['plain'],
  },
  dropdownPanel: {
    id: 'dropdownPanel',
    label: '下拉面板容器',
    source: 'src/control-assets.ts#dropdownPanelAsset -> src/node-select-menu.ts#createMenuShell(AnMenuPop)',
    rootClass: 'alpha-select-pop an-menu-pop an-control-panel',
    dataControlAsset: 'dropdown-panel',
    slots: [
      { name: 'header', description: '面板顶部说明/自定义头（可选）' },
      { name: 'tabs', description: '档位 tab 行（SelectMenuTabs；与 selectMenuChildren 共用 selectMenuTabsNode）' },
      { name: 'search', description: '搜索栏资产（searchBarAsset）顶部插槽；传 search 即渲染' },
      { name: 'default', description: '默认插槽：候选列表行（通常由 selectMenuChildren 产出）' },
      { name: 'footer', description: '面板底部注脚（可选）' },
    ],
    variants: ['plain', 'searchable'],
  },
  menuShell: {
    id: 'menuShell',
    label: '浮层容器壳',
    source: 'src/node-select-menu.ts#createMenuShell',
    rootClass: 'alpha-select-pop an-menu-pop',
    dataControlAsset: null,
    slots: [{ name: 'default', description: '壳内内容' }],
    variants: ['popover', 'select', 'menu'],
  },
  button: {
    id: 'button',
    label: '壳按钮',
    source: 'src/shell-package-runtime.ts#shellControls.button',
    rootClass: 'azb__btn an-control-btn',
    dataControlAsset: null,
    slots: [{ name: 'default', description: '按钮内容（children，缺省为 label）' }],
    variants: ['default', 'primary', 'ghost', 'icon', 'danger'],
  },
  outputWindow: {
    id: 'outputWindow',
    label: '输出窗口',
    source: 'src/shell-package-runtime.ts#shellControls.output',
    rootClass: 'log-block-node an-control-output',
    dataControlAsset: null,
    slots: [
      { name: 'header', description: '窗口头部（header 或缺省 title）' },
      { name: 'body', description: '输出正文（lines / placeholder 空态）' },
    ],
    variants: ['default', 'empty'],
  },
} as const satisfies Record<string, ControlAssetEntry>

export type ControlAssetId = keyof typeof CONTROL_ASSET_CATALOG

/** 取目录条目：已知 id 返回窄类型，未知 id 运行期返回 undefined */
export function controlAsset<K extends ControlAssetId>(id: K): (typeof CONTROL_ASSET_CATALOG)[K]
export function controlAsset(id: string): ControlAssetEntry | undefined
export function controlAsset(id: string): ControlAssetEntry | undefined {
  const catalog: Record<string, ControlAssetEntry> = CONTROL_ASSET_CATALOG
  return Object.prototype.hasOwnProperty.call(catalog, id) ? catalog[id] : undefined
}

// ─── 搜索栏资产：唯一实现 = AnSearch（node-packages/tool/core/tool-searchbar.ts）────────────
export interface SearchBarAssetOptions {
  value?: string
  placeholder?: string
  /** 输入 / 清除（× 清空时回空串）回调 */
  onInput?: (value: string) => void
  onKeydown?: (e: KeyboardEvent) => void
  onMousedown?: (e: MouseEvent) => void
  disabled?: boolean
  /** 缺省 true（AnSearch 同款：有值才画 × 清除钮） */
  clearable?: boolean
  ariaLabel?: string
  /** 追加到 AnSearch 根上的宿主类名 */
  class?: string
  style?: string | Record<string, string>
  /** 挂载后把焦点交给搜索输入（宿主不改 AnSearch 内部结构也能做到） */
  autoFocus?: boolean
  /** 内部 input 引用回调（对应旧 selectRef/searchRef 口径） */
  inputRef?: (el: HTMLInputElement | null) => void
}

/**
 * 渲染带 `data-control-asset="search"` 的搜索栏资产。
 * 不造第二套 input/CSS：markup 全由 AnSearch 产出，attrs（class/style/keydown/mousedown/data-*）落到其根。
 */
export function searchBarAsset(opts: SearchBarAssetOptions = {}): VNode {
  const placeholder = opts.placeholder || '搜索…'
  const props: Record<string, unknown> = {
    modelValue: opts.value ?? '',
    placeholder,
    disabled: !!opts.disabled,
    clearable: opts.clearable !== false,
    ariaLabel: opts.ariaLabel || placeholder,
    class: opts.class ? `an-control-search ${opts.class}` : 'an-control-search',
    'data-control-asset': 'search',
    'onUpdate:modelValue': (v: string) => { opts.onInput?.(v) },
  }
  if (opts.style !== undefined) props.style = opts.style
  if (opts.onKeydown) props.onKeydown = opts.onKeydown
  if (opts.onMousedown) props.onMousedown = opts.onMousedown
  if (opts.autoFocus || opts.inputRef) {
    props.onVnodeMounted = (vn: VNode) => {
      const root = vn.el as HTMLElement | null
      const input = root && typeof root.querySelector === 'function'
        ? root.querySelector('input') as HTMLInputElement | null
        : null
      opts.inputRef?.(input)
      if (opts.autoFocus && input && typeof input.focus === 'function') input.focus()
    }
    props.onVnodeUnmounted = () => { opts.inputRef?.(null) }
  }
  return h(AnSearch, props)
}

// ─── 下拉面板容器资产：唯一实现 = createMenuShell / AnMenuPop（src/node-select-menu.ts）──────
export interface DropdownPanelSearchOptions extends SearchBarAssetOptions {}

export interface DropdownPanelOptions {
  /** 缺省 false → 返回 null（与 createMenuShell 的 open:false → null 同一开关口径） */
  open?: boolean
  /** 追加到面板根的宿主类（如 an-select__menu / provider-model-select__menu） */
  class?: string
  /** 宿主定位/尺寸样式（对象与壳几何合并；字符串排在壳几何之后，用户优先） */
  style?: string | Record<string, string>
  role?: string
  ariaLabel?: string
  title?: string
  /** 壳类选择：缺省 popover（menu 追加 azb__menu） */
  kind?: MenuShellKind
  onClose?: () => void
  onKeydown?: (e: KeyboardEvent) => void
  onMousedown?: (e: MouseEvent) => void
  onClick?: (e: MouseEvent) => void
  onContextmenu?: (e: MouseEvent) => void
  /** 外部触发器/宿主根：pointerdown 落在它里面不算「点外部」，不触发 onClose */
  ignore?: () => Element | null
  /** 面板根元素引用回调（宿主做视口滚动判定等） */
  panelRef?: (el: HTMLElement | null) => void
  /** 顶部档位 tab（与 selectMenuChildren 共用 selectMenuTabsNode，不另写一份） */
  tabs?: SelectMenuTabs
  /** 顶部搜索栏（searchBarAsset 落在面板顶部插槽） */
  search?: DropdownPanelSearchOptions
  header?: VNodeChild
  /** 默认插槽：候选列表行（通常 selectMenuChildren 的产物） */
  children?: VNodeChild
  footer?: VNodeChild
}

/**
 * 渲染带 `data-control-asset="dropdown-panel"` 的下拉面板容器资产。
 * 根类 = 壳类 `alpha-select-pop an-menu-pop` + `an-control-panel` + 宿主 class；
 * 关闭语义（外点 pointerdown / Esc）与 token 几何全部由 createMenuShell(AnMenuPop) 提供。
 * `open` 缺省 false → null，宿主显式传 open:true 才渲染。
 */
export function dropdownPanelAsset(opts: DropdownPanelOptions = {}): VNodeChild {
  if (!opts.open) return null
  const panelChildren: VNodeChild[] = []
  if (opts.header !== undefined && opts.header !== null && opts.header !== '') {
    panelChildren.push(h('div', { class: 'an-control-panel__header' }, opts.header))
  }
  if (opts.tabs && opts.tabs.items.length) {
    panelChildren.push(selectMenuTabsNode({ tabs: opts.tabs, class: 'an-control-panel__tabs' }))
  }
  if (opts.search) {
    const s = opts.search
    panelChildren.push(searchBarAsset({
      value: s.value,
      placeholder: s.placeholder,
      onInput: s.onInput,
      onKeydown: s.onKeydown,
      onMousedown: s.onMousedown,
      disabled: s.disabled,
      clearable: s.clearable,
      ariaLabel: s.ariaLabel,
      class: s.class ? `an-control-panel__search ${s.class}` : 'an-control-panel__search',
      style: s.style,
      autoFocus: s.autoFocus,
      inputRef: s.inputRef,
    }))
  }
  if (opts.children !== undefined && opts.children !== null) {
    if (Array.isArray(opts.children)) panelChildren.push(...(opts.children as VNodeChild[]))
    else panelChildren.push(opts.children)
  }
  if (opts.footer !== undefined && opts.footer !== null && opts.footer !== '') {
    panelChildren.push(h('div', { class: 'an-control-panel__footer' }, opts.footer))
  }
  return createMenuShell({
    open: true,
    kind: opts.kind || 'popover',
    role: opts.role,
    ariaLabel: opts.ariaLabel,
    title: opts.title,
    class: opts.class ? `an-control-panel ${opts.class}` : 'an-control-panel',
    style: opts.style,
    attrs: { 'data-control-asset': 'dropdown-panel' },
    ignore: opts.ignore,
    onRef: opts.panelRef,
    onClose: opts.onClose,
    onKeydown: opts.onKeydown,
    onMousedown: opts.onMousedown,
    onClick: opts.onClick,
    onContextmenu: opts.onContextmenu,
    children: panelChildren,
  })
}

export interface SearchableDropdownOptions extends DropdownPanelOptions {
  /** 缺省 true：顶部插槽渲染 searchBarAsset；false 退回 plain 下拉面板 */
  searchable?: boolean
}

/** 可搜索下拉组合入口 = 下拉面板资产 + 搜索栏资产（顶部插槽）+ 宿主提供列表行；不重复任何样式 */
export function searchableDropdown(opts: SearchableDropdownOptions = {}): VNodeChild {
  const { searchable = true, search, ...rest } = opts
  return dropdownPanelAsset({
    ...rest,
    search: searchable ? (search ?? {}) : undefined,
  })
}
