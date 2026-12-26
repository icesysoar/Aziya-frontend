// @vitest-environment node
// 票 10 / T13：四族（WorkBuddy / DeepSeek / Trae / EvoX）全量矩阵验收
import { describe, expect, it } from 'vitest'
import { auditChatContract, chatMinContractOf, type ChatContractDecl } from './chat-contract.ts'
import { workbuddyChatAdapter } from './chat-adapters/workbuddy.ts'
import { deepseekChatAdapter } from './chat-adapters/deepseek.ts'
import { traeChatAdapter } from './chat-adapters/trae.ts'
import { evoxChatAdapter } from './chat-adapters/evox.ts'
import { publishChatAction } from './chat-action-port.ts'
import { isConvergedOrdinaryNode, shouldShowNodePreview } from './chat-tristate-rule.ts'
import { migrateChatWidgetValues } from './chat-migration.ts'
import { migrateSceneDoc } from './scene-migration-g02.ts'
import { SHELL_AGENT_VERSION, shellAgentDefs } from './shell-agent-asset.ts'

const FAMILY_ADAPTERS = [
  { family: 'WorkBuddy', nodeType: 'wb.conversation-content', decl: () => workbuddyChatAdapter().nodes.find((c) => c.node === 'wb.conversation-content')?.decl },
  { family: 'DeepSeek', nodeType: deepseekChatAdapter().nodeType, decl: () => deepseekChatAdapter().decl },
  { family: 'Trae', nodeType: traeChatAdapter().nodeType, decl: () => traeChatAdapter().decl },
  { family: 'EvoX', nodeType: evoxChatAdapter().nodeType, decl: () => evoxChatAdapter().decl },
] as const

describe('chat-four-family-matrix · 四族全量矩阵', () => {
  it('四族最小契约与三分类核对失败集合为空', () => {
    const failures: string[] = []
    for (const f of FAMILY_ADAPTERS) {
      const c = chatMinContractOf(f.nodeType)!
      if (!c || c.family !== f.family) failures.push(`${f.family}:契约缺失`)
      const decl = f.decl()
      if (!decl) failures.push(`${f.family}:声明缺失`)
      else {
        const issues = auditChatContract(f.nodeType, decl)
        if (issues.length) failures.push(`${f.family}:${issues.map((i) => i.reason).join(',')}`)
      }
    }
    expect(failures).toEqual([])
  })

  it('四族必连口全在只读输入口；动作出口双形态均可发布', () => {
    for (const f of FAMILY_ADAPTERS) {
      const c = chatMinContractOf(f.nodeType)!
      expect(c.requiredPorts.every((p) => c.readonlyInputs.includes(p))).toBe(true)
      expect(c.actionExit.forms).toEqual(['signal', 'payload'])
      const frames: Array<Record<string, unknown> | null> = []
      const transport = { publishOutputs: (_id: string, out: Record<string, unknown> | null) => frames.push(out) }
      expect(publishChatAction('n1', { kind: 'dialogue', nodeType: f.nodeType, text: 'hi' }, transport)).toBe(true)
      expect(publishChatAction('n1', { kind: 'suggestion', mode: 'dedicated' }, transport)).toBe(true)
      expect(frames.length).toBe(2)
      expect(frames[0]).toHaveProperty('lastAction')
    }
  })

  it('四族代表节点在三态判据上已收成普通节点，右栏不另挂第二套界面', () => {
    for (const f of FAMILY_ADAPTERS) {
      const c = chatMinContractOf(f.nodeType)!
      const cap = { canvas: { category: f.family }, usage: { block: c.board } }
      expect(isConvergedOrdinaryNode({ type: f.nodeType }, cap)).toBe(true)
      expect(shouldShowNodePreview({ type: f.nodeType }, cap)).toBe(false)
    }
  })

  it('WorkBuddy 包内声明与适配声明一致；老图迁移自动写回且幂等', () => {
    const wb = workbuddyChatAdapter()
    expect(wb.nodes.length).toBe(4)
    expect(wb.issues).toEqual([])
    expect(wb.textKeys).toEqual({ welcome: 'empty_text', placeholder: 'placeholder', sendLabel: 'send_label' })
    const legacy = {
      version: 2, nodes: [{ id: 'c1', type: 'wb.conversation-content', position: { x: 0, y: 0 }, data: { widgetValues: { emptyText: '旧欢迎语', placeholder: '占位', send_label: '发送' } } }], edges: [],
    }
    const first = migrateSceneDoc(legacy)
    expect(first.writeBack).toBe(true)
    expect(first.doc.nodes[0].data.widgetValues.empty_text).toBe('旧欢迎语')
    expect(first.doc.nodes[0].data.widgetValues.emptyText).toBeUndefined()
    const second = migrateSceneDoc(first.doc)
    expect(second.writeBack).toBe(false)
    expect(second.changes).toEqual([])
    expect(migrateChatWidgetValues(second.doc).changed).toBe(false)
  })

  it('默认节点升版与旧版别名并存', () => {
    expect(SHELL_AGENT_VERSION).toBe('1.1.0')
    expect(shellAgentDefs['shell.agent::1.0.0']).toBeTruthy()
    expect((shellAgentDefs['shell.agent::1.0.0'] as Record<string, unknown> | undefined)?.assetVersion).toBe('1.0.0')
  })
})
