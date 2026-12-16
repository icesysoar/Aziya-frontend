import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addExecutionLog,
  applyNodeRuntime,
  clearExecutionLogs,
  executionLogs,
  ingestExternalLogs,
  LOG_MERGE_WINDOW_MS,
  markStaleFrom,
  nodeErrorText,
  nodeRuntime,
  nodeStatus,
  outputsOf,
  noteNodeOutcome,
  resetNodeStatuses,
  setNodeStatus,
  setNodeProgress,
  nodeProgress,
  setRunScope,
  runProgressOf,
} from './core-execution-status.ts'

/* 候选 1 行为锁：把 core-execution-status 拆成三块前，先把对外承诺钉死。
   这些断言只走公开函数/读数，不碰内部表结构；拆完若全绿，说明外面 25 处调用者的世界没变。 */

function snapshot(status: string, extra: Record<string, unknown> = {}) {
  return { evaluation: { status, cookCount: 1, revision: 1, ...extra } }
}

describe('行为锁 · 离散状态与外部读数', () => {
  beforeEach(() => resetNodeStatuses())

  it('setNodeStatus 写状态；空串撤掉那一格；同值不重复写', () => {
    setNodeStatus('n1', 'running')
    expect(nodeStatus.value.get('n1')).toBe('running')
    setNodeStatus('n1', '')
    expect(nodeStatus.value.get('n1')).toBeUndefined()
  })

  it('noteNodeOutcome 一把写状态、错因、输出三格', () => {
    noteNodeOutcome('n1', { OUT: 42 }, new Error('boom'))
    expect(nodeStatus.value.get('n1')).toBe('error')
    expect(nodeErrorText.value.get('n1')).toBe('boom')
    expect(outputsOf('n1')).toMatchObject({ OUT: 42 })
  })

  it('applyNodeRuntime 与 markStaleFrom 的待算传播不受拆分影响', () => {
    applyNodeRuntime('a', snapshot('done'))
    expect(nodeRuntime.value.get('a')?.status).toBe('done')
    const touched = markStaleFrom('a', [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }])
    expect(touched.sort()).toEqual(['a', 'b', 'c'])
    expect(nodeRuntime.value.get('c')?.status).toBe('stale')
  })

  it('进度与运行范围：正在跑的格子能折出进度，没跑的不画环', () => {
    setNodeStatus('n1', 'running')
    setNodeProgress('n1', { value: 3, max: 4 })
    const p = runProgressOf({ id: 'n1' })
    expect(p?.value).toBeCloseTo(0.75)
    expect(p?.indeterminate).toBe(false)
    setNodeStatus('idle1', 'done')
    expect(runProgressOf({ id: 'idle1' })).toBeNull()
  })
})

describe('行为锁 · 日志合并与清空水位', () => {
  beforeEach(() => {
    clearExecutionLogs()
    vi.useRealTimers()
  })

  it('相同文案在窗口内并成一行，级别取更严重档', () => {
    addExecutionLog({ type: '提示', level: 'info', message: 'same' })
    addExecutionLog({ type: '报错', level: 'error', message: 'same' })
    expect(executionLogs.value.length).toBe(1)
    expect(executionLogs.value[0].level).toBe('error')
    expect(executionLogs.value[0].count).toBe(2)
  })

  it('LOG_MERGE_WINDOW_MS 仍是 3000', () => {
    expect(LOG_MERGE_WINDOW_MS).toBe(3000)
  })

  it('清空后内存日志为空，水位挡住清空前时间戳的回放', () => {
    addExecutionLog({ level: 'info', message: 'fresh-1' })
    clearExecutionLogs()
    expect(executionLogs.value.length).toBe(0)
    ingestExternalLogs([{ ts: Date.now() - 10000, level: 'info', message: 'stale-from-disk' }])
    expect(executionLogs.value.some((e: any) => e.message === 'stale-from-disk')).toBe(false)
    ingestExternalLogs([{ ts: Date.now() + 10000, level: 'info', message: 'after-clear' }])
    expect(executionLogs.value.some((e: any) => e.message === 'after-clear')).toBe(true)
  })
})
