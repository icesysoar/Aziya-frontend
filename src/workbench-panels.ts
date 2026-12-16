/**
 * workbench-panels.ts —— 官方「工作台面板」渲染函数（包调它，不自己写 CSS）
 * ============================================================================
 * 用法（包内 renderBoard，包继续自己调渲染函数，返回壳给的 VNode）：
 *   import type { PackageContext } from ...
 *   renderBoard(view) { return ctx.panels.sourceControl({ views, activeView, groups, ...回调 }) }
 *   renderBoard(view) { return ctx.panels.editor({ tabs, activeTab, document, ...回调 }) }
 *
 * 边界：
 *   · 这里只吃业务数据/语义枚举/回调；不接收 className/style/HTML；DOM 结构与类名归壳；
 *   · 颜色只用壳 `--an-*` 语义 token（见 workbench-panels.css），明暗/高对比自动跟随；
 *   · 交互靠回调（onSelectView/onSelectItem/onToggleGroup/onCommit/onToolbarAction/onEmptyAction）。
 */
import { h, type VNodeChild } from 'vue'
import { parseMd, type MdInline } from './ui-md-lite.ts'
import {
  normalizeSourceStatus,
  normalizeWorkbenchState,
  type EditorDocument,
  type EditorParams,
  type EditorTab,
  type SourceControlGroup,
  type SourceControlItem,
  type SourceControlParams,
  type WorkbenchAction,
  type WorkbenchViewTab,
} from './workbench-panel-types.ts'

function call(fn: unknown, ...args: unknown[]): void {
  if (typeof fn === 'function') (fn as (...a: unknown[]) => void)(...args)
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : v == null ? '' : String(v)
}

function inlineNodes(inline: MdInline): VNodeChild[] {
  return inline.map((span) => {
    if (span.code) return h('code', { class: 'an-wb-md__code' }, span.text)
    if (span.strong) return h('strong', {}, span.text)
    return h('span', {}, span.text)
  })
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

function actionButton(a: WorkbenchAction, onAction: (id: string) => void): VNodeChild {
  const cls = ['an-wb-iconbtn']
  if (a.primary) cls.push('an-wb-iconbtn--primary')
  if (a.danger) cls.push('an-wb-iconbtn--danger')
  if (a.active) cls.push('is-active')
  const label = str(a.label) || (a.icon ? '◈' : '·')
  return h('button', {
    type: 'button',
    class: cls,
    title: str(a.title) || str(a.label) || a.id,
    'aria-label': str(a.title) || str(a.label) || a.id,
    'data-action': a.id,
    disabled: !!a.disabled,
    onClick: () => call(onAction, a.id),
  }, [h('span', { class: 'an-wb-iconbtn__glyph', 'data-icon': str(a.icon) || undefined }, label)])
}

function viewTabs(views: WorkbenchViewTab[], activeView: string, onSelect?: (id: string) => void): VNodeChild | null {
  if (!Array.isArray(views) || !views.length) return null
  return h('div', { class: 'an-wb-views', role: 'tablist' }, views.map((v) => {
    const active = v.active === true || (activeView ? v.id === activeView : false)
    return h('button', {
      type: 'button',
      role: 'tab',
      class: ['an-wb-viewtab', active ? 'is-active' : ''],
      title: str(v.label) || v.id,
      'aria-selected': active ? 'true' : 'false',
      'data-view': v.id,
      onClick: () => call(onSelect, v.id),
    }, [
      h('span', { class: 'an-wb-viewtab__label' }, str(v.label) || v.id),
      v.badge != null && v.badge !== '' ? h('span', { class: 'an-wb-badge' }, str(v.badge)) : null,
    ])
  }))
}

const BRANCH_STATES = ['clean', 'changes', 'conflict', 'detached'] as const

function normalizeBranchState(state: unknown): (typeof BRANCH_STATES)[number] {
  return typeof state === 'string' && (BRANCH_STATES as readonly string[]).includes(state)
    ? state as (typeof BRANCH_STATES)[number]
    : 'clean'
}

function branchChip(branch: SourceControlParams['branch']): VNodeChild | null {
  if (!branch || !branch.name) return null
  const state = normalizeBranchState(branch.state)
  const meta: string[] = []
  if (typeof branch.ahead === 'number' && branch.ahead > 0) meta.push(`↑${branch.ahead}`)
  if (typeof branch.behind === 'number' && branch.behind > 0) meta.push(`↓${branch.behind}`)
  return h('span', {
    class: ['an-wb-branch', `is-${state}`],
    title: branch.name,
    'data-branch-state': state,
  }, [
    h('span', { class: 'an-wb-branch__dot' }),
    h('span', { class: 'an-wb-branch__name' }, branch.name),
    meta.length ? h('span', { class: 'an-wb-branch__meta' }, meta.join(' ')) : null,
  ])
}

function statusBadge(item: SourceControlItem): VNodeChild | null {
  const status = normalizeSourceStatus(item.status)
  if (!status) return null
  const label = status === '?' ? 'U' : status
  return h('span', { class: ['an-wb-status', `is-${status === '?' ? 'untracked' : status.toLowerCase()}`], title: status }, label)
}

function sourceRow(item: SourceControlItem, onSelect?: (id: string) => void): VNodeChild {
  const name = str(item.name) || str(item.path)
  return h('button', {
    type: 'button',
    class: ['an-wb-row', item.active ? 'is-active' : ''],
    title: str(item.path) || name,
    'data-item': item.id,
    onClick: () => call(onSelect, item.id),
  }, [
    statusBadge(item),
    h('span', { class: 'an-wb-row__name' }, name),
    item.stat ? h('span', { class: 'an-wb-row__stat' }, item.stat) : null,
  ])
}

function sourceGroup(group: SourceControlGroup, p: SourceControlParams): VNodeChild {
  const expanded = group.expanded !== false
  const count = typeof group.count === 'number' ? group.count : (group.items || []).length
  return h('section', { class: ['an-wb-group', expanded ? 'is-open' : 'is-closed'], 'data-group': group.id }, [
    h('button', {
      type: 'button',
      class: 'an-wb-group__head',
      'aria-expanded': expanded ? 'true' : 'false',
      onClick: () => call(p.onToggleGroup, group.id),
    }, [
      h('span', { class: 'an-wb-caret', 'aria-hidden': 'true' }, expanded ? '▾' : '▸'),
      h('span', { class: 'an-wb-group__label' }, str(group.label) || group.id),
      h('span', { class: 'an-wb-group__count' }, String(count)),
    ]),
    expanded
      ? h('div', { class: 'an-wb-rows', role: 'list' }, (group.items || []).map((item) => sourceRow(item, p.onSelectItem)))
      : null,
  ])
}

function renderSourceControl(params: SourceControlParams): VNodeChild {
  const p = params || {}
  const state = normalizeWorkbenchState(p.state)
  const views = Array.isArray(p.views) ? p.views : []
  const activeView = str(p.activeView) || (views.find((v) => v.active)?.id ?? views[0]?.id ?? '')
  const groups = Array.isArray(p.groups) ? p.groups : []
  const title = str(p.title) || views.find((v) => v.id === activeView)?.label || '源代码管理'

  let body: VNodeChild
  const stateNode = stateBlock(state, str(p.error), str(p.loadingText), p.empty)
  if (stateNode) body = stateNode
  else if (!groups.length) body = stateBlock('empty', '', '', p.empty || { title: '没有更改', hint: '工作区是干净的' }) as VNodeChild
  else body = h('div', { class: 'an-wb-scroll' }, groups.map((g) => sourceGroup(g, p)))

  const commit = p.commit
  const commitNode = commit && state !== 'loading' && state !== 'error'
    ? h('div', { class: 'an-wb-commit' }, [
        h('input', {
          class: 'an-wb-commit__input',
          type: 'text',
          value: str(commit.value),
          placeholder: str(commit.placeholder) || '提交信息',
          disabled: !!commit.disabled || !!commit.busy,
          'aria-label': '提交信息',
          onInput: (ev: Event) => call(commit.onInput, (ev.target as HTMLInputElement | null)?.value ?? ''),
          onKeydown: (ev: KeyboardEvent) => { if (ev.key === 'Enter') call(commit.onSubmit) },
        }),
        h('button', {
          type: 'button',
          class: 'an-wb-btn an-wb-btn--primary an-wb-commit__btn',
          disabled: !!commit.disabled || !!commit.busy,
          title: '提交',
          onClick: () => call(commit.onSubmit),
        }, commit.busy ? '…' : '✓'),
      ])
    : null

  return h('div', {
    class: ['an-wb', 'an-wb-source', `an-wb--${state}`],
    'data-panel': 'workbench.sourceControl',
  }, [
    h('header', { class: 'an-wb__head' }, [
      views.length
        ? viewTabs(views, activeView, p.onSelectView)
        : h('strong', { class: 'an-wb__title' }, title),
      branchChip(p.branch),
      h('span', { class: 'an-wb__spacer' }),
      Array.isArray(p.toolbar) && p.toolbar.length
        ? h('div', { class: 'an-wb__tools' }, p.toolbar.map((a) => actionButton(a, (id) => call(p.onToolbarAction, id))))
        : null,
    ]),
    commitNode,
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
        t.icon ? h('span', { class: 'an-wb-filetab__icon', 'data-icon': t.icon }, '◈') : null,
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
  const blocks = parseMd(source)
  if (!blocks.length) return h('div', { class: 'an-wb-md' })
  return h('div', { class: 'an-wb-md' }, blocks.map((b) => {
    if (b.type === 'h') {
      const level = Math.min(6, Math.max(1, b.level))
      return h(`h${level}`, { class: `an-wb-md__h${level}` }, inlineNodes(b.inline))
    }
    if (b.type === 'ul') return h('ul', { class: 'an-wb-md__list' }, b.items.map((it) => h('li', {}, inlineNodes(it))))
    if (b.type === 'ol') return h('ol', { class: 'an-wb-md__list' }, b.items.map((it) => h('li', {}, inlineNodes(it))))
    return h('p', { class: 'an-wb-md__p' }, inlineNodes(b.inline))
  }))
}

function renderCodeDoc(doc: Extract<EditorDocument, { kind: 'code' }>): VNodeChild {
  const lines = Array.isArray(doc.lines) ? doc.lines : String(doc.lines ?? '').replace(/\r\n/g, '\n').split('\n')
  const start = Number.isFinite(Number(doc.startLine)) ? Math.max(1, Math.floor(Number(doc.startLine))) : 1
  return h('div', { class: ['an-wb-code', doc.readOnly ? 'is-readonly' : ''], 'data-language': doc.language || undefined }, lines.map((line, i) =>
    h('div', { class: 'an-wb-code__row' }, [
      h('span', { class: 'an-wb-code__no', 'aria-hidden': 'true' }, String(start + i)),
      h('span', { class: 'an-wb-code__line' }, line === '' ? '\u00a0' : line),
    ]),
  ))
}

function renderDiffDoc(doc: Extract<EditorDocument, { kind: 'diff' }>): VNodeChild {
  const lines = Array.isArray(doc.lines) ? doc.lines : []
  return h('div', { class: 'an-wb-diff' }, [
    doc.file ? h('div', { class: 'an-wb-diff__file' }, doc.file) : null,
    h('div', { class: 'an-wb-diff__lines' }, lines.map((ln) => {
      const kind = ln.kind || 'ctx'
      const sign = kind === 'add' ? '+' : kind === 'del' ? '-' : ''
      return h('div', { class: ['an-wb-diff__line', `is-${kind}`] }, [
        h('span', { class: 'an-wb-diff__no', 'aria-hidden': 'true' }, ln.oldNo != null ? String(ln.oldNo) : ''),
        h('span', { class: 'an-wb-diff__no', 'aria-hidden': 'true' }, ln.newNo != null ? String(ln.newNo) : ''),
        h('span', { class: 'an-wb-diff__sign', 'aria-hidden': 'true' }, sign),
        h('span', { class: 'an-wb-diff__text' }, ln.text === '' ? '\u00a0' : ln.text),
      ])
    })),
  ])
}

function renderEditorDoc(doc: EditorDocument | null | undefined, params: EditorParams): VNodeChild | null {
  if (!doc || typeof doc !== 'object') return null
  if (doc.kind === 'markdown') return renderMarkdownDoc(str((doc as { source?: unknown }).source))
  if (doc.kind === 'diff') return renderDiffDoc(doc)
  if (doc.kind === 'code') return renderCodeDoc(doc)
  return null
}

function emptyActions(actions: WorkbenchAction[] | undefined, onAction?: (id: string) => void): VNodeChild | null {
  if (!Array.isArray(actions) || !actions.length) return null
  return h('div', { class: 'an-wb-empty__actions' }, actions.map((a) =>
    h('button', {
      type: 'button',
      class: ['an-wb-empty__action', a.primary ? 'an-wb-empty__action--primary' : ''],
      disabled: !!a.disabled,
      'data-action': a.id,
      title: str(a.title) || str(a.label) || a.id,
      onClick: () => call(onAction, a.id),
    }, [a.icon ? h('span', { class: 'an-wb-empty__action-icon', 'data-icon': str(a.icon) }, '◈') : null, h('span', {}, str(a.label) || a.id)]),
  ))
}

function renderEditor(params: EditorParams): VNodeChild {
  const p = params || {}
  const state = normalizeWorkbenchState(p.state)
  const tabs = Array.isArray(p.tabs) ? p.tabs : []
  const title = str(p.title) || tabs.find((t) => t.id === str(p.activeTab) || t.active)?.title || '代码编辑器'

  const emptyNode = (): VNodeChild => h('div', { class: 'an-wb-state an-wb-state--empty an-wb-editor__empty' }, [
    h('strong', { class: 'an-wb-state__title' }, str(p.empty?.title) || (state === 'empty' ? '暂无内容' : '没有打开的文件')),
    p.empty?.hint ? h('span', { class: 'an-wb-state__hint' }, str(p.empty.hint)) : null,
    emptyActions(p.empty?.actions, p.onEmptyAction),
  ])

  let body: VNodeChild
  if (state === 'loading' || state === 'error') body = stateBlock(state, str(p.error), str(p.loadingText), p.empty) as VNodeChild
  else if (state === 'empty') body = emptyNode()
  else {
    const docNode = renderEditorDoc(p.document, p)
    body = docNode ? h('div', { class: 'an-wb-editor__doc' }, docNode) : emptyNode()
  }

  return h('div', {
    class: ['an-wb', 'an-wb-editor', `an-wb--${state}`],
    'data-panel': 'workbench.editor',
  }, [
    h('header', { class: 'an-wb__head an-wb-editor__head' }, [
      editorTabs(p) || h('strong', { class: 'an-wb__title' }, title),
      h('span', { class: 'an-wb__spacer' }),
      Array.isArray(p.toolbar) && p.toolbar.length
        ? h('div', { class: 'an-wb__tools' }, p.toolbar.map((a) => actionButton(a, (id) => call(p.onToolbarAction, id))))
        : null,
    ]),
    h('div', { class: 'an-wb-editor__body' }, [body]),
  ])
}

/** 给 `ctx.panels` 用的两组渲染函数（名字与 WORKBENCH_PANELS[].render 对齐） */
export const shellWorkbenchPanels = {
  sourceControl: renderSourceControl,
  editor: renderEditor,
} as const

export type ShellWorkbenchPanelsApi = typeof shellWorkbenchPanels
