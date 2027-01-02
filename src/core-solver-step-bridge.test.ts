// @vitest-environment node
/**
 * core-solver-step-bridge.test.ts — Rust sidecar 步进桥与 TS 求解器对拍测试（Issue #27 / T06）。
 *
 * 覆盖：
 *  1. 10 步 stepDop 对拍（全程存活 + 部分寿命终止混合），P/v/age/weight/Cd 误差 < 1e-9，
 *     dop.step 严格相等、dop.time 误差 < 1e-9，输出真实 mismatchCount。
 *  2. 不可变性：输入载体深快照不变，返回新对象。
 *  3. stepParticles 与 TS step_particles 对拍误差 < 1e-9。
 *  4. close() 幂等、close 后拒绝新 step、短 timeoutMs 超时 reject 不泄漏。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { isDataCarrier, readAttribute, writeAttribute, type DataCarrier } from './core-data-carrier.ts'
import { DOP_SOLVER_VERSION, stepDop } from './core-dop-solver.ts'
import { step_particles } from './core-particle-solver.ts'
import {
  createRustSolverBridge,
  ensureRustSidecarBinary,
  type SolverStepFn,
} from './core-solver-step-bridge.ts'

const EPS = 1e-9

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

function sortedIndices(c: DataCarrier): number[] {
  return Object.keys(c.levels.point ?? {}).map(Number).sort((a, b) => a - b)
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

function scalarDiff(a: unknown, b: unknown): number {
  return typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b)
    ? Math.abs(a - b)
    : Number.POSITIVE_INFINITY
}

function detailVal(c: DataCarrier, key: string): unknown {
  return readAttribute(c, 'detail', 0, key).value
}

/** 对比 TS 与桥输出，返回不一致点数（不抛异常，保证统计口径完整）。 */
function countPointMismatches(tsOut: DataCarrier, rustOut: DataCarrier, checkDopDetail: boolean, label: string): number {
  const ti = sortedIndices(tsOut)
  const ri = sortedIndices(rustOut)
  let mismatches = 0
  if (ti.length !== ri.length) {
    console.error(`[mismatch] ${label} 点数不同 ts=${ti.length} rust=${ri.length}`)
    mismatches += Math.abs(ti.length - ri.length) + 1
  }
  const n = Math.min(ti.length, ri.length)
  for (let k = 0; k < n; k++) {
    const a = tsOut.levels.point![ti[k]]
    const b = rustOut.levels.point![ri[k]]
    const bad: string[] = []
    if (a.id !== b.id) bad.push(`id(${String(a.id)}!=${String(b.id)})`)
    for (const f of ['age', 'weight'] as const) {
      const d = scalarDiff(a[f], b[f])
      if (!(d < EPS)) bad.push(`${f}(${String(a[f])} vs ${String(b[f])}, d=${d})`)
    }
    for (const f of ['P', 'v', 'Cd'] as const) {
      const d = vecDiff(a[f], b[f])
      if (!(d < EPS)) bad.push(`${f}(${JSON.stringify(a[f])} vs ${JSON.stringify(b[f])}, d=${d})`)
    }
    if (bad.length) {
      mismatches++
      console.error(`[mismatch] ${label} 点#${k}: ${bad.join('; ')}`)
    }
  }
  if (checkDopDetail) {
    const sA = detailVal(tsOut, 'dop.step')
    const sB = detailVal(rustOut, 'dop.step')
    const tA = detailVal(tsOut, 'dop.time')
    const tB = detailVal(rustOut, 'dop.time')
    const ver = detailVal(rustOut, 'dop.version')
    const cnt = detailVal(rustOut, 'count')
    if (sA !== sB || scalarDiff(tA, tB) >= EPS || ver !== DOP_SOLVER_VERSION || cnt !== ri.length) {
      mismatches++
      console.error(`[mismatch] ${label} detail 不一致:`, { sA, sB, tA, tB, ver, cnt })
    }
  }
  return mismatches
}

function samplePoints(): Record<string, unknown>[] {
  // 6 个粒子：混合点级 life 覆盖 / 缺省 life、不同 weight / Cd / v / P。
  // life=0.24 与 life=0.47 在 dt=0.05 的 10 步内部分终止，其余存活。
  return [
    { id: 101, age: 0, P: [0, 0, 0], v: [1.5, -0.5, 0.25], weight: 1, life: 0.24, Cd: [0.1, 0.2, 0.3] },
    { id: 102, age: 0.02, P: [1, 2, 3], v: [-2, 0.4, 1.1], weight: 0.8, life: 2.5, Cd: [0.9, 0.8, 0.7] },
    { id: 103, age: 0.05, P: [-1, 0.5, 2], v: [0.3, 2.2, -1.2], weight: 0.5, life: 0.47, Cd: [0.3, 0.6, 0.9] },
    { id: 104, age: 0, P: [3, -1, 0], v: [0, 0, 2], weight: 1.2, Cd: [0.5, 0.5, 0.5] }, // 无 life → 默认寿命 10
    { id: 105, age: 0.1, P: [2, 2, 2], v: [1, 1, 1], weight: 0.6, life: 5, Cd: [0.2, 0.7, 0.4] },
    { id: 106, age: 0, P: [-2, -2, -2], v: [-0.7, 0.9, 0.4], weight: 0.95, life: 10, Cd: [1, 0.5, 0] },
  ]
}

describe('core-solver-step-bridge（Rust sidecar 步进客户端桥）', () => {
  const cleanups: Array<() => Promise<void> | void> = []
  afterAll(async () => {
    for (const fn of cleanups.reverse()) {
      try { await fn() } catch { /* 清理兜底 */ }
    }
  })

  it('ensureRustSidecarBinary 返回可用的 sidecar 可执行文件', async () => {
    const bin = await ensureRustSidecarBinary()
    expect(fs.existsSync(bin)).toBe(true)
    expect(fs.statSync(bin).isFile()).toBe(true)
  }, 60_000)

  it('10 步 stepDop TS vs Rust 逐点对拍：存活与部分死亡场景 mismatchCount=0，且 detail 节拍一致', async () => {
    const bridge = await createRustSolverBridge()
    cleanups.push(() => bridge.close())
    try {
      let mismatchCount = 0
      for (const scenario of [
        { label: '混合部分死亡(dt=0.05)', dt: 0.05, initialStep: 0, points: samplePoints(), dies: true },
        { label: '混合部分死亡(dt=0.1,初始step=3)', dt: 0.1, initialStep: 3, points: samplePoints(), dies: true },
        {
          label: '全部存活(dt=0.1,长寿命)',
          dt: 0.1,
          initialStep: 0,
          points: samplePoints().map((p) => ({ ...p, life: 5 })),
          dies: false,
        },
      ]) {
        const { dt, initialStep, points, dies, label } = scenario
        const initial = makeCarrier(points, initialStep)
        const tsStart = JSON.stringify(initial)
        let tsCur = initial
        let rsCur: DataCarrier = initial
        for (let s = 1; s <= 10; s++) {
          tsCur = stepDop(tsCur, dt)
          const prevRs = rsCur
          rsCur = await bridge.stepDop(rsCur, dt)
          expect(rsCur).not.toBe(prevRs)
          expect(isDataCarrier(rsCur)).toBe(true)
          mismatchCount += countPointMismatches(tsCur, rsCur, true, `${label} step=${s}`)
          expect(detailVal(rsCur, 'dop.step')).toBe(detailVal(tsCur, 'dop.step'))
          expect(Math.abs((detailVal(rsCur, 'dop.time') as number) - (detailVal(tsCur, 'dop.time') as number))).toBeLessThan(EPS)
        }
        expect(JSON.stringify(initial)).toBe(tsStart)
        const finalCount = sortedIndices(rsCur).length
        if (dies) {
          expect(finalCount).toBeGreaterThan(0)
          expect(finalCount).toBeLessThan(points.length)
        } else {
          expect(finalCount).toBe(points.length)
        }
        console.log(`[T06] stepDop ${label} 10步后存活=${finalCount}/${points.length}, dop.step=${String(detailVal(rsCur, 'dop.step'))}`)
      }
      console.log(`mismatchCount=${mismatchCount}`)
      expect(mismatchCount).toBe(0)
    } finally {
      await bridge.close()
    }
  }, 60_000)

  it('不可变性：桥步进不修改传入 carrier，且 stepParticles 与 TS step_particles 误差 < 1e-9', async () => {
    const bridge = await createRustSolverBridge()
    cleanups.push(() => bridge.close())
    try {
      const initial = makeCarrier(samplePoints())
      const snapshot = structuredClone(initial)
      const jsonBefore = JSON.stringify(initial)
      const stepFn: SolverStepFn = bridge.stepParticles
      const out1 = await stepFn(initial, 0.05)
      expect(out1).not.toBe(initial)
      expect(out1.levels.point).not.toBe(initial.levels.point)
      expect(initial).toEqual(snapshot)
      expect(JSON.stringify(initial)).toBe(jsonBefore)

      let mismatchCount = 0
      let tsCur = initial
      let rsCur = initial
      for (let s = 1; s <= 10; s++) {
        tsCur = step_particles(tsCur, 0.05)
        rsCur = await bridge.stepParticles(rsCur, 0.05)
        mismatchCount += countPointMismatches(tsCur, rsCur, false, `stepParticles step=${s}`)
      }
      const cnt = detailVal(rsCur, 'count')
      expect(cnt).toBe(Object.keys(rsCur.levels.point ?? {}).length)
      expect(JSON.stringify(initial)).toBe(jsonBefore)
      console.log(`mismatchCount(stepParticles)=${mismatchCount}`)
      expect(mismatchCount).toBe(0)
    } finally {
      await bridge.close()
    }
  }, 60_000)

  it('close 幂等且 close 后拒绝新 step；子进程无响应时短 timeoutMs reject 并可正常 close', async () => {
    const bridge = await createRustSolverBridge()
    await bridge.close()
    await bridge.close() // 第二次 close 不报错
    await expect(bridge.stepDop(makeCarrier(samplePoints()), 0.05)).rejects.toThrow()
    await expect(bridge.stepParticles(makeCarrier(samplePoints()), 0.05)).rejects.toThrow()

    // 用 node 可执行副本充当“常驻但不回复协议”的假 sidecar（管道未 EOF 前 node 不产 stdout），稳定触发超时。
    const fakeDir = fs.mkdtempSync(path.join(os.tmpdir(), 't06-fake-sidecar-'))
    const fakeBin = path.join(fakeDir, process.platform === 'win32' ? 'fake-sidecar.exe' : 'fake-sidecar')
    fs.copyFileSync(process.execPath, fakeBin)
    if (process.platform !== 'win32') fs.chmodSync(fakeBin, 0o755)
    cleanups.push(() => fs.rmSync(fakeDir, { recursive: true, force: true }))

    const slowBridge = await createRustSolverBridge({ binaryPath: fakeBin, timeoutMs: 120 })
    cleanups.push(() => slowBridge.close())
    await expect(slowBridge.stepDop(makeCarrier(samplePoints()), 0.05)).rejects.toThrow(/超时|timeout/i)
    // 超时后该请求已从 pending 移除：close 无需等待悬挂请求即可快速完成
    await slowBridge.close()
    await slowBridge.close()
    await expect(slowBridge.stepParticles(makeCarrier(samplePoints()), 0.05)).rejects.toThrow()
  }, 30_000)
})
