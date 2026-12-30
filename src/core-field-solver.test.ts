// T5 烟雾/火焰密度场：守恒型一阶迎风平流、源注入、非负性与确定性重放。
import { describe, expect, it } from 'vitest'
import type { DataCarrier } from './core-data-carrier.ts'
import { events_to_carrier } from './core-particle-schema.ts'
import {
  FIELD_SOLVER_VERSION,
  advect_density,
  advect_density_frames,
  createEmptyDensityField,
  inject_density_sources,
  sampleField,
  totalFieldMass,
  type DensityField,
} from './core-field-solver.ts'

const EMPTY_CARRIER: DataCarrier = { __carrier__: 'aziya.geo.v1', levels: {} }
const DT = 0.25

function seeded(
  width: number,
  height: number,
  x: number,
  y: number,
  smoke: number,
  flame: number,
): DensityField {
  const s = Array<number>(width * height).fill(0)
  const f = Array<number>(width * height).fill(0)
  s[y * width + x] = smoke
  f[y * width + x] = flame
  return { width, height, smoke: s, flame: f }
}

function centroid(values: readonly number[], width: number, height: number): { x: number; y: number } {
  let sum = 0
  let sx = 0
  let sy = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = values[y * width + x]
      sum += v
      sx += v * (x + 0.5)
      sy += v * (y + 0.5)
    }
  }
  return { x: sx / sum, y: sy / sum }
}

describe('core-field-solver 烟雾/火焰密度场契约', () => {
  it('暴露版本号与网格辅助，空场全 0 且总量为 0', () => {
    expect(FIELD_SOLVER_VERSION).toBe('field-solver.v1')
    const empty = createEmptyDensityField(8, 6)
    expect(empty.width).toBe(8)
    expect(empty.height).toBe(6)
    expect(empty.smoke).toHaveLength(48)
    expect(empty.flame).toHaveLength(48)
    expect(totalFieldMass(empty)).toEqual({ smoke: 0, flame: 0 })
    expect(sampleField(empty, 0, 0)).toEqual({ smoke: 0, flame: 0 })
    expect(sampleField(empty, 1, 1)).toEqual({ smoke: 0, flame: 0 })
  })

  it('守恒型平流：闭边界下一阶迎风通量成对抵消，smoke/flame 总量误差 <= 0.01', () => {
    const initial = seeded(8, 8, 4, 4, 3.5, 2.25)
    const before = totalFieldMass(initial)
    const after = advect_density(EMPTY_CARRIER, DT, {
      width: 8,
      height: 8,
      field: initial,
      sources: false,
      wind: [1.2, 0.8],
      buoyancy: 1.5,
    })
    const totals = totalFieldMass(after)
    const smokeErr = Math.abs(totals.smoke - before.smoke)
    const flameErr = Math.abs(totals.flame - before.flame)
    // eslint-disable-next-line no-console
    console.log(`[core-field-solver] conservation smoke=${before.smoke}->${totals.smoke} err=${smokeErr}; flame=${before.flame}->${totals.flame} err=${flameErr}`)
    expect(Math.abs(totals.smoke - before.smoke) <= 0.01).toBe(true)
    expect(Math.abs(totals.flame - before.flame) <= 0.01).toBe(true)
    expect(smokeErr).toBeLessThan(1e-9)
    expect(flameErr).toBeLessThan(1e-9)
    expect(after.smoke.every((v) => v >= 0 && Number.isFinite(v))).toBe(true)
    expect(after.flame.every((v) => v >= 0 && Number.isFinite(v))).toBe(true)
  })

  it('风场向右驱动 smoke、浮力向上驱动 flame（质心方向正确）', () => {
    const initial = seeded(8, 8, 2, 2, 4, 4)
    const after = advect_density(EMPTY_CARRIER, 0.5, {
      width: 8,
      height: 8,
      field: initial,
      sources: false,
      wind: [1, 0],
      buoyancy: 2,
    })
    expect(centroid(after.smoke, 8, 8).x).toBeGreaterThan(centroid(initial.smoke, 8, 8).x)
    expect(centroid(after.flame, 8, 8).y).toBeGreaterThan(centroid(initial.flame, 8, 8).y)
  })

  it('边界闭合：向边界外吹的风不泄漏质量，多步后总量仍守恒', () => {
    const initial = seeded(6, 6, 0, 5, 2, 3)
    const before = totalFieldMass(initial)
    let cur = advect_density(EMPTY_CARRIER, DT, {
      width: 6, height: 6, field: initial, sources: false, wind: [-3, 3], buoyancy: 0,
    })
    for (let i = 0; i < 6; i++) {
      cur = advect_density(EMPTY_CARRIER, DT, {
        width: 6, height: 6, field: cur, sources: false, wind: [-3, 3], buoyancy: 0,
      })
    }
    const totals = totalFieldMass(cur)
    expect(Math.abs(totals.smoke - before.smoke)).toBeLessThan(1e-9)
    expect(Math.abs(totals.flame - before.flame)).toBeLessThan(1e-9)
    expect(cur.smoke.every((v) => v >= 0)).toBe(true)
    expect(cur.flame.every((v) => v >= 0)).toBe(true)
  })

  it('上下文权重注入 smoke、注意力/输入热源注入 flame，注入质量可核账', () => {
    const carrier = events_to_carrier([
      { kind: 'context', content: 'memory', weight: 2, P: [-1, 0, 0] },
      { kind: 'input', prompt: 'ignite', weight: 1.5, P: [1, 1, 0] },
    ], { workflow: 'workbuddy' })
    const field = createEmptyDensityField(8, 8)
    const injected = inject_density_sources(carrier, field, { width: 8, height: 8 })
    expect(injected.injected.smoke).toBeGreaterThan(0)
    expect(injected.injected.flame).toBeGreaterThan(0)
    expect(injected.field.smoke.reduce((a, b) => a + b, 0)).toBeCloseTo(injected.injected.smoke, 9)
    expect(injected.field.flame.reduce((a, b) => a + b, 0)).toBeCloseTo(injected.injected.flame, 9)

    const before = totalFieldMass(injected.field)
    const after = advect_density(carrier, DT, {
      width: 8, height: 8, field: injected.field, sources: false,
    })
    const totals = totalFieldMass(after)
    expect(Math.abs(totals.smoke - before.smoke) <= 0.01).toBe(true)
    expect(Math.abs(totals.flame - before.flame) <= 0.01).toBe(true)
    expect(Math.abs(totals.smoke - before.smoke)).toBeLessThan(1e-9)
    expect(Math.abs(totals.flame - before.flame)).toBeLessThan(1e-9)

    // context 主导 smoke，input 主导 flame
    const contextOnly = events_to_carrier([{ kind: 'context', content: 'm', weight: 2 }])
    const inputOnly = events_to_carrier([{ kind: 'input', prompt: 'p', weight: 2 }])
    const cSrc = inject_density_sources(contextOnly, undefined, { width: 8, height: 8 })
    const iSrc = inject_density_sources(inputOnly, undefined, { width: 8, height: 8 })
    expect(cSrc.injected.smoke).toBeGreaterThan(cSrc.injected.flame)
    expect(iSrc.injected.flame).toBeGreaterThan(iSrc.injected.smoke)
  })

  it('纯函数与确定性重放：不改入参，重复执行与多帧序列逐字节一致', () => {
    const carrier = events_to_carrier([
      { kind: 'context', content: 'c1', weight: 1.4, P: [-0.5, 0.2, 0] },
      { kind: 'input', prompt: 'p1', weight: 1.2, P: [0.3, -0.6, 0] },
      { kind: 'message', content: 'm1', weight: 0.8, P: [0.9, 0.4, 0] },
    ], { workflow: 'chat' })
    const initial = seeded(8, 8, 3, 3, 1, 0.5)
    const initialJson = JSON.stringify(initial)
    const carrierJson = JSON.stringify(carrier)
    const opts = { width: 8, height: 8, field: initial, wind: [0.6, 0.2] as const, buoyancy: 0.8 }
    const a = advect_density(carrier, DT, opts)
    const b = advect_density(carrier, DT, opts)
    expect(JSON.stringify(initial)).toBe(initialJson)
    expect(JSON.stringify(carrier)).toBe(carrierJson)
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    const framesA = advect_density_frames(carrier, 5, DT, opts)
    const framesB = advect_density_frames(carrier, 5, DT, opts)
    expect(framesA).toHaveLength(6)
    expect(framesA.map((f) => JSON.stringify(f))).toEqual(framesB.map((f) => JSON.stringify(f)))
    for (const frame of framesA) {
      expect(frame.smoke.every((v) => v >= 0 && Number.isFinite(v))).toBe(true)
      expect(frame.flame.every((v) => v >= 0 && Number.isFinite(v))).toBe(true)
    }
  })

  it('非法 dt / 网格尺寸 / 载体抛错', () => {
    for (const dt of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => advect_density(EMPTY_CARRIER, dt, { width: 8, height: 8 })).toThrow()
    }
    expect(() => advect_density(EMPTY_CARRIER, DT, { width: 0, height: 8 })).toThrow()
    expect(() => advect_density(EMPTY_CARRIER, DT, { width: 8, height: -1 })).toThrow()
    expect(() => advect_density({ __carrier__: 'nope', levels: {} } as unknown as DataCarrier, DT)).toThrow()
  })
})
