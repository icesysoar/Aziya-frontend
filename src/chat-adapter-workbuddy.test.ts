// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { AGENT_BOARD_CATALOG, BASELINE_TYPE_TO_BOARD } from './shell-agent-asset.ts'
import { WORKBENCH_PANELS } from './workbench-panel-types.ts'
import { auditChatContract, chatMinContractOf } from './chat-contract.ts'
import { WORKBUDDY_NODE_BASELINE, WORKBUDDY_TEXT_DEFAULTS, WORKBUDDY_TEXT_KEYS, workbuddyChatAdapter } from './chat-adapters/workbuddy.ts'

const NODE_NAMES = ['wb.conversation-content', 'wb.context-panel', 'wb.composer', 'wb.conversation-list']

describe('chat-adapter-workbuddy · 服务票 04 WorkBuddy 三分类对账与参数收全', () => {
  it('四节点覆盖：参数/只读输入口/动作出口按 T02 最小契约派生', () => {
    const a = workbuddyChatAdapter()
    expect(a.family).toBe('WorkBuddy')
    expect(a.nodes.map((n) => n.node)).toEqual(NODE_NAMES)
    expect(Object.keys(WORKBUDDY_NODE_BASELINE).length).toBe(4)
    for (const n of a.nodes) {
      const c = chatMinContractOf(n.baseline)
      expect(c).not.toBeNull()
      expect(n.contract).toEqual(c)
      expect(c!.family).toBe('WorkBuddy')
      expect(c!.board).toBe(BASELINE_TYPE_TO_BOARD[n.baseline])
      expect(n.decl.params).toEqual([...c!.paramKeys])
      expect(n.decl.inputs).toEqual([...c!.readonlyInputs])
      expect(c!.requiredPorts.every((p) => n.decl.inputs!.includes(p))).toBe(true)
      expect(n.decl.params!.every((k) => !k.startsWith('on'))).toBe(true)
      expect(c!.actionExit.forms).toEqual(['signal', 'payload'])
      expect(c!.actionExit.semantics).toContain('WorkBuddy')
      expect(c!.panel).not.toBeNull()
      expect(n.decl.callbacks!.every((k) => c!.actionExit.callbacks.includes(k))).toBe(true)
      expect(c!.actionExit.callbacks.every((k) => WORKBENCH_PANELS[c!.panel!].params.includes(k))).toBe(true)
      expect(n.decl.outputs!.every((p) => AGENT_BOARD_CATALOG[c!.board].ports.includes(p) || (c!.actionExit.port === 'SESSION' && p === 'activeSession'))).toBe(true)
    }
    expect(a.nodes.map((n) => n.contract.actionExit.port)).toEqual(['STREAM', 'SUMMARY', 'MESSAGE', 'SESSION'])
  })

  it('三分类核对与 widgets∩inputs=0：auditChatContract 违规集合全空', () => {
    const a = workbuddyChatAdapter()
    for (const n of a.nodes) {
      expect(auditChatContract(n.baseline, n.decl)).toEqual([])
      expect(n.issues).toEqual([])
      const overlap = n.decl.params!.filter((k) => n.decl.inputs!.includes(k))
      expect(overlap).toEqual([])
      expect(overlap.length).toBe(0)
      expect(n.widgetInputOverlap).toEqual([])
      expect(n.decl.params!.filter((k) => AGENT_BOARD_CATALOG[n.contract.board].ports.includes(k))).toEqual([])
      expect(n.decl.params!.length).toBeGreaterThan(0)
    }
    expect(a.issues).toEqual([])
    expect(a.widgetPortOverlap).toEqual([])
  })

  it('欢迎语/占位提示/发送按钮参数键与真实基线 widgetValues 一致', () => {
    const a = workbuddyChatAdapter()
    expect(a.textKeys).toEqual({ welcome: 'empty_text', placeholder: 'placeholder', sendLabel: 'send_label' })
    const raw = JSON.parse(readFileSync(new URL('../node-packages/workbuddy-workflow/workflows/workbuddy.json', import.meta.url), 'utf8'))
    const content = raw.nodes.find((n: { type: string }) => n.type === 'wb.conversation-content')
    expect(content.data.widgetValues).toEqual({
      empty_text: WORKBUDDY_TEXT_DEFAULTS.welcome,
      placeholder: WORKBUDDY_TEXT_DEFAULTS.placeholder,
      send_label: WORKBUDDY_TEXT_DEFAULTS.sendLabel,
    })
    const contentDecl = a.nodes.find((n) => n.node === 'wb.conversation-content')!.decl
    for (const k of Object.values(WORKBUDDY_TEXT_KEYS)) expect(contentDecl.params).toContain(k)
    const src = readFileSync(new URL('../node-packages/workbuddy-workflow/index.mjs', import.meta.url), 'utf8')
    expect(src).toContain('empty_text')
    expect(src).toContain('placeholder')
    expect(src).toContain('send_label')
    expect(src).toContain('onSend')
  })
})
