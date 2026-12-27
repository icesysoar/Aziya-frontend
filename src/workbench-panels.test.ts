import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { VNode } from 'vue'
import {
  WORKBENCH_PANELS,
  WORKBENCH_PANEL_STATES,
  WORKBENCH_FORBIDDEN_PARAM_KEYS,
  illegalWorkbenchParams,
  auditWorkbenchParams,
  normalizeSourceStatus,
  normalizeWorkbenchState,
} from './workbench-panel-types.ts'
import { shellWorkbenchPanels } from './workbench-panels.ts'
import { WORKBENCH_ICON_NAMES, CODICON_GLYPHS, codicon, anWbIcon } from './workbench-icons.ts'
import { ORIG_ICON_SVG } from './workbench-orig-icons.ts'

/* 官方工作台面板渲染函数的契约测试：原版 IDE 骨架 / 状态 / 回调 / 参数边界 / 1:1 细节 token。 */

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

/** 原版 SVG 图标节点：span.an-wb-orig-icon[data-orig-icon] */
function origIcons(vnode: unknown): VNode[] {
  return findAll(vnode, (v) => classOf(v).includes('an-wb-orig-icon') && typeof (v.props as any)?.['data-orig-icon'] === 'string')
}
function origKeys(vnode: unknown): string[] {
  return origIcons(vnode).map((v) => (v.props as any)['data-orig-icon'])
}
/** 手画 wbIcon / codicon 字体节点：图标原版化后不应再出现在渲染层（按 class token 精确匹配，避免 an-wb-iconbtn 误命中） */
function legacyIcons(vnode: unknown): VNode[] {
  return findAll(vnode, (v) => {
    const tokens = classOf(v).split(/\s+/)
    return tokens.includes('an-wb-ico') || tokens.includes('an-wb-codicon')
  })
}

describe('工作台面板类型目录（壳官方唯一真相源）', () => {
  it('登记 SCM / 编辑器 / 对话 / 资源管理器 / 终端五型 + contract-12 收编四型，状态集合统一四态', () => {
    expect(Object.keys(WORKBENCH_PANELS).sort()).toEqual(['workbench.agentChat', 'workbench.context', 'workbench.editor', 'workbench.engine', 'workbench.explorer', 'workbench.review', 'workbench.sourceControl', 'workbench.taskList', 'workbench.terminal'])
    for (const spec of Object.values(WORKBENCH_PANELS)) {
      expect(spec.states).toEqual(WORKBENCH_PANEL_STATES)
      expect(spec.params.length).toBeGreaterThan(5)
      expect(spec.render in shellWorkbenchPanels).toBe(true)
    }
  })

  it('参数边界：收业务数据/状态/回调；class / style / 任意 HTML 插槽被点名非法', () => {
    expect(illegalWorkbenchParams('workbench.editor', { tabs: [], activeTab: 'a', document: null, onSelectTab: () => {} })).toEqual([])
    expect(illegalWorkbenchParams('workbench.sourceControl', { groups: [], onSelectItem: () => {}, review: {}, graph: {} })).toEqual([])
    expect(illegalWorkbenchParams('workbench.editor', { className: 'x', style: 'color:red', html: '<b>' }).sort()).toEqual(['className', 'html', 'style'])
    expect(illegalWorkbenchParams('workbench.sourceControl', { css: '.x{}' })).toEqual(['css'])
  })

  it('嵌套边界：外观/注入键在任意一层都被点名，未知顶层键单列；合规参数零问题', () => {
    const clean = auditWorkbenchParams('workbench.sourceControl', {
      views: [{ id: 'git', label: '源代码管理' }], activeView: 'git', branch: { name: 'main', state: 'changes' },
      commit: { value: '', placeholder: '提交信息', submitLabel: '提交', submitHint: 'Ctrl+Enter' },
      groups: [{ id: 'g', label: '更改', items: [{ id: 'a', path: 'src/a.ts', status: 'M' }] }],
      review: { label: '智能体审查', collapsed: true },
      graph: { title: '图形', entries: [{ id: 'c1', subject: 'x', refs: [{ id: 'main', label: 'main' }] }] },
      toolbar: [{ id: 'more', icon: 'ellipsis' }],
    })
    expect(clean).toEqual([])
    const issues = auditWorkbenchParams('workbench.sourceControl', {
      html: '<b>x</b>',
      zoom: 1,
      groups: [{ id: 'g', label: '更改', items: [{ id: 'a', path: 'p', style: { color: 'red' }, className: 'evil' }] }],
      toolbar: [{ id: 'r', label: '刷新', color: 'red' }],
    })
    const got = issues.map((i) => `${i.reason}:${i.path}`).sort()
    expect(got).toEqual([
      'forbidden-visual:groups[0].items[0].className',
      'forbidden-visual:groups[0].items[0].style',
      'forbidden-visual:html',
      'forbidden-visual:toolbar[0].color',
      'unknown-param:zoom',
    ])
    expect(auditWorkbenchParams('workbench.editor', null)).toEqual([])
    expect(auditWorkbenchParams('workbench.editor', [1, 2])).toEqual([])
  })

  it('状态/枚举归一：未知 state 回落 ready，非法文件状态不出徽标/class', () => {
    expect(normalizeWorkbenchState('loading')).toBe('loading')
    expect(normalizeWorkbenchState('weird')).toBe('ready')
    expect(normalizeWorkbenchState(undefined)).toBe('ready')
    expect(normalizeSourceStatus('M')).toBe('M')
    expect(normalizeSourceStatus('?')).toBe('?')
    expect(normalizeSourceStatus('X onclick=alert(1)')).toBeNull()
    expect(normalizeSourceStatus(undefined)).toBeNull()
    expect(WORKBENCH_FORBIDDEN_PARAM_KEYS).toContain('style')
    expect(WORKBENCH_FORBIDDEN_PARAM_KEYS).toContain('className')
    expect(WORKBENCH_FORBIDDEN_PARAM_KEYS).toContain('html')
  })
})

describe('参数边界在渲染层强制：传了外观键也不生效、不拼任意 class', () => {
  it('sourceControl：顶层/嵌套 style、class、html 全部丢弃，非法文件状态不出状态字母', () => {
    const vnode = shellWorkbenchPanels.sourceControl({
      class: 'evil-root', className: 'evil-root2', style: { color: 'red' }, html: '<b>evil</b>',
      branch: { name: 'main', state: 'evil-state' },
      groups: [{ id: 'g', label: '更改', style: { background: 'red' }, className: 'evil-group',
        items: [{ id: 'a', path: 'src/a.ts', name: 'src/a.ts', status: 'X;color:red', style: 'color:red', className: 'evil-item' }] }],
      toolbar: [{ id: 'more', icon: 'ellipsis', style: 'display:none', className: 'evil-btn' }],
      onSelectItem: 'not-a-function',
    } as any) as unknown as VNode
    const text = allText(vnode)
    expect(text).not.toContain('evil')
    expect(text).not.toContain('<b>')
    for (const v of findAll(vnode, () => true)) {
      const props = (v.props || {}) as Record<string, unknown>
      expect('html' in props).toBe(false)
      expect('innerHTML' in props).toBe(false)
      expect(JSON.stringify(props)).not.toContain('evil')
      expect(JSON.stringify(props)).not.toContain('color:red')
      expect(JSON.stringify(props)).not.toContain('background')
    }
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-row__status')).length).toBe(0)
    expect(classOf(vnode)).toContain('an-wb-source')
    expect(classOf(vnode)).not.toContain('evil')
  })

  it('editor：非法 state 落回 ready、未知 document.kind 走空态不抛、非函数回调不炸', () => {
    const weird = shellWorkbenchPanels.editor({
      state: 'weird', tabs: [{ id: 'a', title: 'a.ts' }], document: { kind: 'evil', lines: ['x'] },
      onSelectTab: 123,
    } as any) as unknown as VNode
    expect(classOf(weird)).toContain('an-wb--ready')
    expect(classOf(weird)).not.toContain('weird')
    expect(allText(weird)).toContain('没有打开的文件')
    expect(findAll(weird, (v) => classOf(v).includes('an-wb-state--empty')).length).toBe(1)
    expect(() => findAll(weird, () => true).forEach((v) => (v.props as any)?.onClick?.())).not.toThrow()
  })
})

describe('workbench.sourceControl 渲染（原版 IDE 面板骨架）', () => {
  const base = () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.sourceControl({
      title: '源代码管理',
      branch: { name: 'main', state: 'changes', ahead: 2 },
      toolbar: [{ id: 'more', icon: 'ellipsis', title: '更多操作' }],
      onToolbarAction: (id) => calls.push(`tool:${id}`),
      commit: {
        value: '发车', onInput: (v) => calls.push(`commit-in:${v}`), onSubmit: () => calls.push('commit-out'),
        onGenerate: () => calls.push('generate'), generateTitle: 'AI 生成提交信息',
        onMore: () => calls.push('more'), moreTitle: '更多提交选项',
      },
      groups: [{ id: 'changes', label: '更改', count: 3, expanded: true, items: [
        { id: 'img', path: 'evidence-app.png', name: 'evidence-app.png', status: 'D' },
        { id: 'a', path: 'src/a.ts', name: 'src/a.ts', status: 'M' },
        { id: 'b', path: 'src/new.ts', name: 'src/new.ts', status: 'A' },
      ] }],
      onSelectItem: (id) => calls.push(`item:${id}`),
      onToggleGroup: (id) => calls.push(`group:${id}`),
    }) as unknown as VNode
    return { vnode, calls }
  }

  it('骨架：题头 + 提交输入/深灰提交键 + 「更改」组头（唯一一处，无双标题）+ 圆标分组 + 图标/名称/状态字母', () => {
    const { vnode } = base()
    expect((vnode.props as any)['data-panel']).toBe('workbench.sourceControl')
    expect(classOf(vnode)).toContain('an-wb-source')
    const text = allText(vnode)
    for (const s of ['源代码管理', '更改', '提交', 'Ctrl+Enter', '3', 'evidence-app.png', 'src/a.ts', 'src/new.ts', 'D', 'M', 'A']) expect(text).toContain(s)
    expect(text).not.toContain('资源管理器')
    // 双「更改」防线：独立 heading 块已删，更改标题只出现在分组头
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-source__heading')).length).toBe(0)
    expect(allText(vnode).split('更改').length - 1).toBe(1)
    const input = findAll(vnode, (v) => v.type === 'input')[0]
    expect((input.props as any).placeholder).toBe('提交变更内容(Ctrl+Enter 在“main”提交)')
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-row__status') && classOf(v).includes('is-d')).length).toBe(1)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-row__status') && classOf(v).includes('is-m')).length).toBe(1)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-row__status') && classOf(v).includes('is-a')).length).toBe(1)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-row__icon') && classOf(v).includes('is-image')).length).toBe(1)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-count')).length).toBe(1)
    const gen = findAll(vnode, (v) => classOf(v).includes('an-wb-commit__gen'))
    expect(gen.length).toBe(1)
    expect((gen[0].props as any)['aria-label']).toBe('AI 生成提交信息')
  })

  it('原版提交两态：无上游=云上传「发布 Branch」整宽键；有上游=✓ 提交 + Ctrl+Enter', () => {
    const calls: string[] = []
    const params = (mode: 'commit' | 'publish') => ({
      title: '源代码管理', branch: { name: 'main' }, toolbarStyle: 'more' as const,
      toolbar: [{ id: 'stash', icon: 'discard', label: '全部暂存到 stash' }],
      onToolbarAction: (id: string) => calls.push(`tool:${id}`),
      commit: { mode, onInput: () => {}, onSubmit: () => calls.push('submit'), onMore: () => calls.push('more') },
    })
    const publish = shellWorkbenchPanels.sourceControl(params('publish')) as unknown as VNode
    expect(allText(publish)).toContain('发布 Branch')
    expect((findAll(publish, (v) => v.type === 'input')[0].props as any).placeholder).toBe('提交变更内容(Ctrl+Enter 在“main”提交)')
    expect(origKeys(publish).filter((k) => k === 'cloudUpload').length).toBe(1)
    const commit = shellWorkbenchPanels.sourceControl(params('commit')) as unknown as VNode
    expect(allText(commit)).toContain('提交')
    expect(findAll(commit, (v) => classOf(v).includes('an-wb-commit__hint')).length).toBe(1)
    expect(origKeys(commit).filter((k) => k === 'check').length).toBeGreaterThan(0)
    expect(origKeys(commit).filter((k) => k === 'chevronDown').length).toBe(2)
  })

  it('原版题头只露一枚「…」：动作进菜单，点完自动收起并回传 id', () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.sourceControl({
      title: '源代码管理', toolbarStyle: 'more',
      toolbar: [{ id: 'refresh', icon: 'refresh', label: '刷新状态' }, { id: 'stash', icon: 'discard', label: '全部暂存' }],
      onToolbarAction: (id) => calls.push(id),
    }) as unknown as VNode
    expect(findAll(vnode, (v) => (v.props as any)?.['data-header-more'] !== undefined).length).toBe(1)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb__tools')).length).toBe(0)
    const items = findAll(vnode, (v) => classOf(v).includes('an-wb__more-item'))
    expect(items.length).toBe(2)
    ;(items[0].props as any).onClick({ currentTarget: { closest: () => ({ removeAttribute: () => {} }) } })
    expect(calls).toEqual(['refresh'])
  })

  it('回调：工具按钮/文件行/折叠/提交/生成/更多都只回传 id 或值', () => {
    const { vnode, calls } = base()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-action'] === 'more')[0].props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-item'] === 'b')[0].props as any).onClick()
    ;(findAll(vnode, (v) => classOf(v).includes('an-wb-group__head'))[0].props as any).onClick()
    const input = findAll(vnode, (v) => v.type === 'input')[0]
    ;(input.props as any).onInput({ target: { value: '新消息' } })
    ;(findAll(vnode, (v) => classOf(v).includes('an-wb-commit__btn'))[0].props as any).onClick()
    ;(findAll(vnode, (v) => classOf(v).includes('an-wb-commit__gen'))[0].props as any).onClick()
    ;(findAll(vnode, (v) => classOf(v).includes('an-wb-commit__drop'))[0].props as any).onClick()
    expect(calls).toEqual(['tool:more', 'item:b', 'group:changes', 'commit-in:新消息', 'commit-out', 'generate', 'more'])
  })

  it('智能体审查 + 图形区：折叠行、自动工具条、HEAD 圆环、蓝色 main 胶囊、点条目回传 id', () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.sourceControl({
      review: { label: '智能体审查', collapsed: true, onToggle: () => calls.push('review') },
      graph: {
        title: '图形',
        toolbar: [{ id: 'target', icon: 'target' }, { id: 'refresh', icon: 'refresh' }, { id: 'more', icon: 'ellipsis' }],
        onToolbarAction: (id) => calls.push(`tool:${id}`),
        entries: [
          { id: 'c1', subject: '1:1 还原：编辑器 tab 高度 40px', head: true, active: true, refs: [{ id: 'main', label: 'main', kind: 'branch' }], icon: 'file-check' },
          { id: 'c2', subject: 'review: 真实 Git diff 预览' },
          { id: 'c3', subject: '对话区对照页' },
        ],
        onSelectEntry: (id) => calls.push(`entry:${id}`),
      },
    }) as unknown as VNode
    const text = allText(vnode)
    for (const s of ['智能体审查', '图形', '1:1 还原：编辑器 tab 高度 40px', 'main', '对话区对照页']) expect(text).toContain(s)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-graphrow__dot') && classOf(v).includes('is-head')).length).toBe(1)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-ref') && classOf(v).includes('is-branch')).length).toBe(1)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-graphrow') && classOf(v).includes('is-active')).length).toBe(1)
    ;(findAll(vnode, (v) => (v.props as any)?.['data-review'] === 'section')[0].props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-entry'] === 'c2')[0].props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-action'] === 'refresh')[0].props as any).onClick()
    expect(calls).toEqual(['review', 'entry:c2', 'tool:refresh'])
  })

  it('顶层「更改」与「智能体审查」可整段折叠，图形条目可展开文件并显示 hover 内容', () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.sourceControl({
      changes: { collapsed: false, onToggle: () => calls.push('changes') },
      commit: { value: 'msg' },
      groups: [{ id: 'worktree', label: '更改', count: 1, items: [{ id: 'src/a.ts', path: 'src/a.ts', status: 'M' }] }],
      review: { label: '智能体审查', collapsed: false, onToggle: () => calls.push('review') },
      graph: {
        title: '图形',
        toolbar: [
          { id: 'refs', icon: 'branch', label: '自动' },
          { id: 'reveal', icon: 'target' },
          { id: 'filter', icon: 'filter' },
          { id: 'view', icon: 'split' },
          { id: 'sync', icon: 'cloud' },
          { id: 'refresh', icon: 'refresh' },
          { id: 'more', icon: 'ellipsis' },
        ],
        entries: [{
          id: 'c1', subject: '提交主题', head: true, expanded: true,
          hover: { author: 'Soara', date: '6 分钟前', subject: '提交主题', body: ['正文一行'], files: '已更改 3 个文件, 33 行插入(+), 125 行删除(-)', refs: ['main'], hash: 'ea35149' },
          files: [{ id: 'src/a.ts', path: 'src/a.ts', name: 'src/a.ts', status: 'M', icon: 'code' }],
        }],
        onToggleEntry: (id) => calls.push(`toggle:${id}`),
        onHoverEntry: (id) => calls.push(`hover:${id}`),
        onSelectFile: (id, file) => calls.push(`file:${id}:${file}`),
        onToolbarAction: (id) => calls.push(`tool:${id}`),
      },
    }) as unknown as VNode
    const text = allText(vnode)
    for (const s of ['src/a.ts', 'Soara', '6 分钟前', '正文一行', '已更改 3 个文件', 'ea35149', '自动']) expect(text).toContain(s)
    expect(findAll(vnode, (v) => v.type === 'input' || v.type === 'textarea')[0].props?.value).toBe('msg')
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-changes__head')).length).toBe(1)
    expect(findAll(vnode, (v) => classOf(v).split(/\s+/).includes('an-wb-graphrow__hover')).length).toBe(1)
    expect(findAll(vnode, (v) => (v.props as any)?.['data-entry-file'] === 'src/a.ts').length).toBe(1)
    const act = (pred: (v: VNode) => boolean) => (findAll(vnode, pred)[0].props as any)
    act((v) => classOf(v).includes('an-wb-changes__head')).onClick()
    act((v) => (v.props as any)?.['data-review'] === 'section').onClick()
    act((v) => (v.props as any)?.['data-entry'] === 'c1').onClick()
    act((v) => (v.props as any)?.['data-entry'] === 'c1').onMouseenter()
    act((v) => (v.props as any)?.['data-entry-file'] === 'src/a.ts').onClick()
    act((v) => (v.props as any)?.['data-action'] === 'refs').onClick()
    expect(calls).toEqual(['changes', 'review', 'toggle:c1', 'hover:c1', 'file:c1:src/a.ts', 'tool:refs'])
  })

  it('图形工具条：原版七枚动作不叠加，筛选/更多点开真菜单并回传语义 id', () => {
    const calls: string[] = []
    const menu = (prefix: string, ids: string[]) => ids.map((id) => ({ id: `${prefix}:${id}`, label: id, icon: 'branch' }))
    const vnode = shellWorkbenchPanels.sourceControl({
      graph: {
        title: '图形',
        toolbar: [
          { id: 'refs', icon: 'branch', label: '自动', menu: menu('refs', ['auto', 'branch', 'all']) },
          { id: 'reveal', icon: 'target' },
          { id: 'filter', icon: 'filter', menu: menu('filter', ['auto', 'branch', 'all']) },
          { id: 'view', icon: 'split' },
          { id: 'sync', icon: 'cloud' },
          { id: 'refresh', icon: 'refresh' },
          { id: 'more', icon: 'ellipsis', menu: menu('more', ['sync', 'stash', 'refresh']) },
        ],
        onToolbarAction: (id: string) => calls.push(id),
        entries: [{ id: 'c1', subject: '提交主题' }],
      },
    }) as unknown as VNode
    const bar = findAll(vnode, (v) => classOf(v).split(/\s+/).includes('an-wb-graph__tools'))[0]
    expect(bar).toBeTruthy()
    expect((bar.children as VNode[]).length).toBe(7)
    const pops = findAll(vnode, (v) => (v.props as any)?.['data-graph-pop'] !== undefined)
    expect(pops.map((v) => (v.props as any)['data-graph-pop'])).toEqual(['refs', 'filter', 'more'])
    for (const pop of pops) {
      expect(findAll(pop, (v) => classOf(v).includes('an-wb-graph__menu-item')).length).toBeGreaterThan(0)
    }
    const clickMenu = (id: string) => (findAll(vnode, (v) => (v.props as any)?.['data-action'] === id)[0].props as any)
      .onClick({ currentTarget: { closest: () => ({ removeAttribute: () => {} }) } })
    clickMenu('refs:auto')
    clickMenu('more:refresh')
    expect(calls).toEqual(['refs:auto', 'more:refresh'])
    const css = fs.readFileSync(path.join(process.cwd(), 'src/workbench-panels.css'), 'utf8')
    expect(css).toMatch(/\.an-wb-graph__tools \{[^}]*gap:\s*2px/)
    expect(css).toMatch(/\.an-wb-graph__tools \.an-wb-iconbtn svg \{[^}]*width:\s*14px/)
    expect(css).toContain('.an-wb-graph__pop > summary::-webkit-details-marker')
    expect(css).toMatch(/\.an-wb-graph__menu \{[^}]*left:\s*0/)
    expect(css).toMatch(/\.an-wb-graph__menu \{[^}]*top:\s*24px/)
    expect(css).toContain('.an-wb-graph__pop:last-child .an-wb-graph__menu')
    // 连续图形竖线在行外框层贯穿提交行与展开文件行
    expect(css).toMatch(/\.an-wb-graphrow__rail \{[^}]*position:\s*absolute/)
    expect(css).toContain('.an-wb-graphrow__wrap.is-first > .an-wb-graphrow__rail')
    expect(css).toContain('.an-wb-graphrow__wrap.is-last > .an-wb-graphrow__rail')
  })

  it('图形悬停卡片：停留延时后弹出并 fixed 到来源面板右侧，不遮挡提交行/文件行', () => {
    const ts = fs.readFileSync(path.join(process.cwd(), 'src/workbench-panels.ts'), 'utf8')
    const css = fs.readFileSync(path.join(process.cwd(), 'src/workbench-panels.css'), 'utf8')
    expect(ts).toContain('GRAPH_HOVER_SHOW_DELAY_MS = 600')
    expect(ts).toContain('scheduleGraphHoverShow')
    expect(ts).toContain('onMouseleave: () => scheduleGraphHoverHide()')
    expect(ts).toContain('hideGraphHover()')
    expect(css).toMatch(/\.an-wb-graphrow__hover \{[^}]*position:\s*fixed/)
    expect(css).toMatch(/\.an-wb-graphrow__hover \{[^}]*width:\s*420px/)
    expect(css).toContain('.an-wb-graphrow__hover.is-open')
    expect(css).not.toContain('.an-wb-graphrow__wrap:hover > .an-wb-graphrow__hover')
  })

  it('状态：loading / error / empty 三态出统一状态块，且不再渲染文件行', () => {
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
        { id: 'index', title: 'index.ts', icon: 'code' },
      ],
      activeTab: 'contract',
      onSelectTab: (id) => calls.push(`tab:${id}`),
      onCloseTab: (id) => calls.push(`close:${id}`),
      toolbar: [{ id: 'preview', title: '预览', active: true }, { id: 'readonly', title: '只读', icon: 'file' }],
      onToolbarAction: (id) => calls.push(`tool:${id}`),
      document: { kind: 'markdown', source: '# 标题\n\n这是 **粗体** 与 `code`\n\n- 条目一\n- 条目二' },
    }) as unknown as VNode
    expect((vnode.props as any)['data-panel']).toBe('workbench.editor')
    expect(classOf(vnode)).toContain('an-wb-editor')
    const text = allText(vnode)
    for (const s of ['PACKAGE-CONTRACT.md', 'index.ts']) expect(text).toContain(s)
    const md = findAll(vnode, (v) => classOf(v).includes('an-wb-md'))[0] as any
    const mdHtml = String(md.props.innerHTML)
    for (const s of ['标题', '<strong>粗体</strong>', '<code class="an-wb-md__code">code</code>', '条目一', '条目二']) expect(mdHtml).toContain(s)
    const tabs = findAll(vnode, (v) => classOf(v).includes('an-wb-filetab'))
    expect(tabs.filter((t) => classOf(t).includes('is-active')).length).toBe(1)
    expect(tabs.filter((t) => classOf(t).includes('is-dirty')).length).toBe(1)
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

  it('空态：原版两行入口 + 键帽（Ctrl+U / Ctrl+I），无多余标题，点击回传 id', () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.editor({
      state: 'empty',
      empty: { actions: [
        { id: 'chat', label: '与 AI 对话', shortcut: 'Ctrl+U' },
        { id: 'edit', label: 'Editor 内 AI 编码', shortcut: 'Ctrl+I' },
      ] },
      onEmptyAction: (id) => calls.push(id),
    })
    const text = allText(vnode)
    expect(text).toContain('与 AI 对话')
    expect(text).toContain('Editor 内 AI 编码')
    expect(text).not.toContain('没有打开的文件')
    const kbd = findAll(vnode, (v) => v.type === 'kbd').map((v) => allText(v.children).trim())
    expect(kbd).toEqual(['Ctrl', 'U', 'Ctrl', 'I'])
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-keyplus')).length).toBe(2)
    const btns = findAll(vnode, (v) => classOf(v).split(/\s+/).includes('an-wb-empty__action'))
    expect(btns.length).toBe(2)
    ;(btns[0].props as any).onClick()
    expect(calls).toEqual(['chat'])
  })
})

describe('接线、图标与 1:1 样式边界', () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8')

  it('运行时注入 ctx.panels 且全局样式入口按序导入 token + 面板样式', () => {
    const runtime = read('src/shell-package-runtime.ts')
    expect(runtime).toMatch(/panels:\s*ShellPackagePanelsApi/)
    expect(runtime).toContain('...shellWorkbenchPanels,')
    const main = read('src/sys-main.ts')
    expect(main).toContain("import './workbench-tokens.css'")
    expect(main).toContain("import './workbench-panels.css'")
  })

  it('图标归壳：内联 SVG 目录覆盖 IDE 面板需要的全部字形（不再依赖包字体 codicon）', () => {
    for (const name of ['chevron-down', 'chevron-right', 'ellipsis', 'check', 'plus', 'minus', 'sparkle', 'file', 'image', 'code', 'markdown', 'branch', 'target', 'history', 'diff', 'cloud', 'refresh', 'file-check']) {
      expect(WORKBENCH_ICON_NAMES, `缺图标：${name}`).toContain(name)
    }
    const iconFile = read('src/workbench-icons.ts')
    const origFile = read('src/workbench-orig-icons.ts')
    expect(iconFile, '统一入口 anWbIcon').toContain('anWbIcon')
    expect(origFile, '原版 SVG 库接入').toContain('ORIG_ICON_SVG')
    expect(iconFile).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })

  it('原版 codicon 字体图标：码点表覆盖标题栏五个真身，动作按钮出 codicon class 而非自画 SVG', () => {
    // 原版 workbench.desktop.main.css 量得：git-branch \ec6f / target \ebf8 / diff-multiple \ec23 / refresh \eb37 / ellipsis \ea7c
    for (const [name, point] of Object.entries({
      branch: '\\ec6f', target: '\\ebf8', diff: '\\ec23', refresh: '\\eb37', ellipsis: '\\ea7c',
      filter: '\\eaf1', cloud: '\\eac2', sync: '\\ea77', list: '\\eb84', tree: '\\eb86',
    })) expect(CODICON_GLYPHS[name], `缺 codicon 码点：${name}`).toBe(point)
    const vnode = shellWorkbenchPanels.sourceControl({
      graph: {
        title: '图形',
        toolbar: [
          { id: 'refs', icon: 'branch', label: '自动' },
          { id: 'reveal', icon: 'target' },
          { id: 'view', icon: 'diff' },
          { id: 'refresh', icon: 'refresh' },
        ],
        entries: [{ id: 'c1', subject: 's1' }],
      },
    }) as unknown as VNode
    const btn = findAll(vnode, (v) => (v.props as any)?.['data-action'] === 'refs')[0]
    expect(origKeys(btn as VNode), '动作按钮必须用原版 Trae SVG branch').toContain('branch')
    // 原版图标即内嵌 svg（fill currentColor），不得再回落手画 wbIcon/codicon 字体
    const ico = origIcons(btn as VNode)[0]
    const svg = findAll(ico as VNode, (v) => v.type === 'svg')[0]
    expect(svg.props?.fill, '原版 SVG fill currentColor').toBe('currentColor')
    expect(legacyIcons(btn as VNode).length, '不得回落 codicon/手画').toBe(0)
  })

  it('对话区 codicon：标题栏/输入区/消息区字形码点与 CSS content 一一对应', () => {
    // 原版 workbench.desktop.main.css 逐字提取；对话按钮不得再手画 SVG。
    const chatGlyphs: Record<string, string> = {
      check: '\\eab2', plus: '\\ea60', ellipsis: '\\ea7c', history: '\\ea82', gear: '\\eaf8',
      attach: '\\ec34', sparkle: '\\ec10', copy: '\\ebcc', arrowUp: '\\eaa1', stop: '\\ea87',
      discard: '\\eae2', terminal: '\\ea85', goToFile: '\\ea94',
    }
    const css = fs.readFileSync(path.join(process.cwd(), 'src/workbench-panels.css'), 'utf8')
    for (const [name, point] of Object.entries(chatGlyphs)) {
      expect(CODICON_GLYPHS[name], `缺对话 codicon 码点：${name}`).toBe(point)
      // CSS 选择器里 \\ 才匹配属性值中的单个反斜杠；content 用单反斜杠才是字形转义。
      expect(css, `CSS 缺 codicon content：${name}`).toContain(`[data-glyph='${point.replace('\\', '\\\\')}']::before { content: '${point}'; }`)
    }
  })

  it('原版图形展开行：文件类型字形 + 文件名 + 目录描述 + 状态徽章 + 图形占位连线（非纯文字）', () => {
    const vnode = shellWorkbenchPanels.sourceControl({
      graph: {
        title: '图形',
        entries: [{
          id: 'c1', subject: 's1', expanded: true,
          files: [{ id: 'src/a.ts', path: 'src/a.ts', name: 'a.ts', status: 'M' }],
        }],
      },
    }) as unknown as VNode
    const file = findAll(vnode, (v) => (v.props as any)?.['data-entry-file'] === 'src/a.ts')[0]
    expect(file, '必须渲染展开文件行').toBeTruthy()
    // 目录描述：原版 resourceLabel.setFile 的 description = 目录
    expect(allText(file as VNode), '文件行必须带目录描述 src').toContain('src')
    // 原版 Trae 展开文件行是字母类型字形（TS/JS…），不是通用 fileCode 图标
    expect(allText(file as VNode), 'TS 文件显示原版字母类型字形 TS').toContain('TS')
    expect(findAll(file as VNode, (v) => classOf(v).includes('an-wb-graphfile__letter')).length).toBe(1)
    expect(legacyIcons(file as VNode).length, '文件行不得回落 codicon/手画').toBe(0)
    // 图形占位连线节点保留（视觉上由贯穿 rail 承担，不再画灰边）
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-graphfile__placeholder')).length).toBeGreaterThan(0)
    // 每条提交在 wrap 层带一条连续 rail，并标记首尾
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-graphrow__rail')).length).toBe(1)
    expect(findAll(vnode, (v) => classOf(v).split(/\s+/).includes('is-first')).length).toBe(1)
  })

  it('面板 CSS 只消费壳 token（--an-wb-*）：无颜色字面量、无私有变量定义、无 rgb/hsl 函数', () => {
    const css = read('src/workbench-panels.css').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).not.toMatch(/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/)
    expect(css).not.toMatch(/\b(?:rgb|rgba|hsl|hsla)\s*\(/i)
    expect(css).not.toMatch(/(?<![a-zA-Z0-9_-])--[a-zA-Z][a-zA-Z0-9-]*\s*:/)
    expect(css).toContain('var(--an-wb-input-bg)')
    expect(css).toContain('var(--an-wb-commit-bg)')
    expect(css).toContain('var(--an-wb-accent)')
    expect(css).toContain('color-mix(in srgb, var(--an-wb-success)')
    for (const cls of ['.an-wb-row', '.an-wb-tabs', '.an-wb-filetab', '.an-wb-md', '.an-wb-graphrow', '.an-wb-ref', '.an-wb-kbd']) expect(css).toContain(cls)
  })

  it('1:1 细节锁定：原版 IDE 量得的尺寸/圆角/颜色档写进壳 token 与规则', () => {
    const css = read('src/workbench-panels.css')
    const tokens = read('src/workbench-tokens.css')
    // 量自原版 335px 源代码管理面板：33 头 / 27 输入 / 30 提交键 / 5px 圆角 / 24 文件行 / 18 圆标 / 23 图形行
    const block = (sel: string) => {
      const start = css.indexOf(`${sel} {`)
      if (start < 0) return ''
      return css.slice(start, css.indexOf('}', start) + 1)
    }
    expect(block('.an-wb__head')).toMatch(/height:\s*33px/)
    expect(block('.an-wb-commit__box')).toMatch(/height:\s*27px/)
    expect(block('.an-wb-commit__box')).toMatch(/border-radius:\s*var\(--an-radius-ms\)/)
    expect(block('.an-wb-btn')).toMatch(/height:\s*30px/)
    expect(block('.an-wb-count')).toMatch(/border-radius:\s*var\(--an-radius-pill\)/)
    expect(block('.an-wb-group__head')).toMatch(/height:\s*22px/)
    expect(block('.an-wb-row')).toMatch(/height:\s*22px/)
    expect(block('.an-wb-graphrow')).toMatch(/min-height:\s*22px/)
    expect(block('.an-wb-empty__action')).toMatch(/min-width:\s*196px/)
    // 组合色不可被基础 button 规则盖掉（原版深灰按钮白字、绿色星标）
    expect(css).toMatch(/\.an-wb button, \.an-wb input \{ font: inherit; \}/)
    expect(css).not.toMatch(/\.an-wb button, \.an-wb input \{[^}]*color:\s*inherit/)
    expect(css).toContain('.an-wb-graphrow__dot.is-head')
    expect(css).toContain('.an-wb-kbd')
    // 浅色档测量值：白底、#edeff2 输入、#31353a 提交键、#0063d3 蓝、#0cc973 星标
    for (const v of ['#ffffff', '#edeff2', '#31353a', '#0063d3', '#0cc973', '#d93030']) expect(tokens.toLowerCase()).toContain(v)
  })

  it('渲染器不写颜色/class 透传：源码里没有 style: 字符串或用户 className 直落', () => {
    const ts = read('src/workbench-panels.ts')
    expect(ts).not.toMatch(/style\s*:/)
    expect(ts).not.toMatch(/className\s*:/)
    expect(ts).not.toMatch(/\.className\b/)
    expect(ts).toContain("data-panel': 'workbench.sourceControl'")
    expect(ts).toContain("data-panel': 'workbench.editor'")
  })

  it('样式所消费的每个 token 都在壳里有定义（含 workbench-tokens 与字体 token），无悬空 var', () => {
    const css = read('src/workbench-panels.css').replace(/\/\*[\s\S]*?\*\//g, '')
    const used = [...new Set(Array.from(css.matchAll(/var\(\s*(--[a-z0-9-]+)/g), (m) => m[1]))]
    expect(used.length).toBeGreaterThan(12)
    expect(used.some((t) => t.startsWith('--an-wb-'))).toBe(true)
    const defs = [
      read('src/workbench-tokens.css'),
      read('src/node-alpha-design-tokens.css'),
      read('src/core-01-design-tokens.css'),
      read('src/ui-typography.css'),
    ].join('\n')
    // 本地定位变量（如预览卡 --turn-preview-center）由渲染层 setProperty 写入，同样算「壳里有定义」
    const runtimeVars = [...new Set(Array.from(read('src/workbench-panels.ts').matchAll(/setProperty\??\.?\(\s*['"](--[a-z0-9-]+)['"]/g), (m) => m[1]))]
    for (const token of used) {
      expect(defs.includes(`${token}:`) || runtimeVars.includes(token), `未定义的 token：${token}`).toBe(true)
    }
    expect(runtimeVars, '--turn-preview-center 由渲染层写入').toContain('--turn-preview-center')
  })

  it('样式覆盖所有交互与状态：hover / focus-visible / disabled / 三态 / active / dirty', () => {
    const css = read('src/workbench-panels.css')
    for (const needle of [
      ':hover', ':focus-visible', ':disabled', 'an-wb-state--loading', 'an-wb-state--empty', 'an-wb-state--error',
      'is-active', 'is-dirty', 'is-add', 'is-del', 'an-wb-empty__action', 'focus-within',
    ]) expect(css, `样式缺：${needle}`).toContain(needle)
    for (const rule of ['text-overflow: ellipsis', 'overflow-wrap: anywhere', 'min-width: 0'])
      expect(css).toContain(rule)
  })
})

describe('扩展块：正式接入 trae-workflow 所需能力', () => {
  it('sourceControl：树形行/行内动作/组头动作/审查分裂按钮+总结块/图形区头；原版没有的多余块一律不出现', () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.sourceControl({
      title: '源代码管理',
      toolbar: [{ id: 'publish', icon: 'branch', title: '发布 Branch' }], onToolbarAction: (id) => calls.push(`tool:${id}`),
      commit: { value: 'msg', multiline: true, submitLabel: '提交已暂存（1）', submitHint: '', submitDisabled: false, onInput: (v) => calls.push(`in:${v}`), onSubmit: () => calls.push('submit') },
      notice: { kind: 'warning', text: '截断提示', details: '详情正文' },
      groups: [{ id: 'worktree', label: '更改', count: 2, expanded: true, actions: [{ id: 'stage-all', icon: 'plus', title: '全部暂存' }],
        items: [
          { id: 'dir:g:W:src', path: 'src', name: 'src', kind: 'dir', depth: 0, expanded: true, count: 1 },
          { id: 'src/a.ts', path: 'src/a.ts', name: 'src/a.ts', status: 'M', depth: 1, actions: [{ id: 'stage', label: '+' }] },
        ] }],
      onSelectItem: (id) => calls.push(`item:${id}`), onToggleItem: (id) => calls.push(`toggle:${id}`),
      onToggleGroup: (id) => calls.push(`group:${id}`), onGroupAction: (gid, aid) => calls.push(`group-act:${gid}:${aid}`),
      onItemAction: (iid, aid) => calls.push(`item-act:${iid}:${aid}`),
      review: {
        label: '智能体审查', collapsed: false,
        prompt: { label: '总结并审查', onTrigger: () => calls.push('prompt'), onMenu: () => calls.push('prompt-menu') },
        description: '已把「总结并审查」请求填入聊天输入区',
        compare: { from: { label: 'main' }, to: { label: 'origin/main' } },
        summary: { text: 'M × 1（暂存 0 · 未暂存 1）', files: [{ id: 'src/a.ts', label: 'src/a.ts' }], onFile: (id) => calls.push(`file:${id}`) },
      },
      graph: { title: '图形', onSelectEntry: (id) => calls.push(`entry:${id}`), onToggle: () => calls.push('graph-toggle'), entries: [
        { id: 'c1', subject: 's1', head: true, tone: 'primary', refs: [{ id: 'main', label: 'main' }] },
        { id: 'c2', subject: 's2', tone: 'success' },
      ] },
    }) as unknown as VNode
    const text = allText(vnode)
    for (const s of ['源代码管理', '提交已暂存（1）', '截断提示', '详情正文', '更改', 'src', 'src/a.ts', '智能体审查', '总结并审查', '已把「总结并审查」请求填入聊天输入区', 'M × 1（暂存 0 · 未暂存 1）', 'origin/main', 's1', 's2']) expect(text).toContain(s)
    // 原版没有的结构一律不许渲染（下拉/筛选/分支条/提交附加动作与输出/行与组统计/图形元信息与自动钮/总结标题）
    expect(text).not.toContain('筛选变更文件')
    expect(findAll(vnode, (v) => v.type === 'select').length).toBe(0)
    expect(findAll(vnode, (v) => (v.props as any)?.['data-commit-action']).length).toBe(0)
    for (const dead of ['an-wb-branchbar', 'an-wb-filter__input', 'an-wb-commit__act', 'an-wb-commit__output', 'an-wb-row__stat', 'an-wb-group__stat', 'an-wb-graph__auto', 'an-wb-graphrow__meta', 'an-wb-graphrow__hash', 'an-wb-summary__head', 'an-wb-summary__stat', 'an-wb-section__hint', 'an-wb-mini'])
      expect(findAll(vnode, (v) => classOf(v).split(/\s+/).includes(dead)).length, dead).toBe(0)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-row__act')).length).toBe(1)
    const ta = findAll(vnode, (v) => v.type === 'textarea')[0]
    ;(ta.props as any).onInput({ target: { value: 'next' } })
    ;(findAll(vnode, (v) => classOf(v).includes('an-wb-commit__btn'))[0].props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-action'] === 'publish')[0].props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-item'] === 'dir:g:W:src')[0].props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-group-action'] === 'stage-all')[0].props as any).onClick({ stopPropagation() {} })
    ;(findAll(vnode, (v) => (v.props as any)?.['data-item'] === 'src/a.ts')[0].props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-item-action'] === 'stage')[0].props as any).onClick({ stopPropagation() {} })
    ;(findAll(vnode, (v) => (v.props as any)?.['data-prompt'] === 'trigger')[0].props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-prompt'] === 'menu')[0].props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-file'] === 'src/a.ts')[0].props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-entry'] === 'c1')[0].props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-graph'] === 'head' && v.type === 'button')[0].props as any).onClick()
    expect(calls).toEqual(['in:next', 'submit', 'tool:publish', 'toggle:dir:g:W:src', 'group-act:worktree:stage-all', 'item:src/a.ts', 'item-act:src/a.ts:stage', 'prompt', 'prompt-menu', 'file:src/a.ts', 'entry:c1', 'graph-toggle'])
  })

  it('sourceControl：审查 prompt 提供 items 时下拉菜单直选任务并回 onSelect', () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.sourceControl({
      review: {
        label: '智能体审查', collapsed: false,
        prompt: {
          label: '审查',
          items: [
            { id: 'summary-review', label: '总结并审查' },
            { id: 'review', label: '审查', active: true },
            { id: 'summary', label: '总结' },
          ],
          onSelect: (id) => calls.push(`select:${id}`),
        },
      },
    }) as unknown as VNode
    const text = allText(vnode)
    expect(text).toContain('总结并审查')
    expect(text).toContain('审查')
    expect(text).toContain('总结')
    expect((vnode as any).props?.['data-prompt']).toBeUndefined()
    const menu = findAll(vnode, (v) => (v.props as any)?.['data-prompt'] === 'menu')[0]
    expect(menu?.type).toBe('summary')
    const opt = findAll(vnode, (v) => (v.props as any)?.['data-prompt-item'] === 'review')[0]
    expect(opt).toBeTruthy()
    ;(opt!.props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-prompt-item'] === 'summary')[0].props as any).onClick()
    expect(calls).toEqual(['select:review', 'select:summary'])
  })

  it('sourceControl：图形区折叠后不渲染条目，区头仍可点开', () => {
    const vnode = shellWorkbenchPanels.sourceControl({
      graph: { title: '图形', collapsed: true, onToggle: () => {}, entries: [{ id: 'c1', subject: 's1' }] },
    }) as unknown as VNode
    const text = allText(vnode)
    expect(text).toContain('图形')
    expect(text).not.toContain('s1')
    expect(findAll(vnode, (v) => (v.props as any)?.['data-entry'] === 'c1').length).toBe(0)
  })

  it('editor：面包屑/路径输入/状态栏/可编辑代码/提示条/Ctrl+S 快捷键', () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.editor({
      title: 'app.ts', meta: '未保存', tabs: [{ id: 'app.ts', title: 'app.ts', active: true, dirty: true }], activeTab: 'app.ts',
      onSelectTab: (id) => calls.push(`tab:${id}`), onCloseTab: (id) => calls.push(`close:${id}`),
      crumbs: ['Trae', 'src', 'app.ts'],
      pathInput: { value: 'src/app.ts', placeholder: '文件路径', onInput: (v) => calls.push(`path-in:${v}`), onSubmit: () => calls.push('path-open') },
      toolbar: [{ id: 'save', icon: 'check', title: '保存' }], onToolbarAction: (id) => calls.push(`tool:${id}`),
      notice: { kind: 'warning', text: '已截断' },
      document: { kind: 'code', language: 'TypeScript', lines: ['const a = 1', 'const b = 2'], editable: true, currentLine: 2,
        onInput: (v) => calls.push(`code:${v}`), onCaret: (pos) => calls.push(`caret:${pos.line}:${pos.col}`) },
      statusbar: [{ id: 'pos', text: '2 行 1 列' }, { id: 'state', text: '未保存', tone: 'dirty' }, { id: 'branch', text: 'main', tone: 'end' }],
      onSaveShortcut: () => calls.push('save'),
    }) as unknown as VNode
    const text = allText(vnode)
    for (const s of ['Trae', 'src', 'app.ts', '已截断', '2 行 1 列', '未保存', 'main']) expect(text).toContain(s)
    const crumbs = findAll(vnode, (v) => classOf(v).split(/\s+/).includes('an-wb-crumb'))
    expect(crumbs.length).toBe(3)
    expect(classOf(crumbs[2])).toContain('is-current')
    const pathInput = findAll(vnode, (v) => classOf(v).includes('an-wb-pathbar__input'))[0]
    expect((pathInput.props as any).placeholder).toBe('文件路径')
    ;(pathInput.props as any).onInput({ target: { value: 'src/b.ts' } })
    ;(pathInput.props as any).onKeydown({ key: 'Enter' })
    const code = findAll(vnode, (v) => classOf(v).includes('an-wb-code__area'))[0] as any
    expect(code.type).toBe('textarea')
    ;(code.props as any).onInput({ target: { value: 'const a = 9' } })
    ;(code.props as any).onClick({ target: { value: 'ab\ncd', selectionStart: 4 } })
    ;(findAll(vnode, (v) => (v.props as any)?.['data-action'] === 'save')[0].props as any).onClick()
    ;(vnode.props as any).onKeydown({ ctrlKey: true, metaKey: false, shiftKey: false, key: 's', preventDefault() { calls.push('prevent') } })
    expect(calls).toEqual(['path-in:src/b.ts', 'path-open', 'code:const a = 9', 'caret:2:2', 'tool:save', 'prevent', 'save'])
    const hl = findAll(vnode, (v) => classOf(v).includes('an-wb-code__hl'))[0] as any
    expect(String(hl.props.innerHTML)).toContain('an-wb-tok-kw')
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-code__ln') && classOf(v).includes('is-current')).length).toBe(1)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-statusbar__item') && classOf(v).includes('is-end')).length).toBe(1)
  })

  it('editor 选区：onSelection 回传起止行列与所选原文（可跨行）', () => {
    const sels: Array<{ startLine: number; startCol: number; endLine: number; endCol: number; text: string }> = []
    const vnode = shellWorkbenchPanels.editor({
      document: { kind: 'code', lines: ['a', 'b', 'c'], editable: true, onSelection: (sel) => sels.push(sel) },
    }) as unknown as VNode
    const code = findAll(vnode, (v) => classOf(v).includes('an-wb-code__area'))[0] as any
    ;(code.props as any).onSelect({ target: { value: 'a\nb\nc', selectionStart: 2, selectionEnd: 7 } })
    ;(code.props as any).onClick({ target: { value: 'a\nb\nc', selectionStart: 4, selectionEnd: 4 } })
    expect(sels).toEqual([
      { startLine: 2, startCol: 1, endLine: 3, endCol: 2, text: 'b\nc' },
      { startLine: 3, startCol: 1, endLine: 3, endCol: 1, text: '' },
    ])
  })

  it('editor diff：多文件差异按 section 渲染，meta/add/del 行有状态类', () => {
    const vnode = shellWorkbenchPanels.editor({ document: { kind: 'diff', files: [
      { id: 'a', file: 'src/a.ts', lines: [{ kind: 'meta', text: '+1 -0' }, { kind: 'hunk', text: '@@ -1 +1 @@' }, { kind: 'add', text: 'x', oldNo: '', newNo: 1 }] },
      { id: 'b', file: 'src/b.ts', lines: [{ kind: 'del', text: 'y', oldNo: 1, newNo: '' }] },
    ] } }) as unknown as VNode
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-diff__section')).length).toBe(2)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-diff__line') && classOf(v).includes('is-add')).length).toBe(1)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-diff__line') && classOf(v).includes('is-meta')).length).toBe(1)
    expect(allText(vnode)).toContain('src/b.ts')
  })
})

describe('contract-10 新增官方面板：agentChat / explorer / terminal', () => {
  it('agentChat：头图标组、消息操作条、参考规则、排队卡、composer 全由壳画', () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.agentChat({
      title: 'TRAE 对话', subtitle: 'E:/proj', badge: '运行中',
      headerActions: [{ id: 'new', icon: 'plus', title: '新建对话' }, { id: 'history', icon: 'history', title: '历史任务' }],
      headerMenu: [{ id: 'export', icon: 'ellipsis', label: '导出会话' }],
      onHeaderAction: (id: string) => calls.push(`head:${id}`),
      messages: [
        { id: 'u1', role: 'user', content: '修一下 bug', contexts: [{ id: 'c1', label: 'CLAUDE.md', title: '第 3-5 行摘录' }], actions: [{ id: 'copy', icon: 'copy', title: '复制' }] },
        { id: 'a1', role: 'assistant', model: 'sonnet', content: '已修复', tools: [{ id: 't1', name: 'bash', status: 'success', title: '运行测试', summary: 'npm test' }], actions: [{ id: 'delete', icon: 'discard', title: '删除' }] },
      ],
      taskHub: { done: 2, total: 3, goal: '修一下 bug', onConfirm: () => calls.push('confirm') },
      rules: { chips: [{ id: 'r1', label: '1 rules · CLAUDE.md' }] },
      followups: [{ id: 'f1', title: '继续完成上面的任务' }],
      onMessageAction: (id: string, action: string) => calls.push(`msg:${id}:${action}`),
      onSuggestion: (id: string) => calls.push(`suggest:${id}`),
      composer: { value: '', contexts: [{ id: 'c2', label: 'app.ts', title: '第 3-5 行摘录' }], autoApprove: { label: '自动审批', active: true }, agent: { label: 'Agent' }, model: { label: 'sonnet' }, microphone: { icon: 'attach', title: '语音' }, send: { onSend: () => calls.push('send') }, onInput: (v: string) => calls.push(`input:${v}`) },
    } as any) as unknown as VNode
    expect((vnode.props as any)['data-panel']).toBe('workbench.agentChat')
    expect(allText(vnode)).toContain('TRAE 对话')
    expect(allText(vnode)).toContain('修一下 bug')
    const md = findAll(vnode, (v) => classOf(v).includes('an-wb-md'))[0]
    expect(String((md.props as any).innerHTML)).toContain('已修复')
    expect(allText(vnode)).toContain('参考内容')
    expect(allText(vnode)).toContain('自动审批')
    const ctxChip = findAll(vnode, (v) => (v.props as any)?.['data-context'] === 'c2')[0]
    expect((ctxChip.props as any).title).toBe('第 3-5 行摘录')
    expect(findAll(vnode, (v) => (v.props as any)?.['data-message'] === 'u1').length).toBe(1)
    expect(findAll(vnode, (v) => (v.props as any)?.['data-tool'] === 't1').length).toBe(1)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-chat__input')).length).toBe(1)
    ;(findAll(vnode, (v) => (v.props as any)?.['data-action'] === 'copy')[0].props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-taskhub-confirm'] === '')[0].props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-suggestion'] === 'f1')[0].props as any).onClick()
    ;(findAll(vnode, (v) => classOf(v).includes('an-wb-chat__send'))[0].props as any).onClick()
    expect(calls).toEqual(['msg:u1:copy', 'confirm', 'suggest:f1', 'send'])
  })

  it('composer suggestions：输入建议内联展示候选并回 onSuggestionSelect', () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.agentChat({ composer: {
      value: '/sk',
      suggestions: [
        { id: '/skill review', label: '/skill review', description: '代码审查', kind: 'skill', active: true, groupLabel: '技能', icon: 'skill', badge: '已启用' },
        { id: '/compact', label: '/compact', kind: 'command', groupLabel: '动作', icon: 'history' },
      ],
      onSuggestionSelect: (id: string) => calls.push(`pick:${id}`),
      send: {},
    } } as any) as unknown as VNode
    const box = findAll(vnode, (v) => classOf(v).includes('an-wb-chat__suggestions'))[0]
    expect(box, '有 suggestions 时渲染建议列表').toBeTruthy()
    expect(allText(box)).toContain('/skill review')
    expect(allText(box)).toContain('代码审查')
    expect(allText(box)).toContain('技能')
    expect(allText(box)).toContain('动作')
    expect(allText(box)).toContain('已启用')
    const first = findAll(vnode, (v) => (v.props as any)?.['data-composer-suggestion'] === '/skill review')[0]
    expect(first).toBeTruthy()
    ;(first.props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-composer-suggestion'] === '/compact')[0].props as any).onClick()
    expect(calls).toEqual(['pick:/skill review', 'pick:/compact'])
    const plain = shellWorkbenchPanels.agentChat({ composer: { value: '/', send: {} } } as any) as unknown as VNode
    expect(findAll(plain, (v) => classOf(v).includes('an-wb-chat__suggestions')).length).toBe(0)
  })

  it('composer ＋更多：onMore 按钮出现；menu 浮层项回传 id，无 menu 时不画浮层', () => {
    const calls: string[] = []
    const base = { value: '', send: {}, onMore: () => calls.push('more') }
    const noMenu = shellWorkbenchPanels.agentChat({ composer: base } as any) as unknown as VNode
    const plusBtn = findAll(noMenu, (v) => (v.props as any)?.['data-composer-more'] === '')[0]
    expect(plusBtn, 'tools 行必须有 ＋更多 按钮').toBeTruthy()
    ;(plusBtn.props as any).onClick()
    expect(calls).toEqual(['more'])
    expect(findAll(noMenu, (v) => (v.props as any)?.['data-composer-menu'] !== undefined).length).toBe(0)

    const withMenu = shellWorkbenchPanels.agentChat({ composer: {
      ...base,
      menu: [
        { id: 'cmd', label: '命令', icon: 'terminal' },
        { id: 'skill', label: '技能', icon: 'sparkle', active: true },
      ],
      onMenuSelect: (id: string) => calls.push(`menu:${id}`),
    } } as any) as unknown as VNode
    const pop = findAll(withMenu, (v) => (v.props as any)?.['data-composer-menu'] === 'plus')[0]
    expect(pop, '有 menu 时画 plus 浮层').toBeTruthy()
    const trigger = findAll(withMenu, (v) => (v.props as any)?.['data-composer-menu-trigger'] === 'plus')[0]
    expect(trigger, '触发器带 data-composer-menu-trigger=plus').toBeTruthy()
    const cmd = findAll(withMenu, (v) => (v.props as any)?.['data-action'] === 'cmd')[0]
    expect(cmd, '浮层菜单项用 data-action 可定位').toBeTruthy()
    ;(cmd.props as any).onClick()
    expect(calls).toEqual(['more', 'menu:cmd'])
  })

  it('composer 菜单项 description：有就渲染第二行灰字，没有就不渲染', () => {
    const vnode = shellWorkbenchPanels.agentChat({ composer: {
      value: '',
      menu: [
        { id: 'a1', label: '兴恒意', description: '通用编程助手' },
        { id: 'a2', label: '仅标签' },
      ],
    } } as any) as unknown as VNode
    const withDesc = findAll(vnode, (v) => (v.props as any)?.['data-action'] === 'a1')[0]
    const noDesc = findAll(vnode, (v) => (v.props as any)?.['data-action'] === 'a2')[0]
    expect(allText(withDesc)).toContain('兴恒意')
    expect(allText(withDesc)).toContain('通用编程助手')
    expect(findAll(withDesc, (v) => classOf(v).includes('an-wb__more-item-desc')).length).toBe(1)
    expect(allText(noDesc)).not.toContain('undefined')
    expect(findAll(noDesc, (v) => classOf(v).includes('an-wb__more-item-desc')).length).toBe(0)
  })

  it('approval / agent / model：有 menu 时点开浮层选档（非循环切换），无 menu 保留原回调', () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.agentChat({ composer: {
      value: '',
      autoApprove: { label: '自动审批', active: false, onToggle: () => calls.push('toggle'),
        menu: [{ id: 'yolo', label: '全部允许' }, { id: 'safe', label: '安全模式', active: true }],
        onMenuSelect: (id: string) => calls.push(`approve:${id}`) },
      agent: { label: 'Coder', onSelect: () => calls.push('agent-select'),
        menu: [{ id: 'coder', label: 'Coder' }, { id: 'reviewer', label: 'Reviewer' }],
        onMenuSelect: (id: string) => calls.push(`agent:${id}`) },
      model: { label: 'sonnet', onSelect: () => calls.push('model-select'),
        menu: [{ id: 'sonnet', label: 'Sonnet' }, { id: 'opus', label: 'Opus' }],
        onMenuSelect: (id: string) => calls.push(`model:${id}`) },
      send: {},
    } } as any) as unknown as VNode
    for (const key of ['approve', 'agent', 'model']) {
      expect(findAll(vnode, (v) => (v.props as any)?.['data-composer-menu'] === key).length,
        `${key} 有 menu 时应画浮层`).toBe(1)
      expect(findAll(vnode, (v) => (v.props as any)?.['data-composer-menu-trigger'] === key).length,
        `${key} 触发器`).toBe(1)
    }
    ;(findAll(vnode, (v) => (v.props as any)?.['data-action'] === 'yolo')[0].props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-action'] === 'reviewer')[0].props as any).onClick()
    ;(findAll(vnode, (v) => (v.props as any)?.['data-action'] === 'opus')[0].props as any).onClick()
    expect(calls).toEqual(['approve:yolo', 'agent:reviewer', 'model:opus'])

    const plain = shellWorkbenchPanels.agentChat({ composer: {
      value: '',
      autoApprove: { label: '自动审批', onToggle: () => calls.push('toggle') },
      agent: { label: 'Coder', onSelect: () => calls.push('agent-select') },
      model: { label: 'sonnet', onSelect: () => calls.push('model-select') },
      send: {},
    } } as any) as unknown as VNode
    for (const marker of ['data-composer-approve', 'data-composer-agent', 'data-composer-model']) {
      const btn = findAll(plain, (v) => (v.props as any)?.[marker] === '')[0]
      expect(btn, `${marker} 无 menu 时是普通按钮`).toBeTruthy()
      expect((btn.props as any)?.['data-composer-menu-trigger'], '无 menu 不挂浮层控制器').toBeUndefined()
      ;(btn.props as any).onClick()
    }
    expect(calls.slice(-3)).toEqual(['toggle', 'agent-select', 'model-select'])
  })

  it('terminal 选区：输出区 mouseup 回传所选纯文本（含清空为 空串）', () => {
    const sels: string[] = []
    const vnode = shellWorkbenchPanels.terminal({
      lines: [{ id: 'l1', text: 'dir output' }, { id: 'l2', text: 'second line' }],
      command: { value: '', onInput: () => {}, onSubmit: () => {} },
      onSelection: (text: string) => sels.push(text),
    }) as unknown as VNode
    const out = findAll(vnode, (v) => classOf(v).includes('an-wb-terminal__output'))[0] as any
    const el = { contains: () => true } as unknown as HTMLElement
    const prev = (globalThis as any).window
    ;(globalThis as any).window = { getSelection: () => ({ rangeCount: 1, getRangeAt: () => ({ commonAncestorContainer: el }), toString: () => 'second line' }) }
    try {
      out.props.onMouseUp({ currentTarget: el })
      ;(globalThis as any).window.getSelection = () => ({ rangeCount: 0, getRangeAt: () => ({ commonAncestorContainer: el }), toString: () => '' })
      out.props.onKeyUp({ currentTarget: el })
    } finally {
      if (prev === undefined) delete (globalThis as any).window
      else (globalThis as any).window = prev
    }
    expect(sels).toEqual(['second line', ''])
  })

  it('explorer / terminal：树与命令行只收业务数据，回调带回真实路径与命令', () => {
    const calls: string[] = []
    const explorer = shellWorkbenchPanels.explorer({
      title: '资源管理器',
      toolbar: [{ id: 'new', icon: 'plus', label: '新建文件' }],
      onToolbarAction: (id: string) => calls.push(`tool:${id}`),
      pathInput: { value: 'E:/proj', onInput: (v: string) => calls.push(`path:${v}`) },
      filter: { value: 'src', onInput: (v: string) => calls.push(`filter:${v}`) },
      nodes: [{ id: 'src', path: 'src', name: 'src', kind: 'folder', expanded: true, children: [
        { id: 'a', path: 'src/a.ts', name: 'a.ts', kind: 'file', status: 'M' },
      ] }],
      onSelect: (path: string) => calls.push(`select:${path}`),
      onToggle: (path: string) => calls.push(`toggle:${path}`),
    } as any) as unknown as VNode
    expect((explorer.props as any)['data-panel']).toBe('workbench.explorer')
    expect(allText(explorer)).toContain('a.ts')
    expect(findAll(explorer, (v) => classOf(v).includes('an-wb-tree__children')).length).toBe(1)
    ;(findAll(explorer, (v) => (v.props as any)?.['data-path'] === 'src/a.ts')[0].children as any[])[0].props.onClick()
    ;(findAll(explorer, (v) => (v.props as any)?.['data-path'] === 'src')[0].children as any[])[0].props.onClick()
    expect(calls).toEqual(['select:src/a.ts', 'toggle:src'])

    const terminal = shellWorkbenchPanels.terminal({
      title: '终端',
      lines: [{ id: 'l1', text: '$ git status', kind: 'echo' }],
      output: 'nothing to commit',
      command: { value: 'git status', onInput: (v: string) => calls.push(`cmd:${v}`), onSubmit: () => calls.push('run') },
    } as any) as unknown as VNode
    expect((terminal.props as any)['data-panel']).toBe('workbench.terminal')
    expect(allText(terminal)).toContain('nothing to commit')
    const input = findAll(terminal, (v) => classOf(v).includes('an-wb-terminal__input'))[0]
    ;(input.props as any).onInput({ target: { value: 'ls' } })
    ;(input.props as any).onKeydown({ key: 'Enter', defaultPrevented: false, preventDefault() {} })
    expect(calls).toEqual(['select:src/a.ts', 'toggle:src', 'cmd:ls', 'run'])
  })

  it('五型面板的非法外观参数都在任意嵌套层被拦住', () => {
    for (const id of Object.keys(WORKBENCH_PANELS) as Array<keyof typeof WORKBENCH_PANELS>) {
      const keys = auditWorkbenchParams(id, { class: 'x', composer: { style: 'color:red' }, nodes: [{ innerHTML: '<b>' }] }).map((i) => i.key)
      for (const forbidden of ['class', 'innerHTML', 'style']) expect(keys, `${id} 未拦住 ${forbidden}`).toContain(forbidden)
    }
  })
})

/* ── 原版 Trae CN agentChat 对齐（2026-12-17）────────────────────────────── */
describe('agentChat 对齐原版 Trae CN：CSS 裁剪与字形注册', () => {
  const css = () => fs.readFileSync(path.join(process.cwd(), 'src/workbench-panels.css'), 'utf8').replace(/\s+/g, ' ')

  it('A1 图形工具条 labeled summary 横向排列，不再竖排裁剪', () => {
    expect(css()).toMatch(/\.an-wb-graph__pop\s*>\s*summary\.an-wb-iconbtn--labeled\s*\{[^}]*display:\s*inline-flex[^}]*\}/)
    expect(css()).toMatch(/\.an-wb-graph__pop\s*>\s*summary\.an-wb-iconbtn--labeled\s*\{[^}]*align-items:\s*center[^}]*\}/)
    expect(css()).toMatch(/\.an-wb-graph__pop\s*>\s*summary\.an-wb-iconbtn--labeled\s*\{[^}]*gap:\s*3px[^}]*\}/)
  })

  it('A2 composer 档位按钮覆盖 inline-grid+24px，横向自适应不被裁', () => {
    const rule = css().match(/\.an-wb__more-summary\.an-wb-chat__tool-summary\s*\{[^}]*\}/)?.[0] || ''
    expect(rule, '缺组合选择器规则').toBeTruthy()
    expect(rule).toMatch(/display:\s*inline-flex/)
    expect(rule).toMatch(/align-items:\s*center/)
    expect(rule).toMatch(/width:\s*auto/)
    expect(rule).toMatch(/height:\s*24px/)
    expect(rule).toMatch(/gap:\s*4px/)
    expect(rule).toMatch(/padding:\s*3px 6px/)
    expect(rule).toMatch(/white-space:\s*nowrap/)
  })

  it('B1 十四个原版字形：码点表与 CSS data-glyph 一一对应', () => {
    const glyphs: Record<string, string> = {
      commentAdd: '\\ea6b', commentDiscussion: '\\eac7', search: '\\ea6d', desktopDownload: '\\ea78',
      share: '\\ec25', close: '\\ea76', shield: '\\eb53', robot: '\\ec20', mic: '\\ec12', quote: '\\eb33',
      fileMedia: '\\eaea', remove: '\\eb3b', thumbsup: '\\eb6c', thumbsdown: '\\eb6b',
    }
    const raw = css()
    for (const [name, point] of Object.entries(glyphs)) {
      expect(CODICON_GLYPHS[name], `缺码点：${name}`).toBe(point)
      expect(raw.replace(/\s+/g, ' '), `CSS 缺字形规则：${name}`).toContain(
        `[data-glyph='${point.replace('\\', '\\\\')}']::before { content: '${point}'; }`,
      )
    }
  })

  it('B2 头部：title 空不回退「新任务」，badge 仅显式传，默认无 headerMenu「…」', () => {
    const vnode = shellWorkbenchPanels.agentChat({ composer: {} } as any) as unknown as VNode
    expect(allText(vnode)).not.toContain('新任务')
    expect(allText(vnode)).not.toContain('更多操作')
    expect(findAll(vnode, (v) => (v.props as any)?.['data-header-more'] === '').length).toBe(0)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-chat__badge')).length).toBe(0)
    // 显式传入时显现
    const full = shellWorkbenchPanels.agentChat({ title: '任务 A', badge: '运行中', composer: {} } as any) as unknown as VNode
    expect(allText(full)).toContain('任务 A')
    expect(allText(full)).toContain('运行中')
  })

  it('B2 头部：headerActions 七枚原版字形逐枚渲染并回传 id', () => {
    const calls: string[] = []
    const acts = [
      { id: 'commentAdd', icon: 'commentAdd' }, { id: 'history', icon: 'history' },
      { id: 'commentDiscussion', icon: 'commentDiscussion' }, { id: 'search', icon: 'search' },
      { id: 'desktopDownload', icon: 'desktopDownload' }, { id: 'share', icon: 'share' }, { id: 'close', icon: 'close' },
    ]
    const vnode = shellWorkbenchPanels.agentChat({ headerActions: acts as any, onHeaderAction: (id: string) => calls.push(id), composer: {} } as any) as unknown as VNode
    for (const a of acts) {
      const btn = findAll(vnode, (v) => (v.props as any)?.['data-action'] === a.id)[0]
      expect(btn, `缺头部动作：${a.id}`).toBeTruthy()
      expect(origKeys(btn as VNode), `${a.id} 未用原版 Trae SVG`).toContain(a.icon)
      ;(btn.props as any).onClick()
    }
    expect(calls).toEqual(acts.map((a) => a.id))
  })

  it('B2 头部 CSS：16px 图标、gap 14px、hover 圆角浅灰底', () => {
    const text = css()
    const headRule = text.match(/\.an-wb-chat__head[^{]*\{[^}]*\}/g)?.join(' ') || ''
    expect(headRule, '缺 chat 头部布局规则').toMatch(/gap:\s*14px/)
    expect(text).toMatch(/\.an-wb-chat__head\s+\.an-wb-iconbtn[^{]*\{[^}]*width:\s*16px[^}]*\}/)
    expect(text).toMatch(/\.an-wb-chat__head\s+\.an-wb-iconbtn:hover[^{]*\{[^}]*border-radius:[^}]*\}/)
  })

  it('B3 composer 底行顺序与图标：+ → approve(shield) → agent(robot) → spacer → model(chevronDown) → mic → send(arrowUp)', () => {
    const vnode = shellWorkbenchPanels.agentChat({ composer: {
      value: 'hi',
      menu: [{ id: 'cmd', label: '命令' }],
      autoApprove: { label: '自动', menu: [{ id: 'a', label: 'A' }] },
      agent: { label: 'Agent', menu: [{ id: 'r', label: 'R' }] },
      model: { label: 'sonnet', menu: [{ id: 's', label: 'S' }] },
      microphone: { icon: 'mic' },
      send: {},
    } } as any) as unknown as VNode
    const tools = findAll(vnode, (v) => classOf(v).split(/\s+/).includes('an-wb-chat__tools'))[0]
    const kids = (tools.children as any[]).filter(Boolean)
    const mark = (v: any): string => {
      for (const k of ['data-composer-more', 'data-composer-approve', 'data-composer-agent', 'data-composer-model']) {
        if (v.props?.[k] === '') return k
      }
      if (v.props?.['data-composer-mic'] === '') return 'mic'
      if (classOf(v).includes('an-wb__spacer')) return 'spacer'
      if (classOf(v).includes('an-wb-chat__send')) return 'send'
      return ''
    }
    expect(kids.map(mark).filter(Boolean)).toEqual([
      'data-composer-more', 'data-composer-approve', 'data-composer-agent', 'spacer', 'data-composer-model', 'mic', 'send',
    ])
    const glyphOf = (marker: string) => {
      const host = findAll(vnode, (v) => (v.props as any)?.[marker] === '')[0]
      return origKeys(host as VNode)
    }
    expect(glyphOf('data-composer-approve')).toContain('shield')
    expect(glyphOf('data-composer-agent')).toContain('robot')
    expect(glyphOf('data-composer-more')).toContain('plus')
    expect(glyphOf('data-composer-model')).toContain('chevronDown')
    expect(glyphOf('data-composer-model')).not.toContain('sparkle')
    expect(glyphOf('data-composer-mic')).toContain('mic')
  })

  it('B3 send：disabled 只受 send.disabled，composer.disabled 不屏蔽；运行中出 stop 方块', () => {
    const base = { value: 'x', disabled: true, menu: [{ id: 'c', label: '命令' }] }
    const normal = shellWorkbenchPanels.agentChat({ composer: { ...base, send: { disabled: false } } } as any) as unknown as VNode
    const send1 = findAll(normal, (v) => classOf(v).includes('an-wb-chat__send'))[0]
    expect(send1.props?.disabled, 'composer.disabled 不应屏蔽 send').toBe(false)
    expect(origKeys(send1 as VNode).filter((k) => k === 'arrowUp').length).toBe(1)

    const stopped = shellWorkbenchPanels.agentChat({ composer: { ...base, send: { running: true } } } as any) as unknown as VNode
    const send2 = findAll(stopped, (v) => classOf(v).includes('an-wb-chat__send'))[0]
    expect(origKeys(send2 as VNode).filter((k) => k === 'stop').length).toBe(1)
    expect(send2.props?.disabled).toBe(false)
  })

  it('B3 enhance 可选槽位：右上角 sparkle 按钮回传 onClick；不传则不渲染', () => {
    const none = shellWorkbenchPanels.agentChat({ composer: {} } as any) as unknown as VNode
    expect(findAll(none, (v) => (v.props as any)?.['data-composer-enhance'] === '').length).toBe(0)
    let hit = false
    const vnode = shellWorkbenchPanels.agentChat({ composer: { enhance: { title: '优化输入', onClick: () => { hit = true } } } } as any) as unknown as VNode
    const btn = findAll(vnode, (v) => (v.props as any)?.['data-composer-enhance'] === '')[0]
    expect(btn, '缺 enhance 按钮').toBeTruthy()
    expect(origKeys(btn as VNode).filter((k) => k === 'sparkle').length).toBe(1)
    ;(btn.props as any).onClick()
    expect(hit).toBe(true)
  })

  it('B3 composer CSS：浅灰 12px 大圆角、textarea64/13、send28/6、菜单向上240px', () => {
    const text = css()
    const composer = text.match(/\.an-wb-chat__composer\s*\{[^}]*\}/)?.[0] || ''
    expect(composer).toMatch(/border-radius:\s*var\(--an-radius-lg\)/)
    expect(composer).toMatch(/margin:\s*0 12px 10px/)
    expect(composer).toMatch(/padding:\s*4px 6px 6px/)
    const input = text.match(/\.an-wb-chat__input\s*\{[^}]*\}/)?.[0] || ''
    expect(input).toMatch(/min-height:\s*64px/)
    expect(input).toMatch(/font:\s*var\(--an-text-base2\)/)
    const send = text.match(/\.an-wb-chat__send[^{]*\{[^}]*\}/)?.[0] || ''
    expect(send).toMatch(/width:\s*28px/)
    expect(send).toMatch(/height:\s*28px/)
    expect(send).toMatch(/border-radius:\s*var\(--an-radius-m\)/)
    expect(text).toMatch(/\.an-wb-composer-menu\s*\{[^}]*position:\s*fixed[^}]*z-index:\s*var\(--an-z-popover,\s*10050\)[^}]*\}/)
    expect(text).toMatch(/\.an-wb-composer-menu\[data-composer-menu="plus"\]\s*\{[^}]*width:\s*208px/)
  })

  it('B4 assistant 头隐藏，运行中在消息末尾出原版 shimmer 状态；用户 actions 默认 hover 显示', () => {
    const done = shellWorkbenchPanels.agentChat({ messages: [
      { id: 'a1', role: 'assistant', model: 'sonnet', content: 'ok' },
    ], composer: {} } as any) as unknown as VNode
    expect(findAll(done, (v) => classOf(v).includes('an-wb-msg__agent')).length, '原版无 TRAE+模型头').toBe(0)
    expect(allText(done)).not.toContain('sonnet')

    const running = shellWorkbenchPanels.agentChat({ messages: [
      { id: 'a2', role: 'assistant', status: 'running', content: 'thinking', progress: { label: '正在读取文件…' } },
    ], composer: {} } as any) as unknown as VNode
    expect(findAll(running, (v) => classOf(v).includes('an-wb-chat__task-tail-label')).length).toBe(1)
    expect(allText(running)).toContain('正在读取文件…')

    const user = shellWorkbenchPanels.agentChat({ messages: [
      { id: 'u1', role: 'user', content: 'hi', actions: [{ id: 'copy', icon: 'copy' }] },
    ], composer: {} } as any) as unknown as VNode
    expect(findAll(user, (v) => classOf(v).includes('an-wb-msg__footer')).length).toBeGreaterThan(0)
    expect(css()).toMatch(/\.an-wb-msg--user\s+\.an-wb-msg__footer\s*\{[^}]*opacity:\s*0[^}]*\}/)
    expect(css()).toMatch(/\.an-wb-msg--user:hover\s+\.an-wb-msg__footer[^{]*\{[^}]*opacity:\s*1[^}]*\}/)
  })

  it('B4 changes 卡片：+N/-N、展开文件行、头/↗/文件路径三种回调', () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.agentChat({ messages: [
      { id: 'm1', role: 'assistant', changes: {
        count: 3, additions: 12, deletions: 4, expanded: true,
        files: [{ id: 'f1', path: 'src/a.ts' }, { id: 'f2', path: 'src/b.ts' }],
      } },
    ], onMessageAction: (id: string, action: string) => calls.push(`${id}:${action}`), composer: {} } as any) as unknown as VNode
    expect(allText(vnode)).toContain('3 个文件已更改')
    expect(allText(vnode)).toContain('+12')
    expect(allText(vnode)).toContain('-4')
    const card = findAll(vnode, (v) => classOf(v).includes('an-wb-msg__changes'))[0]
    expect(card).toBeTruthy()
    const head = findAll(card as VNode, (v) => classOf(v).includes('an-wb-msg__changes-head'))[0]
    ;(head.props as any).onClick()
    const open = findAll(card as VNode, (v) => (v.props as any)?.['data-change-action'] === 'open-changes')[0]
    expect(open).toBeTruthy(); (open.props as any).onClick()
    const file = findAll(card as VNode, (v) => (v.props as any)?.['data-change-path'] === 'src/a.ts')[0]
    expect(file).toBeTruthy(); (file.props as any).onClick()
    expect(calls).toEqual(['m1:toggle-changes', 'm1:open-changes', 'm1:open-change:src/a.ts'])
    expect(findAll(card as VNode, (v) => (v.props as any)?.['data-change-path']).length).toBe(2)
    // 无 additions 时不显 +N
    const noNum = shellWorkbenchPanels.agentChat({ messages: [
      { id: 'm2', role: 'assistant', changes: { count: 1, files: [] } },
    ], composer: {} } as any) as unknown as VNode
    expect(allText(noNum)).not.toContain('+undefined')
  })

  it('B4 meta 圆环进度与任务中心「修改的文件」全部撤销/保留回调', () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.agentChat({
      messages: [{ id: 'm1', role: 'assistant', content: 'x', meta: { label: '代码变更', percent: 66 } }],
      taskHub: {
        done: 1, total: 2, goal: '修复问题', expanded: true, activeTab: 'files',
        files: [{ id: 'src/a.ts', path: 'src/a.ts' }, { id: 'src/b.ts', path: 'src/b.ts' }],
        busy: false, onDiscard: () => calls.push('discard'), onKeep: () => calls.push('keep'),
      },
      composer: {},
    } as any) as unknown as VNode
    expect(allText(vnode)).toContain('代码变更')
    expect(allText(vnode)).toContain('66%')
    const ring = findAll(vnode, (v) => classOf(v).includes('an-wb-msg__meta-ring'))[0]
    expect(ring, 'meta 圆环进度').toBeTruthy()
    const arc = findAll(ring as VNode, (v) => typeof (v.props as any)?.['stroke-dasharray'] === 'string')[0]
    expect(arc, '圆环按 percent 画出弧长').toBeTruthy()
    expect((arc.props as any)['stroke-dasharray']).not.toBe('0.00 28.27')
    const hub = findAll(vnode, (v) => classOf(v).includes('an-wb-chat__taskshub'))[0]
    expect(hub).toBeTruthy()
    expect(allText(hub as VNode)).toContain('2 个文件待审查')
    expect(allText(hub as VNode)).toContain('全部撤销')
    expect(allText(hub as VNode)).toContain('全部保留')
    const discard = findAll(hub as VNode, (v) => classOf(v).includes('an-wb-taskshub__discard'))[0]
    const keep = findAll(hub as VNode, (v) => classOf(v).includes('an-wb-taskshub__keep'))[0]
    ;(discard.props as any).onClick(); (keep.props as any).onClick()
    expect(calls).toEqual(['discard', 'keep'])
  })

  it('B4 任务中心 busy 禁用；工具汇总默认收起、thinking 无左边框、followups 8px 胶囊', () => {
    const busy = shellWorkbenchPanels.agentChat({
      taskHub: { done: 0, total: 3, busy: true, expanded: true, activeTab: 'files', files: [{ id: 'a', path: 'a' }], running: false },
      composer: {},
    } as any) as unknown as VNode
    const discards = findAll(busy, (v) => classOf(v).includes('an-wb-taskshub__discard'))
    const keeps = findAll(busy, (v) => classOf(v).includes('an-wb-taskshub__keep'))
    expect(discards[0].props?.disabled).toBe(true)
    expect(keeps[0].props?.disabled).toBe(true)

    const collapsed = shellWorkbenchPanels.agentChat({ messages: [
      { id: 'm1', role: 'assistant', status: 'running', tools: [
        { id: 't1', name: 'bash', status: 'success' }, { id: 't2', name: 'read', status: 'success' },
      ], toolsOpen: false, thinking: 'hmm', progress: { label: '执行中' } },
    ], composer: {} } as any) as unknown as VNode
    expect(findAll(collapsed, (v) => (v.props as any)?.['data-tool'] === 't1').length, '工具汇总默认收起').toBe(0)
    expect(findAll(collapsed, (v) => classOf(v).includes('an-wb-msg__thinking')).length).toBe(1)
    expect(findAll(collapsed, (v) => classOf(v).includes('an-wb-chat__task-tail-label')).length).toBe(1)

    const text = css()
    expect(text).toMatch(/\.an-wb-msg__tools\s*\{[^}]*border:\s*0/)
    expect(text).toMatch(/\.an-wb-msg__thinking[^{]*\{[^}]*border-left:\s*0/)
    expect(text).toMatch(/\.an-wb-chat__followup\s*\{[^}]*border-radius:\s*8px[^}]*\}/)
    expect(text).not.toMatch(/\.an-wb-chat__followup\s*\{[^}]*color:\s*var\(--an-wb-accent\)/)
  })

  // ── 修复轮：浮层互斥 + fixed 定位（contract-11 保持） ──────────────────
  it('C1 composer 浮窗：单一控制器 fixed 定位（不裁切），宽度 208/240/260 + 子面板 300/cqw', () => {
    const text = css().replace(/\s+/g, ' ')
    const menu = text.match(/\.an-wb-composer-menu\s*\{[^}]*\}/)?.[0] || ''
    expect(menu, '浮窗 fixed + z-index 走 --an-z-popover').toMatch(/position:\s*fixed/)
    expect(menu).toMatch(/z-index:\s*var\(--an-z-popover,\s*10050\)/)
    expect(menu, '主面板 padding 6px + 圆角 12px').toMatch(/padding:\s*6px/)
    expect(menu).toMatch(/border-radius:\s*var\(--an-radius-lg\)/)
    expect(menu, 'popover 背景 + 浮层阴影').toMatch(/background:\s*var\(--an-popover, var\(--an-wb-surface\)\)/)
    expect(menu).toMatch(/box-shadow:\s*var\(--an-shadow-float\)/)
    expect(text, 'hidden 生效').toMatch(/\.an-wb-composer-menu\[hidden\]\s*\{[^}]*display:\s*none/)
    expect(text, '＋主菜单 208px').toMatch(/\.an-wb-composer-menu\[data-composer-menu="plus"\]\s*\{[^}]*width:\s*208px/)
    expect(text, '审批 240px').toMatch(/\.an-wb-composer-menu\[data-composer-menu="approve"\]\s*\{[^}]*width:\s*240px/)
    expect(text, '助手/模型 260px').toMatch(/\.an-wb-composer-menu\[data-composer-menu="agent"\],\s*\.an-wb-composer-menu\[data-composer-menu="model"\]\s*\{[^}]*width:\s*260px/)
    expect(text, '＋主菜单项 32px 高').toMatch(/\.an-wb-composer-menu\[data-composer-menu="plus"\] \.an-wb__more-item\s*\{[^}]*height:\s*32px/)
    expect(text, '子面板贴主面板右侧 + 300/cqw').toMatch(/\.an-wb-composer-sub\s*\{[^}]*left:\s*100%[^}]*width:\s*min\(300px, calc\(100cqw - 220px\)\)/)
    expect(text, '空间不够放左侧').toMatch(/\.an-wb-composer-sub\.is-left\s*\{[^}]*left:\s*auto[^}]*right:\s*100%/)
    expect(text, '旧 details 浮层定位规则已移除').not.toMatch(/\.an-wb-chat__tool--menu/)
    expect(text, 'composer 仍需 position:relative（enhance 定位）').toMatch(
      /\.an-wb-chat__composer\s*\{[^}]*position:\s*relative/)
  })

  it('C2 补 10 个原版 codicon：registry GLYPHS + CSS data-glyph + codicon() 可产出字形', () => {
    const glyphs: Record<string, string> = {
      chevronRight: '\\eab6', chevronUp: '\\eab7', unfold: '\\eb73', insert: '\\ec11', forward: '\\ec73',
      link: '\\eb15', linkExternal: '\\eb14', openPreview: '\\eb28', thumbsupFilled: '\\ec14', thumbsdownFilled: '\\ec13',
    }
    const raw = css().replace(/\s+/g, ' ')
    for (const [name, point] of Object.entries(glyphs)) {
      expect(CODICON_GLYPHS[name], `registry 缺码点：${name}`).toBe(point)
      expect(codicon(name), `codicon() 产不出字形：${name}`).toBeTruthy()
      expect(raw, `CSS 缺 data-glyph 规则：${name}`).toContain(
        `[data-glyph='${point.replace('\\', '\\\\')}']::before { content: '${point}'; }`)
    }
  })

  it('C3 图标原版化：changes/工具/树/消息操作不再输出 Unicode 冒充字形，全走 codicon', () => {
    const chat = shellWorkbenchPanels.agentChat({
      messages: [{
        id: 'm1', role: 'assistant',
        changes: { count: 2, files: [{ id: 'f1', path: 'a.ts' }], expanded: true },
        actions: [{ id: 'like', icon: 'thumbsupFilled', active: true }, { id: 'dislike', icon: 'thumbsdownFilled' }],
        tools: [{ id: 't1', name: 'bash', status: 'success', expanded: true }], toolsOpen: true,
      }],
      reviewBar: { label: '2 个文件待审查', busy: false },
      composer: {},
    } as any) as unknown as VNode
    const text = allText(chat)
    expect(text, '不允许 ⇅ 冒充 unfold').not.toContain('⇅')
    expect(text, '不允许 ↗ 冒充 linkExternal').not.toContain('↗')
    expect(text, '不允许 ⌃/⌄ 冒充 chevron').not.toMatch(/[⌃⌄]/)
    // 新增字形确实渲染为 data-glyph 节点（chevronDown/Right 折叠态由 C4 资源管理器覆盖）
    for (const key of ['unfold', 'linkExternal', 'chevronUp']) {
      expect(origKeys(chat).filter((k) => k === key).length,
        `未渲染原版 Trae SVG ${key}`).toBeGreaterThan(0)
    }
    // 消息操作 active 态
    const like = findAll(chat, (v) => (v.props as any)?.['data-action'] === 'like')[0]
    expect(like, '消息操作按钮').toBeTruthy()
    expect(classOf(like), 'like 按钮 active 态必须落到 class').toContain('is-active')
    expect(origKeys(like as VNode), 'active 用新版原版 thumbsupFilled 直接命中').toContain('thumbsupFilled')
  })

  it('C4 资源管理器 caret 展开/折叠用原版 chevron SVG，不回落手画/字体图标', () => {
    const tree = shellWorkbenchPanels.explorer({
      title: '资源管理器',
      nodes: [
        { id: 'a', path: 'a', name: 'src', kind: 'folder', expanded: true, children: [
          { id: 'b', path: 'a/b.ts', name: 'b.ts', kind: 'file' },
        ] },
        { id: 'c', path: 'c', name: 'docs', kind: 'folder', expanded: false },
      ],
    } as any) as unknown as VNode
    const carets = findAll(tree, (v) => classOf(v).includes('an-wb-tree__caret'))
    const origCarets = carets.filter((v) => origIcons(v as VNode).length > 0)
    expect(origCarets.length, '折叠节点 caret 走原版 Trae SVG').toBeGreaterThan(0)
    // 展开=chevronDown、折叠=chevronRight
    expect(origKeys(tree).filter((k) => k === 'chevronDown').length).toBeGreaterThan(0)
    expect(origKeys(tree).filter((k) => k === 'chevronRight').length).toBeGreaterThan(0)
    expect(legacyIcons(tree).length, 'caret 不得回落手画 wbIcon/codicon 字体').toBe(0)
  })
})

/* ── 原版 Trae SOLO SVG 图标库接入（contract-11 不变）───────────────────── */
describe('D 原版 Trae SOLO SVG 图标化', () => {
  const css = () => fs.readFileSync(path.join(process.cwd(), 'src/workbench-panels.css'), 'utf8').replace(/\s+/g, ' ')

  it('D1 ORIG_ICON_SVG 92 键 + anWbIcon 原版直出优先/别名/回落/size/className', () => {
    expect(Object.keys(ORIG_ICON_SVG).length, '原版图标库键数').toBe(92)
    for (const k of ['code', 'markdown', 'folderOpen', 'folder-open', 'openPreview', 'open-preview', 'link', 'forward', 'error', 'sync', 'arrowRight', 'arrowLeft', 'comment', 'download', 'thumbsupFilled', 'thumbsdownFilled', 'projectFiles', 'myArtifacts', 'command', 'app', 'skill', 'larkDoc', 'larkContact', 'explore', 'attach'])
      expect(Object.prototype.hasOwnProperty.call(ORIG_ICON_SVG, k), `新图标表缺键：${k}`).toBe(true)
    const v = anWbIcon('commentAdd') as VNode
    expect(classOf(v), '命中出 an-wb-orig-icon').toContain('an-wb-orig-icon')
    expect((v.props as any)['data-orig-icon']).toBe('commentAdd')
    expect((v.props as any).style, 'span 带 size inline style').toMatch(/width:\s*16px/)
    const svg = findAll(v, (x) => x.type === 'svg')[0]
    expect(svg, '内嵌 svg').toBeTruthy()
    expect(svg.props?.viewBox).toBe('0 0 16 16')
    expect(svg.props?.fill).toBe('currentColor')
    const paths = findAll(svg as VNode, (x) => x.type === 'path')
    expect(paths.length, 'svg 内填原版 path（非 innerHTML）').toBeGreaterThan(0)
    expect(svg.children && 'innerHTML' in (svg as any)).toBeFalsy()
    expect(paths[0].props?.d, 'path d 取自原版 SVG').toBeTruthy()
    expect(ORIG_ICON_SVG.commentAdd).toContain(paths[0].props?.d as string)
    // kebab→camel + 原版直出优先（code/markdown 不再借 fileCode/fileText 手画兜底）
    for (const [input, key] of Object.entries({
      'chevron-down': 'chevronDown', 'thumbs-up': 'thumbsup', 'thumbs-down': 'thumbsdown',
      'file-code': 'fileCode', 'new-file': 'newFile', 'comment-add': 'commentAdd',
      'file-media': 'fileMedia', 'cloud-upload': 'cloudUpload', code: 'code',
      markdown: 'markdown', 'settings-gear': 'gear', 'open-preview': 'open-preview',
      'folder-open': 'folder-open', openPreview: 'openPreview', folderOpen: 'folderOpen',
      link: 'link', forward: 'forward', error: 'error', comment: 'comment', sync: 'sync',
      arrowRight: 'arrowRight', thumbsupFilled: 'thumbsupFilled', thumbsdownFilled: 'thumbsdownFilled',
    })) {
      expect((anWbIcon(input) as VNode).props?.['data-orig-icon'], `${input}→${key}`).toBe(key)
    }
    // 未命中回落：orig/codicon 都没有但 wbIcon 有的键 → 手画兜底；只有 codicon 有的键（不在此例）回落 codicon
    expect(classOf(anWbIcon('split') as VNode)).toContain('an-wb-ico')
    // size / className
    const c = anWbIcon('plus', 12, 'my-cls') as VNode
    expect((c.props as any).style).toMatch(/width:\s*12px/)
    expect(classOf(c)).toContain('my-cls')
  })

  it('D2 头部七枚 + composer 底行全部 data-orig-icon，无手画/字体图标', () => {
    const acts = [
      { id: 'commentAdd', icon: 'commentAdd' }, { id: 'history', icon: 'history' },
      { id: 'commentDiscussion', icon: 'commentDiscussion' }, { id: 'search', icon: 'search' },
      { id: 'desktopDownload', icon: 'desktopDownload' }, { id: 'share', icon: 'share' }, { id: 'close', icon: 'close' },
    ]
    const vnode = shellWorkbenchPanels.agentChat({
      headerActions: acts as any, composer: {
        value: 'x',
        menu: [{ id: 'ctx', label: '引用', icon: 'at' }],
        autoApprove: { label: '自动', icon: 'approvalAuto', menu: [{ id: 'a', label: 'A', icon: 'approvalAuto' }] },
        agent: { label: 'Agent', menu: [{ id: 'r', label: 'R', icon: 'robot' }] },
        model: { label: 'sonnet', menu: [{ id: 'm', label: 'M', icon: 'cpu' }] },
        microphone: {}, send: {},
      },
    } as any) as unknown as VNode
    const keys = origKeys(vnode)
    for (const k of ['commentAdd', 'history', 'commentDiscussion', 'search', 'desktopDownload', 'share', 'close',
      'plus', 'approvalAuto', 'robot', 'at', 'cpu']) expect(keys, `缺原版 SVG：${k}`).toContain(k)
    expect(legacyIcons(vnode).map((v) => `${classOf(v)}|${(v.props as any)?.['data-ico'] || (v.props as any)?.['data-glyph'] || ''}`), '渲染层不得有手画 wbIcon/codicon').toEqual([])
  })

  it('D3 消息操作/changesCard/工具行/资源管理器图标全部走原版 SVG', () => {
    const vnode = shellWorkbenchPanels.agentChat({
      composer: {},
      messages: [{
        id: 'm1', role: 'assistant', content: 'ok', status: 'done',
        actions: [
          { id: 'copy', icon: 'copy' }, { id: 'retry', icon: 'retry' }, { id: 'quote', icon: 'quote' },
          { id: 'edit', icon: 'edit' }, { id: 'trash', icon: 'trash' },
        ],
        changes: { count: 2, additions: 3, deletions: 1, files: [{ id: 'a', path: 'src/a.ts' }], expanded: true },
        tools: [{ id: 't1', title: 'run', status: 'success', detail: 'x', expanded: true }], toolsOpen: true,
      }] as any,
    } as any) as unknown as VNode
    const keys = origKeys(vnode)
    for (const k of ['copy', 'retry', 'quote', 'edit', 'trash', 'file', 'unfold', 'linkExternal', 'chevronUp', 'check'])
      expect(keys, `消息区缺原版 SVG：${k}`).toContain(k)
    const explorer = shellWorkbenchPanels.explorer({
      nodes: [{ id: 'src', path: 'src', kind: 'folder', expanded: true, children: [{ id: 'a', path: 'src/a.ts', kind: 'file', status: 'M' }] }],
      toolbar: [{ id: 'newFile', icon: 'newFile' }, { id: 'refresh', icon: 'refresh' }] as any,
    } as any) as unknown as VNode
    const exKeys = origKeys(explorer)
    for (const k of ['newFile', 'refresh', 'chevronDown', 'folder', 'fileCode'])
      expect(exKeys, `资源管理器缺原版 SVG：${k}`).toContain(k)
  })

  it('D4 autoApprove.icon 随档位切换 + menuTitle 顶部标题行 + 菜单项两行原版图标', () => {
    const vnode = shellWorkbenchPanels.agentChat({ composer: {
      autoApprove: {
        label: '自动', icon: 'approvalAuto', menuTitle: '如何批准 Agent 的操作？',
        menu: [
          { id: 'manual', label: '手动审批', icon: 'approvalManual', description: '每次询问' },
          { id: 'auto', label: '自动审批', icon: 'approvalAuto', description: '自动批准', active: true },
          { id: 'full', label: '完全访问', icon: 'approvalFullAccess', description: '不询问' },
          { id: 'custom', label: '自定义', icon: 'settings', description: '自定义规则' },
        ],
      },
    } } as any) as unknown as VNode
    // 触发图标来自包传 icon，不再写死 shield
    const approveHost = findAll(vnode, (v) => Object.prototype.hasOwnProperty.call(v.props || {}, 'data-composer-approve'))[0]
    expect(approveHost, '权限触发按钮').toBeTruthy()
    expect(origKeys(approveHost as VNode), '触发图标随档位走 approvalAuto').toContain('approvalAuto')
    expect(origKeys(approveHost as VNode)).not.toContain('shield')
    // menuTitle 顶部标题行
    expect(allText(vnode)).toContain('如何批准 Agent 的操作？')
    const title = findAll(vnode, (v) => classOf(v).includes('an-wb__more-menu-title'))[0]
    expect(title, 'menuTitle 标题行').toBeTruthy()
    // 四档菜单项图标走 anWbIcon，description 两行
    const keys = origKeys(vnode)
    for (const k of ['approvalManual', 'approvalAuto', 'approvalFullAccess', 'settings']) expect(keys).toContain(k)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb__more-item-desc')).length).toBeGreaterThanOrEqual(4)
    expect(css(), 'menuTitle 字号走壳 token').toMatch(/\.an-wb__more-menu-title\s*\{[^}]*font-size:\s*var\(--an-text-base\)[^}]*\}/)
    expect(css(), 'menuTitle 下边距 6-8px').toMatch(/\.an-wb__more-menu-title\s*\{[^}]*margin-bottom:\s*[678]px[^}]*\}/)
  })

  it('D4b 底行箭头：autoApprove / agent 默认 chevronDown，包可覆盖', () => {
    const vnode = shellWorkbenchPanels.agentChat({ composer: {
      autoApprove: { label: '完全访问' },
      agent: { label: '兴恒意' },
      model: { label: 'Claude' },
    } } as any) as unknown as VNode
    for (const marker of ['data-composer-approve', 'data-composer-agent', 'data-composer-model']) {
      const host = findAll(vnode, (v) => Object.prototype.hasOwnProperty.call(v.props || {}, marker))[0]
      expect(host, marker).toBeTruthy()
      expect(origKeys(host as VNode), `${marker} 末位 chevronDown`).toContain('chevronDown')
    }
    const overridden = shellWorkbenchPanels.agentChat({ composer: {
      autoApprove: { label: 'A', iconAfter: 'chevronUp' },
      agent: { label: 'B', iconAfter: 'chevronUp' },
    } } as any) as unknown as VNode
    for (const marker of ['data-composer-approve', 'data-composer-agent']) {
      const host = findAll(overridden, (v) => Object.prototype.hasOwnProperty.call(v.props || {}, marker))[0]
      expect(origKeys(host as VNode), `${marker} 包覆盖 chevronUp`).toContain('chevronUp')
      expect(origKeys(host as VNode), `${marker} 不再默认 chevronDown`).not.toContain('chevronDown')
    }
  })

  it('D4c 权限浮层标题行右侧「了解更多」：按钮 + 回调 + flex 样式', () => {
    let clicked = 0
    const vnode = shellWorkbenchPanels.agentChat({ composer: {
      autoApprove: {
        label: '完全访问', menuTitle: '如何批准 Agent 的操作？',
        menuMoreLabel: '了解更多', onMenuMore: () => { clicked += 1 },
        menu: [{ id: 'full', label: '完全访问' }],
      },
    } } as any) as unknown as VNode
    const more = findAll(vnode, (v) => classOf(v).includes('an-wb__more-menu-more'))[0]
    expect(more, '了解更多按钮').toBeTruthy()
    expect(allText(more as VNode), '按钮文案来自包').toContain('了解更多')
    ;((more as VNode).props as any).onClick()
    expect(clicked, '点击回包 onMenuMore').toBe(1)
    expect(css(), '标题行 flex').toMatch(/\.an-wb__more-menu-title\s*\{[^}]*display:\s*flex[^}]*\}/)
    expect(css(), '了解更多字号走壳 token').toMatch(/\.an-wb__more-menu-more\s*\{[^}]*font-size:\s*var\(--an-text-xs\)[^}]*\}/)
    expect(css(), '了解更多 hover accent').toMatch(/\.an-wb__more-menu-more:hover\s*\{[^}]*color:\s*var\(--an-wb-accent\)[^}]*\}/)
  })

  it('D4d 消息操作条：激活态 accent + footer gap 4px（对齐原版 24px 图标间距）', () => {
    expect(css(), 'is-active 用 accent').toMatch(/\.an-wb-msg__action\.is-active\s*\{[^}]*color:\s*var\(--an-wb-accent\)[^}]*\}/)
    expect(css(), 'footer gap 4px').toMatch(/\.an-wb-msg__footer\s*\{[^}]*gap:\s*4px[^}]*\}/)
  })

  it('D5 渲染器源码全量改走 anWbIcon：无 codicon(/wbIcon( 调用残留', () => {
    const ts = fs.readFileSync(path.join(process.cwd(), 'src/workbench-panels.ts'), 'utf8')
    expect(ts, '渲染层不得再调 codicon(').not.toMatch(/codicon\(/)
    expect(ts, '渲染层不得再调 wbIcon(').not.toMatch(/wbIcon\(/)
    expect(ts, '渲染器使用 anWbIcon').toMatch(/anWbIcon\(/)
  })

  it('E1 轮次导航：>=2 轮才渲染 nav、一轮一刻度、预览卡结构', () => {
    const timeline = [
      { turn: 1, id: 't1', startId: 'u1', endId: 'a1', startIndex: 0, endIndex: 1, prompt: '修一下 bug', response: '已修复', loaded: true, at: '2026-12-18T00:00:00Z', time: '12:01' },
      { turn: 2, id: 't2', startId: 'u2', endId: 'a2', startIndex: 2, endIndex: 3, prompt: '', response: '', loaded: false, at: '2026-12-18T00:01:00Z', time: '12:02' },
    ]
    const one = shellWorkbenchPanels.agentChat({ timeline: [timeline[0]], composer: {} } as any) as unknown as VNode
    expect(findAll(one, (v) => classOf(v).includes('an-wb-rail')).length, '仅 1 轮不显示').toBe(0)

    const vnode = shellWorkbenchPanels.agentChat({ timeline, composer: {} } as any) as unknown as VNode
    const nav = findAll(vnode, (v) => classOf(v).includes('an-wb-rail'))[0]
    expect(nav, '>=2 轮显示轮次导航').toBeTruthy()
    expect(nav.props?.['aria-label']).toBe('对话轮次导航')
    expect(findAll(nav as VNode, (v) => classOf(v).includes('an-wb-rail__scroller')).length, 'scroller 容器').toBe(1)
    expect(findAll(nav as VNode, (v) => classOf(v).includes('an-wb-rail__marks')).length, 'marks 容器').toBe(1)
    const ticks = findAll(nav as VNode, (v) => classOf(v).includes('an-wb-rail__tick'))
    expect(ticks.length, '一轮一刻度（不是一条消息一个）').toBe(2)
    expect(ticks[0].props?.type).toBe('button')
    expect(ticks[0].props?.['data-turn']).toBe('1')
    expect(ticks[0].props?.['data-start-id']).toBe('u1')
    expect(ticks[0].props?.['aria-label']).toBe('跳转到第 1 轮')
    expect(classOf(ticks[0])).not.toContain('is-unloaded')
    expect(classOf(ticks[1])).toContain('is-unloaded')
    const preview = findAll(nav as VNode, (v) => classOf(v).includes('an-wb-rail__preview'))[0]
    expect(preview, '预览卡').toBeTruthy()
    expect(preview.props?.role).toBe('tooltip')
    expect(preview.props?.hidden).toBe(true)
    expect(findAll(preview as VNode, (v) => classOf(v).includes('an-wb-rail__preview-prompt')).length).toBe(1)
    expect(findAll(preview as VNode, (v) => classOf(v).includes('an-wb-rail__preview-response')).length).toBe(1)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-chat__timeline')).length, '旧时间轴 DOM 已移除').toBe(0)
    expect(illegalWorkbenchParams('workbench.agentChat', { timeline, taskHub: {}, composer: {} }), 'timeline/taskHub 已入白名单').toEqual([])
  })

  it('E2 对话流 CSS：TurnNavigator/去聚焦蓝框/操作条 muted/头部圆形 hover/AA3.1 气泡', () => {
    const text = css()
    expect(text).toMatch(/\.an-wb-chat\s*\{[^}]*position:\s*relative[^}]*container-type:\s*inline-size/)
    expect(text).toMatch(/\.an-wb-chat__scroll\s*\{[^}]*padding:\s*16px 20px 16px 48px/)
    expect(text).toMatch(/\.an-wb-rail\s*\{[^}]*position:\s*absolute[^}]*top:\s*50%[^}]*left:\s*12px[^}]*right:\s*auto[^}]*width:\s*20px/)
    expect(text).toMatch(/\.an-wb-rail__scroller\s*\{[^}]*overflow-y:\s*auto[^}]*scrollbar-width:\s*none/)
    expect(text).toMatch(/\.an-wb-rail__scroller\.is-fade-top\s*\{[^}]*linear-gradient/)
    expect(text).toMatch(/\.an-wb-rail__tick\s*\{[^}]*height:\s*10px/)
    expect(text).toMatch(/\.an-wb-rail__tick::before\s*\{[^}]*width:\s*16px[^}]*height:\s*2px/)
    expect(text).toMatch(/\.an-wb-rail__tick\.is-active::before\s*\{[^}]*background:\s*var\(--an-wb-text\)/)
    expect(text).toMatch(/\.an-wb-rail__tick\.is-preview::before\s*\{[^}]*background:\s*var\(--an-wb-text-muted\)/)
    expect(text).toMatch(/\.an-wb-rail__preview\s*\{[^}]*--turn-preview-center[^}]*width:\s*min\(300px, calc\(100cqw - 120px\)\)/)
    expect(text).toMatch(/\.an-wb-rail__preview\[hidden\]\s*\{[^}]*display:\s*none/)
    expect(text).toMatch(/@container \(max-width:\s*220px\)\s*\{\s*\.an-wb-rail\s*\{[^}]*display:\s*none/)
    expect(text).not.toMatch(/an-wb-chat__timeline/)
    expect(text).toMatch(/\.an-wb-chat__input:focus,\s*\.an-wb-chat__input:focus-visible\s*\{[^}]*outline:\s*none\s*!important/)
    expect(text).toMatch(/\.an-wb-chat__composer:focus-within\s*\{[^}]*outline:\s*none\s*!important/)
    expect(text).toMatch(/\.an-wb textarea:focus-visible\s*\{[^}]*outline:\s*none/)
    expect(text).toMatch(/\.an-wb-msg__action\s*\{[^}]*color:\s*var\(--an-wb-text-muted\)/)
    expect(text).toMatch(/\.an-wb-msg__action:hover\s*\{[^}]*color:\s*var\(--an-wb-text\)/)
    expect(text).toMatch(/\.an-wb-msg__action\.is-active\s*\{[^}]*color:\s*var\(--an-wb-accent\)/)
    expect(text).toMatch(/\.an-wb-chat__head \.an-wb-iconbtn:hover:not\(:disabled\)\s*\{[^}]*border-radius:\s*50%/)
    expect(text).toMatch(/\.an-wb-chat__head \.an-wb__tools \.an-wb-iconbtn\[data-action="close"\]::before\s*\{[^}]*width:\s*1px/)
    expect(text).toMatch(/\.an-wb-chat__messages\s*\{[^}]*gap:\s*16px/)
    expect(text).toMatch(/\.an-wb-msg--user \.an-wb-msg__content\s*\{[^}]*padding:\s*10px 16px[^}]*border-radius:\s*22px[^}]*max-width:\s*min\(calc\(704px \* 0\.702\),\s*82%\)/)
    expect(text).toMatch(/\.an-wb-msg \.an-wb-md\s*\{[^}]*line-height:\s*20px/)
  })

  it('E3 followup 按钮内用原版 arrowRight SVG，CSS 不再用 ::after 字符箭头', () => {
    const vnode = shellWorkbenchPanels.agentChat({ followups: [{ id: 'f1', title: '继续完成' }], composer: {} } as any) as unknown as VNode
    const fu = findAll(vnode, (v) => classOf(v).includes('an-wb-chat__followup'))[0]
    expect(fu, 'followup 按钮').toBeTruthy()
    expect(origKeys(fu as VNode), '箭头是原版 arrowRight').toContain('arrowRight')
    expect(allText(fu as VNode)).toContain('继续完成')
    expect(css(), '不再伪元素字符箭头').not.toMatch(/\.an-wb-chat__followup::after/)
  })

  it('P1-14 行内重命名：explorer 编辑态输入/Enter 提交/Esc 取消/行内错误，未编辑保留重命名入口', () => {
    const calls: string[] = []
    const editing = shellWorkbenchPanels.explorer({
      nodes: [{
        id: 'n1', path: 'src/a.ts', name: 'a.ts', kind: 'file',
        editing: true, editValue: 'bad/name', editError: '路径非法',
        onEditInput: (v) => calls.push(`input:${v}`),
        onEditCommit: (v) => calls.push(`commit:${v}`),
        onEditCancel: () => calls.push('cancel'),
      }],
    }) as unknown as VNode
    expect(allText(editing)).toContain('路径非法')
    const input = findAll(editing, (v) => (v.props as any)?.class === 'an-wb-tree__edit')[0]
    expect(input).toBeTruthy()
    expect((input.props as any).value).toBe('bad/name')
    ;(input.props as any).onInput({ target: { value: 'b.ts' } })
    ;(input.props as any).onKeydown({ key: 'Enter', preventDefault() {}, target: { value: 'b.ts' } })
    ;(input.props as any).onKeydown({ key: 'Escape', preventDefault() {}, target: { value: 'b.ts' } })
    expect(calls).toEqual(['input:b.ts', 'commit:b.ts', 'cancel'])

    const idleCalls: string[] = []
    const idle = shellWorkbenchPanels.explorer({
      nodes: [{ id: 'n2', path: 'src/b.ts', name: 'b.ts', kind: 'file', onEditStart: () => idleCalls.push('start') }],
    }) as unknown as VNode
    const renameBtn = findAll(idle, (v) => (v.props as any)?.['data-action'] === 'rename')[0]
    expect(renameBtn, '未编辑态保留重命名入口').toBeTruthy()
    ;(renameBtn.props as any).onClick({ stopPropagation() {} })
    expect(idleCalls).toEqual(['start'])
  })

  it('P1-14 行内重命名：taskList 编辑态输入/Enter 提交/Esc 取消/行内错误；旧 onRename 兼容', () => {
    const calls: string[] = []
    const editing = shellWorkbenchPanels.taskList({
      projects: [{
        key: 'p1',
        sessions: [{
          id: 's1', title: '旧标题', editing: true, editValue: '新标题', editError: '名称重复',
          onEditInput: (v) => calls.push(`input:${v}`),
          onEditCommit: (v) => calls.push(`commit:${v}`),
          onEditCancel: () => calls.push('cancel'),
        }],
      }],
    }) as unknown as VNode
    expect(allText(editing)).toContain('名称重复')
    const input = findAll(editing, (v) => (v.props as any)?.class === 'an-wb-task__edit')[0]
    expect(input).toBeTruthy()
    ;(input.props as any).onInput({ target: { value: '改名' } })
    ;(input.props as any).onKeydown({ key: 'Enter', preventDefault() {}, stopPropagation() {}, target: { value: '改名' } })
    ;(input.props as any).onKeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {}, target: { value: '改名' } })
    expect(calls).toEqual(['input:改名', 'commit:改名', 'cancel'])

    const legacyCalls: string[] = []
    const idle = shellWorkbenchPanels.taskList({
      projects: [{ key: 'p2', sessions: [{ id: 's2', title: 'x', onRename: () => legacyCalls.push('rename') }] }],
    }) as unknown as VNode
    const btn = findAll(idle, (v) => (v.props as any)?.title === '重命名任务')[0]
    expect(btn).toBeTruthy()
    ;(btn.props as any).onClick({ stopPropagation() {} })
    expect(legacyCalls).toEqual(['rename'])
  })

  it('P1-14 SCM 工具栏分支菜单：items 渲染下拉直选（高亮当前、回调 onSelectItem，旧 onToolbarAction 兼容）', () => {
    const picked: string[] = []
    const tools: string[] = []
    const vnode = shellWorkbenchPanels.sourceControl({
      title: '源代码管理',
      toolbar: [{
        id: 'switch-branch', icon: 'branch', title: '切换分支',
        items: [
          { id: 'main', label: 'main', active: true },
          { id: 'dev', label: 'dev' },
          { id: 'locked', label: 'locked', disabled: true },
        ],
        onSelectItem: (id: string) => picked.push(id),
      }],
      onToolbarAction: (id: string) => tools.push(id),
    } as any) as unknown as VNode
    const pop = findAll(vnode, (v) => (v.props as any)?.['data-tool-menu'] === 'switch-branch')[0]
    expect(pop, '工具栏动作渲染 details 浮层').toBeTruthy()
    const buttons = findAll(pop, (v) => (v.props as any)?.['data-action'] !== undefined)
    expect(buttons.map((b) => (b.props as any)['data-action'])).toEqual(['main', 'dev', 'locked'])
    expect(classOf(buttons[0])).toContain('is-active')
    ;(buttons[1].props as any).onClick({ currentTarget: null })
    expect(picked).toEqual(['dev'])
    expect(tools, '菜单直选不再回落 onToolbarAction').toEqual([])

    const more = shellWorkbenchPanels.sourceControl({
      title: '源代码管理', toolbarStyle: 'more',
      toolbar: [{ id: 'switch-branch', icon: 'branch', label: '切换分支', items: [{ id: 'main', label: 'main', active: true }] }],
      onToolbarAction: (id: string) => tools.push(id),
    } as any) as unknown as VNode
    const item = findAll(more, (v) => (v.props as any)?.['data-action'] === 'main')[0]
    expect(item, '更多菜单里也列出分支').toBeTruthy()
    ;(item.props as any).onClick({ currentTarget: null })
    expect(tools).toEqual(['main'])
  })

  it('E4 文件图标 code、markdown 走原版 SVG 而非手画 PATHS', () => {
    const scm = shellWorkbenchPanels.sourceControl({
      groups: [{ id: 'g1', title: 'changes', items: [
        { id: 'a', path: 'src/app.ts', name: 'app.ts', status: 'M' },
        { id: 'b', path: 'README.md', name: 'README.md', status: 'M' },
      ] }],
    } as any) as unknown as VNode
    const keys = origKeys(scm)
    expect(keys, 'code 原版直出').toContain('code')
    expect(keys, 'markdown 原版直出').toContain('markdown')
    expect(keys, '不再借 fileCode 手画兜底').not.toContain('fileCode')
    expect(keys, '不再借 fileText 手画兜底').not.toContain('fileText')
    expect(legacyIcons(scm).length, '不得回落手画 PATHS').toBe(0)
    // 头部七枚全有原版 SVG 键且零手画残留
    const acts = [
      { id: 'commentAdd', icon: 'commentAdd' }, { id: 'history', icon: 'history' },
      { id: 'commentDiscussion', icon: 'commentDiscussion' }, { id: 'search', icon: 'search' },
      { id: 'desktopDownload', icon: 'desktopDownload' }, { id: 'share', icon: 'share' }, { id: 'close', icon: 'close' },
    ]
    const chat = shellWorkbenchPanels.agentChat({ headerActions: acts as any, composer: {} } as any) as unknown as VNode
    const all = findAll(chat, (v) => (v.props as any)?.['data-action'] !== undefined)
    for (const a of acts) expect(all.some((v) => origKeys(v as VNode).includes(a.icon)), `头部缺 ${a.icon}`).toBe(true)
    expect(legacyIcons(chat).length, '头部零手画残留').toBe(0)
  })
})
