/**
 * core-evox-shell.ts —— REQ-04/05 壳侧富控件与 EvoX 四区布局（r23/r24，纯加法）
 * 边界：与 workbench-panels.ts 同构 —— 只吃业务数据/语义枚举/回调；不接收包内 className/style/HTML；
 * DOM 结构、类名、皮肤、拖放、分屏与缩放全归壳，颜色/字体只用 --an-* 设计 token。
 * 包通过 ctx.controls.splitButton / railTabs / collapsible、ctx.dialog.form、ctx.panels.evoxShell 调用。
 */
import { h, type VNodeChild } from 'vue'

function call(fn: unknown, ...args: unknown[]): void {
  if (typeof fn === 'function') (fn as (...a: unknown[]) => void)(...args)
}
function str(v: unknown): string {
  return v == null ? '' : String(v)
}
function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

export interface SplitButtonPrimary {
  label: string
  disabled?: boolean
  title?: string
  onClick?: () => void
}
export interface SplitButtonItem {
  id: string
  label: string
  hint?: string
  disabled?: boolean
  selected?: boolean
  onClick?: () => void
}
export interface SplitButtonOptions {
  primary?: SplitButtonPrimary
  items?: SplitButtonItem[]
  label?: string
  ariaLabel?: string
  moreHint?: string
  disabled?: boolean
  open?: boolean
  onToggle?: () => void
  onSelect?: (id: string) => void
  onClose?: () => void
  class?: string
  'data-testid'?: string
}

export interface RailTabItem {
  id: string
  label: string
  icon?: string
  hint?: string
  disabled?: boolean
  selected?: boolean
}
export interface RailTabsOptions {
  items?: RailTabItem[]
  value?: string
  selectionMode?: 'single' | 'multiple'
  ariaLabel?: string
  onChange?: (id: string) => void
  class?: string
  'data-testid'?: string
}

export interface CollapsibleOptions {
  title: string
  open?: boolean
  disabled?: boolean
  hint?: string
  onToggle?: () => void
  children?: VNodeChild
  class?: string
  'data-testid'?: string
}

export interface DropZoneOptions {
  children?: VNodeChild
  onDropFiles?: (files: DroppedFile[]) => void
  onDropRejected?: (reason: string) => void
  class?: string
  'data-testid'?: string
}

export interface RichControlsApi {
  splitButton(opts: SplitButtonOptions): VNodeChild
  railTabs(opts: RailTabsOptions): VNodeChild
  collapsible(opts: CollapsibleOptions): VNodeChild
  /** r24：壳管原生拖放附件，包只收路径清单 */
  dropZone(opts: DropZoneOptions): VNodeChild
}

function filesFromEvent(ev: DragEvent): DroppedFile[] {
  const list = ev.dataTransfer?.files
  if (!list || list.length === 0) return []
  const files: DroppedFile[] = []
  for (const f of Array.from(list)) {
    const wrapped = f as File & { path?: string }
    let p = str(wrapped.path)
    if (!p && typeof window !== 'undefined') {
      try {
        const webUtils = (window as unknown as { electron?: { webUtils?: { getPathForFile?: (file: File) => string } } }).electron?.webUtils
        p = str(webUtils?.getPathForFile?.(f))
      } catch { /* 非桌面壳取不到绝对路径 */ }
    }
    files.push({ path: p || f.name, name: f.name, size: f.size })
  }
  return files
}

/** 壳控件工厂：全部消费 createMenuShell / shellControls.button 的统一容器与 token，不另造浮层皮肤 */
export function createRichControls(opts: {
  h: typeof h
  button: (o: Record<string, unknown>) => VNodeChild
  menu: (o: Record<string, unknown>) => VNodeChild
}): RichControlsApi {
  const { button, menu } = opts
  return {
    splitButton(o) {
      const primary = o.primary || { label: str(o.label) || '允许一次' }
      const items = Array.isArray(o.items) ? o.items : []
      const open = o.open === true
      const disabled = o.disabled === true
      const rootProps: Record<string, unknown> = {
        class: ['azb__evox-split', o.class].filter(Boolean).join(' '),
        'data-shell-control': 'split-button',
        'data-open': open ? 'true' : 'false',
      }
      if (o['data-testid']) rootProps['data-testid'] = o['data-testid']
      const children: VNodeChild[] = [
        button({
          label: primary.label,
          variant: 'primary',
          size: 'sm',
          disabled: disabled || primary.disabled === true,
          title: primary.title,
          class: 'azb__evox-split__primary',
          onClick: primary.onClick,
        }),
        button({
          label: '▾',
          variant: 'primary',
          size: 'sm',
          disabled: disabled || (items.length === 0 && !o.onToggle),
          title: o.moreHint || '更多允许选项',
          ariaLabel: o.moreHint || o.ariaLabel || '更多允许选项',
          class: 'azb__evox-split__toggle',
          'data-action': 'approval-more',
          onClick: () => { call(o.onToggle); if (open) call(o.onClose) },
        }),
        menu({
          open,
          role: 'menu',
          ariaLabel: o.ariaLabel || o.moreHint || '更多允许选项',
          class: 'azb__evox-split__menu',
          onClose: o.onClose,
          children: h('div', { class: 'azb__evox-split__items' }, items.map((it) => button({
            label: it.label,
            variant: 'default',
            size: 'sm',
            disabled: it.disabled === true,
            title: it.hint,
            class: ['azb__evox-split__item', it.selected ? 'is-selected' : ''].filter(Boolean).join(' '),
            'data-item-id': it.id,
            'data-shell-control': 'split-button-item',
            onClick: () => { call(it.onClick); call(o.onSelect, it.id); call(o.onClose) },
          }))),
        }),
      ]
      return h('div', rootProps, children)
    },
    railTabs(o) {
      const items = Array.isArray(o.items) ? o.items : []
      const mode = o.selectionMode === 'multiple' ? 'multiple' : 'single'
      const rootProps: Record<string, unknown> = {
        class: ['azb__evox-rail', o.class].filter(Boolean).join(' '),
        role: 'tablist',
        'aria-label': o.ariaLabel || '视图切换',
        'data-shell-control': 'rail-tabs',
        'data-selection-mode': mode,
      }
      if (o['data-testid']) rootProps['data-testid'] = o['data-testid']
      return h('div', rootProps, items.map((it) => {
        const selected = it.selected === true || (o.value !== undefined && it.id === o.value)
        return h('button', {
          type: 'button',
          class: ['azb__evox-rail__item', selected ? 'is-selected' : ''].filter(Boolean).join(' '),
          role: 'tab',
          'aria-selected': selected ? 'true' : 'false',
          'aria-label': it.label,
          title: it.hint || it.label,
          disabled: it.disabled === true,
          'data-item-id': it.id,
          'data-shell-control': 'rail-tab',
          onClick: () => call(o.onChange, it.id),
        }, [it.icon ? h('span', { class: 'azb__evox-rail__icon', 'aria-hidden': 'true' }, it.icon) : null,
          h('span', { class: 'azb__evox-rail__label' }, it.label)])
      }))
    },
    collapsible(o) {
      const open = o.open === true
      const rootProps: Record<string, unknown> = {
        class: ['azb__evox-collapsible', o.class].filter(Boolean).join(' '),
        'data-shell-control': 'collapsible',
        'data-open': open ? 'true' : 'false',
      }
      if (o['data-testid']) rootProps['data-testid'] = o['data-testid']
      return h('div', rootProps, [
        h('button', {
          type: 'button',
          class: 'azb__evox-collapsible__head',
          'aria-expanded': open ? 'true' : 'false',
          disabled: o.disabled === true,
          title: o.hint,
          onClick: () => call(o.onToggle),
        }, [h('span', { class: 'azb__evox-collapsible__arrow', 'aria-hidden': 'true' }, open ? '▾' : '▸'),
          h('span', null, o.title)]),
        open ? h('div', { class: 'azb__evox-collapsible__body' }, o.children as any) : null,
      ])
    },
    dropZone(o) {
      const props: Record<string, unknown> = {
        class: ['azb__evox-dropzone', o.class].filter(Boolean).join(' '),
        'data-shell-control': 'drop-zone',
        'data-dragover': 'false',
        onDragover: (e: DragEvent) => {
          if (e.dataTransfer?.files?.length) {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
            ;(e.currentTarget as HTMLElement | null)?.setAttribute?.('data-dragover', 'true')
          }
        },
        onDragleave: (e: DragEvent) => {
          ;(e.currentTarget as HTMLElement | null)?.setAttribute?.('data-dragover', 'false')
        },
        onDrop: (e: DragEvent) => {
          ;(e.currentTarget as HTMLElement | null)?.setAttribute?.('data-dragover', 'false')
          const files = filesFromEvent(e)
          if (!files.length) return
          e.preventDefault()
          if (typeof o.onDropFiles === 'function') call(o.onDropFiles, files)
          else call(o.onDropRejected, '当前会话不接受拖放附件')
        },
      }
      if (o['data-testid']) props['data-testid'] = o['data-testid']
      return h('div', props, o.children as any)
    },
  }
}

export interface EvoxShellLayout {
  sidebarWidth?: number
  filesWidth?: number
  sidebarCollapsed?: boolean
  filesCollapsed?: boolean
  split?: 'single' | 'dual'
  minSidebarWidth?: number
  maxSidebarWidth?: number
  minFilesWidth?: number
  maxFilesWidth?: number
}

export interface DroppedFile {
  path: string
  name: string
  size?: number
}

export interface EvoxShellOptions {
  sidebar: VNodeChild
  chat: VNodeChild
  composer: VNodeChild
  files: VNodeChild
  layout?: EvoxShellLayout
  onLayoutChange?: (patch: Partial<EvoxShellLayout>) => void
  onResizePane?: (pane: 'sidebar' | 'files', width: number) => void
  onTogglePane?: (pane: 'sidebar' | 'files') => void
  onDropFiles?: (files: DroppedFile[]) => void
  onDropRejected?: (reason: string) => void
  class?: string
}

/** 四区布局：壳管皮肤/拖放/缩放/分屏；包只传四区 vnode 与回调（REQ-05）。 */
export function renderEvoxShell(o: EvoxShellOptions): VNodeChild {
  const layout = o.layout || {}
  const sidebarWidth = clamp(Number(layout.sidebarWidth ?? 260), 180, 480)
  const filesWidth = clamp(Number(layout.filesWidth ?? 320), 220, 640)
  const sidebarCollapsed = layout.sidebarCollapsed === true
  const filesCollapsed = layout.filesCollapsed === true
  const split = layout.split === 'single' ? 'single' : 'dual'

  const startResize = (pane: 'sidebar' | 'files', ev: MouseEvent) => {
    ev.preventDefault()
    const root = (ev.currentTarget as HTMLElement | null)?.closest?.('.azb__evox-shell') as HTMLElement | null
    if (!root) return
    const rect = root.getBoundingClientRect()
    const reverse = pane === 'files'
    const min = Number(layout[`min${pane === 'sidebar' ? 'Sidebar' : 'Files'}Width`] ?? (pane === 'sidebar' ? 180 : 220))
    const max = Number(layout[`max${pane === 'sidebar' ? 'Sidebar' : 'Files'}Width`] ?? (pane === 'sidebar' ? 480 : 640))
    const onMove = (e: MouseEvent): void => {
      const raw = reverse ? rect.right - e.clientX : e.clientX - rect.left
      const width = Math.round(clamp(raw, min, max))
      call(o.onResizePane, pane, width)
      call(o.onLayoutChange, pane === 'sidebar' ? { sidebarWidth: width } : { filesWidth: width })
    }
    const onUp = (): void => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
      }
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    }
  }

  return h('div', {
    class: ['azb__evox-shell', o.class].filter(Boolean).join(' '),
    'data-shell-control': 'evox-shell',
    'data-sidebar-collapsed': sidebarCollapsed ? 'true' : 'false',
    'data-files-collapsed': filesCollapsed ? 'true' : 'false',
    'data-split': split,
    style: {
      '--azb-evox-sidebar-w': `${sidebarWidth}px`,
      '--azb-evox-files-w': `${filesWidth}px`,
    },
  }, [
    sidebarCollapsed ? null : h('aside', { class: 'azb__evox-shell__sidebar', 'data-pane': 'sidebar' }, [
      o.sidebar,
      h('button', {
        type: 'button', class: 'azb__evox-shell__pane-btn', title: '收起侧栏',
        'data-action': 'toggle-sidebar', onClick: () => call(o.onTogglePane, 'sidebar'),
      }, '‹'),
    ]),
    sidebarCollapsed ? null : h('div', {
      class: 'azb__evox-shell__splitter azb__evox-shell__splitter--left',
      role: 'separator', 'aria-orientation': 'vertical', 'data-pane': 'sidebar',
      onMousedown: (e: MouseEvent) => startResize('sidebar', e),
    }),
    h('main', {
      class: 'azb__evox-shell__center',
      onDragover: (e: DragEvent) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' } },
      onDrop: (e: DragEvent) => {
        const files = filesFromEvent(e)
        if (!files.length) return
        e.preventDefault()
        if (typeof o.onDropFiles === 'function') call(o.onDropFiles, files)
        else call(o.onDropRejected, '当前会话不接受拖放附件')
      },
    }, [
      h('div', { class: 'azb__evox-shell__chat', 'data-pane': 'chat' }, o.chat as any),
      o.composer ? h('div', { class: 'azb__evox-shell__composer', 'data-pane': 'composer' }, o.composer as any) : null,
    ]),
    split === 'single' ? null : (filesCollapsed ? null : h('div', {
      class: 'azb__evox-shell__splitter azb__evox-shell__splitter--right',
      role: 'separator', 'aria-orientation': 'vertical', 'data-pane': 'files',
      onMousedown: (e: MouseEvent) => startResize('files', e),
    })),
    split === 'single' ? null : (filesCollapsed ? null : h('aside', { class: 'azb__evox-shell__files', 'data-pane': 'files' }, [
      h('button', {
        type: 'button', class: 'azb__evox-shell__pane-btn', title: '收起右面板',
        'data-action': 'toggle-files', onClick: () => call(o.onTogglePane, 'files'),
      }, '›'),
      o.files,
    ])),
    (sidebarCollapsed ? h('button', {
      type: 'button', class: 'azb__evox-shell__restore azb__evox-shell__restore--left', title: '展开侧栏',
      'data-action': 'toggle-sidebar', onClick: () => call(o.onTogglePane, 'sidebar'),
    }, '›') : null),
    (split === 'dual' && filesCollapsed ? h('button', {
      type: 'button', class: 'azb__evox-shell__restore azb__evox-shell__restore--right', title: '展开右面板',
      'data-action': 'toggle-files', onClick: () => call(o.onTogglePane, 'files'),
    }, '‹') : null),
  ])
}
