// @vitest-environment jsdom
/**
 * node-chip-progress.test.ts — 运行环读数驱动、图标不左偏。
 * 2026-12-21 用户实拍：运行时图标左偏；环一直转看不到进度。
 * 2026-12-21 追加：环改为按真实执行时长走（见 node-time-progress.test.ts），
 * 固定时长动画退役，本文件断言随之换成新契约 —— 不是弱化，是换判据。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { nodeChip } from './node-chip.ts'
import { resetNodeStatuses, setNodeProgress, setNodeStatus } from './core-execution-status.ts'

const css = () => readFileSync(resolve(__dirname, 'node-alpha-node-layout-fix.css'), 'utf8')
const ringValueOf = (span: any) => {
  const svg = span.children.find((c: any) => c?.props?.class === 'an-chip__ring')
  return svg.children.find((c: any) => c?.props?.class === 'an-chip__ring-value')
}

describe('运行环：不再用固定时长动画冒充真实进度', () => {
  beforeEach(() => resetNodeStatuses())
  afterEach(() => resetNodeStatuses())
  it('不再用无限旋转动画 an-chip-ring-orbit', () => {
    expect(css()).not.toMatch(/an-chip-ring-orbit/)
  })
  it('固定 1.1 秒走满动画已退役', () => {
    expect(css()).not.toMatch(/an-chip-ring-fill/)
  })
  it('开跑即有读数，不再带 sweep 兜底标记', () => {
    setNodeStatus('a', 'running')
    const span = nodeChip({ type: 'x', node: { id: 'a' } })
    expect(String(span.props?.class)).not.toContain('an-chip--sweep')
  })
})

describe('运行环：有真实读数时按真值画，不走动画', () => {
  beforeEach(() => resetNodeStatuses())
  afterEach(() => resetNodeStatuses())
  it('节点上报 40% → dashoffset 按 0.4 算', () => {
    setNodeStatus('a', 'running')
    setNodeProgress('a', { value: 40, max: 100 })
    const span = nodeChip({ type: 'x', node: { id: 'a' } })
    expect(String(span.props?.class)).not.toContain('an-chip--sweep')
    const v = ringValueOf(span)
    expect(Number(v.props['stroke-dashoffset'])).toBeCloseTo(2 * Math.PI * 10.5 * 0.6, 1)
  })
})

describe('图标不左偏：运行时徽章脱离 flex 流', () => {
  it('徽章 absolute 定位，不占瓦片 flex 排布', () => {
    expect(css()).toMatch(/\.alpha-node__runtime-badge\s*\{[^}]*position:\s*absolute/)
  })
})
