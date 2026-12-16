import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { VNode } from 'vue'
import {
  WORKBENCH_PANELS,
  WORKBENCH_PANEL_STATES,
  illegalWorkbenchParams,
} from './workbench-panel-types.ts'
import { shellWorkbenchPanels } from './workbench-panels.ts'

/* 官方工作台面板渲染函数的契约测试：骨架结构 / 状态 / 回调 / 参数边界 / 样式只走壳 token。 */

function walk(node: unknown, visit: (v: VNode) => void): void {
  if (Array.isArray(node)) { for (const n of node) walk(n, visit); return }
  if (!node || typeof node !== 'object') return
  const v = node as VNode
  visit(v)
  if (Array.isArray(v.children)) walk(v.children, visit)
  else if (typeof v.children === 'object' && v.children) {
    const ch = (v.children as { default?: () => unknown }).default?.()
    if (ch !== undefined) walk(ch, visit)
  }
}

function allText(vnode: unknown): string {
  const parts: string[] = []
  const collect = (n: unknown): void => {
    if (typeof n === 'string' || typeof n === 'number') { parts.push(String(n)); return }
    if (Array.isArray(n)) { for (const x of n) collect(x); return }
    if (!n || typeof n !== 'object') return
    const v = n as VNode
    collect(v.children)
  }
  collect(vnode)
  return parts.join(' ')
}

function findAll(vnode: unknown, pred: (v: VNode) => boolean): VNode[] {
  const out: VNode[] = []
  walk(vnode, (v) => { if (pred(v)) out.push(v) })
  return out
}

function classOf(v: VNode): string {
  const c = (v.props as { class?: unknown } | null)?.class
  if (typeof c === 'string') return c
  if (Array.isArray(c)) return c.filter(Boolean).join(' ')
  return ''
}

describe('工作台面板类型目录（壳官方唯一真相源）', () => {
  it('登记 sourceControl / editor 两型，状态集合统一四态', () => {
    expect(Object.keys(WORKBENCH_PANELS).sort()).toEqual(['workbench.editor', 'workbench.sourceControl'])
    for (const spec of Object.values(WORKBENCH_PANELS)) {
      expect(spec.states).toEqual(WORKBENCH_PANEL_STATES)
      expect(spec.params.length).toBeGreaterThan(5)
      expect(spec.render in shellWorkbenchPanels).toBe(true)
    }
  })

  it('参数边界：收业务数据/状态/回调；class / style / 任意 HTML 插槽被点名非法', () => {
    expect(illegalWorkbenchParams('workbench.editor', { tabs: [], activeTab: 'a', document: null, onSelectTab: () => {} })).toEqual([])
    expect(illegalWorkbenchParams('workbench.sourceControl', { groups: [], onSelectItem: () => {} })).toEqual([])
    expect(illegalWorkbenchParams('workbench.editor', { className: 'x', style: 'color:red', html: '<b>' }).sort()).toEqual(['className', 'html', 'style'])
    expect(illegalWorkbenchParams('workbench.sourceControl', { css: '.x{}' })).toEqual(['css'])
  })
})

describe('workbench.sourceControl 渲染', () => {
  const base = () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.sourceControl({
      views: [{ id: 'git', label: '源代码管理', badge: 17 }, { id: 'explorer', label: '资源管理器' }],
      activeView: 'git',
      onSelectView: (id) => calls.push(`view:${id}`),
      branch: { name: 'main', state: 'changes', ahead: 2 },
      toolbar: [{ id: 'refresh', title: '刷新', icon: 'refresh' }, { id: 'more', title: '更多' }],
      onToolbarAction: (id) => calls.push(`tool:${id}`),
      commit: { value: '发车', placeholder: '提交信息', onInput: (v) => calls.push(`commit-in:${v}`), onSubmit: () => calls.push('commit-out') },
      groups: [{ id: 'changes', label: '更改', count: 2, expanded: true, items: [
        { id: 'a', path: 'src/a.ts', name: 'src/a.ts', status: 'M', stat: '+8 -2' },
        { id: 'b', path: 'src/new.ts', name: 'src/new.ts', status: 'A' },
      ] }],
      onSelectItem: (id) => calls.push(`item:${id}`),
      onToggleGroup: (id) => calls.push(`group:${id}`),
    }) as unknown as VNode
    return { vnode, calls }
  }

  it('骨架：根带 data-panel、视图页签、分支芯片、提交行、分组与文件行（含状态/统计）', () => {
    const { vnode } = base()
    expect((vnode.props as any)['data-panel']).toBe('workbench.sourceControl')
    expect(classOf(vnode)).toContain('an-wb-source')
    const text = allText(vnode)
    for (const s of ['源代码管理', '资源管理器', '17', 'main', '↑2', '更改', 'src/a.ts', '+8 -2', 'src/new.ts']) expect(text).toContain(s)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-status') && classOf(v).includes('is-m')).length).toBe(1)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-status') && classOf(v).includes('is-a')).length).toBe(1)
    const activeTab = findAll(vnode, (v) => classOf(v).includes('an-wb-viewtab') && classOf(v).includes('is-active'))
    expect(activeTab.length).toBe(1)
  })

  it('回调：点页签/工具按钮/文件行/折叠/提交都只回传 id 或值，不把 DOM 抛给包', () => {
    const { vnode, calls } = base()
    const viewBtn = findAll(vnode, (v) => (v.props as any)?.['data-view'] === 'explorer')[0]
    ;(viewBtn.props as any).onClick()
    const toolBtn = findAll(vnode, (v) => (v.props as any)?.['data-action'] === 'refresh')[0]
    ;(toolBtn.props as any).onClick()
    const row = findAll(vnode, (v) => (v.props as any)?.['data-item'] === 'b')[0]
    ;(row.props as any).onClick()
    const groupHead = findAll(vnode, (v) => classOf(v).includes('an-wb-group__head'))[0]
    ;(groupHead.props as any).onClick()
    const input = findAll(vnode, (v) => v.type === 'input')[0]
    ;(input.props as any).onInput({ target: { value: '新消息' } })
    const submit = findAll(vnode, (v) => classOf(v).includes('an-wb-commit__btn'))[0]
    ;(submit.props as any).onClick()
    expect(calls).toEqual(['view:explorer', 'tool:refresh', 'item:b', 'group:changes', 'commit-in:新消息', 'commit-out'])
  })

  it('状态：loading / error / empty 三态都出统一状态块，且不再渲染文件行', () => {
    const loading = allText(shellWorkbenchPanels.sourceControl({ state: 'loading', loadingText: '正在读更改…' }))
    expect(loading).toContain('正在读更改…')
    const error = shellWorkbenchPanels.sourceControl({ state: 'error', error: '读不到 git 状态' })
    expect(allText(error)).toContain('读不到 git 状态')
    expect(classOf(findAll(error, (v) => classOf(v).includes('an-wb-state--error'))[0])).toContain('an-wb-state--error')
    const empty = shellWorkbenchPanels.sourceControl({ state: 'empty', empty: { title: '没有更改', hint: '工作区是干净的' } })
    expect(allText(empty)).toContain('没有更改')
    expect(allText(empty)).toContain('工作区是干净的')
    const noGroups = shellWorkbenchPanels.sourceControl({ groups: [] })
    expect(allText(noGroups)).toContain('没有更改')
  })
})

describe('workbench.editor 渲染', () => {
  it('标签栏 + 工具条：多标签只高亮 active，脏标记与关闭按钮由壳给', () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.editor({
      tabs: [
        { id: 'contract', title: 'PACKAGE-CONTRACT.md', icon: 'markdown', active: true, dirty: true },
        { id: 'index', title: 'index.ts', icon: 'typescript' },
      ],
      activeTab: 'contract',
      onSelectTab: (id) => calls.push(`tab:${id}`),
      onCloseTab: (id) => calls.push(`close:${id}`),
      toolbar: [{ id: 'preview', title: '预览', active: true }, { id: 'readonly', title: '只读', icon: 'lock' }],
      onToolbarAction: (id) => calls.push(`tool:${id}`),
      document: { kind: 'markdown', source: '# 标题\n\n这是 **粗体** 与 `code`\n\n- 条目一\n- 条目二' },
    }) as unknown as VNode
    expect((vnode.props as any)['data-panel']).toBe('workbench.editor')
    expect(classOf(vnode)).toContain('an-wb-editor')
    const text = allText(vnode)
    for (const s of ['PACKAGE-CONTRACT.md', 'index.ts', '标题', '粗体', 'code', '条目一', '条目二']) expect(text).toContain(s)
    const tabs = findAll(vnode, (v) => classOf(v).includes('an-wb-filetab'))
    expect(tabs.filter((t) => classOf(t).includes('is-active')).length).toBe(1)
    expect(tabs.filter((t) => classOf(t).includes('is-dirty')).length).toBe(1)
    expect(findAll(vnode, (v) => v.type === 'strong').length).toBe(1)
    expect(findAll(vnode, (v) => v.type === 'code' && classOf(v).includes('an-wb-md__code')).length).toBe(1)
    const tabButtons = findAll(vnode, (v) => classOf(v).includes('an-wb-filetab__main'))
    ;(tabButtons[1].props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-action'] === 'preview')[0].props as any).onClick()
    expect(calls).toEqual(['tab:index', 'tool:preview'])
  })

  it('document=code：行号从 startLine 起、逐行渲染、readOnly 上根类', () => {
    const vnode = shellWorkbenchPanels.editor({ tabs: [{ id: 'a', title: 'a.ts', active: true }], document: { kind: 'code', language: 'ts', lines: ['const a = 1', 'const b = 2'], startLine: 10, readOnly: true } })
    const rows = findAll(vnode, (v) => classOf(v).includes('an-wb-code__row'))
    expect(rows.length).toBe(2)
    expect(allText(vnode)).toContain('10')
    expect(allText(vnode)).toContain('11')
    expect(allText(vnode)).toContain('const b = 2')
    expect(classOf(findAll(vnode, (v) => classOf(v).includes('an-wb-code'))[0])).toContain('is-readonly')
  })

  it('document=diff：新增/删除/hunk 行走各自状态类', () => {
    const vnode = shellWorkbenchPanels.editor({ document: { kind: 'diff', file: 'src/a.ts', lines: [
      { kind: 'hunk', text: '@@ -1,2 +1,2 @@' },
      { kind: 'del', text: 'old', oldNo: 1, newNo: '' },
      { kind: 'add', text: 'new', oldNo: '', newNo: 1 },
      { kind: 'ctx', text: 'same', oldNo: 2, newNo: 2 },
    ] } })
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-diff__line') && classOf(v).includes('is-add')).length).toBe(1)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-diff__line') && classOf(v).includes('is-del')).length).toBe(1)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-diff__line') && classOf(v).includes('is-hunk')).length).toBe(1)
    expect(allText(vnode)).toContain('src/a.ts')
  })

  it('空态：给 actions 出入口按钮（如 与 AI 对话 / Editor 内 AI 编码），点击回传 id', () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.editor({
      state: 'empty',
      empty: { title: '没有打开的文件', hint: '选一个文件开始', actions: [
        { id: 'chat', label: '与 AI 对话', primary: true },
        { id: 'edit', label: 'Editor 内 AI 编码' },
      ] },
      onEmptyAction: (id) => calls.push(id),
    })
    expect(allText(vnode)).toContain('与 AI 对话')
    expect(allText(vnode)).toContain('Editor 内 AI 编码')
    const btns = findAll(vnode, (v) => classOf(v).split(/\s+/).includes('an-wb-empty__action'))
    expect(btns.length).toBe(2)
    ;(btns[0].props as any).onClick()
    expect(calls).toEqual(['chat'])
  })
})

describe('接线与样式边界', () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8')

  it('运行时注入 ctx.panels 且全局样式入口导入面板样式', () => {
    const runtime = read('src/shell-package-runtime.ts')
    expect(runtime).toMatch(/panels:\s*ShellWorkbenchPanelsApi/)
    expect(runtime).toMatch(/panels:\s*shellWorkbenchPanels/)
    expect(read('src/sys-main.ts')).toContain("import './workbench-panels.css'")
  })

  it('面板 CSS 只消费壳 token：无颜色字面量、无私有变量定义、无 rgb/hsl 函数', () => {
    const css = read('src/workbench-panels.css')
    expect(css).not.toMatch(/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/)
    expect(css).not.toMatch(/\b(?:rgb|rgba|hsl|hsla)\s*\(/i)
    expect(css).not.toMatch(/(?<![a-zA-Z0-9_-])--[a-zA-Z][a-zA-Z0-9-]*\s*:/)
    expect(css).toContain('var(--an-card)')
    expect(css).toContain('var(--an-primary)')
    expect(css).toContain('color-mix(in srgb, var(--an-success)')
    for (const cls of ['.an-wb-row', '.an-wb-tabs', '.an-wb-filetab', '.an-wb-md', '.an-wb-editor__body']) expect(css).toContain(cls)
  })

  it('渲染器不写颜色/class 透传：源码里没有 style: 字符串或用户 className 直落', () => {
    const ts = read('src/workbench-panels.ts')
    expect(ts).not.toMatch(/style\s*:/)
    expect(ts).not.toMatch(/className\s*:/)
    expect(ts).not.toMatch(/\.className\b/)
    expect(ts).toContain("data-panel': 'workbench.sourceControl'")
    expect(ts).toContain("data-panel': 'workbench.editor'")
  })
})
