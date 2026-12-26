// @vitest-environment node
// 服务票 02 / T05：壳默认节点 shell.agent 升版 1.1.0，旧版 1.0.0 保留别名可解析
import { describe, expect, it } from 'vitest'
import {
  SHELL_AGENT_ALIASES, SHELL_AGENT_TYPE, SHELL_AGENT_VERSION,
  createShellAgentWorkflow, shellAgentDef, shellAgentDefs,
} from './shell-agent-asset.ts'
import { auditAssetVersions, syncAssetVersionRegistry } from './shell-asset-version-runtime.ts'

describe('T05 shell.agent 1.1.0 与旧版别名', () => {
  it('旧版 1.0.0 工作流可解析（别名指向 1.1.0，旧引用不被删除/改写）', () => {
    const reg = syncAssetVersionRegistry(shellAgentDefs)
    expect(reg.currentVersion(SHELL_AGENT_TYPE)).toBe('1.1.0')
    expect(reg.resolve(`${SHELL_AGENT_TYPE}::1.0.0`)).toEqual({
      base: SHELL_AGENT_TYPE, version: '1.1.0', upgraded: true, known: true,
    })
    const aliasDef = shellAgentDefs[`${SHELL_AGENT_TYPE}::1.0.0`] as Record<string, unknown>
    expect(aliasDef.assetVersion).toBe('1.0.0')
    const oldNodes = [
      { id: 'agent', type: SHELL_AGENT_TYPE, data: { assetVersion: '1.0.0', widgetValues: { boards: 'chat,engine' } } },
      { id: 'legacy', type: `${SHELL_AGENT_TYPE}::1.0.0`, data: {} },
    ]
    const notice = auditAssetVersions(oldNodes, (t) => shellAgentDefs[t] || null, shellAgentDefs)
    expect(notice.count).toBe(2)
    expect(notice.text).toContain('1.1.0')
    expect(notice.text).not.toContain('版本未登记')
    expect(oldNodes[0].data.assetVersion).toBe('1.0.0')
  })

  it('新建 shell.agent 实例记新版本 1.1.0', () => {
    expect(SHELL_AGENT_VERSION).toBe('1.1.0')
    expect(SHELL_AGENT_ALIASES).toContain('1.0.0')
    expect(shellAgentDef().assetVersion).toBe('1.1.0')
    const wf = createShellAgentWorkflow({ page: 'chat-shell-alias', boards: ['chat', 'engine'] })
    const node = (wf.nodes as Array<{ type: string; data: Record<string, unknown> }>)[0]
    expect(node.type).toBe(SHELL_AGENT_TYPE)
    expect(node.data.nodeType).toBe(SHELL_AGENT_TYPE)
    expect(node.data.assetVersion).toBe('1.1.0')
    expect(auditAssetVersions(wf.nodes as any[], (t) => shellAgentDefs[t] || null, shellAgentDefs))
      .toEqual({ text: '', count: 0 })
  })
})
