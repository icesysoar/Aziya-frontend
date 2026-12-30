// core-dop-solver 离散时间步粒子生命周期契约：age += dt、P += v*dt、寿命衰减、
// detail 节拍记账（dop.step / dop.time / count）、纯函数与确定性重放。
import { describe, expect, it } from 'vitest'
import { isDataCarrier, readAttribute, writeAttribute, type DataCarrier } from './core-data-carrier.ts'
import { events_to_carrier, PARTICLE_WORKFLOWS } from './core-particle-schema.ts'
import { DEFAULT_PARTICLE_LIFE, PARTICLE_SOLVER_VERSION } from './core-particle-solver.ts'
import { DOP_SOLVER_VERSION, stepDop, stepDopFrames, stepDopMany } from './core-dop-solver.ts'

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

function detailNum(carrier: DataCarrier, name: string): unknown {
  return readAttribute(carrier, 'detail', 0, name).value
}

describe('core-dop-solver 离散时间步契约', () => {
  it('暴露版本常量并与粒子求解器口径一致', () => {
    expect(DOP_SOLVER_VERSION).toBe('dop-solver.v1')
    expect(PARTICLE_SOLVER_VERSION).toBe('particle-solver.v1')
    expect(DEFAULT_PARTICLE_LIFE).toBeGreaterThan(0)
  })

  it('10 步后 age 严格等于 10 * dt，P 严格等于 P0 + v * 10 * dt，weight 按寿命线性衰减', () => {
    const initial = makeCarrier([{
      id: 1, age: 0, v: [2, -4, 0.5], Cd: [0.3, 0.4, 0.5],
      name: 'p1', P: [1, 2, 3], kind: 'message', workflow: 'chat', step: 0, ts: 0, weight: 1,
    }])
    const out = stepDopMany(initial, STEPS, DT)
    expect(isDataCarrier(out)).toBe(true)
    const p = pointOf(out, 0)
    expect(p.age).toBe(10 * DT)
    expect(p.P).toEqual([1 + 2 * 10 * DT, 2 + -4 * 10 * DT, 3 + 0.5 * 10 * DT])
    expect(p.weight).toBeCloseTo(1 - (10 * DT) / DEFAULT_PARTICLE_LIFE, 12)
    expect(p.v).toEqual([2, -4, 0.5])
    expect(p.id).toBe(1)
    expect(p.name).toBe('p1')
    expect(p.Cd).toEqual([0.3, 0.4, 0.5])
    expect(p.kind).toBe('message')
    expect(p.workflow).toBe('chat')
    expect(p.step).toBe(0)
    expect(p.ts).toBe(0)
    expect(detailNum(out, 'dop.step')).toBe(STEPS)
    expect(detailNum(out, 'dop.time')).toBe(10 * DT)
    expect(detailNum(out, 'dop.version')).toBe(DOP_SOLVER_VERSION)
    expect(detailNum(out, 'count')).toBe(1)
  })

  it('detail 节拍随单步递增，dt=0 仍推进节拍但不改点属性', () => {
    const initial = makeCarrier([{ id: 1, age: 1, v: [1, 0, 0], P: [0, 0, 0], weight: 1 }])
    const zero = stepDop(initial, 0)
    expect(detailNum(zero, 'dop.step')).toBe(1)
    expect(detailNum(zero, 'dop.time')).toBe(0)
    expect(pointOf(zero, 0).age).toBe(1)
    expect(pointOf(zero, 0).P).toEqual([0, 0, 0])
    const next = stepDop(zero, DT)
    expect(detailNum(next, 'dop.step')).toBe(2)
    expect(detailNum(next, 'dop.time')).toBe(DT)
    expect(pointOf(next, 0).age).toBe(1 + DT)
    expect(pointOf(next, 0).P).toEqual([DT, 0, 0])
  })

  it('纯函数：不改输入载体，返回全新深拷贝', () => {
    const initial = makeCarrier([
      { id: 1, age: 0, v: [1, 2, 3], P: [0, 0, 0], weight: 1 },
      { id: 2, age: 1, v: [0, -1, 0], P: [4, 5, 6], weight: 0.5 },
    ])
    const before = JSON.stringify(initial)
    const stepped = stepDop(initial, DT)
    expect(JSON.stringify(initial)).toBe(before)
    expect(stepped).not.toBe(initial)
    expect(stepped.levels.point).not.toBe(initial.levels.point)
    expect(stepped.levels.point?.[0]).not.toBe(initial.levels.point?.[0])
    expect(stepped.levels.detail).not.toBe(initial.levels.detail)
    const zero = stepDop(initial, 0)
    expect(zero).not.toBe(initial)
    expect(pointOf(zero, 0)).toEqual(pointOf(initial, 0))
    expect(pointOf(zero, 1)).toEqual(pointOf(initial, 1))
  })

  it('空载体与无 point 层载体可安全步进并记账', () => {
    const empty: DataCarrier = { __carrier__: 'aziya.geo.v1', levels: {} }
    const out = stepDopMany(empty, STEPS, DT)
    expect(out).not.toBe(empty)
    expect(out.levels.point).toBeUndefined()
    expect(detailNum(out, 'dop.step')).toBe(STEPS)
    expect(detailNum(out, 'dop.time')).toBe(10 * DT)
    expect(detailNum(out, 'count')).toBe(0)
    const detailOnly: DataCarrier = { __carrier__: 'aziya.geo.v1', levels: { detail: { 0: { schema: 'particle.v1' } } } }
    expect(detailNum(stepDop(detailOnly, DT), 'dop.step')).toBe(1)
    expect(JSON.stringify(detailOnly)).toBe(JSON.stringify({ __carrier__: 'aziya.geo.v1', levels: { detail: { 0: { schema: 'particle.v1' } } } }))
  })

  it('寿命衰减单调递减；age + dt >= life 时终止并同步 detail.count 与拓扑', () => {
    const life = 1
    const initial = makeCarrier([
      { id: 1, age: 0, v: [1, 0, 0], P: [0, 0, 0], weight: 1, life },
      { id: 2, age: 0, v: [0, 1, 0], P: [0, 0, 0], weight: 0.5, life: 2 },
    ])
    const weights: number[] = []
    let cur = initial
    for (let i = 0; i < 4; i++) {
      cur = stepDop(cur, DT, { life })
      expect(detailNum(cur, 'count')).toBe(Object.keys(cur.levels.point ?? {}).length)
      expect(detailNum(cur, 'dop.step')).toBe(i + 1)
      if (pointOf(cur, 0)?.id === 1) weights.push(pointOf(cur, 0).weight as number)
    }
    expect(weights).toHaveLength(3)
    for (let i = 1; i < weights.length; i++) expect(weights[i]).toBeLessThan(weights[i - 1])
    expect(weights[0]).toBeCloseTo(0.75, 12)
    expect(weights[2]).toBeCloseTo(0.25, 12)
    expect(Object.keys(cur.levels.point ?? {})).toEqual(['0'])
    expect(pointOf(cur, 0).id).toBe(2)
    expect(pointOf(cur, 0).age).toBe(1)
    expect(pointOf(cur, 0).weight).toBeCloseTo(0.25, 12)
    expect(detailNum(cur, 'count')).toBe(1)
    expect(cur.topology?.vertexPoint).toEqual({ 0: 0 })
  })

  it('确定性重放：同输入同步长序列逐字节相同，帧序列与循环单步等价', () => {
    const initial = events_to_carrier([
      { kind: 'message', content: 'a', ts: 1000 },
      { kind: 'tool', toolName: 'run', ts: 2000 },
      { kind: 'file', path: 'x.ts', ts: 3000 },
    ], { workflow: 'workbuddy', now: 4000 })
    const framesA = stepDopFrames(initial, STEPS, DT, { life: 30 })
    const framesB = stepDopFrames(initial, STEPS, DT, { life: 30 })
    expect(framesA).toHaveLength(STEPS + 1)
    expect(framesA.map((f) => JSON.stringify(f))).toEqual(framesB.map((f) => JSON.stringify(f)))
    let loop = initial
    for (let i = 0; i < STEPS; i++) loop = stepDop(loop, DT, { life: 30 })
    expect(JSON.stringify(loop)).toBe(JSON.stringify(framesA[STEPS]))
    expect(JSON.stringify(stepDopMany(initial, STEPS, DT, { life: 30 }))).toBe(JSON.stringify(loop))
    expect(framesA.map((f) => pointOf(f, 0).age)).toEqual(
      Array.from({ length: STEPS + 1 }, (_, i) => 3 + i * DT),
    )
    expect(framesA.map((f) => detailNum(f, 'dop.step'))).toEqual(
      Array.from({ length: STEPS + 1 }, (_, i) => i),
    )
  })

  it('六个工作流事件载体 10 步后 age 严格等于初始 age + 10 * dt', () => {
    for (const workflow of PARTICLE_WORKFLOWS) {
      const initial = events_to_carrier([
        { kind: 'session', name: 's', ts: 1000 },
        { kind: 'message', content: 'hi', ts: 2000 },
      ], { workflow, now: 3000 })
      const out = stepDopMany(initial, STEPS, DT, { life: 60 })
      for (let i = 0; i < 2; i++) {
        expect(pointOf(out, i).age).toBe((pointOf(initial, i).age as number) + 10 * DT)
        expect(readAttribute(out, 'point', i, 'id')).toEqual(readAttribute(initial, 'point', i, 'id'))
        expect(readAttribute(out, 'point', i, 'v')).toEqual(readAttribute(initial, 'point', i, 'v'))
      }
    }
  })

  it('非法 dt / steps / life / 载体抛错', () => {
    const c = makeCarrier([{ id: 1, age: 0, v: [0, 0, 0], P: [0, 0, 0], weight: 1 }])
    for (const dt of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => stepDop(c, dt)).toThrow()
    }
    expect(() => stepDop(c, DT, { life: 0 })).toThrow()
    expect(() => stepDopMany(c, -1, DT)).toThrow()
    expect(() => stepDopFrames(c, 1.5, DT)).toThrow()
    expect(() => stepDop({ __carrier__: 'nope', levels: {} } as unknown as DataCarrier, DT)).toThrow()
  })
})
