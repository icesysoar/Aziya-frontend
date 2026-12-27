// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { AGENT_BOARD_CATALOG, BASELINE_TYPE_TO_BOARD } from './shell-agent-asset.ts'
import { auditChatContract } from './chat-contract.ts'
import { TRAE_CHAT_TYPE, traeChatAdapter } from './chat-adapters/trae.ts'

describe('chat-adapter-trae · 服务票 08 Trae 族本仓适配契约层', () => {
  it('必连口映射：端口名映射覆盖基线端口，必连口全在只读输入口且无缺失', () => {
    const a = traeChatAdapter()
    const ports = AGENT_BOARD_CATALOG[BASELINE_TYPE_TO_BOARD[TRAE_CHAT_TYPE]].ports
    expect(a.nodeType).toBe(TRAE_CHAT_TYPE)
    expect(a.family).toBe('Trae')
    expect(a.board).toBe('chat')
    expect(a.portMap).toEqual({ session: 'SESSION', message: 'MESSAGE', stream: 'STREAM', response: 'RESPONSE' })
    expect(Object.values(a.portMap)).toEqual([...ports])
    expect(a.readonlyInputs).toEqual(['SESSION', 'MESSAGE', 'STREAM'])
    expect(a.requiredPorts).toEqual(['SESSION', 'MESSAGE'])
    expect(a.requiredPorts.every((p) => a.readonlyInputs.includes(p))).toBe(true)
    expect(a.requiredPorts.filter((p) => !a.decl.inputs?.includes(p))).toEqual([])
    expect(a.auditIssues.filter((i) => i.bucket === 'content')).toEqual([])
  })

  it('最小契约核对：动作出口双形态与参数/回调三分类违规集合为空', () => {
    const a = traeChatAdapter()
    expect(a.actionExit.port).toBe(a.portMap.response)
    expect(a.actionExit.forms).toEqual(['signal', 'payload'])
    expect(a.actionExit.semantics).toContain('Trae')
    expect(a.actionExit.callbacks.length).toBeGreaterThan(0)
    expect(a.decl.params).toContain('send_label')
    expect(a.decl.params?.every((k) => !k.startsWith('on'))).toBe(true)
    expect(a.decl.params?.filter((k) => a.decl.inputs?.includes(k))).toEqual([])
    expect(auditChatContract(TRAE_CHAT_TYPE, a.decl)).toEqual([])
    expect(a.auditIssues).toEqual([])
  })
})
