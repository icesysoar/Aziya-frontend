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
import { wbIcon, codicon } from './workbench-icons.ts'
import { highlightCodeHtml, renderMarkdownHtml } from './workbench-code.ts'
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
  type WorkbenchNotice,
} from './workbench-panel-types.ts'

function call(fn: unknown, ...args: unknown[]): void {
  if (typeof fn === 'function') (fn as (...a: unknown[]) => void)(...args)
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : v == null ? '' : String(v)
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
      ? h('details', { class: 'an-wb-notice__details' }, [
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
  const ico = codicon(a.icon) || wbIcon(a.icon || (label ? '' : 'ellipsis'))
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
      h('span', { class: 'an-wb-row__caret' }, wbIcon(item.expanded ? 'chevron-down' : 'chevron-right')),
      h('span', { class: ['an-wb-row__icon', 'is-folder'] }, wbIcon('folder')),
      h('span', { class: 'an-wb-row__name' }, str(item.name) || str(item.path)),
      typeof item.count === 'number' ? h('span', { class: 'an-wb-row__count' }, String(item.count)) : null,
    ])
  }
  if (item.kind === 'plain') {
    return h('div', { class: ['an-wb-row', 'an-wb-row--plain', depthCls], title: str(item.path) || str(item.name) || undefined }, [
      item.icon ? h('span', { class: ['an-wb-row__icon', `is-${item.icon}`] }, wbIcon(item.icon)) : null,
      h('span', { class: 'an-wb-row__name' }, str(item.name) || str(item.path)),
    ])
  }
  const status = normalizeSourceStatus(item.status)
  const meta = status ? statusMeta(status) : null
  const iconName = fileIconName(item)
  const children: VNodeChild[] = [
    h('span', { class: ['an-wb-row__icon', `is-${iconName}`] }, wbIcon(iconName)),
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
    }, str(a.label) ? str(a.label) : wbIcon(a.icon || 'ellipsis'))),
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
    h('span', { class: 'an-wb-caret' }, wbIcon(expanded ? 'chevron-down' : 'chevron-right')),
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
        }, str(a.label) || wbIcon(a.icon || 'ellipsis')))),
      ])
    : head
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
      review.prompt.onMenu
        ? h('button', {
            type: 'button',
            class: 'an-wb-review__prompt-menu',
            title: '切换审查任务',
            'aria-label': '切换审查任务',
            'data-prompt': 'menu',
            onClick: () => call(review.prompt?.onMenu),
          }, wbIcon('chevron-down'))
        : null,
    ]))
  }
  if (str(review.description)) {
    parts.push(h('div', { class: 'an-wb-review__desc', role: 'status' }, str(review.description)))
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
      h('span', { class: 'an-wb-caret' }, wbIcon(collapsed ? 'chevron-right' : 'chevron-down')),
      h('span', { class: 'an-wb-section__label' }, str(review.label) || '智能体审查'),
    ]),
    collapsed ? null : h('div', { class: 'an-wb-review__body' }, parts),
  ])
}

function graphHoverCard(entry: SourceControlGraphEntry): VNodeChild | null {
  const hover = entry.hover
  if (!hover) return null
  const body = Array.isArray(hover.body) ? hover.body : []
  const refs = Array.isArray(hover.refs) ? hover.refs : []
  return h('div', { class: 'an-wb-graphrow__hover', 'data-graph-hover': entry.id }, [
    h('div', { class: 'an-wb-graphrow__hover-head' }, [
      h('span', {}, str(hover.author) || ''),
      h('span', { class: 'an-wb-graphrow__hover-date' }, str(hover.date) || ''),
    ]),
    h('div', { class: 'an-wb-graphrow__hover-subject' }, str(hover.subject) || str(entry.subject)),
    ...body.map((line) => h('div', { class: 'an-wb-graphrow__hover-line' }, str(line))),
    str(hover.files) ? h('div', { class: 'an-wb-graphrow__hover-stat' }, str(hover.files)) : null,
    refs.length || str(hover.hash)
      ? h('div', { class: 'an-wb-graphrow__hover-tail' }, [
          ...refs.map((ref) => h('span', { class: ['an-wb-ref', 'is-branch'] }, [wbIcon('target', 'an-wb-ref__ico'), h('span', {}, str(ref))])),
          str(hover.hash) ? h('span', { class: 'an-wb-graphrow__hover-hash' }, str(hover.hash)) : null,
        ])
      : null,
  ])
}

function graphRow(entry: SourceControlGraphEntry, graph: SourceControlGraph): VNodeChild {
  const refs = Array.isArray(entry.refs) ? entry.refs : []
  const files = Array.isArray(entry.files) ? entry.files : []
  const expanded = entry.expanded === true
  const tone = entry.tone || (entry.head ? 'primary' : 'muted')
  const row = h('button', {
    type: 'button',
    class: ['an-wb-graphrow', entry.active ? 'is-active' : '', entry.head ? 'is-head' : '', `is-tone-${tone}`],
    title: str(entry.subject),
    'data-entry': entry.id,
    'aria-expanded': graph.onToggleEntry && files.length ? (expanded ? 'true' : 'false') : undefined,
    onMouseenter: () => call(graph.onHoverEntry, entry.id),
    onClick: () => call(graph.onToggleEntry || graph.onSelectEntry, entry.id),
  }, [
    files.length ? h('span', { class: 'an-wb-graphrow__caret', 'aria-hidden': 'true' }, wbIcon(expanded ? 'chevron-down' : 'chevron-right')) : null,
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
  const fileRows = expanded && files.length
    ? h('div', { class: 'an-wb-graphrow__files', role: 'list' }, files.map((f) => {
        const status = statusMeta(str(f.status))
        // 原版 resourceLabel.setFile：文件类型字形 + 文件名 + 目录描述（description）
        const fullPath = str(f.path) || f.id
        const name = str(f.name) || fullPath.split(/[\\/]/).pop() || fullPath
        const dir = str(f.dir) || (fullPath.includes('/') || fullPath.includes('\\') ? fullPath.replace(/[\\/][^\\/]*$/, '') : '')
        const kind = fileIconName({ path: fullPath, icon: f.icon })
        const glyph = kind === 'code' ? 'fileCode' : kind === 'markdown' ? 'fileText' : 'file'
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
            h('span', { class: ['an-wb-graphfile__icon', `is-${kind}`] }, codicon(glyph, 'an-wb-graphfile__glyph') || wbIcon(kind)),
            h('span', { class: 'an-wb-graphfile__name' }, name),
            dir ? h('span', { class: 'an-wb-graphfile__dir' }, dir) : null,
          ]),
          str(f.status) ? h('span', { class: ['an-wb-graphfile__status', status.cls] }, status.label) : null,
        ])
      }))
    : null
  return h('div', { class: ['an-wb-graphrow__wrap', expanded ? 'is-expanded' : ''] }, [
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
    h('span', { class: 'an-wb-caret' }, wbIcon(collapsed ? 'chevron-right' : 'chevron-down')),
    h('span', { class: 'an-wb-graph__title' }, str(graph.title) || '图形'),
  ])
  const toolsNode = toolbar.length
    ? h('div', { class: 'an-wb-graph__tools' }, toolbar.map((a) => actionButton(a, (id) => call(graph.onToolbarAction, id))))
    : null
  return h('section', { class: ['an-wb-graph', collapsed ? 'is-collapsed' : 'is-open'], 'data-graph': 'section' }, [
    h('div', { class: 'an-wb-graph__bar' }, [head, h('span', { class: 'an-wb__spacer' }), toolsNode]),
    !collapsed && entries.length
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
        disabled: submitDisabled,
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
            disabled: submitDisabled,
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
    // 原版骨架：顶层「更改」区（提交框 + 文件分组）整段可折叠；无 changes 参数时保持旧骨架
    const changes = p.changes
    const changesCollapsed = changes?.collapsed === true
    const changesHead = changes
      ? h('button', {
          type: 'button',
          class: 'an-wb-changes__head',
          'aria-expanded': changesCollapsed ? 'false' : 'true',
          'data-changes': 'head',
          onClick: () => call(changes.onToggle),
        }, [
          h('span', { class: 'an-wb-caret' }, wbIcon(changesCollapsed ? 'chevron-right' : 'chevron-down')),
          h('span', { class: 'an-wb-changes__label' }, '更改'),
        ])
      : null
    if (changesHead) parts.push(changesHead)
    if (!changesCollapsed) {
      const commitNode = commitBlock(p, state)
      if (commitNode) parts.push(commitNode)
    }
    const scrollParts: VNodeChild[] = []
    if (!changesCollapsed) {
      if (groups.length) scrollParts.push(...groups.map((g) => sourceGroup(g, p)))
      else {
        scrollParts.push(h('div', { class: 'an-wb-state an-wb-state--empty' }, [
          h('strong', { class: 'an-wb-state__title' }, str(p.empty?.title) || '没有更改'),
          h('span', { class: 'an-wb-state__hint' }, str(p.empty?.hint) || '工作区是干净的'),
        ]))
      }
    }
    const reviewNode = reviewSection(p.review)
    if (reviewNode) scrollParts.push(reviewNode)
    const graphNode = graphSection(p.graph)
    if (graphNode) scrollParts.push(graphNode)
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
      Array.isArray(p.toolbar) && p.toolbar.length
        ? h('div', { class: 'an-wb__tools' }, p.toolbar.map((a) => actionButton(a, (id) => call(p.onToolbarAction, id))))
        : null,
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
        onKeyUp: (ev: Event) => { const el = ev.target as HTMLTextAreaElement | null; if (el) call(doc.onCaret, caretOf(el)) },
        onClick: (ev: Event) => { const el = ev.target as HTMLTextAreaElement | null; if (el) call(doc.onCaret, caretOf(el)) },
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
      Array.isArray(p.toolbar) && p.toolbar.length
        ? h('div', { class: 'an-wb__tools' }, p.toolbar.map((a) => actionButton(a, (id) => call(p.onToolbarAction, id))))
        : null,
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
          }, wbIcon('chevron-right')),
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

/** 给 `ctx.panels` 用的两组渲染函数（名字与 WORKBENCH_PANELS[].render 对齐） */
export const shellWorkbenchPanels = {
  sourceControl: renderSourceControl,
  editor: renderEditor,
} as const

export type ShellWorkbenchPanelsApi = typeof shellWorkbenchPanels
