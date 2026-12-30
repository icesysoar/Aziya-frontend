// DSH 输入框控件布局 → 真实 composer 版面适配层。
// 仅此文件认识 DSH 控件 id；通用层（core-control-registry / core-control-stage）不写 DSH 特例。
import { h } from 'vue'
import type { VNodeChild } from 'vue'
import { getControlType, parseLayout } from './core-control-registry.ts'
import type { ControlSlot, PlacedControl } from './core-control-registry.ts'

interface ComposerControlEntry {
  placed: PlacedControl
  span: 1 | 2 | 4
  label: string
  props: Record<string, unknown>
}

interface ComposerControlMenuItem {
  id: string
  label: string
  icon?: string
  disabled?: boolean
  active?: boolean
}

interface ComposerControlMenu {
  items: ComposerControlMenuItem[]
  selected: string
  label: string
}

interface ComposerControlLayout {
  zones: Record<ControlSlot, ComposerControlEntry[]>
  byType: (typeId: string) => ComposerControlEntry | null
  propsOf: (typeId: string) => Record<string, unknown>
}

const ZONES: ControlSlot[] = ['top', 'stage', 'bottom']

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function spanPercent(span: 1 | 2 | 4): number {
  if (span === 4) return 100
  if (span === 2) return 50
  return 25
}

function clampNumber(raw: unknown, min: number, max: number, fallback: number): number {
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/**
 * 把节点 data.controlLayout 清洗成按区（top/stage/bottom）分组的控件视图。
 * raw 非数组或清洗后为空时返回 null —— 调用方据此走既有 composer 渲染路径（老工作流零变化）。
 */
export function resolveComposerControlLayout(raw: unknown): ComposerControlLayout | null {
  const parsed = parseLayout(raw)
  if (!parsed || !parsed.length) return null
  const zones: Record<ControlSlot, ComposerControlEntry[]> = { top: [], stage: [], bottom: [] }
  for (const item of parsed) {
    const def = getControlType(item.typeId)
    zones[item.slot].push({
      placed: item,
      span: item.span,
      label: def ? def.label : item.typeId,
      props: item.props && typeof item.props === 'object' ? item.props : {},
    })
  }
  for (const slot of ZONES) zones[slot].sort((a, b) => a.placed.order - b.placed.order)
  const firstOf = (typeId: string): ComposerControlEntry | null => {
    for (const slot of ZONES) {
      const hit = zones[slot].find((e) => e.placed.typeId === typeId)
      if (hit) return hit
    }
    return null
  }
  return {
    zones,
    byType: firstOf,
    propsOf: (typeId: string) => firstOf(typeId)?.props ?? {},
  }
}

interface RawSubItem {
  label: string
  icon?: string
  enabled: boolean
  isDefault: boolean
}

function normalizeSubItems(raw: unknown): RawSubItem[] {
  if (!Array.isArray(raw)) return []
  const out: RawSubItem[] = []
  for (const it of raw) {
    if (!it || typeof it !== 'object') continue
    const rec = it as Record<string, unknown>
    const label = str(rec.label)
    if (!label) continue
    out.push({
      label,
      icon: str(rec.icon) || undefined,
      enabled: rec.enabled !== false,
      isDefault: rec.isDefault === true,
    })
  }
  return out
}

/**
 * 复合控件（下拉菜单）子项 → 真实菜单条目：按子项顺序保留启用项，选中项由 props.value
 * 优先、其次 isDefault、再其次首个启用项推出。
 */
export function composerControlMenu(layout: ComposerControlLayout | null, kind: 'auto' | 'model'): ComposerControlMenu | null {
  if (!layout) return null
  const typeId = kind === 'auto' ? 'dsh.auto-review' : 'dsh.model-select'
  const entry = layout.byType(typeId)
  if (!entry) return null
  const all = normalizeSubItems(entry.props.items)
  const enabled = all.filter((it) => it.enabled)
  const selected = str(entry.props.value) || all.find((it) => it.isDefault)?.label || enabled[0]?.label || ''
  const items: ComposerControlMenuItem[] = enabled.map((it, idx) => ({
    id: `ctl-${idx}`,
    label: it.label,
    icon: it.icon,
    active: it.label === selected,
  }))
  return { items, selected, label: selected }
}

interface ComposerControlRenderDeps {
  /** 既有底部工具按钮节点（由 workbench-panels 用 composerToolButton 构建）：plus/autoApprove/model/microphone/send */
  toolNodes: Record<string, VNodeChild>
  /** 渲染真实输入框（类名与交互回调由调用方绑定） */
  renderInput: (opts: { placeholder: string; rows: number; entry: ComposerControlEntry }) => VNodeChild
  /** 图标渲染（沿用壳图标库） */
  icon: (name: string) => VNodeChild
}

function textWidget(text: string, extra: Record<string, unknown> = {}): VNodeChild {
  return h('span', { class: 'an-wb-chat__ctl-text', 'data-composer-ctl-text': '', ...extra }, text)
}

function renderWidget(entry: ComposerControlEntry, deps: ComposerControlRenderDeps): VNodeChild {
  const p = entry.props
  const typeId = entry.placed.typeId
  switch (typeId) {
    case 'dsh.input': {
      const placeholder = str(p.placeholder) || '添加上下文，/ 使用命令和技能'
      const rows = clampNumber(p.rows, 1, 12, 1)
      return deps.renderInput({ placeholder, rows, entry })
    }
    case 'dsh.task-title': {
      const text = str(p.text)
      const limit = clampNumber(p.truncateLength, 1, 200, 40)
      const shown = text.length > limit ? `${text.slice(0, limit)}…` : text
      return h('span', { class: 'an-wb-chat__ctl-title', 'data-composer-ctl-text': '', title: text }, shown)
    }
    case 'dsh.progress-bar': {
      const value = clampNumber(p.value, 0, 100, 100)
      return h('span', {
        class: 'an-wb-chat__ctl-progress',
        role: 'progressbar',
        'aria-valuenow': String(value),
        'aria-valuemin': '0',
        'aria-valuemax': '100',
        'data-composer-ctl-progress': String(value),
      }, [h('span', { class: 'an-wb-chat__ctl-progress-fill', style: { width: `${value}%` } })])
    }
    case 'dsh.percent':
      return textWidget(str(p.text))
    case 'dsh.collapse': {
      const direction = str(p.direction) === 'up' ? 'up' : 'down'
      return h('span', { class: 'an-wb-chat__ctl-collapse', 'data-composer-ctl-collapse': direction }, [
        deps.icon(direction === 'up' ? 'chevronUp' : 'chevronDown'),
      ])
    }
    case 'dsh.btn-plus':
      return deps.toolNodes.plus ?? null
    case 'dsh.auto-review':
      return deps.toolNodes.autoApprove ?? null
    case 'dsh.model-select':
      return deps.toolNodes.model ?? null
    case 'dsh.mic':
      return deps.toolNodes.microphone ?? null
    case 'dsh.send':
      return deps.toolNodes.send ?? null
    case 'dsh.stat-rounds':
    case 'dsh.stat-tokens':
      return textWidget(str(p.text))
    case 'dsh.stat-ring': {
      const value = clampNumber(p.value, 0, 100, 0)
      return h('span', {
        class: 'an-wb-chat__ctl-ring',
        'data-composer-ctl-ring': String(value),
        style: { '--ctl-ring-pct': `${value}%` },
      }, `${value}%`)
    }
    default:
      return h('span', { class: 'an-wb-chat__ctl-unknown', 'data-composer-ctl-unknown': typeId }, typeId)
  }
}

/**
 * 按 top / stage / bottom 三区渲染真实 composer 控件：区内按 order 排布，span 映射 25/50/100% 宽度。
 * 无 controlLayout 时调用方根本不会进来，旧版面逐字节不变。
 */
export function renderComposerControlZones(
  layout: ComposerControlLayout,
  deps: ComposerControlRenderDeps,
): VNodeChild {
  return h('div', { class: 'an-wb-chat__ctl-layout', 'data-composer-controls': '' }, ZONES.map((slot) => {
    const entries = layout.zones[slot]
    return h('div', {
      class: ['an-wb-chat__ctl-zone', `is-${slot}`, entries.length ? '' : 'is-empty'],
      'data-composer-ctl-zone': slot,
    }, entries.map((entry) => h('div', {
      class: ['an-wb-chat__ctl', `is-${entry.placed.typeId.replace(/\./g, '-')}`],
      'data-composer-ctl': entry.placed.typeId,
      'data-composer-ctl-id': entry.placed.id,
      'data-composer-ctl-span': String(entry.span),
      style: { width: `${spanPercent(entry.span)}%` },
    }, [renderWidget(entry, deps)])))
  }))
}
