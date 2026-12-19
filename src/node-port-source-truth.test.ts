/**
 * 端口锚点真相源测试（2026-12-19，用户要求「Houdini 原版什么样我们就什么样」）
 * ============================================================================
 * Houdini 的 NodeShapes/*.json 里，每个形状把输入/输出锚点**逐个写死**：
 *   rect 11 个、squared 4 个、bone 8 个、circle 10 个……
 * 当节点实际端口数 N == 该形状锚点数 M 时，端口必须**正好落在 JSON 锚点上**，
 * 不能内缩、不能插值。这是「按原版」最硬的一条内在一致性判据：
 * 写死的锚点就是给满配端口用的，若满配时都对不上锚点，锚点数据就失去意义。
 *
 * 现状（before）：anchorForPort 用 (i+0.5)/N×(M-1) 拟合公式，N=M 时首尾内缩半格，
 * squared 首锚点差 0.1013（10% 板宽）、rect 差 0.0368 —— 本文件把这些错误断言成失败。
 * 修复（after）：N=M 恒等返回第 i 个锚点；N<M 取锚点的确定性子集（见实现注释）。
 */
import { describe, expect, it } from 'vitest'
import { anchorForPort, portAnchorsOf } from './node-port-anchors.ts'

const shapes = ['rect', 'squared', 'bone', 'circle', 'cigar', 'diamond', 'tilted', 'null', 'ensign'] as const

describe('端口锚点真相源：N=M 时端口必须落在 Houdini 写死的锚点上', () => {
  for (const shape of shapes) {
    for (const dir of ['input', 'output'] as const) {
      it(`${shape}.${dir} 满配端口 = 原版锚点（逐点 x/y/angle 一致）`, () => {
        const all = portAnchorsOf(shape, dir)
        const M = all.length
        for (let i = 0; i < M; i++) {
          const got = anchorForPort(shape, dir, i, M)!
          expect(got.x).toBeCloseTo(all[i].x, 6)
          expect(got.y).toBeCloseTo(all[i].y, 6)
          expect(got.angle).toBeCloseTo(all[i].angle, 6)
        }
      })
    }
  }

  it('squared 4 口必须正好是 0.095/0.365/0.635/0.9051（当前公式会内缩成 0.1963…）', () => {
    const xs = [0, 1, 2, 3].map((i) => anchorForPort('squared', 'input', i, 4)!.x)
    expect(xs).toEqual([0.095, 0.365, 0.635, 0.9051])
  })
})
