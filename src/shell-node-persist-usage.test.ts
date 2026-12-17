import { describe, expect, it } from 'vitest'
import { buildBriefToolManual, buildToolManual } from '../node-packages/tool/core/tool-usage.ts'
import { SHELL_AUTOMATION_TOOLS } from './shell-automation-contract.ts'

// 回归闸：自动化加节点只改内存，若工具说明不写「加完要调保存」，agent 会加完不存，
// 重载即空图（2026-12-18 查清的空画布真相）。这条规矩必须出现在 agent 真读的两处文本里。
describe('shell_node_add 工具说明须写明「加完要调保存」', () => {
  it('L1 工具手册（全量档）在 shell_node_add 契约里带保存提示', () => {
    const manual = buildToolManual([{ name: 'shell_node_add' }])
    const line = manual.split('\n').find((l) => l.includes('shell_node_add')) || ''
    expect(line, 'shell_node_add 契约行应提到 shell_save 保存').toMatch(/shell_save/)
    expect(line, '应说明不存会丢').toMatch(/保存|落盘/)
  })

  it('精简档只留第一句，保存提示仍必须在第一句里保住', () => {
    const manual = buildBriefToolManual([{ name: 'shell_node_add' }])
    const line = manual.split('\n').find((l) => l.includes('shell_node_add')) || ''
    expect(line, '精简档 shell_node_add 行也应提到 shell_save').toMatch(/shell_save/)
    expect(line, '精简档也应说明不存会丢').toMatch(/保存|落盘/)
  })

  it('MCP 工具列表里 shell_node_add 的 description 带保存提示', () => {
    const tool = SHELL_AUTOMATION_TOOLS.find((t) => t.name === 'shell_node_add')
    expect(tool, '真表里应有 shell_node_add').toBeTruthy()
    expect(String(tool?.description), 'description 应提示加完调 shell_save 落盘').toMatch(/shell_save/i)
  })
})
