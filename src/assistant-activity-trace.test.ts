import { beforeEach, describe, expect, it } from 'vitest'
import {
  __resetAssistantActivityForTest,
  clearAssistantActivity,
  getAssistantActivity,
  listAssistantActivities,
  setAssistantActivity,
} from '../node-packages/agent/core/agent-assistant-activity.ts'
import {
  activityKindOf,
  activityTargetLabel,
  activityTitle,
  summarizePageActivities,
} from './agent-activity-labels.ts'

describe('操作位置提示：来源分类（后端状态单点）', () => {
  beforeEach(() => __resetAssistantActivityForTest())

  it('内部 Agent 带 agentId 执行整链：标成 agent，并保留可读名字', () => {
    setAssistantActivity({ phase: 'workflow', page: 'wq', actor: 'agent-1', agentName: '叶知秋' })
    const a = getAssistantActivity()
    expect(a.actorKind).toBe('agent')
    expect(a.agentName).toBe('叶知秋')
    expect(a.page).toBe('wq')
  })

  it('外部无身份执行：标成 external，不得混成接管或内部 Agent', () => {
    setAssistantActivity({ phase: 'workflow', page: 'wq', actor: 'machine' })
    const a = getAssistantActivity()
    expect(a.actorKind).toBe('external')
    expect(a.source).toBe('run')
  })

  it('接管者的工具调用：标成 takeover，并保留接管者/助手/工具', () => {
    setAssistantActivity({
      phase: 'node', page: 'wq', nodeId: 'n1', actor: 'agent-1',
      source: 'takeover', tone: 2, tool: 'read_file', controllerName: '接管者 B', agentName: '助手 A',
    })
    const a = getAssistantActivity()
    expect(a.actorKind).toBe('takeover')
    expect(a.controllerName).toBe('接管者 B')
    expect(a.agentName).toBe('助手 A')
    expect(a.tool).toBe('read_file')
  })

  it('机器面结束后清自己，不误清正在接管的记录；多人接管互不覆盖', () => {
    setAssistantActivity({ phase: 'workflow', page: 'wq', actor: 'machine' })
    setAssistantActivity({ phase: 'node', actor: 'agent-1', source: 'takeover', tool: 'read_file', controllerName: 'B' })
    setAssistantActivity({ phase: 'node', actor: 'agent-2', source: 'takeover', tool: 'write_file', controllerName: 'C' })
    clearAssistantActivity()
    const left = listAssistantActivities()
    expect(left.map((x) => x.controllerName).sort()).toEqual(['B', 'C'])
    expect(left.every((x) => x.actorKind === 'takeover')).toBe(true)
  })
})

describe('操作位置提示：界面文案（纯函数）', () => {
  const base = {
    active: true, page: null, nodeId: null, nodeType: null, actor: null, phase: 'workflow' as const,
    source: 'run' as const, tool: null, tone: null, controllerName: null, agentName: null,
    startedAt: '2026-12-17T00:00:00.000Z', updatedAt: '2026-12-17T00:00:01.000Z',
  }

  it('内部 Agent：标题显示来源、可读名字、工作流与当前节点', () => {
    const a = { ...base, actorKind: 'agent' as const, actor: 'agent-1', agentName: '叶知秋', page: 'wq', nodeType: 'wq/digging' }
    expect(activityKindOf(a)).toBe('agent')
    expect(activityTitle(a)).toBe('内部助手 叶知秋 正在操作 wq · 节点 wq/digging')
  })

  it('内部 Agent 没有档案名时退回 id，不显示空名', () => {
    const a = { ...base, actorKind: 'agent' as const, actor: 'agent-9', page: 'wq' }
    expect(activityTitle(a)).toBe('内部助手 agent-9 正在操作 wq')
  })

  it('外部 MCP 无身份：显示明确文案，不出现 machine 或接管字样', () => {
    const a = { ...base, actorKind: 'external' as const, actor: 'machine', page: 'wq' }
    const t = activityTitle(a)
    expect(t).toBe('外部 MCP 调用 正在操作 wq')
    expect(t).not.toContain('machine')
    expect(t).not.toContain('接管')
  })

  it('单节点调试：显示「单节点调试 · 类型」，不冒充某张工作流', () => {
    const a = { ...base, actorKind: 'agent' as const, actor: 'agent-1', agentName: '叶知秋', nodeType: 'wq/digging' }
    expect(activityTargetLabel(a)).toBe('单节点调试 · wq/digging')
    const t = activityTitle(a)
    expect(t).toContain('单节点调试 · wq/digging')
    expect(t).not.toContain('正在操作 null')
  })

  it('接管者：显示接管者、被接管助手与工具名，沿用既有色档', () => {
    const a = { ...base, actorKind: 'takeover' as const, source: 'takeover' as const, actor: 'agent-1', page: 'wq', controllerName: '接管者 B', agentName: '助手 A', tool: 'read_file', tone: 2 }
    expect(activityKindOf(a)).toBe('takeover')
    expect(activityTitle(a)).toBe('接管操作中：接管者 B → 助手 A · read_file')
  })

  it('旧后端未带 actorKind 时能正确回退分类', () => {
    expect(activityKindOf({ ...base, actor: 'agent-1' })).toBe('agent')
    expect(activityKindOf({ ...base, actor: 'machine' })).toBe('external')
    expect(activityKindOf({ ...base, source: 'takeover', actor: 'agent-1', controllerName: 'B' })).toBe('takeover')
  })

  it('同一页多人活动：不互相顶掉，标题带数量与全部明细', () => {
    const a1 = { ...base, actorKind: 'takeover' as const, source: 'takeover' as const, actor: 'a1', page: 'wq', controllerName: '接管者 B', agentName: '助手 A', tool: 'read_file', tone: 2 }
    const a2 = { ...base, actorKind: 'takeover' as const, source: 'takeover' as const, actor: 'a2', page: 'wq', controllerName: '接管者 C', agentName: '助手 D', tool: 'write_file', tone: 3 }
    const s = summarizePageActivities([a1, a2])
    expect(s?.count).toBe(2)
    expect(s?.tone).toBe(3)
    expect(s?.title).toContain('共 2 位进行中')
    expect(s?.title).toContain('接管者 B')
    expect(s?.title).toContain('接管者 C')
    expect(summarizePageActivities([])).toBeNull()
  })
})
