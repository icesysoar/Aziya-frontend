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
import { h, type VNodeChild } from 'vue'
import { parseMd, type MdInline } from './ui-md-lite.ts'
import { wbIcon } from './workbench-icons.ts'
import {
  normalizeSourceStatus,
  normalizeWorkbenchState,
  type EditorDocument,
  type EditorParams,
  type EditorTab,
  type SourceControlGraph,
  type SourceControlGraphEntry,
  type SourceControlGroup,
  type SourceControlItem,
  type SourceControlParams,
  type SourceControlReview,
  type WorkbenchAction,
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
  const ico = wbIcon(a.icon || (a.label ? '' : 'ellipsis'))
  const label = str(a.label)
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

function statusMeta(status: string): { cls: string; label: string } {
  if (status === '?') return { cls: 'is-untracked', label: 'U' }
  return { cls: `is-${status.toLowerCase()}`, label: status }
}

function fileIconName(item: SourceControlItem): string {
  if (item.icon) return item.icon
  const p = (str(item.path) || str(item.name)).toLowerCase()
  if (/\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/.test(p)) return 'image'
  if (/\.(ts|tsx|js|jsx|mjs|cjs|json|css|vue)$/.test(p)) return 'code'
  if (/\.(md|markdown)$/.test(p)) return 'markdown'
  return 'file'
}

function sourceRow(item: SourceControlItem, onSelect?: (id: string) => void): VNodeChild {
  const status = normalizeSourceStatus(item.status)
  const meta = status ? statusMeta(status) : null
  const iconName = fileIconName(item)
  return h('button', {
    type: 'button',
    class: ['an-wb-row', item.active ? 'is-active' : ''],
    title: str(item.path) || str(item.name),
    'data-item': item.id,
    onClick: () => call(onSelect, item.id),
  }, [
    h('span', { class: ['an-wb-row__icon', `is-${iconName}`] }, wbIcon(iconName)),
    h('span', { class: 'an-wb-row__name' }, str(item.name) || str(item.path)),
    item.stat ? h('span', { class: 'an-wb-row__stat' }, item.stat) : null,
    meta ? h('span', { class: ['an-wb-row__status', meta.cls], title: status || '' }, meta.label) : null,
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
      h('span', { class: 'an-wb-caret' }, wbIcon(expanded ? 'chevron-down' : 'chevron-right')),
      h('span', { class: 'an-wb-group__label' }, str(group.label) || group.id),
      h('span', { class: 'an-wb-count' }, String(count)),
    ]),
    expanded
      ? h('div', { class: 'an-wb-rows', role: 'list' }, (group.items || []).map((item) => sourceRow(item, p.onSelectItem)))
      : null,
  ])
}

function reviewSection(review: SourceControlReview | undefined): VNodeChild | null {
  if (!review) return null
  const collapsed = review.collapsed !== false
  return h('button', {
    type: 'button',
    class: ['an-wb-section__head', collapsed ? 'is-collapsed' : 'is-open'],
    'aria-expanded': collapsed ? 'false' : 'true',
    'data-review': 'section',
    onClick: () => call(review.onToggle),
  }, [
    h('span', { class: 'an-wb-caret' }, wbIcon(collapsed ? 'chevron-right' : 'chevron-down')),
    h('span', { class: 'an-wb-section__label' }, str(review.label) || '智能体审查'),
    review.hint ? h('span', { class: 'an-wb-section__hint' }, str(review.hint)) : null,
  ])
}

function graphRow(entry: SourceControlGraphEntry, graph: SourceControlGraph): VNodeChild {
  const refs = Array.isArray(entry.refs) ? entry.refs : []
  return h('button', {
    type: 'button',
    class: ['an-wb-graphrow', entry.active ? 'is-active' : '', entry.head ? 'is-head' : ''],
    title: str(entry.subject),
    'data-entry': entry.id,
    onClick: () => call(graph.onSelectEntry, entry.id),
  }, [
    h('span', { class: 'an-wb-graphrow__gutter', 'aria-hidden': 'true' }, [
      h('span', { class: 'an-wb-graphrow__line' }),
      h('span', { class: ['an-wb-graphrow__dot', entry.head ? 'is-head' : ''] }),
    ]),
    h('span', { class: 'an-wb-graphrow__subject' }, str(entry.subject)),
    h('span', { class: 'an-wb-graphrow__end' }, [
      ...refs.map((ref) => h('span', {
        class: ['an-wb-ref', `is-${str(ref.kind) || 'branch'}`],
        'data-ref': ref.id,
      }, [wbIcon('target', 'an-wb-ref__ico'), h('span', {}, str(ref.label) || ref.id)])),
      entry.icon ? h('span', { class: ['an-wb-graphrow__ico', `is-${entry.icon}`] }, wbIcon(entry.icon)) : null,
    ]),
  ])
}

function graphSection(graph: SourceControlGraph | undefined): VNodeChild | null {
  if (!graph) return null
  const entries = Array.isArray(graph.entries) ? graph.entries : []
  const toolbar = Array.isArray(graph.toolbar) ? graph.toolbar : []
  return h('section', { class: 'an-wb-graph', 'data-graph': 'section' }, [
    h('header', { class: 'an-wb-graph__head' }, [
      h('span', { class: 'an-wb-caret' }, wbIcon('chevron-down')),
      h('span', { class: 'an-wb-graph__title' }, str(graph.title) || '图形'),
      h('span', { class: 'an-wb__spacer' }),
      graph.autoLabel ? h('span', { class: 'an-wb-graph__auto' }, [wbIcon('branch'), h('span', {}, str(graph.autoLabel))]) : null,
      toolbar.length
        ? h('div', { class: 'an-wb-graph__tools' }, toolbar.map((a) => actionButton(a, (id) => call(graph.onToolbarAction, id))))
        : null,
    ]),
    entries.length
      ? h('div', { class: 'an-wb-graph__list', role: 'list' }, entries.map((entry) => graphRow(entry, graph)))
      : null,
  ])
}

function commitBlock(p: SourceControlParams, state: string): VNodeChild | null {
  const commit = p.commit
  if (!commit || state === 'loading' || state === 'error') return null
  const branchName = str(p.branch?.name)
  const fallbackPlaceholder = branchName ? `提交变更内容(Ctrl+Enter 在“${branchName}”提交)` : '提交变更内容(Ctrl+Enter 提交)'
  const submitLabel = str(commit.submitLabel) || '提交'
  const submitHint = commit.submitHint === undefined ? 'Ctrl+Enter' : str(commit.submitHint)
  const input = h('input', {
    class: 'an-wb-commit__input',
    type: 'text',
    value: str(commit.value),
    placeholder: str(commit.placeholder) || fallbackPlaceholder,
    disabled: !!commit.disabled || !!commit.busy,
    'aria-label': '提交信息',
    onInput: (ev: Event) => call(commit.onInput, (ev.target as HTMLInputElement | null)?.value ?? ''),
    onKeydown: (ev: KeyboardEvent) => { if (ev.key === 'Enter') call(commit.onSubmit) },
  })
  return h('div', { class: 'an-wb-commit' }, [
    h('div', { class: 'an-wb-commit__box' }, [
      input,
      commit.onGenerate
        ? h('button', {
            type: 'button',
            class: 'an-wb-commit__gen',
            title: str(commit.generateTitle) || '生成提交信息',
            'aria-label': str(commit.generateTitle) || '生成提交信息',
            onClick: () => call(commit.onGenerate),
          }, wbIcon('sparkle'))
        : null,
      commit.onMore
        ? h('button', {
            type: 'button',
            class: 'an-wb-commit__more',
            title: str(commit.moreTitle) || '更多提交选项',
            'aria-label': str(commit.moreTitle) || '更多提交选项',
            onClick: () => call(commit.onMore),
          }, wbIcon('chevron-down'))
        : null,
    ]),
    h('div', { class: ['an-wb-commit__bar', commit.onMore ? 'has-more' : ''] }, [
      h('button', {
        type: 'button',
        class: 'an-wb-btn an-wb-btn--primary an-wb-commit__btn',
        disabled: !!commit.disabled || !!commit.busy,
        title: submitLabel,
        onClick: () => call(commit.onSubmit),
      }, [
        wbIcon('check'),
        h('span', { class: 'an-wb-commit__label' }, commit.busy ? '…' : submitLabel),
        submitHint ? h('span', { class: 'an-wb-commit__hint' }, submitHint) : null,
      ]),
      commit.onMore
        ? h('button', {
            type: 'button',
            class: 'an-wb-btn an-wb-btn--primary an-wb-commit__drop',
            title: str(commit.moreTitle) || '更多提交选项',
            'aria-label': str(commit.moreTitle) || '更多提交选项',
            disabled: !!commit.disabled || !!commit.busy,
            onClick: () => call(commit.onMore),
          }, wbIcon('chevron-down'))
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
    const heading = str(p.heading) || '更改'
    parts.push(h('div', { class: 'an-wb-source__heading' }, [
      h('span', { class: 'an-wb-caret' }, wbIcon('chevron-down')),
      h('span', { class: 'an-wb-source__heading-label' }, heading),
    ]))
    const commitNode = commitBlock(p, state)
    if (commitNode) parts.push(commitNode)
    if (groups.length) {
      parts.push(h('div', { class: 'an-wb-scroll' }, groups.map((g) => sourceGroup(g, p))))
    } else {
      parts.push(h('div', { class: 'an-wb-scroll an-wb-scroll--empty' }, [
        h('div', { class: 'an-wb-state an-wb-state--empty' }, [
          h('strong', { class: 'an-wb-state__title' }, str(p.empty?.title) || '没有更改'),
          h('span', { class: 'an-wb-state__hint' }, str(p.empty?.hint) || '工作区是干净的'),
        ]),
      ]))
    }
    body = h('div', { class: 'an-wb-source__body' }, parts)
  }

  return h('div', {
    class: ['an-wb', 'an-wb-source', `an-wb--${state}`],
    'data-panel': 'workbench.sourceControl',
  }, [
    h('header', { class: 'an-wb__head' }, [
      h('strong', { class: 'an-wb__title' }, title),
      h('span', { class: 'an-wb__spacer' }),
      Array.isArray(p.toolbar) && p.toolbar.length
        ? h('div', { class: 'an-wb__tools' }, p.toolbar.map((a) => actionButton(a, (id) => call(p.onToolbarAction, id))))
        : null,
    ]),
    body,
    reviewSection(p.review),
    graphSection(p.graph),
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
        t.icon ? h('span', { class: 'an-wb-filetab__icon' }, wbIcon(t.icon)) : null,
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
