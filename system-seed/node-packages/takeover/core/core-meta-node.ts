/**
 * meta-node.ts — 节点「装卸」的工具化编排（nodes-62）
 * ============================================================================
 * 把「安装/卸载一个节点包」从人点 UI 的动作，升级为**Agent 可调用的工具**：
 *
 *   安装流水线：生成骨架 → 门禁自检 → 冲突检查 → 注册（registry + 画布桥）→ 可见性自检
 *   卸载流水线：存在性 → 引用计数/运行中校验（QB3）→ 注销 → **零残留自检**
 *
 * 不另立真相源（复用既有实现）：
 *   - 注册/卸载一律走 `installer`（→ NodeRegistry + 画布桥；nodes-57 后已收敛为单一真相源）
 *   - 引用计数与「运行中」拒绝复用 NodeRegistry 的 QB3（抛 code='package-in-use'）
 *   - 生成物门禁复用 `validateNodeDef`（K1 schema：必填字段/端口词表/zone 契约），
 *     不在本模块另写一套校验词表
 *
 * 每一步都进 `steps[]` 轨迹 —— 工具返回值必须能回答「它到底做了什么、卡在哪一步」，
 * 而不是只给一个 ok/!ok（对齐 dsh 的可观测口径）。
 * ============================================================================
 */
import { nodeRegistry } from '../../../src/node-package-registry.ts'
import { installer } from '../../../src/sys-installer.ts'
import { validateNodeDef } from '../../../src/node-def-schema.ts'
// nodes-62: 权限白名单复用 QA4 单一真相源（network/fs/python/llm），安装期即拦拼写漂移
import { validatePermissions } from './takeover-permissions.ts'
// nodes-62: 装卸走 Fiber 生命周期（PENDING→LOADING→ACTIVE/FAILED、ACTIVE→UNLOADING→DISPOSED），
// 使「工具装了什么、停在哪一态」可观测，而不是只回一个 ok/!ok（对齐 nodes-59 口径）。
import { createFiber, transitionFiber, FiberState, fiberStateName, type NodeFiber } from '../../../src/node-fiber.ts'
export type MetaKind = 'inline' | 'builtin'

/** 生成骨架产出的 manifest 形态（id 做强类型，供 getPackage/注册路径直接消费） */
export interface PackageManifestLite {
  id: string
  name: string
  version: string
  permissions: string[]
  category: string
  [k: string]: unknown
}

/** 安装请求（Agent 工具 / 画布节点共用同一入参形态） */
export interface PackageSpec {
  id: string
  kind?: MetaKind
  /** 画布节点定义映射：{ 节点类型名: nodeDef }（inline 安装必填） */
  nodeDefs?: Record<string, Record<string, unknown>>
  /** 执行器映射：{ 节点类型名: fn }（可选；缺省由引擎回落 NODE_EXECUTORS） */
  executors?: Record<string, unknown>
  /**
   * 执行器 → 所需权限映射（可选）。声明后注册表用 QA4 权限沙箱包一层：
   * 包 manifest.permissions 未覆盖该权限时，执行器**调用即抛 permission_denied**（fail-closed）。
   */
  requiredPermissions?: Record<string, string | string[]>
  permissions?: string[]
  category?: string
  description?: string
  version?: string
  /**
   * M3 预留位（**本期不执行**）：AI 产节点代码场景下的执行器函数体字符串。
   * 动态代码路径未开通，validatePackageSpec 收到非空 code 一律 fail-closed 拒绝；
   * 开通那期的执行链已备好三层：new Function realm → 触达 façade(届时补 Proxy) →
   * guardExecutor(QA4 能力) → V4 审批闸(授权)。字段先留是为了 schema 形状一次定下来，
   * 届时不必改调用方，只把拒绝换成实现。
   */
  code?: string
}

export interface MetaStep {
  step: string
  ok: boolean
  detail?: string
}

export interface MetaResult {
  ok: boolean
  id: string
  reason?: string
  steps: MetaStep[]
  /** 安装后注册到的节点类型 */
  nodeTypes?: string[]
  /** 卸载后零残留自检（仅卸载路径产出） */
  zeroResidue?: boolean
  /** 本次装卸涉及的 Fiber 终态（ACTIVE / FAILED / DISPOSED；未进入装载管线则缺省） */
  fiberState?: string
}

/** 可注入依赖（便于离线单测，不依赖全局单例） */
export interface MetaDeps {
  registry?: typeof nodeRegistry
  installer?: typeof installer
}

/** 包 id 规范：字母数字开头，仅含 . _ -（与节点类型命名空间一致，≤64） */
const PKG_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/**
 * 本运行时经本模块装卸的包 → **活** Fiber 对象。
 * 必须自持活引用：`node-fiber.getFiber()` 返回的是快照拷贝，对它做状态迁移改不到全局表
 * （nodes/index.ts 的 disposeBoardScope 同样自持 _fibers 池，同一口径）。
 */
const liveFibers = new Map<string, NodeFiber>()

/** 读某包当前 Fiber 终态（无记录 → undefined），供测试/诊断断言 */

const SEMVERISH_RE = /^\d+\.\d+\.\d+/

function msgOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * 生成骨架：把最小请求补全为一个可注册的包（**不校验**，校验交给门禁步骤）。
 * 补齐项：每个 nodeDef 的 name/display_name/category/description/color、manifest 版本。
 */
function buildSkeleton(spec: PackageSpec): {
  manifest: PackageManifestLite
  nodeDefs: Record<string, Record<string, unknown>>
  executors: Record<string, unknown>
  requiredPermissions: Record<string, string>
} {
  if (!spec || typeof spec !== 'object') throw new Error('安装请求必须是对象')
  const id = String(spec.id || '').trim()
  if (!id) throw new Error('安装请求缺 id')
  const kind: MetaKind = spec.kind === 'builtin' ? 'builtin' : 'inline'
  const defsIn = spec.nodeDefs && typeof spec.nodeDefs === 'object' ? spec.nodeDefs : {}
  if (kind === 'inline' && Object.keys(defsIn).length === 0) {
    throw new Error(`inline 安装 [${id}] 须提供至少 1 个 nodeDefs（无定义的包无从生成）`)
  }

  const nodeDefs: Record<string, Record<string, unknown>> = {}
  for (const [type, raw] of Object.entries(defsIn)) {
    const def = raw && typeof raw === 'object' ? { ...(raw as Record<string, unknown>) } : {}
    // 骨架默认值只在字段缺失时补（不覆盖 Agent 显式给出的值）
    if (!def.name) def.name = type
    if (!def.display_name) def.display_name = def.name
    if (!def.category) def.category = spec.category || '生成'
    if (!def.description) def.description = spec.description || `${def.name}（Agent 生成节点）`
    if (!def.color) def.color = '#8E8E93'
    nodeDefs[type] = def
  }

  return {
    manifest: {
      id,
      name: id,
      version: spec.version && SEMVERISH_RE.test(String(spec.version)) ? String(spec.version) : '0.0.1',
      permissions: Array.isArray(spec.permissions) ? spec.permissions : [],
      category: spec.category || '生成',
    },
    nodeDefs,
    executors: spec.executors && typeof spec.executors === 'object' ? spec.executors : {},
    // 执行器→所需权限；缺省为空（无声明 = 无额外权限要求，与 registry 口径一致）
    requiredPermissions:
      spec.requiredPermissions && typeof spec.requiredPermissions === 'object'
        ? (spec.requiredPermissions as Record<string, string>)
        : {},
  }
}

/**
 * 门禁：校验生成物是否可注册（K1 schema 单一词表）。
 * @returns 错误列表（空 = 通过）
 */
export function validatePackageSpec(spec: PackageSpec, pkg?: ReturnType<typeof buildSkeleton>): string[] {
  const errors: string[] = []
  if (!spec || typeof spec !== 'object') return ['安装请求必须是对象']
  const id = String(spec.id || '').trim()
  if (!id) errors.push('缺 id')
  else if (id.length > 64) errors.push(`id 过长（≤64）: ${id.length}`)
  else if (!PKG_ID_RE.test(id)) errors.push(`id 非法（须字母数字开头，仅含 . _ -）: ${id}`)
  if (spec.kind !== undefined && spec.kind !== 'inline' && spec.kind !== 'builtin') {
    errors.push(`kind 非法（inline|builtin）: ${String(spec.kind)}`)
  }
  if (spec.version !== undefined && !SEMVERISH_RE.test(String(spec.version))) {
    errors.push(`version 非法（须 x.y.z）: ${String(spec.version)}`)
  }
  if (spec.permissions !== undefined && !Array.isArray(spec.permissions)) {
    errors.push('permissions 须为字符串数组')
  } else if (Array.isArray(spec.permissions)) {
    // QA4 权限白名单（network/fs/python/llm）：拼写漂移在安装期即拦，不留到执行期
    const { valid, unknown } = validatePermissions(spec.permissions)
    if (!valid) errors.push(`permissions 含未知权限（合法: network/fs/python/llm）: ${unknown.join(', ')}`)
  }
  // M3 fail-closed: 动态代码路径未开通。收到非空 code 即拒，而不是「先收下、执行时再想办法」——
  // 后者等于让一条没评审过的代码执行通道长期躺在 spec 形状里，只有调用方不知道它没被实现。
  if (spec.code !== undefined && String(spec.code).length > 0) {
    errors.push('code 不被接受：动态执行路径未开通（执行器须经 review 落盘为 executor.ts）')
  }
  const built = pkg || (Object.keys(spec.nodeDefs || {}).length ? buildSkeleton(spec) : null)
  if (built) {
    for (const [type, def] of Object.entries(built.nodeDefs)) {
      const v = validateNodeDef(def)
      if (!v.valid) errors.push(`nodeDefs.${type}: ${v.errors.join('; ')}`)
    }
  } else if ((spec.kind || 'inline') === 'inline') {
    errors.push('inline 安装须提供至少 1 个 nodeDefs')
  }
  return errors
}

/**
 * 安装一个节点包（生成骨架 → 门禁 → 冲突检查 → 注册 → 可见性自检）。
 * @returns 结构化结果（含每步轨迹）；不抛错
 */
export function installNodePackage(spec: PackageSpec, deps: MetaDeps = {}): MetaResult {
  const reg = deps.registry || nodeRegistry
  const ins = deps.installer || installer
  const steps: MetaStep[] = []
  const id = String((spec && spec.id) || '').trim()

  // 1) 生成骨架
  let pkg: ReturnType<typeof buildSkeleton>
  try {
    pkg = buildSkeleton(spec)
    steps.push({ step: 'skeleton', ok: true, detail: `生成 ${Object.keys(pkg.nodeDefs).length} 个节点定义` })
  } catch (e) {
    steps.push({ step: 'skeleton', ok: false, detail: msgOf(e) })
    return { ok: false, id, reason: msgOf(e), steps }
  }

  // 2) 门禁自检（fail-fast：不过门禁绝不注册）
  const gateErrors = validatePackageSpec(spec, pkg)
  if (gateErrors.length) {
    steps.push({ step: 'gate', ok: false, detail: gateErrors.join('; ') })
    return { ok: false, id, reason: `门禁未通过：${gateErrors.join('; ')}`, steps }
  }
  steps.push({ step: 'gate', ok: true, detail: 'K1 schema 校验通过' })

  // 3) 冲突检查（同名包已装 → 明确拒绝，不静默覆盖）
  if (typeof reg.getPackage === 'function' && reg.getPackage(pkg.manifest.id)) {
    const reason = `包 ${pkg.manifest.id} 已安装（如需更新请先卸载，或走热更）`
    steps.push({ step: 'conflict', ok: false, detail: reason })
    return { ok: false, id, reason, steps }
  }
  steps.push({ step: 'conflict', ok: true, detail: '无同名包' })

  // 4) Fiber: 进入装载管线 → LOADING。
  //    此处才建 Fiber：前 3 步被拒时根本没有包进入装载，不该留下伪造的 FAILED 态；
  //    同名包冲突时更不能把在册包已有的 ACTIVE 态冲掉。
  const fiber = createFiber(pkg.manifest.id)
  liveFibers.set(pkg.manifest.id, fiber)
  transitionFiber(fiber, FiberState.LOADING)
  steps.push({ step: 'fiber', ok: true, detail: 'PENDING → LOADING' })

  // 5) 注册进注册表 + 画布桥（installed 唯一真相源；
  //    executor 权限沙箱由注册表内部按 requiredPermissions 经 guardExecutor 施加）
  let types: string[]
  try {
    types = ins.install(pkg as never) as string[]
    steps.push({ step: 'registry', ok: true, detail: `注册节点类型：${types.join(', ')}` })
  } catch (e) {
    transitionFiber(fiber, FiberState.FAILED, { error: e })
    steps.push({ step: 'registry', ok: false, detail: msgOf(e) })
    return { ok: false, id, reason: msgOf(e), steps, fiberState: fiberStateName(fiber.state) }
  }

  // 6) 可见性自检 —— 「画布即时可用」的机器判据：包可查 且 每个类型都有可解析定义
  const visible = !!reg.getPackage(pkg.manifest.id)
    && (types.length === 0 || types.every((t) => reg.getNodeDef(t) !== null))
  steps.push({
    step: 'visible',
    ok: visible,
    detail: visible ? '包与节点定义均可解析（画布即时可用）' : '注册后不可解析（异常，需排查）',
  })
  transitionFiber(fiber, visible ? FiberState.ACTIVE : FiberState.FAILED, visible ? {} : { error: '注册后可见性自检失败' })

  return {
    ok: visible,
    id: pkg.manifest.id,
    reason: visible ? undefined : '注册后可见性自检失败',
    steps,
    nodeTypes: types,
    fiberState: fiberStateName(fiber.state),
  }
}

/**
 * 卸载一个节点包（引用计数校验 → 注销 → 零残留自检）。
 * @returns 结构化结果；被引用/运行中时 ok=false 且给出可执行理由（不抛错）
 */
export function uninstallNodePackage(id: string, deps: MetaDeps = {}): MetaResult {
  const reg = deps.registry || nodeRegistry
  const ins = deps.installer || installer
  const steps: MetaStep[] = []
  const pkgId = String(id || '').trim()

  if (!pkgId) return { ok: false, id: '', reason: '缺 package_id', steps: [{ step: 'exists', ok: false, detail: '缺 package_id' }] }

  // 1) 存在性
  const pkg = typeof reg.getPackage === 'function' ? reg.getPackage(pkgId) : null
  if (!pkg) {
    steps.push({ step: 'exists', ok: false, detail: `未安装：${pkgId}` })
    return { ok: false, id: pkgId, reason: `未安装：${pkgId}`, steps }
  }
  steps.push({ step: 'exists', ok: true, detail: '已安装' })

  // 2) 引用计数 / 运行中校验（QB3；复用注册表真相源，不自己数）
  const inUse = typeof reg.isInUse === 'function' ? reg.isInUse(pkgId) : false
  if (inUse) {
    const reason = `包 ${pkgId} 正在使用（画布实例或运行中），拒绝卸载`
    steps.push({ step: 'refcount', ok: false, detail: reason })
    return { ok: false, id: pkgId, reason, steps }
  }
  steps.push({ step: 'refcount', ok: true, detail: '引用计数与运行中均为 0' })

  // 3) Fiber: ACTIVE → UNLOADING（只驱动本运行时登记的活 Fiber —— 快照拷贝迁移不到全局表）
  const fiber = liveFibers.get(pkgId)
  if (fiber && fiber.state === FiberState.ACTIVE) {
    transitionFiber(fiber, FiberState.UNLOADING)
    steps.push({ step: 'fiber', ok: true, detail: 'ACTIVE → UNLOADING' })
  } else {
    steps.push({
      step: 'fiber',
      ok: true,
      detail: fiber ? `当前 ${fiberStateName(fiber.state)}，无需迁移` : '无本运行时 Fiber 记录（非本工具安装），跳过',
    })
  }

  // 4) 注销（注册表 + 画布桥）
  try {
    const ok = ins.uninstall(pkgId) as boolean
    steps.push({ step: 'unregister', ok: !!ok, detail: ok ? '已注销' : '注销返回 false（包不存在？）' })
    if (!ok) return { ok: false, id: pkgId, reason: `注销未生效：${pkgId}`, steps }
  } catch (e) {
    steps.push({ step: 'unregister', ok: false, detail: msgOf(e) })
    return { ok: false, id: pkgId, reason: msgOf(e), steps }
  }

  // 5) 零残留自检：包不可查 且 原类型全部不可查
  const zeroResidue = verifyZeroResidue(pkgId, pkg, reg)
  steps.push({
    step: 'zero-residue',
    ok: zeroResidue,
    detail: zeroResidue ? '包与全部节点类型均已消失（零残留）' : '仍有残留注册（需排查）',
  })
  // 零残留才落 DISPOSED 并出池；有残留则保留 Fiber 供诊断（不掩盖异常）
  if (fiber && zeroResidue) {
    transitionFiber(fiber, FiberState.DISPOSED)
    liveFibers.delete(pkgId)
  }
  return {
    ok: zeroResidue,
    id: pkgId,
    reason: zeroResidue ? undefined : '卸载后仍有残留注册',
    steps,
    zeroResidue,
    fiberState: fiber ? fiberStateName(fiber.state) : undefined,
  }
}

/**
 * 零残留判定：包本体不可查，且该包原先声明的节点类型在两类查询下都不可见。
 * @param pkg 卸载前取到的包快照（提供 nodeTypes 清单）
 */
export function verifyZeroResidue(
  id: string,
  pkg: { nodeDefs?: object } | null,
  reg: typeof nodeRegistry = nodeRegistry,
): boolean {
  if (typeof reg.getPackage === 'function' && reg.getPackage(id)) return false
  const types = pkg && pkg.nodeDefs ? Object.keys(pkg.nodeDefs) : []
  for (const t of types) {
    if (typeof reg.getNodeDef === 'function' && reg.getNodeDef(t) !== null) return false
    if (typeof reg.hasNodeType === 'function' && reg.hasNodeType(t)) return false
    if (typeof reg.getNodeExecutor === 'function' && reg.getNodeExecutor(t)) return false
  }
  return true
}

/** 当前已安装包清单（供工具/节点的「先看看有什么」步骤） */
export function listMetaPackages(deps: MetaDeps = {}): Array<{ id: string; name: string; version: string; nodeTypes: string[]; enabled: boolean }> {
  const reg = deps.registry || nodeRegistry
  return typeof reg.listPackages === 'function' ? (reg.listPackages() as never) : []
}
