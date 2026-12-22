// @vitest-environment jsdom
/**
 * node-time-progress.test.ts — 运行环按「真实执行时长」走，不再固定 1.1 秒。
 * 2026-12-21 用户追加：「环要按真实执行时长走，上报进度那处也一起改」。
 * 判据：开跑即有读数（不再 indeterminate）、读数随真实时间单调增长、
 * 有上次真实耗时作预测、完成补满、执行器显式上报优先。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { nodeChip } from './node-chip.ts'
import {
  applyNodeRuntime, nodeProgress, resetNodeStatuses,
  runProgressOf, setNodeProgress, setNodeStatus,
} from './core-execution-status.ts'

const css = () => readFileSync(resolve(__dirname, 'node-alpha-node-layout-fix.css'), 'utf8')

describe('运行环：按真实执行时长上报进度', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetNodeStatuses()
  })
  afterEach(() => {
    resetNodeStatuses()
    vi.useRealTimers()
  })

  it('开跑就有 0% 读数，不再是 indeterminate', () => {
    setNodeStatus('a', 'running')
    const p = runProgressOf({ id: 'a' })
    expect(p).not.toBeNull()
    expect(p!.indeterminate).toBe(false)
    expect(p!.value).toBe(0)
  })

  it('读数随真实经过时间单调增长', () => {
    setNodeStatus('a', 'running')
    const v0 = runProgressOf({ id: 'a' })!.value
    vi.advanceTimersByTime(400)
    const v1 = runProgressOf({ id: 'a' })!.value
    vi.advanceTimersByTime(400)
    const v2 = runProgressOf({ id: 'a' })!.value
    expect(v1).toBeGreaterThan(v0)
    expect(v2).toBeGreaterThan(v1)
  })

  it('有上次真实耗时作预测：跑到上次时长时接近满环', () => {
    applyNodeRuntime('a', { evaluation: { status: 'done', cookCount: 1, revision: 1, duration: 1000 } })
    setNodeStatus('a', 'running')
    vi.advanceTimersByTime(500)
    const v = runProgressOf({ id: 'a' })!.value
    expect(v).toBeGreaterThan(0.4)
    expect(v).toBeLessThan(0.6)
  })

  it('完成时补满 100%', () => {
    setNodeStatus('a', 'running')
    vi.advanceTimersByTime(300)
    setNodeStatus('a', 'done')
    const rec = nodeProgress.value.get('a')
    expect(rec?.value).toBe(100)
    expect(rec?.max).toBe(100)
  })

  it('执行器显式上报优先：时间驱动不再覆盖', () => {
    setNodeStatus('a', 'running')
    setNodeProgress('a', { value: 40, max: 100 })
    vi.advanceTimersByTime(1500)
    expect(nodeProgress.value.get('a')?.value).toBe(40)
  })

  it('显式上报停在 90% 就完成，也要收口成满环', () => {
    setNodeStatus('a', 'running')
    setNodeProgress('a', { value: 90, max: 100 })
    setNodeStatus('a', 'done')
    expect(nodeProgress.value.get('a')?.value).toBe(100)
  })

  it('取消/重置会停掉计时，不留幽灵进度', () => {
    setNodeStatus('a', 'running')
    vi.advanceTimersByTime(200)
    resetNodeStatuses()
    vi.advanceTimersByTime(2000)
    expect(nodeProgress.value.has('a')).toBe(false)
  })

  it('CSS 不再用固定 1.1 秒走满动画冒充真实进度', () => {
    expect(css()).not.toMatch(/an-chip-ring-fill\s+1\.1s/)
  })
})

describe('满环保持：到 100% 停一下再跳下一颗', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetNodeStatuses()
  })
  afterEach(() => {
    resetNodeStatuses()
    vi.useRealTimers()
  })

  it('跑完这一颗，环仍是满环读数（不再立刻消失）', () => {
    setNodeStatus('a', 'running')
    vi.advanceTimersByTime(300)
    setNodeStatus('a', 'done')
    const p = runProgressOf({ id: 'a' })
    expect(p).not.toBeNull()
    expect(p!.value).toBe(1)
    expect(p!.active).toBe(false)
  })

  it('保持 300ms 后环才撤', () => {
    setNodeStatus('a', 'running')
    setNodeStatus('a', 'done')
    expect(runProgressOf({ id: 'a' })).not.toBeNull()
    vi.advanceTimersByTime(300)
    expect(runProgressOf({ id: 'a' })).toBeNull()
  })

  it('保持期内芯片带 is-complete，画满环', () => {
    setNodeStatus('a', 'running')
    setNodeStatus('a', 'done')
    const span = nodeChip({ type: 'x', node: { id: 'a' } })
    expect(String(span.props?.class)).toContain('is-complete')
  })

  it('下一颗开跑立刻撤掉上一颗的满环', () => {
    setNodeStatus('a', 'running')
    setNodeStatus('a', 'done')
    setNodeStatus('a', 'running')
    const p = runProgressOf({ id: 'a' })
    expect(p!.active).toBe(true)
    expect(p!.value).toBe(0)
  })
})
