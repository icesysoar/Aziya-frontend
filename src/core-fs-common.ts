/**
 * fs-common.ts — 文件类工具的共享基础层（）
 * ============================================================================
 * 三个职责（对齐 deepseek-harness 的 fs-observation-policy + 沙箱语义）：
 *   ① **路径解析**：相对路径以 ctx.cwd 为根，绝对路径原样（Windows 盘符/normalize）。
 *   ② **沙箱边界**：`ctx.cwd` 提供时，写类操作必须落在 cwd 内 → 越界抛结构化错误。
 *      （cwd 未提供 = 不限制：兼容存量调用点；cwd 由 从会话注入。）
 *   ③ **观测状态**：记录"本进程读过哪些文件 + 读时的版本"，供 write/edit 校验——
 *      防止模型凭记忆盲改/盲覆盖（dsh 的 FS_NOT_OBSERVED / FS_STALE_VERSION 简化版）。
 *
 * ⚠️ node:fs / node:path 一律**函数内动态 import**：本模块会被打进浏览器包
 *   （execution-engine 在 renderer 里也有一个入口），顶层静态引入 Node 内建会让
 *   vite build 直接失败（"not exported by __vite-browser-external"）。真执行只发生在
 *   Node 侧（mock-server / Electron 主进程），浏览器误调用得到诚实错误。
 */

const MAX_PATH_ECHO = 200

/** 动态取 fs/promises */
async function fs(): Promise<typeof import('node:fs/promises')> {
  return import('node:fs/promises')
}

/** 动态取 path */
async function pathApi(): Promise<typeof import('node:path')> {
  return import('node:path')
}

/** 解析入参路径：相对 → 基于 cwd；绝对 → normalize 后原样 */
export async function resolveInputPath(input: string, cwd?: string): Promise<string> {
  const p = String(input || '').trim()
  if (!p) throw new Error('路径不能为空')
  const pathMod = await pathApi()
  const base = cwd && String(cwd).trim() ? String(cwd) : process.cwd()
  return pathMod.isAbsolute(p) ? pathMod.normalize(p) : pathMod.resolve(base, p)
}

/**
 * 沙箱校验：cwd 提供时，target 必须位于 cwd 之内。
 * 越界 → 抛错（由 agent-loop 转 isError 回灌，模型可自行纠正路径）。
 */
/** 沙箱入参：一个根（老形状）或一组根（会话的附加目录，取证 §6）；空串与 undefined 混在里面都容忍 */
export type SandboxRoots = string | Array<string | null | undefined> | null | undefined

export interface SandboxAllowance {
  /** 本次调用已被批准越界（内核在派发前问过、人点了同意）—— 只放行这一件 */
  escalated?: boolean
  /** 会话档：danger-full-access = 本来就全盘可写（DSH fs-same-mode 那一格，不问） */
  sessionMode?: string
}

export async function assertWithinSandbox(
  target: string,
  roots: SandboxRoots,
  op: string,
  readOnlyRoots?: SandboxRoots,
  allowance?: SandboxAllowance,
): Promise<void> {
  // 会话已是全盘档 ⇒ 这道界不成立（不是"跳过检查"，是这一档本来就没有这条界）
  if (allowance?.sessionMode === 'danger-full-access') return
  const pathMod = await pathApi()
  const targetAbs = pathMod.resolve(target)
  let allRoots = (Array.isArray(roots) ? roots : [roots])
    .map((r) => (typeof r === 'string' ? r.trim() : ''))
    .filter(Boolean)
  if (op === 'read' && readOnlyRoots) {
    allRoots = [...allRoots, ...(Array.isArray(readOnlyRoots) ? readOnlyRoots : [readOnlyRoots])
      .map((r) => (typeof r === 'string' ? r.trim() : ''))
      .filter(Boolean)]
  }
  if (!allRoots.length) return
  const abs = allRoots.map((r) => pathMod.resolve(r))
  for (const rootAbs of abs) {
    const rel = pathMod.relative(rootAbs, targetAbs)
    if (rel === '' || !(rel.startsWith('..') || pathMod.isAbsolute(rel))) return
  }
  const shown = abs.slice(0, 3).map((r) => r.slice(0, MAX_PATH_ECHO)).join(' / ')
  const more = abs.length > 3 ? ` 等 ${abs.length} 个` : abs.length > 1 ? `（共 ${abs.length} 个）` : ''
  // 内核批准过这一次越界（声明了权限 + 理由，人点了允许）⇒ 只放这一件
  if (allowance?.escalated) return
  throw new Error(
    `沙箱拒绝：${op} 目标 "${targetAbs.slice(0, MAX_PATH_ECHO)}" 不在本会话的任何一个工作目录内：${shown}${more}。` +
      `请改用工作目录内的相对路径，或在会话的工作区里加上那个目录。`,
  )

}

// ─── 路径闸（PathGuard 四级，2026-10-24 吸收自 IcesyAgent path-guard）──────────
// 判据只住 lib/path-guard.ts；本模块只持「策略从哪来」这一个口：宿主（mock 侧）注册
// 加载器，未注册 = 无策略 = 行为与今天逐字节一致（存量零感知）。
let pathGuardLoader: (() => Promise<unknown>) | null = null

/** 宿主注册策略加载器（返回 null/抛错 = 本次按「未配置」处理，不拦） */
export function setPathGuardLoader(loader: (() => Promise<unknown>) | null): void {
  pathGuardLoader = loader
}

/** 裁决的形状（结构性声明，不顶层引 lib —— 本模块要能进浏览器包） */
export interface PathGuardVerdictLike {
  ok: boolean
  level: string
  zone?: string
  reason?: string
}

/**
 * 路径闸裁决（不抛）：null = 未注册加载器 / 读不到策略（按「未配置」处理）。
 * read 工具靠 `zone` 区分「用户显式配了区域」与「无命中落缺省档」—— 只有前者才算
 * 用户批准过工作目录之外的读取。
 */
export async function pathGuardVerdict(targetAbs: string, op: 'read' | 'write'): Promise<PathGuardVerdictLike | null> {
  if (!pathGuardLoader) return null
  let policy: unknown = null
  try {
    policy = await pathGuardLoader()
  } catch { /* 策略读不到 → 如实按未配置处理，不假拦也不静默放行写死规则 */ }
  if (!policy) return null
  const { parsePathGuardPolicy, decidePathOp } = await import('./core-path-guard.ts')
  const { policy: parsed } = parsePathGuardPolicy(policy)
  return decidePathOp(parsed, op, targetAbs)
}

/** 路径闸断言：策略在位时按四级裁决，拒绝抛结构化错误（与 assertWithinSandbox 同形态）。 */
export async function assertPathGuard(targetAbs: string, op: 'read' | 'write'): Promise<void> {
  const verdict = await pathGuardVerdict(targetAbs, op)
  if (verdict && !verdict.ok) throw new Error(verdict.reason || `路径闸拒绝${op === 'read' ? '读取' : '写入'}："${targetAbs}"`)
}

// ─── 观测状态（进程内；key = 绝对路径规范化）────────────────────────────────
interface ObservedInfo {
  /** mtimeMs + size 组合版本；文件确认不存在时为 null */
  version: string | null
  at: number
}
const observed = new Map<string, ObservedInfo>()

/** 记录"已读取"（含读时版本）——read 成功 / write 成功后调用 */
export function markObserved(absPath: string, version: string | null): void {
  observed.set(absPath, { version, at: Date.now() })
}

/** 读取观测记录（undefined = 本进程从未观测） */
export function getObserved(absPath: string): ObservedInfo | undefined {
  return observed.get(absPath)
}

/** 清空观测状态（仅供单测隔离使用） */
export function resetObserved(): void {
  observed.clear()
}

/** 取文件版本标记（mtimeMs:size）；文件不存在返回 null */
export async function fileVersion(absPath: string): Promise<string | null> {
  const fsp = await fs()
  try {
    const st = await fsp.stat(absPath)
    return `${st.mtimeMs}:${st.size}`
  } catch {
    return null
  }
}
