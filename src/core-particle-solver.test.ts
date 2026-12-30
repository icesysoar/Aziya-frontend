// 粒子生命周期步进器：age 递增、P += v*dt、weight 随 age 线性衰减、超寿命终止、确定性重放。
import { describe, expect, it } from 'vitest'
import { isDataCarrier, readAttribute, writeAttribute, type DataCarrier } from './core-data-carrier.ts'
import { events_to_carrier, PARTICLE_WORKFLOWS } from './core-particle-schema.ts'
import {
  DEFAULT_PARTICLE_LIFE,
  PARTICLE_SOLVER_VERSION,
  step_particles,
  step_particles_frames,
  step_particles_many,
} from './core-particle-solver.ts'

const DT = 0.25 // 二进制精确，10 步后 age === 10 * dt 可严格相等断言
const STEPS = 10

function makeCarrier(points: readonly Record<string, unknown>[]): DataCarrier {
  const carrier: DataCarrier = { __carrier__: 'aziya.geo.v1', levels: {} }
  const vertexPoint: Record<number, number> = {}
  for (let i = 0; i < points.length; i++) {
    for (const [k, v] of Object.entries(points[i])) writeAttribute(carrier, 'point', i, k, v)
    vertexPoint[i] = i
  }
  writeAttribute(carrier, 'detail', 0, 'schema', 'particle.v1')
  writeAttribute(carrier, 'detail', 0, 'count', points.length)
  carrier.topology = { vertexPoint }
  return carrier
}

function pointOf(carrier: DataCarrier, i: number): Record<string, unknown> {
  return carrier.levels.point?.[i] ?? {}
}

describe('core-particle-solver 生命周期步进契约', () => {
  it('暴露版本与默认寿命常量', () => {
    expect(PARTICLE_SOLVER_VERSION).toBe('particle-solver.v1')
    expect(DEFAULT_PARTICLE_LIFE).toBeGreaterThan(0)
  })

  it('10 步后 age 严格等于 10 * dt，P 严格等于 P0 + v * 10 * dt', () => {
    const initial = makeCarrier([{
      id: 1, age: 0, v: [2, -4, 0.5], Cd: [0.3, 0.4, 0.5],
      name: 'p1', P: [1, 2, 3], kind: 'message', workflow: 'chat', step: 0, ts: 0, weight: 1,
    }])
    const out = step_particles_many(initial, STEPS, DT)
    expect(isDataCarrier(out)).toBe(true)
    const p = pointOf(out, 0)
    expect(p.age).toBe(10 * DT)
    expect(p.P).toEqual([1 + 2 * 10 * DT, 2 + -4 * 10 * DT, 3 + 0.5 * 10 * DT])
    expect(p.v).toEqual([2, -4, 0.5])
    expect(p.id).toBe(1)
    expect(p.name).toBe('p1')
    expect(p.Cd).toEqual([0.3, 0.4, 0.5])
    expect(p.kind).toBe('message')
    expect(p.workflow).toBe('chat')
    expect(p.step).toBe(0)
    expect(p.ts).toBe(0)
    // 寿命衰减：weight = weight0 * (1 - age / life)
    expect(p.weight).toBeCloseTo(1 - (10 * DT) / DEFAULT_PARTICLE_LIFE, 12)
  })

  it('非二进制友好 dt 下 10 步 age 仍严格对应 10 * dt（合理精度）', () => {
    const dt = 0.1
    const initial = makeCarrier([{ id: 7, age: 0, v: [1, 0, 0], P: [0, 0, 0], weight: 1 }])
    const out = step_particles_many(initial, 10, dt)
    expect(pointOf(out, 0).age).toBeCloseTo(10 * dt, 12)
    const p = pointOf(out, 0).P as number[]
    expect(p).toHaveLength(3)
    expect(p[0]).toBeCloseTo(10 * dt, 12)
    expect(p[1]).toBe(0)
    expect(p[2]).toBe(0)
  })

  it('纯函数：不改输入载体，返回新载体；dt=0 产生深拷贝但不改任何数值', () => {
    const initial = makeCarrier([
      { id: 1, age: 0, v: [1, 2, 3], P: [0, 0, 0], weight: 1 },
      { id: 2, age: 1, v: [0, -1, 0], P: [4, 5, 6], weight: 0.5 },
    ])
    const before = JSON.stringify(initial)
    const stepped = step_particles(initial, DT)
    expect(JSON.stringify(initial)).toBe(before)
    expect(stepped).not.toBe(initial)
    expect(stepped.levels.point).not.toBe(initial.levels.point)
    const zero = step_particles(initial, 0)
    expect(zero).not.toBe(initial)
    expect(JSON.stringify(zero)).toBe(before)
  })

  it('空载体与无 point 层载体可安全步进', () => {
    const empty: DataCarrier = { __carrier__: 'aziya.geo.v1', levels: {} }
    const out = step_particles_many(empty, 10, DT)
    expect(out).not.toBe(empty)
    expect(JSON.stringify(out)).toBe(JSON.stringify(empty))
    const detailOnly: DataCarrier = { __carrier__: 'aziya.geo.v1', levels: { detail: { 0: { schema: 'particle.v1' } } } }
    expect(JSON.stringify(step_particles(detailOnly, DT))).toBe(JSON.stringify(detailOnly))
  })

  it('寿命衰减单调递减；age >= life 的粒子终止并从 point 层移除，detail.count 同步', () => {
    const life = 1
    const initial = makeCarrier([
      { id: 1, age: 0, v: [1, 0, 0], P: [0, 0, 0], weight: 1, life },
      { id: 2, age: 0, v: [0, 1, 0], P: [0, 0, 0], weight: 0.5, life: 2 },
    ])
    const weights: number[] = []
    let cur = initial
    for (let i = 0; i < 4; i++) {
      cur = step_particles(cur, DT, { life })
      expect(readAttribute(cur, 'detail', 0, 'count').value).toBe(Object.keys(cur.levels.point ?? {}).length)
      if (pointOf(cur, 0)?.id === 1) weights.push(pointOf(cur, 0).weight as number)
    }
    expect(weights.length).toBe(3) // 0.75 / 0.5 / 0.25，第 4 步 age=1 达到 life 时终止
    for (let i = 1; i < weights.length; i++) expect(weights[i]).toBeLessThan(weights[i - 1])
    expect(weights[0]).toBeCloseTo(0.75, 12)
    expect(weights[2]).toBeCloseTo(0.25, 12)
    // 剩余仅 id=2 的粒子，index 重排为 0，age=1 < life=2
    expect(Object.keys(cur.levels.point ?? {})).toEqual(['0'])
    expect(pointOf(cur, 0).id).toBe(2)
    expect(pointOf(cur, 0).age).toBe(1)
    expect(pointOf(cur, 0).weight).toBeCloseTo(0.25, 12)
    expect(readAttribute(cur, 'detail', 0, 'count').value).toBe(1)
    expect(cur.topology?.vertexPoint).toEqual({ 0: 0 })
  })

  it('确定性重放：同输入同步长序列逐字节相同，多步辅助等价于循环单步', () => {
    const initial = events_to_carrier([
      { kind: 'message', content: 'a', ts: 1000 },
      { kind: 'tool', toolName: 'run', ts: 2000 },
      { kind: 'file', path: 'x.ts', ts: 3000 },
    ], { workflow: 'workbuddy', now: 4000 })
    const framesA = step_particles_frames(initial, STEPS, DT, { life: 30 })
    const framesB = step_particles_frames(initial, STEPS, DT, { life: 30 })
    expect(framesA).toHaveLength(STEPS + 1)
    expect(framesA.map((f) => JSON.stringify(f))).toEqual(framesB.map((f) => JSON.stringify(f)))
    let loop = initial
    for (let i = 0; i < STEPS; i++) loop = step_particles(loop, DT, { life: 30 })
    expect(JSON.stringify(loop)).toBe(JSON.stringify(framesA[STEPS]))
    expect(JSON.stringify(step_particles_many(initial, STEPS, DT, { life: 30 }))).toBe(JSON.stringify(loop))
    // 逐帧 age 单调递增且严格等于 i * dt
    expect(framesA.map((f) => (pointOf(f, 0).age as number))).toEqual(
      Array.from({ length: STEPS + 1 }, (_, i) => (3 + i * DT)),
    )
  })

  it('1 万粒子量级可步进且结果确定', () => {
    const n = 10000
    const points: Record<string, unknown>[] = []
    for (let i = 0; i < n; i++) {
      points.push({
        id: i, age: i % 5, v: [1, 0, -0.5], P: [i, 0, 0],
        Cd: [0.2, 0.4, 0.6], name: `p-${i}`, kind: 'input', workflow: 'chat',
        step: 0, ts: 0, weight: 1,
      })
    }
    const initial = makeCarrier(points)
    const a = step_particles_many(initial, 3, DT, { life: 30 })
    const b = step_particles_many(initial, 3, DT, { life: 30 })
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    expect(Object.keys(a.levels.point ?? {})).toHaveLength(n)
    expect(pointOf(a, 9999).age).toBe(4 + 3 * DT)
    expect(pointOf(a, 9999).P).toEqual([9999 + 3 * DT, 0, -0.5 * 3 * DT])
  })

  it('六个工作流事件载体步进后保留不变属性并正确推进 age', () => {
    for (const workflow of PARTICLE_WORKFLOWS) {
      const initial = events_to_carrier([
        { kind: 'session', name: 's', ts: 1000 },
        { kind: 'message', content: 'hi', ts: 2000 },
      ], { workflow, now: 3000 })
      const out = step_particles_many(initial, STEPS, DT, { life: 60 })
      for (let i = 0; i < 2; i++) {
        expect(readAttribute(out, 'point', i, 'id')).toEqual(readAttribute(initial, 'point', i, 'id'))
        expect(readAttribute(out, 'point', i, 'Cd')).toEqual(readAttribute(initial, 'point', i, 'Cd'))
        expect(readAttribute(out, 'point', i, 'name')).toEqual(readAttribute(initial, 'point', i, 'name'))
        expect(readAttribute(out, 'point', i, 'v')).toEqual(readAttribute(initial, 'point', i, 'v'))
        expect(pointOf(out, i).age).toBeCloseTo((pointOf(initial, i).age as number) + 10 * DT, 12)
      }
    }
  })

  it('非法 dt / steps / life 抛错', () => {
    const c = makeCarrier([{ id: 1, age: 0, v: [0, 0, 0], P: [0, 0, 0], weight: 1 }])
    for (const dt of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => step_particles(c, dt)).toThrow()
    }
    expect(() => step_particles(c, DT, { life: 0 })).toThrow()
    expect(() => step_particles_many(c, -1, DT)).toThrow()
    expect(() => step_particles_frames(c, 1.5, DT)).toThrow()
    expect(() => step_particles({ __carrier__: 'nope', levels: {} } as unknown as DataCarrier, DT)).toThrow()
  })
})
