// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { AGENT_BOARD_CATALOG, BASELINE_TYPE_TO_BOARD } from './shell-agent-asset.ts'
import { WORKBENCH_PANELS } from './workbench-panel-types.ts'
import { auditChatContract, chatMinContractOf } from './chat-contract.ts'

describe('T02 对话栏最小契约（票 03）：四族基线映射与三分类核对', () => {
  it('WorkBuddy：wb.* 四板块由基线映射派生，必连口与动作出口双形态对齐 workbuddy.json', () => {
    for (const type of ['wb.conversation-list', 'wb.input-box', 'wb.conversation-content', 'wb.side-panel']) {
      const c = chatMinContractOf(type)
      expect(c).not.toBeNull()
      expect(c!.family).toBe('WorkBuddy')
      expect(c!.board).toBe(BASELINE_TYPE_TO_BOARD[type])
      expect(c!.paramKeys.every((k) => !k.startsWith('on'))).toBe(true)
      expect(c!.readonlyInputs.every((p) => AGENT_BOARD_CATALOG[c!.board].ports.includes(p))).toBe(true)
      expect(c!.requiredPorts.every((p) => c!.readonlyInputs.includes(p))).toBe(true)
      expect(c!.actionExit.port).toBe(AGENT_BOARD_CATALOG[c!.board].ports.includes(c!.actionExit.port) ? c!.actionExit.port : '')
      expect(c!.actionExit.forms).toEqual(['signal', 'payload'])
      expect(c!.actionExit.semantics).toContain('WorkBuddy')
      expect(c!.actionExit.callbacks.every((k) => WORKBENCH_PANELS[c!.panel!].params.includes(k))).toBe(true)
    }
    const content = chatMinContractOf('wb.conversation-content')!
    expect(content.paramKeys).toEqual(['title', 'empty_text', 'placeholder', 'send_label'])
    expect(content.readonlyInputs).toEqual(['SESSION', 'MESSAGE'])
    expect(content.requiredPorts).toEqual(['SESSION', 'MESSAGE'])
    expect(content.actionExit.port).toBe('STREAM')
    expect(auditChatContract('wb.conversation-content', {
      params: ['title', 'empty_text', 'placeholder', 'send_label'],
      inputs: ['SESSION', 'MESSAGE'], outputs: ['SESSION', 'STREAM'], callbacks: ['onMessageAction'],
    })).toEqual([])
    const side = chatMinContractOf('wb.side-panel')!
    expect(side.requiredPorts).toEqual(['SESSION', 'STREAM'])
    expect(side.actionExit.port).toBe('SUMMARY')
    expect(auditChatContract('wb.conversation-list', {
      params: ['title', 'search'], inputs: [], outputs: ['activeSession'], callbacks: ['onNew'],
    })).toEqual([])
    const issues = auditChatContract('wb.conversation-content', {
      params: ['send_label', 'onSend', 'color'], inputs: ['SESSION'], outputs: ['SESSION'], callbacks: [],
    })
    expect(issues.map((i) => `${i.bucket}:${i.reason}`)).toEqual([
      'param:callback-in-params', 'param:unknown-param',
      'content:required-input-unwired', 'actionExit:missing-action-exit',
    ])
    expect(auditChatContract('wb.conversation-content', {
      params: ['title'], inputs: ['SESSION', 'MESSAGE'], outputs: ['STREAM', 'title'],
    })).toEqual([
      { bucket: 'content', key: 'title', reason: 'unknown-content-port' },
      { bucket: 'content', key: 'title', reason: 'P4-widget-as-port' },
    ])
  })

  it('DeepSeek：dsh.* 五型按基线映射给出契约，chat/engine/start 各守其必连口', () => {
    const expected: Record<string, { board: string; params: string[]; inputs: string[]; required: string[]; action: string }> = {
      'dsh.chat': { board: 'chat', params: ['title', 'empty_text', 'placeholder', 'send_label'], inputs: ['SESSION', 'MESSAGE', 'STREAM'], required: ['SESSION', 'MESSAGE'], action: 'RESPONSE' },
      'dsh.input': { board: 'input-box', params: ['placeholder', 'send_label'], inputs: [], required: [], action: 'MESSAGE' },
      'dsh.sessions': { board: 'conversation-list', params: ['title', 'search'], inputs: [], required: [], action: 'SESSION' },
      'dsh.start': { board: 'start', params: ['title'], inputs: [], required: [], action: 'SESSION' },
      'dsh.engine': { board: 'engine', params: ['goal', 'maxIterations', 'budgetMs'], inputs: ['GOAL', 'MESSAGE', 'SESSION', 'CONTEXTS'], required: ['SESSION', 'MESSAGE'], action: 'RESPONSE' },
    }
    for (const [type, exp] of Object.entries(expected)) {
      const c = chatMinContractOf(type)
      expect(c).not.toBeNull()
      expect(c!.family).toBe('DeepSeek')
      expect(c!.board).toBe(BASELINE_TYPE_TO_BOARD[type])
      expect(c!.board).toBe(exp.board)
      expect(c!.paramKeys).toEqual(exp.params)
      expect(c!.readonlyInputs).toEqual(exp.inputs)
      expect(c!.requiredPorts).toEqual(exp.required)
      expect(c!.actionExit.port).toBe(exp.action)
      expect(c!.actionExit.semantics).toContain('DeepSeek')
      expect(auditChatContract(type, {
        params: [...c!.paramKeys], inputs: [...c!.readonlyInputs], outputs: [c!.actionExit.port],
        callbacks: c!.actionExit.callbacks.slice(0, 1),
      })).toEqual([])
    }
  })

  it('Trae：trae.* 按真实基线分区，chat/engine/review/terminal 核对三分类', () => {
    for (const type of ['trae.chat', 'trae.engine', 'trae.review', 'trae.terminal', 'trae.explorer', 'trae.git']) {
      const c = chatMinContractOf(type)
      expect(c).not.toBeNull()
      expect(c!.family).toBe('Trae')
      expect(c!.board).toBe(BASELINE_TYPE_TO_BOARD[type])
      expect(c!.actionExit.forms).toEqual(['signal', 'payload'])
      expect(c!.actionExit.semantics).toContain('Trae')
      expect(auditChatContract(type, {
        params: [...c!.paramKeys], inputs: [...c!.readonlyInputs], outputs: [c!.actionExit.port],
        callbacks: c!.actionExit.callbacks.slice(0, 1),
      })).toEqual([])
    }
    expect(chatMinContractOf('trae.engine')!.requiredPorts).toEqual(['SESSION', 'MESSAGE'])
    expect(chatMinContractOf('trae.review')!.actionExit.port).toBe('CHANGES')
    expect(chatMinContractOf('trae.terminal')!.actionExit.port).toBe('OUTPUT')
    expect(auditChatContract('trae.chat', {
      params: ['title'], inputs: ['GOAL'], outputs: ['SESSION'], callbacks: ['onBogus'],
    })).toEqual([
      { bucket: 'content', key: 'GOAL', reason: 'non-readonly-input' },
      { bucket: 'content', key: 'SESSION', reason: 'required-input-unwired' },
      { bucket: 'content', key: 'MESSAGE', reason: 'required-input-unwired' },
      { bucket: 'actionExit', key: 'RESPONSE', reason: 'missing-action-exit' },
      { bucket: 'actionExit', key: 'onBogus', reason: 'unknown-action-callback' },
    ])
  })

  it('EvoX：evox.* 四区与 composer/engine 映射准确，未登记类型返回 null', () => {
    const evox = ['evox.shell', 'evox.chat', 'evox.work', 'evox.composer', 'evox.engine']
    for (const type of evox) {
      const c = chatMinContractOf(type)
      expect(c).not.toBeNull()
      expect(c!.family).toBe('EvoX')
      expect(c!.board).toBe(BASELINE_TYPE_TO_BOARD[type])
      expect(c!.actionExit.semantics).toContain('EvoX')
      expect(auditChatContract(type, {
        params: [...c!.paramKeys], inputs: [...c!.readonlyInputs], outputs: [c!.actionExit.port],
        callbacks: c!.actionExit.callbacks.slice(0, 1),
      })).toEqual([])
    }
    const composer = chatMinContractOf('evox.composer')!
    expect(composer.readonlyInputs).toEqual(['activeSession'])
    expect(composer.requiredPorts).toEqual([])
    expect(composer.actionExit.port).toBe('MESSAGE')
    expect(chatMinContractOf('evox.shell')!.actionExit.port).toBe('ACTIVE')
    expect(chatMinContractOf('shell.agent')).toBeNull()
    expect(chatMinContractOf('')).toBeNull()
    expect(auditChatContract('shell.agent')).toEqual([{ bucket: 'content', key: 'shell.agent', reason: 'unmapped-baseline-type' }])
  })
})
