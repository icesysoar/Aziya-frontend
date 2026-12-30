/**
 * core-field-solver.ts — 烟雾 / 火焰二维离散密度场（纯函数、确定性、零副作用）。
 *
 * 消费 T3（core-particle-schema.ts）与 T4（core-particle-solver.ts）的 aziya.geo.v1
 * point 粒子：上下文权重注入 smoke、注意力 / 输入热源注入 flame；随后用守恒型一阶
 * 迎风通量做质量重分配，边界封闭（外法向通量为 0），故 smoke / flame 总量只随
 * 源注入变化，平流本身不增不减。
 *
 * 口径边界：二维离散网格（row-major，y=0 为底行，向上为 +y），非物理级 3D 流体 /
 * Navier-Stokes，不含 GPU 渲染。导出 DensityField / DensityFieldState 与 sampleField
 * 供 T9 renderSmokeFlameAxes 消费。
 *
 * 数值性质：
 *  - 注入：双线性 splat 到 4 个邻近格，权重和恒为 1 ⇒ 注入质量精确等于源质量；
 *  - 平流：每条内部对面计算 upwind 通量，一格减多少另一格加多少，边界对面速度 0；
 *  - 稳定性：按 x/y 最大面速率之和自适应子步，保证每子步 CFL < 1 ⇒ 密度非负；
 *  - 确定性：点下标升序累加，不读时钟/随机数、不改入参，同输入逐字节复现。
 */

import { isDataCarrier, type DataCarrier } from './core-data-carrier.ts'

export const FIELD_SOLVER_VERSION = 'field-solver.v1'

export const DEFAULT_GRID_WIDTH = 16
export const DEFAULT_GRID_HEIGHT = 12
/** 世界坐标映射域（与 T3 默认 P 分布匹配） */
export const DEFAULT_FIELD_DOMAIN: readonly [number, number] = [-2, 2]

const MAX_GRID_SIDE = 256
const TARGET_SUBSTEP_CFL = 0.45
const MAX_VELOCITY = 100

/** 二维网格场：row-major，索引 = y * width + x，y=0 为底行 */
export interface DensityField {
  readonly width: number
  readonly height: number
  readonly smoke: readonly number[]
  readonly flame: readonly number[]
}

export interface DensityInjection {
  readonly smoke: number
  readonly flame: number
}

/** 带时间步与核账信息的可重放场状态（T9 渲染消费入口） */
export interface DensityFieldState extends DensityField {
  readonly step: number
  readonly dt: number
  readonly injected: DensityInjection
  readonly smokeTotal: number
  readonly flameTotal: number
}

export interface DensityFieldOptions {
  /** 网格宽（正整数，默认 16） */
  width?: number
  /** 网格高（正整数，默认 12） */
  height?: number
  /** 粒子坐标映射域 [min, max]，默认 [-2, 2] */
  domain?: readonly [number, number]
  /** 上一步场状态；缺省空场 */
  field?: DensityField | null
  /** 是否按 point 粒子注入源项，默认 true；设 false 可做纯平流守恒核验 */
  sources?: boolean
  /** smoke 注入增益，默认 1 */
  smokeGain?: number
  /** flame 注入增益，默认 1 */
  flameGain?: number
  /** 粒子速度场缩放，默认 1 */
  velocityScale?: number
  /** 恒定风场 [ux, uy]，默认 [0, 0] */
  wind?: readonly [number, number]
  /** 火焰浮力（向上抬升速率上限，默认 0.5） */
  buoyancy?: number
}

export interface DensityInjectionResult {
  readonly field: DensityFieldState
  readonly injected: DensityInjection
}

/** 各类事件对 smoke（上下文信息密度）与 flame（注意力 / 输入热源）的贡献系数 */
const SMOKE_KIND_FACTOR: Readonly<Record<string, number>> = {
  context: 1,
  session: 0.3,
  message: 0.25,
  file: 0.2,
  tool: 0.1,
  input: 0.1,
}
const FLAME_KIND_FACTOR: Readonly<Record<string, number>> = {
  input: 1,
  tool: 0.35,
  message: 0.15,
  context: 0.05,
  session: 0.05,
  file: 0.05,
}

interface ResolvedOptions {
  width: number
  height: number
  domain: readonly [number, number]
  field: DensityField | null
  sources: boolean
  smokeGain: number
  flameGain: number
  velocityScale: number
  wind: readonly [number, number]
  buoyancy: number
}

function finiteNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function vec3(v: unknown): [number, number, number] | null {
  if (!Array.isArray(v) || v.length !== 3) return null
  const nums = v.map(finiteNumber)
  return nums.every((n): n is number => n !== null) ? [nums[0], nums[1], nums[2]] : null
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

function requireSize(v: unknown, label: string): number {
  const n = finiteNumber(v)
  if (n === null || !Number.isInteger(n) || n <= 0 || n > MAX_GRID_SIDE) {
    throw new Error(`advect_density: ${label} 必须是 1..${MAX_GRID_SIDE} 的正整数`)
  }
  return n
}

function requireNonNegative(v: unknown, label: string, fallback: number): number {
  if (v === undefined) return fallback
  const n = finiteNumber(v)
  if (n === null || n < 0) throw new Error(`advect_density: ${label} 必须是有限非负数`)
  return n
}

function requirePair(v: unknown, label: string, fallback: readonly [number, number]): readonly [number, number] {
  if (v === undefined) return fallback
  if (!Array.isArray(v) || v.length !== 2) throw new Error(`advect_density: ${label} 必须是长度为 2 的数值对`)
  const a = finiteNumber(v[0])
  const b = finiteNumber(v[1])
  if (a === null || b === null) throw new Error(`advect_density: ${label} 必须是有限数值对`)
  return [a, b]
}

function validateField(field: DensityField | null | undefined, width: number, height: number): DensityField | null {
  if (field === undefined || field === null) return null
  if (!field || typeof field !== 'object' || field.width !== width || field.height !== height) {
    throw new Error('advect_density: field 网格尺寸与 options 不一致')
  }
  const size = width * height
  if (!Array.isArray(field.smoke) || !Array.isArray(field.flame) ||
      field.smoke.length !== size || field.flame.length !== size ||
      !field.smoke.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0) ||
      !field.flame.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)) {
    throw new Error('advect_density: field 数据必须是长度匹配的非负有限数组')
  }
  return field
}

function resolveOptions(options: DensityFieldOptions): ResolvedOptions {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new Error('advect_density: options 必须是普通对象')
  }
  const width = requireSize(options.width ?? DEFAULT_GRID_WIDTH, 'width')
  const height = requireSize(options.height ?? DEFAULT_GRID_HEIGHT, 'height')
  const domain = requirePair(options.domain, 'domain', DEFAULT_FIELD_DOMAIN)
  if (domain[1] <= domain[0]) throw new Error('advect_density: domain 必须满足 max > min')
  return {
    width,
    height,
    domain,
    field: validateField(options.field, width, height),
    sources: options.sources !== false,
    smokeGain: requireNonNegative(options.smokeGain, 'smokeGain', 1),
    flameGain: requireNonNegative(options.flameGain, 'flameGain', 1),
    velocityScale: requireNonNegative(options.velocityScale, 'velocityScale', 1),
    wind: requirePair(options.wind, 'wind', [0, 0]),
    buoyancy: requireNonNegative(options.buoyancy, 'buoyancy', 0.5),
  }
}

function sortedPointIndices(carrier: DataCarrier): number[] {
  const table = carrier.levels.point
  if (!table) return []
  return Object.keys(table).map(Number).filter((n) => Number.isInteger(n) && n >= 0).sort((a, b) => a - b)
}

/** 连续的网格坐标（沿着 size 方向），越界截断到格心范围内以便双线性 splat */
function toGridCoord(world: number, domain: readonly [number, number], size: number): number {
  const raw = ((world - domain[0]) / (domain[1] - domain[0])) * size
  return clamp(raw, 0, size - 1e-9)
}

/** 双线性权重：返回 4 个邻接格下标与权重（和为 1） */
function bilinearCells(gx: number, gy: number, width: number, height: number) {
  const x0 = Math.floor(gx)
  const y0 = Math.floor(gy)
  const x1 = Math.min(x0 + 1, width - 1)
  const y1 = Math.min(y0 + 1, height - 1)
  const fx = gx - x0
  const fy = gy - y0
  return [
    { index: y0 * width + x0, weight: (1 - fx) * (1 - fy) },
    { index: y0 * width + x1, weight: fx * (1 - fy) },
    { index: y1 * width + x0, weight: (1 - fx) * fy },
    { index: y1 * width + x1, weight: fx * fy },
  ] as const
}

function attentionHeat(rec: Record<string, unknown>, cd: [number, number, number] | null): number {
  const explicit = finiteNumber(rec.attention) ?? finiteNumber(rec.heat)
  if (explicit !== null && explicit >= 0) return explicit
  return cd ? clamp(cd[0], 0, 1) : 1
}

function makeState(
  smoke: readonly number[],
  flame: readonly number[],
  width: number,
  height: number,
  step: number,
  dt: number,
  injected: DensityInjection,
): DensityFieldState {
  let smokeTotal = 0
  let flameTotal = 0
  for (let i = 0; i < smoke.length; i++) {
    smokeTotal += smoke[i]
    flameTotal += flame[i]
  }
  return { width, height, smoke, flame, step, dt, injected, smokeTotal, flameTotal }
}

/** 创建全零密度场状态（辅助 T9 初始化与测试） */
export function createEmptyDensityField(
  width: number = DEFAULT_GRID_WIDTH,
  height: number = DEFAULT_GRID_HEIGHT,
): DensityFieldState {
  const w = requireSize(width, 'width')
  const h = requireSize(height, 'height')
  return makeState(
    Array<number>(w * h).fill(0),
    Array<number>(w * h).fill(0),
    w, h, 0, 0, { smoke: 0, flame: 0 },
  )
}

/** 场总量核账 */
export function totalFieldMass(field: DensityField): { smoke: number; flame: number } {
  let smoke = 0
  let flame = 0
  for (let i = 0; i < field.smoke.length; i++) {
    smoke += field.smoke[i]
    flame += field.flame[i]
  }
  return { smoke, flame }
}

/** 归一化坐标 (0..1, 0..1) 双线性采样，供 T9 渲染轴取值 */
export function sampleField(
  field: DensityField,
  x: number,
  y: number,
): { smoke: number; flame: number } {
  const gx = clamp(x, 0, 1) * (field.width - 1)
  const gy = clamp(y, 0, 1) * (field.height - 1)
  const cells = bilinearCells(gx, gy, field.width, field.height)
  let smoke = 0
  let flame = 0
  for (const c of cells) {
    smoke += c.weight * field.smoke[c.index]
    flame += c.weight * field.flame[c.index]
  }
  return { smoke, flame }
}

/**
 * 按 point 粒子注入源项：上下文权重 → smoke，注意力 / 输入热源 → flame。
 * 纯函数，返回一个全新的场状态，并给出注入质量明细。
 */
export function inject_density_sources(
  carrier: DataCarrier,
  field: DensityField | null = null,
  options: DensityFieldOptions = {},
): DensityInjectionResult {
  if (!isDataCarrier(carrier)) throw new Error('inject_density_sources: 输入不是 aziya.geo.v1 载体')
  const opts = resolveOptions(options)
  const size = opts.width * opts.height
  const smoke = field ? [...field.smoke] : Array<number>(size).fill(0)
  const flame = field ? [...field.flame] : Array<number>(size).fill(0)
  const indices = sortedPointIndices(carrier)
  let injectedSmoke = 0
  let injectedFlame = 0

  for (const index of indices) {
    const rec = carrier.levels.point![index]
    if (!rec || typeof rec !== 'object') continue
    const weight = finiteNumber(rec.weight) ?? 1
    if (weight <= 0) continue
    const p = vec3(rec.P) ?? [0, 0, 0]
    const cd = vec3(rec.Cd)
    const kind = typeof rec.kind === 'string' ? rec.kind : ''
    const gx = toGridCoord(p[0], opts.domain, opts.width)
    const gy = toGridCoord(p[1], opts.domain, opts.height)
    const cells = bilinearCells(gx, gy, opts.width, opts.height)

    const sMass = weight * (SMOKE_KIND_FACTOR[kind] ?? 0.1) * opts.smokeGain
    const fMass = weight * (FLAME_KIND_FACTOR[kind] ?? 0.05) * attentionHeat(rec, cd) * opts.flameGain
    injectedSmoke += sMass
    injectedFlame += fMass
    for (const c of cells) {
      smoke[c.index] += c.weight * sMass
      flame[c.index] += c.weight * fMass
    }
  }

  const prevStep = field && 'step' in field ? (finiteNumber((field as DensityFieldState).step) ?? 0) : 0
  const result = makeState(smoke, flame, opts.width, opts.height, prevStep, 0, {
    smoke: injectedSmoke,
    flame: injectedFlame,
  })
  // 速度场不作为公开字段导出，通过闭包内缓存计算（见 advect_density 的速度求解）
  return { field: result, injected: result.injected }
}

/** 计算逐格基础速度（粒子速度加权平均 + 恒定风场） */
function baseVelocity(
  carrier: DataCarrier,
  opts: ResolvedOptions,
  indices: number[],
): { ux: number[]; uy: number[] } {
  const size = opts.width * opts.height
  const vxSum = Array<number>(size).fill(0)
  const vySum = Array<number>(size).fill(0)
  const wSum = Array<number>(size).fill(0)
  for (const index of indices) {
    const rec = carrier.levels.point![index]
    if (!rec || typeof rec !== 'object') continue
    const weight = finiteNumber(rec.weight) ?? 1
    if (weight <= 0) continue
    const p = vec3(rec.P) ?? [0, 0, 0]
    const v = vec3(rec.v) ?? [0, 0, 0]
    const cells = bilinearCells(
      toGridCoord(p[0], opts.domain, opts.width),
      toGridCoord(p[1], opts.domain, opts.height),
      opts.width,
      opts.height,
    )
    for (const c of cells) {
      const wv = c.weight * weight
      vxSum[c.index] += wv * clamp(v[0], -MAX_VELOCITY, MAX_VELOCITY)
      vySum[c.index] += wv * clamp(v[1], -MAX_VELOCITY, MAX_VELOCITY)
      wSum[c.index] += wv
    }
  }
  const ux = Array<number>(size)
  const uy = Array<number>(size)
  const sx = clamp(opts.wind[0], -MAX_VELOCITY, MAX_VELOCITY)
  const sy = clamp(opts.wind[1], -MAX_VELOCITY, MAX_VELOCITY)
  for (let i = 0; i < size; i++) {
    ux[i] = sx + (wSum[i] > 0 ? opts.velocityScale * (vxSum[i] / wSum[i]) : 0)
    uy[i] = sy + (wSum[i] > 0 ? opts.velocityScale * (vySum[i] / wSum[i]) : 0)
  }
  return { ux, uy }
}

/**
 * 守恒型一阶迎风平流：每条内部面把通量从一格等量转移到邻格，
 * 边界外法向速度为 0；自适应子步确保 CFL < 1 ⇒ 密度非负。
 */
function advectUpwind(
  values: readonly number[],
  ux: readonly number[],
  uy: readonly number[],
  width: number,
  height: number,
  dt: number,
): number[] {
  let maxX = 0
  let maxY = 0
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width - 1; x++) {
      const rate = Math.abs((ux[row + x] + ux[row + x + 1]) * 0.5)
      if (rate > maxX) maxX = rate
    }
  }
  for (let y = 0; y < height - 1; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      const rate = Math.abs((uy[row + x] + uy[row + width + x]) * 0.5)
      if (rate > maxY) maxY = rate
    }
  }
  const substeps = Math.max(1, Math.ceil(((maxX + maxY) * dt) / TARGET_SUBSTEP_CFL))
  const subDt = dt / substeps
  let cur = [...values]
  for (let s = 0; s < substeps; s++) {
    const next = cur.slice()
    for (let y = 0; y < height; y++) {
      const row = y * width
      for (let x = 0; x < width - 1; x++) {
        const rate = (ux[row + x] + ux[row + x + 1]) * 0.5 * subDt
        if (rate === 0) continue
        const flux = rate > 0 ? rate * cur[row + x] : rate * cur[row + x + 1]
        next[row + x] -= flux
        next[row + x + 1] += flux
      }
    }
    for (let y = 0; y < height - 1; y++) {
      const row = y * width
      for (let x = 0; x < width; x++) {
        const rate = (uy[row + x] + uy[row + width + x]) * 0.5 * subDt
        if (rate === 0) continue
        const flux = rate > 0 ? rate * cur[row + x] : rate * cur[row + width + x]
        next[row + x] -= flux
        next[row + width + x] += flux
      }
    }
    cur = next
  }
  // 消除浮点尾差造成的极小负值；总量漂移远小于 1e-9
  for (let i = 0; i < cur.length; i++) {
    if (cur[i] < 0 || !Number.isFinite(cur[i])) cur[i] = 0
  }
  return cur
}

/**
 * 单个离散时间步：源注入 + 守恒型平流。
 * 纯函数：不读时钟/随机数，不改 carrier 与 options.field，返回全新 DensityFieldState。
 */
export function advect_density(
  carrier: DataCarrier,
  dt: number,
  options: DensityFieldOptions = {},
): DensityFieldState {
  if (!isDataCarrier(carrier)) throw new Error('advect_density: 输入不是 aziya.geo.v1 载体')
  const stepDt = finiteNumber(dt)
  if (stepDt === null || stepDt < 0) throw new Error('advect_density: dt 必须是有限非负数')
  const opts = resolveOptions(options)
  const size = opts.width * opts.height
  const indices = sortedPointIndices(carrier)

  const base = opts.field
    ? { smoke: [...opts.field.smoke], flame: [...opts.field.flame] }
    : { smoke: Array<number>(size).fill(0), flame: Array<number>(size).fill(0) }
  let injected: DensityInjection = { smoke: 0, flame: 0 }

  if (opts.sources && indices.length > 0) {
    const res = inject_density_sources(carrier, {
      width: opts.width, height: opts.height, smoke: base.smoke, flame: base.flame,
    }, options)
    base.smoke = [...res.field.smoke]
    base.flame = [...res.field.flame]
    injected = res.injected
  }

  if (stepDt === 0) {
    const prevStep = opts.field && 'step' in opts.field ? (finiteNumber((opts.field as DensityFieldState).step) ?? 0) : 0
    return makeState(base.smoke, base.flame, opts.width, opts.height, prevStep, 0, injected)
  }

  const { ux, uy } = baseVelocity(carrier, opts, indices)
  const flameUy = opts.buoyancy > 0
    ? uy.map((v, i) => v + opts.buoyancy * (base.flame[i] / (1 + base.flame[i])))
    : uy

  const smokeNext = advectUpwind(base.smoke, ux, uy, opts.width, opts.height, stepDt)
  const flameNext = advectUpwind(base.flame, ux, flameUy, opts.width, opts.height, stepDt)
  const prevStep = opts.field && 'step' in opts.field ? (finiteNumber((opts.field as DensityFieldState).step) ?? 0) : 0
  return makeState(smokeNext, flameNext, opts.width, opts.height, prevStep + 1, stepDt, injected)
}

/**
 * 多帧辅助：返回 [初始场, 第 1 步, ..., 第 steps 步]，长度 steps + 1。
 * 每步把上一步场作为 field 传入，供确定性重放逐字节比对与 T9 逐帧渲染。
 */
export function advect_density_frames(
  carrier: DataCarrier,
  steps: number,
  dt: number,
  options: DensityFieldOptions = {},
): DensityFieldState[] {
  if (!Number.isInteger(steps) || steps < 0) throw new Error('advect_density_frames: steps 必须是非负整数')
  const stepDt = finiteNumber(dt)
  if (stepDt === null || stepDt < 0) throw new Error('advect_density_frames: dt 必须是有限非负数')
  const opts = resolveOptions(options)
  const initial = opts.field
    ? makeState([...opts.field.smoke], [...opts.field.flame], opts.width, opts.height, 0, 0, { smoke: 0, flame: 0 })
    : createEmptyDensityField(opts.width, opts.height)
  const frames: DensityFieldState[] = [initial]
  for (let i = 0; i < steps; i++) {
    frames.push(advect_density(carrier, stepDt, { ...options, field: frames[i] }))
  }
  return frames
}

/**
 * camelCase 别名：与 advect_density 完全等价的纯加法入口。
 * 同样以上下文信息密度（smoke）与注意力 / 输入热源（flame）驱动场演化，
 * 复用守恒型一阶迎风平流与源注入核账，闭边界下平流不增不减质量。
 */
export function advectDensity(
  carrier: DataCarrier,
  dt: number,
  options: DensityFieldOptions = {},
): DensityFieldState {
  return advect_density(carrier, dt, options)
}
