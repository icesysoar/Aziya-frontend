// @vitest-environment jsdom
// 第 4 步：作者底座的自动化查询命令——槽位表 / 能力缺口 / 积木目录，公开可查、只读、无需宿主。
import { afterEach, describe, expect, it } from 'vitest'
import { isShellAutomationCommand, checkShellAutomationArgs, shellAutomationTool, SHELL_AUTOMATION_TOOLS } from './shell-automation-contract.ts'
import { invokeShellAutomation } from './shell-automation-runtime.ts'
import { READ_ONLY_COMMANDS } from './shell-automation-tools.ts'
import { registerMenuContribution, unregisterMenuContributionsByPkg } from './node-mode-slots.ts'
import { registerCapabilityRequests, unregisterCapabilitiesByPkg } from './node-capability-requests.ts'
import { registerOfficialBlock, clearOfficialBlock } from './node-block-catalog.ts'

const PROBE = 'probe-author-tools'

afterEach(() => {
  unregisterMenuContributionsByPkg(PROBE)
  unregisterCapabilitiesByPkg(PROBE)
  clearOfficialBlock('list')
})

describe('作者底座查询命令注册', () => {
  it('三条命令都在真表里、只读、无参校验通过', () => {
    const names = ['shell_slot_slots', 'shell_capability_gaps', 'shell_block_catalog']
    for (const name of names) {
      expect(isShellAutomationCommand(name), `${name} 应在真表`).toBe(true)
      expect(shellAutomationTool(name), `${name} 应有声明`).not.toBeNull()
      expect(READ_ONLY_COMMANDS.has(name as never), `${name} 应只读`).toBe(true)
      expect(checkShellAutomationArgs(name as never, {})).toEqual([])
    }
  })

  it('真表无重复命令名', () => {
    const names = SHELL_AUTOMATION_TOOLS.map((t) => t.name)
    expect(new Set(names).size).toBe(names.length)
  })
})

describe('作者底座查询命令执行（无需宿主）', () => {
  it('slot_slots 列官方槽位，并含已登记贡献', async () => {
    registerMenuContribution(PROBE, { word: `${PROBE}.act`, context: 'node', slot: 'custom', kind: 'action', label: '探针' })
    const r = await invokeShellAutomation('shell_slot_slots', {})
    expect(r.ok).toBe(true)
    const res = r.result as { official: unknown[]; contributions: unknown[] }
    expect(res.official.length).toBeGreaterThan(0)
    expect(res.contributions.some((c) => (c as { word: string }).word === `${PROBE}.act`)).toBe(true)
  })

  it('capability_gaps 列缺口与审核清单', async () => {
    registerCapabilityRequests(PROBE, [{ kind: 'block', key: 'my-table', reason: '要表格' }])
    const r = await invokeShellAutomation('shell_capability_gaps', {})
    expect(r.ok).toBe(true)
    const res = r.result as { gaps: unknown[]; reviews: unknown[] }
    expect(res.gaps.some((g) => (g as { key: string }).key === 'my-table')).toBe(true)
    expect(Array.isArray(res.reviews)).toBe(true)
  })

  it('block_catalog 列六类目录契约与启用集合', async () => {
    registerOfficialBlock('list')
    const r = await invokeShellAutomation('shell_block_catalog', {})
    expect(r.ok).toBe(true)
    const res = r.result as { defs: unknown[]; enabled: string[] }
    expect(res.defs.length).toBe(6)
    expect(res.enabled).toContain('list')
  })
})
