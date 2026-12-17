import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  SHELL_AGENT_ACCESS_SETTING_KEY,
  isAgentEntryPath,
  isShellAgentAccessOn,
  shellAgentAccessSettingValue,
} from './shell-agent-access-shared.ts'

const repo = process.cwd()
const read = (rel: string) => fs.readFileSync(path.join(repo, rel), 'utf8')

describe('智能体入口（默认开启的本机 MCP/HTTP）', () => {
  it('总开关缺省开：只有显式关闭值才算关', () => {
    expect(SHELL_AGENT_ACCESS_SETTING_KEY).toBe('shellAgentAccess')
    expect(isShellAgentAccessOn(undefined)).toBe(true)
    expect(isShellAgentAccessOn('')).toBe(true)
    expect(isShellAgentAccessOn('1')).toBe(true)
    expect(isShellAgentAccessOn('0')).toBe(false)
    expect(isShellAgentAccessOn('false')).toBe(false)
    expect(isShellAgentAccessOn('off')).toBe(false)
    expect(shellAgentAccessSettingValue(true)).toBe('1')
    expect(shellAgentAccessSettingValue(false)).toBe('0')
  })

  it('入口路径含 MCP、HTTP 自动化与 app-bridge submit', () => {
    expect(isAgentEntryPath('/mcp')).toBe(true)
    expect(isAgentEntryPath('/api/automation/tools')).toBe(true)
    expect(isAgentEntryPath('/api/automation/invoke')).toBe(true)
    expect(isAgentEntryPath('/api/automation/execute')).toBe(true)
    expect(isAgentEntryPath('/api/app-bridge/submit')).toBe(true)
    expect(isAgentEntryPath('/api/app-bridge/drain')).toBe(false)
    expect(isAgentEntryPath('/api/health')).toBe(false)
  })

  it('后端在分发链上先过总开关再进自动化路由', () => {
    const server = read('src/sys-server.ts')
    expect(server).toContain("from './shell-agent-access-shared.ts'")
    expect(server).toMatch(/isAgentEntryPath\s*\(\s*path\s*\)\s*&&\s*!shellAgentAccessOn\s*\(\s*\)/)
    const gateAt = server.search(/isAgentEntryPath\s*\(\s*path\s*\)\s*&&\s*!shellAgentAccessOn/)
    const routeAt = server.indexOf('if (handleShellAutomationRoutes(')
    expect(gateAt).toBeGreaterThan(-1)
    expect(routeAt).toBeGreaterThan(gateAt)
    // /api/env 两处 automation 段都带 enabled 供设置与外部工具查状态
    expect((server.match(/enabled:\s*shellAgentAccessOn\(\)/g) || []).length).toBeGreaterThanOrEqual(2)
  })

  it('设置页提供总开关行，默认开（缺省读取按开显示）', () => {
    const modal = read('src/SettingsModal.vue')
    expect(modal).toContain('SHELL_AGENT_ACCESS_SETTING_KEY')
    expect(modal).toContain('智能体访问')
    expect(modal).toMatch(/isShellAgentAccessOn\s*\(/)
    expect(modal).toMatch(/putUserSettingsTopKey\s*\(\s*SHELL_AGENT_ACCESS_SETTING_KEY/)
  })
})
