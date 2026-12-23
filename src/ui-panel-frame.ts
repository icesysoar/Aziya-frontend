/** ui-panel-frame.ts — 面板壳（C3）：头部 / 标题 / 动作钮 / 搜索行 / 行 / 空态共用结构与度量。 */
import { defineComponent, h, type CSSProperties, type PropType, type VNode, type VNodeChild } from 'vue'
import { PANEL_CONTRACT, type PanelMetricKey } from './ui-panel-contract.ts'

export interface PanelFramePart {
  readonly metric: PanelMetricKey
  readonly className: string
  readonly style: CSSProperties
}

const ACTION_STYLE = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  boxSizing: 'border-box',
  height: `${PANEL_CONTRACT.actionButton.height}px`,
  borderRadius: `${PANEL_CONTRACT.actionButton.radius}px`,
  padding: `${PANEL_CONTRACT.actionButton.paddingY}px ${PANEL_CONTRACT.actionButton.paddingX}px`,
} as CSSProperties

const SEARCH_ROW_STYLE = {
  display: 'flex',
  alignItems: 'center',
  boxSizing: 'border-box',
  height: `${PANEL_CONTRACT.searchRow.height}px`,
  padding: `${PANEL_CONTRACT.searchRow.paddingTop}px ${PANEL_CONTRACT.searchRow.paddingX}px ${PANEL_CONTRACT.searchRow.paddingBottom}px`,
  gap: `${PANEL_CONTRACT.searchRow.gap}px`,
  ['--an-widget-h']: `${PANEL_CONTRACT.searchRow.height}px`,
} as CSSProperties

const HEADER_STYLE = {
  display: 'flex',
  alignItems: 'center',
  boxSizing: 'border-box',
  height: `${PANEL_CONTRACT.headerHeight}px`,
  gap: `${PANEL_CONTRACT.gap}px`,
} as CSSProperties

const TITLE_STYLE = {
  fontSize: `${PANEL_CONTRACT.titleFontSize}px`,
  fontWeight: 600,
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
} as CSSProperties

const ROW_STYLE = {
  display: 'flex',
  alignItems: 'center',
  boxSizing: 'border-box',
  height: `${PANEL_CONTRACT.rowHeight}px`,
  minHeight: `${PANEL_CONTRACT.rowHeight}px`,
  gap: `${PANEL_CONTRACT.gap}px`,
  borderRadius: `${PANEL_CONTRACT.radius}px`,
} as CSSProperties

const EMPTY_STYLE = {
  textAlign: 'center',
} as CSSProperties

const RADIUS_STYLE = {
  borderRadius: `${PANEL_CONTRACT.radius}px`,
} as CSSProperties

const GAP_STYLE = {
  gap: `${PANEL_CONTRACT.gap}px`,
} as CSSProperties

export const PANEL_FRAME_PARTS = Object.freeze({
  headerHeight: Object.freeze({ metric: 'headerHeight' as const, className: 'azf__header', style: Object.freeze(HEADER_STYLE) }),
  titleFontSize: Object.freeze({ metric: 'titleFontSize' as const, className: 'azf__title', style: Object.freeze(TITLE_STYLE) }),
  actionButton: Object.freeze({ metric: 'actionButton' as const, className: 'azf__btn', style: Object.freeze(ACTION_STYLE) }),
  searchRow: Object.freeze({ metric: 'searchRow' as const, className: 'azf__search-row', style: Object.freeze(SEARCH_ROW_STYLE) }),
  rowHeight: Object.freeze({ metric: 'rowHeight' as const, className: 'azf__row', style: Object.freeze(ROW_STYLE) }),
  emptyState: Object.freeze({ metric: 'emptyState' as const, className: 'azf__empty', style: Object.freeze(EMPTY_STYLE) }),
  radius: Object.freeze({ metric: 'radius' as const, className: 'azf__radius', style: Object.freeze(RADIUS_STYLE) }),
  gap: Object.freeze({ metric: 'gap' as const, className: 'azf__gap', style: Object.freeze(GAP_STYLE) }),
})

export type PanelFramePartKey = keyof typeof PANEL_FRAME_PARTS

/** 取面板壳某一项度量的内联样式（可追加覆盖，仅限版面微调）。 */
export function panelFrameStyle(metric: PanelMetricKey, extra?: CSSProperties): CSSProperties {
  const base = PANEL_FRAME_PARTS[metric].style
  return extra ? { ...base, ...extra } : { ...base }
}

/** 取面板壳某一项度量的共享类名（可追加面板自有类名，保持旧类名兼容）。 */
export function panelFrameClass(metric: PanelMetricKey, extra?: string): string {
  const base = PANEL_FRAME_PARTS[metric].className
  return extra ? `${base} ${extra}` : base
}

export const PanelFrameTitle = defineComponent({
  name: 'PanelFrameTitle',
  setup(_props, { slots }) {
    return () => h('span', { class: panelFrameClass('titleFontSize'), style: panelFrameStyle('titleFontSize') }, slots.default?.())
  },
})

export const PanelFrameHeader = defineComponent({
  name: 'PanelFrameHeader',
  props: { title: { type: String, default: '' } },
  setup(props, { slots }) {
    return () => {
      const children: VNodeChild[] = []
      if (props.title) children.push(h(PanelFrameTitle, null, { default: () => props.title }))
      if (slots.default) children.push(slots.default())
      if (slots.actions) children.push(h('div', { class: 'azf__actions' }, slots.actions()))
      return h('div', { class: panelFrameClass('headerHeight'), style: panelFrameStyle('headerHeight') }, children)
    }
  },
})

export const PanelFrameActionButton = defineComponent({
  name: 'PanelFrameActionButton',
  props: {
    type: { type: String as PropType<'button' | 'submit' | 'reset'>, default: 'button' },
    disabled: { type: Boolean, default: false },
  },
  emits: ['click'],
  setup(props, { slots, emit }) {
    return () => h('button', {
      type: props.type,
      disabled: props.disabled,
      class: panelFrameClass('actionButton'),
      style: panelFrameStyle('actionButton'),
      onClick: (e: MouseEvent) => emit('click', e),
    }, slots.default?.())
  },
})

export const PanelFrameSearchRow = defineComponent({
  name: 'PanelFrameSearchRow',
  props: { flush: { type: Boolean, default: false } },
  setup(props, { slots }) {
    return () => h('div', {
      class: panelFrameClass('searchRow'),
      style: panelFrameStyle('searchRow', props.flush ? { padding: '0' } : undefined),
    }, slots.default?.())
  },
})

export const PanelFrameRow = defineComponent({
  name: 'PanelFrameRow',
  setup(_props, { slots }) {
    return () => h('div', { class: panelFrameClass('rowHeight'), style: panelFrameStyle('rowHeight') }, slots.default?.())
  },
})

export const PanelFrameEmpty = defineComponent({
  name: 'PanelFrameEmpty',
  props: { text: { type: String, default: '' } },
  setup(props, { slots }) {
    return () => h('div', {
      class: panelFrameClass('emptyState'),
      style: panelFrameStyle('emptyState'),
      'data-panel-empty': '1',
    }, slots.default ? slots.default() : props.text)
  },
})

export interface PanelFrameOptions {
  readonly title?: string
  readonly class?: string
  readonly headerClass?: string
  readonly header?: () => VNodeChild
  readonly actions?: () => VNodeChild
  readonly search?: () => VNodeChild
  readonly empty?: string | (() => VNodeChild)
  readonly content?: () => VNodeChild
  readonly footer?: () => VNodeChild
}

/** 用面板壳的共享部件拼出一块面板：头部 / 搜索 / 空态 / 正文 / 底部。 */
export function buildPanelFrame(options: PanelFrameOptions = {}): VNode {
  const children: VNodeChild[] = []
  if (options.title || options.header || options.actions) {
    const headerSlots: Record<string, () => VNodeChild> = {}
    if (options.header) headerSlots.default = options.header
    if (options.actions) headerSlots.actions = options.actions
    children.push(h(PanelFrameHeader, { title: options.title, class: options.headerClass }, headerSlots))
  }
  if (options.search) children.push(h(PanelFrameSearchRow, null, { default: options.search }))
  if (options.empty !== undefined) {
    if (typeof options.empty === 'string') children.push(h(PanelFrameEmpty, { text: options.empty }))
    else children.push(h(PanelFrameEmpty, null, { default: options.empty }))
  }
  if (options.content) {
    const body = options.content()
    if (body != null) children.push(h('div', { class: 'azf__body' }, [body]))
  }
  if (options.footer) {
    const foot = options.footer()
    if (foot != null) children.push(h('div', { class: 'azf__foot' }, [foot]))
  }
  return h('div', {
    class: options.class ? `azf ${options.class}` : 'azf',
    style: panelFrameStyle('gap'),
  }, children)
}

export const PanelFrame = defineComponent({
  name: 'PanelFrame',
  props: {
    title: { type: String, default: '' },
    panelClass: { type: String, default: '' },
  },
  setup(props, { slots }) {
    return () => buildPanelFrame({
      title: props.title || undefined,
      class: props.panelClass || undefined,
      header: slots.header ? () => slots.header!() : undefined,
      actions: slots.actions ? () => slots.actions!() : undefined,
      search: slots.search ? () => slots.search!() : undefined,
      empty: slots.empty ? () => slots.empty!() : undefined,
      content: slots.default ? () => slots.default!() : undefined,
      footer: slots.footer ? () => slots.footer!() : undefined,
    })
  },
})
