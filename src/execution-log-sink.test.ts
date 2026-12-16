import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addExecutionLog,
  clearExecutionLogs,
  executionLogs,
  setLogRelay,
  resetLogRelay,
} from './core-execution-status.ts'

/* 候选 1 的新 seam：跨窗广播走可注入的 relay。
   拆之前 _relayToOtherWindows 直接摸 window.electron.logCenter.append（测试碰不到）；
   注入后测试用一个假 sink 断言「写一条日志 = 广播一条」，不碰 window。 */

describe('日志出口可注入', () => {
  beforeEach(() => {
    clearExecutionLogs()
    resetLogRelay()
  })

  it('注入的 relay 在 addExecutionLog 时收到归一化后的条目', () => {
    const sink = vi.fn()
    setLogRelay(sink)
    addExecutionLog({ level: 'info', type: '节点', message: 'hello', nodeId: 'n1', page: 'page1' })
    expect(sink).toHaveBeenCalledTimes(1)
    const sent = sink.mock.calls[0][0]
    expect(sent).toMatchObject({ level: 'info', type: '节点', message: 'hello', nodeId: 'n1', page: 'page1' })
    expect(typeof sent._uid).toBe('string')
  })

  it('默认 relay 缺席时不影响本地日志：没注入也能正常写屏', () => {
    addExecutionLog({ level: 'info', message: 'local-only' })
    expect(executionLogs.value.some((e: any) => e.message === 'local-only')).toBe(true)
  })

  it('resetLogLogRelay 恢复默认：注入被清掉后不再调用假 sink', () => {
    const sink = vi.fn()
    setLogRelay(sink)
    resetLogRelay()
    addExecutionLog({ level: 'info', message: 'after-reset' })
    expect(sink).not.toHaveBeenCalled()
  })
})
