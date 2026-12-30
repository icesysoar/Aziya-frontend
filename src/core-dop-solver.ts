/**
 * core-dop-solver.ts — DOP（Discrete Orchestration Particle）离散时间步求解器。
 *
 * 直接读写 aziya.geo.v1 载体（point / detail 层），点生命周期复用
 * core-particle-solver.ts::step_particles（age += dt、P += v*dt、weight 按寿命线性衰减、
 * age + dt >= life 终止并经 blastPrimitive 同步拓扑/组表/类型元数据）。
 * 本层额外负责离散节拍记账：detail 层的 dop.step / dop.time / dop.version / count。
 *
 * 纯函数：所有输入只读，返回全新深拷贝载体；不读时钟、不用随机数、不依赖键序，
 * 同输入同参数必得逐字节相同输出（确定性重放）。
 */

import {
  isDataCarrier,
  readAttribute,
  writeAttribute,
  type DataCarrier,
} from './core-data-carrier.ts'
import { step_particles, type ParticleStepOptions } from './core-particle-solver.ts'

export const DOP_SOLVER_VERSION = 'dop-solver.v1'

/** DOP 步进选项：与粒子求解器同口径（点级 life 属性优先于 options.life） */
export type DopStepOptions = ParticleStepOptions

function finiteNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function validateOptions(options: DopStepOptions): void {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new Error('stepDop: options 必须是普通对象')
  }
  if (options.life !== undefined) {
    const life = finiteNumber(options.life)
    if (life === null || life <= 0) throw new Error('stepDop: options.life 必须是有限正数')
  }
}

function detailNumber(carrier: DataCarrier, name: string): number {
  const value = finiteNumber(readAttribute(carrier, 'detail', 0, name).value)
  return value ?? 0
}

/**
 * 单步推进：复用 step_particles 完成点生命周期，再以 readAttribute / writeAttribute
 * 直接读写 aziya.geo.v1 detail 层同步节拍与存活点数。
 * @param incrementStep 为 false 时只归一化记账、不推进节拍（用于帧序列第 0 帧）
 */
function advance(
  carrier: DataCarrier,
  dt: number,
  options: DopStepOptions,
  incrementStep: boolean,
): DataCarrier {
  const out = step_particles(carrier, dt, options)
  const nextStep = detailNumber(out, 'dop.step') + (incrementStep ? 1 : 0)
  const nextTime = detailNumber(out, 'dop.time') + dt
  writeAttribute(out, 'detail', 0, 'dop.step', nextStep)
  writeAttribute(out, 'detail', 0, 'dop.time', nextTime)
  writeAttribute(out, 'detail', 0, 'dop.version', DOP_SOLVER_VERSION)
  writeAttribute(out, 'detail', 0, 'count', Object.keys(out.levels.point ?? {}).length)
  return out
}

/** 单个离散时间步：age += dt、P += v*dt、寿命衰减/终止，并递增 dop.step、累加 dop.time */
export function stepDop(
  carrier: DataCarrier,
  dt: number,
  options: DopStepOptions = {},
): DataCarrier {
  if (!isDataCarrier(carrier)) throw new Error('stepDop: 输入不是 aziya.geo.v1 载体')
  const stepDt = finiteNumber(dt)
  if (stepDt === null || stepDt < 0) throw new Error('stepDop: dt 必须是有限非负数')
  validateOptions(options)
  return advance(carrier, stepDt, options, true)
}

/** 连续 steps 个离散时间步后的终态载体（steps 必须是非负整数） */
export function stepDopMany(
  carrier: DataCarrier,
  steps: number,
  dt: number,
  options: DopStepOptions = {},
): DataCarrier {
  if (!Number.isInteger(steps) || steps < 0) throw new Error('stepDopMany: steps 必须是非负整数')
  let cur = stepDop(carrier, dt, options)
  for (let i = 1; i < steps; i++) cur = stepDop(cur, dt, options)
  return cur
}

/** 逐帧序列 [归一化初始帧（dop.step=0）, 第 1 步, ..., 第 steps 步]，长度 steps + 1 */
export function stepDopFrames(
  carrier: DataCarrier,
  steps: number,
  dt: number,
  options: DopStepOptions = {},
): DataCarrier[] {
  if (!Number.isInteger(steps) || steps < 0) throw new Error('stepDopFrames: steps 必须是非负整数')
  if (!isDataCarrier(carrier)) throw new Error('stepDopFrames: 输入不是 aziya.geo.v1 载体')
  const stepDt = finiteNumber(dt)
  if (stepDt === null || stepDt < 0) throw new Error('stepDopFrames: dt 必须是有限非负数')
  validateOptions(options)
  const frames: DataCarrier[] = [advance(carrier, 0, options, false)]
  for (let i = 0; i < steps; i++) frames.push(stepDop(frames[i], stepDt, options))
  return frames
}
