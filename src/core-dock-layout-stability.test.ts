import { describe, expect, it, vi } from 'vitest'
import { createHostViewportCache } from './core-dock-layout-stability.ts'

describe('AppDock 宿主视口缓存（M4-c 呈现层性能）', () => {
  it('只读缓存：反复调用 read 不触发 DOM 测量器，仍返回上次观测尺寸', () => {
    const measure = vi.fn(() => ({ width: 1280, height: 800 }))
    const cache = createHostViewportCache(measure, () => ({ width: 1600, height: 900 }))
    cache.observe(1280, 800)
    expect(cache.hasMeasurement()).toBe(true)
    expect(measure).toHaveBeenCalledTimes(0)
    for (let i = 0; i < 50; i++) expect(cache.read()).toEqual({ width: 1280, height: 800 })
    expect(measure).toHaveBeenCalledTimes(0)
    cache.observe(0, 0)
    expect(cache.hasMeasurement()).toBe(false)
    expect(cache.read()).toEqual({ width: 1280, height: 800 })
  })

  it('未观测前回落窗口尺寸；观测后以观测值为准；零/非法尺寸不覆盖旧值', () => {
    const cache = createHostViewportCache(() => ({ width: 1280, height: 800 }), () => ({ width: 1600, height: 900 }))
    expect(cache.read()).toEqual({ width: 1600, height: 900 })
    cache.observe(1200, 700)
    expect(cache.read()).toEqual({ width: 1200, height: 700 })
    cache.observe(0, -1)
    cache.observe(NaN, 640)
    expect(cache.read()).toEqual({ width: 1200, height: 640 })
  })

  it('prime 只测量一次并把结果写入缓存（RO 首次回调前的冷启动兜底）', () => {
    const measure = vi.fn(() => ({ width: 1440, height: 810 }))
    const cache = createHostViewportCache(measure, () => ({ width: 1600, height: 900 }))
    cache.prime()
    expect(measure).toHaveBeenCalledTimes(1)
    expect(cache.read()).toEqual({ width: 1440, height: 810 })
    cache.prime()
    cache.read()
    expect(measure).toHaveBeenCalledTimes(2)
  })
})
