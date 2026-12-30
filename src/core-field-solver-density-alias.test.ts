// T5 纯加法别名：advectDensity 与既有 advect_density 行为等价，守恒且由上下文/注意力热源驱动。
import { describe, expect, it } from 'vitest'
import { writeAttribute, type DataCarrier } from './core-data-carrier.ts'
import { events_to_carrier } from './core-particle-schema.ts'
import {
  advectDensity,
  advect_density,
  inject_density_sources,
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

function contextHeatCarrier(attention: number): DataCarrier {
  const carrier = events_to_carrier([
    { kind: 'context', content: 'memory', weight: 2.4, P: [-1, 0.2, 0], Cd: [0.8, 0.4, 0.9] },
    { kind: 'input', prompt: 'ignite', weight: 1.6, P: [0.8, 0.6, 0], Cd: [0.9, 0.75, 0.25] },
  ], { workflow: 'workbuddy' })
  writeAttribute(carrier, 'point', 1, 'attention', attention)
  return carrier
}

describe('advectDensity 纯加法别名契约', () => {
  it('与 advect_density 在上下文信息密度与注意力热源驱动下逐字节等价', () => {
    const carrier = contextHeatCarrier(0.9)
    const initial = seeded(8, 8, 3, 3, 1.25, 0.75)
    const options = { width: 8, height: 8, field: initial, wind: [0.7, 0.3] as const, buoyancy: 1.2 }
    const carrierJson = JSON.stringify(carrier)
    const initialJson = JSON.stringify(initial)

    let alias = advectDensity(carrier, DT, options)
    let legacy = advect_density(carrier, DT, options)
    for (let i = 0; i < 5; i++) {
      expect(JSON.stringify(alias)).toBe(JSON.stringify(legacy))
      alias = advectDensity(carrier, DT, { ...options, field: alias })
      legacy = advect_density(carrier, DT, { ...options, field: legacy })
    }
    expect(JSON.stringify(alias)).toBe(JSON.stringify(legacy))
    expect(JSON.stringify(carrier)).toBe(carrierJson)
    expect(JSON.stringify(initial)).toBe(initialJson)
    expect(JSON.stringify(advectDensity(carrier, DT, options))).toBe(JSON.stringify(advect_density(carrier, DT, options)))
  })

  it('闭边界纯平流守恒：smoke/flame 总量误差 <= 0.01', () => {
    const initial = seeded(8, 8, 4, 4, 3.5, 2.25)
    const before = totalFieldMass(initial)
    let cur = advectDensity(EMPTY_CARRIER, DT, {
      width: 8, height: 8, field: initial, sources: false, wind: [-1.4, 1.1], buoyancy: 1.5,
    })
    for (let i = 0; i < 7; i++) {
      cur = advectDensity(EMPTY_CARRIER, DT, {
        width: 8, height: 8, field: cur, sources: false, wind: [-1.4, 1.1], buoyancy: 1.5,
      })
    }
    const totals = totalFieldMass(cur)
    const smokeErr = Math.abs(totals.smoke - before.smoke)
    const flameErr = Math.abs(totals.flame - before.flame)
    // eslint-disable-next-line no-console
    console.log(`[advectDensity] conservation smoke=${before.smoke}->${totals.smoke} err=${smokeErr}; flame=${before.flame}->${totals.flame} err=${flameErr}`)
    expect(smokeErr <= 0.01).toBe(true)
    expect(flameErr <= 0.01).toBe(true)
    expect(smokeErr).toBeLessThan(1e-9)
    expect(flameErr).toBeLessThan(1e-9)
    expect(cur.smoke.every((v) => v >= 0 && Number.isFinite(v))).toBe(true)
    expect(cur.flame.every((v) => v >= 0 && Number.isFinite(v))).toBe(true)
  })

  it('上下文权重注入 smoke、注意力热源注入 flame，质量增量可核账', () => {
    const initial = seeded(8, 8, 2, 2, 0.5, 0.5)
    const carrier = contextHeatCarrier(0.8)
    const opts = { width: 8, height: 8, field: initial, wind: [0.4, -0.2] as const, buoyancy: 0.6 }
    const injected = inject_density_sources(carrier, initial, opts)
    const after = advectDensity(carrier, DT, opts)
    const before = totalFieldMass(initial)
    const totals = totalFieldMass(after)
    expect(Math.abs((totals.smoke - before.smoke) - injected.injected.smoke) <= 0.01).toBe(true)
    expect(Math.abs((totals.flame - before.flame) - injected.injected.flame) <= 0.01).toBe(true)
    expect(after.injected).toEqual(injected.injected)

    const lowHeat = advectDensity(contextHeatCarrier(0.1), DT, opts)
    const highHeat = advectDensity(contextHeatCarrier(0.95), DT, opts)
    expect(lowHeat.injected.smoke).toBe(highHeat.injected.smoke)
    expect(highHeat.flameTotal).toBeGreaterThan(lowHeat.flameTotal)
  })

  it('非法 dt / 载体拒绝，行为与既有实现一致', () => {
    for (const dt of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => advectDensity(EMPTY_CARRIER, dt, { width: 8, height: 8 })).toThrow()
    }
    expect(() => advectDensity(EMPTY_CARRIER, DT, { width: 0, height: 8 })).toThrow()
    expect(() => advectDensity({ __carrier__: 'nope', levels: {} } as unknown as DataCarrier, DT)).toThrow()
  })
})
