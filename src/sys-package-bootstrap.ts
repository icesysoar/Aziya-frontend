/**
 * sys-package-bootstrap.ts —— S19：启动扫描上的 S13 自动迁移「可关闸门」。
 *
 * 为什么要有这一格：S13 已提供只读的 runAutoMigration（dry-run、旧包不动、产物路径分离），
 * 但「引擎存在」不等于「启动扫描接得上」。本模块只补一道闸门 + 一次幂等登记，不复制 S13 任何规则：
 *   · 默认关（enabled 缺省 false；可经 AZIYA_AUTO_MIGRATE=1/true 显式开启，也可显式 enabled:false 关死）；
 *   · 只在 AZIYA_DATA_ROOT + AZIYA_PRIVATE_ROOT **双隔离根齐备**时生效（禁止半隔离），绝不写入安装目录、
 *     默认用户数据根或 resources/app.asar，绝不自动重启、顶掉或改写 8201 装机实例（宪法 §1 加法条款）；
 *   · 恒 dry-run：S13 结果深度冻结、written=false、migrationCount=0，二次启动迁移次数 0；
 *   · 同一次启动对同一快照重复扫描不重复调用 S13；缺 S10 映射入参时显式跳过，绝不编造映射；
 *   · 模块求值期零写盘 / 零联网 / 零定时 / 零随机；入参只读。
 */
import fs from 'node:fs'
import path from 'node:path'
import { NODE_PACKAGES_ROOT, PROJECT_ROOT, rootsPairState } from './core-runtime-data.ts'
import type { AuthorManifestInput } from './author-metadata-schema.ts'
import {
  runAutoMigration,
  type AutoMigrationOptions,
  type AutoMigrationResult,
  type MigrationExclusion,
} from './pkg-migration-engine.ts'
import type { FieldMap } from './pkg-migration-map.ts'
import type { MigrationWorkflowSample } from './pkg-migration-carrier.ts'

/** 显式开启开关（默认关；只认 '1' / 'true'，不认随意非空串） */
export const AUTO_MIGRATE_ENV_FLAG = 'AZIYA_AUTO_MIGRATE'
/** 缺省生产数据根：任何隔离判定都不许把这一格当隔离盘 */
const PRODUCTION_DATA_ROOT = path.resolve(PROJECT_ROOT, 'data')

export interface MaybeAutoMigrateOptions {
  /** 显式开关：默认 false（关）；传 false 可覆盖 env 开关 */
  readonly enabled?: boolean
  /** 注入 env 仅供单测，缺省读 process.env */
  readonly env?: Readonly<Record<string, string | undefined>>
  /** v2 旧包根目录，默认 <cwd>/node-packages */
  readonly root?: string
  /** 迁移产物根目录，默认 <root>/../.migration-artifacts（与旧包分离） */
  readonly artifactRoot?: string
  /** 显式双隔离数据根（须与 privateRoot 同给）；缺省读 AZIYA_DATA_ROOT */
  readonly dataRoot?: string
  /** 显式双隔离隐私根（须与 dataRoot 同给）；缺省读 AZIYA_PRIVATE_ROOT */
  readonly privateRoot?: string
  /** 恒 true；显式 false 判红 */
  readonly dryRun?: boolean
  /** S10 作者极简清单；与 fieldMap 二选一必给，不给则跳过（不编造映射） */
  readonly manifests?: readonly AuthorManifestInput[]
  /** S10 已编译映射表；与 manifests 二选一必给 */
  readonly fieldMap?: FieldMap
  /** 排除口径，透传 S13 */
  readonly exclusions?: readonly MigrationExclusion[]
  /** 以下透传 S13（可选） */
  readonly samples?: readonly MigrationWorkflowSample[]
  readonly now?: number
  readonly dopSteps?: number
  readonly dopDt?: number
}

export interface AutoMigrateReport {
  readonly enabled: boolean
  readonly isolated: boolean
  readonly dryRun: true
  readonly written: false
  /** 本次是否真的调用了 S13 runAutoMigration */
  readonly ran: boolean
  /** 实际迁移（落盘）次数：S13 仅 dry-run，恒 0 */
  readonly migrationCount: number
  /** 本进程累计 S13 调用次数（同启动重复扫描不增） */
  readonly invocationCount: number
  /** 跳过/未触发的具体理由；'' 表示已触发 */
  readonly reason: string
  readonly result: AutoMigrationResult | null
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) {
      if (child && typeof child === 'object') deepFreeze(child)
    }
    Object.freeze(value)
  }
  return value
}

/** 目标是否等于或位于 base 之内（以 path.relative 判，不用 startsWith） */
function underOrEqual(base: string, target: string): boolean {
  const rel = path.relative(path.resolve(base), path.resolve(target))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function truthyFlag(raw: string | undefined): boolean {
  const v = String(raw ?? '').trim().toLowerCase()
  return v === '1' || v === 'true'
}

/** 只读快照键：同启动内包根内容不变则复用上一次 S13 结果，不重复调用 */
function snapshotKey(root: string): string {
  try {
    const entries = fs.readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort()
    const parts = entries.map((name) => {
      const manifest = path.join(root, name, 'package.json')
      try {
        const st = fs.statSync(manifest)
        return `${name}:${st.size}:${st.mtimeMs}`
      } catch { return `${name}:none` }
    })
    return parts.join('|')
  } catch { return '' }
}

let lastScan: { key: string; report: AutoMigrateReport } | null = null
let totalS13Calls = 0

function skipReport(
  enabled: boolean,
  isolated: boolean,
  reason: string,
): AutoMigrateReport {
  return deepFreeze({
    enabled,
    isolated,
    dryRun: true as const,
    written: false as const,
    ran: false,
    migrationCount: 0,
    invocationCount: totalS13Calls,
    reason,
    result: null,
  }) as AutoMigrateReport
}

/**
 * 启动扫描触发 S13 自动迁移的可关闸门：默认关、仅显式开启且双隔离根齐备时 dry-run 触发。
 * 永不写盘、永不联网、永不重启，绝不改 8201 装机实例或默认用户数据根。
 */
export function maybeAutoMigrate(options: MaybeAutoMigrateOptions = {}): AutoMigrateReport {
  if (options.dryRun === false) {
    throw new Error('maybeAutoMigrate: 只允许 dry-run=true；显式 dryRun=false 判红')
  }
  const env = options.env ?? (typeof process !== 'undefined' ? process.env : {})
  const enabled = options.enabled === false
    ? false
    : (options.enabled === true || truthyFlag(env[AUTO_MIGRATE_ENV_FLAG]))
  if (!enabled) {
    return skipReport(false, false, '默认关闭：未显式开启 S19 自动迁移（enabled / AZIYA_AUTO_MIGRATE）')
  }

  const dataRootRaw = options.dataRoot ?? env.AZIYA_DATA_ROOT ?? ''
  const privateRootRaw = options.privateRoot ?? env.AZIYA_PRIVATE_ROOT ?? ''
  const pair = rootsPairState(dataRootRaw, privateRootRaw)
  const dataRoot = path.resolve(dataRootRaw)
  const privateRoot = path.resolve(privateRootRaw)
  const isolated = pair.source === 'env' && pair.paired
    && !!dataRootRaw.trim() && !!privateRootRaw.trim()
    && path.isAbsolute(dataRootRaw) && path.isAbsolute(privateRootRaw)
    && dataRoot !== PRODUCTION_DATA_ROOT && privateRoot !== PRODUCTION_DATA_ROOT
    && !underOrEqual(NODE_PACKAGES_ROOT, dataRoot) && !underOrEqual(NODE_PACKAGES_ROOT, privateRoot)
  if (!isolated) {
    return skipReport(true, false, '双隔离根不齐备或指向安装/默认生产根：禁止自动迁移（绝不改 8201 装机实例数据）')
  }

  if (options.manifests === undefined && options.fieldMap === undefined) {
    return skipReport(true, true, '缺 S10 映射入参（manifests / fieldMap）：不得编造映射，跳过自动迁移')
  }

  const root = path.resolve(options.root ?? path.resolve(process.cwd(), 'node-packages'))
  const artifactRoot = path.resolve(options.artifactRoot ?? path.resolve(root, '..', '.migration-artifacts'))
  if (underOrEqual(NODE_PACKAGES_ROOT, artifactRoot)
    || underOrEqual(PRODUCTION_DATA_ROOT, artifactRoot)
    || artifactRoot === root || underOrEqual(root, artifactRoot)) {
    return skipReport(true, true, '迁移产物根越界：不得落在安装目录、默认用户数据根或旧包根内')
  }

  const mappingKey = options.fieldMap !== undefined
    ? 'fieldMap'
    : JSON.stringify(options.manifests)
  const key = JSON.stringify([
    root, artifactRoot, dataRoot, privateRoot, snapshotKey(root),
    options.exclusions?.map((e) => e.id).join(',') ?? '', mappingKey,
  ])
  if (lastScan && lastScan.key === key) {
    return deepFreeze({
      ...lastScan.report,
      ran: false,
      migrationCount: 0,
      reason: '幂等命中：同一启动快照已扫描，不重复调用 S13',
    }) as AutoMigrateReport
  }

  const s13Options: AutoMigrationOptions = {
    root,
    artifactRoot,
    dryRun: true,
    ...(options.manifests !== undefined ? { manifests: options.manifests } : { fieldMap: options.fieldMap! }),
    ...(options.exclusions !== undefined ? { exclusions: options.exclusions } : {}),
    ...(options.samples !== undefined ? { samples: options.samples } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.dopSteps !== undefined ? { dopSteps: options.dopSteps } : {}),
    ...(options.dopDt !== undefined ? { dopDt: options.dopDt } : {}),
  }
  const result = runAutoMigration(s13Options)
  totalS13Calls += 1
  const report = deepFreeze({
    enabled: true,
    isolated: true,
    dryRun: true as const,
    written: false as const,
    ran: true,
    migrationCount: result.written ? result.planCount : 0,
    invocationCount: totalS13Calls,
    reason: '',
    result,
  }) as AutoMigrateReport
  lastScan = { key, report }
  return report
}
