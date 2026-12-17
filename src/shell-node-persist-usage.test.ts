import { describe, expect, it } from 'vitest'
import { SHELL_AUTOMATION_TOOLS } from './shell-automation-contract.ts'

// 回归闸：自动化加节点只改内存，若工具说明不写「加完要调保存」，agent 会加完不存，
// 重载即空图（2026-12-18 查清的空画布真相）。
// 只断言进仓的 MCP tool description —— L1 手册 node-packages/tool/core/tool-usage.ts 被
// .gitignore(node-packages/*) 排除、不随仓分发，进仓测试不能依赖它，否则 clone 后加载失败。
describe('shell_node_add 工具说明须写明「加完要调保存」', () => {
  it('MCP 工具列表里 shell_node_add 的 description 带完整落盘提示', () => {
    const tool = SHELL_AUTOMATION_TOOLS.find((t) => t.name === 'shell_node_add')
    expect(tool, '真表里应有 shell_node_add').toBeTruthy()
    const desc = String(tool?.description || '')
    expect(desc, '应提示只改内存').toMatch(/in-memory/i)
    expect(desc, '应提示加完调 shell_save').toMatch(/shell_save/i)
    expect(desc, '应提示不存会丢').toMatch(/lost on reload/i)
  })

  it('shell_save 的 description 声明它是显式保存口', () => {
    const tool = SHELL_AUTOMATION_TOOLS.find((t) => t.name === 'shell_save')
    expect(tool, '真表里应有 shell_save').toBeTruthy()
    expect(String(tool?.description || ''), '应声明显式保存').toMatch(/save/i)
  })
})
