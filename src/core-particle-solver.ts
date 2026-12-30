/**
 * core-particle-solver.ts — 粒子生命周期离散时间步求解器（纯函数、确定性、零副作用）。
 *
 * 消费 T3（core-particle-schema.ts）产出的 aziya.geo.v1 载体，point 层属性口径：
 *   age += dt；P += v * dt；weight 随 age 线性衰减；age >= life 时终止并移除该点。
 *
 * 明确可测语义（供 T5 密度场 / T7 executeGraph cook 链 / T10 Rust 等价实现共用）：
 *  - life 解析优先级：点级 life 属性（有限正数） > options.life > DEFAULT_PARTICLE_LIFE；
 *  - 剩余寿命比例 remain(a) = max(0, 1 - a / life)；
 *  - 权重按 age 线性衰减，且步进本身无状态：
 *      baseWeight = weight / remain(age)（remain(age) > 0 时），
 *      weight' = baseWeight * remain(age + dt) = weight * remain(age + dt) / remain(age)；
 *  - 终止判据：age + dt >= life（含恰好等于），此时该点从 point 层移除，
 *    经 blastPrimitive 同步拓扑/组表/类型元数据，detail.count 同步为存活点数；
 *  - 所有输入只读，返回全新深拷贝载体；不读时钟、不用随机数、不依赖键序。
 */

import {
  blastPrimitive,
  isDataCarrier,
  writeAttribute,
  type DataCarrier,
} from './core-data-carrier.ts'

export const PARTICLE_SOLVER_VERSION = 'particle-solver.v1'
/** 默认寿命（秒）；10 步 × dt=0.25 远未触达，保证默认步进下粒子存活 */
export const DEFAULT_PARTICLE_LIFE = 10

export interface ParticleStepOptions {
  /** 默认寿命（秒，必须有限且 > 0）；点级 life 属性优先 */
  life?: number
}

type Vec3 = [number, number, number]

const TYPE_META_KEY = '__attributeTypes__'
const GROUP_TABLE_KEY = '__groups__'

function finiteNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function vec3(v: unknown): Vec3 | null {
  if (!Array.isArray(v) || v.length !== 3) return null
  const nums = v.map(finiteNumber)
  return nums.every((n): n is number => n !== null) ? [nums[0], nums[1], nums[2]] : null
}

function cloneCarrierValue<T>(v: T): T {
  if (Array.isArray(v)) return v.map(cloneCarrierValue) as unknown as T
  if (v && typeof v === 'object') {
    const out = Object.create(Object.getPrototypeOf(v)) as Record<string, unknown>
    for (const [k, val] of Object.entries(v)) out[k] = cloneCarrierValue(val)
    for (const key of [TYPE_META_KEY, GROUP_TABLE_KEY]) {
      const meta = (v as Record<string, unknown>)[key]
      if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
        Object.defineProperty(out, key, {
          value: cloneCarrierValue(meta), enumerable: false, configurable: true, writable: true,
        })
      }
    }
    return out as T
  }
  return v
}

function sortedPointIndices(carrier: DataCarrier): number[] {
  const table = carrier.levels.point
  if (!table) return []
  return Object.keys(table).map(Number).filter((n) => Number.isInteger(n) && n >= 0).sort((a, b) => a - b)
}

function remainingFraction(age: number, life: number): number {
  return Math.max(0, 1 - age / life)
}

function validateOptions(options: ParticleStepOptions): ParticleStepOptions {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new Error('step_particles: options 必须是普通对象')
  }
  if (options.life !== undefined) {
    const life = finiteNumber(options.life)
    if (life === null || life <= 0) throw new Error('step_particles: options.life 必须是有限正数')
  }
  return options
}

function resolvePointLife(rec: Record<string, unknown>, defaultLife: number): number {
  const own = finiteNumber(rec.life)
  return own !== null && own > 0 ? own : defaultLife
}

function syncDetailCount(carrier: DataCarrier): void {
  const detail = carrier.levels.detail?.[0]
  if (detail && Object.prototype.hasOwnProperty.call(detail, 'count')) {
    writeAttribute(carrier, 'detail', 0, 'count', sortedPointIndices(carrier).length)
  }
}

/**
 * 单个离散时间步：age 递增、P += v*dt、weight 随 age 线性衰减、超寿命终止。
 * 纯函数：不改输入载体、不读时钟/随机数；返回独立新载体。
 */
export function step_particles(
  carrier: DataCarrier,
  dt: number,
  options: ParticleStepOptions = {},
): DataCarrier {
  if (!isDataCarrier(carrier)) throw new Error('step_particles: 输入不是 aziya.geo.v1 载体')
  const stepDt = finiteNumber(dt)
  if (stepDt === null || stepDt < 0) throw new Error('step_particles: dt 必须是有限非负数')
  const opts = validateOptions(options)
  const defaultLife = opts.life ?? DEFAULT_PARTICLE_LIFE

  const out = cloneCarrierValue(carrier)
  if (stepDt === 0) return out
  const indices = sortedPointIndices(out)
  if (indices.length === 0) return out

  const expired: number[] = []
  for (const index of indices) {
    const rec = out.levels.point![index]
    if (!rec || typeof rec !== 'object') continue
    const age = Math.max(0, finiteNumber(rec.age) ?? 0)
    const nextAge = age + stepDt
    const life = resolvePointLife(rec, defaultLife)
    if (nextAge >= life) {
      expired.push(index)
      continue
    }
    const weight = finiteNumber(rec.weight) ?? 1
    const before = remainingFraction(age, life)
    const baseWeight = before > 0 ? weight / before : weight
    const v = vec3(rec.v) ?? [0, 0, 0]
    const p = vec3(rec.P) ?? [0, 0, 0]
    rec.age = nextAge
    rec.P = [p[0] + v[0] * stepDt, p[1] + v[1] * stepDt, p[2] + v[2] * stepDt]
    rec.weight = baseWeight * remainingFraction(nextAge, life)
  }

  if (expired.length === 0) return out
  const compacted = blastPrimitive(out, { level: 'point', elements: expired })
  syncDetailCount(compacted)
  return compacted
}

/** 多步辅助：返回连续 steps 步后的终态载体（steps 必须是非负整数） */
export function step_particles_many(
  carrier: DataCarrier,
  steps: number,
  dt: number,
  options: ParticleStepOptions = {},
): DataCarrier {
  if (!Number.isInteger(steps) || steps < 0) throw new Error('step_particles_many: steps 必须是非负整数')
  let cur = step_particles(carrier, dt, options)
  for (let i = 1; i < steps; i++) cur = step_particles(cur, dt, options)
  return cur
}

/**
 * 多步辅助：返回逐帧序列 [初始克隆, 第 1 步, ..., 第 steps 步]，长度 steps + 1。
 * 供 T5 密度场随帧采样与确定性重放逐字节比对。
 */
export function step_particles_frames(
  carrier: DataCarrier,
  steps: number,
  dt: number,
  options: ParticleStepOptions = {},
): DataCarrier[] {
  if (!Number.isInteger(steps) || steps < 0) throw new Error('step_particles_frames: steps 必须是非负整数')
  const frames: DataCarrier[] = [step_particles(carrier, 0, options)]
  for (let i = 0; i < steps; i++) frames.push(step_particles(frames[i], dt, options))
  return frames
}
