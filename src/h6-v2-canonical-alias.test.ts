// @vitest-environment node
// H6 V2 RED→GREEN：4 规范 HDA 内部名 + 24 旧 type opalias + 第 5 套 12 入库
import { describe, expect, it } from 'vitest'
import { BASELINE_TYPE_TO_BOARD } from './shell-agent-asset.ts'
import { chatMinContractOf } from './chat-contract.ts'
import { isConvergedOrdinaryNode } from './chat-tristate-rule.ts'
import {
  H6_CANONICAL_TYPES, H6_EXCLUDED_TYPES, H6_OPALIAS, H6_PRESET_IDS,
  applyH6AliasDeprecation, auditH6CanonicalAliasTable, h6OpaliasNotice,
  resolveH6CanonicalType,
} from './h6-canonical-alias.ts'

const CANONICAL_IDS = [
  'canonical::conversation::1',
  'canonical::session-list::1',
  'canonical::composer::1',
  'canonical::context::1',
] as const

const PRESET_BY_ALIAS: Readonly<Record<string, string>> = {
  'wb.conversation-content': 'workbuddy', 'dsh.chat': 'deepseek', 'trae.chat': 'trae', 'evox.chat': 'evox',
  '聊天输出': 'fifth', 'chat-dialog': 'fifth', 'assistant': 'fifth',
  'wb.conversation-list': 'workbuddy', 'dsh.sessions': 'deepseek', 'trae.tasks': 'trae',
  'sidebar-left': 'fifth', 'group-sidebar': 'fifth', 'task-monitor': 'fifth',
  'wb.input-box': 'workbuddy', 'dsh.input': 'deepseek', 'evox.composer': 'evox', 'chat-input': 'fifth',
  'wb.side-panel': 'workbuddy', 'trae.context': 'trae',
  'group-settings': 'fifth', 'schedule-panel': 'fifth', 'platform-panel': 'fifth',
  'assistant-info': 'fifth', '技能面板': 'fifth',
}

const FIFTH_TYPES = [
  '聊天输出', 'chat-dialog', 'assistant',
  'sidebar-left', 'group-sidebar', 'task-monitor',
  'chat-input',
  'group-settings', 'schedule-panel', 'platform-panel', 'assistant-info', '技能面板',
] as const

describe('H6 V2 · 规范身份与 24 别名收紧', () => {
  it('4 个规范 HDA 内部名唯一且全 ASCII', () => {
    expect(H6_CANONICAL_TYPES.map((c) => c.id)).toEqual([...CANONICAL_IDS])
    for (const c of H6_CANONICAL_TYPES) {
      expect(c.shortName).toMatch(/^[a-z][a-z0-9._-]*$/)
      expect(resolveH6CanonicalType(c.id)?.canonical).toBe(c.id)
      expect(resolveH6CanonicalType(c.shortName)?.canonical).toBe(c.id)
    }
  })

  it('24 旧 type 全部解析到 4 规范 type，每别名带默认预设 id', () => {
    expect(H6_OPALIAS.length).toBe(24)
    expect(Object.keys(PRESET_BY_ALIAS).length).toBe(24)
    for (const [alias, presetId] of Object.entries(PRESET_BY_ALIAS)) {
      const r = resolveH6CanonicalType(alias)
      expect(r, `alias ${alias} 未解析`).not.toBeNull()
      expect(CANONICAL_IDS).toContain(r!.canonical)
      expect(r!.presetId).toBe(presetId)
      expect(H6_PRESET_IDS).toContain(r!.presetId)
      expect(r!.upgraded).toBe(true)
      expect(h6OpaliasNotice(alias)).toContain(r!.canonical)
      expect(h6OpaliasNotice(alias)).toContain(presetId)
      expect(BASELINE_TYPE_TO_BOARD[alias]).toBeTruthy()
    }
    expect(H6_OPALIAS.map((a) => a.alias).sort()).toEqual(Object.keys(PRESET_BY_ALIAS).sort())
  })

  it('中文 type 统一解析到唯一 ASCII 规范名，且第 5 套 12 个入库并有最小契约', () => {
    const zh = ['聊天输出', '技能面板']
    for (const t of zh) {
      expect(t).toMatch(/[\u4e00-\u9fa5]/)
      const r = resolveH6CanonicalType(t)
      expect(r).not.toBeNull()
      expect(r!.canonical).toMatch(/^[a-z:0-9-]+$/)
    }
    for (const t of FIFTH_TYPES) {
      expect(BASELINE_TYPE_TO_BOARD[t], `baseline 未入库 ${t}`).toBeTruthy()
      expect(chatMinContractOf(t), `最小契约缺失 ${t}`).not.toBeNull()
      expect(chatMinContractOf(t)!.family).toBe('Fifth')
    }
    expect(FIFTH_TYPES.every((t) => resolveH6CanonicalType(t)?.presetId === 'fifth')).toBe(true)
  })

  it('装载期注入 deprecated 隐藏新建菜单，旧图 def 与解析不丢；排除 13 个不受影响', () => {
    const defs: Record<string, any> = {}
    for (const alias of Object.keys(PRESET_BY_ALIAS)) defs[alias] = { name: alias }
    for (const t of H6_EXCLUDED_TYPES) defs[t] = { name: t }
    const changed = applyH6AliasDeprecation(defs)
    expect(changed).toBe(24)
    for (const alias of Object.keys(PRESET_BY_ALIAS)) {
      expect(defs[alias].deprecated).toBeTruthy()
      expect(defs[alias].h6Opalias).toBe(resolveH6CanonicalType(alias)!.canonical)
      expect(defs[alias].h6PresetId).toBe(PRESET_BY_ALIAS[alias])
      expect(defs[alias].name).toBe(alias)
    }
    for (const t of H6_EXCLUDED_TYPES) {
      expect(defs[t].deprecated).toBeUndefined()
      expect(resolveH6CanonicalType(t)).toBeNull()
    }
    expect(H6_EXCLUDED_TYPES.length).toBe(13)
  })

  it('别名表结构审计为正，注入重复别名/排除类型/未知预设各判红', () => {
    expect(auditH6CanonicalAliasTable()).toEqual([])
    expect(auditH6CanonicalAliasTable([...H6_OPALIAS, H6_OPALIAS[0]])).not.toEqual([])
    expect(auditH6CanonicalAliasTable([
      ...H6_OPALIAS,
      { alias: 'dsh.engine', canonical: H6_CANONICAL_TYPES[0].id, presetId: 'deepseek', family: 'DeepSeek' },
    ])).not.toEqual([])
    expect(auditH6CanonicalAliasTable([
      ...H6_OPALIAS,
      { alias: 'x.demo', canonical: H6_CANONICAL_TYPES[0].id, presetId: 'bogus', family: 'DeepSeek' } as any,
    ])).not.toEqual([])
  })

  it('规范名与 24 别名均按三态同体口径收敛，老版本 :: 引用可解析', () => {
    for (const c of CANONICAL_IDS) {
      expect(isConvergedOrdinaryNode({ type: c }, { usage: { block: 'agent-chat' } })).toBe(true)
    }
    for (const alias of Object.keys(PRESET_BY_ALIAS)) {
      expect(isConvergedOrdinaryNode({ type: alias }, { usage: { block: 'agent-chat' } })).toBe(true)
    }
    expect(resolveH6CanonicalType('wb.conversation-content::1.0.0')?.canonical).toBe('canonical::conversation::1')
    expect(resolveH6CanonicalType('canonical::conversation::1::2')).toBeNull()
    expect(resolveH6CanonicalType('shell.agent')).toBeNull()
  })
})
