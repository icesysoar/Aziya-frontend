// @vitest-environment node
// chat-adapter-deepseek：服务票 07 DeepSeek 族适配契约层测试
import { describe, expect, it } from 'vitest'
import { AGENT_BOARD_CATALOG, BASELINE_TYPE_TO_BOARD } from './shell-agent-asset.ts'
import { auditChatContract } from './chat-contract.ts'
import { DEEPSEEK_CHAT_TYPE, deepseekChatAdapter } from './chat-adapters/deepseek.ts'

describe('chat-adapter-deepseek 服务票 07：dsh.chat 端口名映射、必连口与动作出口', () => {
  it('必连口映射由 BASELINE_TYPE_TO_BOARD 与 AGENT_BOARD_CATALOG 派生', () => {
    const a = deepseekChatAdapter()
    expect(a.nodeType).toBe(DEEPSEEK_CHAT_TYPE)
    expect(a.family).toBe('DeepSeek')
    expect(a.board).toBe(BASELINE_TYPE_TO_BOARD['dsh.chat'])
    expect(a.board).toBe('chat')
    expect(a.portMap).toEqual({ session: 'SESSION', message: 'MESSAGE', stream: 'STREAM', response: 'RESPONSE' })
    expect(Object.values(a.portMap).every((p) => AGENT_BOARD_CATALOG[a.board].ports.includes(p))).toBe(true)
    expect(a.portMap.session).toBe('SESSION')
    expect(a.portMap.message).toBe('MESSAGE')
    expect(a.requiredPorts).toEqual(['SESSION', 'MESSAGE'])
    expect(a.requiredPorts.every((p) => a.contract.readonlyInputs.includes(p))).toBe(true)
    expect(a.actionExit.port).toBe('RESPONSE')
    expect(a.actionExit.forms).toEqual(['signal', 'payload'])
    expect(a.actionExit.semantics).toContain('DeepSeek')
    expect(a.actionExit.callbacks.length).toBeGreaterThan(0)
  })

  it('最小契约核对失败集合为空（且漏连必连口/丢动作出口仍被判违规）', () => {
    const a = deepseekChatAdapter()
    expect(a.auditIssues).toEqual([])
    expect(auditChatContract('dsh.chat', a.decl)).toEqual([])
    expect(auditChatContract('dsh.chat', { ...a.decl, inputs: ['SESSION'], outputs: [], callbacks: [] })
      .map((i) => `${i.bucket}:${i.reason}`))
      .toEqual(['content:required-input-unwired', 'actionExit:missing-action-exit'])
  })
})
