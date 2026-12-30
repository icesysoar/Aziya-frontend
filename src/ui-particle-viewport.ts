/**
 * ui-particle-viewport.ts — 烟雾/火焰/轴体三轴视图描述（纯函数、确定性、无 DOM 副作用）。
 *
 * 消费 T3（core-particle-schema.ts）产出的 aziya.geo.v1 粒子载体与 T5
 * （core-field-solver.ts）的密度场状态，把求解结果映射为可渲染的结构化视图描述：
 *   - 会话轴（session）：point 层 session / sessionId / session_id 属性；
 *   - 工作区轴（workspace）：point 层 workspace / workspaceId / workspace_id / project 属性；
 *   - 时间轴（time/step）：密度场逐帧 step 序列（缺省时由 carrier 经 advect_density_frames 推导）。
 *
 * 口径边界：只产出轴刻度、归一化采样强度、热源标记与语义 token 名；不做物理级 3D
 * 流体/火焰实时模拟与 GPU 渲染，不写硬编码色值或私有 CSS token，不触碰 DOM、
 * 时钟与随机数；不改入参，同输入逐字节复现。
 */

import { isDataCarrier, type DataCarrier } from './core-data-carrier.ts'
import { advect_density_frames, sampleField, totalFieldMass, type DensityField, type DensityFieldOptions } from './core-field-solver.ts'
import { PARTICLE_EVENT_KINDS, type ParticleEventKind } from './core-particle-schema.ts'

export const SMOKE_FLAME_AXES_VERSION = 'smoke-flame-axes.v1'

export type AxesKey = 'session' | 'workspace' | 'time'
export type SmokeIntensityToken = 'smoke.none' | 'smoke.low' | 'smoke.mid' | 'smoke.high'
export type FlameIntensityToken = 'flame.none' | 'flame.warm' | 'flame.hot'
export type SourceToken = 'smoke' | 'flame'

export interface AxisTick {
  readonly value: string | number
  readonly label: string
  /** 归一化轴位置 (0, 1)，采用刻度桶中心，避免落在最边缘 */
  readonly position: number
}

export interface AxisDescriptor {
  readonly key: AxesKey
  readonly label: string
  readonly ticks: readonly AxisTick[]
}

export interface DensitySampleCell {
  readonly session: string
  readonly workspace: string
  readonly step: number
  readonly u: number
  readonly v: number
  readonly smokeDensity: number
  readonly flameDensity: number
  readonly smokeIntensity: number
  readonly flameIntensity: number
  readonly smokeToken: SmokeIntensityToken
  readonly flameToken: FlameIntensityToken
}

export interface AxisMarker {
  readonly session: string
  readonly workspace: string
  /** 吸附到的时间轴 step */
  readonly step: number
  /** 粒子自身携带的 step */
  readonly sourceStep: number
  readonly pointIndex: number
  readonly label: string
  readonly kind: ParticleEventKind | 'unknown'
  readonly weight: number
  readonly intensity: number
  readonly token: SourceToken
}

export interface SmokeFlameAxesView {
  readonly version: typeof SMOKE_FLAME_AXES_VERSION
  readonly axes: {
    readonly session: AxisDescriptor
    readonly workspace: AxisDescriptor
    readonly time: AxisDescriptor
  }
  readonly samples: readonly DensitySampleCell[]
  readonly markers: readonly AxisMarker[]
  readonly totals: {
    readonly smoke: number
    readonly flame: number
    readonly frames: number
    readonly points: number
  }
  /** 仅语义角色名，供渲染层自行映射到主题 token；不含任何色值 */
  readonly semanticTokens: {
    readonly smoke: 'smoke'
    readonly flame: 'flame'
    readonly sessionAxis: 'axis.session'
    readonly workspaceAxis: 'axis.workspace'
    readonly timeAxis: 'axis.time'
  }
}

export interface SmokeFlameAxesInput {
  /** aziya.geo.v1 粒子载体（point 层含 kind / step / P / Cd / weight 及会话、工作区属性） */
  readonly carrier?: DataCarrier | null
  /** T5 求解得到的逐帧密度场；缺省时由 carrier 经 advect_density_frames 推导 */
  readonly frames?: readonly DensityField[] | null
  /** 显式会话轴刻度；缺省从 point 属性推导 */
  readonly sessions?: readonly string[] | null
  /** 显式工作区轴刻度；缺省从 point 属性推导 */
  readonly workspaces?: readonly string[] | null
  /** 显式时间轴刻度标签，按顺序对齐 frames */
  readonly timeLabels?: readonly string[] | null
}

export interface SmokeFlameAxesOptions {
  /** 数值输出小数位，整数 0..6，默认 4 */
  readonly precision?: number
  /** 烟雾归一化上限；缺省取全部采样的最大值 */
  readonly smokeScale?: number
  /** 火焰归一化上限；缺省取全部采样的最大值 */
  readonly flameScale?: number
  /** frames 缺省推导时的时间步，默认 0.25 */
  readonly dt?: number
  /** frames 缺省推导时透传给 advect_density_frames 的求解选项 */
  readonly fieldOptions?: DensityFieldOptions
}

const DEFAULT_SESSION = 'session:default'
const DEFAULT_WORKSPACE = 'workspace:default'
const DEFAULT_DT = 0.25
const MAX_DERIVED_STEPS = 8
const MAX_GRID_SIDE = 256

const SESSION_KEYS = ['session', 'sessionId', 'session_id'] as const
const WORKSPACE_KEYS = ['workspace', 'workspaceId', 'workspace_id', 'project'] as const
const KIND_SET: ReadonlySet<string> = new Set(PARTICLE_EVENT_KINDS)

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}

function finiteNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function finiteInt(v: unknown): number | null {
  const n = finiteNumber(v)
  return n !== null && Number.isInteger(n) ? n : null
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

function roundN(v: number, precision: number): number {
  const f = 10 ** precision
  return Math.round(v * f) / f
}

function readLabel(rec: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const raw = rec[key]
    if (typeof raw === 'string' && raw.trim() !== '') return raw.trim()
    const n = finiteNumber(raw)
    if (n !== null) return String(n)
  }
  return null
}

function readStep(rec: Record<string, unknown>): number {
  const n = finiteInt(rec.step)
  return n !== null && n >= 0 ? n : 0
}

function readHeat(rec: Record<string, unknown>): number {
  const explicit = finiteNumber(rec.attention) ?? finiteNumber(rec.heat)
  if (explicit !== null && explicit >= 0) return clamp(explicit, 0, 1)
  const cd = rec.Cd
  if (Array.isArray(cd) && cd.length === 3) {
    const first = finiteNumber(cd[0])
    if (first !== null) return clamp(first, 0, 1)
  }
  return 1
}

function explicitHeat(rec: Record<string, unknown>): number | null {
  const explicit = finiteNumber(rec.attention) ?? finiteNumber(rec.heat)
  return explicit !== null && explicit >= 0 ? clamp(explicit, 0, 1) : null
}

function sortedPointIndices(carrier: DataCarrier): number[] {
  const table = carrier.levels.point
  if (!table) return []
  return Object.keys(table).map(Number).filter((n) => Number.isInteger(n) && n >= 0).sort((a, b) => a - b)
}

function validateFrames(frames: readonly DensityField[]): void {
  if (!Array.isArray(frames)) throw new Error('renderSmokeFlameAxes: frames 必须是数组')
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i]
    const w = finiteInt(f?.width)
    const h = finiteInt(f?.height)
    if (w === null || h === null || w <= 0 || h <= 0 || w > MAX_GRID_SIDE || h > MAX_GRID_SIDE) {
      throw new Error(`renderSmokeFlameAxes: frames[${i}] 网格尺寸非法`)
    }
    const size = w * h
    if (
      !Array.isArray(f.smoke) || !Array.isArray(f.flame) ||
      f.smoke.length !== size || f.flame.length !== size ||
      !f.smoke.every((v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0) ||
      !f.flame.every((v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0)
    ) {
      throw new Error(`renderSmokeFlameAxes: frames[${i}] 密度数组非法`)
    }
  }
}

function resolveOptions(options: SmokeFlameAxesOptions): {
  precision: number
  smokeScale: number | null
  flameScale: number | null
  dt: number
  fieldOptions: DensityFieldOptions
} {
  if (options === undefined) {
    return { precision: 4, smokeScale: null, flameScale: null, dt: DEFAULT_DT, fieldOptions: {} }
  }
  if (!isPlainObject(options)) throw new Error('renderSmokeFlameAxes: options 必须是普通对象')
  const precision = options.precision === undefined ? 4 : finiteInt(options.precision)
  if (precision === null || precision < 0 || precision > 6) {
    throw new Error('renderSmokeFlameAxes: options.precision 必须是 0..6 的整数')
  }
  const scale = (v: unknown, label: string): number | null => {
    if (v === undefined) return null
    const n = finiteNumber(v)
    if (n === null || n <= 0) throw new Error(`renderSmokeFlameAxes: options.${label} 必须是有限正数`)
    return n
  }
  const dt = options.dt === undefined ? DEFAULT_DT : finiteNumber(options.dt)
  if (dt === null || dt < 0) throw new Error('renderSmokeFlameAxes: options.dt 必须是有限非负数')
  const fieldOptions = options.fieldOptions === undefined ? {} : options.fieldOptions
  if (!isPlainObject(fieldOptions)) throw new Error('renderSmokeFlameAxes: options.fieldOptions 必须是普通对象')
  return {
    precision,
    smokeScale: scale(options.smokeScale, 'smokeScale'),
    flameScale: scale(options.flameScale, 'flameScale'),
    dt,
    fieldOptions,
  }
}

function resolveAxisValues(
  explicit: readonly string[] | null | undefined,
  collected: readonly string[],
  fallback: string,
  label: string,
): string[] {
  if (explicit !== undefined && explicit !== null) {
    if (!Array.isArray(explicit)) throw new Error(`renderSmokeFlameAxes: ${label} 必须是字符串数组`)
    if (!explicit.every((v) => typeof v === 'string')) {
      throw new Error(`renderSmokeFlameAxes: ${label} 必须是字符串数组`)
    }
    return [...new Set(explicit)].sort()
  }
  const values = [...new Set(collected)].sort()
  return values.length > 0 ? values : [fallback]
}

function makeAxis(key: AxesKey, label: string, values: readonly (string | number)[]): AxisDescriptor {
  const count = values.length
  return {
    key,
    label,
    ticks: values.map((value, i) => ({
      value,
      label: String(value),
      position: roundN((i + 0.5) / count, 6),
    })),
  }
}

function smokeToken(intensity: number): SmokeIntensityToken {
  if (intensity <= 0) return 'smoke.none'
  if (intensity < 1 / 3) return 'smoke.low'
  if (intensity < 2 / 3) return 'smoke.mid'
  return 'smoke.high'
}

function flameToken(intensity: number): FlameIntensityToken {
  if (intensity <= 0) return 'flame.none'
  if (intensity < 0.5) return 'flame.warm'
  return 'flame.hot'
}

/**
 * 把密度场与粒子属性映射到会话/工作区/时间三轴的可渲染视图描述。
 * 纯函数：不改入参、不读时钟/随机数、无 DOM 副作用，同输入逐字节复现。
 */
export function renderSmokeFlameAxes(
  input: SmokeFlameAxesInput,
  options: SmokeFlameAxesOptions = {},
): SmokeFlameAxesView {
  if (!isPlainObject(input)) throw new Error('renderSmokeFlameAxes: input 必须是普通对象')
  const src = input as SmokeFlameAxesInput
  const opts = resolveOptions(options)
  const carrier = src.carrier ?? null
  if (carrier !== null && !isDataCarrier(carrier)) {
    throw new Error('renderSmokeFlameAxes: 输入不是 aziya.geo.v1 载体')
  }
  if (src.sessions != null && (!Array.isArray(src.sessions) || !src.sessions.every((v) => typeof v === 'string'))) {
    throw new Error('renderSmokeFlameAxes: sessions 必须是字符串数组')
  }
  if (src.workspaces != null && (!Array.isArray(src.workspaces) || !src.workspaces.every((v) => typeof v === 'string'))) {
    throw new Error('renderSmokeFlameAxes: workspaces 必须是字符串数组')
  }
  if (src.timeLabels != null && (!Array.isArray(src.timeLabels) || !src.timeLabels.every((v) => typeof v === 'string'))) {
    throw new Error('renderSmokeFlameAxes: timeLabels 必须是字符串数组')
  }

  const indices = carrier ? sortedPointIndices(carrier) : []
  const pointRecords = indices.map((i) => ({ index: i, rec: carrier!.levels.point![i] }))
    .filter((entry): entry is { index: number; rec: Record<string, unknown> } => isPlainObject(entry.rec))

  let frames: readonly DensityField[]
  if (src.frames !== undefined && src.frames !== null) {
    validateFrames(src.frames)
    frames = src.frames
  } else if (carrier) {
    const steps = pointRecords.map((p) => readStep(p.rec))
    const maxSourceStep = steps.length > 0 ? Math.max(...steps) : 0
    const derivedSteps = Math.max(1, Math.min(MAX_DERIVED_STEPS, maxSourceStep + 1))
    frames = advect_density_frames(carrier, derivedSteps, opts.dt, opts.fieldOptions)
  } else {
    frames = advect_density_frames({ __carrier__: 'aziya.geo.v1', levels: {} }, 0, opts.dt, opts.fieldOptions)
  }

  const sessions = resolveAxisValues(
    src.sessions,
    pointRecords.map((p) => readLabel(p.rec, SESSION_KEYS) ?? DEFAULT_SESSION),
    DEFAULT_SESSION,
    'sessions',
  )
  const workspaces = resolveAxisValues(
    src.workspaces,
    pointRecords.map((p) => readLabel(p.rec, WORKSPACE_KEYS) ?? DEFAULT_WORKSPACE),
    DEFAULT_WORKSPACE,
    'workspaces',
  )
  const frameSteps = frames.map((f, i) => {
    const s = finiteInt((f as { step?: unknown }).step)
    return s !== null && s >= 0 ? s : i
  })
  const timeLabels = frameSteps.map((step, i) => {
    const explicit = src.timeLabels?.[i]
    return explicit !== undefined && explicit !== '' ? explicit : `step:${step}`
  })

  const axes = {
    session: makeAxis('session', '会话', sessions),
    workspace: makeAxis('workspace', '工作区', workspaces),
    time: {
      key: 'time' as const,
      label: '时间',
      ticks: frameSteps.map((step, i) => ({
        value: step,
        label: timeLabels[i],
        position: roundN((i + 0.5) / frameSteps.length, 6),
      })),
    },
  }

  const rawCells: Array<{
    session: string
    workspace: string
    step: number
    u: number
    v: number
    smoke: number
    flame: number
  }> = []
  let smokeMass = 0
  let flameMass = 0
  for (let ti = 0; ti < frames.length; ti++) {
    const frame = frames[ti]
    const mass = totalFieldMass(frame)
    smokeMass += mass.smoke
    flameMass += mass.flame
    for (let si = 0; si < sessions.length; si++) {
      const u = (si + 0.5) / sessions.length
      for (let wi = 0; wi < workspaces.length; wi++) {
        const v = (wi + 0.5) / workspaces.length
        const sampled = sampleField(frame, u, v)
        rawCells.push({
          session: sessions[si],
          workspace: workspaces[wi],
          step: frameSteps[ti],
          u: roundN(u, 6),
          v: roundN(v, 6),
          smoke: sampled.smoke,
          flame: sampled.flame,
        })
      }
    }
  }

  let maxSmoke = 0
  let maxFlame = 0
  for (const cell of rawCells) {
    if (cell.smoke > maxSmoke) maxSmoke = cell.smoke
    if (cell.flame > maxFlame) maxFlame = cell.flame
  }
  const smokeScale = opts.smokeScale ?? maxSmoke
  const flameScale = opts.flameScale ?? maxFlame
  const samples: DensitySampleCell[] = rawCells.map((cell) => {
    const smokeIntensity = smokeScale > 0 ? roundN(clamp(cell.smoke / smokeScale, 0, 1), opts.precision) : 0
    const flameIntensity = flameScale > 0 ? roundN(clamp(cell.flame / flameScale, 0, 1), opts.precision) : 0
    return {
      session: cell.session,
      workspace: cell.workspace,
      step: cell.step,
      u: cell.u,
      v: cell.v,
      smokeDensity: roundN(cell.smoke, opts.precision),
      flameDensity: roundN(cell.flame, opts.precision),
      smokeIntensity,
      flameIntensity,
      smokeToken: smokeToken(smokeIntensity),
      flameToken: flameToken(flameIntensity),
    }
  })

  const markers: AxisMarker[] = []
  for (const { index, rec } of pointRecords) {
    if (frameSteps.length === 0) continue
    const sourceStep = readStep(rec)
    let tickIndex = frameSteps.indexOf(sourceStep)
    if (tickIndex < 0) {
      let bestDist = Number.POSITIVE_INFINITY
      for (let i = 0; i < frameSteps.length; i++) {
        const dist = Math.abs(frameSteps[i] - sourceStep)
        if (dist < bestDist) {
          bestDist = dist
          tickIndex = i
        }
      }
    }
    const kindRaw = typeof rec.kind === 'string' ? rec.kind : ''
    const kind: ParticleEventKind | 'unknown' = KIND_SET.has(kindRaw)
      ? kindRaw as ParticleEventKind
      : 'unknown'
    const heat = explicitHeat(rec)
    const token: SourceToken = kind === 'input' || kind === 'tool' || (heat !== null && heat >= 0.5)
      ? 'flame'
      : 'smoke'
    const rawName = typeof rec.name === 'string' && rec.name.trim() !== ''
      ? rec.name.trim()
      : `${kind}:${index}`
    markers.push({
      session: readLabel(rec, SESSION_KEYS) ?? DEFAULT_SESSION,
      workspace: readLabel(rec, WORKSPACE_KEYS) ?? DEFAULT_WORKSPACE,
      step: frameSteps[tickIndex],
      sourceStep,
      pointIndex: index,
      label: rawName.slice(0, 48),
      kind,
      weight: roundN(Math.max(0, finiteNumber(rec.weight) ?? 1), opts.precision),
      intensity: roundN(readHeat(rec), opts.precision),
      token,
    })
  }

  return {
    version: SMOKE_FLAME_AXES_VERSION,
    axes,
    samples,
    markers,
    totals: {
      smoke: roundN(smokeMass, opts.precision),
      flame: roundN(flameMass, opts.precision),
      frames: frames.length,
      points: pointRecords.length,
    },
    semanticTokens: {
      smoke: 'smoke',
      flame: 'flame',
      sessionAxis: 'axis.session',
      workspaceAxis: 'axis.workspace',
      timeAxis: 'axis.time',
    },
  }
}
