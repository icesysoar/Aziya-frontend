/**
 * contract-12 收编面板测试：taskList / context / review / engine
 * 这四型此前由 trae-workflow 包内 .trae-* 自绘；收编后：
 *  1) 目录/render/包上下文必须登记；
 *  2) 参数白名单生效（顶层未知键 + 嵌套外观键都点名）；
 *  3) 渲染只用 an-wb-* 类名，不出现 trae-* / innerHTML / 内联 style 外观键；
 *  4) 数据+回调真实落到 DOM（点击回调触发、数据可见）。
 */
import { describe, it, expect } from 'vitest'
import { h } from 'vue'
import {
  WORKBENCH_PANELS,
  illegalWorkbenchParams,
  auditWorkbenchParams,
  type WorkbenchPanelId,
} from './workbench-panel-types.ts'
import { shellWorkbenchPanels } from './workbench-panels.ts'

const IDS: WorkbenchPanelId[] = ['workbench.taskList', 'workbench.context', 'workbench.review', 'workbench.engine']

function render(id: WorkbenchPanelId, params: Record<string, unknown>): any {
  const key = id.replace('workbench.', '') as keyof typeof shellWorkbenchPanels
  return (shellWorkbenchPanels[key] as (p: any) => any)(params)
}

function flatten(vnode: any, out: any[] = []): any[] {
  if (!vnode || typeof vnode !== 'object') return out
  out.push(vnode)
  const children = vnode.children
  if (Array.isArray(children)) children.forEach((c: any) => flatten(c, out))
  else if (children && typeof children === 'object' && 'default' in children) flatten(children.default?.(), out)
  return out
}

function textOf(vnode: any): string {
  return flatten(vnode).map((n) => (typeof n.children === 'string' ? n.children : '')).join(' ')
}

describe('contract-12 收编面板：目录与链路', () => {
  it('四型都登记了目录项', () => {
    expect(Object.keys(WORKBENCH_PANELS).sort()).toEqual([
      'workbench.agentChat', 'workbench.context', 'workbench.editor', 'workbench.engine',
      'workbench.explorer', 'workbench.review', 'workbench.sourceControl', 'workbench.taskList', 'workbench.terminal',
    ])
    for (const id of IDS) {
      expect(WORKBENCH_PANELS[id].id).toBe(id)
      expect(WORKBENCH_PANELS[id].states).toContain('loading')
    }
  })

  it('四型 render 函数存在且被包上下文导出', () => {
    for (const id of IDS) {
      const key = id.replace('workbench.', '') as keyof typeof shellWorkbenchPanels
      expect(typeof shellWorkbenchPanels[key]).toBe('function')
      expect(WORKBENCH_PANELS[id].render).toBe(key)
    }
  })

  it('render 后 data-panel 指向正确 id', () => {
    for (const id of IDS) {
      const vnode = render(id, {})
      expect(vnode.props?.['data-panel']).toBe(id)
      expect(Array.isArray(vnode.props?.class) ? vnode.props.class.join(' ') : String(vnode.props?.class || '')).toContain('an-wb-')
    }
  })
})

describe('contract-12 收编面板：参数白名单硬边界', () => {
  it('顶层未知键被点名', () => {
    for (const id of IDS) {
      expect(illegalWorkbenchParams(id, { totallyUnknown: 1 })).toContain('totallyUnknown')
    }
  })

  it('嵌套外观键被全量体检点名', () => {
    const bad = {
      'workbench.taskList': { projects: [{ key: 'p', style: 'color:red' }] },
      'workbench.context': { files: [{ id: 'f', className: 'x' }] },
      'workbench.review': { changes: [{ id: 'c', innerHTML: '<b>x</b>' }] },
      'workbench.engine': { facts: [{ label: 'a', color: 'red' }] },
    } as Record<string, unknown>
    for (const id of IDS) {
      const issues = auditWorkbenchParams(id, bad[id])
      expect(issues.length).toBeGreaterThan(0)
      expect(issues.some((i: any) => i.reason === 'forbidden-visual')).toBe(true)
    }
  })

  it('合法参数零违规', () => {
    const ok = {
      'workbench.taskList': { view: 'tasks', projects: [{ key: 'k', name: 'P', sessions: [{ id: 's', title: 'T' }] }] },
      'workbench.context': { files: [{ id: 'f', rel: 'a.ts', path: '/a.ts' }], tools: [{ name: 'read' }] },
      'workbench.review': { view: 'changes', changes: [{ id: 'c', label: 'write', status: 'success' }] },
      'workbench.engine': { running: false, facts: [{ label: '模型', value: 'claude' }] },
    } as Record<string, unknown>
    for (const id of IDS) {
      expect(auditWorkbenchParams(id, ok[id]).filter((i: any) => i.reason === 'forbidden-visual')).toEqual([])
      expect(illegalWorkbenchParams(id, ok[id])).toEqual([])
    }
  })
})

describe('contract-12 收编面板：仅 an-wb 类名、无注入', () => {
  const cases: Array<[WorkbenchPanelId, Record<string, unknown>]> = [
    ['workbench.taskList', { view: 'tasks', projects: [{ key: 'k', name: '项目A', sessions: [{ id: 's', title: '任务一', active: true }] }] }],
    ['workbench.context', { files: [{ id: 'f', rel: 'a.ts', path: '/a.ts' }], tools: [{ name: 'read_file' }] }],
    ['workbench.review', { changes: [{ id: 'c', label: '写入文件', status: 'success', target: 'a.ts' }], timeline: [{ id: 'e', label: '消息' }] }],
    ['workbench.engine', { identity: { label: '引擎就绪', sub: '模型流' }, facts: [{ label: '模型', value: 'x' }] }],
  ]

  it('渲染节点不出现 trae-* 类名 / innerHTML / 内联外观', () => {
    for (const [id, params] of cases) {
      const nodes = flatten(render(id, params))
      for (const n of nodes) {
        if (typeof n.props?.class === 'string') expect(n.props.class).not.toMatch(/trae-/)
        expect(n.props?.innerHTML).toBeUndefined()
        expect(n.props?.dangerouslySetInnerHTML).toBeUndefined()
      }
    }
  })

  it('数据与回调真实落到 DOM', () => {
    expect(textOf(render('workbench.taskList', cases[0][1]))).toContain('任务一')
    expect(textOf(render('workbench.context', cases[1][1]))).toContain('a.ts')
    expect(textOf(render('workbench.review', cases[2][1]))).toContain('写入文件')
    expect(textOf(render('workbench.engine', cases[3][1]))).toContain('引擎就绪')

    let hit = 0
    const vnode = render('workbench.engine', { action: { label: '运行草稿', onClick: () => { hit++ } }, facts: [] })
    const btn = flatten(vnode).find((n) => n.type === 'button' && textOf(n).includes('运行草稿'))
    expect(btn).toBeTruthy()
    btn.props.onClick()
    expect(hit).toBe(1)
  })
})

describe('context 快捷动作槽位（1:1 补，2026-12-21 用户批准）', () => {
  const actions = [
    { id: 'new_chat', label: '新建临时对话', icon: 'commentAdd', onClick: () => { hit++ } },
    { id: 'diff', label: '查看变更', icon: 'diff', disabled: true },
  ]
  let hit = 0
  it('quickActions 进参数白名单（合法数据键）', () => {
    expect(illegalWorkbenchParams('workbench.context', { quickActions: actions })).toEqual([])
    expect(auditWorkbenchParams('workbench.context', { quickActions: [{ id: 'x', label: 'l', style: 'color:red' }] })).toContainEqual(expect.objectContaining({ reason: 'forbidden-visual' }))
  })
  it('槽位渲染按钮行，label 与回调真实落 DOM', () => {
    const vnode = render('workbench.context', { quickActions: actions })
    const nodes = flatten(vnode)
    expect(nodes.some((n) => String(n.props?.class).includes('an-wb-context__actions'))).toBe(true)
    const btn = nodes.find((n) => n.type === 'button' && textOf(n).includes('新建临时对话'))
    expect(btn).toBeTruthy()
    btn.props.onClick()
    expect(hit).toBe(1)
    const off = nodes.find((n) => n.type === 'button' && textOf(n).includes('查看变更'))
    expect(off).toBeTruthy()
    expect(off.props.disabled).toBe(true)
  })
})
