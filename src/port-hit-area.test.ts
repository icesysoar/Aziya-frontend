import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { PORT, portHitInset, portHitDiameter } from './node-plate-tokens.ts'

describe('接口点半径与命中半径分离（Houdini GraphConnectorRadius vs GraphConnectorPickRadius）', () => {
  it('两个独立度量令牌：视觉直径 size 与命中直径 pickSize 分离，命中更大', () => {
    expect(PORT.size).toBe(9.9)
    expect(PORT.pickSize).toBeGreaterThan(PORT.size)
  })

  it('命中外扩 = (命中直径 - 视觉直径)/2，命中直径由令牌算', () => {
    // Houdini 0.045 / 0.15 ≈ 3.33×；按牌宽 110px 换算：视觉 2×0.045×110=9.9px，命中 2×0.15×110=33px
    expect(portHitDiameter()).toBe(33)
    expect(portHitInset()).toBeCloseTo(11.55, 6)
    expect(PORT.size + 2 * portHitInset()).toBeCloseTo(portHitDiameter(), 6)
  })

  it('CSS 用 --an-port-hit-size 令牌驱动命中外扩，且保留 R12 承重 pointer-events:none', () => {
    const css = fs.readFileSync(path.join(__dirname, 'node-alpha-node-layout-fix.css'), 'utf8')
    // 度量令牌存在且由函数口径对齐（9.9 + 2×11.55 = 33）
    expect(css).toContain('--an-port-hit-size: 33px')
    // ::before 命中区用该令牌算 inset，而非硬编码 4px
    expect(css).toMatch(/\.alpha-node__handle::before[\s\S]{0,300}--an-port-hit-size/)
    // R12 承重：外扩区不抢板体/连线指针事件，保持 none
    expect(css).toMatch(/\.alpha-node__handle::before[\s\S]{0,300}pointer-events:\s*none/)
  })
})
