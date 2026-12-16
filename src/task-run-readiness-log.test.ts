import { describe, expect, it } from 'vitest'
import { readinessLogLine, type ReadinessLike } from './task-run-readiness-log.ts'

function base(overrides: Partial<ReadinessLike> = {}): ReadinessLike {
  return {
    page: 'wq',
    known: false,
    runnable: null,
    ready: null,
    missingExecutors: [],
    blockedBy: [],
    error: '',
    ...overrides,
  }
}

describe('readinessLogLine · 预检失败文案', () => {
  it('HTTP 404 是后端有应答，不能说成后端没运行', () => {
    const line = readinessLogLine({
      ...base({ error: 'HTTP 404 Not Found @ /api/run/capabilities' }),
      status: 404,
    } as ReadinessLike & { status: number })

    expect(line).toContain('HTTP 404')
    expect(line).toMatch(/接口不存在|未实现|版本|升级/)
    expect(line).not.toContain('建议确认后端是否在运行')
  })

  it('连接失败才提示检查后端是否在运行', () => {
    const line = readinessLogLine(base({ error: 'Failed to fetch' }))

    expect(line).toContain('建议确认后端是否在运行')
  })
})
