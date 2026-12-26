// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { chatMinContractOf } from './chat-contract.ts'
import { CHAT_ACTION_KEY, type ChatActionTransport, publishChatAction } from './chat-action-port.ts'

describe('chat-action-port · 票 03 动作出口双形态（主路径 + 专用键过渡并存）', () => {
  it('主路径：对话/建议/快捷动作复用 publishOutputs 发布帧，信号写 lastAction、载荷落基线 actionExit 端口', () => {
    const frames: Array<{ nodeId: string; outputs: Record<string, unknown> | null }> = []
    const transport: ChatActionTransport = { publishOutputs: (nodeId, outputs) => frames.push({ nodeId, outputs }) }
    const cases = [
      { nodeType: 'wb.input-box', kind: 'dialogue' as const, text: '开始' },
      { nodeType: 'wb.conversation-content', kind: 'suggestion' as const, text: '复述一下' },
      { nodeType: 'wb.side-panel', kind: 'quick_action' as const, text: '打开终端' },
    ]
    for (const c of cases) expect(publishChatAction('node_1', c, transport)).toBe(true)
    expect(frames.length).toBe(3)
    cases.forEach((c, i) => {
      const port = chatMinContractOf(c.nodeType)!.actionExit.port
      expect(frames[i].nodeId).toBe('node_1')
      expect(frames[i].outputs!.lastAction).toBe(c.kind)
      expect(frames[i].outputs![port]).toMatchObject({ kind: c.kind, text: c.text, id: c.kind })
      expect(Object.keys(frames[i].outputs!)).not.toContain(CHAT_ACTION_KEY)
    })
  })

  it('专用输出键过渡形态可观测，且主路径旧出口不移除（两路径并存）', () => {
    const direct: Array<{ nodeId: string; key: string; payload: unknown }> = []
    const frames: Array<Record<string, unknown> | null> = []
    const transport: ChatActionTransport = {
      publishOutputs: (_id, outputs) => frames.push(outputs),
      publishActionKey: (nodeId, key, payload) => { direct.push({ nodeId, key, payload }); return true },
    }
    expect(publishChatAction('node_2', { kind: 'dialogue', id: 'send', text: 'hi', mode: 'dedicated' }, transport)).toBe(true)
    expect(direct).toEqual([{ nodeId: 'node_2', key: CHAT_ACTION_KEY, payload: { kind: 'dialogue', id: 'send', text: 'hi' } }])
    expect(publishChatAction('node_2', { kind: 'quick_action', mode: 'dedicated', key: 'CHAT_QUICK' }, transport)).toBe(true)
    expect(direct[1].key).toBe('CHAT_QUICK')
    // 无专用钩子时回落 publishOutputs 单键帧；同时主路径发布帧仍在
    const fallback: ChatActionTransport = { publishOutputs: (_id, outputs) => frames.push(outputs) }
    expect(publishChatAction('node_2', { kind: 'suggestion', id: 's1', mode: 'dedicated' }, fallback)).toBe(true)
    expect(frames).toEqual([{ [CHAT_ACTION_KEY]: { kind: 'suggestion', id: 's1', text: '' } }])
    expect(publishChatAction('node_2', { kind: 'dialogue', nodeType: 'wb.input-box' }, fallback)).toBe(true)
    expect(frames[1]).toMatchObject({ MESSAGE: { kind: 'dialogue' }, lastAction: 'dialogue' })
  })

  it('非法动作、非法专用键或发布失败时不伪装成功', () => {
    const transport: ChatActionTransport = { publishOutputs: () => { throw new Error('down') } }
    expect(publishChatAction('node_3', { kind: 'dialogue' }, null as unknown as ChatActionTransport)).toBe(false)
    expect(publishChatAction('node_3', { kind: 'bogus' } as unknown as Parameters<typeof publishChatAction>[1], transport)).toBe(false)
    expect(publishChatAction('node_3', { kind: 'dialogue', mode: 'dedicated', key: 'bad-key' }, transport)).toBe(false)
    expect(publishChatAction('node_3', { kind: 'dialogue' }, transport)).toBe(false)
  })
})
