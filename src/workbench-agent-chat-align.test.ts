import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { VNode } from 'vue'
import { shellWorkbenchPanels } from './workbench-panels.ts'

const CSS_PATH = path.resolve('src/workbench-panels.css')
const css = () => fs.readFileSync(CSS_PATH, 'utf-8')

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
function allText(vnode: unknown): string {
  const parts: string[] = []
  const collect = (n: unknown): void => {
    if (typeof n === 'string' || typeof n === 'number') { parts.push(String(n)); return }
    if (Array.isArray(n)) { for (const x of n) collect(x); return }
    if (!n || typeof n !== 'object') return
    collect((n as VNode).children)
  }
  collect(vnode)
  return parts.join(' ')
}
function children(v: VNode): VNode[] {
  const out: VNode[] = []
  const collect = (n: unknown): void => {
    if (Array.isArray(n)) { for (const x of n) collect(x); return }
    if (n && typeof n === 'object') out.push(n as VNode)
  }
  collect(v.children)
  return out
}

describe('agentChat 对齐 Trae SOLO 原版：消耗/进度/推荐/改动卡/审查条/主题', () => {
  it('A1 消耗展示：可选字段、默认「消耗」、固定两位小数、位于图标与 meta 之间；无字段不渲染', () => {
    const vnode = shellWorkbenchPanels.agentChat({
      messages: [{
        id: 'm1', role: 'assistant', content: 'done',
        actions: [{ id: 'copy', icon: 'copy' }],
        meta: { label: '代码变更', percent: 49 },
        consumption: { label: '消耗', value: 35.721 },
      }],
      composer: {},
    } as any) as unknown as VNode
    const foot = findAll(vnode, (v) => classOf(v).includes('an-wb-msg__footer'))[0]
    expect(foot).toBeTruthy()
    const order = children(foot).map((c) => classOf(c))
    expect(order[0]).toContain('an-wb-msg__actions')
    expect(order[1]).toContain('an-wb-msg__stats')
    expect(order[2]).toContain('an-wb-msg__meta')
    const cons = findAll(vnode, (v) => classOf(v).includes('an-wb-msg__consumption'))[0]
    expect(allText(cons)).toContain('消耗')
    expect(allText(cons)).toContain('35.72')
    expect(findAll(cons as VNode, (v) => (v.props as any)?.['data-orig-icon'] === 'sparkle').length).toBe(1)

    const defaultLabel = shellWorkbenchPanels.agentChat({
      messages: [{ id: 'm2', role: 'assistant', consumption: { value: 4 } }], composer: {},
    } as any) as unknown as VNode
    expect(allText(findAll(defaultLabel, (v) => classOf(v).includes('an-wb-msg__consumption'))[0] as VNode)).toContain('4.00')

    const none = shellWorkbenchPanels.agentChat({
      messages: [{ id: 'm3', role: 'assistant', content: 'plain' }], composer: {},
    } as any) as unknown as VNode
    expect(findAll(none, (v) => classOf(v).includes('an-wb-msg__consumption')).length).toBe(0)
  })

  it('A2 代码变更环形百分比按真实 meta.percent 渲染，不写死', () => {
    const vnode = shellWorkbenchPanels.agentChat({
      messages: [{ id: 'm1', role: 'assistant', meta: { label: '代码变更', percent: 49 } }], composer: {},
    } as any) as unknown as VNode
    const meta = findAll(vnode, (v) => classOf(v).includes('an-wb-msg__meta'))[0]
    expect(allText(meta as VNode)).toContain('代码变更')
    expect(allText(meta as VNode)).toContain('49%')
    const arc = findAll(meta as VNode, (v) => typeof (v.props as any)?.['stroke-dasharray'] === 'string')[0]
    expect((arc.props as any)['stroke-dasharray']).toBe('13.85 28.27')
    const none = shellWorkbenchPanels.agentChat({
      messages: [{ id: 'm2', role: 'assistant', meta: { label: 'Auto → sonnet' } }], composer: {},
    } as any) as unknown as VNode
    expect(findAll(none, (v) => typeof (v.props as any)?.['stroke-dasharray'] === 'string').length).toBe(0)
  })

  it('A3 底部推荐对齐原版：整条可点发送，右侧发送/添加到对话双按钮均带悬浮提示', () => {
    const text = css()
    expect(text).toMatch(/\.an-wb-chat__followups\s*\{[^}]*align-items:\s*flex-start[^}]*\}/)
    expect(text).toMatch(/\.an-wb-chat__followup\s*\{[^}]*border-radius:\s*8px[^}]*\}/)
    expect(text).toMatch(/\.an-wb-followup-btn--add\s*\{[^}]*opacity:\s*0/)
    expect(text).toMatch(/\.an-wb-chat__followup:hover\s+\.an-wb-followup-btn--add[^{]*\{[^}]*opacity:\s*1/)
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.agentChat({
      followups: [{ id: 'commit-push', title: '提交代码并推送到远程仓库' }],
      onSuggestion: (id: string, title: string) => { calls.push(`send:${id}:${title}`) },
      onFollowupAddToChat: (id: string, title: string) => { calls.push(`add:${id}:${title}`) },
      composer: {},
    } as any) as unknown as VNode
    const card = findAll(vnode, (v) => classOf(v).split(/\s+/).includes('an-wb-chat__followup'))[0]
    expect(allText(card as VNode)).toContain('提交代码并推送到远程仓库')
    const sendBtn = findAll(card as VNode, (v) => (v.props as any)?.['data-followup-action'] === 'send')[0]
    const addBtn = findAll(card as VNode, (v) => (v.props as any)?.['data-followup-action'] === 'add-to-chat')[0]
    expect(sendBtn).toBeTruthy(); expect(addBtn).toBeTruthy()
    expect((sendBtn.props as any).title).toBe('发送')
    expect((sendBtn.props as any)['data-tip']).toBe('发送')
    expect((addBtn.props as any).title).toBe('添加到对话')
    expect((addBtn.props as any)['data-tip']).toBe('添加到对话')
    ;(addBtn.props as any).onClick({ stopPropagation() {} })
    ;(sendBtn.props as any).onClick({ stopPropagation() {} })
    ;(card.props as any).onClick()
    expect(calls).toEqual([
      'add:commit-push:提交代码并推送到远程仓库',
      'send:commit-push:提交代码并推送到远程仓库',
      'send:commit-push:提交代码并推送到远程仓库',
    ])
  })

  it('A4 改动卡位于 .an-wb-md 之后、footer 之前；↗ 显眼、复制收进 hover，回调不回退', () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.agentChat({
      messages: [{
        id: 'm1', role: 'assistant', content: '已修复 `foo`',
        actions: [{ id: 'copy', icon: 'copy' }],
        changes: { count: 3, additions: 12, deletions: 4, files: [{ id: 'f1', path: 'src/a.ts' }], expanded: true },
      }],
      onMessageAction: (id: string, action: string) => calls.push(`${id}:${action}`),
      composer: {},
    } as any) as unknown as VNode
    const msg = findAll(vnode, (v) => classOf(v).includes('an-wb-msg--assistant'))[0]
    const order = children(msg).map((c) => classOf(c))
    const mdIdx = order.findIndex((c) => c.includes('an-wb-md'))
    const chIdx = order.findIndex((c) => c.includes('an-wb-msg__changes'))
    const footIdx = order.findIndex((c) => c.includes('an-wb-msg__footer'))
    expect(mdIdx).toBeGreaterThanOrEqual(0)
    expect(chIdx, '改动卡在正文之后').toBeGreaterThan(mdIdx)
    expect(footIdx, '改动卡在操作栏之前').toBeGreaterThan(chIdx)
    const head = findAll(msg as VNode, (v) => classOf(v).includes('an-wb-msg__changes-head'))[0]
    expect(allText(head as VNode)).toContain('3 个文件已更改')
    expect(allText(head as VNode)).toContain('+12')
    expect(allText(head as VNode)).toContain('-4')
    const open = findAll(head as VNode, (v) => (v.props as any)?.['data-change-action'] === 'open-changes')[0]
    const copy = findAll(head as VNode, (v) => (v.props as any)?.['data-change-action'] === 'copy-changes')[0]
    expect(open).toBeTruthy(); expect(copy).toBeTruthy()
    ;(head.props as any).onClick(); (open.props as any).onClick(); (copy.props as any).onClick()
    expect(calls).toEqual(['m1:toggle-changes', 'm1:open-changes', 'm1:copy-changes'])
    const text = css()
    expect(text).toMatch(/\.an-wb-msg__changes-btn--copy\s*\{[^}]*opacity:\s*0[^}]*\}/)
    expect(text).toMatch(/\.an-wb-msg__changes:hover\s+\.an-wb-msg__changes-btn--copy[^{]*\{[^}]*opacity:\s*1[^}]*\}/)
  })

  it('A5 任务中心：页签（进度/审查/目标）+ 顶部撤销/保留 + 展开内容，点击均回真实回调', () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.agentChat({
      taskHub: {
        done: 2, total: 2, reviewPending: true, reviewLabel: '任务已完成，文件需要审查',
        goal: '修复登录 bug', activeTab: 'files', expanded: true, busy: false,
        tasks: [{ id: 't1', text: '定位问题', done: true }, { id: 't2', text: '修复并验证', done: true }],
        files: [{ id: 'src/a.ts', path: 'src/a.ts' }],
        onTab: (tab: string) => calls.push(`tab:${tab}`),
        onToggle: () => calls.push('toggle'),
        onOpenFile: (id: string) => calls.push(`open:${id}`),
        onDiscard: () => calls.push('discard'), onKeep: () => calls.push('keep'),
        onEditGoal: () => calls.push('goal-edit'), onPauseGoal: () => calls.push('goal-pause'), onDeleteGoal: () => calls.push('goal-delete'),
      },
      composer: {},
    } as any) as unknown as VNode
    const hub = findAll(vnode, (v) => classOf(v).includes('an-wb-chat__taskshub'))[0]
    expect(hub).toBeTruthy()
    expect(allText(hub as VNode)).toContain('1 个文件待审查')
    expect(allText(hub as VNode)).toContain('全部撤销')
    expect(allText(hub as VNode)).toContain('全部保留')
    const tabs = findAll(hub as VNode, (v) => (v.props as any)?.['data-hub-tab'])
    expect(tabs.map((t) => (t.props as any)['data-hub-tab'])).toEqual(['tasks', 'files', 'goal'])
    expect((findAll(hub as VNode, (v) => (v.props as any)?.['data-hub-tab'] === 'goal')[0].props as any).title).toBe('目标')
    const file = findAll(hub as VNode, (v) => (v.props as any)?.['data-hub-file'] === 'src/a.ts')[0]
    expect(file).toBeTruthy()
    ;(file.props as any).onClick()
    const discard = findAll(hub as VNode, (v) => classOf(v).includes('an-wb-taskshub__discard'))[0]
    const keep = findAll(hub as VNode, (v) => classOf(v).includes('an-wb-taskshub__keep'))[0]
    ;(discard.props as any).onClick(); (keep.props as any).onClick()
    ;(findAll(hub as VNode, (v) => (v.props as any)?.['data-hub-tab'] === 'goal')[0].props as any).onClick()
    ;(findAll(hub as VNode, (v) => (v.props as any)?.['data-taskhub-title'] === '')[0].props as any).onClick()
    const goalVnode = shellWorkbenchPanels.agentChat({
      taskHub: { done: 2, total: 2, goal: '修复登录 bug', activeTab: 'goal', expanded: true, files: [],
        onEditGoal: () => calls.push('goal-edit'), onPauseGoal: () => calls.push('goal-pause'), onDeleteGoal: () => calls.push('goal-delete') },
      composer: {},
    } as any) as unknown as VNode
    const goalHub = findAll(goalVnode, (v) => classOf(v).includes('an-wb-chat__taskshub'))[0]
    expect(allText(goalHub as VNode)).toContain('进行中的目标')
    expect(allText(goalHub as VNode)).toContain('修复登录 bug')
    ;(findAll(goalHub as VNode, (v) => (v.props as any)?.['data-hub-goal-action'] === 'edit')[0].props as any).onClick()
    ;(findAll(goalHub as VNode, (v) => (v.props as any)?.['data-hub-goal-action'] === 'pause')[0].props as any).onClick()
    ;(findAll(goalHub as VNode, (v) => (v.props as any)?.['data-hub-goal-action'] === 'delete')[0].props as any).onClick()
    expect(calls).toEqual(['open:src/a.ts', 'discard', 'keep', 'tab:goal', 'toggle', 'goal-edit', 'goal-pause', 'goal-delete'])
    const text = css()
    expect(text).toMatch(/\.an-wb-chat__taskshub\s*\{/)
    expect(text).toMatch(/\.an-wb-taskshub__goal\s*\{/)
    expect(text).toMatch(/\.an-wb-taskshub__files\s*\{/)
  })

  it('A6 发送按钮走主题绿色 token；消息行内代码灰底圆角 chip', () => {
    const text = css()
    const send = text.match(/\.an-wb-chat__send\s*\{[^}]*\}/)?.[0] || ''
    expect(send).toMatch(/background:\s*var\(--an-wb-sparkle\)/)
    expect(send).not.toMatch(/background:\s*var\(--an-wb-accent\)/)
    expect(text).toMatch(/\.an-wb-msg \.an-wb-md__code\s*\{[^}]*background:\s*var\(--an-wb-code-bg\)[^}]*border-radius:\s*var\(--an-radius-sm\)[^}]*\}/)
  })

  it('A7 原版运行态/耗时/技能副框/任务中心图标确认', () => {
    const removed: string[] = []
    const vnode = shellWorkbenchPanels.agentChat({
      messages: [{
        id: 'a1', role: 'assistant', content: '完成', createdAt: 1000, finishedAt: 13500, status: 'done',
        turnStatus: '任务完成', workedFor: 13, tools: [{ id: 't1', name: 'read', status: 'success' }],
      }],
      composer: {
        skill: { name: 'review', description: '技能说明副框内容', onRemove: () => removed.push('remove') },
      },
      taskHub: {
        done: 1, total: 3, goal: '目标内容', running: false,
        onConfirm: () => removed.push('confirm'),
      },
    } as any) as unknown as VNode
    const text = allText(vnode)
    expect(text).toContain('任务耗时 13s')
    expect(text).toContain('任务完成')
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-msg__worked-line')).length).toBe(1)
    const skill = findAll(vnode, (v) => classOf(v).includes('an-wb-chat__skill-chip'))[0]
    expect(skill, '技能 chip 在输入框内').toBeTruthy()
    expect(allText(skill as VNode)).toContain('review')
    const pop = findAll(vnode, (v) => classOf(v).includes('an-wb-chat__skill-doc'))[0]
    expect(allText(pop as VNode)).toContain('技能说明副框内容')
    const skillRemove = findAll(vnode, (v) => classOf(v).includes('an-wb-chat__skill-remove'))[0]
    ;(skillRemove.props as any).onClick()
    const confirm = findAll(vnode, (v) => (v.props as any)?.['data-taskhub-confirm'] === '')[0]
    expect(confirm, '全部确认仅为图标按钮').toBeTruthy()
    expect(allText(confirm as VNode)).toBe('')
    expect((confirm.props as any).title).toBe('全部确认')
    expect((confirm.props as any)['data-tip']).toBe('全部确认')
    ;(confirm.props as any).onClick()
    expect(removed).toEqual(['remove', 'confirm'])
    const style = css()
    expect(style).not.toMatch(/\.an-wb-msg--assistant\s+\.an-wb-msg__footer\s*>\s*\*\s*\{[^}]*opacity:\s*0/)
    expect(style).toMatch(/\.an-wb-msg__footer\s*\{[^}]*gap:\s*4px/)
    expect(style).toMatch(/\.an-wb-msg__actions\s*\{/)
    expect(style).toMatch(/\.an-wb-msg__worked-line\s*\{/)
    expect(style).toMatch(/\.an-wb-chat__task-tail-label\s*\{[^}]*animation:\s*an-wb-task-shimmer/)
  })

  it('A8 原版对齐：无顶部常驻状态条 + 左侧时间轴 + 目标耗时/消耗统计 + 回到最新按钮 + 终端命令输出卡', () => {
    const vnode = shellWorkbenchPanels.agentChat({
      statusBar: [
        { id: 'undo', icon: 'discard', label: '撤销', title: '撤销：还原到最后一个检查点', disabled: true },
      ],
      scrollKey: 's1',
      messages: [{
        id: 'a1', role: 'assistant', status: 'done', workedFor: 2, turnStatus: '任务完成',
        goalElapsed: 3685, consumption: { label: '消耗', value: 60.11 },
        meta: { label: '代码变更', percent: 55 },
        tools: [{ id: 't1', name: 'bash', title: '执行命令', command: 'npm test', status: 'success', output: '\u001b[32mPASS\u001b[0m\n2 passed', expanded: true }],
        toolsOpen: true,
      }],
      timeline: [{ id: 't1', title: '任务', count: 2, active: 0 }, { id: 't2', title: '继续', count: 2, active: 1 }],
      composer: {},
    } as any) as unknown as VNode
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-chat__statusbar')).length, '原版无顶部常驻状态条').toBe(0)
    const footText = allText(findAll(vnode, (v) => classOf(v).includes('an-wb-msg__footer'))[0] as VNode)
    expect(footText).toContain('目标耗时1h1m25s')
    expect(footText).toContain('消耗')
    expect(footText).toContain('60.11')
    expect(footText).toContain('代码变更')
    expect(footText).toContain('55%')
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-msg__stat-sep')).length).toBe(1)

    const jump = findAll(vnode, (v) => classOf(v).includes('an-wb-chat__jump-bottom'))[0]
    expect(jump, '回到最新箭头按钮').toBeTruthy()
    expect((jump.props as any).title).toBe('跳转至底部')
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-chat__scroll-wrap')).length).toBe(1)
    expect((vnode.props as any)['data-scroll-key']).toBe('s1')

    const command = findAll(vnode, (v) => classOf(v).includes('an-wb-tool--command'))[0]
    expect(command, '运行命令专用终端卡').toBeTruthy()
    expect(allText(command as VNode)).toContain('npm test')
    const out = findAll(command as VNode, (v) => classOf(v).includes('an-wb-tool__output--terminal'))[0]
    expect(allText(out as VNode)).toContain('PASS')
    expect(allText(out as VNode)).not.toContain('\u001b[')

    const style = css()
    expect(style).toMatch(/@container \(max-width:\s*220px\)\s*\{\s*\.an-wb-rail\s*\{[^}]*display:\s*none/)
    expect(style).not.toMatch(/@container \(max-width:\s*360px\)\s*\{\s*\.an-wb-rail/)
    expect(style).toMatch(/\.an-wb-rail\s*\{[^}]*left:\s*12px[^}]*right:\s*auto/)
    expect(style).toMatch(/\.an-wb-chat__scroll\s*\{[^}]*padding:\s*16px 20px 16px 48px/)
    expect(style).toMatch(/\.an-wb-chat__jump-bottom\[hidden\]\s*\{[^}]*display:\s*none/)
    expect(style).toMatch(/\.an-wb-chat__jump-icon\s*\{[^}]*rotate\(180deg\)/)
    expect(style).toMatch(/\.an-wb-tool__output--terminal/)
    // 原版操作图标无边框方框；推荐条为描边单行条
    expect(style).toMatch(/\.an-wb-msg__action\s*\{[^}]*border:\s*0[^}]*background:\s*transparent/)
    expect(style).toMatch(/\.an-wb-chat__followup\s*\{[^}]*border:\s*1px solid var\(--an-wb-border\)/)
  })

  it('A10 空内容终止占位只显示终止状态，不渲染操作条/统计', () => {
    const vnode = shellWorkbenchPanels.agentChat({
      messages: [{
        id: 'a1', role: 'assistant', content: '', status: 'stopped', turnStatus: '手动终止输出',
        goalElapsed: 10, consumption: { label: '消耗', value: 1.2 }, meta: { label: '代码变更', percent: 100 },
      }],
      composer: {},
    } as any) as unknown as VNode
    const status = findAll(vnode, (v) => classOf(v).includes('an-wb-msg__empty-status'))[0]
    expect(status, '空白终止状态行').toBeTruthy()
    expect(allText(status as VNode)).toContain('手动终止输出')
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-msg__footer')).length).toBe(0)
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-msg__actions')).length).toBe(0)
  })

  it('A9 模型浮窗对齐原版：Auto 置顶 + 提供方分组 + 上下文/勾选 + 管理模型 + 320px 圆角浮层', () => {
    const calls: string[] = []
    const vnode = shellWorkbenchPanels.agentChat({
      messages: [{ id: 'a1', role: 'assistant', content: 'ok' }],
      composer: {
        model: {
          label: 'Auto',
          menu: [
            { id: 'auto/Auto', label: 'Auto', description: '自动匹配', provider: 'auto', variant: 'auto', active: true },
            { id: 'deepseek/deepseek-v3', label: 'DeepSeek-V3', group: '深度求索', provider: 'deepseek', variant: 'model', context: 128000, active: false },
            { id: '__manage_models__', label: '管理模型', variant: 'manage', icon: 'settings', active: false },
          ],
          onMenuSelect: (id: string) => calls.push(id),
        },
      },
    } as any) as unknown as VNode
    const menu = findAll(vnode, (v) => classOf(v).includes('an-wb-model-menu'))[0]
    expect(menu).toBeTruthy()
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-model-menu__auto')).length).toBe(1)
    expect(allText(findAll(vnode, (v) => classOf(v).includes('an-wb-model-menu__auto'))[0] as VNode)).toContain('Auto')
    expect(findAll(vnode, (v) => classOf(v).includes('an-wb-model-menu__group-label')).length).toBe(1)
    expect(allText(menu as VNode)).toContain('深度求索')
    expect(allText(menu as VNode)).toContain('128K')
    expect(findAll(menu as VNode, (v) => classOf(v).includes('an-wb-model-menu__item-check')).length).toBe(1)
    const item = findAll(menu as VNode, (v) => (v.props as any)?.['data-action'] === 'deepseek/deepseek-v3')[0]
    ;(item.props as any).onClick()
    const manage = findAll(menu as VNode, (v) => (v.props as any)?.['data-action'] === '__manage_models__')[0]
    ;(manage.props as any).onClick()
    expect(calls).toEqual(['deepseek/deepseek-v3', '__manage_models__'])
    const style = css()
    expect(style).toMatch(/\.an-wb-composer-menu\.an-wb-composer-menu--model\s*\{[^}]*width:\s*320px[^}]*border-radius:\s*12px/)
    expect(style).toMatch(/\.an-wb-model-menu__group-label\s*\{/)
    expect(style).toMatch(/\.an-wb-model-menu__manage\s*\{/)
  })
})
