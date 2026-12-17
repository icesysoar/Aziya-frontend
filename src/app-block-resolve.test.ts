import { describe, expect, it } from 'vitest'
import { resolveAppBlockId, type AppBlockCandidate } from './app-block-resolve.ts'

/* 缺口1：应用块查找。自动化按 type / title 引用时必须落到真实 nodeId，且能从暂存名单恢复。 */

const nine: AppBlockCandidate[] = [
  { id: 'n_tasks', type: 'trae.tasks', title: 'Trae 任务' },
  { id: 'n_explorer', type: 'trae.explorer', title: '资源管理器' },
  { id: 'n_git', type: 'trae.git', title: '源代码管理' },
  { id: 'n_editor', type: 'trae.editor', title: '代码编辑器' },
  { id: 'n_chat', type: 'trae.chat', title: 'TRAE 对话' },
  { id: 'n_context', type: 'trae.context', title: 'Trae 上下文' },
  { id: 'n_review', type: 'trae.review', title: '执行与改动' },
  { id: 'n_engine', type: 'trae.engine', title: 'Trae Agent 引擎' },
  { id: 'n_terminal', type: 'trae.terminal', title: '终端' },
]

describe('应用块查找：nodeId 可按 id / type / title 解析', () => {
  it('按 type 解析（实测 trae.chat → n_chat），不再误报「找不到应用块」', () => {
    expect(resolveAppBlockId('trae.chat', nine, [])).toEqual({ id: 'n_chat', via: 'type' })
  })

  it('按真实 id 解析仍走 id 优先', () => {
    expect(resolveAppBlockId('n_chat', nine, [])).toEqual({ id: 'n_chat', via: 'id' })
  })

  it('按标题解析（面板 title 与自动化引用不一致时的退路）', () => {
    expect(resolveAppBlockId('TRAE 对话', nine, [])).toEqual({ id: 'n_chat', via: 'title' })
  })

  it('候选图里没有、但收在暂存名单里的 id 也能恢复', () => {
    const visible = nine.filter((n) => n.id !== 'n_chat')
    expect(resolveAppBlockId('n_chat', visible, ['n_chat'])).toEqual({ id: 'n_chat', via: 'stashed' })
  })

  it('type 歧义（同型多节点）返回 null，交给上层报错而不是猜一个', () => {
    const dup = [...nine, { id: 'n_chat2', type: 'trae.chat', title: '对话2' }]
    expect(resolveAppBlockId('trae.chat', dup, [])).toBeNull()
  })

  it('彻底找不到返回 null', () => {
    expect(resolveAppBlockId('no.such.block', nine, ['n_chat'])).toBeNull()
  })

  it('空引用 / 空白返回 null，不误命中', () => {
    expect(resolveAppBlockId('   ', nine, [])).toBeNull()
    expect(resolveAppBlockId('', nine, ['n_chat'])).toBeNull()
  })
})
