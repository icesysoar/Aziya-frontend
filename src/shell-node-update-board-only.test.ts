// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { checkShellAutomationArgs } from './shell-automation-contract.ts'

describe('shell_node_update boardOnly 参数（纯展示 HDA 开关）', () => {
  it('允许 boardOnly=true/false 单独提交', () => {
    expect(checkShellAutomationArgs('shell_node_update', { nodeId: 'n_dialog', boardOnly: true })).toEqual([])
    expect(checkShellAutomationArgs('shell_node_update', { nodeId: 'n_dialog', boardOnly: false })).toEqual([])
  })
  it('拒绝非布尔 boardOnly 与空更新', () => {
    expect(checkShellAutomationArgs('shell_node_update', { nodeId: 'n_dialog', boardOnly: 'yes' }).join(';')).toContain('boardOnly')
    expect(checkShellAutomationArgs('shell_node_update', { nodeId: 'n_dialog' }).join(';')).toContain('至少给一个')
  })
})
