// @vitest-environment node
/**
 * core-execution-engine-rust-step.test.ts — executeGraph 注入 opts.stepSolver 的端到端验收（Issue #28 / T08）。
 *
 * 覆盖：
 *  1. createRustSolverBridge().stepDop 作为 opts.stepSolver 跑带 dt 的多节点载体 cook 链（多轮推进），
 *     与不传 opts.stepSolver 的默认 TS cook 对拍：dop.step / count / dop.time 一致，逐点 P/v/age/weight/Cd 误差 < 1e-9。
 *  2. 显式 opts.stepSolver 优先级高于默认 T7/S7 选择逻辑（覆盖 dop:true 与 dop:false，支持同步与异步返回），
 *     产出确为 stepSolver 返回值且整轮 cook 链只步进一次。
 *  3. 未传 stepSolver 时 opts.dop === false 分支仍按旧逻辑回落 step_particles。
 */
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  defs: {} as Record<string, unknown>,
  availability: {} as Record<string, unknown>,
  packageExecutors: {} as Record<string, unknown>,
}))

vi.mock('./node-registry.ts', () => ({
  getNodeDef: (type: string) => mocks.defs[type] ?? null,
  getAvailability: async (type: string) => mocks.availability[type] ?? { declared: false, available: true },
}))

vi.mock('./node-package-registry.ts', () => ({
  nodeRegistry: { getNodeExecutor: (type: string) => mocks.packageExecutors[type] ?? null },
}))

vi.mock('./node-executors.ts', () => ({
  NODE_EXECUTORS: {
    _passthrough: (inputs: Record<string, unknown>) => ({ OUTPUT: Object.values(inputs)[0] }),
  },
}))

vi.mock('./core-engine-network.ts', () => ({
  streamLlm: vi.fn(),
  abortOnError: (errors: unknown[], throwOnError?: boolean) => {
    if (throwOnError && errors.length) throw new Error('throwOnError')
  },
}))

vi.mock('../node-packages/llm/core/llm-error-data.ts', () => ({
  kindOfError: () => ({ errorKind: 'unknown' }),
}))

import { executeGraph } from './core-execution-engine.ts'
import {
  cloneCarrier,
  isDataCarrier,
  readAttribute,
  writeAttribute,
  type DataCarrier,
} from './core-data-carrier.ts'
import { step_particles } from './core-particle-solver.ts'
import { createRustSolverBridge, type RustSolverBridge } from './core-solver-step-bridge.ts'

const EPS = 1e-9

const CHAIN_NODES = [
  { id: 'src', type: 't08.src', position: { x: 0, y: 0 }, data: { nodeType: 't08.src', widgetValues: {} } },
  { id: 'cook1', type: 't08.cook1', position: { x: 1, y: 0 }, data: { nodeType: 't08.cook1', widgetValues: {} } },
  { id: 'cook2', type: 't08.cook2', position: { x: 2, y: 0 }, data: { nodeType: 't08.cook2', widgetValues: {} } },
]
const CHAIN_EDGES = [
  { id: 'src->cook1', source: 'src', target: 'cook1', sourceHandle: 'OUT', targetHandle: 'IN' },
  { id: 'cook1->cook2', source: 'cook1', target: 'cook2', sourceHandle: 'OUT', targetHandle: 'IN' },
]

function makeCarrier(points: readonly Record<string, unknown>[], initialStep = 0): DataCarrier {
  const carrier: DataCarrier = { __carrier__: 'aziya.geo.v1', levels: {} }
  for (let i = 0; i < points.length; i++) {
    for (const [k, v] of Object.entries(points[i])) writeAttribute(carrier, 'point', i, k, v)
  }
  writeAttribute(carrier, 'detail', 0, 'count', points.length)
  writeAttribute(carrier, 'detail', 0, 'dop.step', initialStep)
  writeAttribute(carrier, 'detail', 0, 'dop.time', 0)
  return carrier
}

function samplePoints(): Record<string, unknown>[] {
  return [
    { id: 101, age: 0, P: [0, 0, 0], v: [1.5, -0.5, 0.25], weight: 1, life: 0.24, Cd: [0.1, 0.2, 0.3] },
    { id: 102, age: 0.02, P: [1, 2, 3], v: [-2, 0.4, 1.1], weight: 0.8, life: 2.5, Cd: [0.9, 0.8, 0.7] },
    { id: 103, age: 0.05, P: [-1, 0.5, 2], v: [0.3, 2.2, -1.2], weight: 0.5, life: 0.47, Cd: [0.3, 0.6, 0.9] },
    { id: 104, age: 0, P: [3, -1, 0], v: [0, 0, 2], weight: 1.2, Cd: [0.5, 0.5, 0.5] },
    { id: 105, age: 0.1, P: [2, 2, 2], v: [1, 1, 1], weight: 0.6, life: 5, Cd: [0.2, 0.7, 0.4] },
    { id: 106, age: 0, P: [-2, -2, -2], v: [-0.7, 0.9, 0.4], weight: 0.95, life: 10, Cd: [1, 0.5, 0] },
  ]
}

function sortedIndices(c: DataCarrier): number[] {
  return Object.keys(c.levels.point ?? {}).map(Number).filter((n) => Number.isInteger(n)).sort((a, b) => a - b)
}

function scalarDiff(a: unknown, b: unknown): number {
  return typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b)
    ? Math.abs(a - b)
    : Number.POSITIVE_INFINITY
}

function vecDiff(a: unknown, b: unknown): number {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) return Number.POSITIVE_INFINITY
  let max = 0
  for (let i = 0; i < a.length; i++) {
    const x = Number(a[i])
    const y = Number(b[i])
    if (!Number.isFinite(x) || !Number.isFinite(y)) return Number.POSITIVE_INFINITY
    max = Math.max(max, Math.abs(x - y))
  }
  return max
}

function detailVal(c: DataCarrier, key: string): unknown {
  return readAttribute(c, 'detail', 0, key).value
}

/** 统计两载体的逐点不一致项数（不抛异常，保证统计口径完整）。 */
function countMismatches(tsOut: DataCarrier, rsOut: DataCarrier): { mismatchCount: number; maxPointErr: number } {
  let mismatchCount = 0
  let maxPointErr = 0
  const ti = sortedIndices(tsOut)
  const ri = sortedIndices(rsOut)
  if (ti.length !== ri.length || detailVal(tsOut, 'count') !== detailVal(rsOut, 'count')) {
    mismatchCount++
  }
  const n = Math.min(ti.length, ri.length)
  for (let k = 0; k < n; k++) {
    const a = tsOut.levels.point![ti[k]]
    const b = rsOut.levels.point![ri[k]]
    let pointBad = a.id !== b.id ? 1 : 0
    for (const f of ['age', 'weight'] as const) {
      const d = scalarDiff(a[f], b[f])
      if (Number.isFinite(d)) maxPointErr = Math.max(maxPointErr, d)
      if (!(d < EPS)) pointBad++
    }
    for (const f of ['P', 'v', 'Cd'] as const) {
      const d = vecDiff(a[f], b[f])
      if (Number.isFinite(d)) maxPointErr = Math.max(maxPointErr, d)
      if (!(d < EPS)) pointBad++
    }
    if (pointBad > 0) mismatchCount++
  }
  if (detailVal(tsOut, 'dop.step') !== detailVal(rsOut, 'dop.step')) mismatchCount++
  if (scalarDiff(detailVal(tsOut, 'dop.time'), detailVal(rsOut, 'dop.time')) >= EPS) mismatchCount++
  return { mismatchCount, maxPointErr }
}

/** 跑一轮 a→b→c 载体 cook 链：整轮共享 stepped 集合，链内只推进一步。 */
async function runChainRound(seedCarrier: DataCarrier, opts: Record<string, unknown> = {}) {
  const seen: unknown[] = []
  const keyChecks: string[][] = []
  const mkExec = (name: string) => async (inputs: Record<string, unknown>) => {
    seen.push(inputs.IN)
    keyChecks.push(Object.keys(inputs))
    return { OUT: inputs.IN }
  }
  const res = await executeGraph(CHAIN_NODES, CHAIN_EDGES, {
    ...opts,
    inputSeeds: { src: { IN: seedCarrier } },
    executors: {
      't08.src': mkExec('src'),
      't08.cook1': mkExec('cook1'),
      't08.cook2': mkExec('cook2'),
    },
  })
  expect(res.errors).toEqual([])
  return { out: res.results.get('cook2')?.OUT as DataCarrier, seen, keyChecks }
}

let passedCases = 0
const liveBridges: RustSolverBridge[] = []

afterEach(async () => {
  while (liveBridges.length > 0) {
    const b = liveBridges.pop()!
    try { await b.close() } catch { /* 兜底关闭 */ }
  }
})

afterAll(() => {
  console.log(`[T08] 新增 stepSolver 注入用例通过数: ${passedCases}`)
})

describe('executeGraph 注入 opts.stepSolver（T08）', () => {
  it('bridge.stepDop 注入 cook 链与不传 stepSolver 的默认 TS cook 对拍：8 轮推进 mismatchCount=0', async () => {
    const bridge = await createRustSolverBridge()
    liveBridges.push(bridge)
    try {
      const dt = 0.05
      const rounds = 8
      const initial = makeCarrier(samplePoints(), 0)
      let tsCur = initial
      let rsCur = initial
      let rustStepCalls = 0

      for (let r = 1; r <= rounds; r++) {
        const tsRound = await runChainRound(tsCur, { dt })
        const rsRound = await runChainRound(rsCur, {
          dt,
          stepSolver: (c: DataCarrier, stepDt: number) => {
            rustStepCalls++
            return bridge.stepDop(c, stepDt)
          },
        })
        tsCur = tsRound.out
        rsCur = rsRound.out
        expect(isDataCarrier(tsCur)).toBe(true)
        expect(isDataCarrier(rsCur)).toBe(true)
        // 每轮链内只推进一步，且三个节点拿到同一个已步进载体（无 Promise 泄漏）
        expect(tsRound.seen.length).toBe(3)
        expect(tsRound.seen[0]).toBe(tsRound.seen[1])
        expect(tsRound.seen[1]).toBe(tsRound.seen[2])
        expect(rsRound.seen[0]).toBe(rsRound.seen[1])
        expect(rsRound.seen[1]).toBe(rsRound.seen[2])
        expect(detailVal(rsCur, 'dop.step')).toBe(r)
      }

      expect(rustStepCalls).toBe(rounds)
      const { mismatchCount, maxPointErr } = countMismatches(tsCur, rsCur)
      expect(detailVal(rsCur, 'dop.step')).toBe(detailVal(tsCur, 'dop.step'))
      expect(detailVal(rsCur, 'count')).toBe(detailVal(tsCur, 'count'))
      expect(sortedIndices(rsCur).length).toBe(sortedIndices(tsCur).length)
      expect(sortedIndices(rsCur).length).toBeLessThan(samplePoints().length)
      expect(scalarDiff(detailVal(rsCur, 'dop.time'), detailVal(tsCur, 'dop.time'))).toBeLessThan(EPS)
      expect(maxPointErr).toBeLessThan(EPS)
      console.log(`[T08] Rust stepDop vs 默认 TS cook: rounds=${rounds}, dop.step=${String(detailVal(rsCur, 'dop.step'))}, count=${String(detailVal(rsCur, 'count'))}, 存活=${sortedIndices(rsCur).length}, maxPointErr=${maxPointErr}`)
      console.log(`mismatchCount=${mismatchCount}`)
      expect(mismatchCount).toBe(0)
      passedCases++
    } finally {
      await bridge.close()
    }
  }, 60_000)

  it('显式 opts.stepSolver 优先级高于默认选择逻辑：同步 spy 覆盖 dop:true，异步桥覆盖 dop:false', async () => {
    // 子场景 A：同步自定义 stepSolver 覆盖 dop:true（默认本会用 stepDop 写 dop.step）
    let syncCalls = 0
    let lastSyncOut: DataCarrier | null = null
    const customSyncStep = (c: DataCarrier, stepDt: number): DataCarrier => {
      syncCalls++
      const next = cloneCarrier(c)
      writeAttribute(next, 'detail', 0, 't08.customMark', `sync-${syncCalls}`)
      writeAttribute(next, 'detail', 0, 't08.customDt', stepDt)
      lastSyncOut = next
      return next
    }
    const cNoDop = makeCarrier(samplePoints(), 0)
    // 去掉 DOP 记账，确保若误走默认 stepDop 必写 dop.step 可被检出；dop:true 强制默认走 stepDop
    const plain = cloneCarrier(cNoDop)
    const detail0 = plain.levels.detail![0]
    delete detail0['dop.step']
    delete detail0['dop.time']

    const a = await runChainRound(plain, { dt: 0.25, dop: true, stepSolver: customSyncStep })
    expect(syncCalls).toBe(1)
    expect(lastSyncOut).not.toBeNull()
    expect(a.out).toBe(lastSyncOut)
    expect(a.seen[0]).toBe(lastSyncOut)
    expect(a.seen[2]).toBe(lastSyncOut)
    expect(detailVal(a.out, 't08.customMark')).toBe('sync-1')
    expect(detailVal(a.out, 't08.customDt')).toBe(0.25)
    expect(readAttribute(a.out, 'detail', 0, 'dop.step').foundAt).toBeNull()

    // 子场景 B：异步自定义 stepSolver 覆盖 dop:false，验证 await 后的返回值原样下传
    const bridge = await createRustSolverBridge()
    liveBridges.push(bridge)
    try {
      const cWithDop = makeCarrier(samplePoints(), 3)
      let asyncCalls = 0
      let lastAsyncOut: DataCarrier | null = null
      const customAsyncStep = (c: DataCarrier, stepDt: number): Promise<DataCarrier> => {
        asyncCalls++
        const p = Promise.resolve(bridge.stepParticles(c, stepDt))
        void p.then((v: DataCarrier) => { lastAsyncOut = v })
        return p
      }
      const b = await runChainRound(cWithDop, { dt: 0.2, dop: false, stepSolver: customAsyncStep })
      expect(asyncCalls).toBe(1)
      expect(lastAsyncOut).not.toBeNull()
      expect(b.out).toBe(lastAsyncOut)
      expect(b.seen[0]).toBe(lastAsyncOut)
      expect(b.seen[2]).toBe(lastAsyncOut)
      // stepParticles 不递增 dop.step（仍为 3），而 points 已推进 age
      expect(detailVal(b.out, 'dop.step')).toBe(3)
      const firstIdx = sortedIndices(b.out)[0]
      expect(Number(b.out.levels.point![firstIdx].age)).toBeCloseTo(Number(cWithDop.levels.point![0].age) + 0.2, 12)
      expect(b.keyChecks[0]).toEqual(['IN'])
      passedCases++
    } finally {
      await bridge.close()
    }
  }, 60_000)

  it('未传 stepSolver 时 opts.dop === false 分支仍按旧逻辑回落 step_particles', async () => {
    const c0 = makeCarrier(samplePoints(), 3)
    writeAttribute(c0, 'detail', 0, 'dop.time', 0.6)
    const before = JSON.stringify(c0)
    const dt = 0.25

    const fallback = await runChainRound(c0, { dt, dop: false })
    const expected = step_particles(c0, dt)
    expect(JSON.stringify(fallback.out)).toBe(JSON.stringify(expected))
    expect(detailVal(fallback.out, 'dop.step')).toBe(3)
    expect(detailVal(fallback.out, 'dop.time')).toBe(0.6)
    expect(fallback.seen[0]).toBe(fallback.out)
    expect(fallback.seen[2]).toBe(fallback.out)
    // 上游原载体不变
    expect(JSON.stringify(c0)).toBe(before)
    passedCases++
  }, 60_000)
})
