// @vitest-environment node
/**
 * node-status-transition-log.test.ts — T09 子项3：T07 遗留接线。
 * core-node-status.setNodeStatus（状态跃迁检测点）调用 core-execution-log.logStatusTransition：
 * 状态 A→B 产生一条「来源=状态」日志行；A→A 不产生；空目标态（撤掉那一格）不产生。
 * 日志层口径是固定八态（node-graph-status.ts 唯一判据）：内部状态 running/done/error
 * 经同一判据翻成 运行/完成/错误 后落行，严重级随目标态（错误→error 档）。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { clearExecutionLogs, executionLogs, resetNodeStatuses, setNodeStatus } from './core-execution-status.ts'

function statusLines(): any[] {
  return executionLogs.value.filter((l: any) => l.type === '状态')
}

describe('T09 · setNodeStatus 状态跃迁接线（logStatusTransition）', () => {
  beforeEach(() => {
    resetNodeStatuses()
    clearExecutionLogs()
  })

  it('1. A→B 产生一条「来源=状态」日志行，消息为 从→到（八态口径）', () => {
    setNodeStatus('n1', 'running')
    setNodeStatus('n1', 'done')
    const lines = statusLines()
    expect(lines).toHaveLength(2)
    expect(lines[0].source).toBe('状态')
    expect(lines[0].nodeId).toBe('n1')
    expect(lines[0].message).toBe('运行')
    expect(lines[1].message).toBe('运行→完成')
    expect(lines[1].nodeId).toBe('n1')
  })

  it('2. A→A 不产生（同值守卫挡在写口之前）', () => {
    setNodeStatus('n2', 'done')
    setNodeStatus('n2', 'done')
    setNodeStatus('n2', 'done')
    expect(statusLines()).toHaveLength(1)
  })

  it('3. 空目标态（撤掉那一格）不产生日志行', () => {
    setNodeStatus('n3', 'running')
    setNodeStatus('n3', '')
    expect(statusLines()).toHaveLength(1)
    expect(executionLogs.value.some((l: any) => l.nodeId === 'n3' && l.message === '')).toBe(false)
  })

  it('4. 错误目标态落 error 档（严重级随目标态，与 T07 口径一致）', () => {
    setNodeStatus('n4', 'error')
    const line = statusLines()[0]
    expect(line.message).toBe('错误')
    expect(line.severity).toBe('error')
    expect(line.level).toBe('error')
  })

  it('5. 重置后重喂同态仍算一次跃迁（reset 不走写口，重喂从空态起算）', () => {
    setNodeStatus('n5', 'running')
    resetNodeStatuses()
    setNodeStatus('n5', 'running')
    expect(statusLines()).toHaveLength(2)
  })

})
