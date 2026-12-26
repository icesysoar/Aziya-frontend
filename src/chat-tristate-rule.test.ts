import { describe, expect, it } from 'vitest'
import { isConvergedOrdinaryNode, shouldShowNodePreview } from './chat-tristate-rule.ts'

describe('chat-tristate-rule · 右栏 .rsp-nodeview 唯一判据', () => {
  it('已收编聊天类与纯参数声明节点一律不另挂节点内容预览', () => {
    const chat = { type: 'wb.conversation-content', data: { title: '对话内容' } }
    const chatCap = { canvas: { category: 'WorkBuddy' }, usage: { block: 'agent-chat' } }
    expect(isConvergedOrdinaryNode(chat, chatCap)).toBe(true)
    expect(shouldShowNodePreview(chat, chatCap)).toBe(false)
    for (const block of ['conversation-content', 'chat', 'input-box', 'composer']) {
      expect(isConvergedOrdinaryNode({ type: 'dsh.chat' }, { usage: { block } })).toBe(true)
    }
    // 无 usage.block 的纯参数声明节点同样不渲染
    expect(shouldShowNodePreview({ type: 'demo.parm' }, { canvas: { category: 'Demo' } })).toBe(false)
  })

  it('保留的参数板例外分类不另挂预览（避免与参数区成双表单）', () => {
    for (const category of ['自动化', '炒股', '知识', '验证', 'Agent', '3D']) {
      const node = { type: 'auto.flow', data: { title: category } }
      const cap = { canvas: { category }, usage: { block: 'board.auto' } }
      expect(shouldShowNodePreview(node, cap)).toBe(false)
    }
    // 非参数板的常规界面类板块保持现行行为不变
    expect(shouldShowNodePreview({ type: 'demo.board' }, { canvas: { category: 'Demo' }, usage: { block: 'board.demo' } })).toBe(true)
  })

  it('跳过名单、编排形态与缺能力输入一律不渲染', () => {
    const cap = { canvas: { category: 'Demo' }, usage: { block: 'board.demo' } }
    for (const type of ['st.trade', 'sandbox.code', 'kb.search']) {
      expect(shouldShowNodePreview({ type }, cap)).toBe(false)
    }
    expect(shouldShowNodePreview({ type: 'auto.flow', data: { form: 'compose' } }, cap)).toBe(false)
    expect(shouldShowNodePreview(null, cap)).toBe(false)
    expect(shouldShowNodePreview({ type: 'auto.flow' }, null)).toBe(false)
  })
})
