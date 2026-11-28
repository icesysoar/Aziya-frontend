/**
 * node-package.ts — 节点包自包含标准 (nodes-19): manifest / inject / invariant / apply(scope)
 * ============================================================================
 * 对标 dsh 插件严格标准 (主计划 §2.4/任务账.1 L7/L9):
 *   - 一节点一文件夹, 自包含: 能力包/渲染器/执行器提示/依赖声明都在文件夹内。
 *   - index.ts 是**唯一出口 apply(scope)**: 所有注册走 scope.effect (级联撤销)。
 *   - inject: 声明对本包依赖的其它包 (如 'primitives:button')。被依赖包未装载 → fail-fast 拒绝。
 *   - invariant: **强制自检**。包必须导出 invariant() → { ok, errors }。无检查项须写 `No runtime invariant: <理由>`。
 *   - manifest: 包的声明元数据 (id/version/entry/inject/runtime)。
 *
 * 本模块只做「标准」与「装载执行」, 不绑定具体注册表 —— apply(scope) 里注册什么由各包决定,
 * 装配方 (boards/index.ts / 未来的 nodes/index.ts) 统一经 loadNodePackage() 执行。
 * ============================================================================
 */
import type { Component } from 'vue'
import { logger } from './core-logger.ts'
// nodes-56: createCapabilityScope 已收敛为单一真相源 (见 ./capability-scope.ts 叶子模块)。
// 该叶子仅依赖 Logger，不回边到 node-capability/boards，故不再需要本地副本，ESM 循环自然断开。
import { createCapabilityScope, type CapabilityScope } from './core-capability-scope.ts'
export { createCapabilityScope, type CapabilityScope }
// M3 触达收窄: apply(scope) 交给包的类型 (纯类型模块，零运行时依赖)
import type { SandboxScope } from './core-sandbox-scope.ts'
// nodes-59: Fiber 6 态状态机（叶子模块，仅依赖 Logger，无 ESM 循环）
import {
  FiberState,
  createFiber,
  transitionFiber,
  relabelFiber,
  type NodeFiber,
} from './node-fiber.ts'
// ─── 包模块契约 ────────────────────────────────────────────────────────────

// CapabilityScope 类型已从 ./capability-scope.ts 引入并再导出 (见 line 20-21)。

/** invariant 自检结果 */
export interface PackageCheckResult {
  ok: boolean
  errors: string[]
}

/** 包 `invariant` 自检函数签名 (无检查项须返回 ok:true + 注明理由) */
export type PackageInvariant = () => PackageCheckResult

/**
 * 包 apply(scope) 唯一出口: 所有注册必须经 scope.effect 提交 (级联撤销由装载器在 unload 时做)。
 * 入参刻意是 SandboxScope 而非 CapabilityScope —— 包拿不到 dispose，「包不能自杀」在编译期成立；
 * 真 scope 结构上满足它，装载期直传，无运行时包装 (见 ./sandbox-scope.ts 的理由说明)。
 */
export type PackageApply = (scope: SandboxScope) => void

/** manifest.json 的运行时形状 (加载器读取, 校验并合并) */
export interface PackageManifest {
  id: string
  version: string
  entry?: string
  inject?: string[]
  runtime?: string[]
  description?: string
  /**
   * 本包对外贡献的**节点类型名**清单。
   * 不能从包 id 推：包 id 是 `chat-output` 而它注册的节点类型可以是 `聊天输出`
   * (存量 5 个原语恰好 id == type，掩盖了这一点)。
   * 「卸载即隐形」要靠它才知道该把哪些类型从节点库/画布摘掉 —— 且必须在**未装载**时也可读，
   * 所以只能声明在 manifest 里 (静态可读)，不能等 apply 跑完去运行时收集。
   * 声明与实际的**对账**在装载期做 (setRegistrationProbe + apply 前后差集，漏登记 fail-fast)：
   * 本字段仍是唯一能在「包没装载」时工作的真相源，运行时收集只是它的审计者，不是替代者。
   * 缺省视为 [] ⇒ 隐形名集退化为 id/slug 与其点↔杠变体。
   */
  types?: string[]
}

/** 一个被装载的节点包模块应有的出/导出 */
export interface NodePackageModule {
  /** 唯一出口: 注册一切走 scope.effect */
  apply?: PackageApply
  /** 依赖声明: 其它包 id 列表 (如 'primitives:button')。被依赖包未装载 → 拒绝 */
  inject?: string[]
  /** 强制自检 (fail-fast); 无检查项须写 No runtime invariant: <理由> */
  invariant?: PackageInvariant
  /** manifest 元数据 (可由 manifest.json 提供或模块内导出) */
  manifest?: PackageManifest
  /** nodes-64: 配置 schema（声明即校验规则）；装载时校验 ext.config，非法 fail-fast */
  configSchema?: NodeConfigSchema
  [k: string]: unknown
}

/** dsh 约束: 无检查项的包必须给出理由的常量 (供 invariant 实现直接返回) */
export const NO_RUNTIME_INVARIANT = (reason: string): PackageInvariant => (): PackageCheckResult => ({
  ok: true,
  errors: [reason ? `No runtime invariant: ${reason}` : 'No runtime invariant'],
})

// ─── nodes-64: 配置 schema 校验 (对标 dsh resolveConfig / standard-schema) ──
/** 单字段 schema：声明即校验规则（widget 声明即 schema 的对等物） */
export interface ConfigFieldSchema {
  key: string
  type?: 'string' | 'number' | 'boolean' | 'object' | 'array'
  required?: boolean
  default?: unknown
  enum?: readonly unknown[]
}

/** 包配置 schema：字段数组，或 `key → 字段` 字典（二者等价） */
export type NodeConfigSchema = ConfigFieldSchema[] | Record<string, ConfigFieldSchema>

/** 配置校验失败（fail-fast，结构化错误；携带逐字段失败原因） */
class ValidationError extends Error {
  failures: string[]
  constructor(message: string, failures: string[]) {
    super(message)
    this.name = 'ValidationError'
    this.failures = failures
  }
}

/**
 * 校验配置是否符合 schema。
 * - 无 schema → 返回 { errors: [], config }（向后兼容，不拦截既有包）。
 * - 缺失非必填字段 → 注入 default 到返回副本；必填缺失 → 记录错误。
 * - 类型不符 / 不在 enum → 记录错误（不抛，由调用方决定是否 fail-fast）。
 */
function validateConfig(
  config: Record<string, unknown> | undefined,
  schema: NodeConfigSchema | undefined,
): { errors: string[]; config: Record<string, unknown> } {
  if (!schema) return { errors: [], config: { ...(config ?? {}) } }
  const fields: ConfigFieldSchema[] = Array.isArray(schema) ? schema : Object.values(schema)
  const cfg: Record<string, unknown> = { ...(config ?? {}) }
  const errors: string[] = []
  for (const f of fields) {
    const v = cfg[f.key]
    if (v === undefined || v === null) {
      if (f.required) errors.push(`配置字段 [${f.key}] 缺失（必填）`)
      else if (f.default !== undefined) cfg[f.key] = f.default
      continue
    }
    if (f.type && typeof v !== f.type) {
      errors.push(`配置字段 [${f.key}] 类型应为 ${f.type}，实为 ${typeof v}`)
    }
    if (f.enum && !(f.enum as readonly unknown[]).includes(v)) {
      errors.push(`配置字段 [${f.key}] 取值 ${JSON.stringify(v)} 不在允许集 [${f.enum.map((x) => JSON.stringify(x)).join(', ')}]`)
    }
  }
  return { errors, config: cfg }
}

// ─── 标准执行器 ─────────────────────────────────────────────────────────────

export interface LoadedNodePackage {
  /** 包 id (取 manifest.id 或模块名) */
  id: string
  /** 载体 scope; loader 会调用 apply, 该 scope 记录全部 effect, dispose() = 级联全清 */
  scope: CapabilityScope
  /** manifest (合并后的元数据) */
  manifest: PackageManifest
  /** 依赖的其它包 id 列表 */
  inject: string[]
  /** nodes-59: 本包装载生命周期 Fiber (PENDING→LOADING→ACTIVE/FAILED) */
  fiber: NodeFiber
  /** nodes-64: 经 schema 校验（并注入 default）后的最终配置 */
  config: Record<string, unknown>
}

/** 校验 manifest 合法性 (缺 id/version / 版本写法不正 / types 形状不正即无效)。不 fail, 返回错误数组由调用方决定处置 */
export function checkManifest(manifest: unknown): string[] {
  if (!manifest || typeof manifest !== 'object') return ['manifest 缺失']
  const m = manifest as PackageManifest
  const errors: string[] = []
  if (!m.id || typeof m.id !== 'string') errors.push('manifest.id 缺失')
  if (!m.version || typeof m.version !== 'string') errors.push('manifest.version 缺失')
  else if (!/^\d+\.\d+\.\d+$/.test(m.version)) {
    errors.push(`manifest.version 写法不正: '${m.version}' → 必须是三段数字 x.y.z (面板按它显示 v 前缀，写法自由就等于没有)`)
  }
  if (m.types !== undefined && (!Array.isArray(m.types) || m.types.some((t) => typeof t !== 'string' || !t))) {
    errors.push('manifest.types 必须是字符串数组 (缺省视为 [])')
  }
  return errors
}

/**
 * 蓝图族（一族多型）包的通用不变量 —— 供各包 invariant() 复用。
 *
 * 刻意**不**校验「族表应有 N 个」：族表长度是族表自己的派生事实，把它抄进包 invariant
 * 就是同一事实两处定义（宪法 §0 硬规则 2），后果不是报错变多而是错得更大 ——
 * 新增一个正常类型会让整包 invariant fail-fast，该族节点在画布上**整套隐形**
 * （2026-09-26 实测：wq 第 13 型 `wq/alphas-db` 落地而 invariant 仍写 12 ⇒ WQ 画布空白、
 * 小地图一个点都没有，而 typecheck / verify:nodes 全绿）。
 * 这里锁的是真会坏事的结构性事实：族表非空、类型名唯一。
 */
export function familyTableErrors(pkgId: string, caps: readonly unknown[]): string[] {
  if (!caps.length) return [`${pkgId}: 节点族表为空（族表源文件被截断或导入断裂）`]
  const errors: string[] = []
  const seen = new Map<string, number>()
  caps.forEach((c, i) => {
    const t = (c as { type?: unknown })?.type
    if (typeof t !== 'string' || !t) {
      errors.push(`${pkgId}: 族表第 ${i} 项没有 type 名`)
      return
    }
    seen.set(t, (seen.get(t) || 0) + 1)
  })
  for (const [t, n] of seen) {
    if (n > 1) errors.push(`${pkgId}: 类型名 ${t} 在族表里出现 ${n} 次（后注册的覆盖前者端口，画布端口表与文档不一致）`)
  }
  return errors
}

// ─── 登记对账探针 (2026-09-25 共识决议 #3) ───────────────────────────────────
/**
 * 装配方注入「当前已注册的全部节点类型名」的取法 (能力表 ∪ 使用态渲染器表)。
 * 本文件不直接 import 那两张表 —— 会接上 node-capability → node-packages/index →
 * node-graph → node-package 的 ESM 回边 (与文件顶部同一取舍)。
 * 未注入 (纯 Node 的 mock 进程、裸单测) ⇒ 跳过对账，不改旧行为。
 */
let _registrationProbe: (() => string[]) | null = null
export function setRegistrationProbe(fn: (() => string[]) | null): void {
  _registrationProbe = fn
}

/**
 * 装配并执行一个节点包 (nodes-19 标准入口)。
 * 顺序: 校验 manifest → 解析 inject 依赖 → 强自检 invariant (fail-fast) → apply(scope)。
 * @param mod 包模块 (index.ts 或默认导出)
 * @param ext { packageId?, loadedIds?, collectScope? }
 *   - loadedIds: 已装载包 id 集合, 用于依赖解析 (被依赖包未装载 → throw)
 *   - collectScope: 回调, 把本包创建的 scope 交加载方管理 (供 nodes-20 卸载)
 * @returns LoadedNodePackage (含已执行 apply 的 scope)
 * @throws 依赖缺失 / invariant 失败 → 直接抛错 (fail-fast, 不静默跳过)
 */
export function loadNodePackage(
  mod: NodePackageModule | undefined,
  ext: {
    packageId?: string
    loadedIds?: Set<string>
    collectScope?: (id: string, scope: CapabilityScope, manifest: PackageManifest, inject: string[]) => void
    /** nodes-59: 每次状态迁移后回调（成功/失败都触发），供装配方登记 observable Fiber 池 */
    onFiber?: (f: NodeFiber) => void
    /** nodes-64: 待校验的包配置（与 mod.configSchema 比对） */
    config?: Record<string, unknown>
  } = {},
): LoadedNodePackage {
  // nodes-59: 创建 Fiber 并立即进入 LOADING（PENDING→LOADING 为初始装载窗口）
  const tentativeId = ext.packageId ?? (mod && (mod as { manifest?: PackageManifest }).manifest?.id) ?? 'unknown'
  const fiber = createFiber(tentativeId)
  const fail = (err: Error): never => {
    if (fiber.state !== FiberState.FAILED) {
      transitionFiber(fiber, FiberState.FAILED, { error: err.message })
    }
    ext.onFiber?.(fiber)
    throw err
  }
  transitionFiber(fiber, FiberState.LOADING)

  const scope = createCapabilityScope()
  try {
    // 1) manifest
    let manifest: PackageManifest = { id: ext.packageId || 'unknown', version: '0.0.0' }
    if (mod && typeof mod.manifest === 'object' && mod.manifest !== null) {
      // 模块内联 manifest
      manifest = { ...manifest, ...(mod.manifest as PackageManifest) }
    }
    const manifestErrors = checkManifest(manifest)
    if (manifestErrors.length) {
      scope.dispose()
      return fail(new Error(`NodePackage manifest 校验失败 [${manifest.id}]: ${manifestErrors.join('; ')}`))
    }

    // 以最终 manifest.id 重定 Fiber 键（tentativeId 可能与 manifest.id 不同）
    relabelFiber(fiber, manifest.id)
    fiber.manifest = { id: manifest.id, version: manifest.version }

    // 2) inject 依赖解析 (被依赖包必须已装载)
    const manifestInject = manifest.inject
    const inject: string[] = Array.isArray(manifestInject) || Array.isArray(mod && mod.inject)
      ? [...((mod && mod.inject as unknown as string[] | undefined) ?? (Array.isArray(manifestInject) ? manifestInject : []))]
      : []
    if (ext.loadedIds) {
      for (const dep of inject) {
        if (!ext.loadedIds.has(dep)) {
          scope.dispose()
          return fail(new Error(`NodePackage 依赖缺失 [${manifest.id}] 需要 [${dep}] 但未装载`))
        }
      }
    }

    // 3) invariant 强制自检 (fail-fast)
    const check = mod && typeof mod.invariant === 'function' ? mod.invariant() : null
    if (check && !check.ok) {
      scope.dispose()
      return fail(new Error(`NodePackage invariant 失败 [${manifest.id}]: ${check.errors.join('; ')}`))
    }

    // 3.5) nodes-64: 配置 schema 校验 (fail-fast；无 schema 时跳过，向后兼容)
    let resolvedConfig: Record<string, unknown> = ext.config ?? {}
    const schema = mod && (mod as NodePackageModule).configSchema
    if (schema) {
      const { errors, config: validated } = validateConfig(resolvedConfig, schema)
      resolvedConfig = validated
      if (errors.length) {
        scope.dispose()
        return fail(new ValidationError(`NodePackage 配置 schema 校验失败 [${manifest.id}]: ${errors.join('; ')}`, errors))
      }
    }

    // 4) apply(scope) 唯一出口 (注册一切走 scope.effect)
    const applyFn = mod && typeof mod.apply === 'function' ? mod.apply : null
    if (!applyFn) {
      scope.dispose()
      return fail(new Error(`NodePackage 缺少 apply(scope) 唯一出口 [${manifest.id}]`))
    }
    // 对账预照: apply 期间新增的注册名 = 本包**实际**贡献的节点类型
    const probe = _registrationProbe
    const before = probe ? new Set(probe()) : null
    try {
      applyFn(scope)
    } catch (e) {
      scope.dispose()
      return fail(e instanceof Error ? e : new Error(String(e)))
    }
    // 4.5) manifest.types 与实际注册对账 —— 漏登记当场拦 (决议 #3, 用户 2026-09-25 拍板「当场拦住」)。
    // 只判「实际注册了但清单没写」这一个方向: 清单多写的名字对隐形表无害 (顶多多藏一条)，
    // 且部分包会在清单里登记本会话尚未走到的那一步。
    if (probe && before) {
      const declared = new Set(Array.isArray(manifest.types) ? manifest.types : [])
      const missing = probe().filter((t) => !before.has(t) && !declared.has(t))
      if (missing.length) {
        scope.dispose()
        return fail(new Error(
          `NodePackage manifest.types 漏登记 [${manifest.id}]: apply 实际注册了 ${missing.join(', ')}，清单里没有`
          + ` → 禁用/卸载该包时这些类型不会从节点库消失，请把名字补进 manifest.types`,
        ))
      }
    }

    // 装载成功 → ACTIVE
    transitionFiber(fiber, FiberState.ACTIVE)
    if (ext.collectScope) ext.collectScope(manifest.id, scope, manifest, inject)
    ext.onFiber?.(fiber)
    return { id: manifest.id, scope, manifest, inject, fiber, config: resolvedConfig }
  } catch (e) {
    // 兜底：fail() 已在各分支置 FAILED 并 onFiber；此处覆盖 apply 未预料的抛出
    if (!scope.disposed) scope.dispose()
    if (fiber.state !== FiberState.FAILED) {
      transitionFiber(fiber, FiberState.FAILED, { error: e instanceof Error ? e.message : String(e) })
      ext.onFiber?.(fiber)
    }
    throw e
  }
}

// ─── nodes-20 引用计数 + 受保护卸载 ─────────────────────────────────────────
// 卸载走 scope.dispose() 级联撤销 (零残留); 被其它包 inject 依赖时拒绝删除 (dsh 语义)。
// 数据源: 加载方维护的 `{ id -> { scope, manifest, inject } }` 池 (见 boards/index.ts `_loadedScopes`)。

export interface LoadedPackageRecord {
  scope: CapabilityScope
  manifest: PackageManifest
  inject: string[]
}

/** 计算引用计数: 返回 Map<id, 被依赖次数> (多少个已装载包的 inject 引用了该 id) */
export function computeRefCounts(
  loaded: Map<string, LoadedPackageRecord> | Array<{ inject?: string[] }>,
): Map<string, number> {
  const refs = new Map<string, number>()
  const recs = loaded instanceof Map ? [...loaded.values()] : (loaded as Array<{ inject?: string[] }>)
  for (const rec of recs) {
    const inject = rec.inject || []
    for (const dep of inject) {
      const clean = String(dep).split(':')[0] // 'primitives:button' → 'primitives' 桶; 精确 id 匹配
      const key = String(dep)
      refs.set(key, (refs.get(key) || 0) + 1)
      if (clean !== key) refs.set(clean, (refs.get(clean) || 0) + 1)
    }
  }
  return refs
}

/**
 * 卸载保护判定: 某包 id 是否可被安全卸载。
 * @returns { ok, reason } — 被依赖 (refCount>0) → ok:false + 列出依赖方; 否则 ok:true
 */
export function canUnloadNode(
  loaded: Map<string, LoadedPackageRecord>,
  id: string,
): { ok: boolean; reason: string } {
  if (!loaded.has(id)) return { ok: false, reason: `节点包未装载: ${id}` }
  const dependents: string[] = []
  for (const [pid, rec] of loaded) {
    if (pid === id) continue
    if ((rec.inject || []).includes(id)) dependents.push(pid)
  }
  if (dependents.length) {
    return { ok: false, reason: `节点包 [${id}] 被依赖 (${dependents.length} 负载): ${dependents.join(', ')}，拒绝卸载` }
  }
  return { ok: true, reason: `节点包 [${id}] 无依赖，可卸载` }
}

// ─── nodes-60: inject 动态依赖解析 (对标 dsh fiber.inject) ───────────────────
// 与 nodes-20「受保护卸载」互补，不是替代：
//   - nodes-20 静态保护：被依赖时**拒绝**卸载（防误删共享依赖，需人工先卸依赖方）
//   - nodes-60 动态级联：依赖消失 → 依赖方**自动卸载**；依赖恢复 → 依赖方**自动重载**
// 两者共用同一 `{ id -> { scope, manifest, inject } }` 池，调用方按场景选用。

/** nodes-60: 依赖匹配 —— 精确 id；或 'ns:name' 声明被 'ns' 桶命中（与 computeRefCounts 桶语义一致） */
function dependsOnId(dep: string, id: string): boolean {
  const d = String(dep)
  return d === id || d.split(':')[0] === id
}

/** nodes-60: 直接依赖方 —— 池中哪些包的 inject 引用了 id */
function directDependents(loaded: Map<string, LoadedPackageRecord>, id: string): string[] {
  const out: string[] = []
  for (const [pid, rec] of loaded) {
    if (pid === id) continue
    if ((rec.inject || []).some((dep) => dependsOnId(dep, id))) out.push(pid)
  }
  return out
}

/**
 * nodes-60: 级联卸载顺序（逆拓扑后序）。
 * 依赖方先于被依赖方入列 ⇒ 卸载时「依赖方先卸、被依赖方后卸」，不留悬挂引用。
 * 循环依赖由 visited 集合兜底（不死循环）。
 */
function cascadeUnloadOrder(loaded: Map<string, LoadedPackageRecord>, id: string): string[] {
  const order: string[] = []
  const seen = new Set<string>()
  const visit = (cur: string): void => {
    if (seen.has(cur)) return
    seen.add(cur)
    // 先递归依赖方（更深），后入列自身 ⇒ 后序 = 依赖方在前
    for (const dep of directDependents(loaded, cur)) visit(dep)
    order.push(cur)
  }
  visit(id)
  return order
}

/** nodes-60: 级联卸载结果 */
export interface CascadeUnloadResult {
  ok: boolean
  /** 实际卸载的包 id（依赖方优先） */
  unloaded: string[]
  reason: string
}

/** nodes-60: 动态依赖图运行时接口 */
export interface InjectGraph {
  /** 登记包定义（可被 load/unload 反复装卸；apply(scope) 每次装载重新执行） */
  define(id: string, mod: NodePackageModule): void
  /** 取某包声明的直接依赖（未登记 → 空数组） */
  injectOf(id: string): string[]
  /** 取某包当前的模块定义（未登记 → undefined；nodes-63 热更回滚基线用） */
  moduleOf(id: string): NodePackageModule | undefined
  /** 是否已装载（在池中且 scope 未 dispose） */
  isResident(id: string): boolean
  /** 已装载 id 列表（池快照） */
  residentIds(): string[]
  /** 已装载记录快照（id + scope/manifest/inject）—— 跨包根引用计数与卸载门禁的唯一真相源 */
  recordsLoaded(): Array<{ id: string } & LoadedPackageRecord>
  /** 因依赖消失被挂起、等待自动重载的 id 列表 */
  pendingIds(): string[]
  /** 装载一个包；成功后自动重载「依赖已齐」的挂起包 */
  load(id: string, ext?: { config?: Record<string, unknown> }): { ok: boolean; reason: string; reloaded: string[] }
  /** 级联卸载：依赖方一并卸载；可重载（已 define）的依赖方进入挂起队列 */
  unload(id: string): CascadeUnloadResult & { suspended: string[] }
  /** 零残留校验：已卸载包不得留池 / 其 scope 必须 disposed / 池中包 scope 不得已 disposed */
  verifyZeroResidue(): { ok: boolean; residue: string[] }
  /** 卸载台账（id → scope 是否已 dispose），供诊断/测试 */
  unloadLog(): Array<{ id: string; disposed: boolean }>
}

/**
 * nodes-60: 创建动态依赖图运行时。
 * 语义（对标 dsh fiber.inject）：
 *   1. 装载顺序装配：`load(id)` 要求其全部 inject 依赖已在池中，否则拒绝（不静默半装）。
 *   2. 依赖消失级联：`unload(id)` 按逆拓扑把依赖方一并 dispose（零残留），可重载者挂起。
 *   3. 依赖恢复重载：`load(被卸依赖)` 成功后，自动把「依赖已齐」的挂起包依次重载（不动点循环，
 *      支持链式 A←B←C 一次恢复）。
 */
export function createInjectGraph(): InjectGraph {
  /** 池：与 nodes-19/20 同构的 `{ id -> { scope, manifest, inject } }` */
  const records = new Map<string, LoadedPackageRecord>()
  /** 包定义（可反复装卸；factory 语义 = 模块描述符 + 每次 load 重跑 apply(scope)） */
  const modules = new Map<string, NodePackageModule>()
  /** 依赖消失被挂起的包 id（等待自动重载） */
  const pending = new Set<string>()
  /** 卸载台账：id → 卸载时的 scope（供零残留校验） */
  const unloadedScopes = new Map<string, CapabilityScope>()
  /** Fiber 池（含 FAILED），供诊断 */
  const fibers = new Map<string, NodeFiber>()

  const injectOf = (id: string): string[] => {
    const m = modules.get(id)
    if (!m) return []
    const fromMod = Array.isArray(m.inject) ? m.inject : []
    const fromManifest = Array.isArray(m.manifest?.inject) ? m.manifest!.inject! : []
    return [...(fromMod.length ? fromMod : fromManifest)]
  }

  /** 依赖是否已全部就绪（与 loadNodePackage 的 loadedIds.has 精确判定保持一致） */
  const depsReady = (id: string): boolean => injectOf(id).every((dep) => records.has(dep))

  /** 单次装载（不做挂起重载；内部用） */
  const doLoad = (id: string, config?: Record<string, unknown>): { ok: boolean; reason: string } => {
    const mod = modules.get(id)
    if (!mod) return { ok: false, reason: `未登记包定义: ${id}` }
    if (records.has(id)) return { ok: false, reason: `节点包已装载: ${id}` }
    const missing = injectOf(id).filter((dep) => !records.has(dep))
    if (missing.length) {
      return { ok: false, reason: `依赖缺失 [${id}] 需要 [${missing.join(', ')}] 但未装载` }
    }
    try {
      loadNodePackage(mod, {
        packageId: id,
        loadedIds: new Set(records.keys()),
        config,
        collectScope: (cid, scope, manifest, inject) => {
          records.set(cid, { scope, manifest, inject })
        },
        onFiber: (f) => {
          fibers.set(f.id, f)
        },
      })
      // 重载成功后清掉上一次卸载台账，避免 verifyZeroResidue 误报「已卸载却仍在池中」
      unloadedScopes.delete(id)
      return { ok: true, reason: `已装载 [${id}]` }
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) }
    }
  }

  /** 不动点重载：反复扫描挂起队列，把依赖已齐者重载，直到无进展（支持链式恢复） */
  const reloadPending = (): string[] => {
    const reloaded: string[] = []
    let progressed = true
    while (progressed) {
      progressed = false
      for (const pid of [...pending]) {
        if (!depsReady(pid)) continue
        const r = doLoad(pid)
        if (r.ok) {
          pending.delete(pid)
          reloaded.push(pid)
          progressed = true
        }
      }
    }
    return reloaded
  }

  return {
    define(id: string, mod: NodePackageModule): void {
      modules.set(id, mod)
    },
    injectOf,
    moduleOf(id: string): NodePackageModule | undefined {
      return modules.get(id)
    },
    isResident(id: string): boolean {
      const rec = records.get(id)
      return !!rec && !rec.scope.disposed
    },
    residentIds(): string[] {
      return [...records.keys()]
    },
    recordsLoaded() {
      return [...records.entries()].map(([id, rec]) => ({ id, ...rec }))
    },
    pendingIds(): string[] {
      return [...pending]
    },
    load(id: string, ext?: { config?: Record<string, unknown> }) {
      const r = doLoad(id, ext?.config)
      if (!r.ok) return { ...r, reloaded: [] as string[] }
      pending.delete(id)
      return { ...r, reloaded: reloadPending() }
    },
    unload(id: string) {
      if (!records.has(id)) {
        return { ok: false, unloaded: [] as string[], suspended: [] as string[], reason: `节点包未装载: ${id}` }
      }
      const order = cascadeUnloadOrder(records, id)
      const unloaded: string[] = []
      const suspended: string[] = []
      for (const cur of order) {
        const rec = records.get(cur)
        if (!rec) continue
        rec.scope.dispose()
        unloadedScopes.set(cur, rec.scope)
        records.delete(cur)
        unloaded.push(cur)
        // Fiber: ACTIVE → UNLOADING → DISPOSED（仅对活对象迁移，避免非法迁移抛错）
        const f = fibers.get(cur)
        if (f && f.state === FiberState.ACTIVE) {
          transitionFiber(f, FiberState.UNLOADING)
          transitionFiber(f, FiberState.DISPOSED)
        }
        // 被级联牵连的依赖方若可重载 → 挂起等依赖恢复；主动卸载的目标本身不自动回归
        if (cur !== id && modules.has(cur)) {
          pending.add(cur)
          suspended.push(cur)
        }
      }
      return {
        ok: true,
        unloaded,
        suspended,
        reason:
          `级联卸载 ${unloaded.length} 个节点包（依赖方优先）: ${unloaded.join(' → ')}` +
          (suspended.length ? `；挂起待重载 ${suspended.length} 个: ${suspended.join(', ')}` : ''),
      }
    },
    verifyZeroResidue() {
      const residue: string[] = []
      for (const [id, scope] of unloadedScopes) {
        if (records.has(id)) residue.push(`${id}: 已卸载却仍在池中`)
        else if (!scope.disposed) residue.push(`${id}: scope 未 dispose（残留）`)
      }
      for (const [id, rec] of records) {
        if (rec.scope.disposed) residue.push(`${id}: 池中包 scope 已 disposed（悬挂）`)
      }
      return { ok: residue.length === 0, residue }
    },
    unloadLog() {
      return [...unloadedScopes.entries()].map(([id, scope]) => ({ id, disposed: scope.disposed }))
    },
  }
}

// 导出类型给装配方引用 (避免拆包导入)
export type { Component }