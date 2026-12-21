// @vitest-environment jsdom
/**
 * node-chip-progress.test.ts — 运行环按 A 方案（单节点这一步 0→100%）显示，
 * 且运行时徽章不把图标挤离瓦片中心。
 * 2026-12-21 用户实拍：运行时图标左偏；环一直转看不到进度。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { nodeChip } from './node-chip.ts'
import { resetNodeStatuses, setNodeProgress, setNodeStatus } from './core-execution-status.ts'

const css = () => readFileSync(resolve(__dirname, 'node-alpha-node-layout-fix.css'), 'utf8')
const ringValueOf = (span: any) => {
  const svg = span.children.find((c: any) => c?.props?.class === 'an-chip__ring')
  return svg.children.find((c: any) => c?.props?.class === 'an-chip__ring-value')
}

describe('运行环：无真实读数时确定性走满，不再无限旋转', () => {
  it('不再用无限旋转动画 an-chip-ring-orbit', () => {
    expect(css()).not.toMatch(/an-chip-ring-orbit/)
  })
  it('改成从 0 走满、fill-mode forwards 停在满环', () => {
    expect(css()).toMatch(/@keyframes an-chip-ring-fill/)
    expect(css()).toMatch(/\.an-chip--sweep[\s\S]{0,320}an-chip-ring-fill[^;]*forwards/)
  })
  it('无真实读数时仍带 sweep 标记（走 fill 动画那一路）', () => {
    setNodeStatus('a', 'running')
    const span = nodeChip({ type: 'x', node: { id: 'a' } })
    expect(String(span.props?.class)).toContain('an-chip--sweep')
  })
})

describe('运行环：有真实读数时按真值画，不走动画', () => {
  beforeEach(() => resetNodeStatuses())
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
