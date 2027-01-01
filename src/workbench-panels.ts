/**
 * workbench-panels.ts —— 官方「工作台面板」渲染函数（包调它，不自己写 CSS）
 * ============================================================================
 * 用法（包内 renderBoard，包继续自己调渲染函数，返回壳给的 VNode）：
 *   renderBoard(view) { return ctx.panels.sourceControl({ title, branch, commit, groups, review, graph, ...回调 }) }
 *   renderBoard(view) { return ctx.panels.editor({ tabs, activeTab, document, empty: { actions }, ...回调 }) }
 *
 * 边界：
 *   · 这里只吃业务数据/语义枚举/回调；不接收 className/style/HTML；DOM 结构与类名归壳；
 *   · 颜色/字体只用壳 `--an-*` / `--an-wb-*` token（见 workbench-tokens.css + workbench-panels.css），
 *     明暗/高对比自动跟随；原版 IDE 细节（深灰提交键、圆标、蓝图形线、键帽）在壳内一次对齐。
 */
import { registerOverlay } from './ui-overlay-manager.ts'
import { placePartCell } from './core-part-grid-cell.ts'
import { getCurrentInstance, h, type VNodeChild } from 'vue'
import { anWbIcon } from './workbench-icons.ts'
import { resolveComposerControlLayout, composerControlMenu, renderComposerControlZones } from './dsh-composer-render.ts'
import { highlightCodeHtml, renderMarkdownHtml } from './workbench-code.ts'
import {
  normalizeSourceStatus,
  normalizeWorkbenchState,
  type AgentChatParams,
  type AgentChatTaskHub,
  type ComposerMenuItem,
  type ChatMessage,
  type ChatToolCall,
  type ContextParams,
  type EditorDocument,
  type EditorParams,
  type EditorTab,
  type EngineParams,
  type ExplorerParams,
  type ExplorerTreeNode,
  type ReviewParams,
  type SourceControlGraph,
  type SourceControlGraphEntry,
  type SourceControlGroup,
  type SourceControlItem,
  type SourceControlParams,
  type SourceControlReview,
  type TaskListParams,
  type TerminalParams,
  type WorkbenchAction,
  type WorkbenchNotice,
  type WorkbenchParts,
  type WorkbenchTab,
} from './workbench-panel-types.ts'

function call(fn: unknown, ...args: unknown[]): void {
  if (typeof fn === 'function') (fn as (...a: unknown[]) => void)(...args)
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : v == null ? '' : String(v)
}

type AzElementEntry = {
  shape?: string
  geometry?: Record<string, unknown>
  style?: { vars?: Record<string, unknown> }
  css?: Record<string, unknown>
  visible?: boolean
}
const AZ_RADIUS_PX: Record<string, string> = { none: '0', sm: '4px', md: '8px', lg: '12px', xl: '16px', pill: '999px' }
const AZ_VAR_KEY_RE = /^--[a-z0-9-]+$/i
const AZ_LEN_RE = /^-?(?:\d+|\d*\.\d+)(?:px|rem|em|%|vh|vw|ch|ex|pt)$/
const AZ_CSS_PROP_RE = /^[a-z-]+$/
const AZ_CSS_VALUE_RE = /^[^;{}<>\\]*$/

/** 零件偏移：node.data.controlParts 里的 [{block, part, x, y, cell?}]，按元素 id 取自由位移或落格逻辑坐标 */
function partOffsetOf(partOffsets: unknown, id: string): { x: number; y: number; cell?: { col: number; row: number } } | null {
  const list = Array.isArray(partOffsets) ? partOffsets : []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (rec.part !== id) continue
    const x = Number(rec.x)
    const y = Number(rec.y)
    const nx = Number.isFinite(x) ? Math.round(x) : 0
    const ny = Number.isFinite(y) ? Math.round(y) : 0
    const c = rec.cell && typeof rec.cell === 'object' ? rec.cell as Record<string, unknown> : null
    const col = Number(c?.col)
    const row = Number(c?.row)
    const cell = Number.isInteger(col) && Number.isInteger(row) && col >= 0 && row >= 0 ? { col, row } : undefined
    if (nx || ny || cell) return { x: nx, y: ny, ...(cell ? { cell } : {}) }
  }
  return null
}

/** 落格零件在挂载/更新后按所在容器实际宽度重新铺格（预览舞台与真实面板同格、不脱节） */
function partCellHooks(partOffsets: unknown, id: string): Record<string, unknown> {
  const apply = (vn: { el?: unknown }): void => {
    if (vn.el instanceof HTMLElement) placePartCell(vn.el, id, partOffsets)
  }
  return { onVnodeMounted: apply, onVnodeUpdated: apply }
}

/** 给硬编码 data-az-el 的元素补位移与落格钩子（落格时位移由钩子按容器实算，无偏移返回空对象） */
function partOffsetStyle(partOffsets: unknown, id: string): Record<string, unknown> {
  const off = partOffsetOf(partOffsets, id)
  if (!off) return {}
  if (off.cell) return partCellHooks(partOffsets, id)
  const style = `translate:${off.x}px ${off.y}px`
  return { style, ...partCellHooks(partOffsets, id) }
}

/** 元素级外观：把 resolveElementAppearance 的产出落成 data-az-el 标记 + 内联 CSS 变量（形状分支在 workbench-panels.css） */
function azElProps(elements: unknown, id: string, forceMarker = false, partOffsets: unknown = null): Record<string, unknown> {
  const entry = elements && typeof elements === 'object' ? (elements as Record<string, AzElementEntry>)[id] : undefined
  const off = partOffsetOf(partOffsets, id)
  // 预览舞台拆零件模式 / 有零件偏移：无外观描述符也要打标记
  if ((!entry || typeof entry !== 'object') && !forceMarker && !off) return {}
  const out: Record<string, unknown> = { 'data-az-el': id, ...partCellHooks(partOffsets, id) }
  const decls: string[] = []
  if (off && !off.cell) decls.push(`translate:${off.x}px ${off.y}px`)
  if (!entry || typeof entry !== 'object') {
    if (decls.length) out.style = decls.join(';')
    return out
  }
  if (typeof entry.shape === 'string' && entry.shape) out['data-az-el-shape'] = entry.shape
  if (entry.visible === false) out['data-az-el-visible'] = '0'
  const geo = entry.geometry
  if (geo && typeof geo === 'object') {
    const radius = (geo as Record<string, unknown>).radius
    if (typeof radius === 'string') {
      if (AZ_RADIUS_PX[radius]) decls.push(`border-radius:${AZ_RADIUS_PX[radius]}`)
      else if (AZ_LEN_RE.test(radius)) decls.push(`border-radius:${radius}`)
    }
    for (const key of ['height', 'width', 'gap']) {
      const value = (geo as Record<string, unknown>)[key]
      if (typeof value === 'string' && AZ_LEN_RE.test(value)) decls.push(`${key}:${value}`)
    }
  }
  const styleVars = entry.style && typeof entry.style === 'object' ? entry.style.vars : null
  if (styleVars && typeof styleVars === 'object') {
    for (const key of Object.keys(styleVars)) {
      if (!AZ_VAR_KEY_RE.test(key)) continue
      const value = (styleVars as Record<string, unknown>)[key]
      if (typeof value === 'string' && value.length <= 200 && !/[;{}<>]/.test(value)) decls.push(`${key}:${value}`)
    }
  }
  if (entry.css && typeof entry.css === 'object') {
    for (const prop of Object.keys(entry.css)) {
      if (!AZ_CSS_PROP_RE.test(prop)) continue
      const value = (entry.css as Record<string, unknown>)[prop]
      if (typeof value === 'string' && value.length <= 160 && AZ_CSS_VALUE_RE.test(value) && !/url\s*\(|expression\s*\(|@import/i.test(value)) {
        decls.push(`${prop}:${value}`)
      }
    }
  }
  if (decls.length) out.style = decls.join(';')
  return out
}

// ---- 行为层：descriptor.behavior -> 悬停态 / 点击态 CSS（只认 --an-* 变量，色值全走既有 --an-wb-* 令牌）----
const BEHAVIOR_VAR_KEY_RE = /^--an-[a-z0-9-]+$/i
const BEHAVIOR_FORBIDDEN_RE = /[;{}<>\\]|<\/style|<script|@import|url\s*\(|expression\s*\(|javascript\s*:|vbscript\s*:|data\s*:/i
const BEHAVIOR_CURSORS = new Set(['pointer', 'default', 'not-allowed', 'grab', 'text'])
const BEHAVIOR_TRANSITION_PART = '(?:all|opacity|transform|background(?:-color)?|color|filter|box-shadow|border-color)(?:\\s+\\d+(?:\\.\\d+)?(?:ms|s))?(?:\\s+(?:ease|ease-in|ease-out|ease-in-out|linear))?'
const BEHAVIOR_TRANSITION_RE = new RegExp(`^${BEHAVIOR_TRANSITION_PART}(?:\\s*,\\s*${BEHAVIOR_TRANSITION_PART})*$`, 'i')

function safeBehaviorVarValue(value: unknown): string {
  if (typeof value !== 'string') return ''
  const v = value.trim()
  return !v || v.length > 200 || BEHAVIOR_FORBIDDEN_RE.test(v) ? '' : v
}

function behaviorStateStyle(state: 'hover' | 'active', raw: unknown): string {
  if (!raw || typeof raw !== 'object') return ''
  const s = raw as Record<string, unknown>
  if (s.enabled === false) return ''
  const prefix = `--an-h6-${state}`
  const decls: string[] = []
  const opacity = typeof s.opacity === 'number' && Number.isFinite(s.opacity) && s.opacity >= 0 && s.opacity <= 1 ? s.opacity : 1
  const scale = typeof s.scale === 'number' && Number.isFinite(s.scale) && s.scale >= 0.5 && s.scale <= 2 ? s.scale : 1
  const fallback = state === 'hover'
    ? 'background-color 150ms ease, opacity 150ms ease, transform 150ms ease'
    : 'background-color 90ms ease, opacity 90ms ease, transform 90ms ease'
  const transition = typeof s.transition === 'string' && BEHAVIOR_TRANSITION_RE.test(s.transition.trim()) ? s.transition.trim() : fallback
  const cursor = typeof s.cursor === 'string' && BEHAVIOR_CURSORS.has(s.cursor) ? s.cursor : 'default'
  decls.push(`${prefix}-opacity: ${opacity}`, `${prefix}-scale: ${scale}`, `${prefix}-transition: ${transition}`, `${prefix}-cursor: ${cursor}`)
  const vars = s.vars && typeof s.vars === 'object' ? s.vars as Record<string, unknown> : null
  if (vars) {
    for (const key of Object.keys(vars)) {
      if (!BEHAVIOR_VAR_KEY_RE.test(key)) continue
      const value = safeBehaviorVarValue(vars[key])
      if (value) decls.push(`${key}: ${value}`)
    }
  }
  const bgToken = state === 'hover' ? '--an-wb-hover' : '--an-wb-selected'
  decls.push(
    `opacity: var(${prefix}-opacity)`,
    `transform: scale(var(${prefix}-scale))`,
    `transition: var(${prefix}-transition)`,
    `cursor: var(${prefix}-cursor)`,
    `background-color: var(${bgToken})`,
  )
  return `[data-h6-behavior]:${state} { ${decls.join('; ')} }`
}

/** 行为层渲染：读描述符 behavior，输出悬停/点击态 CSS；无行为层或全禁用返回空串 */
export function behaviorStyleOf(descriptor: unknown): string {
  if (!descriptor || typeof descriptor !== 'object') return ''
  const behavior = (descriptor as Record<string, unknown>).behavior
  if (!behavior || typeof behavior !== 'object') return ''
  return [
    behaviorStateStyle('hover', (behavior as Record<string, unknown>).hover),
    behaviorStateStyle('active', (behavior as Record<string, unknown>).active),
  ].filter(Boolean).join('\n')
}

let behaviorStyleSeq = 0
/** 真实板块接线：优先显式参数，否则从当前 Board 实例的 node.data.blockAppearance 读取行为层 */
function behaviorDescriptorOf(params: Record<string, unknown>): unknown {
  const explicit = params.behavior || params.blockAppearance || (params.composer as Record<string, unknown> | undefined)?.behavior
  if (explicit && typeof explicit === 'object') return (explicit as Record<string, unknown>).behavior ? explicit : { behavior: explicit }
  const inst = getCurrentInstance() as any
  let cur = inst
  for (let i = 0; cur && i < 4; i++) {
    const node = cur.props?.node
    if (node && typeof node === 'object') {
      const data = node.data
      const widgets = node.widgetValues
      if (data && typeof data === 'object' && data.blockAppearance) return data.blockAppearance
      if (widgets && typeof widgets === 'object' && widgets.blockAppearance) return widgets.blockAppearance
    }
    cur = cur.parent
  }
  return null
}

function behaviorPanelInjection(params: Record<string, unknown>): { attrs: Record<string, unknown>; styleNode: VNodeChild | null } {
  const css = behaviorStyleOf(behaviorDescriptorOf(params))
  if (!css) return { attrs: {}, styleNode: null }
  const id = `h6b-${++behaviorStyleSeq}`
  return {
    attrs: { 'data-h6-behavior': id },
    styleNode: h('style', { 'data-h6-behavior-css': '' }, css.replaceAll('[data-h6-behavior]', `[data-h6-behavior="${id}"]`)),
  }
}

function stateBlock(state: string, error: string, loadingText: string, empty: { title?: string; hint?: string } | undefined): VNodeChild | null {
  if (state === 'loading') return h('div', { class: 'an-wb-state an-wb-state--loading', role: 'status' }, loadingText || '加载中…')
  if (state === 'error') return h('div', { class: 'an-wb-state an-wb-state--error', role: 'alert' }, error || '加载失败')
  if (state === 'empty') {
    return h('div', { class: 'an-wb-state an-wb-state--empty' }, [
      h('strong', { class: 'an-wb-state__title' }, str(empty?.title) || '暂无内容'),
      empty?.hint ? h('span', { class: 'an-wb-state__hint' }, str(empty.hint)) : null,
    ])
  }
  return null
}

function noticeBlock(notice: WorkbenchNotice | undefined): VNodeChild | null {
  if (!notice || !str(notice.text)) return null
  const kind = notice.kind === 'warning' || notice.kind === 'error' ? notice.kind : 'info'
  return h('div', { class: ['an-wb-notice', `is-${kind}`], role: kind === 'error' ? 'alert' : 'status' }, [
    h('span', { class: 'an-wb-notice__text' }, str(notice.text)),
    notice.details
      ? h('details', { class: 'an-wb-notice__details', onToggle: onDetailsToggle }, [
          h('summary', {}, '详情'),
          h('pre', { class: 'an-wb-notice__pre' }, str(notice.details)),
        ])
      : null,
  ])
}

function actionButton(a: WorkbenchAction, onAction: (id: string) => void): VNodeChild {
  const cls = ['an-wb-iconbtn']
  if (a.primary) cls.push('an-wb-iconbtn--primary')
  if (a.danger) cls.push('an-wb-iconbtn--danger')
  if (a.active) cls.push('is-active')
  const label = str(a.label)
  if (label) cls.push('an-wb-iconbtn--labeled')
  // 原版按钮图标来自 codicon 字体；有原版字形就用它，没登记才回落壳内 SVG
  const ico = a.icon ? anWbIcon(a.icon) : (label ? null : anWbIcon('ellipsis'))
  return h('button', {
    type: 'button',
    class: cls,
    title: str(a.title) || label || a.id,
    'aria-label': str(a.title) || label || a.id,
    'data-action': a.id,
    disabled: !!a.disabled,
    onClick: () => call(onAction, a.id),
  }, [ico, label ? h('span', { class: 'an-wb-iconbtn__label' }, label) : null])
}

/**
 * 图形工具条：原版是七枚动作，「筛选 / 更多」点击后要有可操作的浮层。
 * 浮层走原生 details，状态归浏览器，包仍只传 id / label / icon / menu，不碰 DOM 与 CSS。
 */
/** details 下拉（工具条/题头/消息/审查）：原生 details 不会因外点收起 —— 打开时登记统一浮层管理器 */
const detailsOverlays = new WeakMap<HTMLElement, () => void>()
let detailsOverlaySeq = 0
function onDetailsToggle(ev: Event): void {
  const el = ev.currentTarget as HTMLDetailsElement | null
  if (!el) return
  const prev = detailsOverlays.get(el)
  if (prev) { prev(); detailsOverlays.delete(el) }
  if (!el.open) return
  if (typeof document === 'undefined') return
  const dispose = registerOverlay({
    id: `workbench-details-${++detailsOverlaySeq}`,
    kind: 'menu',
    root: () => el,
    trigger: () => el.querySelector('summary'),
    onDismiss: () => { el.removeAttribute('open') },
  })
  detailsOverlays.set(el, dispose)
}

function graphToolbar(actions: WorkbenchAction[] | undefined, onAction: ((id: string) => void) | undefined): VNodeChild {
  if (!Array.isArray(actions) || !actions.length) return null
  return h('div', { class: 'an-wb-graph__tools' }, actions.map((a) => {
    const label = str(a.label)
    const title = str(a.title) || label || a.id
    const ico = a.icon ? anWbIcon(a.icon) : (label ? null : anWbIcon('ellipsis'))
    const menu = Array.isArray(a.menu) ? a.menu : []
    if (!menu.length) return actionButton(a, (id) => call(onAction, id))
    return h('details', {
      class: ['an-wb-graph__pop', a.active ? 'is-active' : ''],
      'data-graph-pop': a.id, onToggle: onDetailsToggle }, [
      h('summary', {
        class: ['an-wb-iconbtn', label ? 'an-wb-iconbtn--labeled' : '', a.active ? 'is-active' : ''],
        title,
        'aria-label': title,
      }, [ico, label ? h('span', { class: 'an-wb-iconbtn__label' }, label) : null]),
      h('div', { class: 'an-wb-graph__menu', role: 'menu' }, menu.map((item) => h('button', {
        type: 'button',
        class: ['an-wb-graph__menu-item', item.active ? 'is-active' : ''],
        role: 'menuitem',
        'data-action': item.id,
        disabled: !!item.disabled,
        onClick: (ev: Event) => {
          ;(ev.currentTarget as HTMLElement | null)?.closest?.('details')?.removeAttribute('open')
          call(onAction, item.id)
        },
      }, [
        item.icon ? anWbIcon(item.icon) : null,
        h('span', { class: 'an-wb-graph__menu-label' }, str(item.label) || str(item.title) || item.id),
        item.active ? h('span', { class: 'an-wb-graph__menu-check', 'aria-hidden': 'true' }, anWbIcon('check')) : null,
      ]))),
    ])
  }))
}

/** 题头动作：原版 SCM 只露一枚「…」，真动作收进菜单；其余面板仍逐枚图标。
 *  动作带 `items`（如 SCM 切换分支）时渲染下拉列表，选中回调 onSelectItem（缺省回落 onAction）。 */
function headerTools(actions: WorkbenchAction[] | undefined, variant: 'icons' | 'more' | undefined, onAction: ((id: string) => void) | undefined): VNodeChild {
  if (!Array.isArray(actions) || !actions.length) return null
  const menuItemButton = (a: WorkbenchAction, it: NonNullable<WorkbenchAction['items']>[number]): VNodeChild => {
    if (it.separator) return h('div', { class: 'an-wb__more-sep', role: 'separator' })
    const children = Array.isArray(it.children) ? it.children : []
    if (children.length) {
      return h('div', { class: 'an-wb__more-group', 'data-action': it.id }, [
        h('button', {
          type: 'button',
          class: ['an-wb__more-item', 'an-wb__more-item--sub', it.active ? 'is-active' : '', it.disabled ? 'is-disabled' : ''],
          role: 'menuitem',
          'aria-haspopup': 'menu',
          'aria-expanded': 'false',
          title: str(it.title) || str(it.label) || it.id,
          disabled: !!it.disabled,
          onClick: (ev: Event) => {
            const group = (ev.currentTarget as HTMLElement | null)?.closest?.('.an-wb__more-group')
            if (!group) return
            const open = group.classList.contains('is-open')
            group.parentElement?.querySelectorAll?.('.an-wb__more-group.is-open').forEach((el) => el.classList.remove('is-open'))
            if (open) return
            group.classList.add('is-open')
            const submenu = group.querySelector('.an-wb__more-submenu') as HTMLElement | null
            const trigger = ev.currentTarget as HTMLElement | null
            if (!submenu || !trigger || typeof window === 'undefined' || typeof trigger.getBoundingClientRect !== 'function') return
            const rect = trigger.getBoundingClientRect()
            const viewportW = window.innerWidth || 0
            const viewportH = window.innerHeight || 0
            const maxH = Math.min(Math.round(viewportH * 0.7), 420)
            submenu.style.maxHeight = `${maxH}px`
            const box = submenu.getBoundingClientRect()
            const subW = box.width || 190
            const subH = Math.min(box.height || 300, maxH)
            const left = rect.right + subW + 8 > viewportW ? Math.max(8, rect.left - subW - 2) : rect.right + 2
            const top = Math.max(8, Math.min(rect.top - 4, viewportH - subH - 8))
            submenu.style.left = `${Math.round(left)}px`
            submenu.style.top = `${Math.round(top)}px`
          },
        }, [
          it.icon ? anWbIcon(it.icon) : null,
          h('span', { class: 'an-wb__more-item-text' }, [
            h('span', { class: 'an-wb__more-item-label' }, str(it.label) || it.id),
          ]),
          h('span', { class: 'an-wb__more-item-check' }, anWbIcon('chevronRight', 14)),
        ]),
        h('div', { class: 'an-wb__more-submenu', role: 'menu' }, children.map((child) => menuItemButton(a, child))),
      ])
    }
    return h('button', {
      type: 'button',
      class: ['an-wb__more-item', it.active ? 'is-active' : ''],
      role: 'menuitemradio',
      'aria-checked': it.active ? 'true' : 'false',
      'data-action': it.id,
      title: str(it.title) || str(it.label) || it.id,
      disabled: !!it.disabled,
      onClick: (ev: Event) => {
        ;(ev.currentTarget as HTMLElement | null)?.closest?.('details')?.removeAttribute('open')
        const fn = typeof a.onSelectItem === 'function' ? a.onSelectItem : onAction
        call(fn, it.id)
      },
    }, [
      it.icon
        ? anWbIcon(it.icon)
        : it.active
          ? anWbIcon('check', 12)
          : (Object.prototype.hasOwnProperty.call(it, 'active') ? h('span', { class: 'an-wb__more-item-ico-gap' }) : null),
      h('span', { class: 'an-wb__more-item-text' }, [
        h('span', { class: 'an-wb__more-item-label' }, str(it.label) || it.id),
      ]),
      it.shortcut ? h('span', { class: 'an-wb__more-item-shortcut' }, str(it.shortcut)) : null,
    ])
  }
  if (variant !== 'more') {
    return h('div', { class: 'an-wb__tools' }, actions.map((a) => {
      const items = Array.isArray(a.items) ? a.items : []
      const menu = Array.isArray(a.menu) ? a.menu : []
      const dropItems = items.length ? items : menu.map((it) => ({
        id: it.id, label: str(it.label) || str(it.title) || it.id, title: it.title, icon: it.icon, active: it.active, disabled: it.disabled,
        separator: it.separator === true, shortcut: it.shortcut,
        children: Array.isArray(it.items) ? it.items : undefined,
      }))
      if (!dropItems.length) return actionButton(a, (id) => call(onAction, id))
      const label = str(a.label)
      const title = str(a.title) || label || a.id
      const ico = a.icon ? anWbIcon(a.icon) : (label ? null : anWbIcon('ellipsis'))
      return h('details', { class: ['an-wb__more', 'an-wb__tool-pop', a.active ? 'is-active' : ''], 'data-tool-menu': a.id, onToggle: onDetailsToggle }, [
        h('summary', {
          class: ['an-wb-iconbtn', label ? 'an-wb-iconbtn--labeled' : '', a.active ? 'is-active' : ''],
          title,
          'aria-label': title,
          'aria-disabled': a.disabled ? 'true' : 'false',
        }, [ico, label ? h('span', { class: 'an-wb-iconbtn__label' }, label) : null]),
        h('div', { class: 'an-wb__more-menu', role: 'menu' }, dropItems.map((it) => menuItemButton(a, it))),
      ])
    }))
  }
  return h('details', { class: 'an-wb__more', 'data-header-more': '', onToggle: onDetailsToggle }, [
    h('summary', { class: 'an-wb__more-summary', title: '更多操作', 'aria-label': '更多操作' }, anWbIcon('ellipsis')),
    h('div', { class: 'an-wb__more-menu', role: 'menu' }, actions.flatMap((a) => {
      const items = Array.isArray(a.items) ? a.items : []
      if (!items.length) {
        return [h('button', {
          type: 'button',
          class: 'an-wb__more-item',
          role: 'menuitem',
          'data-action': a.id,
          disabled: !!a.disabled,
          onClick: (ev: Event) => {
            ;(ev.currentTarget as HTMLElement | null)?.closest?.('details')?.removeAttribute('open')
            call(onAction, a.id)
          },
        }, [
          a.icon ? anWbIcon(a.icon) : null,
          h('span', {}, str(a.label) || str(a.title) || a.id),
        ])]
      }
      return [
        h('div', { class: 'an-wb__more-menu-title', 'data-tool-menu-title': a.id }, [
          h('span', {}, str(a.title) || str(a.label) || a.id),
        ]),
        ...items.map((it) => menuItemButton(a, it)),
      ]
    })),
  ])
}

/**
 * composer 浮窗（＋ / 审批 / 助手 / 模型）：单一控制器（同时只开一个）+ fixed 定位（随触发器矩形计算）。
 * 包只传菜单数据与回调；DOM/定位/互斥/搜索过滤全在壳侧，不反写 Vue 状态。
 */
type ComposerMenuKey = 'plus' | 'approve' | 'agent' | 'model'

let openComposerMenuKey: ComposerMenuKey | null = null
let composerMenuGlobalsBound = false
let composerOverlayDispose: (() => void) | null = null
let composerMenuHoverTimer: ReturnType<typeof setTimeout> | null = null

function clearComposerMenuHoverTimer(): void {
  if (composerMenuHoverTimer !== null) {
    clearTimeout(composerMenuHoverTimer)
    composerMenuHoverTimer = null
  }
}

function resetComposerSubmenu(sub: Element): void {
  const input = sub.querySelector('.an-wb-composer-sub__input') as HTMLInputElement | null
  if (input) input.value = ''
  sub.querySelectorAll('.an-wb-composer-sub__item').forEach((it) => it.removeAttribute('hidden'))
  const list = sub.querySelector('.an-wb-composer-sub__list')
  if (list) list.removeAttribute('hidden')
  const empty = sub.querySelector('.an-wb-composer-sub__empty')
  if (empty) empty.setAttribute('hidden', '')
}

function closeComposerMenus(): void {
  if (composerOverlayDispose) { const d = composerOverlayDispose; composerOverlayDispose = null; d() }
  clearComposerMenuHoverTimer()
  if (typeof document !== 'undefined') {
    document.querySelectorAll('.an-wb-composer-menu').forEach((m) => {
      m.setAttribute('hidden', '')
      m.classList.remove('is-open')
      m.querySelectorAll('.an-wb-composer-sub').forEach((s) => {
        const subEl = s as HTMLElement
        subEl.setAttribute('hidden', '')
        subEl.classList.remove('is-sub-open', 'is-left')
        subEl.style.top = ''
        subEl.style.width = ''
        subEl.style.maxWidth = ''
        resetComposerSubmenu(subEl)
      })
      m.querySelectorAll('.an-wb__more-item[aria-expanded]').forEach((it) => it.setAttribute('aria-expanded', 'false'))
    })
    document.querySelectorAll('[data-composer-menu-trigger]').forEach((t) => {
      t.classList.remove('is-open')
      t.setAttribute('aria-expanded', 'false')
    })
  }
  openComposerMenuKey = null
}

/** 打开时按触发器矩形定位：优先上方、左侧对齐，放不下改右对齐并 clamp 进面板/窗口；base 修正兼容 containing-block */
function positionComposerMenu(menu: HTMLElement, trigger: Element): void {
  const win = menu.ownerDocument?.defaultView || (typeof window !== 'undefined' ? window : null)
  if (!win) return
  const r = trigger.getBoundingClientRect()
  const root = trigger.closest('.an-wb-chat') as HTMLElement | null
  const rootRect = root?.getBoundingClientRect?.()
  const gap = 6
  menu.style.left = '0px'
  menu.style.top = '0px'
  const base = menu.getBoundingClientRect()
  const w = menu.offsetWidth || base.width
  const h = menu.offsetHeight || base.height
  const winMinX = 8
  const winMaxX = Math.max(winMinX, win.innerWidth - w - 8)
  // 优先收进面板内（内边距 4px），面板比菜单还窄时退到窗口 clamp [8, innerWidth-w-8]
  let minX = winMinX
  let maxX = winMaxX
  if (rootRect) {
    const pMin = Math.max(winMinX, rootRect.left + 4)
    const pMax = Math.min(winMaxX, rootRect.right - 4 - w)
    if (pMax >= pMin) { minX = pMin; maxX = pMax }
  }
  let x = r.left
  if (x > maxX) x = r.right - w
  x = Math.min(Math.max(x, minX), maxX)
  const limitBottom = Math.min(win.innerHeight, rootRect ? rootRect.bottom : win.innerHeight) - 4
  const above = r.top - gap - h
  const below = r.bottom + gap
  const y = above >= 8 ? above : (below + h <= limitBottom ? below : Math.max(8, Math.min(above, limitBottom - h)))
  menu.style.left = `${x - base.left}px`
  menu.style.top = `${y - base.top}px`
}

function hideComposerSubmenus(menu: Element): void {
  menu.querySelectorAll('.an-wb-composer-sub').forEach((s) => {
    s.setAttribute('hidden', '')
    s.classList.remove('is-sub-open', 'is-left')
  })
  menu.querySelectorAll('.an-wb__more-item[aria-expanded]').forEach((it) => it.setAttribute('aria-expanded', 'false'))
}

/** 子面板紧贴主面板右侧；右侧放不下且左侧能放下就放左侧，否则整体左移保证不裁切；纵向 clamp */
function positionComposerSubmenu(menu: HTMLElement, sub: HTMLElement): void {
  const win = menu.ownerDocument?.defaultView || (typeof window !== 'undefined' ? window : null)
  if (!win) return
  const root = menu.closest('.an-wb-chat') as HTMLElement | null
  const rootRect = root?.getBoundingClientRect?.()
  const pad = 8
  const limitLeft = Math.max(pad, (rootRect ? rootRect.left : 0) + 4)
  const limitRight = Math.min(win.innerWidth, rootRect ? rootRect.right : win.innerWidth) - 4
  const limitBottom = Math.min(win.innerHeight, rootRect ? rootRect.bottom : win.innerHeight) - 4
  sub.style.top = '0px'
  sub.style.width = ''
  sub.style.maxWidth = ''
  let menuRect = menu.getBoundingClientRect()
  let subW = sub.offsetWidth || sub.getBoundingClientRect().width
  const menuW = menuRect.width
  let sideLeft = false
  if (menuRect.right + subW > limitRight && menuRect.left - subW < limitLeft) {
    // 两侧都放不下：把子面板压到面板剩余宽度，保证 main + sub 整体收进面板不裁切
    const avail = Math.max(0, limitRight - limitLeft - menuW)
    if (avail > 0 && subW > avail) {
      sub.style.width = `${avail}px`
      sub.style.maxWidth = `${avail}px`
      subW = avail
    }
  }
  if (menuRect.right + subW > limitRight) {
    if (menuRect.left - subW >= limitLeft) {
      sideLeft = true
    } else {
      const targetLeft = Math.max(limitLeft, limitRight - subW - menuW)
      const curLeft = parseFloat(menu.style.left) || 0
      menu.style.left = `${curLeft + (targetLeft - menuRect.left)}px`
      menuRect = menu.getBoundingClientRect()
      sideLeft = false
    }
  }
  if (sideLeft) sub.classList.add('is-left')
  else sub.classList.remove('is-left')
  const sr = sub.getBoundingClientRect()
  let dy = 0
  if (sr.bottom > limitBottom) dy = limitBottom - sr.bottom
  if (sr.top + dy < pad) dy += pad - (sr.top + dy)
  sub.style.top = `${dy}px`
}

function openComposerSubmenu(menu: HTMLElement, subId: string, onFirstOpen?: () => void): void {
  const subs = Array.from(menu.querySelectorAll('.an-wb-composer-sub')) as HTMLElement[]
  const target = subs.find((s) => s.getAttribute('data-submenu-for') === subId)
  if (!target) return
  const wasOpen = target.classList.contains('is-sub-open')
  subs.forEach((s) => {
    if (s === target) return
    s.setAttribute('hidden', '')
    s.classList.remove('is-sub-open', 'is-left')
  })
  menu.querySelectorAll('.an-wb__more-item[aria-expanded]').forEach((it) => {
    it.setAttribute('aria-expanded', it.getAttribute('data-action') === subId ? 'true' : 'false')
  })
  const list = target.querySelector('.an-wb-composer-sub__list') as HTMLElement | null
  if (list) {
    const mh = Number(list.getAttribute('data-max-height') || '')
    list.style.maxHeight = `${Number.isFinite(mh) && mh > 0 ? mh : 320}px`
  }
  target.removeAttribute('hidden')
  target.classList.add('is-sub-open')
  positionComposerSubmenu(menu, target)
  filterComposerSubmenu(target, target.querySelector('.an-wb-composer-sub__input') as HTMLInputElement | null)
  if (!wasOpen) onFirstOpen?.()
}

function filterComposerSubmenu(sub: HTMLElement, input: HTMLInputElement | null): void {
  const q = (input?.value || '').trim().toLowerCase()
  let visible = 0
  sub.querySelectorAll('.an-wb-composer-sub__item').forEach((item) => {
    const hay = (item.getAttribute('data-search') || '').toLowerCase()
    if (!q || hay.includes(q)) { item.removeAttribute('hidden'); visible += 1 } else item.setAttribute('hidden', '')
  })
  const list = sub.querySelector('.an-wb-composer-sub__list')
  if (list) {
    if (visible === 0) list.setAttribute('hidden', '')
    else list.removeAttribute('hidden')
  }
  const empty = sub.querySelector('.an-wb-composer-sub__empty')
  if (empty) {
    if (visible > 0) empty.setAttribute('hidden', '')
    else empty.removeAttribute('hidden')
  }
}

function ensureComposerMenuGlobals(): void {
  if (composerMenuGlobalsBound || typeof document === 'undefined') return
  composerMenuGlobalsBound = true
  document.addEventListener('scroll', (ev: Event) => {
    if (!openComposerMenuKey) return
    const target = ev.target as Element | null
    if (target?.closest?.('.an-wb-chat__scroll')) closeComposerMenus()
  }, true)
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', () => { if (openComposerMenuKey) closeComposerMenus() })
  }
}

function openComposerMenu(key: ComposerMenuKey, trigger: Element | null): void {
  if (typeof document === 'undefined' || !trigger) return
  const root = trigger.closest('.an-wb-chat')
  const menu = (root || document).querySelector(`[data-composer-menu="${key}"]`) as HTMLElement | null
  if (!menu) return
  closeComposerMenus()
  ensureComposerMenuGlobals()
  menu.removeAttribute('hidden')
  menu.classList.add('is-open')
  trigger.classList.add('is-open')
  trigger.setAttribute('aria-expanded', 'true')
  positionComposerMenu(menu, trigger)
  openComposerMenuKey = key
  // 统一浮层管理器：外点/Esc/与其它菜单互斥全走它（滚动与 resize 仍由本地监听）
  if (composerOverlayDispose) { const d = composerOverlayDispose; composerOverlayDispose = null; d() }
  composerOverlayDispose = registerOverlay({
    id: 'workbench-composer-menu',
    kind: 'menu',
    root: () => document.querySelector('.an-wb-composer-menu.is-open'),
    trigger: () => document.querySelector('[data-composer-menu-trigger].is-open'),
    onDismiss: () => { closeComposerMenus() },
  })
}

function toggleComposerMenu(key: ComposerMenuKey, trigger: Element | null): void {
  if (openComposerMenuKey === key) { closeComposerMenus(); return }
  openComposerMenu(key, trigger)
}

function repositionOpenComposerMenu(key: ComposerMenuKey, menu: HTMLElement | null): void {
  if (!menu || openComposerMenuKey !== key || menu.hasAttribute('hidden') || typeof document === 'undefined') return
  const trigger = document.querySelector(`[data-composer-menu-trigger="${key}"]`)
  if (trigger) positionComposerMenu(menu, trigger)
  const openSub = menu.querySelector('.an-wb-composer-sub.is-sub-open') as HTMLElement | null
  if (openSub) positionComposerSubmenu(menu, openSub)
}

/** composer 底行工具按钮（菜单触发器或普通按钮共用同款外观） */
function composerToolButton(opts: {
  menuKey?: ComposerMenuKey
  marker: string
  icon?: string
  iconAfter?: string
  label?: string
  title?: string
  active?: boolean
  onClick?: () => void
  az?: Record<string, unknown>
}): VNodeChild {
  const label = str(opts.label)
  const title = str(opts.title) || label || opts.menuKey || opts.marker
  const key = opts.menuKey
  const props: Record<string, unknown> = {
    ...(opts.az || {}),
    type: 'button',
    class: ['an-wb-chat__tool', 'an-wb__more-summary', 'an-wb-chat__tool-summary', 'an-wb-composer-trigger', opts.active ? 'is-active' : ''],
    title,
    'aria-label': title,
    [opts.marker]: '',
    onClick: (ev?: Event) => {
      if (key) {
        const btn = (ev as Event | undefined)?.currentTarget as HTMLElement | null
        toggleComposerMenu(key, btn)
      } else call(opts.onClick)
    },
  }
  if (key) {
    props['data-composer-menu-trigger'] = key
    props['aria-haspopup'] = 'menu'
    props['aria-expanded'] = 'false'
  }
  return h('button', props, [
    opts.icon ? anWbIcon(opts.icon) : null,
    label ? h('span', {}, label) : null,
    opts.iconAfter ? anWbIcon(opts.iconAfter) : null,
  ])
}

function composerMenuItemVNode(item: ComposerMenuItem, onChange: (id: string) => void, azBase?: string): VNodeChild {
  if (item.separator) return h('div', { class: 'an-wb-composer-sep', role: 'separator' })
  const sub = item.submenu && typeof item.submenu === 'object' ? item.submenu : null
  const hasSub = !!(sub || item.kind === 'submenu')
  const disabled = !!item.disabled
  const openSub = (menu: HTMLElement | null): void => {
    if (!menu || !hasSub || disabled) return
    openComposerSubmenu(menu, item.id, item.id === 'project-files' ? () => call(onChange, 'project-files') : undefined)
  }
  const props: Record<string, unknown> = {
    type: 'button',
    'data-az-el': azBase ? `${azBase}.item` : undefined,
    class: [
      'an-wb__more-item',
      hasSub ? 'an-wb-composer-item--submenu' : '',
      item.active ? 'is-active' : '',
      disabled ? 'is-disabled' : '',
    ],
    role: 'menuitem',
    'data-action': item.id,
    disabled,
    onClick: (ev?: Event) => {
      if (disabled) return
      if (hasSub) {
        clearComposerMenuHoverTimer()
        const btn = (ev as Event | undefined)?.currentTarget as HTMLElement | null
        openSub(btn?.closest?.('.an-wb-composer-menu') as HTMLElement | null)
      } else {
        closeComposerMenus()
        call(onChange, item.id)
      }
    },
    onPointerenter: (ev?: Event) => {
      if (disabled) return
      const cur = (ev as Event | undefined)?.currentTarget as HTMLElement | null
      const menuEl = cur?.closest?.('.an-wb-composer-menu') as HTMLElement | null
      if (!menuEl) return
      clearComposerMenuHoverTimer()
      if (!hasSub) { hideComposerSubmenus(menuEl); return }
      composerMenuHoverTimer = setTimeout(() => {
        composerMenuHoverTimer = null
        openSub(menuEl)
      }, 120)
    },
  }
  if (hasSub) {
    props['aria-haspopup'] = 'menu'
    props['aria-expanded'] = 'false'
  }
  return h('button', props, [
    item.icon ? anWbIcon(item.icon) : null,
    h('span', { class: 'an-wb__more-item-text' }, [
      h('span', { class: 'an-wb__more-item-label' }, str(item.label) || item.id),
      str(item.description) ? h('span', { class: 'an-wb__more-item-desc' }, str(item.description)) : null,
    ]),
    item.active ? h('span', { class: 'an-wb__more-item-check' }, anWbIcon('check')) : null,
    hasSub ? h('span', { class: 'an-wb-composer-item__chevron', 'aria-hidden': 'true' }, anWbIcon('chevronRight')) : null,
  ])
}

function composerSubmenuVNode(item: ComposerMenuItem, onChange: (id: string) => void, azBase?: string): VNodeChild {
  const sub = item.submenu
  if (!sub || typeof sub !== 'object') return null
  const items = Array.isArray(sub.items) ? sub.items : []
  const footer = Array.isArray(sub.footer) ? sub.footer : []
  return h('div', {
    class: 'an-wb-composer-sub',
    'data-submenu-for': item.id,
    'data-az-el': azBase ? `${azBase}.sub` : undefined,
    role: 'menu',
    hidden: true,
    onVnodeUpdated: (vn: { el?: unknown }) => {
      const el = vn?.el as HTMLElement | null
      if (!el || el.hasAttribute('hidden')) return
      filterComposerSubmenu(el, el.querySelector('.an-wb-composer-sub__input') as HTMLInputElement | null)
    },
  }, [
    sub.searchable
      ? h('div', { class: 'an-wb-composer-sub__search' }, [
          h('span', { class: 'an-wb-composer-sub__search-ico', 'aria-hidden': 'true' }, anWbIcon('search')),
          h('input', {
            class: 'an-wb-composer-sub__input',
            type: 'text',
            placeholder: str(sub.searchPlaceholder) || '搜索',
            'aria-label': str(sub.searchPlaceholder) || '搜索',
            onInput: (ev?: Event) => {
              const input = (ev as Event | undefined)?.target as HTMLInputElement | null
              const panel = input?.closest?.('.an-wb-composer-sub') as HTMLElement | null
              if (panel) filterComposerSubmenu(panel, input)
            },
          }),
        ])
      : null,
    h('div', {
      class: 'an-wb-composer-sub__list',
      role: 'group',
      'data-max-height': typeof sub.maxHeight === 'number' && sub.maxHeight > 0 ? String(sub.maxHeight) : '',
    }, items.map((it) => h('button', {
      type: 'button',
      class: ['an-wb-composer-sub__item', it.active ? 'is-active' : '', it.disabled ? 'is-disabled' : ''],
      role: 'menuitem',
      'data-action': it.id,
      'data-search': `${str(it.label)} ${str(it.description)}`.toLowerCase(),
      disabled: !!it.disabled,
      onClick: () => {
        if (it.disabled) return
        closeComposerMenus()
        call(onChange, it.id)
      },
    }, [
      it.icon ? h('span', { class: 'an-wb-composer-sub__item-ico' }, anWbIcon(it.icon)) : null,
      h('span', { class: 'an-wb-composer-sub__item-text' }, [
        h('span', { class: 'an-wb-composer-sub__item-label' }, str(it.label) || it.id),
        str(it.description) ? h('span', { class: 'an-wb-composer-sub__item-desc' }, str(it.description)) : null,
      ]),
      it.active ? h('span', { class: 'an-wb-composer-sub__item-check' }, anWbIcon('check')) : null,
    ]))),
    h('div', { class: 'an-wb-composer-sub__empty', hidden: true }, [
      h('div', { class: 'an-wb-composer-sub__empty-title' }, str(sub.emptyText) || '无匹配结果'),
      str(sub.emptyDescription) ? h('div', { class: 'an-wb-composer-sub__empty-desc' }, str(sub.emptyDescription)) : null,
    ]),
    footer.length
      ? h('div', { class: 'an-wb-composer-sub__footer' }, footer.map((f) => h('button', {
          type: 'button', class: 'an-wb-composer-subfooter-item', role: 'menuitem', 'data-action': f.id,
          onClick: () => { closeComposerMenus(); call(onChange, f.id) },
        }, [
          f.icon ? h('span', { class: 'an-wb-composer-sub__footer-ico' }, anWbIcon(f.icon)) : null,
          h('span', {}, str(f.label) || f.id),
        ])))
      : null,
  ])
}

function composerMenuPanel(opts: {
  menuKey: ComposerMenuKey
  items: ComposerMenuItem[]
  onMenuSelect?: (id: string) => void
  menuTitle?: string
  menuMoreLabel?: string
  onMenuMore?: () => void
  az?: Record<string, unknown>
  azBase?: string
}): VNodeChild {
  const items = Array.isArray(opts.items) ? opts.items : []
  const onChange = (id: string): void => { call(opts.onMenuSelect, id) }
  const subs = items.filter((it) => !it.separator && it.submenu && typeof it.submenu === 'object')
  return h('div', {
    ...(opts.az || {}),
    class: 'an-wb-composer-menu',
    'data-composer-menu': opts.menuKey,
    role: 'menu',
    hidden: true,
    onVnodeUpdated: (vn: { el?: unknown }) => {
      repositionOpenComposerMenu(opts.menuKey, (vn?.el as HTMLElement | null) || null)
    },
  }, [
    h('div', { class: 'an-wb-composer-menu__main' }, [
      (str(opts.menuTitle) || str(opts.menuMoreLabel))
        ? h('div', { class: 'an-wb__more-menu-title' }, [
            str(opts.menuTitle) ? h('span', { class: 'an-wb__more-menu-title-text' }, str(opts.menuTitle)) : null,
            str(opts.menuMoreLabel)
              ? h('button', { type: 'button', class: 'an-wb__more-menu-more', onClick: () => call(opts.onMenuMore) }, str(opts.menuMoreLabel))
              : null,
          ])
        : null,
      ...items.map((item) => composerMenuItemVNode(item, onChange, opts.azBase)),
    ]),
    ...subs.map((item) => composerSubmenuVNode(item, onChange, opts.azBase)),
  ])
}

/** 模型浮窗：对齐原版 core-model-select（320px 圆角浮层、Auto 置顶、提供方分组、右勾选、底部管理模型） */
function modelMenuPanel(model: { menu?: ComposerMenuItem[]; onMenuSelect?: (id: string) => void; az?: Record<string, unknown>; azBase?: string }): VNodeChild {
  const items = Array.isArray(model.menu) ? model.menu : []
  const onChange = (id: string): void => {
    closeComposerMenus()
    call(model.onMenuSelect, id)
  }
  const auto = items.find((it) => it.variant === 'auto') || items.find((it) => /^auto$/i.test(str(it.label)) && /^auto$/i.test(str(it.provider)))
  const modelItems = items.filter((it) => it !== auto && it.variant !== 'manage' && !it.separator)
  const manage = items.find((it) => it.variant === 'manage') || items.find((it) => it.id === '__manage_models__')
  const groups: Array<{ label: string; items: ComposerMenuItem[] }> = []
  for (const it of modelItems) {
    const label = str(it.group) || str(it.description) || '模型'
    let group = groups.find((g) => g.label === label)
    if (!group) { group = { label, items: [] }; groups.push(group) }
    group.items.push(it)
  }
  const modelContext = (value: unknown): string => {
    const n = Number(value)
    if (!Number.isFinite(n) || n <= 0) return ''
    if (n >= 1000000) return `${Number((n / 1000000).toFixed(1))}M`
    if (n >= 1000) return `${Math.round(n / 1000)}K`
    return String(n)
  }
  const itemButton = (it: ComposerMenuItem, isAuto = false): VNodeChild => {
    const groupName = str(it.group) || str(it.description) || str(it.provider) || 'M'
    const initial = (str(it.provider) === 'auto' || /^auto$/i.test(str(it.label)))
      ? ''
      : (groupName.trim()[0] || str(it.label)[0] || 'M').toUpperCase()
    const contextText = modelContext(it.context)
    return h('button', {
      type: 'button',
      'data-az-el': model.azBase ? `${model.azBase}.item` : undefined,
      class: [
        isAuto ? 'an-wb-model-menu__auto' : 'an-wb-model-menu__item',
        it.active ? 'is-active' : '',
        it.disabled ? 'is-disabled' : '',
      ],
      role: 'menuitemradio',
      'aria-checked': it.active ? 'true' : 'false',
      'data-action': it.id,
      disabled: !!it.disabled,
      title: isAuto ? (str(it.description) || '根据任务自动选择最合适的模型') : `${str(it.label)}${contextText ? ` · ${contextText}` : ''}`,
      onClick: () => { if (!it.disabled) onChange(it.id) },
    }, [
      h('span', { class: 'an-wb-model-menu__item-icon' }, isAuto
        ? anWbIcon('sparkle')
        : h('span', { class: 'an-wb-model-menu__avatar' }, initial)),
      h('span', { class: 'an-wb-model-menu__item-main' }, [
        h('span', { class: 'an-wb-model-menu__item-name' }, str(it.label) || it.id),
        isAuto
          ? h('span', { class: 'an-wb-model-menu__item-auto-desc' }, '自动选择最合适的模型')
          : (contextText ? h('span', { class: 'an-wb-model-menu__item-context' }, contextText) : null),
      ]),
      it.active ? h('span', { class: 'an-wb-model-menu__item-check' }, [anWbIcon('check')]) : null,
    ])
  }
  return h('div', {
    ...(model.az || {}),
    class: 'an-wb-composer-menu an-wb-composer-menu--model',
    'data-composer-menu': 'model',
    role: 'menu',
    hidden: true,
    onVnodeUpdated: (vn: { el?: unknown }) => {
      repositionOpenComposerMenu('model', (vn?.el as HTMLElement | null) || null)
    },
  }, [
    h('div', { class: 'an-wb-model-menu' }, [
      h('div', { class: 'an-wb-model-menu__viewport' }, [
        auto ? itemButton(auto, true) : null,
        auto ? h('div', { class: 'an-wb-model-menu__divider an-wb-model-menu__divider--auto' }) : null,
        ...groups.map((group) => h('div', { class: 'an-wb-model-menu__group', 'data-model-group': group.label, 'data-az-el': model.azBase ? `${model.azBase}.group` : undefined }, [
          h('div', { class: 'an-wb-model-menu__group-label' }, group.label),
          ...group.items.map((it) => itemButton(it)),
        ])),
        !auto && !groups.length
          ? h('div', { class: 'an-wb-model-menu__empty' }, '暂无可用模型')
          : null,
      ]),
      manage
        ? h('div', { class: 'an-wb-model-menu__footer' }, [
            h('div', { class: 'an-wb-model-menu__divider' }),
            h('button', {
              type: 'button',
              class: 'an-wb-model-menu__manage',
              role: 'menuitem',
              'data-action': manage.id,
              onClick: () => onChange(manage.id),
            }, [
              h('span', { class: 'an-wb-model-menu__manage-icon' }, [anWbIcon(manage.icon || 'settings')]),
              h('span', {}, str(manage.label) || '管理模型'),
            ]),
          ])
        : null,
    ]),
  ])
}

function statusMeta(status: string): { cls: string; label: string } {
  if (status === '?') return { cls: 'is-untracked', label: 'U' }
  return { cls: `is-${status.toLowerCase()}`, label: status }
}

function fileIconName(item: { path?: string; name?: string; icon?: string }): string {
  if (item.icon) return item.icon
  const p = (str(item.path) || str(item.name)).toLowerCase()
  if (/\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/.test(p)) return 'image'
  if (/\.(ts|tsx|js|jsx|mjs|cjs|json|css|vue)$/.test(p)) return 'code'
  if (/\.(md|markdown)$/.test(p)) return 'markdown'
  return 'file'
}

function depthClass(item: { depth?: number }): string {
  const depth = typeof item.depth === 'number' && Number.isFinite(item.depth) ? Math.max(0, Math.min(8, Math.floor(item.depth))) : 0
  return depth > 0 ? `is-depth-${depth}` : ''
}

function sourceRow(item: SourceControlItem, p: SourceControlParams): VNodeChild {
  const depthCls = depthClass(item)
  if (item.kind === 'dir') {
    return h('button', {
      type: 'button',
      class: ['an-wb-row', 'an-wb-row--dir', depthCls],
      title: str(item.path) || str(item.name),
      'data-item': item.id,
      'aria-expanded': item.expanded ? 'true' : 'false',
      onClick: () => call(p.onToggleItem ?? p.onSelectItem, item.id),
    }, [
      h('span', { class: 'an-wb-row__caret' }, anWbIcon(item.expanded ? 'chevron-down' : 'chevron-right')),
      h('span', { class: ['an-wb-row__icon', 'is-folder'] }, anWbIcon('folder')),
      h('span', { class: 'an-wb-row__name' }, str(item.name) || str(item.path)),
      typeof item.count === 'number' ? h('span', { class: 'an-wb-row__count' }, String(item.count)) : null,
    ])
  }
  if (item.kind === 'plain') {
    return h('div', { class: ['an-wb-row', 'an-wb-row--plain', depthCls], title: str(item.path) || str(item.name) || undefined }, [
      item.icon ? h('span', { class: ['an-wb-row__icon', `is-${item.icon}`] }, anWbIcon(item.icon)) : null,
      h('span', { class: 'an-wb-row__name' }, str(item.name) || str(item.path)),
    ])
  }
  const status = normalizeSourceStatus(item.status)
  const meta = status ? statusMeta(status) : null
  const iconName = fileIconName(item)
  const children: VNodeChild[] = [
    h('span', { class: ['an-wb-row__icon', `is-${iconName}`] }, anWbIcon(iconName)),
    h('span', { class: 'an-wb-row__name' }, str(item.name) || str(item.path)),
    meta ? h('span', { class: ['an-wb-row__status', meta.cls], title: status || '' }, meta.label) : null,
  ]
  const acts = Array.isArray(item.actions) ? item.actions : []
  if (!acts.length) {
    return h('button', {
      type: 'button',
      class: ['an-wb-row', item.active ? 'is-active' : '', depthCls],
      title: str(item.path) || str(item.name),
      'data-item': item.id,
      onClick: () => call(p.onSelectItem, item.id),
    }, children)
  }
  return h('div', { class: ['an-wb-row', 'an-wb-row--with-actions', item.active ? 'is-active' : '', depthCls] }, [
    h('button', {
      type: 'button',
      class: ['an-wb-row__main', depthCls],
      title: str(item.path) || str(item.name),
      'data-item': item.id,
      onClick: () => call(p.onSelectItem, item.id),
    }, children),
    ...acts.map((a) => h('button', {
      type: 'button',
      class: ['an-wb-row__act', a.active ? 'is-active' : ''],
      title: str(a.title) || str(a.label) || a.id,
      'aria-label': str(a.title) || str(a.label) || a.id,
      'data-item-action': a.id,
      disabled: !!a.disabled,
      onClick: (ev: Event) => { (ev as { stopPropagation?: () => void }).stopPropagation?.(); call(p.onItemAction, item.id, a.id) },
    }, str(a.label) ? str(a.label) : anWbIcon(a.icon || 'ellipsis'))),
  ])
}

function sourceGroup(group: SourceControlGroup, p: SourceControlParams): VNodeChild {
  const expanded = group.expanded !== false
  const count = typeof group.count === 'number' ? group.count : (group.items || []).length
  const actions = Array.isArray(group.actions) ? group.actions : []
  const head = h('button', {
    type: 'button',
    class: 'an-wb-group__head',
    'aria-expanded': expanded ? 'true' : 'false',
    onClick: () => call(p.onToggleGroup, group.id),
  }, [
    h('span', { class: 'an-wb-caret' }, anWbIcon(expanded ? 'chevron-down' : 'chevron-right')),
    h('span', { class: 'an-wb-group__label' }, str(group.label) || group.id),
    h('span', { class: 'an-wb-count' }, String(count)),
  ])
  const bar = actions.length
    ? h('div', { class: 'an-wb-group__bar' }, [
        head,
        h('span', { class: 'an-wb-group__acts' }, actions.map((a) => h('button', {
          type: 'button',
          class: ['an-wb-iconbtn', 'an-wb-iconbtn--sm'],
          title: str(a.title) || str(a.label) || a.id,
          'aria-label': str(a.title) || str(a.label) || a.id,
          'data-group-action': a.id,
          disabled: !!a.disabled,
          onClick: (ev: Event) => { (ev as { stopPropagation?: () => void }).stopPropagation?.(); call(p.onGroupAction, group.id, a.id) },
        }, str(a.label) || anWbIcon(a.icon || 'ellipsis')))),
      ])
    : head
  if (group.headless === true) {
    return h('section', { class: ['an-wb-group', 'an-wb-group--headless', expanded ? 'is-open' : 'is-closed'], 'data-group': group.id }, [
      expanded
        ? h('div', { class: 'an-wb-rows', role: 'list' }, (group.items || []).map((item) => sourceRow(item, p)))
        : null,
    ])
  }
  return h('section', { class: ['an-wb-group', expanded ? 'is-open' : 'is-closed'], 'data-group': group.id }, [
    bar,
    expanded
      ? h('div', { class: 'an-wb-rows', role: 'list' }, (group.items || []).map((item) => sourceRow(item, p)))
      : null,
  ])
}

/** 审查总结块（原版 summary）：总结文本 + 可点文件行 */
function reviewSummaryNode(review: SourceControlReview): VNodeChild | null {
  const summary = review.summary
  if (!summary) return null
  const files = Array.isArray(summary.files) ? summary.files : []
  return h('div', { class: 'an-wb-summary', 'data-review': 'summary' }, [
    str(summary.text) ? h('div', { class: 'an-wb-summary__text' }, str(summary.text)) : null,
    files.length
      ? h('div', { class: 'an-wb-summary__files' }, files.map((f) => h('button', {
          type: 'button',
          class: 'an-wb-summary__file',
          title: str(f.title) || str(f.label),
          'data-file': f.id,
          onClick: () => call(summary.onFile, f.id),
        }, str(f.label))))
      : null,
  ])
}

function reviewSection(review: SourceControlReview | undefined): VNodeChild | null {
  if (!review) return null
  const collapsed = review.collapsed === true
  const parts: VNodeChild[] = []
  if (review.compare) {
    const from = review.compare.from || {}
    const to = review.compare.to || {}
    parts.push(h('div', { class: 'an-wb-review__compare' }, [
      h('span', { class: 'an-wb-review__box', title: str(from.title) || str(from.label) }, str(from.label) || 'main'),
      h('span', { class: 'an-wb-review__arrow', 'aria-hidden': 'true' }, '→'),
      h('span', { class: 'an-wb-review__box', title: str(to.title) || str(to.label) }, str(to.label) || ''),
    ]))
  }
  if (review.prompt) {
    // 原版分裂按钮：主段触发任务，▾ 段切任务文案（总结并审查/审查/总结），无四点装饰
    parts.push(h('div', { class: 'an-wb-review__promptbar' }, [
      h('button', {
        type: 'button',
        class: ['an-wb-review__prompt', review.prompt.busy ? 'is-busy' : ''],
        title: str(review.prompt.title) || str(review.prompt.label),
        'data-prompt': 'trigger',
        disabled: !!review.prompt.busy,
        onClick: () => call(review.prompt?.onTrigger),
      }, [h('span', { class: 'an-wb-review__prompt-label' }, str(review.prompt.label))]),
      Array.isArray(review.prompt.items) && review.prompt.items.length && review.prompt.onSelect
        ? h('details', { class: 'an-wb-review__prompt-details', onToggle: onDetailsToggle }, [
            h('summary', {
              class: 'an-wb-review__prompt-menu',
              title: '选择审查任务',
              'aria-label': '选择审查任务',
              'data-prompt': 'menu',
            }, anWbIcon('chevron-down')),
            h('div', { class: 'an-wb-review__prompt-list', role: 'menu' }, review.prompt.items.map((item) =>
              h('button', {
                type: 'button',
                role: 'menuitemradio',
                'aria-checked': item.active ? 'true' : 'false',
                class: ['an-wb-review__prompt-option', item.active ? 'is-active' : ''],
                title: str(item.title) || str(item.label),
                disabled: !!item.disabled,
                'data-prompt-item': item.id,
                onClick: (ev?: Event) => {
                  const details = (ev?.currentTarget as HTMLElement | null)?.closest?.('details')
                  if (details) details.removeAttribute('open')
                  call(review.prompt?.onSelect, item.id)
                },
              }, [
                h('span', { class: 'an-wb-review__prompt-option-label' }, str(item.label)),
                item.active ? h('span', { class: 'an-wb-review__prompt-option-check' }, anWbIcon('check')) : null,
              ])
            )),
          ])
        : review.prompt.onMenu
          ? h('button', {
              type: 'button',
              class: 'an-wb-review__prompt-menu',
              title: '切换审查任务',
              'aria-label': '切换审查任务',
              'data-prompt': 'menu',
              onClick: () => call(review.prompt?.onMenu),
            }, anWbIcon('chevron-down'))
          : null,
    ]))
  }
  if (review.status === 'running') {
    parts.push(h('div', { class: 'an-wb-review__progress', role: 'status', 'data-review': 'progress' }, [
      h('span', { class: 'an-wb-review__spinner', 'aria-hidden': 'true' }),
      h('span', {}, str(review.progress) || str(review.description) || '智能体正在审查您的变更以查找问题...'),
    ]))
  } else if (str(review.description) && !str(review.issuesSummary)) {
    parts.push(h('div', { class: 'an-wb-review__desc', role: 'status' }, str(review.description)))
  }
  if (str(review.error)) {
    parts.push(h('div', { class: 'an-wb-review__error', role: 'alert', 'data-review': 'error' }, str(review.error)))
  }
  const issues = (Array.isArray(review.issues) ? review.issues : []).filter((item) => item && item.status !== 'dismissed')
  if (str(review.issuesSummary) || issues.length) {
    parts.push(h('div', { class: 'an-wb-review__issues-summary', 'data-review': 'issues-summary' }, [
      h('span', {}, str(review.issuesSummary) || (issues.length ? `发现 ${issues.length} 个潜在问题` : '未发现问题')),
      issues.length && review.onDismissAll
        ? h('button', {
            type: 'button', class: 'an-wb-review__issues-dismiss-all', title: '忽略所有问题', 'aria-label': '忽略所有问题',
            onClick: () => call(review.onDismissAll),
          }, '全部忽略')
        : null,
    ]))
  }
  if (issues.length) {
    parts.push(h('div', { class: 'an-wb-review__issues', 'data-review': 'issues' }, [
      h('div', { class: 'an-wb-review__issues-title' }, '问题'),
      ...issues.map((issue) => {
        const fixing = issue.status === 'fixing'
        const loc = [str(issue.file), issue.line ? String(issue.line) : ''].filter(Boolean).join(':')
        return h('div', { class: ['an-wb-issue', `is-${str(issue.severity) || 'warning'}`], 'data-issue-id': issue.id, 'data-issue-status': str(issue.status) || 'open' }, [
          h('div', { class: 'an-wb-issue__main' }, [
            h('span', { class: 'an-wb-issue__dot', 'aria-hidden': 'true' }),
            h('div', { class: 'an-wb-issue__text' }, [
              h('span', { class: 'an-wb-issue__msg' }, str(issue.message)),
              loc ? h('span', { class: 'an-wb-issue__loc', title: loc }, loc) : null,
            ]),
          ]),
          h('div', { class: 'an-wb-issue__actions' }, [
            h('button', {
              type: 'button', class: 'an-wb-issue__fix', disabled: fixing,
              'data-issue-action': 'fix',
              onClick: () => call(review.onFixIssue, issue.id),
            }, fixing ? '修复中…' : '修复'),
            h('button', {
              type: 'button', class: 'an-wb-issue__dismiss', title: '忽略这个问题', 'aria-label': '忽略这个问题',
              'data-issue-action': 'dismiss',
              onClick: () => call(review.onDismissIssue, issue.id),
            }, anWbIcon('close')),
          ]),
        ])
      }),
    ]))
  }
  if (review.status === 'done' && (issues.length || review.onRerun || review.onCopyFeedback)) {
    parts.push(h('div', { class: 'an-wb-review__actions', 'data-review': 'actions' }, [
      issues.length && review.onFixAll
        ? h('button', { type: 'button', class: 'an-wb-review__action is-primary', 'data-review-action': 'fix-all', onClick: () => call(review.onFixAll) }, '修复所有问题')
        : null,
      review.onRerun
        ? h('button', { type: 'button', class: 'an-wb-review__action', 'data-review-action': 'rerun', onClick: () => call(review.onRerun) }, '重新审查')
        : null,
      review.onCopyFeedback
        ? h('button', { type: 'button', class: 'an-wb-review__action', 'data-review-action': 'copy-feedback', onClick: () => call(review.onCopyFeedback) }, '复制反馈信息')
        : null,
    ]))
  }
  if (str(review.summaryText)) {
    parts.push(h('div', { class: 'an-wb-review__summary', 'data-review': 'ai-summary' }, [
      h('div', { class: 'an-wb-review__summary-head' }, [
        h('span', { class: 'an-wb-review__summary-title' }, '摘要'),
        review.onClearSummary
          ? h('button', { type: 'button', class: 'an-wb-review__summary-clear', title: '清除摘要', 'aria-label': '清除摘要', onClick: () => call(review.onClearSummary) }, anWbIcon('close'))
          : null,
      ]),
      h('div', { class: 'an-wb-review__summary-text' }, str(review.summaryText)),
    ]))
  }
  const summaryNode = reviewSummaryNode(review)
  if (summaryNode) parts.push(summaryNode)

  return h('section', { class: ['an-wb-review', collapsed ? 'is-collapsed' : 'is-open'], 'data-review': 'section-wrap' }, [
    h('button', {
      type: 'button',
      class: ['an-wb-section__head', collapsed ? 'is-collapsed' : 'is-open'],
      'aria-expanded': collapsed ? 'false' : 'true',
      'data-review': 'section',
      onClick: () => call(review.onToggle),
    }, [
      h('span', { class: 'an-wb-caret' }, anWbIcon(collapsed ? 'chevron-right' : 'chevron-down')),
      h('span', { class: 'an-wb-section__label' }, str(review.label) || '智能体审查'),
    ]),
    collapsed ? null : h('div', { class: 'an-wb-review__body' }, parts),
  ])
}

/** 图形提交悬停卡片：原版是停留一段时间后才弹出，且固定到来源面板右侧，不遮挡提交行/文件行 */
const GRAPH_HOVER_SHOW_DELAY_MS = 600
const GRAPH_HOVER_HIDE_DELAY_MS = 160
let graphHoverShowTimer: ReturnType<typeof setTimeout> | null = null
let graphHoverHideTimer: ReturnType<typeof setTimeout> | null = null
let graphHoverRetryTimer: ReturnType<typeof setTimeout> | null = null
let graphHoverWrap: HTMLElement | null = null
let graphHoverGlobalsBound = false

function clearGraphHoverTimers(): void {
  if (graphHoverShowTimer !== null) { clearTimeout(graphHoverShowTimer); graphHoverShowTimer = null }
  if (graphHoverHideTimer !== null) { clearTimeout(graphHoverHideTimer); graphHoverHideTimer = null }
  if (graphHoverRetryTimer !== null) { clearTimeout(graphHoverRetryTimer); graphHoverRetryTimer = null }
}

function closeGraphHoverCards(exceptWrap?: HTMLElement | null): void {
  if (typeof document === 'undefined') return
  document.querySelectorAll('.an-wb-graphrow__hover.is-open').forEach((el) => {
    if (exceptWrap && el.closest('.an-wb-graphrow__wrap') === exceptWrap) return
    el.classList.remove('is-open')
  })
}

function hideGraphHover(): void {
  clearGraphHoverTimers()
  graphHoverWrap = null
  if (typeof document !== 'undefined') {
    document.querySelectorAll('.an-wb-graphrow__hover.is-open').forEach((el) => el.classList.remove('is-open'))
  }
}

function ensureGraphHoverGlobals(): void {
  if (graphHoverGlobalsBound || typeof document === 'undefined') return
  graphHoverGlobalsBound = true
  document.addEventListener('scroll', () => {
    if (graphHoverWrap || document.querySelector('.an-wb-graphrow__hover.is-open')) hideGraphHover()
  }, true)
  window.addEventListener('resize', () => hideGraphHover())
  document.addEventListener('keydown', (ev: Event) => {
    if ((ev as KeyboardEvent).key === 'Escape') hideGraphHover()
  }, true)
  document.addEventListener('pointerdown', (ev: Event) => {
    const target = ev.target as Element | null
    if (target?.closest?.('.an-wb-graphrow__hover')) return
    if (document.querySelector('.an-wb-graphrow__hover.is-open')) hideGraphHover()
  }, true)
}

function positionGraphHoverCard(card: HTMLElement, row: HTMLElement): void {
  const win = card.ownerDocument?.defaultView || window
  card.classList.add('is-open')
  card.style.left = '0px'
  card.style.top = '0px'
  const r = row.getBoundingClientRect()
  const root = row.closest('.an-wb-source, .an-wb') as HTMLElement | null
  const rootRect = root?.getBoundingClientRect?.()
  const gap = 8
  const w = card.offsetWidth || 420
  const h = card.offsetHeight || 120
  let x = (rootRect ? rootRect.right : r.right) + gap
  if (x + w > win.innerWidth - gap) {
    const leftSide = (rootRect ? rootRect.left : r.left) - w - gap
    x = leftSide >= gap ? leftSide : Math.max(gap, win.innerWidth - w - gap)
  }
  let y = r.top - 6
  if (y + h > win.innerHeight - gap) y = Math.max(gap, win.innerHeight - h - gap)
  if (y < gap) y = gap
  card.style.left = `${Math.round(x)}px`
  card.style.top = `${Math.round(y)}px`
}

function revealGraphHoverCard(wrap: HTMLElement, attempt = 0): void {
  if (graphHoverWrap !== wrap) return
  const card = wrap.querySelector('.an-wb-graphrow__hover') as HTMLElement | null
  const row = wrap.querySelector('.an-wb-graphrow') as HTMLElement | null
  if (!card || !row) {
    // hover 内容由包侧异步拉取；数据落下来后再显示
    if (attempt < 30) {
      graphHoverRetryTimer = setTimeout(() => {
        graphHoverRetryTimer = null
        revealGraphHoverCard(wrap, attempt + 1)
      }, 50)
    }
    return
  }
  closeGraphHoverCards(wrap)
  positionGraphHoverCard(card, row)
}

function scheduleGraphHoverShow(row: HTMLElement | null): void {
  if (!row) return
  ensureGraphHoverGlobals()
  const wrap = row.closest('.an-wb-graphrow__wrap') as HTMLElement | null
  if (!wrap) return
  clearGraphHoverTimers()
  closeGraphHoverCards(wrap)
  graphHoverWrap = wrap
  graphHoverShowTimer = setTimeout(() => {
    graphHoverShowTimer = null
    revealGraphHoverCard(wrap)
  }, GRAPH_HOVER_SHOW_DELAY_MS)
}

function scheduleGraphHoverHide(): void {
  if (graphHoverShowTimer !== null) { clearTimeout(graphHoverShowTimer); graphHoverShowTimer = null }
  if (graphHoverRetryTimer !== null) { clearTimeout(graphHoverRetryTimer); graphHoverRetryTimer = null }
  if (graphHoverHideTimer !== null) clearTimeout(graphHoverHideTimer)
  graphHoverHideTimer = setTimeout(() => {
    graphHoverHideTimer = null
    hideGraphHover()
  }, GRAPH_HOVER_HIDE_DELAY_MS)
}

function cancelGraphHoverHide(): void {
  if (graphHoverHideTimer !== null) { clearTimeout(graphHoverHideTimer); graphHoverHideTimer = null }
}

function graphHoverCard(entry: SourceControlGraphEntry): VNodeChild | null {
  const hover = entry.hover
  if (!hover) return null
  const body = Array.isArray(hover.body) ? hover.body : []
  const refs = (Array.isArray(hover.refs) ? hover.refs : []).map((ref) => {
    if (typeof ref === 'string') return { label: ref, kind: /^[^/]+\/.+/.test(ref) ? 'remote' : 'branch' }
    return { label: str(ref.label), kind: str(ref.kind) || 'branch' }
  })
  return h('div', {
    class: 'an-wb-graphrow__hover',
    'data-graph-hover': entry.id,
    onMouseenter: () => cancelGraphHoverHide(),
    onMouseleave: () => scheduleGraphHoverHide(),
  }, [
    h('div', { class: 'an-wb-graphrow__hover-head' }, [
      h('span', {}, str(hover.author) || ''),
      h('span', { class: 'an-wb-graphrow__hover-date' }, str(hover.date) || ''),
    ]),
    h('div', { class: 'an-wb-graphrow__hover-subject' }, str(hover.subject) || str(entry.subject)),
    ...body.map((line) => h('div', { class: 'an-wb-graphrow__hover-line' }, str(line))),
    str(hover.files) ? h('div', { class: 'an-wb-graphrow__hover-stat' }, str(hover.files)) : null,
    refs.length || str(hover.hash)
      ? h('div', { class: 'an-wb-graphrow__hover-tail' }, [
          ...refs.map((ref) => h('span', { class: ['an-wb-ref', `is-${ref.kind}`] }, [anWbIcon('target', 16, 'an-wb-ref__ico'), h('span', {}, ref.label)])),
          str(hover.hash) ? h('span', { class: 'an-wb-graphrow__hover-hash' }, str(hover.hash)) : null,
        ])
      : null,
  ])
}

/** 原版 Trae 图形展开行的文件类型字形：TS/JS/{} 等字母字形 + Markdown 原版图标 */
function graphFileGlyph(fullPath: string, kind: string): { text?: string; icon?: string; cls: string } {
  const base = (fullPath.split(/[\\/]/).pop() || fullPath).toLowerCase()
  const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1) : ''
  if (ext === 'ts' || ext === 'tsx' || ext === 'mts' || ext === 'cts') return { text: 'TS', cls: 'is-ts' }
  if (ext === 'js' || ext === 'jsx' || ext === 'mjs' || ext === 'cjs') return { text: 'JS', cls: 'is-js' }
  if (ext === 'json' || ext === 'jsonc') return { text: '{}', cls: 'is-json' }
  if (ext === 'css' || ext === 'scss' || ext === 'less') return { text: '#', cls: 'is-css' }
  if (ext === 'html' || ext === 'htm') return { text: '<>', cls: 'is-html' }
  if (ext === 'py') return { text: 'PY', cls: 'is-py' }
  if (ext === 'md' || ext === 'markdown') return { icon: 'markdown', cls: 'is-markdown' }
  if (kind === 'image') return { icon: 'fileMedia', cls: 'is-image' }
  return { icon: 'file', cls: 'is-file' }
}

function graphRow(entry: SourceControlGraphEntry, graph: SourceControlGraph, index: number, total: number): VNodeChild {
  const refs = Array.isArray(entry.refs) ? entry.refs : []
  const files = Array.isArray(entry.files) ? entry.files : []
  const expanded = entry.expanded === true
  const tone = entry.tone || (entry.head ? 'primary' : 'muted')
  const author = str(entry.author)
  const row = h('button', {
    type: 'button',
    class: ['an-wb-graphrow', entry.active ? 'is-active' : '', entry.head ? 'is-head' : '', `is-tone-${tone}`],
    title: author ? `${str(entry.subject)} · ${author}` : str(entry.subject),
    'data-entry': entry.id,
    'aria-expanded': graph.onToggleEntry && files.length ? (expanded ? 'true' : 'false') : undefined,
    onMouseenter: (ev?: MouseEvent) => {
      call(graph.onHoverEntry, entry.id)
      scheduleGraphHoverShow((ev?.currentTarget as HTMLElement | null) || null)
    },
    onMouseleave: () => scheduleGraphHoverHide(),
    onClick: () => {
      hideGraphHover()
      call(graph.onToggleEntry || graph.onSelectEntry, entry.id)
    },
  }, [
    h('span', { class: 'an-wb-graphrow__gutter', 'aria-hidden': 'true' }, [
      h('span', { class: ['an-wb-graphrow__dot', entry.head ? 'is-head' : ''] }),
    ]),
    h('span', { class: 'an-wb-graphrow__main' }, [
      h('span', { class: 'an-wb-graphrow__subject' }, str(entry.subject)),
      author ? h('span', { class: 'an-wb-graphrow__author' }, author) : null,
    ]),
    h('span', { class: 'an-wb-graphrow__end' }, [
      ...refs.map((ref) => h('span', {
        class: ['an-wb-ref', `is-${str(ref.kind) || 'branch'}`],
        'data-ref': ref.id,
      }, [anWbIcon('target', 16, 'an-wb-ref__ico'), h('span', {}, str(ref.label) || ref.id)])),
      entry.icon ? h('span', { class: ['an-wb-graphrow__ico', `is-${entry.icon}`] }, anWbIcon(entry.icon)) : null,
    ]),
  ])
  const fileRows = expanded && files.length
    ? h('div', { class: 'an-wb-graphrow__files', role: 'list' }, files.map((f) => {
        const status = statusMeta(str(f.status))
        // 原版 resourceLabel.setFile：文件类型字形 + 文件名 + 目录描述（description）
        const fullPath = str(f.path) || f.id
        const name = str(f.name) || fullPath.split(/[\\/]/).pop() || fullPath
        const dir = str(f.dir) || (fullPath.includes('/') || fullPath.includes('\\') ? fullPath.replace(/[\\/][^\\/]*$/, '') : '')
        const kind = fileIconName({ path: fullPath, icon: f.icon })
        const glyph = graphFileGlyph(fullPath, kind)
        return h('button', {
          type: 'button',
          class: 'an-wb-graphfile',
          'data-entry-file': f.id,
          'data-entry': entry.id,
          title: fullPath,
          onClick: () => call(graph.onSelectFile, entry.id, f.id),
        }, [
          h('span', { class: 'an-wb-graphfile__placeholder', 'aria-hidden': 'true' }),
          h('span', { class: 'an-wb-graphfile__label' }, [
            h('span', { class: ['an-wb-graphfile__icon', glyph.cls] }, glyph.text
              ? h('span', { class: 'an-wb-graphfile__letter' }, glyph.text)
              : anWbIcon(glyph.icon || 'file', 16, 'an-wb-graphfile__glyph')),
            h('span', { class: 'an-wb-graphfile__name' }, name),
            dir ? h('span', { class: 'an-wb-graphfile__dir' }, dir) : null,
          ]),
          str(f.status) ? h('span', { class: ['an-wb-graphfile__status', status.cls] }, status.label) : null,
        ])
      }))
    : null
  return h('div', {
    class: [
      'an-wb-graphrow__wrap', expanded ? 'is-expanded' : '',
      index === 0 ? 'is-first' : '', index === total - 1 ? 'is-last' : '',
    ],
  }, [
    h('span', { class: 'an-wb-graphrow__rail', 'aria-hidden': 'true' }),
    row,
    graphHoverCard(entry),
    fileRows,
  ])
}

function graphSection(graph: SourceControlGraph | undefined): VNodeChild | null {
  if (!graph) return null
  const collapsed = graph.collapsed === true
  const entries = Array.isArray(graph.entries) ? graph.entries : []
  const toolbar = Array.isArray(graph.toolbar) ? graph.toolbar : []
  const head = h(graph.onToggle ? 'button' : 'div', {
    class: ['an-wb-graph__head', graph.onToggle ? 'an-wb-graph__head--toggle' : ''],
    type: graph.onToggle ? 'button' : undefined,
    'aria-expanded': graph.onToggle ? (collapsed ? 'false' : 'true') : undefined,
    'data-graph': 'head',
    title: graph.onToggle ? (str(graph.title) || '图形') : undefined,
    onClick: graph.onToggle ? () => call(graph.onToggle) : undefined,
  }, [
    h('span', { class: 'an-wb-caret' }, anWbIcon(collapsed ? 'chevron-right' : 'chevron-down')),
    h('span', { class: 'an-wb-graph__title' }, str(graph.title) || '图形'),
  ])
  const toolsNode = graphToolbar(toolbar, (id) => call(graph.onToolbarAction, id))
  return h('section', { class: ['an-wb-graph', collapsed ? 'is-collapsed' : 'is-open'], 'data-graph': 'section' }, [
    h('div', { class: 'an-wb-graph__bar' }, [head, h('span', { class: 'an-wb__spacer' }), toolsNode]),
    !collapsed && entries.length
      ? h('div', { class: 'an-wb-graph__list', role: 'list' }, entries.map((entry, index) => graphRow(entry, graph, index, entries.length)))
      : null,
  ])
}

/** SCM 三个区块（更改 / 智能体审查 / 图形）的高度拖拽：原版可拖动分隔条改高度，双击复位。 */
type SourceSectionKey = 'changes' | 'review' | 'graph'
const SOURCE_SECTION_MIN: Record<SourceSectionKey, number> = { changes: 64, review: 92, graph: 92 }

function sourceSplitter(key: SourceSectionKey): VNodeChild {
  return h('div', {
    class: 'an-wb-splitter',
    role: 'separator',
    'aria-orientation': 'horizontal',
    'aria-label': '拖动调整高度',
    title: '拖动调整高度，双击复位',
    'data-splitter': key,
    onPointerdown: (ev: PointerEvent) => {
      if (typeof window === 'undefined') return
      const handle = ev.currentTarget as HTMLElement | null
      const content = handle?.previousElementSibling as HTMLElement | null
      if (!handle || !content) return
      ev.preventDefault()
      const startY = ev.clientY
      const startHeight = content.getBoundingClientRect().height || content.offsetHeight || 160
      handle.classList.add('is-dragging')
      const move = (e: PointerEvent) => {
        const next = Math.max(SOURCE_SECTION_MIN[key], Math.round(startHeight + (e.clientY - startY)))
        content.style.height = `${next}px`
        content.style.flex = '0 0 auto'
        content.setAttribute('data-resized', '')
      }
      const up = () => {
        handle.classList.remove('is-dragging')
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', up)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', up)
    },
    onDblclick: (ev: MouseEvent) => {
      const handle = ev.currentTarget as HTMLElement | null
      const content = handle?.previousElementSibling as HTMLElement | null
      if (content) { content.style.height = ''; content.style.flex = ''; content.removeAttribute('data-resized') }
    },
  })
}

function commitBlock(p: SourceControlParams, state: string): VNodeChild | null {
  const commit = p.commit
  if (!commit || state === 'loading' || state === 'error') return null
  const branchName = str(p.branch?.name)
  const fallbackPlaceholder = branchName ? `提交变更内容(Ctrl+Enter 在“${branchName}”提交)` : '提交变更内容(Ctrl+Enter 提交)'
  const publishing = commit.mode === 'publish'
  // 原版两态：有上游 = ✓ 提交（Ctrl+Enter 键帽）；无上游 = 云上传「发布 Branch」整宽主按钮
  const submitLabel = publishing ? (str(commit.publishLabel) || '发布 Branch') : (str(commit.submitLabel) || '提交')
  const submitHint = publishing ? '' : (commit.submitHint === undefined ? 'Ctrl+Enter' : str(commit.submitHint))
  const inputDisabled = !!commit.disabled || !!commit.busy
  const submitDisabled = inputDisabled || !!commit.submitDisabled
  const input = commit.multiline
    ? h('textarea', {
        class: 'an-wb-commit__input an-wb-commit__area',
        rows: 2,
        value: str(commit.value),
        placeholder: str(commit.placeholder) || fallbackPlaceholder,
        disabled: inputDisabled,
        'aria-label': '提交信息',
        onInput: (ev: Event) => call(commit.onInput, (ev.target as HTMLTextAreaElement | null)?.value ?? ''),
      })
    : h('input', {
        class: 'an-wb-commit__input',
        type: 'text',
        value: str(commit.value),
        placeholder: str(commit.placeholder) || fallbackPlaceholder,
        disabled: inputDisabled,
        'aria-label': '提交信息',
        onInput: (ev: Event) => call(commit.onInput, (ev.target as HTMLInputElement | null)?.value ?? ''),
        onKeydown: (ev: KeyboardEvent) => { if (ev.key === 'Enter') call(commit.onSubmit) },
      })
  return h('div', { class: 'an-wb-commit' }, [
    h('div', { class: ['an-wb-commit__box', commit.multiline ? 'an-wb-commit__box--multiline' : ''] }, [
      input,
      commit.onGenerate
        ? h('button', {
            type: 'button',
            class: 'an-wb-commit__gen',
            title: str(commit.generateTitle) || '生成提交信息',
            'aria-label': str(commit.generateTitle) || '生成提交信息',
            onClick: () => call(commit.onGenerate),
          }, anWbIcon('sparkle'))
        : null,
      commit.onMore
        ? h('button', {
            type: 'button',
            class: 'an-wb-commit__more',
            title: str(commit.moreTitle) || '更多提交选项',
            'aria-label': str(commit.moreTitle) || '更多提交选项',
            onClick: () => call(commit.onMore),
          }, anWbIcon('chevronDown'))
        : null,
    ]),
    h('div', { class: ['an-wb-commit__bar', commit.onMore ? 'has-more' : ''] }, [
      h('button', {
        type: 'button',
        class: 'an-wb-btn an-wb-btn--primary an-wb-commit__btn',
        disabled: submitDisabled,
        title: submitLabel,
        onClick: () => call(commit.onSubmit),
      }, [
        anWbIcon(publishing ? 'cloudUpload' : 'check'),
        h('span', { class: 'an-wb-commit__label' }, commit.busy ? '…' : submitLabel),
        submitHint ? h('span', { class: 'an-wb-commit__hint' }, submitHint) : null,
      ]),
      commit.onMore
        ? h('button', {
            type: 'button',
            class: 'an-wb-btn an-wb-btn--primary an-wb-commit__drop',
            title: str(commit.moreTitle) || '更多提交选项',
            'aria-label': str(commit.moreTitle) || '更多提交选项',
            disabled: submitDisabled,
            onClick: () => call(commit.onMore),
          }, anWbIcon('chevronDown'))
        : null,
    ]),
  ])
}

function renderSourceControl(params: SourceControlParams): VNodeChild {
  const p = params || {}
  const state = normalizeWorkbenchState(p.state)
  const groups = Array.isArray(p.groups) ? p.groups : []
  const views = Array.isArray(p.views) ? p.views : []
  const activeView = str(p.activeView) || (views.find((v) => v.active)?.id ?? views[0]?.id ?? '')
  const title = str(p.title) || views.find((v) => v.id === activeView)?.label || '源代码管理'

  const stateNode = stateBlock(state, str(p.error), str(p.loadingText), p.empty)
  let body: VNodeChild
  if (stateNode) body = stateNode
  else {
    const parts: VNodeChild[] = []
    // 原版骨架：顶层「更改」区（标题行带快捷动作 + 提交框 + 文件分组）整段可折叠；hidden 时整区隐藏
    const changes = p.changes
    const changesHidden = changes?.hidden === true
    const changesCollapsed = changes?.collapsed === true
    const changesToolbar = changes && Array.isArray(changes.toolbar) && changes.toolbar.length
      ? headerTools(changes.toolbar, changes.toolbarStyle || 'icons', changes.onToolbarAction)
      : null
    const changesHead = changes && !changesHidden
      ? h('div', { class: 'an-wb-changes__row' }, [
          h('button', {
            type: 'button',
            class: 'an-wb-changes__head',
            'aria-expanded': changesCollapsed ? 'false' : 'true',
            'data-changes': 'head',
            onClick: () => call(changes.onToggle),
          }, [
            h('span', { class: 'an-wb-caret' }, anWbIcon(changesCollapsed ? 'chevron-right' : 'chevron-down')),
            h('span', { class: 'an-wb-changes__label' }, '更改'),
          ]),
          changesToolbar,
        ])
      : null
    if (changesHead) parts.push(changesHead)
    if (!changesHidden && !changesCollapsed) {
      const commitNode = commitBlock(p, state)
      if (commitNode) parts.push(commitNode)
    }
    const scrollParts: VNodeChild[] = []
    if (!changesHidden && !changesCollapsed) {
      const changeBody = h('div', { class: 'an-wb-changes__body', 'data-sec-body': 'changes' },
        groups.length
          ? groups.map((g) => sourceGroup(g, p))
          : [h('div', { class: 'an-wb-state an-wb-state--empty' }, [
              h('strong', { class: 'an-wb-state__title' }, str(p.empty?.title) || '没有更改'),
              h('span', { class: 'an-wb-state__hint' }, str(p.empty?.hint) || '工作区是干净的'),
            ])])
      scrollParts.push(h('div', { class: 'an-wb-sec an-wb-sec--changes', 'data-sec': 'changes' }, [
        changeBody,
        sourceSplitter('changes'),
      ]))
    }
    const reviewNode = reviewSection(p.review)
    if (reviewNode) {
      scrollParts.push(h('div', { class: 'an-wb-sec an-wb-sec--review', 'data-sec': 'review' }, [
        h('div', { class: 'an-wb-sec__content', 'data-sec-body': 'review' }, [reviewNode]),
        p.review?.collapsed === true ? null : sourceSplitter('review'),
      ]))
    }
    const graphNode = graphSection(p.graph)
    if (graphNode) {
      scrollParts.push(h('div', { class: 'an-wb-sec an-wb-sec--graph', 'data-sec': 'graph' }, [
        h('div', { class: 'an-wb-sec__content', 'data-sec-body': 'graph' }, [graphNode]),
        p.graph?.collapsed === true ? null : sourceSplitter('graph'),
      ]))
    }
    parts.push(h('div', { class: ['an-wb-scroll', groups.length ? '' : 'an-wb-scroll--empty'] }, scrollParts))
    body = h('div', { class: 'an-wb-source__body' }, parts)
  }

  return h('div', {
    class: ['an-wb', 'an-wb-source', `an-wb--${state}`],
    'data-panel': 'workbench.sourceControl',
  }, [
    h('header', { class: 'an-wb__head' }, [
      h('strong', { class: 'an-wb__title' }, title),
      h('span', { class: 'an-wb__spacer' }),
      headerTools(p.toolbar, p.toolbarStyle, p.onToolbarAction),
    ]),
    noticeBlock(p.notice),
    body,
  ])
}

function editorTabs(params: EditorParams): VNodeChild | null {
  const tabs = Array.isArray(params.tabs) ? params.tabs : []
  if (!tabs.length) return null
  const activeTab = str(params.activeTab) || (tabs.find((t) => t.active)?.id ?? '')
  return h('div', { class: 'an-wb-tabs', role: 'tablist' }, tabs.map((t: EditorTab) => {
    const active = t.active === true || t.id === activeTab
    return h('div', {
      class: ['an-wb-filetab', active ? 'is-active' : '', t.dirty ? 'is-dirty' : ''],
      role: 'tab',
      'aria-selected': active ? 'true' : 'false',
      'data-tab': t.id,
      title: t.title,
    }, [
      h('button', {
        type: 'button',
        class: 'an-wb-filetab__main',
        onClick: () => call(params.onSelectTab, t.id),
      }, [
        t.icon ? h('span', { class: 'an-wb-filetab__icon' }, anWbIcon(t.icon)) : null,
        h('span', { class: 'an-wb-filetab__title' }, str(t.title) || t.id),
        t.dirty ? h('span', { class: 'an-wb-filetab__dirty', title: '未保存' }, '•') : null,
      ]),
      params.onCloseTab
        ? h('button', {
            type: 'button',
            class: 'an-wb-filetab__close',
            title: '关闭',
            'aria-label': `关闭 ${str(t.title) || t.id}`,
            onClick: () => call(params.onCloseTab, t.id),
          }, '×')
        : null,
    ])
  }))
}

function renderMarkdownDoc(source: string): VNodeChild {
  return h('div', { class: 'an-wb-md', innerHTML: renderMarkdownHtml(source) })
}

function docLines(doc: { lines?: string[] | string }): string[] {
  if (Array.isArray(doc.lines)) return doc.lines.map((line) => String(line))
  return String(doc.lines ?? '').replace(/\r\n/g, '\n').split('\n')
}

function caretOf(el: HTMLTextAreaElement): { line: number; col: number } {
  const before = String(el.value ?? '').slice(0, Number(el.selectionStart ?? 0))
  const lines = before.split('\n')
  return { line: lines.length, col: (lines[lines.length - 1]?.length || 0) + 1 }
}

function selectionOf(el: HTMLTextAreaElement): { startLine: number; startCol: number; endLine: number; endCol: number; text: string } {
  const value = String(el.value ?? '')
  const a = Math.max(0, Math.min(value.length, Number(el.selectionStart ?? 0)))
  const b = Math.max(a, Math.min(value.length, Number(el.selectionEnd ?? a)))
  const posOf = (idx: number) => {
    const lines = value.slice(0, idx).split('\n')
    return { line: lines.length, col: (lines[lines.length - 1]?.length || 0) + 1 }
  }
  const s = posOf(a)
  const e = posOf(b)
  return { startLine: s.line, startCol: s.col, endLine: e.line, endCol: e.col, text: value.slice(a, b) }
}

const terminalSelectionHandlers = new WeakMap<Element, (text: string) => void>()
const terminalLastSelection = new WeakMap<Element, string>()
let terminalSelectionBound = false

function selectedTextIn(el: HTMLElement): string {
  if (typeof window === 'undefined' || typeof window.getSelection !== 'function') return ''
  const sel = window.getSelection()
  if (!sel || !sel.rangeCount) return ''
  const range = sel.getRangeAt(0)
  const node = range.commonAncestorContainer
  if (node !== el && !(node && el.contains(node as Node))) return ''
  return sel.toString()
}

function ensureTerminalSelectionBinding(): void {
  if (terminalSelectionBound || typeof document === 'undefined') return
  terminalSelectionBound = true
  document.addEventListener('selectionchange', () => {
    document.querySelectorAll('.an-wb-terminal__output').forEach((el) => {
      const cb = terminalSelectionHandlers.get(el)
      if (!cb) return
      const text = selectedTextIn(el as HTMLElement)
      if (text === (terminalLastSelection.get(el) || '')) return
      terminalLastSelection.set(el, text)
      cb(text)
    })
  })
}

function bindTerminalSelection(el: HTMLElement | null, onSelection: ((text: string) => void) | undefined): void {
  if (!el) return
  ensureTerminalSelectionBinding()
  terminalSelectionHandlers.set(el, (text: string) => call(onSelection, text))
}

function renderCodeDoc(doc: Extract<EditorDocument, { kind: 'code' }>): VNodeChild {
  const lines = docLines(doc)
  const start = Number.isFinite(Number(doc.startLine)) ? Math.max(1, Math.floor(Number(doc.startLine))) : 1
  if (!doc.editable) {
    return h('div', { class: ['an-wb-code', doc.readOnly ? 'is-readonly' : ''], 'data-language': doc.language || undefined }, lines.map((line, i) =>
      h('div', { class: 'an-wb-code__row' }, [
        h('span', { class: 'an-wb-code__no', 'aria-hidden': 'true' }, String(start + i)),
        h('span', { class: 'an-wb-code__line' }, line === '' ? '\u00a0' : line),
      ]),
    ))
  }
  const text = lines.join('\n')
  const currentLine = typeof doc.currentLine === 'number' && doc.currentLine > 0 ? Math.floor(doc.currentLine) : 1
  const rows = lines.length || 1
  return h('div', { class: ['an-wb-code', 'an-wb-code--editable', doc.readOnly ? 'is-readonly' : ''], 'data-language': doc.language || undefined }, [
    h('div', { class: 'an-wb-code__gutter', 'aria-hidden': 'true' }, Array.from({ length: rows }, (_, i) =>
      h('div', { class: ['an-wb-code__ln', i + 1 === currentLine ? 'is-current' : ''] }, String(start + i)))),
    h('div', { class: 'an-wb-code__stack' }, [
      h('pre', { class: 'an-wb-code__hl', 'aria-hidden': 'true', innerHTML: `${highlightCodeHtml(text, str(doc.language))}\n` }),
      h('textarea', {
        class: 'an-wb-code__area',
        rows,
        value: text,
        spellcheck: 'false',
        autocomplete: 'off',
        'aria-label': '代码内容',
        disabled: !!doc.readOnly,
        onInput: (ev: Event) => call(doc.onInput, (ev.target as HTMLTextAreaElement | null)?.value ?? ''),
        onKeyUp: (ev: Event) => {
          const el = ev.target as HTMLTextAreaElement | null
          if (!el) return
          call(doc.onCaret, caretOf(el))
          call(doc.onSelection, selectionOf(el))
        },
        onClick: (ev: Event) => {
          const el = ev.target as HTMLTextAreaElement | null
          if (!el) return
          call(doc.onCaret, caretOf(el))
          call(doc.onSelection, selectionOf(el))
        },
        onSelect: (ev: Event) => {
          const el = ev.target as HTMLTextAreaElement | null
          if (el) call(doc.onSelection, selectionOf(el))
        },
        onMouseUp: (ev: Event) => {
          const el = ev.target as HTMLTextAreaElement | null
          if (el) call(doc.onSelection, selectionOf(el))
        },
      }),
    ]),
  ])
}

function renderDiffDoc(doc: Extract<EditorDocument, { kind: 'diff' }>): VNodeChild {
  const renderLines = (lines: Extract<EditorDocument, { kind: 'diff' }>['lines']) => (Array.isArray(lines) ? lines : []).map((ln) => {
    const kind = ln.kind || 'ctx'
    const sign = kind === 'add' ? '+' : kind === 'del' ? '-' : ''
    return h('div', { class: ['an-wb-diff__line', `is-${kind}`] }, [
      h('span', { class: 'an-wb-diff__no', 'aria-hidden': 'true' }, ln.oldNo != null ? String(ln.oldNo) : ''),
      h('span', { class: 'an-wb-diff__no', 'aria-hidden': 'true' }, ln.newNo != null ? String(ln.newNo) : ''),
      h('span', { class: 'an-wb-diff__sign', 'aria-hidden': 'true' }, sign),
      h('span', { class: 'an-wb-diff__text' }, ln.text === '' ? '\u00a0' : ln.text),
    ])
  })
  if (Array.isArray(doc.files) && doc.files.length) {
    return h('div', { class: 'an-wb-diff' }, doc.files.map((f) => h('section', { class: 'an-wb-diff__section', 'data-diff-file': f.id || f.file || undefined }, [
      f.file ? h('div', { class: 'an-wb-diff__file' }, str(f.file)) : null,
      h('div', { class: 'an-wb-diff__lines' }, renderLines(f.lines)),
    ])))
  }
  const lines = Array.isArray(doc.lines) ? doc.lines : []
  return h('div', { class: 'an-wb-diff' }, [
    doc.file ? h('div', { class: 'an-wb-diff__file' }, doc.file) : null,
    h('div', { class: 'an-wb-diff__lines' }, renderLines(lines)),
  ])
}

function renderEditorDoc(doc: EditorDocument | null | undefined, params: EditorParams): VNodeChild | null {
  if (!doc || typeof doc !== 'object') return null
  if (doc.kind === 'markdown') return renderMarkdownDoc(str((doc as { source?: unknown }).source))
  if (doc.kind === 'diff') return renderDiffDoc(doc)
  if (doc.kind === 'code') return renderCodeDoc(doc)
  return null
}

function keycaps(shortcut: string): VNodeChild {
  const keys = shortcut.split('+').map((k) => k.trim()).filter(Boolean)
  const out: VNodeChild[] = []
  keys.forEach((k, i) => {
    if (i) out.push(h('span', { class: 'an-wb-keyplus' }, '+'))
    out.push(h('kbd', { class: 'an-wb-kbd' }, k))
  })
  return h('span', { class: 'an-wb-keys' }, out)
}

function emptyActions(actions: WorkbenchAction[] | undefined, onAction?: (id: string) => void): VNodeChild | null {
  if (!Array.isArray(actions) || !actions.length) return null
  return h('div', { class: 'an-wb-empty-actions' }, actions.map((a) =>
    h('button', {
      type: 'button',
      class: ['an-wb-empty__action'],
      disabled: !!a.disabled,
      'data-action': a.id,
      title: str(a.title) || str(a.label) || a.id,
      onClick: () => call(onAction, a.id),
    }, [
      h('span', { class: 'an-wb-empty__action-label' }, str(a.label) || a.id),
      a.shortcut ? keycaps(str(a.shortcut)) : null,
    ]),
  ))
}

function renderEditor(params: EditorParams): VNodeChild {
  const p = params || {}
  const state = normalizeWorkbenchState(p.state)
  const tabs = Array.isArray(p.tabs) ? p.tabs : []
  const title = str(p.title) || tabs.find((t) => t.id === str(p.activeTab) || t.active)?.title || '代码编辑器'

  const emptyNode = (): VNodeChild => {
    const actionsNode = emptyActions(p.empty?.actions, p.onEmptyAction)
    if (actionsNode) return h('div', { class: 'an-wb-state an-wb-state--empty an-wb-editor__empty an-wb-editor__empty--actions' }, [actionsNode])
    return h('div', { class: 'an-wb-state an-wb-state--empty an-wb-editor__empty' }, [
      h('strong', { class: 'an-wb-state__title' }, str(p.empty?.title) || (state === 'empty' ? '暂无内容' : '没有打开的文件')),
      p.empty?.hint ? h('span', { class: 'an-wb-state__hint' }, str(p.empty.hint)) : null,
    ])
  }

  let body: VNodeChild
  if (state === 'loading' || state === 'error') body = stateBlock(state, str(p.error), str(p.loadingText), p.empty) as VNodeChild
  else if (state === 'empty') body = emptyNode()
  else {
    const docNode = renderEditorDoc(p.document, p)
    body = docNode ? h('div', { class: 'an-wb-editor__doc' }, docNode) : emptyNode()
  }

  const crumbs = Array.isArray(p.crumbs) ? p.crumbs.filter((c) => str(c)) : []
  const statusItems = Array.isArray(p.statusbar) ? p.statusbar : []

  return h('div', {
    class: ['an-wb', 'an-wb-editor', `an-wb--${state}`],
    'data-panel': 'workbench.editor',
    onKeydown: p.onSaveShortcut
      ? (ev: KeyboardEvent) => {
          if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && String(ev.key).toLowerCase() === 's') {
            ev.preventDefault()
            call(p.onSaveShortcut)
          }
        }
      : undefined,
  }, [
    h('header', { class: 'an-wb__head an-wb-editor__head' }, [
      editorTabs(p) || h('strong', { class: 'an-wb__title' }, title),
      str(p.meta) && !tabs.length ? h('span', { class: 'an-wb__meta', title: str(p.meta) }, str(p.meta)) : null,
      h('span', { class: 'an-wb__spacer' }),
      headerTools(p.toolbar, 'icons', p.onToolbarAction),
    ]),
    crumbs.length
      ? h('div', { class: 'an-wb-crumbs' }, crumbs.map((seg, i) =>
          h('span', { class: ['an-wb-crumb', i === crumbs.length - 1 ? 'is-current' : ''] }, str(seg))))
      : null,
    p.pathInput
      ? h('div', { class: 'an-wb-pathbar' }, [
          h('input', {
            class: 'an-wb-pathbar__input',
            type: 'text',
            value: str(p.pathInput.value),
            placeholder: str(p.pathInput.placeholder) || '文件路径',
            disabled: !!p.pathInput.disabled,
            'aria-label': str(p.pathInput.placeholder) || '文件路径',
            onInput: (ev: Event) => call(p.pathInput?.onInput, (ev.target as HTMLInputElement | null)?.value ?? ''),
            onKeydown: (ev: KeyboardEvent) => { if (ev.key === 'Enter') call(p.pathInput?.onSubmit) },
          }),
          h('button', {
            type: 'button',
            class: 'an-wb-iconbtn',
            title: '打开文件',
            'aria-label': '打开文件',
            disabled: !!p.pathInput.disabled,
            onClick: () => call(p.pathInput?.onSubmit),
          }, anWbIcon('chevron-right')),
        ])
      : null,
    noticeBlock(p.notice),
    h('div', { class: 'an-wb-editor__body' }, [body]),
    statusItems.length
      ? h('footer', { class: 'an-wb-statusbar' }, statusItems.map((it) => h('span', {
          class: ['an-wb-statusbar__item', it.tone === 'end' ? 'is-end' : '', it.tone && it.tone !== 'end' ? `is-${it.tone}` : ''],
          'data-status': it.id || undefined,
        }, str(it.text))))
      : null,
  ])
}

/* ── contract-10：对话 / 资源管理器 / 终端，骨架全归壳 ───────────────────── */

function toolCard(call: ChatToolCall, messageId: string, p: AgentChatParams): VNodeChild {
  const open = !!call.expanded
  const args = (call.args && typeof call.args === 'object') ? call.args as Record<string, any> : {}
  const command = str(call.command) || (call.name === 'bash' ? String(args.command || args.cmd || '') : '')
  const isCommand = !!command || call.name === 'bash'
  const cleanOutput = cleanTerminalText(str(call.output))
  const commandStatus = call.status === 'success' ? '命令已执行' : call.status === 'failed' ? '命令执行失败' : '命令执行中'
  const resultLabel = call.status === 'success' ? '已完成' : call.status === 'failed' ? '失败' : '运行中'
  if (isCommand) {
    return h('div', { class: ['an-wb-tool', 'an-wb-tool--command', `is-${call.status || 'running'}`], 'data-tool': call.id }, [
      h('button', {
        type: 'button',
        class: 'an-wb-tool__row',
        title: command || str(call.summary) || '执行命令',
        onClick: () => call2(p.onToolToggle, messageId, call.id),
      }, [
        h('span', { class: 'an-wb-tool__state' }, anWbIcon('terminal')),
        h('span', { class: 'an-wb-tool__command-text' }, command || str(call.summary) || '执行命令'),
        h('span', { class: 'an-wb-tool__status' }, commandStatus),
        typeof call.duration === 'number' ? h('span', { class: 'an-wb-tool__time' }, `${(call.duration / 1000).toFixed(1)}s`) : null,
        h('span', { class: 'an-wb-tool__chevron' }, [anWbIcon(open ? 'chevronUp' : 'chevronDown')]),
      ]),
      open ? h('div', { class: 'an-wb-tool__detail an-wb-tool__detail--terminal' }, [
        h('div', { class: 'an-wb-tool__terminal-head' }, [
          h('span', { class: 'an-wb-tool__terminal-title' }, '终端输出'),
          command ? h('button', {
            type: 'button', class: 'an-wb-tool__copy-cmd', title: '复制命令', 'data-tool-action': 'copy-command',
            onClick: (ev?: Event) => {
              ev?.stopPropagation?.()
              const clip = (globalThis as any)?.navigator?.clipboard
              if (clip?.writeText) void clip.writeText(command)
            },
          }, [anWbIcon('copy'), h('span', {}, '复制命令')]) : null,
        ]),
        h('pre', { class: ['an-wb-tool__output', 'an-wb-tool__output--terminal'] }, cleanOutput || '(无输出)'),
        call.error ? h('div', { class: 'an-wb-tool__error' }, str(call.error)) : null,
        (call.actions || []).map((a) => h('button', {
          type: 'button', class: 'an-wb-tool__action', 'data-action': a.id,
          onClick: () => call2(p.onMessageAction, messageId, a.id),
        }, str(a.label) || a.id)),
      ]) : null,
    ])
  }
  return h('div', { class: ['an-wb-tool', `is-${call.status || 'running'}`], 'data-tool': call.id }, [
    h('button', {
      type: 'button',
      class: 'an-wb-tool__row',
      onClick: () => call2(p.onToolToggle, messageId, call.id),
    }, [
      h('span', { class: 'an-wb-tool__state' }, anWbIcon(call.status === 'failed' ? 'error' : call.status === 'success' ? 'check' : 'history')),
      h('span', { class: 'an-wb-tool__name' }, str(call.title) || str(call.name) || '工具调用'),
      call.summary ? h('span', { class: 'an-wb-tool__summary', title: str(call.summary) }, str(call.summary)) : null,
      typeof call.duration === 'number' ? h('span', { class: 'an-wb-tool__time' }, `${(call.duration / 1000).toFixed(1)}s`) : null,
      h('span', { class: 'an-wb-tool__chevron' }, [anWbIcon(open ? 'chevronUp' : 'chevronDown')]),
    ]),
    open ? h('div', { class: 'an-wb-tool__detail' }, [
      h('div', { class: 'an-wb-tool__label' }, '参数：'),
      h('pre', {}, JSON.stringify(call.args || {}, null, 2)),
      (cleanOutput || call.error) ? h('div', { class: 'an-wb-tool__label' }, `结果（${resultLabel}）：`) : null,
      cleanOutput ? h('pre', { class: 'an-wb-tool__output' }, cleanOutput.slice(0, 16000)) : null,
      call.error ? h('div', { class: 'an-wb-tool__error' }, str(call.error)) : null,
      (call.actions || []).map((a) => h('button', {
        type: 'button', class: 'an-wb-tool__action', 'data-action': a.id,
        onClick: () => call2(p.onMessageAction, messageId, a.id),
      }, str(a.label) || a.id)),
    ]) : null,
  ])
}

/** 清理命令输出：去掉 ANSI 控制序列与行尾空白，保留原始终端文本 */
function cleanTerminalText(text: string): string {
  if (!text) return ''
  return text
    .replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** `call` 这个名字在本文件已被通用回调助手占用，这里单独一个别名避免遮蔽。 */
function call2(fn: unknown, ...args: unknown[]): void {
  call(fn, ...args)
}

/** 原版「N 个文件已更改」卡片：头/↗/文件行分别回传语义动作，壳不碰统计口径 */
function changesCard(message: ChatMessage, p: AgentChatParams): VNodeChild {
  const c = message.changes!
  const files = Array.isArray(c.files) ? c.files : []
  const head = h('div', {
    class: 'an-wb-msg__changes-head',
    role: 'button',
    tabindex: 0,
    'aria-expanded': c.expanded ? 'true' : 'false',
    onClick: () => call2(p.onMessageAction, message.id, 'toggle-changes'),
  }, [
    h('span', { class: 'an-wb-msg__changes-icon' }, [anWbIcon('file')]),
    h('span', { class: 'an-wb-msg__changes-title' }, [
      h('strong', {}, `${c.count} 个文件已更改`),
      h('span', { class: 'an-wb-msg__changes-diff' }, [anWbIcon('unfold')]),
    ]),
    h('span', { class: 'an-wb-msg__changes-summary' }, [
      typeof c.additions === 'number' ? h('span', { class: 'an-wb-msg__changes-add' }, `+${c.additions}`) : null,
      typeof c.deletions === 'number' ? h('span', { class: 'an-wb-msg__changes-del' }, `-${c.deletions}`) : null,
    ]),
    h('span', { class: 'an-wb-msg__changes-actions' }, [
      h('button', {
        type: 'button', class: 'an-wb-msg__changes-btn an-wb-msg__changes-btn--copy', title: '复制更改摘要', 'aria-label': '复制更改摘要',
        'data-change-action': 'copy-changes',
        onClick: (ev?: Event) => { ev?.stopPropagation(); call2(p.onMessageAction, message.id, 'copy-changes') },
      }, anWbIcon('copy')),
      h('span', { class: 'an-wb-msg__changes-divider', 'aria-hidden': 'true' }),
      h('button', {
        type: 'button', class: 'an-wb-msg__changes-btn an-wb-msg__changes-btn--open', title: '打开更改', 'aria-label': '打开更改',
        'data-change-action': 'open-changes',
        onClick: (ev?: Event) => { ev?.stopPropagation(); call2(p.onMessageAction, message.id, 'open-changes') },
      }, [anWbIcon('linkExternal')]),
    ]),
  ])
  return h('div', { class: 'an-wb-msg__changes' }, [
    head,
    c.expanded
      ? h('div', { class: 'an-wb-msg__changes-files' }, files.map((f) => h('button', {
          type: 'button', class: 'an-wb-msg__changes-file', 'data-change-path': str(f.path),
          title: str(f.path),
          onClick: () => call2(p.onMessageAction, message.id, `open-change:${str(f.path)}`),
        }, [anWbIcon('file'), h('span', {}, str(f.path))])))
      : null,
  ])
}

function chatMessage(message: ChatMessage, p: AgentChatParams): VNodeChild {
  const actions = (message.actions || []).map((a) => {
    const menu = Array.isArray(a.menu) ? a.menu : []
    const title = str(a.title) || str(a.label) || a.id
    if (!menu.length) {
      return h('button', {
        type: 'button',
        class: ['an-wb-msg__action', a.active ? 'is-active' : '', String(a.id).startsWith('plan-') ? 'is-pinned' : ''],
        title,
        'data-tip': title,
        'aria-label': title,
        'data-action': a.id,
        disabled: !!a.disabled,
        onClick: () => call2(p.onMessageAction, message.id, a.id),
      }, [anWbIcon(a.icon)])
    }
    return h('details', { class: 'an-wb-msg__more', 'data-msg-more': a.id, onToggle: onDetailsToggle }, [
      h('summary', {
        class: ['an-wb-msg__action', a.active ? 'is-active' : '', String(a.id).startsWith('plan-') ? 'is-pinned' : ''],
        title,
        'data-tip': title,
        'aria-label': title,
        'data-action': a.id,
      }, [anWbIcon(a.icon)]),
      h('div', { class: 'an-wb-msg__menu', role: 'menu' }, menu.map((item) => h('button', {
        type: 'button',
        class: 'an-wb-msg__menu-item',
        role: 'menuitem',
        'data-action': item.id,
        disabled: !!item.disabled,
        onClick: (ev: Event) => {
          ;(ev.currentTarget as HTMLElement | null)?.closest?.('details')?.removeAttribute('open')
          call2(p.onMessageAction, message.id, item.id)
        },
      }, [
        item.icon ? anWbIcon(item.icon) : null,
        h('span', { class: 'an-wb-msg__menu-label' }, str(item.label) || str(item.title) || item.id),
      ]))),
    ])
  })
  const consumptionValue = message.consumption?.value
  const consumption = typeof consumptionValue === 'number'
    ? h('span', { class: 'an-wb-msg__consumption' }, [
        h('span', { class: 'an-wb-msg__consumption-label' }, str(message.consumption?.label) || '消耗'),
        h('span', { class: 'an-wb-msg__consumption-icon' }, [anWbIcon('sparkle')]),
        h('span', { class: 'an-wb-msg__consumption-value' }, consumptionValue.toFixed(2)),
      ])
    : null
  const goalElapsed = typeof message.goalElapsed === 'number' && Number.isFinite(message.goalElapsed)
    ? formatGoalElapsed(message.goalElapsed)
    : ''
  const stats = goalElapsed || consumption
    ? h('span', { class: 'an-wb-msg__stats' }, [
        goalElapsed ? h('span', { class: 'an-wb-msg__elapsed', title: '目标耗时（本次会话累计）' }, `目标耗时${goalElapsed}`) : null,
        goalElapsed && consumption ? h('span', { class: 'an-wb-msg__stat-sep', 'aria-hidden': 'true' }) : null,
        consumption,
      ])
    : null
  const meta = message.meta
    ? h('span', { class: 'an-wb-msg__meta', 'data-meta-percent': typeof message.meta.percent === 'number' ? String(message.meta.percent) : undefined }, [
        anWbIcon('diff'),
        message.meta.label ? h('span', { class: 'an-wb-msg__meta-label' }, str(message.meta.label)) : null,
        h('span', { class: 'an-wb-msg__meta-sep', 'aria-hidden': 'true' }),
        typeof message.meta.percent === 'number'
          ? h('svg', {
              class: 'an-wb-msg__meta-ring', viewBox: '0 0 12 12', width: '12', height: '12', 'aria-hidden': 'true',
            }, [
              h('circle', { cx: '6', cy: '6', r: '4.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', opacity: '.25' }),
              h('circle', {
                cx: '6', cy: '6', r: '4.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5',
                'stroke-linecap': 'round', transform: 'rotate(-90 6 6)',
                'stroke-dasharray': `${(Math.max(0, Math.min(100, message.meta.percent)) / 100 * 28.27).toFixed(2)} 28.27`,
              }),
            ])
          : h('span', { class: 'an-wb-msg__meta-ring' }),
        typeof message.meta.percent === 'number' ? h('span', { class: 'an-wb-msg__meta-percent' }, `${message.meta.percent}%`) : null,
      ])
    : null
  if (message.role === 'user') {
    return h('article', { class: 'an-wb-msg an-wb-msg--user', 'data-message': message.id }, [
      (message.contexts || []).length
        ? h('div', { class: 'an-wb-msg__contexts' }, (message.contexts || []).map((c) => h('span', { class: 'an-wb-chip' }, `@ ${str(c.label)}`)))
        : null,
      h('div', { class: 'an-wb-msg__content' }, str(message.content)),
      actions.length || consumption || meta
        ? h('div', { class: 'an-wb-msg__footer' }, [actions, consumption, meta])
        : null,
    ])
  }
  const tools = Array.isArray(message.tools) ? message.tools : []
  const running = message.status === 'running'
  const hasBody = !!(str(message.content).trim() || tools.length || message.changes || message.error || message.thinking)
  if (!hasBody && message.status === 'stopped') {
    return message.turnStatus
      ? h('article', { class: 'an-wb-msg an-wb-msg--assistant an-wb-msg--empty', 'data-message': message.id }, [
          h('div', { class: 'an-wb-msg__empty-status' }, [
            anWbIcon('stop'),
            h('span', {}, str(message.turnStatus)),
          ]),
        ])
      : null
  }
  const stepsOpen = message.toolsOpen !== false
  const worked = typeof message.workedFor === 'number' && Number.isFinite(message.workedFor)
    ? formatWorkedSeconds(message.workedFor)
    : ''
  const toolList = tools.length
    ? h('div', { class: ['an-wb-msg__tools', running ? 'is-running' : ''] }, tools.map((t) => toolCard(t, message.id, p)))
    : null
  const steps = running
    ? (stepsOpen ? toolList : null)
    : (tools.length || worked)
      ? h('div', { class: 'an-wb-msg__worked-wrap' }, [
          h('div', { class: 'an-wb-msg__worked-row' }, [
            h('button', {
              type: 'button',
              class: 'an-wb-msg__worked',
              'data-action': 'toggle-tools',
              title: stepsOpen ? '收起执行明细' : '展开执行明细',
              'aria-expanded': stepsOpen ? 'true' : 'false',
              onClick: () => call2(p.onMessageAction, message.id, 'toggle-tools'),
            }, [
              h('span', { class: 'an-wb-msg__worked-label' }, worked ? `任务耗时 ${worked}` : (str(message.toolsSummary) || '执行明细')),
              anWbIcon(stepsOpen ? 'chevronUp' : 'chevronDown'),
            ]),
            h('span', { class: 'an-wb-msg__worked-line' }),
            message.turnStatus ? h('span', { class: ['an-wb-msg__turn-status', `is-${message.status || 'success'}`] }, [
              anWbIcon(message.status === 'error' ? 'error' : message.status === 'stopped' ? 'stop' : 'check'),
              h('span', {}, str(message.turnStatus)),
            ]) : null,
          ]),
          stepsOpen ? toolList : null,
        ])
      : null
  return h('article', { class: 'an-wb-msg an-wb-msg--assistant', 'data-message': message.id }, [
    message.thinking
      ? h('div', { class: 'an-wb-msg__thinking' }, [
          h('button', { type: 'button', onClick: () => call2(p.onMessageAction, message.id, message.thinkingOpen ? 'hide-thinking' : 'show-thinking') },
            message.thinkingOpen ? '收起思考过程' : '查看思考过程'),
          message.thinkingOpen ? h('pre', {}, str(message.thinking)) : null,
        ])
      : null,
    message.content && message.content.trim()
      ? h('div', { class: 'an-wb-md', innerHTML: renderMarkdownHtml(message.content) })
      : null,
    message.changes ? changesCard(message, p) : null,
    steps,
    running
      ? h('div', { class: 'an-wb-chat__task-tail' }, [
          h('span', { class: 'an-wb-chat__task-tail-label' }, str(message.progress?.label) || '思考中'),
        ])
      : null,
    message.error ? h('div', { class: 'an-wb-msg__error' }, str(message.error)) : null,
    actions.length || stats || meta || message.time
      ? h('div', { class: 'an-wb-msg__footer' }, [
          h('div', { class: 'an-wb-msg__actions' }, actions),
          stats,
          meta,
          message.time ? h('span', { class: 'an-wb-msg__time' }, str(message.time)) : null,
        ])
      : null,
  ])
}

/** 原版「已处理 Xs」耗时格式：秒/分秒，避免长任务只显示冷冰冰的大秒数 */
function formatWorkedSeconds(seconds: number): string {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`
}

/** 原版底部「目标耗时1h1m25s」紧凑格式 */
function formatGoalElapsed(seconds: number): string {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  if (hours > 0) return `${hours}h${minutes}m${rest}s`
  if (minutes > 0) return `${minutes}m${rest}s`
  return `${rest}s`
}

/* ── 右侧轮次导航（DSH TurnNavigator 1:1）：纯 DOM 驱动，滚轮/点击/悬停都不反写 Vue 状态 ── */
const RAIL_TURN_SPACING = 10
const RAIL_INSET = 6
const RAIL_REVEAL_PAD = 24
const railActiveIdx = new WeakMap<Element, number>()
const railPointerInside = new WeakMap<Element, boolean>()
const railPreviewIdx = new WeakMap<Element, number>()
const railCleanups = new WeakMap<Element, () => void>()

function cssEscapeValue(value: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(value) : value.replace(/["\\]/g, '\\$&')
}

function railChatRoot(el: Element | null): HTMLElement | null {
  return (el?.closest?.('.an-wb-chat') as HTMLElement | null) || null
}

function updateRailFade(scroller: HTMLElement | null): void {
  if (!scroller) return
  const top = scroller.scrollTop || 0
  const max = (scroller.scrollHeight || 0) - (scroller.clientHeight || 0)
  scroller.classList?.toggle?.('is-fade-top', top > 1)
  scroller.classList?.toggle?.('is-fade-bottom', top < max - 1)
}

function positionRailPreview(nav: HTMLElement, index: number): void {
  const preview = nav.querySelector?.('.an-wb-rail__preview') as HTMLElement | null
  const scroller = nav.querySelector?.('.an-wb-rail__scroller') as HTMLElement | null
  if (!preview || !scroller) return
  const center = RAIL_INSET + index * RAIL_TURN_SPACING - (scroller.scrollTop || 0)
  preview.style?.setProperty?.('--turn-preview-center', `${center}px`)
}

function showRailPreview(tick: HTMLElement, index: number, prompt: string, response: string): void {
  const nav = tick.closest?.('.an-wb-rail') as HTMLElement | null
  if (!nav) return
  const preview = nav.querySelector?.('.an-wb-rail__preview') as HTMLElement | null
  if (!preview) return
  const turn = tick.getAttribute?.('data-turn') || String(index + 1)
  const pEl = preview.querySelector?.('.an-wb-rail__preview-prompt') as HTMLElement | null
  const rEl = preview.querySelector?.('.an-wb-rail__preview-response') as HTMLElement | null
  if (pEl) pEl.textContent = prompt || `第 ${turn} 轮`
  if (rEl) {
    rEl.textContent = response
    if (response) rEl.removeAttribute?.('hidden')
    else rEl.setAttribute?.('hidden', '')
  }
  preview.removeAttribute?.('hidden')
  nav.querySelectorAll?.('.an-wb-rail__tick.is-preview').forEach((el) => el.classList.remove('is-preview'))
  tick.classList.add('is-preview')
  railPreviewIdx.set(nav, index)
  positionRailPreview(nav, index)
}

function hideRailPreview(nav: HTMLElement | null): void {
  if (!nav) return
  const preview = nav.querySelector?.('.an-wb-rail__preview') as HTMLElement | null
  preview?.setAttribute?.('hidden', '')
  nav.querySelectorAll?.('.an-wb-rail__tick.is-preview').forEach((el) => el.classList.remove('is-preview'))
  railPreviewIdx.delete(nav)
}

function jumpRailTurn(tick: HTMLElement): void {
  const root = railChatRoot(tick)
  const sc = root?.querySelector?.('.an-wb-chat__scroll') as HTMLElement | null
  const startId = tick.getAttribute?.('data-start-id') || ''
  if (!sc || !startId) return
  const row = sc.querySelector?.(`[data-message="${cssEscapeValue(startId)}"]`) as HTMLElement | null
  if (!row) return
  const scRect = sc.getBoundingClientRect?.()
  const rowRect = row.getBoundingClientRect?.()
  if (!scRect || !rowRect) return
  const top = (sc.scrollTop || 0) + rowRect.top - scRect.top - 8
  if (typeof sc.scrollTo === 'function') sc.scrollTo({ top, behavior: 'smooth' })
  else sc.scrollTop = top
}

function syncRailActive(root: HTMLElement | null): void {
  if (!root) return
  const sc = root.querySelector?.('.an-wb-chat__scroll') as HTMLElement | null
  const nav = root.querySelector?.('.an-wb-rail') as HTMLElement | null
  const ticks = nav ? (Array.from(nav.querySelectorAll?.('.an-wb-rail__tick') || []) as HTMLElement[]) : []
  if (!sc || !nav || !ticks.length) return
  const scRect = sc.getBoundingClientRect?.()
  if (!scRect) return
  const line = scRect.top + Math.min(96, scRect.height * 0.2)
  const rows = Array.from(sc.querySelectorAll?.('[data-message]') || []) as HTMLElement[]
  const order = rows.map((r) => r.getAttribute?.('data-message') || '')
  const atBottom = (sc.scrollTop || 0) + (sc.clientHeight || 0) >= (sc.scrollHeight || 0) - 8
  let activeIdx = 0
  if (atBottom) {
    activeIdx = ticks.length - 1
  } else {
    let lastRow = -1
    rows.forEach((r, i) => {
      const top = r.getBoundingClientRect?.().top ?? Infinity
      if (top <= line) lastRow = i
    })
    if (lastRow >= 0) {
      let found = -1
      ticks.forEach((t, i) => {
        const si = order.indexOf(t.getAttribute?.('data-start-id') || '')
        if (si >= 0 && si <= lastRow) found = i
      })
      activeIdx = found >= 0 ? found : 0
    }
  }
  ticks.forEach((t, i) => t.classList?.toggle?.('is-active', i === activeIdx))
  const scroller = nav.querySelector?.('.an-wb-rail__scroller') as HTMLElement | null
  updateRailFade(scroller)
  const prev = railActiveIdx.get(nav)
  railActiveIdx.set(nav, activeIdx)
  if (prev === activeIdx || railPointerInside.get(nav)) return
  if (!scroller || !(scroller.clientHeight > 0)) return
  const center = RAIL_INSET + activeIdx * RAIL_TURN_SPACING
  const viewTop = scroller.scrollTop || 0
  const viewHeight = scroller.clientHeight
  if (center >= viewTop + RAIL_REVEAL_PAD && center <= viewTop + viewHeight - RAIL_REVEAL_PAD) return
  const max = Math.max(0, (scroller.scrollHeight || 0) - viewHeight)
  const target = Math.max(0, Math.min(max, center - viewHeight / 2))
  if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ top: target, behavior: 'smooth' })
  else scroller.scrollTop = target
}

function attachRail(nav: HTMLElement): void {
  const root = railChatRoot(nav)
  const sc = root?.querySelector?.('.an-wb-chat__scroll') as HTMLElement | null
  const scroller = nav.querySelector?.('.an-wb-rail__scroller') as HTMLElement | null
  if (!root || !sc) return
  const onChatScroll = (): void => { syncRailActive(root) }
  const onRailScroll = (): void => {
    updateRailFade(scroller)
    const idx = railPreviewIdx.get(nav)
    if (typeof idx === 'number') positionRailPreview(nav, idx)
  }
  sc.addEventListener('scroll', onChatScroll, { passive: true })
  scroller?.addEventListener('scroll', onRailScroll, { passive: true })
  railCleanups.set(nav, () => {
    sc.removeEventListener('scroll', onChatScroll)
    scroller?.removeEventListener('scroll', onRailScroll)
  })
  updateRailFade(scroller)
  syncRailActive(root)
}

/* ── 对话滚动：首次打开/切换会话落到底部；用户上移时浮动「回到最新」箭头，点击回到底部 ── */
interface ChatScrollState {
  pinned: boolean
  lastKey: string
  lastCount: number
  lastText: string
  cleanup: () => void
}
const chatScrollStates = new WeakMap<Element, ChatScrollState>()

function chatScrollParts(root: Element | null): { sc: HTMLElement | null; btn: HTMLButtonElement | null } {
  return {
    sc: (root?.querySelector?.('.an-wb-chat__scroll') as HTMLElement | null) || null,
    btn: (root?.querySelector?.('.an-wb-chat__jump-bottom') as HTMLButtonElement | null) || null,
  }
}

function chatAtBottom(sc: HTMLElement): boolean {
  return (sc.scrollHeight || 0) - (sc.scrollTop || 0) - (sc.clientHeight || 0) <= 24
}

function updateChatJump(root: Element | null): void {
  const { sc, btn } = chatScrollParts(root)
  if (!sc) return
  const pinned = chatAtBottom(sc)
  if (btn) {
    btn.hidden = pinned
    btn.classList?.toggle?.('is-visible', !pinned)
  }
  root?.classList?.toggle?.('is-at-bottom', pinned)
}

/** 平滑/立即滚到底部（导出语义：点击回到最新、切换会话复位） */
function scrollChatToBottom(root: Element | null, smooth = true): void {
  const { sc } = chatScrollParts(root)
  if (!sc) return
  const state = chatScrollStates.get(root as Element)
  if (state) state.pinned = true
  const top = Math.max(0, (sc.scrollHeight || 0) - (sc.clientHeight || 0))
  const distance = Math.abs(top - (sc.scrollTop || 0))
  if (smooth && distance > 0 && distance <= 1200 && typeof sc.scrollTo === 'function') {
    try { sc.scrollTo({ top, behavior: 'smooth' }) } catch { sc.scrollTop = top }
  } else {
    sc.scrollTop = top
  }
  updateChatJump(root)
}

function chatSignature(sc: HTMLElement): { count: number; text: string } {
  const msgs = sc.querySelectorAll?.('.an-wb-msg') || []
  const last = msgs[msgs.length - 1] as HTMLElement | undefined
  return { count: msgs.length, text: last ? String(last.textContent || '').slice(-400) : '' }
}

/** 滚动事件入口：由滚动容器的 onScroll 直接回调（避免节点复用后监听丢失） */
function handleChatScroll(sc: HTMLElement | null): void {
  if (!sc) return
  const root = (sc.closest?.('.an-wb-chat') as HTMLElement | null) || null
  if (root) {
    const state = chatScrollStates.get(root)
    if (state) state.pinned = chatAtBottom(sc)
  }
  updateChatJump(root)
}

function attachChatScroll(root: HTMLElement, key: string): void {
  const { sc } = chatScrollParts(root)
  if (!sc) return
  const sig = chatSignature(sc)
  const state: ChatScrollState = { pinned: true, lastKey: key, lastCount: sig.count, lastText: sig.text, cleanup: () => {} }
  chatScrollStates.set(root, state)
  // 初帧：布局/字体/Markdown 渲染后再落底一次，保证打开对话直接停在最新消息
  const timers = [0, 50, 180].map((delay) => setTimeout(() => {
    if (!chatScrollStates.has(root)) return
    state.pinned = true
    scrollChatToBottom(root, false)
  }, delay))
  state.cleanup = () => {
    timers.forEach((timer) => clearTimeout(timer))
  }
}

function syncChatScroll(root: HTMLElement, key: string): void {
  if (!chatScrollStates.has(root)) { attachChatScroll(root, key); return }
  const state = chatScrollStates.get(root) as ChatScrollState
  const { sc } = chatScrollParts(root)
  if (!sc) return
  const sig = chatSignature(sc)
  const keyChanged = state.lastKey !== key
  const changed = state.lastCount !== sig.count || state.lastText !== sig.text
  state.lastKey = key
  state.lastCount = sig.count
  state.lastText = sig.text
  if (keyChanged) {
    state.pinned = true
    scrollChatToBottom(root, false)
    setTimeout(() => { if (chatScrollStates.get(root) === state) scrollChatToBottom(root, false) }, 60)
    return
  }
  if (changed && state.pinned) {
    scrollChatToBottom(root, false)
    setTimeout(() => {
      if (chatScrollStates.get(root) !== state) return
      if (state.pinned) scrollChatToBottom(root, false)
    }, 40)
    return
  }
  updateChatJump(root)
}

function detachChatScroll(root: HTMLElement): void {
  const state = chatScrollStates.get(root)
  if (state) {
    state.cleanup?.()
    chatScrollStates.delete(root)
  }
}

/** 把「每帧多次」的 vnode 更新合并成「每帧至多一次」滚动同步：
 *  原实现每次组件 patch 都读 scrollHeight/clientHeight 强制整棵对话 DOM 重排（131 气泡时单帧可触发上百次，CPU 占比过半）。
 *  同帧只保留最后一次 key，下一帧统一量一次。 */
const chatScrollQueued = new Map<Element, string>()
function scheduleChatScrollSync(root: HTMLElement, key: string): void {
  const queued = chatScrollQueued.has(root)
  chatScrollQueued.set(root, key)
  if (queued) return
  const run = (): void => {
    if (!chatScrollQueued.has(root)) return
    const latestKey = chatScrollQueued.get(root) as string
    chatScrollQueued.delete(root)
    if (!chatScrollStates.has(root)) return
    syncChatScroll(root, latestKey)
  }
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run)
  else setTimeout(run, 16)
}

/** 原版任务中心：目标 / 任务进度 / 修改的文件 + 全部确认 / 撤销 / 保留 */
function renderTaskHub(hub: AgentChatTaskHub | undefined): VNodeChild {
  if (!hub) return null
  const done = Math.max(0, Number(hub.done) || 0)
  const total = Math.max(0, Number(hub.total) || 0)
  const files = Array.isArray(hub.files) ? hub.files : []
  const tasks = Array.isArray(hub.tasks) ? hub.tasks : []
  const goal = str(hub.goal)
  const allDone = total <= 0 || done >= total
  const completed = !hub.running && allDone
  const review = completed && !!hub.reviewPending && files.length > 0
  const goalStatus = str(hub.goalStatus) || 'active'
  const availableTabs: Array<'tasks' | 'files' | 'goal'> = [
    ...(total > 0 ? ['tasks' as const] : []),
    ...(files.length > 0 || hub.reviewPending ? ['files' as const] : []),
    ...(goal ? ['goal' as const] : []),
  ]
  if (!availableTabs.length) return null
  const requested = hub.activeTab && availableTabs.includes(hub.activeTab) ? hub.activeTab : availableTabs[0]
  const activeTab = requested
  const expanded = hub.expanded === true
  const toggle = () => call(hub.onToggle)
  const fileTitle = str(hub.reviewCountLabel) || `${files.length} 个文件待审查`
  const taskTitle = completed
    ? (files.length ? (str(hub.reviewLabel) || '任务已完成，文件需要审查') : '任务已完成！')
    : total > 0 ? `${done}/${total} 个任务已完成` : '暂无任务'
  const goalTitle = goalStatus === 'paused' ? '目标已暂停' : goalStatus === 'complete' ? '目标已完成' : '进行中的目标'
  const tabTitle = (tab: 'tasks' | 'files' | 'goal') => tab === 'tasks'
    ? `任务进度 ${total ? `${done}/${total}` : ''}`.trim()
    : tab === 'files' ? `${files.length} 个文件需要审查` : '目标'
  const tabIcon = (tab: 'tasks' | 'files' | 'goal') => tab === 'tasks' ? 'list' : tab === 'files' ? 'diff' : 'target'
  const tabsBar = h('div', { class: 'an-wb-taskshub__tabs', role: 'tablist', 'aria-label': '任务中心页签' }, availableTabs.map((tab) => h('button', {
    type: 'button',
    role: 'tab',
    class: ['an-wb-taskshub__tab', activeTab === tab ? 'is-active' : ''],
    'aria-selected': activeTab === tab ? 'true' : 'false',
    'data-hub-tab': tab,
    title: tabTitle(tab),
    'data-tip': tabTitle(tab),
    'aria-label': tabTitle(tab),
    onClick: () => call2(hub.onTab, tab),
  }, [anWbIcon(tabIcon(tab))])))

  const providerActions: VNodeChild[] = []
  if (activeTab === 'files') {
    providerActions.push(
      h('button', {
        type: 'button', class: 'an-wb-taskshub__discard', disabled: !!hub.busy,
        title: str(hub.discardLabel) || '全部撤销', 'data-tip': str(hub.discardLabel) || '全部撤销',
        onClick: () => call(hub.onDiscard),
      }, str(hub.discardLabel) || '全部撤销'),
      h('button', {
        type: 'button', class: 'an-wb-taskshub__keep', disabled: !!hub.busy,
        title: str(hub.keepLabel) || '全部保留', 'data-tip': str(hub.keepLabel) || '全部保留',
        onClick: () => call(hub.onKeep),
      }, str(hub.keepLabel) || '全部保留'),
    )
  } else if (activeTab === 'tasks') {
    if (hub.onConfirm && !hub.running && !allDone) {
      providerActions.push(h('button', {
        type: 'button', class: 'an-wb-chat__taskshub-confirm',
        title: str(hub.confirmLabel) || '全部确认',
        'data-tip': str(hub.confirmLabel) || '全部确认',
        'aria-label': str(hub.confirmLabel) || '全部确认',
        'data-taskhub-confirm': '',
        onClick: () => call(hub.onConfirm),
      }, [anWbIcon('check')]))
    }
  } else if (activeTab === 'goal') {
    if (hub.onEditGoal) providerActions.push(h('button', { type: 'button', class: 'an-wb-taskshub__goal-btn', title: '编辑目标', 'data-tip': '编辑目标', 'aria-label': '编辑目标', 'data-hub-goal-action': 'edit', onClick: () => call(hub.onEditGoal) }, [anWbIcon('edit')]))
    if (hub.onPauseGoal) providerActions.push(h('button', { type: 'button', class: 'an-wb-taskshub__goal-btn', title: goalStatus === 'paused' ? '重新开始目标' : '暂停目标', 'data-tip': goalStatus === 'paused' ? '重新开始目标' : '暂停目标', 'aria-label': goalStatus === 'paused' ? '重新开始目标' : '暂停目标', 'data-hub-goal-action': 'pause', onClick: () => call(hub.onPauseGoal) }, [anWbIcon(goalStatus === 'paused' ? 'play' : 'stop')]))
    if (hub.onDeleteGoal) providerActions.push(h('button', { type: 'button', class: 'an-wb-taskshub__goal-btn', title: '删除目标', 'data-tip': '删除目标', 'aria-label': '删除目标', 'data-hub-goal-action': 'delete', onClick: () => call(hub.onDeleteGoal) }, [anWbIcon('trash')]))
  }

  const titleText = activeTab === 'tasks' && completed && files.length
    ? [h('span', {}, '任务已完成，'), h('span', { class: 'an-wb-taskshub__link' }, '文件需要审查')]
    : [h('span', {}, activeTab === 'files' ? fileTitle : activeTab === 'tasks' ? taskTitle : goalTitle)]
  const providerTitle = h('button', {
    type: 'button',
    class: ['an-wb-chat__taskshub-title', completed && activeTab === 'tasks' ? 'is-completed' : ''],
    title: expanded ? '收起任务详情' : '展开任务详情',
    'aria-expanded': expanded ? 'true' : 'false',
    'data-taskhub-title': '',
    onClick: () => {
      if (activeTab === 'tasks' && review && !expanded) call2(hub.onTab, 'files')
      else toggle()
    },
  }, [
    ...titleText,
    h('span', { class: 'an-wb-chat__taskshub-chevron' }, [anWbIcon(expanded ? 'chevronUp' : 'chevronDown')]),
  ])

  const panel = expanded
    ? h('div', { class: 'an-wb-taskshub__panel' }, [
        h('div', { class: 'an-wb-taskshub__body' }, activeTab === 'goal'
          ? h('div', { class: 'an-wb-taskshub__goal', 'data-hub-content': 'goal' }, goal || '暂无目标')
          : activeTab === 'files'
            ? h('div', { class: 'an-wb-taskshub__files', 'data-hub-content': 'files' }, files.length
              ? files.map((file) => h('button', {
                  type: 'button',
                  class: 'an-wb-taskshub__file',
                  'data-hub-file': file.id,
                  title: file.path,
                  onClick: () => call2(hub.onOpenFile, file.id),
                }, [anWbIcon('file'), h('span', { class: 'an-wb-taskshub__file-path' }, str(file.path))]))
              : h('div', { class: 'an-wb-taskshub__empty' }, '暂无修改的文件'))
            : h('div', { class: 'an-wb-taskshub__tasks', 'data-hub-content': 'tasks' }, tasks.length
              ? tasks.map((task) => h('div', {
                  class: ['an-wb-taskshub__task', task.done ? 'is-done' : '', task.active ? 'is-active' : ''],
                  'data-hub-task': task.id,
                }, [
                  h('span', { class: 'an-wb-taskshub__task-state' }, anWbIcon(task.done ? 'check' : task.active ? 'history' : 'list')),
                  h('span', { class: 'an-wb-taskshub__task-text' }, str(task.text)),
                ]))
              : h('div', { class: 'an-wb-taskshub__empty' }, '暂无任务')),
        ),
      ])
    : null
  return h('div', { class: ['an-wb-chat__taskshub', expanded ? 'is-expanded' : '', `is-tab-${activeTab}`], 'data-hub-active': activeTab }, [
    h('div', { class: 'an-wb-chat__taskshub-bar' }, [
      tabsBar,
      h('div', { class: 'an-wb-chat__taskshub-provider' }, [
        providerTitle,
        activeTab === 'goal' && goal
          ? h('div', { class: 'an-wb-chat__taskshub-goal-desc', title: goal }, goal)
          : null,
      ]),
      h('span', { class: 'an-wb__spacer' }),
      providerActions.length ? h('div', { class: 'an-wb-chat__taskshub-actions' }, providerActions) : null,
    ]),
    panel,
  ])
}

function renderAgentChat(params: AgentChatParams): VNodeChild {
  const p = params || ({} as AgentChatParams)
  const state = normalizeWorkbenchState(p.state)
  const messages = Array.isArray(p.messages) ? p.messages : []
  const welcome = p.welcome
  const composer = p.composer || {}
  const azResolved = (composer as { elements?: { elements?: unknown } }).elements
  const azElements = azResolved && typeof azResolved === 'object' ? azResolved.elements : undefined
  const partOffsets = (composer as { partOffsets?: unknown }).partOffsets ?? (p as { partOffsets?: unknown }).partOffsets
  const az = (id: string): Record<string, unknown> => azElProps(azElements, id, (composer as { previewParts?: unknown }).previewParts === true, partOffsets)
  const azMenu = (base: string): { az?: Record<string, unknown>; azBase?: string } => {
    const keys = [base, `${base}.item`, `${base}.sub`, `${base}.group`]
    if (!keys.some((id) => Object.keys(az(id)).length)) return {}
    return { az: az(base), azBase: base }
  }
  const contexts = Array.isArray(composer.contexts) ? composer.contexts : []
  const timeline = Array.isArray(p.timeline) ? p.timeline : []
  const send = composer.send || {}
  const sendHidden = composer.send?.hidden === true
  const autoApprove = composer.autoApprove && composer.autoApprove.hidden !== true ? composer.autoApprove : undefined
  const agent = composer.agent && composer.agent.hidden !== true ? composer.agent : undefined
  const model = composer.model && composer.model.hidden !== true ? composer.model : undefined
  const microphone = composer.microphone && composer.microphone.hidden !== true ? composer.microphone : undefined
  const plusItems = Array.isArray(composer.menu) ? composer.menu : []
  const approveMenu = autoApprove?.menu
  const approveItems = Array.isArray(approveMenu) ? approveMenu : []
  const agentMenu = agent?.menu
  const agentItems = Array.isArray(agentMenu) ? agentMenu : []
  const modelMenu = model?.menu
  const modelItems = Array.isArray(modelMenu) ? modelMenu : []
  // 控件编排布局（node.data.controlLayout 经 boards 透传）：存在时真实 composer 按布局与控件 props 渲染；
  // 缺席时保持原渲染路径逐字节不变（老工作流零变化）。
  const controlLayout = resolveComposerControlLayout((composer as { controlLayout?: unknown }).controlLayout)
  const ctlAutoMenu = composerControlMenu(controlLayout, 'auto')
  const ctlModelMenu = composerControlMenu(controlLayout, 'model')
  const effectiveAutoApprove = ctlAutoMenu && autoApprove ? { ...autoApprove, label: ctlAutoMenu.selected || autoApprove.label } : autoApprove
  const effectiveModel = ctlModelMenu && model ? { ...model, label: ctlModelMenu.selected || model.label } : model
  const effectiveApproveItems = ctlAutoMenu ? ctlAutoMenu.items : approveItems
  const effectiveModelItems = ctlModelMenu ? ctlModelMenu.items : modelItems
  const onControlMenuSelect = (composer as { onControlMenuSelect?: (kind: 'auto' | 'model', label: string) => void }).onControlMenuSelect
  const selectAutoMenuItem = (id: string) => {
    if (ctlAutoMenu) {
      const hit = ctlAutoMenu.items.find((it) => it.id === id)
      if (hit) { call2(onControlMenuSelect, 'auto', hit.label); return }
    }
    call(autoApprove?.onMenuSelect, id)
  }
  const selectModelMenuItem = (id: string) => {
    if (ctlModelMenu) {
      const hit = ctlModelMenu.items.find((it) => it.id === id)
      if (hit) { call2(onControlMenuSelect, 'model', hit.label); return }
    }
    call(model?.onMenuSelect, id)
  }
  const composerMenuPanels = [
    plusItems.length ? composerMenuPanel({ menuKey: 'plus', items: plusItems, onMenuSelect: composer.onMenuSelect, ...azMenu('menu.tools') }) : null,
    effectiveApproveItems.length
      ? composerMenuPanel({
          menuKey: 'approve', items: effectiveApproveItems, onMenuSelect: ctlAutoMenu ? selectAutoMenuItem : autoApprove?.onMenuSelect,
          menuTitle: str(autoApprove?.menuTitle),
          menuMoreLabel: str(autoApprove?.menuMoreLabel),
          onMenuMore: autoApprove?.onMenuMore,
          ...azMenu('menu.auto'),
        })
      : null,
    agentItems.length ? composerMenuPanel({ menuKey: 'agent', items: agentItems, onMenuSelect: agent?.onMenuSelect, ...azMenu('menu.agent') }) : null,
    effectiveModelItems.length ? modelMenuPanel({ menu: effectiveModelItems, onMenuSelect: ctlModelMenu ? selectModelMenuItem : model?.onMenuSelect, ...azMenu('menu.model') }) : null,
  ].filter(Boolean)
  const renderSlashParams = (params: any[] | undefined, onInput?: (name: string, value: string) => void): VNodeChild => {
    if (!Array.isArray(params) || !params.length) return null
    return h('div', { class: 'an-wb-slashpop__params' }, [
      h('div', { class: 'an-wb-slashpop__params-title' }, '参数'),
      ...params.map((param) => h('label', { class: 'an-wb-slashpop__field', 'data-slash-param': str(param.name) }, [
        h('span', { class: 'an-wb-slashpop__field-label' }, [
          str(param.label) || str(param.name),
          param.required ? h('em', { class: 'an-wb-slashpop__required' }, '*') : null,
        ]),
        h('input', {
          type: 'text',
          class: 'an-wb-slashpop__input',
          value: str(param.value ?? ''),
          placeholder: str(param.placeholder) || '',
          'data-slash-param-input': str(param.name),
          onInput: (ev: Event) => call2(onInput, str(param.name), (ev.target as HTMLInputElement | null)?.value ?? ''),
        }),
        param.description ? h('small', { class: 'an-wb-slashpop__field-desc' }, str(param.description)) : null,
      ])),
    ])
  }
  const mentionNodes: VNodeChild[] = []
  const slash = composer.slash
  if (slash && slash.command) {
    const slashLabel = str(slash.label) || `/${slash.command}`
    const slashDoc = str(slash.documentation) || str(slash.description)
    mentionNodes.push(h('div', { class: 'an-wb-chat__skill-row an-wb-chat__slash-row' }, [
      h('details', {
        class: 'an-wb-chat__skill an-wb-chat__slash',
        'data-composer-slash': slash.command,
        onKeydown: (ev: KeyboardEvent) => {
          if (ev?.key === 'Escape') (ev.currentTarget as HTMLElement | null)?.removeAttribute?.('open')
        },
      }, [
        h('summary', {
          class: 'an-wb-chat__skill-chip an-wb-slash-chip',
          title: str(slash.title) || `当前命令：${slashLabel}`,
        }, [anWbIcon(slash.icon || 'slash'), h('span', {}, slashLabel)]),
        h('div', { class: 'an-wb-chat__skill-pop an-wb-slashpop', role: 'dialog', 'aria-label': `命令 ${slashLabel} 说明与参数` }, [
          h('div', { class: 'an-wb-chat__skill-pop-head an-wb-slashpop__head' }, [
            h('strong', {}, slashLabel),
            h('span', { class: 'an-wb-slashpop__hints' }, [
              h('kbd', {}, '↑↓'), h('span', {}, '切换'), h('kbd', {}, 'ESC'), h('span', {}, '关闭'),
            ]),
            h('button', {
              type: 'button', class: 'an-wb-slashpop__close', title: '关闭', 'aria-label': '关闭',
              'data-slash-close': '',
              onClick: (ev?: Event) => {
                ev?.stopPropagation?.()
                ;(ev?.currentTarget as HTMLElement | null)?.closest?.('details')?.removeAttribute?.('open')
              },
            }, [anWbIcon('close')]),
          ]),
          slashDoc ? h('div', { class: 'an-wb-chat__skill-doc an-wb-slashpop__doc' }, slashDoc) : null,
          slash.warning ? h('div', { class: 'an-wb-slashpop__warning' }, slash.warning) : null,
          renderSlashParams(slash.parameters, slash.onParamInput),
        ]),
      ]),
      slash.onRemove
        ? h('button', {
            type: 'button', class: 'an-wb-chat__skill-remove an-wb-slash-remove',
            title: '清除当前命令', 'aria-label': '清除当前命令',
            onClick: () => call(composer.slash?.onRemove),
          }, [anWbIcon('close')])
        : null,
    ]))
  }
  const skill = composer.skill
  if (skill && skill.name) {
    const skillDoc = str(skill.documentation) || str(skill.description) || '该技能暂无额外说明'
    mentionNodes.push(h('div', { class: 'an-wb-chat__skill-row' }, [
      h('details', {
        class: 'an-wb-chat__skill',
        'data-composer-skill': skill.name,
        onKeydown: (ev: KeyboardEvent) => {
          if (ev?.key === 'Escape') (ev.currentTarget as HTMLElement | null)?.removeAttribute?.('open')
        },
      }, [
        h('summary', {
          class: 'an-wb-chat__skill-chip',
          title: str(skill.title) || `当前技能：${skill.name}`,
        }, [anWbIcon('skill'), h('span', {}, str(skill.name))]),
        h('div', { class: 'an-wb-chat__skill-pop an-wb-slashpop', role: 'dialog', 'aria-label': `技能 ${skill.name} 说明与参数` }, [
          h('div', { class: 'an-wb-chat__skill-pop-head an-wb-slashpop__head' }, [
            h('strong', {}, `/${str(skill.name)}`),
            h('span', { class: 'an-wb-slashpop__hints' }, [
              h('kbd', {}, '↑↓'), h('span', {}, '切换'), h('kbd', {}, 'ESC'), h('span', {}, '关闭'),
            ]),
            h('button', {
              type: 'button', class: 'an-wb-slashpop__close', title: '关闭', 'aria-label': '关闭',
              'data-slash-close': '',
              onClick: (ev?: Event) => {
                ev?.stopPropagation?.()
                ;(ev?.currentTarget as HTMLElement | null)?.closest?.('details')?.removeAttribute?.('open')
              },
            }, [anWbIcon('close')]),
          ]),
          h('div', { class: 'an-wb-chat__skill-doc an-wb-slashpop__doc' }, skillDoc),
          renderSlashParams(skill.parameters, skill.onParamInput),
        ]),
      ]),
      skill.onRemove
        ? h('button', {
            type: 'button', class: 'an-wb-chat__skill-remove',
            title: '清除当前技能', 'aria-label': '清除当前技能',
            onClick: () => call(composer.skill?.onRemove),
          }, [anWbIcon('close')])
        : null,
    ]))
  }
  const suggestionNodes: VNodeChild[] = []
  const suggestions = Array.isArray(composer.suggestions) ? composer.suggestions : []
  let lastGroup = ''
  for (const s of suggestions) {
    const label = str(s.groupLabel)
    if (label && label !== lastGroup) {
      lastGroup = label
      suggestionNodes.push(h('div', { class: 'an-wb-chat__suggestion-group', role: 'presentation' }, label))
    }
    suggestionNodes.push(h('button', {
      type: 'button',
      role: 'option',
      class: ['an-wb-chat__suggestion', s.active ? 'is-active' : '', s.footer ? 'is-footer' : '', s.group ? `is-group-${s.group}` : ''],
      'aria-selected': s.active ? 'true' : 'false',
      'data-composer-suggestion': s.id,
      title: str(s.description) || str(s.label),
      onMousedown: (ev?: Event) => ev?.preventDefault?.(),
      onClick: () => call(composer.onSuggestionSelect, s.id),
    }, [
      s.icon ? h('span', { class: 'an-wb-chat__suggestion-icon' }, [anWbIcon(s.icon)]) : null,
      h('span', { class: 'an-wb-chat__suggestion-main' }, [
        h('span', { class: 'an-wb-chat__suggestion-label' }, str(s.label)),
        str(s.description) ? h('span', { class: 'an-wb-chat__suggestion-desc' }, str(s.description)) : null,
      ]),
      s.badge ? h('span', { class: 'an-wb-chat__suggestion-badge' }, str(s.badge)) : null,
    ]))
  }
  const renderComposerInput = (opts: { placeholder: string; rows: number }): VNodeChild => h('textarea', {
    class: 'an-wb-chat__input',
    'data-az-region': 'composerInput',
    ...az('composer.input'),
    rows: opts.rows,
    value: str(composer.value),
    placeholder: opts.placeholder,
    disabled: !!composer.disabled,
    'aria-label': '聊天输入',
    onInput: (ev: Event) => call(composer.onInput, (ev.target as HTMLTextAreaElement | null)?.value ?? ''),
    onKeydown: (ev: KeyboardEvent) => {
      if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); call(send.onSend) }
    },
  })
  const buildComposerToolNodes = (): Record<string, VNodeChild> => {
    // 原版底行次序：＋最左 → 自动审批 → Agent → 弹性空隙 → 模型 → 麦克风 → 发送（四个菜单触发器由单一控制器互斥打开）
    const plusNode: VNodeChild = plusItems.length
      ? composerToolButton({ menuKey: 'plus', marker: 'data-composer-more', icon: 'plus', title: '更多', az: az('composer.btn.tools') })
      : (composer.onMore
          ? composerToolButton({ marker: 'data-composer-more', icon: 'plus', title: '更多', onClick: () => call(composer.onMore), az: az('composer.btn.tools') })
          : null)
    const approveNode: VNodeChild = effectiveAutoApprove
      ? (effectiveApproveItems.length
          ? composerToolButton({
              menuKey: 'approve', marker: 'data-composer-approve',
              icon: str(effectiveAutoApprove.icon) || 'shield', iconAfter: str(effectiveAutoApprove.iconAfter) || 'chevronDown',
              label: str(effectiveAutoApprove.label) || '自动审批', active: !!effectiveAutoApprove.active,
              az: az('composer.btn.auto'),
            })
          : composerToolButton({
              marker: 'data-composer-approve',
              icon: str(effectiveAutoApprove.icon) || 'shield', iconAfter: str(effectiveAutoApprove.iconAfter) || 'chevronDown',
              label: str(effectiveAutoApprove.label) || '自动审批', active: !!effectiveAutoApprove.active,
              onClick: () => effectiveAutoApprove?.onToggle?.(),
              az: az('composer.btn.auto'),
            }))
      : null
    const agentNode: VNodeChild = agent
      ? (agentItems.length
          ? composerToolButton({ menuKey: 'agent', marker: 'data-composer-agent', icon: 'robot', iconAfter: str(agent.iconAfter) || 'chevronDown', label: str(agent.label), az: az('composer.btn.agent') })
          : composerToolButton({ marker: 'data-composer-agent', icon: 'robot', iconAfter: str(agent.iconAfter) || 'chevronDown', label: str(agent.label), onClick: () => agent?.onSelect?.(), az: az('composer.btn.agent') }))
      : null
    const modelNode: VNodeChild = effectiveModel
      ? (effectiveModelItems.length
          ? composerToolButton({ menuKey: 'model', marker: 'data-composer-model', icon: str(effectiveModel.icon) || 'cpu', iconAfter: 'chevronDown', label: str(effectiveModel.label), az: az('composer.btn.model') })
          : composerToolButton({ marker: 'data-composer-model', icon: str(effectiveModel.icon) || 'cpu', iconAfter: 'chevronDown', label: str(effectiveModel.label), onClick: () => effectiveModel?.onSelect?.(), az: az('composer.btn.model') }))
      : null
    // 原版无独立回形针按钮：包已不再传 onAttach，兼容保留但不占据底行顺序
    const micNode: VNodeChild = microphone
      ? h('button', { type: 'button', class: 'an-wb-chat__tool', 'data-composer-mic': '', ...az('composer.btn.mic'), title: str(microphone.title) || '语音输入', 'aria-label': '语音输入', onClick: () => call(microphone?.onClick) }, anWbIcon(microphone.icon || 'mic'))
      : null
    const sendNode: VNodeChild = sendHidden
      ? null
      : h('button', {
          type: 'button',
          class: ['an-wb-chat__send', str(composer.value) ? 'is-filled' : '', send.running ? 'is-stop' : ''],
          ...az('composer.btn.send'),
          disabled: !!send.disabled,
          title: send.running ? (str(send.label) || '停止') : (str(send.label) || '发送'),
          'aria-label': send.running ? (str(send.label) || '停止') : (str(send.label) || '发送'),
          onClick: () => call(send.onSend),
        }, send.running
          ? (anWbIcon('stop'))
          : (anWbIcon('arrowUp')))
    return { plus: plusNode, autoApprove: approveNode, agent: agentNode, model: modelNode, microphone: micNode, send: sendNode }
  }
  const controlZonesNode = controlLayout
    ? renderComposerControlZones(controlLayout, {
        toolNodes: buildComposerToolNodes(),
        renderInput: (opts) => renderComposerInput({ placeholder: opts.placeholder, rows: opts.rows }),
        icon: (name) => anWbIcon(name),
      })
    : null
  const behavior = behaviorPanelInjection(p as unknown as Record<string, unknown>)
  return h('div', {
    class: ['an-wb', 'an-wb-chat', `an-wb--${state}`],
    'data-panel': 'workbench.agentChat',
    'data-az-region': 'conversation',
    ...partAttrs(p),
    ...behavior.attrs,
    'data-scroll-key': str(p.scrollKey),
    onVnodeMounted: (vn: { el?: unknown }) => {
      const el = vn?.el as HTMLElement | null
      if (el) attachChatScroll(el, str(p.scrollKey))
    },
    onVnodeUpdated: (vn: { el?: unknown }) => {
      const el = vn?.el as HTMLElement | null
      if (el) scheduleChatScrollSync(el, str(p.scrollKey))
    },
    onVnodeBeforeUnmount: (vn: { el?: unknown }) => {
      const el = vn?.el as HTMLElement | null
      if (el) detachChatScroll(el)
    },
  }, [
    behavior.styleNode,
    h('header', { class: 'an-wb__head an-wb-chat__head' }, [
      str(partBrand(p)) ? h('strong', { class: 'an-wb-chat__logo' }, str(partBrand(p))) : null,
      // 原版：标题为空时只留蓝色 logo，不回退「新任务」占位文案
      str(p.title) && str(p.title) !== str(partBrand(p)) ? h('span', { class: 'an-wb-chat__title', title: str(p.subtitle) || str(p.title) }, str(p.title)) : null,
      p.badge ? h('span', { class: 'an-wb-chat__badge' }, str(p.badge)) : null,
      partTabs(p.tabs, p.activeTab, p.onTab, partOffsets),
      h('span', { class: 'an-wb__spacer' }),
      headerTools(p.headerActions, 'icons', p.onHeaderAction),
      headerTools(p.headerMenu, 'more', p.onHeaderAction),
    ]),
    h('div', { class: 'an-wb-chat__scroll-wrap' }, [
    h('div', {
      class: 'an-wb-chat__scroll',
      onScroll: (event: Event) => { handleChatScroll((event?.currentTarget as HTMLElement | null) || null) },
    }, [
      state === 'loading' || state === 'error'
        ? stateBlock(state, str(p.error), str(p.loadingText), undefined)
        : messages.length
          ? h('div', { class: 'an-wb-chat__messages' }, messages.map((m) => chatMessage(m, p)))
          : (welcome && p.parts?.welcome !== 'none')
            ? h('div', { class: 'an-wb-chat__welcome', 'data-az-region': 'startPage', 'data-az-el': 'conversation.welcome', ...partOffsetStyle(partOffsets, 'conversation.welcome') }, [
                welcome.eyebrow ? h('div', { class: 'an-wb-chat__eyebrow' }, [anWbIcon('sparkle'), str(welcome.eyebrow)]) : null,
                h('h1', {}, str(welcome.title)),
                welcome.description ? h('p', {}, str(welcome.description)) : null,
                (welcome.suggestions || []).length
                  ? h('div', { class: 'an-wb-chat__suggestions' }, (welcome.suggestions || []).map((s) => h('button', {
                      type: 'button', class: 'an-wb-chat__suggestion', 'data-suggestion': s.id, 'data-az-el': 'conversation.suggestion',
                      ...partOffsetStyle(partOffsets, 'conversation.suggestion'),
                      onClick: () => call2(p.onSuggestion, s.id, s.title),
                    }, [h('strong', {}, str(s.title)), s.detail ? h('small', {}, str(s.detail)) : null])))
                  : null,
              ])
            : (p.parts?.welcome === 'none'
                ? (str(p.emptyText) ? h('div', { class: 'an-wb-state an-wb-state--empty' }, str(p.emptyText)) : null)
                : h('div', { class: 'an-wb-state an-wb-state--empty' }, str(p.emptyText) || '暂无消息')),
      (p.followups || []).length
        ? h('div', { class: 'an-wb-chat__followups' }, (p.followups || []).map((s) => h('div', {
            class: 'an-wb-chat__followup',
            'data-suggestion': s.id,
            role: 'button',
            tabindex: '0',
            title: str(s.title),
            onClick: () => call2(p.onSuggestion, s.id, s.title),
            onKeydown: (ev?: KeyboardEvent) => {
              if (ev && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); call2(p.onSuggestion, s.id, s.title) }
            },
          }, [
            h('span', { class: 'an-wb-chat__followup-text' }, str(s.title)),
            h('span', { class: 'an-wb-chat__followup-actions' }, [
              h('button', {
                type: 'button',
                class: 'an-wb-followup-btn an-wb-followup-btn--send',
                title: '发送',
                'data-tip': '发送',
                'aria-label': '发送',
                'data-followup-action': 'send',
                onClick: (ev?: Event) => { ev?.stopPropagation(); call2(p.onSuggestion, s.id, s.title) },
              }, [anWbIcon('arrowRight')]),
              h('button', {
                type: 'button',
                class: 'an-wb-followup-btn an-wb-followup-btn--add',
                title: '添加到对话',
                'data-tip': '添加到对话',
                'aria-label': '添加到对话',
                'data-followup-action': 'add-to-chat',
                onClick: (ev?: Event) => { ev?.stopPropagation(); call2(p.onFollowupAddToChat, s.id, s.title) },
              }, [anWbIcon('commentAdd')]),
            ]),
          ])))
        : null,
    ]),
    h('button', {
      type: 'button',
      class: 'an-wb-chat__jump-bottom',
      title: '跳转至底部',
      'data-tip': '跳转至底部',
      'aria-label': '跳转至底部',
      'data-jump-bottom': '',
      hidden: true,
      onClick: (ev?: Event) => {
        const root = (ev as Event | undefined)?.currentTarget as HTMLElement | null
        scrollChatToBottom(root?.closest?.('.an-wb-chat') || null, true)
      },
    }, [anWbIcon('arrowUp', 16, 'an-wb-chat__jump-icon')]),
    ]),
    timeline.length >= 2
      ? h('nav', {
          class: 'an-wb-rail',
          'aria-label': '对话轮次导航',
          onVnodeMounted: (vn: { el?: unknown }) => {
            const el = vn?.el as HTMLElement | null
            if (el) attachRail(el)
          },
          onVnodeUpdated: (vn: { el?: unknown }) => {
            const el = vn?.el as HTMLElement | null
            if (el) syncRailActive(railChatRoot(el))
          },
          onVnodeBeforeUnmount: (vn: { el?: unknown }) => {
            const el = vn?.el as HTMLElement | null
            if (!el) return
            railCleanups.get(el)?.()
            railCleanups.delete(el)
            railActiveIdx.delete(el)
            railPointerInside.delete(el)
            railPreviewIdx.delete(el)
          },
          onPointerenter: (ev?: Event) => {
            const el = (ev as Event | undefined)?.currentTarget as HTMLElement | null
            if (el) railPointerInside.set(el, true)
          },
          onPointerleave: (ev?: Event) => {
            const el = (ev as Event | undefined)?.currentTarget as HTMLElement | null
            if (!el) return
            railPointerInside.set(el, false)
            hideRailPreview(el)
          },
          onFocusout: (ev?: Event) => {
            const el = (ev as Event | undefined)?.currentTarget as HTMLElement | null
            if (el) hideRailPreview(el)
          },
        }, [
          h('div', { class: 'an-wb-rail__scroller' }, [
            h('div', { class: 'an-wb-rail__marks' }, timeline.map((t, i) => {
              const turn = typeof t.turn === 'number' && Number.isFinite(t.turn) ? t.turn : i + 1
              return h('button', {
                type: 'button',
                class: ['an-wb-rail__tick', t.loaded === false ? 'is-unloaded' : ''],
                'data-turn': str(turn),
                'data-start-id': str(t.startId),
                'aria-label': `跳转到第 ${turn} 轮`,
                onClick: (ev?: Event) => {
                  const btn = (ev as Event | undefined)?.currentTarget as HTMLElement | null
                  if (btn) jumpRailTurn(btn)
                },
                onPointermove: (ev?: Event) => {
                  const btn = (ev as Event | undefined)?.currentTarget as HTMLElement | null
                  if (btn) showRailPreview(btn, i, str(t.prompt), str(t.response))
                },
                onFocus: (ev?: Event) => {
                  const btn = (ev as Event | undefined)?.currentTarget as HTMLElement | null
                  if (btn) showRailPreview(btn, i, str(t.prompt), str(t.response))
                },
              })
            })),
          ]),
          h('div', { class: 'an-wb-rail__preview', role: 'tooltip', hidden: true }, [
            h('div', { class: 'an-wb-rail__preview-prompt' }),
            h('div', { class: 'an-wb-rail__preview-response' }),
          ]),
        ])
      : null,
    renderTaskHub(p.taskHub),
    p.rules && (p.rules.chips || []).length
      ? h('div', { class: 'an-wb-chat__rules', title: '项目规则会自动加入系统提示' }, [
          h('span', { class: 'an-wb-chat__rules-label' }, str(p.rules.label) || '参考内容'),
          (p.rules.chips || []).map((c) => h('span', { class: 'an-wb-chip', title: str(c.title) }, str(c.label))),
        ])
      : null,
    p.ideShortcuts?.length
      ? h('div', { class: 'an-wb-ide-shortcuts', 'data-wb-ide-shortcuts': '' }, p.ideShortcuts.map((s) => h('div', { class: 'an-wb-ide-shortcuts__row' }, [
          h('span', { class: 'an-wb-ide-shortcuts__label' }, str(s.label)),
          s.shortcut ? h('span', { class: 'an-wb-ide-shortcuts__key' }, str(s.shortcut)) : null,
          s.description ? h('span', { class: 'an-wb-ide-shortcuts__desc' }, str(s.description)) : null,
        ])))
      : null,
    p.composer
      ? h('div', { class: 'an-wb-chat__composer', 'data-az-region': 'composer', ...az('composer.frame') }, [
      composer.enhance
        ? h('button', {
            type: 'button', class: 'an-wb-chat__enhance', title: str(composer.enhance.title) || '优化输入',
            'aria-label': str(composer.enhance.title) || '优化输入', 'data-composer-enhance': '',
            onClick: () => call(composer.enhance?.onClick),
          }, anWbIcon('sparkle'))
        : null,
      mentionNodes.length ? mentionNodes : null,
      contexts.length
        ? h('div', { class: 'an-wb-chat__contexts' }, contexts.map((c) => h('span', { class: 'an-wb-chip', 'data-context': c.id, title: str(c.title) || undefined }, str(c.label))))
        : null,
      suggestionNodes.length && composer.onSuggestionSelect
        ? h('div', { class: 'an-wb-chat__suggestions', role: 'listbox', 'aria-label': '输入建议' }, suggestionNodes)
        : null,
      ...(controlZonesNode ? [controlZonesNode] : [
      renderComposerInput({ placeholder: str(composer.placeholder) || '添加上下文，/ 使用命令和技能', rows: 2 }),
      h('div', { class: 'an-wb-chat__tools', 'data-az-region': 'composerActions', ...az('composer.row') }, (() => {
        const nodes = buildComposerToolNodes()
        const defaultOrder = ['plus', 'autoApprove', 'agent', 'model', 'microphone', 'send']
        const slotIds = ['col1', 'col2', 'col3', 'col4', 'col5', 'col6']
        // 新布局路径：composer.layout 提供 { slots: [{ id:'col1', control? }] } 时按槽位顺序渲染固定槽位格；
        // 一格一控件、仅白名单控件，空槽或控件不可用（隐藏）时留空位占位。
        const rawLayout = (composer as { layout?: unknown }).layout
        const rawSlots = rawLayout && typeof rawLayout === 'object' && !Array.isArray(rawLayout)
          ? (rawLayout as { slots?: unknown }).slots
          : undefined
        if (Array.isArray(rawSlots)) {
          const seenSlots = new Set<string>()
          const seenControls = new Set<string>()
          const slots: Array<{ id: string; control?: string }> = []
          for (const entry of rawSlots) {
            if (slots.length >= slotIds.length) break
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
            const id = (entry as { id?: unknown }).id
            if (typeof id !== 'string' || !slotIds.includes(id) || seenSlots.has(id)) continue
            seenSlots.add(id)
            const control = (entry as { control?: unknown }).control
            const usable = typeof control === 'string'
              && defaultOrder.includes(control)
              && !seenControls.has(control)
              && nodes[control] != null
            if (usable) seenControls.add(control as string)
            slots.push(usable ? { id, control: control as string } : { id })
          }
          if (slots.length) {
            return slots.map((slot) => {
              const node = slot.control ? nodes[slot.control] : null
              return h('div', {
                class: ['an-wb-chat__slot', node ? 'is-filled' : 'is-empty'],
                'data-composer-slot': slot.id,
                ...(node && slot.control ? { 'data-composer-control': slot.control } : {}),
              }, node ? [node] : [h('span', { class: 'an-wb-chat__slot-empty', 'data-composer-slot-empty': '' })])
            })
          }
        }
        // 兼容路径：未传 layout 时保持既有 composer.order / 默认顺序行为
        const requested: string[] = []
        if (Array.isArray(composer.order)) {
          for (const id of composer.order) {
            if (typeof id === 'string' && defaultOrder.includes(id) && !requested.includes(id)) requested.push(id)
          }
        }
        const orderedIds = requested.length ? requested.concat(defaultOrder.filter((id) => !requested.includes(id))) : defaultOrder
        const spacer = h('span', { class: 'an-wb__spacer' })
        const out: VNodeChild[] = []
        for (const id of orderedIds) {
          const node = nodes[id]
          if (node) out.push(node)
        }
        // 兼容无 layout 的底行中段弹性空隙（默认顺序下位于 agent 与 model 之间）
        if (out.length > 3) out.splice(3, 0, spacer)
        else out.push(spacer)
        return out
      })()),
      ]),
      str(composer.footer) ? h('div', { class: 'an-wb-chat__footer' }, str(composer.footer)) : null,
    ])
      : null,
    ...composerMenuPanels,
  ])
}

function explorerNode(node: ExplorerTreeNode, p: ExplorerParams): VNodeChild {
  const folder = node.kind === 'folder'
  const open = !!node.expanded
  const editing = node.editing === true
  const editValue = str(node.editValue ?? node.name ?? node.path)
  const row = editing
    ? h('div', { class: 'an-wb-tree__row an-wb-tree__row--editing', 'data-editing': node.path }, [
        folder
          ? h('span', { class: 'an-wb-tree__caret' }, [anWbIcon(open ? 'chevronDown' : 'chevronRight')])
          : h('span', { class: 'an-wb-tree__caret an-wb-tree__caret--leaf' }),
        anWbIcon(folder ? 'folder' : node.status ? 'fileCode' : 'file'),
        h('input', {
          class: 'an-wb-tree__edit',
          type: 'text',
          value: editValue,
          'aria-label': `重命名 ${node.path}`,
          'data-edit-input': node.path,
          onVnodeMounted: (vn: { el?: unknown }) => {
            const el = vn?.el as HTMLInputElement | null
            if (!el) return
            try { el.focus(); el.select() } catch { /* 非浏览器环境 */ }
          },
          onInput: (ev: Event) => call(node.onEditInput, (ev.target as HTMLInputElement | null)?.value ?? ''),
          onKeydown: (ev: KeyboardEvent) => {
            const value = (ev.target as HTMLInputElement | null)?.value ?? editValue
            if (ev.key === 'Enter') { ev.preventDefault(); call(node.onEditCommit, value) }
            else if (ev.key === 'Escape') { ev.preventDefault(); call(node.onEditCancel) }
          },
        }),
        h('button', {
          type: 'button', class: 'an-wb-iconbtn', title: '确认重命名', 'aria-label': '确认重命名',
          'data-edit-action': 'commit',
          onClick: () => call(node.onEditCommit, editValue),
        }, anWbIcon('check', 12)),
        h('button', {
          type: 'button', class: 'an-wb-iconbtn', title: '取消重命名', 'aria-label': '取消重命名',
          'data-edit-action': 'cancel',
          onClick: () => call(node.onEditCancel),
        }, h('span', { class: 'an-wb-tree__cancel' }, '×')),
      ])
    : h('button', {
        type: 'button', class: 'an-wb-tree__row',
        onClick: () => folder ? call(p.onToggle, node.path) : call(p.onSelect, node.path),
      }, [
        folder
          ? h('span', { class: 'an-wb-tree__caret' }, [anWbIcon(open ? 'chevronDown' : 'chevronRight')])
          : h('span', { class: 'an-wb-tree__caret an-wb-tree__caret--leaf' }),
        anWbIcon(folder ? 'folder' : node.status ? 'fileCode' : 'file'),
        h('span', { class: 'an-wb-tree__name' }, str(node.name) || str(node.path)),
        node.status ? h('span', { class: 'an-wb-tree__status' }, str(node.status)) : null,
        node.onEditStart ? h('button', {
          type: 'button', class: 'an-wb-iconbtn', title: '重命名', 'aria-label': '重命名', 'data-action': 'rename',
          onClick: (ev: Event) => { ev.stopPropagation(); call(node.onEditStart) },
        }, anWbIcon('edit', 12)) : null,
        (node.actions || []).map((a) => h('button', {
          type: 'button', class: 'an-wb-iconbtn', title: str(a.title) || a.id, 'data-action': a.id,
          onClick: (ev: Event) => { ev.stopPropagation(); call(p.onNodeAction, node.path, a.id) },
        }, [a.icon ? anWbIcon(a.icon) : null])),
      ])
  return h('div', { class: ['an-wb-tree__node', folder ? 'is-folder' : 'is-file', editing ? 'is-editing' : ''], 'data-path': node.path }, [
    row,
    editing && str(node.editError) ? h('div', { class: 'an-wb-tree__error', role: 'alert' }, str(node.editError)) : null,
    folder && open && node.children?.length
      ? h('div', { class: 'an-wb-tree__children' }, node.children.map((c) => explorerNode(c, p)))
      : null,
  ])
}

function renderExplorer(params: ExplorerParams): VNodeChild {
  const p = params || ({} as ExplorerParams)
  const state = normalizeWorkbenchState(p.state)
  const nodes = Array.isArray(p.nodes) ? p.nodes : []
  return h('div', { class: ['an-wb', 'an-wb-explorer', `an-wb--${state}`], 'data-panel': 'workbench.explorer' }, [
    h('header', { class: 'an-wb__head' }, [
      h('strong', { class: 'an-wb__title' }, str(p.title) || '资源管理器'),
      h('span', { class: 'an-wb__spacer' }),
      headerTools(p.toolbar, 'icons', p.onToolbarAction),
    ]),
    p.pathInput
      ? h('div', { class: 'an-wb-pathbar' }, [
          h('input', {
            class: 'an-wb-pathbar__input', type: 'text', value: str(p.pathInput.value),
            placeholder: str(p.pathInput.placeholder) || '工作区绝对路径', 'aria-label': '工作区绝对路径',
            onInput: (ev: Event) => call(p.pathInput?.onInput, (ev.target as HTMLInputElement | null)?.value ?? ''),
            onKeydown: (ev: KeyboardEvent) => { if (ev.key === 'Enter') call(p.pathInput?.onSubmit) },
          }),
          h('button', { type: 'button', class: 'an-wb-iconbtn', title: '打开', 'aria-label': '打开', onClick: () => call(p.pathInput?.onSubmit) }, anWbIcon('folder')),
        ])
      : null,
    p.filter
      ? h('div', { class: 'an-wb-explorer__filter' }, [
          h('input', {
            class: 'an-wb-explorer__filter-input', type: 'search', value: str(p.filter.value),
            placeholder: str(p.filter.placeholder) || '筛选文件', 'aria-label': '筛选文件',
            onInput: (ev: Event) => call(p.filter?.onInput, (ev.target as HTMLInputElement | null)?.value ?? ''),
            onKeydown: (ev: KeyboardEvent) => { if (ev.key === 'Enter') call(p.filter?.onSubmit) },
          }),
        ])
      : null,
    noticeBlock(p.notice),
    h('div', { class: 'an-wb-explorer__body' }, [
      nodes.length ? nodes.map((n) => explorerNode(n, p)) : h('div', { class: 'an-wb-state an-wb-state--empty' }, str(p.empty?.text) || '没有匹配文件'),
    ]),
  ])
}

function renderTerminal(params: TerminalParams): VNodeChild {
  const p = params || ({} as TerminalParams)
  const state = normalizeWorkbenchState(p.state)
  const lines = Array.isArray(p.lines) ? p.lines : []
  const command = p.command || {}
  return h('div', { class: ['an-wb', 'an-wb-terminal', `an-wb--${state}`], 'data-panel': 'workbench.terminal' }, [
    h('header', { class: 'an-wb__head' }, [
      h('strong', { class: 'an-wb__title' }, str(p.title) || '终端'),
      p.subtitle ? h('span', { class: 'an-wb__subtitle' }, str(p.subtitle)) : null,
      h('span', { class: 'an-wb__spacer' }),
      headerTools(p.toolbar, 'icons', p.onToolbarAction),
    ]),
    p.pathInput
      ? h('div', { class: 'an-wb-pathbar' }, [
          h('input', {
            class: 'an-wb-pathbar__input', type: 'text', value: str(p.pathInput.value),
            placeholder: str(p.pathInput.placeholder) || '命令工作目录', 'aria-label': '命令工作目录',
            onInput: (ev: Event) => call(p.pathInput?.onInput, (ev.target as HTMLInputElement | null)?.value ?? ''),
          }),
        ])
      : null,
    h('div', {
      class: 'an-wb-terminal__output',
      onVnodeMounted: (vn: { el?: unknown }) => bindTerminalSelection((vn?.el as HTMLElement | null) || null, p.onSelection),
      onVnodeUpdated: (vn: { el?: unknown }) => bindTerminalSelection((vn?.el as HTMLElement | null) || null, p.onSelection),
      onMouseUp: (ev: Event) => {
        const el = ev.currentTarget as HTMLElement | null
        if (el) call(p.onSelection, selectedTextIn(el))
      },
      onKeyUp: (ev: Event) => {
        const el = ev.currentTarget as HTMLElement | null
        if (el) call(p.onSelection, selectedTextIn(el))
      },
    }, [
      ...lines.map((l) => h('div', { class: ['an-wb-terminal__line', `is-${l.kind || 'output'}`], 'data-line': l.id }, str(l.text))),
      p.output ? h('pre', { class: 'an-wb-terminal__text' }, str(p.output)) : null,
      !lines.length && !p.output ? h('div', { class: 'an-wb-state an-wb-state--empty' }, str(p.empty?.text) || '输入命令并执行') : null,
    ]),
    p.error ? h('div', { class: 'an-wb-notice is-error', role: 'alert' }, str(p.error)) : null,
    h('div', { class: 'an-wb-terminal__command' }, [
      h('input', {
        class: 'an-wb-terminal__input', type: 'text', value: str(command.value),
        placeholder: str(command.placeholder) || '输入命令', 'aria-label': '命令输入',
        disabled: !!command.disabled,
        onInput: (ev: Event) => call(command.onInput, (ev.target as HTMLInputElement | null)?.value ?? ''),
        onKeydown: (ev: KeyboardEvent) => {
          call(command.onKeydown, ev)
          if (ev.key === 'Enter' && !ev.defaultPrevented) call(command.onSubmit)
        },
      }),
      h('button', {
        type: 'button', class: 'an-wb-iconbtn', title: '执行命令', 'aria-label': '执行命令', disabled: !!command.disabled,
        onClick: () => call(command.onSubmit),
      }, anWbIcon('terminal')),
    ]),
  ])
}

/* ── contract-12 收编面板：taskList / context / review / engine ──────────────
 * 此前由 trae-workflow 包内 .trae-* 自绘；收编后只吃纯数据+回调，DOM/CSS/图标全归壳。
 */
function renderTaskList(params: TaskListParams): VNodeChild {
  const p = params || ({} as TaskListParams)
  const state = normalizeWorkbenchState(p.state)
  const view = p.view === 'blueprint' ? 'blueprint' : 'tasks'
  const projects = Array.isArray(p.projects) ? p.projects : []
  const bp = p.blueprint
  const behavior = behaviorPanelInjection(p as unknown as Record<string, unknown>)
  const partOffsets = (p as { partOffsets?: unknown }).partOffsets
  return h('div', { class: ['an-wb', 'an-wb-tasklist', `an-wb--${state}`], 'data-panel': 'workbench.taskList', 'data-az-region': 'sessionList', ...partAttrs(p), ...behavior.attrs }, [
    behavior.styleNode,
    h('header', { class: 'an-wb__head', 'data-az-region': 'sessionNav' }, [
      str(partBrand(p)) ? h('strong', { class: 'an-wb-part-brand' }, str(partBrand(p))) : null,
      str(p.badge) ? h('span', { class: 'an-wb-chat__badge' }, str(p.badge)) : null,
      p.tabs?.length
        ? partTabs(p.tabs, p.activeTab, p.onTab, partOffsets)
          : (partHeadInBody(p.parts)
            ? null
            : (p.onNew
                ? h('button', { type: 'button', class: 'an-wb-tasklist__new', 'data-az-el': 'session.new', ...partOffsetStyle(partOffsets, 'session.new'), onClick: () => call(p.onNew) }, [
                    anWbIcon('commentAdd'), h('span', {}, str(p.newLabel) || '新建任务'),
                  ])
                : null)),
      p.tabs?.length || partHeadInBody(p.parts) ? null : h('div', { class: 'an-wb-tasklist__views' }, [
        h('button', { type: 'button', class: ['an-wb-tab', view === 'tasks' ? 'is-active' : ''], onClick: () => call(p.onSelectView, 'tasks') }, '任务'),
        h('button', { type: 'button', class: ['an-wb-tab', view === 'blueprint' ? 'is-active' : ''], onClick: () => call(p.onSelectView, 'blueprint') }, '蓝图'),
      ]),
    ]),
    partHeadInBody(p.parts) && p.onNew ? h('button', { type: 'button', class: 'an-wb-tasklist__new', 'data-az-el': 'session.new', ...partOffsetStyle(partOffsets, 'session.new'), onClick: () => call(p.onNew) }, [
      anWbIcon('commentAdd'), h('span', {}, str(p.newLabel) || '新建任务'),
    ]) : null,
    p.nav?.length
      ? h('div', { class: 'an-wb-part-nav', 'data-part-nav': '', 'data-az-el': 'session.nav', ...partOffsetStyle(partOffsets, 'session.nav') }, p.nav.map((n) => h('button', {
          type: 'button', key: n.id, class: 'an-wb-part-nav__item', 'data-nav': n.id, onClick: () => call(n.onClick),
        }, [anWbIcon(n.icon || 'file', 13), h('span', {}, str(n.label)), n.shortcut ? h('span', { class: 'an-wb-part-nav__shortcut' }, str(n.shortcut)) : null])))
      : null,
    view === 'blueprint'
      ? h('div', { class: 'an-wb-blueprint' }, [
          h('section', { class: 'an-wb-blueprint__section' }, [
            h('div', { class: 'an-wb-blueprint__head' }, [anWbIcon('file', 12), h('span', {}, '需求')]),
            bp?.goal ? h('div', { class: 'an-wb-blueprint__goal' }, str(bp.goal)) : h('div', { class: 'an-wb-blueprint__empty' }, '当前任务还没有用户需求'),
          ]),
          h('section', { class: 'an-wb-blueprint__section' }, [
            h('button', { type: 'button', class: 'an-wb-blueprint__head', onClick: () => call(bp?.onToggleCollapse) }, [
              anWbIcon('list', 12), h('span', {}, '步骤'),
              bp?.steps?.length ? h('span', { class: 'an-wb-blueprint__count' }, `${bp.steps.filter((s) => s.done).length}/${bp.steps.length}`) : null,
              anWbIcon('chevronDown', 12, bp?.collapsed ? 'is-collapsed' : ''),
            ]),
            !bp?.collapsed && bp?.steps?.length
              ? h('div', { class: 'an-wb-blueprint__steps' }, bp.steps.map((s) => h('div', { key: String(s.index), class: ['an-wb-blueprint__step', s.done ? 'is-done' : ''] }, [
                  h('span', { class: 'an-wb-blueprint__index' }, s.done ? anWbIcon('check', 11) : String(s.index)),
                  h('span', { class: 'an-wb-blueprint__step-text' }, str(s.content)),
                  s.status ? h('span', { class: 'an-wb-blueprint__status' }, str(s.status)) : null,
                ])))
              : h('div', { class: 'an-wb-blueprint__empty' }, '暂无步骤记录'),
          ]),
          h('section', { class: 'an-wb-blueprint__section' }, [
            h('div', { class: 'an-wb-blueprint__head' }, [anWbIcon('edit', 12), h('span', {}, '产出'), bp?.outputs?.length ? h('span', { class: 'an-wb-blueprint__count' }, `${bp.outputs.length} 个文件`) : null]),
            bp?.outputs?.length
              ? h('div', { class: 'an-wb-blueprint__outputs' }, bp.outputs.map((f) => h('button', { key: f.path, type: 'button', class: 'an-wb-blueprint__file', title: f.path, onClick: () => call(f.onOpen) }, [anWbIcon('file', 12), h('span', {}, str(f.label || f.path.split(/[\\/]/).pop() || f.path))])))
              : h('div', { class: 'an-wb-blueprint__empty' }, '暂无写入或编辑产出'),
          ]),
          bp?.meta?.length ? h('div', { class: 'an-wb-blueprint__meta' }, bp.meta.map((m, i) => h('span', { key: i }, str(m)))) : null,
        ])
      : h('div', { class: 'an-wb-tasklist__body' }, [
          h('div', { class: 'an-wb-tasklist__bar' }, [
            h('span', {}, str(p.barLabel) || '项目'), h('span', { class: 'an-wb__spacer' }),
            headerTools(p.toolbar, 'icons', p.onToolbarAction),
          ]),
          p.search ? h('div', { class: 'an-wb-tasklist__search', 'data-az-el': 'session.search', ...partOffsetStyle(partOffsets, 'session.search') }, [
            h('input', { type: 'search', class: 'an-wb-input', value: str(p.search.value), placeholder: str(p.search.placeholder) || '搜索任务', 'aria-label': '搜索任务', onInput: (ev: Event) => call(p.search?.onInput, (ev.target as HTMLInputElement | null)?.value ?? '') }),
            str(p.search.shortcut) ? h('span', { class: 'an-wb-part-nav__shortcut' }, str(p.search.shortcut)) : null,
          ]) : null,
          h('div', { class: 'an-wb-tasklist__groups', 'data-az-el': 'session.list', ...partOffsetStyle(partOffsets, 'session.list') }, [
            ...projects.map((g) => h('section', { key: g.key, class: 'an-wb-project' }, [
              h('button', { type: 'button', class: 'an-wb-project__head', title: str(g.cwd || '') || '未设置工作目录', onClick: () => call(g.onToggle) }, [
                anWbIcon('chevronDown', 12, g.collapsed ? 'is-collapsed' : ''), anWbIcon('folder', 14),
                h('span', { class: 'an-wb-project__name' }, str(g.name || '未分组项目')),
                h('span', { class: 'an-wb-project__count' }, String((g.sessions || []).length)),
              ]),
              !g.collapsed ? h('div', { class: 'an-wb-project__tasks' }, (g.sessions || []).map((s) => {
                const editing = s.editing === true
                const editValue = str(s.editValue ?? s.title ?? '')
                return h('div', {
                  key: s.id, class: ['an-wb-task', s.active ? 'is-active' : '', editing ? 'is-editing' : ''],
                  'data-az-el': 'session.item',
                  ...partOffsetStyle(partOffsets, 'session.item'),
                  role: editing ? undefined : 'button', tabindex: editing ? undefined : 0,
                  onClick: editing ? undefined : () => call(s.onSelect),
                  onKeydown: editing ? undefined : (ev: KeyboardEvent) => { if (ev.key === 'Enter') call(s.onSelect) },
                }, [
                  h('span', { class: ['an-wb-task__marker', s.running ? 'is-running' : ''] }),
                  h('span', { class: 'an-wb-task__body' }, editing
                    ? [
                        h('input', {
                          class: 'an-wb-task__edit',
                          type: 'text',
                          value: editValue,
                          'aria-label': '重命名任务',
                          'data-edit-input': s.id,
                          onVnodeMounted: (vn: { el?: unknown }) => {
                            const el = vn?.el as HTMLInputElement | null
                            if (!el) return
                            try { el.focus(); el.select() } catch { /* 非浏览器环境 */ }
                          },
                          onInput: (ev: Event) => call(s.onEditInput, (ev.target as HTMLInputElement | null)?.value ?? ''),
                          onKeydown: (ev: KeyboardEvent) => {
                            const value = (ev.target as HTMLInputElement | null)?.value ?? editValue
                            if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); call(s.onEditCommit, value) }
                            else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); call(s.onEditCancel) }
                          },
                        }),
                        str(s.editError) ? h('span', { class: 'an-wb-task__error', role: 'alert' }, str(s.editError)) : null,
                      ]
                    : [
                        h('span', { class: 'an-wb-task__title' }, str(s.title || '新任务')),
                        s.active && s.preview ? h('span', { class: 'an-wb-task__preview' }, str(s.preview).slice(0, 48)) : null,
                      ]),
                  h('span', { class: 'an-wb-task__actions' }, editing
                    ? [
                        h('button', { type: 'button', class: 'an-wb-iconbtn', title: '确认重命名', 'aria-label': '确认重命名', 'data-edit-action': 'commit', onClick: (ev: Event) => { ev.stopPropagation(); call(s.onEditCommit, editValue) } }, anWbIcon('check', 12)),
                        h('button', { type: 'button', class: 'an-wb-iconbtn', title: '取消重命名', 'aria-label': '取消重命名', 'data-edit-action': 'cancel', onClick: (ev: Event) => { ev.stopPropagation(); call(s.onEditCancel) } }, h('span', { class: 'an-wb-tree__cancel' }, '×')),
                      ]
                    : [
                        h('button', { type: 'button', class: 'an-wb-iconbtn', title: '重命名任务', 'aria-label': '重命名任务', onClick: (ev: Event) => { ev.stopPropagation(); call(s.onEditStart || s.onRename) } }, anWbIcon('edit', 12)),
                        h('button', { type: 'button', class: 'an-wb-iconbtn is-danger', title: '删除任务', 'aria-label': '删除任务', onClick: (ev: Event) => { ev.stopPropagation(); call(s.onRemove) } }, anWbIcon('trash', 12)),
                      ]),
                ])
              })) : null,
            ])),
            !projects.length ? h('div', { class: 'an-wb-state an-wb-state--empty' }, str(p.emptyText) || '没有匹配的任务') : null,
          ]),
        ]),
    p.footer?.length
      ? h('div', { class: 'an-wb-part-footer', 'data-part-footer': '', 'data-az-el': 'window.footer', ...partOffsetStyle(partOffsets, 'window.footer') }, p.footer.map((f) => h('button', {
          type: 'button', key: f.id, class: 'an-wb-part-footer__item', 'data-footer': f.id, onClick: () => call(f.onClick),
        }, [anWbIcon(f.icon || 'file', 13), h('span', {}, str(f.label)), f.shortcut ? h('span', { class: 'an-wb-part-nav__shortcut' }, str(f.shortcut)) : null])))
      : null,
    p.workspace
      ? h('div', { class: 'an-wb-tasklist__footer' }, [
          h('button', { type: 'button', class: 'an-wb-workspace-line', title: str(p.workspace.label || '') || '设置工作区', onClick: () => call(p.workspace?.onOpen) }, [
            anWbIcon('folder', 13), h('span', {}, str(p.workspace.label || '选择项目工作区')),
            h('button', { type: 'button', class: 'an-wb-iconbtn', title: '手动输入工作区路径', onClick: (ev: Event) => { ev.stopPropagation(); call(p.workspace?.onEdit) } }, anWbIcon('edit', 12)),
          ]),
          p.agent ? h('div', { class: 'an-wb-agent-user' }, [
            h('span', { class: 'an-wb-agent-user__avatar' }, str(p.agent.name || '?').slice(0, 1).toUpperCase()),
            h('span', { class: 'an-wb-agent-user__name' }, str(p.agent.name || '选择助手')),
            h('span', { class: ['an-wb-status-dot', p.agent.running ? 'is-running' : ''] }),
            h('span', { class: 'an-wb-agent-user__state' }, str(p.agent.state || (p.agent.running ? '执行中' : '就绪'))),
          ]) : null,
        ])
      : null,
    noticeBlock(p.notice),
  ])
}

function renderContext(params: ContextParams): VNodeChild {
  const p = params || ({} as ContextParams)
  const state = normalizeWorkbenchState(p.state)
  const files = Array.isArray(p.files) ? p.files : []
  const tools = Array.isArray(p.tools) ? p.tools : []
  const behavior = behaviorPanelInjection(p as unknown as Record<string, unknown>)
  const partOffsets = (p as { partOffsets?: unknown }).partOffsets
  return h('div', { class: ['an-wb', 'an-wb-context', `an-wb--${state}`], 'data-panel': 'workbench.context', 'data-az-region': 'context', 'data-az-el': 'context.panel', ...partOffsetStyle(partOffsets, 'context.panel'), ...partAttrs(p), ...behavior.attrs }, [
    behavior.styleNode,
    h('header', { class: 'an-wb__head' }, [
      str(partBrand(p)) ? h('strong', { class: 'an-wb-part-brand' }, str(partBrand(p))) : null,
      p.tabs?.length ? partTabs(p.tabs, p.activeTab, p.onTab, partOffsets) : (str(p.title) && str(p.title) !== str(partBrand(p)) ? h('strong', { class: 'an-wb__title' }, str(p.title)) : null),
      typeof p.count === 'number' ? h('span', { class: 'an-wb-count' }, String(p.count)) : null,
      h('span', { class: 'an-wb__spacer' }),
      typeof p.toolCount === 'number' ? h('span', { class: 'an-wb-context__meta' }, `${p.toolCount} 次工具`) : null,
      p.clear ? h('button', { type: 'button', class: 'an-wb-iconbtn', title: '清空全部上下文', disabled: !!p.clear.disabled, onClick: () => call(p.clear?.onClick) }, anWbIcon('trash', 12)) : null,
    ]),
    p.progress
      ? h('div', { class: 'an-wb-context__progress', 'data-wb-progress': '' }, [
          Array.isArray(p.progress.toolbar) && p.progress.toolbar.length
            ? h('div', { class: 'an-wb-context__progress-tools' }, p.progress.toolbar.map((t) => h('span', { class: 'an-wb-context__progress-tool' }, str(t))))
            : null,
          h('div', { class: 'an-wb-context__progress-label' }, str(p.progress.label) || '已完成 0/0'),
        ])
      : null,
    Array.isArray(p.quickActions) && p.quickActions.length
      ? h('div', { class: 'an-wb-context__actions', 'data-quick-actions': '' }, p.quickActions.map((a) => h('button', {
          type: 'button',
          class: 'an-wb-context__action',
          'data-az-el': 'context.action',
          ...partOffsetStyle(partOffsets, 'context.action'),
          title: str(a.title) || str(a.label) || str(a.id),
          'aria-label': str(a.title) || str(a.label) || str(a.id),
          'data-action': str(a.id),
          ...(p.parts?.actions === 'cards' ? { 'data-wb-action-card': '' } : {}),
          disabled: !!a.disabled,
          onClick: () => call(a.onClick),
        }, [anWbIcon(a.icon || 'sparkle', 13), h('span', { class: 'an-wb-context__action-label' }, str(a.label) || str(a.id)), a.shortcut ? h('span', { class: 'an-wb-part-nav__shortcut' }, str(a.shortcut)) : null])))
      : null,
    p.add ? h('div', { class: 'an-wb-context__add' }, [
      h('input', { type: 'text', class: 'an-wb-input', value: str(p.add.value), placeholder: str(p.add.placeholder) || '文件路径（@ 添加）', 'aria-label': '文件路径', onInput: (ev: Event) => call(p.add?.onInput, (ev.target as HTMLInputElement | null)?.value ?? ''), onKeydown: (ev: KeyboardEvent) => { if (ev.key === 'Enter') call(p.add?.onSubmit) } }),
      h('button', { type: 'button', class: 'an-wb-iconbtn', title: '读取并附加文件', disabled: !!p.add.disabled, onClick: () => call(p.add?.onSubmit) }, anWbIcon('plus', 12)),
    ]) : null,
    p.error ? h('div', { class: 'an-wb-notice is-error', role: 'alert' }, str(p.error)) : null,
    h('div', { class: 'an-wb-context__body' }, [
      (!files.length && p.parts?.empty !== 'hidden')
        ? h('div', { class: 'an-wb-state an-wb-state--empty' }, [
            h('strong', { class: 'an-wb-state__title' }, str(p.progress?.empty || p.empty?.title) || '尚未附加文件'),
            p.empty?.detail ? h('span', { class: 'an-wb-state__hint' }, str(p.empty.detail)) : null,
          ])
        : null,
      ...files.map((f) => h('div', { key: f.id, class: 'an-wb-filecard' }, [
        h('div', { class: 'an-wb-filecard__head' }, [
          anWbIcon('file', 13), h('strong', { title: str(f.path || f.rel || '') }, str(f.rel || f.path || '')),
          h('span', { class: 'an-wb__spacer' }),
          h('button', { type: 'button', class: 'an-wb-iconbtn', title: '移除', 'aria-label': '移除', onClick: () => call(f.onRemove) }, anWbIcon('close', 11)),
        ]),
        f.path ? h('div', { class: 'an-wb-filecard__path', title: str(f.path) }, str(f.path)) : null,
        f.meta ? h('div', { class: 'an-wb-filecard__meta' }, str(f.meta)) : null,
      ])),
      tools.length ? h('div', { class: 'an-wb-section-label' }, [
        h('span', {}, '最近工具'),
        typeof p.runningCount === 'number' && p.runningCount ? h('span', { class: 'an-wb-text-running' }, `${p.runningCount} 执行中`) : null,
        typeof p.failedCount === 'number' && p.failedCount ? h('span', { class: 'an-wb-text-error' }, `${p.failedCount} 失败`) : null,
      ]) : null,
      ...tools.slice(-12).reverse().map((t, i) => h('div', { key: str(t.id || i), class: ['an-wb-activity', `is-${str(t.status || 'ready')}`] }, [
        h('span', { class: 'an-wb-activity__dot' }), h('span', {}, str(t.name)), h('span', { class: 'an-wb-activity__summary' }, str(t.summary || '')),
      ])),
    ]),
    noticeBlock(p.notice),
  ])
}

function renderReview(params: ReviewParams): VNodeChild {
  const p = params || ({} as ReviewParams)
  const state = normalizeWorkbenchState(p.state)
  const view = p.view === 'timeline' ? 'timeline' : 'changes'
  const changes = Array.isArray(p.changes) ? p.changes : []
  const failures = Array.isArray(p.failures) ? p.failures : []
  const timeline = Array.isArray(p.timeline) ? p.timeline : []
  return h('div', { class: ['an-wb', 'an-wb-review', `an-wb--${state}`], 'data-panel': 'workbench.review' }, [
    h('header', { class: 'an-wb__head' }, [
      h('strong', { class: 'an-wb__title' }, str(p.title) || '执行与改动'),
      typeof p.count === 'number' ? h('span', { class: 'an-wb-count' }, String(p.count)) : null,
      h('span', { class: 'an-wb__spacer' }),
      h('div', { class: 'an-wb-review__tabs' }, [
        h('button', { type: 'button', class: ['an-wb-tab', view === 'changes' ? 'is-active' : ''], onClick: () => call(p.onSelectView, 'changes') }, '改动'),
        h('button', { type: 'button', class: ['an-wb-tab', view === 'timeline' ? 'is-active' : ''], onClick: () => call(p.onSelectView, 'timeline') }, '时间线'),
      ]),
    ]),
    view === 'timeline'
      ? h('div', { class: 'an-wb-timeline' }, [
          h('div', { class: 'an-wb-timeline__controls' }, [
            h('button', { type: 'button', class: 'an-wb-timeline__btn', disabled: (p.timelineIndex || 0) <= 0, onClick: () => call(p.onStep, -1) }, '上一步'),
            h('button', { type: 'button', class: 'an-wb-timeline__btn is-primary', onClick: () => call(p.onTogglePlay) }, p.playing ? '暂停' : '回放'),
            h('button', { type: 'button', class: 'an-wb-timeline__btn', disabled: (p.timelineIndex || 0) >= timeline.length - 1, onClick: () => call(p.onStep, 1) }, '下一步'),
            h('span', { class: 'an-wb-timeline__pos' }, `${(p.timelineIndex || 0) + 1} / ${timeline.length}`),
          ]),
          ...timeline.map((t, i) => h('button', {
            key: str(t.id), type: 'button',
            class: ['an-wb-timeline__item', `is-${str(t.kind || 'event')}`, i === p.timelineIndex ? 'is-active' : '', i < (p.timelineIndex || 0) ? 'is-passed' : ''],
            onClick: () => call(p.onSelectEvent, i),
          }, [
            h('span', { class: 'an-wb-timeline__dot' }), h('span', { class: 'an-wb-timeline__label' }, str(t.label)),
            h('span', { class: 'an-wb-timeline__summary', title: str(t.detail || '') }, str(t.detail || '').slice(0, 64)),
          ])),
          !timeline.length ? h('div', { class: 'an-wb-state an-wb-state--empty' }, str(p.empty?.title) || '暂无执行时间线') : null,
        ])
      : h('div', { class: 'an-wb-review__body' }, [
          p.turnChanges ? h('div', { class: 'an-wb-turnchanges' }, [
            h('div', { class: 'an-wb-turnchanges__head' }, [
              h('strong', {}, str(p.turnChanges.label || '本轮更改')),
              h('span', { class: 'an-wb__spacer' }),
              h('button', { type: 'button', class: 'an-wb-timeline__btn', onClick: () => call(p.turnChanges?.onViewAll) }, '查看全部更改'),
              h('button', { type: 'button', class: 'an-wb-timeline__btn is-primary', disabled: !!p.turnChanges.busy, onClick: () => call(p.turnChanges?.onAccept) }, '全部接受'),
              h('button', { type: 'button', class: 'an-wb-timeline__btn is-danger', disabled: !!p.turnChanges.busy, onClick: () => call(p.turnChanges?.onReject) }, '全部拒绝'),
            ]),
            ...(p.turnChanges.files || []).map((f) => h('button', { key: f.path, type: 'button', class: 'an-wb-turnchanges__file', title: f.path, onClick: () => call(f.onOpen) }, [h('span', { class: 'an-wb-turnchanges__dot' }), h('span', {}, f.path)])),
          ]) : null,
          p.note ? h('div', { class: 'an-wb-review__note' }, str(p.note)) : null,
          !changes.length && !failures.length ? h('div', { class: 'an-wb-state an-wb-state--empty' }, [
            h('strong', { class: 'an-wb-state__title' }, str(p.empty?.title) || '暂无写入或命令'),
            p.empty?.detail ? h('span', { class: 'an-wb-state__hint' }, str(p.empty.detail)) : null,
          ]) : null,
          ...changes.map((c) => h('div', { key: c.id, class: ['an-wb-change', `is-${str(c.status || 'ready')}`] }, [
            h('div', { class: 'an-wb-change__head' }, [
              h('strong', {}, str(c.label)), h('span', { class: 'an-wb-change__status' }, str(c.status || '')),
              h('span', { class: 'an-wb__spacer' }),
              c.onToggleDiff ? h('button', { type: 'button', class: ['an-wb-iconbtn', c.diffOpen ? 'is-active' : ''], title: '查看 Git diff', onClick: () => call(c.onToggleDiff) }, anWbIcon('diff', 12)) : null,
              c.onRestore ? h('button', { type: 'button', class: 'an-wb-iconbtn', title: '还原该文件未提交改动', onClick: () => call(c.onRestore) }, anWbIcon('discard', 12)) : null,
            ]),
            c.target ? h('div', { class: 'an-wb-change__target', title: str(c.target) }, str(c.target)) : null,
            c.description ? h('div', { class: 'an-wb-change__desc' }, str(c.description)) : null,
            c.error ? h('pre', { class: 'an-wb-change__error' }, str(c.error)) : null,
            c.diffOpen && c.diff
              ? h('div', { class: ['an-wb-diff', c.diff.loading ? 'is-loading' : '', c.diff.error ? 'is-error' : ''] }, c.diff.loading
                  ? '正在读取 Git 差异…'
                  : c.diff.error
                    ? str(c.diff.error)
                    : (c.diff.files || []).map((f) => h('div', { key: f.path, class: 'an-wb-diff__file' }, [
                        h('div', { class: 'an-wb-diff__file-head' }, [
                          h('span', { class: 'an-wb-diff__path', title: f.path }, str(f.path)),
                          f.isNew ? h('span', { class: 'an-wb-diff__tag is-new' }, '新文件') : null,
                          f.binary ? h('span', { class: 'an-wb-diff__tag' }, '二进制') : null,
                          h('span', { class: 'an-wb-diff__num is-add' }, `+${f.additions || 0}`),
                          h('span', { class: 'an-wb-diff__num is-del' }, `-${f.deletions || 0}`),
                        ]),
                        ...(f.hunks || []).map((hunk) => h('div', { class: 'an-wb-diff__body' }, [
                          h('div', { class: 'an-wb-diff__hunk' }, str(hunk.header)),
                          ...hunk.lines.map((line, k) => h('div', { key: k, class: ['an-wb-diff__line', `is-${str(line.type)}`] }, [
                            h('span', { class: 'an-wb-diff__no' }, line.oldNo == null ? '' : String(line.oldNo)),
                            h('span', { class: 'an-wb-diff__no' }, line.newNo == null ? '' : String(line.newNo)),
                            h('span', { class: 'an-wb-diff__code' }, str(line.text || ' ')),
                          ])),
                        ])),
                      ])))
              : null,
          ])),
          ...failures.map((f) => h('div', { key: f.id, class: 'an-wb-change is-failed' }, [
            h('div', { class: 'an-wb-change__head' }, [h('strong', {}, str(f.label)), h('span', {}, '失败')]),
            h('pre', { class: 'an-wb-change__error' }, str(f.error || '未知错误')),
          ])),
        ]),
    noticeBlock(p.notice),
  ])
}

function renderEngine(params: EngineParams): VNodeChild {
  const p = params || ({} as EngineParams)
  const state = normalizeWorkbenchState(p.state)
  const facts = Array.isArray(p.facts) ? p.facts : []
  return h('div', { class: ['an-wb', 'an-wb-engine', `an-wb--${state}`], 'data-panel': 'workbench.engine' }, [
    h('header', { class: 'an-wb-engine__hero' }, [
      h('span', { class: ['an-wb-engine__pulse', p.running ? 'is-running' : ''] }),
      h('div', { class: 'an-wb-engine__identity' }, [
        h('strong', {}, str(p.identity?.label || (p.running ? 'Agent 正在执行' : 'Agent 引擎就绪'))),
        p.identity?.sub ? h('span', { class: 'an-wb-engine__sub' }, str(p.identity.sub)) : null,
      ]),
      h('span', { class: 'an-wb__spacer' }),
      p.onRefresh ? h('button', { type: 'button', class: 'an-wb-iconbtn', title: '刷新模型和助手', onClick: () => call(p.onRefresh) }, anWbIcon('refresh')) : null,
    ]),
    p.action ? h('div', { class: 'an-wb-engine__actions' }, [
      h('button', { type: 'button', class: ['an-wb-engine__action', p.action.kind === 'stop' ? 'is-danger' : 'is-primary'], disabled: !!p.action.disabled, onClick: () => call(p.action?.onClick) }, str(p.action.label || (p.action.kind === 'stop' ? '停止本轮' : '运行草稿'))),
    ]) : null,
    facts.length ? h('dl', { class: 'an-wb-engine__facts' }, facts.map((f, i) => h('div', { key: i }, [h('dt', {}, str(f.label)), h('dd', {}, str(f.value))]))) : null,
    p.note ? h('p', { class: 'an-wb-engine__note' }, str(p.note)) : null,
    noticeBlock(p.notice),
  ])
}

/** 给 `ctx.panels` 用的渲染函数（名字与 WORKBENCH_PANELS[].render 对齐） */
export const shellWorkbenchPanels = {
  sourceControl: renderSourceControl,
  editor: renderEditor,
  agentChat: renderAgentChat,
  explorer: renderExplorer,
  terminal: renderTerminal,
  taskList: renderTaskList,
  context: renderContext,
  review: renderReview,
  engine: renderEngine,
} as const

export type ShellWorkbenchPanelsApi = typeof shellWorkbenchPanels

/* H6 V24 通用零件：只认结构枚举，业务预设名由包以数据注入 */
function partAttrs(p: { parts?: WorkbenchParts; skin?: string }): Record<string, string | undefined> {
  const pt = p.parts || {}
  return {
    'data-wb-skin': str(p.skin) || undefined,
    'data-wb-density': str(pt.density) || undefined,
    'data-wb-radius': str(pt.radius) || undefined,
    'data-wb-part-head': str(pt.head) || undefined,
    'data-wb-part-welcome': str(pt.welcome) || undefined,
    'data-wb-part-composer': str(pt.composer) || undefined,
    'data-wb-part-actions': str(pt.actions) || undefined,
    'data-wb-part-empty': str(pt.empty) || undefined,
  }
}
function partBrand(p: { brand?: string; parts?: WorkbenchParts }): string | undefined {
  return p.brand !== undefined ? p.brand : p.parts?.brand
}
function partTabs(tabs: WorkbenchTab[] | undefined, active: string | undefined, onTab: ((id: string) => void) | undefined, partOffsets: unknown = null): VNodeChild {
  if (!Array.isArray(tabs) || !tabs.length) return null
  return h('div', { class: 'an-wb-part-tabs', 'data-az-region': 'tabs', 'data-az-el': 'tabs.main', ...partOffsetStyle(partOffsets, 'tabs.main') }, tabs.map((t) => h('button', {
    type: 'button',
    key: t.id,
    class: ['an-wb-tab', t.id === active ? 'is-active' : ''],
    'data-part-tab': t.id,
    'data-az-el': 'tabs.item',
    ...partOffsetStyle(partOffsets, 'tabs.item'),
    onClick: () => { call(onTab, t.id); call(t.onClick) },
  }, str(t.label))))
}
function partHeadInBody(p: WorkbenchParts | undefined): boolean {
  return p?.head === 'menu' || p?.head === 'title'
}
