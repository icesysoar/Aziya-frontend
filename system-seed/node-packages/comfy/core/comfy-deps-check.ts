/**
 * comfy-deps-check.ts — 节点包 ComfyUI 依赖自检（fs 口径 + 上游口径）
 * ============================================================================
 * 消费方：server.ts 的 GET /api/comfy/deps（前端设置页「依赖」行 + Board 生成前预检）。
 *
 * 两个口径（互为补充，各自诚实）：
 *   · fs 口径：模型文件在不在 —— ComfyUI 未运行时也能给结论（直接 stat <root>/models/<dir>/<name>）
 *   · 上游口径：class_type / widget 枚举在不在 —— **仅 running 时可得**，未运行返回 null
 *     （不假装知道，与项目「拒绝假数据」口径一致）；经注入的 objectInfo 走 comfy-proxy，不直连 :8188。
 *
 * 声明来自各节点包内 comfy-deps.ts（单一表源）；本模块只做**校验与文案合成**，零业务硬编码。
 * 2026-09-26 泛化：krea2 专用检查器重构为**表驱动**（DepsTable），新增 minimax-h3 注册；
 * checkKrea2ComfyDeps / quickKrea2Gate 行为不变（既有消费方零改动）。
 * 零抛出：任何探测异常都降级成结构化 reason + 人话 message。
 * ============================================================================
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { scanComfyModels } from './comfy-models.ts'
import type { ComfyScanFailure, ComfyScanResult } from './comfy-models.ts'
import type { ComfyModelRef, ComfyNodeRequirement } from '../../common/comfy-deps-shape.ts'

// krea2-blueprint/comfy-deps.ts 已移除 —— deps 清单空桩
//
// ⚠️ 形状必须与原文逐件一致（2026-11-23 崩过一次）：
//  · PACKAGE_ID 是**字符串**（原 'krea2-blueprint' / 'minimax-h3' / 'qwen21'），
//    桩成 `{}` ⇒ depsCheckerOf 的 packageId 比较恒不中 + 报告里 packageId 不是字符串。
//  · 其余六件都是**数组**（requirements / models / classes / options），
//    桩成 `{}` ⇒ checkPackageDeps 遍历 requirements 时抛 `requirements is not iterable`
//    ⇒ /api/comfy/deps 整条路由挂（routes-comfy 的 import 期就炸 ⇒ 界面整片白屏）。
const KREA2_PACKAGE_ID = 'krea2-blueprint'
const KREA2_COMFY_REQUIREMENTS: readonly ComfyNodeRequirement[] = []
const KREA2_REQUIRED_CLASSES: readonly string[] = []
const KREA2_REQUIRED_MODELS: readonly ComfyModelRef[] = []
const KREA2_OPTIONAL_MODELS: readonly ComfyModelRef[] = []
const KREA2_REQUIRED_OPTIONS: readonly { classType: string; input: string; options: readonly string[] }[] = []
const KREA2_REQUIREMENT_OF_RAW: Record<string, ComfyNodeRequirement> = {}
const krea2RequirementOf = (cls: string): ComfyNodeRequirement | null => KREA2_REQUIREMENT_OF_RAW[cls] ?? null

// minimax-h3-blueprint/comfy-deps.ts 已移除 —— deps 清单空桩
const MINIMAX_H3_PACKAGE_ID = 'minimax-h3'
const MINIMAX_H3_COMFY_REQUIREMENTS: readonly ComfyNodeRequirement[] = []
const MINIMAX_H3_REQUIRED_MODELS: readonly ComfyModelRef[] = []
const MINIMAX_H3_OPTIONAL_MODELS: readonly ComfyModelRef[] = []
const MINIMAX_H3_REQUIRED_OPTIONS: readonly { classType: string; input: string; options: readonly string[] }[] = []

// qwen21-blueprint/comfy-deps.ts 已移除 —— deps 清单空桩
const QWEN21_PACKAGE_ID = 'qwen21'
const QWEN21_COMFY_REQUIREMENTS: readonly ComfyNodeRequirement[] = []
const QWEN21_REQUIRED_CLASSES: readonly string[] = []
const QWEN21_REQUIRED_MODELS: readonly ComfyModelRef[] = []
const QWEN21_OPTIONAL_MODELS: readonly ComfyModelRef[] = []
const QWEN21_REQUIRED_OPTIONS: readonly { classType: string; input: string; options: readonly string[] }[] = []

/** 缺失模型的报告项（带「哪个节点需要它」的人话归属） */
export interface MissingModelReport extends ComfyModelRef {
  path: string
  /** 需要它的节点中文名清单（去重） */
  neededBy: string[]
}

export interface MissingOptionReport {
  classType: string
  input: string
  missing: string[]
  /** 本机可选值前 8 项（提示用户「你现在有什么」） */
  available: string[]
}

export interface ComfyDepsReport {
  ok: boolean
  packageId: string
  root: string
  rootSource: string
  rootExists: boolean
  modelsDir: string | null
  /** fs 口径缺口（必需：阻断出图） */
  missingModels: MissingModelReport[]
  /** fs 口径缺口（可选分支：默认关闭，缺件只点名不阻断） */
  missingOptionalModels: MissingModelReport[]
  /** 上游口径（null = ComfyUI 未运行 / 未探测，不假装知道） */
  upstream: {
    checked: boolean
    missingClasses: string[]
    missingOptions: MissingOptionReport[]
  } | null
  /** 逐节点结论（前端可只显示失败的） */
  nodes: Array<{ nodeType: string; title: string; ok: boolean; message: string;
    /**
     * 这一档需要的类里，这台机器的 ComfyUI 没提供的那些（键**缺席 = 没探测过**，
     * 空数组 = 查过且全在）。板块的「按当前选的档拦一次」读的就是这一格（）。
     */
    missingClasses?: string[] }>
  /** 一句话总括（全绿 / 首条缺口） */
  summary: string
  /** 全部缺口的人话文案（按优先级排序：root → 模型 → 类 → 枚举） */
  messages: string[]
}

export interface ComfyDepsProbe {
  /** 覆盖根解析/扫描（单测注入 fake） */
  scan?: typeof scanComfyModels
  /** 覆盖文件存在性判定（单测注入 fake） */
  exists?: (p: string) => boolean
  /** 取上游 /object_info（经 comfy-proxy 转发；未提供 = 跳过上游口径） */
  objectInfo?: () => Promise<unknown>
}

export interface ComfyDepsCheckOptions {
  env?: Record<string, string | undefined>
  settings?: { installDir?: string }
  probe?: ComfyDepsProbe
}

/** 节点包依赖声明表（把「krea2 专用检查」泛化成多包注册的单一引擎） */
interface DepsTable {
  packageId: string
  /** 文案里的显示名（人话报错用） */
  displayName: string
  requirements: ReadonlyArray<{
    nodeType: string
    title: string
    classes: readonly string[]
    models?: readonly ComfyModelRef[]
    note?: string
    optional?: boolean
  }>
  requiredModels: readonly ComfyModelRef[]
  optionalModels: readonly ComfyModelRef[]
  requiredOptions: ReadonlyArray<{ classType: string; input: string; options: readonly string[] }>
  /** 全量 class_type 清单（上游口径比对用；从 requirements 去重派生） */
  requiredClasses: readonly string[]
}

function buildRequiredClasses(requirements: DepsTable['requirements']): string[] {
  const out = new Set<string>()
  for (const r of requirements) for (const c of r.classes) out.add(c)
  return [...out]
}

const KREA2_TABLE: DepsTable = {
  packageId: KREA2_PACKAGE_ID,
  displayName: 'krea2',
  requirements: KREA2_COMFY_REQUIREMENTS,
  requiredModels: KREA2_REQUIRED_MODELS,
  optionalModels: KREA2_OPTIONAL_MODELS,
  requiredOptions: KREA2_REQUIRED_OPTIONS,
  requiredClasses: KREA2_REQUIRED_CLASSES,
}

const MINIMAX_H3_TABLE: DepsTable = {
  packageId: MINIMAX_H3_PACKAGE_ID,
  displayName: 'minimax-h3',
  requirements: MINIMAX_H3_COMFY_REQUIREMENTS,
  requiredModels: MINIMAX_H3_REQUIRED_MODELS,
  optionalModels: MINIMAX_H3_OPTIONAL_MODELS,
  requiredOptions: MINIMAX_H3_REQUIRED_OPTIONS,
  requiredClasses: buildRequiredClasses(MINIMAX_H3_COMFY_REQUIREMENTS),
}

/**
 * 千问2.1 族（注册）。
 * `requiredClasses` 这里**刻意不用 buildRequiredClasses**（那是「所有 requirements 的并集」），
 * 而用声明文件里那份只含主链路的名单：PE 两条引擎与 VOSR2 放大都是「二选一 / 默认关闭」的档，
 * 拿并集去当阻断口径 = 一台只装了 VL 那对的机器会因为没装 TE 那颗被判「出不了图」。
 * 那些非阻断的档仍然逐节点报出来（见下面 nodes[].missingClasses），板块按**当前选的那一档**决定拦不拦。
 */
const QWEN21_TABLE: DepsTable = {
  packageId: QWEN21_PACKAGE_ID,
  displayName: 'qwen21',
  requirements: QWEN21_COMFY_REQUIREMENTS,
  requiredModels: QWEN21_REQUIRED_MODELS,
  optionalModels: QWEN21_OPTIONAL_MODELS,
  requiredOptions: QWEN21_REQUIRED_OPTIONS,
  requiredClasses: QWEN21_REQUIRED_CLASSES,
}

/** 模型缺口的归属文案：哪些节点需要它 */
function neededByTitles(table: DepsTable, ref: ComfyModelRef): string[] {
  const titles = new Set<string>()
  for (const req of table.requirements) {
    for (const m of req.models || []) {
      if (m.dir === ref.dir && m.name === ref.name) titles.add(req.title)
    }
  }
  return [...titles]
}

/** CLIPLoader.type 候选：从 /object_info 的 input.required.type[0] 取（ComfyUI 自己的「已装」真相） */
function clipTypeOptions(objInfo: unknown): string[] | null {
  try {
    const clip = (objInfo as { CLIPLoader?: { input?: { required?: { type?: readonly unknown[] } } } } | null | undefined)?.CLIPLoader
    const arr = clip?.input?.required?.type?.[0]
    return Array.isArray(arr) ? (arr as unknown[]).map((x) => String(x)) : null
  } catch {
    return null
  }
}

/** 表驱动的通用检查引擎（krea2 / minimax-h3 共用同一套口径与文案结构） */
async function checkPackageDeps(table: DepsTable, opts: ComfyDepsCheckOptions = {}): Promise<ComfyDepsReport> {
  const env = opts.env || process.env
  const settings = opts.settings || {}
  const probe = opts.probe || {}
  const existsOf = probe.exists || ((p: string) => fs.existsSync(p))

  let scan: ComfyScanResult | ComfyScanFailure
  try {
    scan = (probe.scan || scanComfyModels)(env, settings)
  } catch (e) {
    scan = { ok: false, reason: 'models_dir_unreadable', root: '', rootSource: 'default', message: e instanceof Error ? e.message : String(e) }
  }

  const root = scan.root
  const rootSource = scan.rootSource
  const rootExists = scan.ok || scan.reason !== 'comfy_root_missing'
  const modelsDir = scan.ok ? scan.modelsDir : ('modelsDir' in scan ? scan.modelsDir || null : null)

  const messages: string[] = []

  // ── 口径 1：fs（模型文件在不在）──
  const missingModels: MissingModelReport[] = []
  for (const ref of table.requiredModels) {
    const p = pathMod.join(root, 'models', ref.dir, ref.name)
    let present = false
    try {
      present = existsOf(p)
    } catch { /* 权限/网络盘 = 视为缺失（诚实报告，下面给人话） */ }
    if (!present) missingModels.push({ ...ref, path: p, neededBy: neededByTitles(table, ref) })
  }

  if (!rootExists) {
    messages.push(`ComfyUI 安装根未找到（${root}）—— 请在 设置 → 本地 填写安装根路径，或安装 ComfyUI 桌面版。`)
  } else if (!scan.ok && scan.reason === 'models_dir_missing') {
    messages.push(`ComfyUI 的 models 目录不存在（${modelsDir || pathMod.join(root, 'models')}）—— 请检查安装完整性。`)
  }
  for (const m of missingModels) {
    messages.push(
      `${table.displayName} 依赖缺失：模型 ${m.name} 不在 ${pathMod.join(root, 'models', m.dir)} ——「${m.neededBy.join('」「')}」需要它。` +
        `请放进该目录后点「重新检测」（本应用不下载模型）。`,
    )
  }

  // ── 口径 2：上游（class_type / widget 枚举；仅运行时可查）──
  let upstream: ComfyDepsReport['upstream'] = null
  /**
   * 平台没提供的那些类 —— 收集的是**全部声明过的**类（含非阻断的可选档），
   * 因为逐节点那一格要能回答「这一档在这台机器上有没有」。阻断口径仍只看 table.requiredClasses
   * （下面 filter 那一条），两者分开是刻意的：一台只装了 VL 那对 PE 的机器不该因为没装 TE 那颗
   * 就被判「出不了图」，而 TE 那一档缺不缺要照样报得出来。
   * 空集与「没探测」是两件事：upstream 为 null 时下面不写这一格读数（没查过 ≠ 查过是空）。
   */
  const absent = new Set<string>()
  if (probe.objectInfo) {
    // 取失败（未运行/网络断）= objInfo null ⇒ 上游口径整体置空（不假装知道）
    const objInfo = await probe.objectInfo().catch(() => null)
    if (objInfo && typeof objInfo === 'object') {
      const rootObj = objInfo as Record<string, unknown>
      const declared = new Set<string>(table.requiredClasses)
      for (const r of table.requirements) for (const c of r.classes) declared.add(c)
      for (const c of declared) if (!(c in rootObj)) absent.add(c)
      const missingClasses = table.requiredClasses.filter((c) => absent.has(c))
      const missingOptions: MissingOptionReport[] = []
      for (const dep of table.requiredOptions) {
        const available = clipTypeOptions(objInfo) || []
        const missing = dep.options.filter((o) => !available.includes(o))
        if (missing.length && available.length) missingOptions.push({ classType: dep.classType, input: dep.input, missing: [...missing], available: available.slice(0, 8) })
      }
      upstream = { checked: true, missingClasses, missingOptions }
      for (const c of missingClasses) {
        const owners = table.requirements.filter((r) => r.classes.includes(c)).map((r) => r.title)
        messages.push(`ComfyUI 未提供 ${c} 节点 ——「${owners.join('」「')}」需要它。请更新 ComfyUI 或在 ComfyUI Manager 中确认核心节点已启用。`)
      }
      for (const o of missingOptions) {
        messages.push(
          `${o.classType} 不支持 ${o.input}=${o.missing.join('/')}（本机可选值：${o.available.join('、')}…）` +
            `—— 需较新版 ComfyUI 才能加载该文本编码器类型。`,
        )
      }
    }
  }

  // ── 可选分支：缺件只点名，不进阻断口径 ──
  const missingOptionalModels: MissingModelReport[] = []
  for (const ref of table.optionalModels) {
    const p = pathMod.join(root, 'models', ref.dir, ref.name)
    let present = false
    try {
      present = existsOf(p)
    } catch { /* 同上：探测异常 = 诚实记为缺失 */ }
    if (!present) missingOptionalModels.push({ ...ref, path: p, neededBy: neededByTitles(table, ref) })
  }
  for (const m of missingOptionalModels) {
    messages.push(
      `（可选）${m.name} 不在 ${pathMod.join(root, 'models', m.dir)} —— 仅「${m.neededBy.join('」「')}」分支开启时需要；` +
        `该分支默认关闭，不影响出图。`,
    )
  }

  // ── 逐节点结论 ──
  const nodes = table.requirements.map((req) => {
    // 这一格是**给机器读的**（板块的按档预检靠它，见 qwen21 的 Board）：没探测就不写这个键，
    // 写成空数组就是「查过了、全都装了」—— 两者下一步动作相反。
    const nodeMissing = upstream ? req.classes.filter((c) => absent.has(c)) : undefined
    // 可选节点：不参与阻断判定，只标注「未启用不影响」
    if (req.optional) {
      const bad: string[] = []
      for (const m of req.models || []) {
        if (missingOptionalModels.some((x) => x.dir === m.dir && x.name === m.name)) bad.push(`模型 ${m.name}`)
      }
      for (const c of nodeMissing || []) bad.push(`类 ${c}`)
      return {
        nodeType: req.nodeType,
        title: req.title,
        ok: true,
        message: bad.length ? `可选分支：缺 ${bad.join('、')}（未启用不影响出图）` : (req.note ? `可选分支：就绪（${req.note}）` : '可选分支：就绪'),
        ...(nodeMissing ? { missingClasses: nodeMissing } : {}),
      }
    }
    const bad: string[] = []
    for (const m of req.models || []) {
      if (missingModels.some((x) => x.dir === m.dir && x.name === m.name)) bad.push(`模型 ${m.name}`)
    }
    for (const c of req.classes) {
      if (upstream?.missingClasses.includes(c)) bad.push(`类 ${c}`)
    }
    return {
      nodeType: req.nodeType,
      title: req.title,
      ok: bad.length === 0,
      message: bad.length ? `缺 ${bad.join('、')}` : '就绪',
      ...(nodeMissing ? { missingClasses: nodeMissing } : {}),
    }
  })

  const ok = missingModels.length === 0 && (!upstream || (upstream.missingClasses.length === 0 && upstream.missingOptions.length === 0))
  const classTotal = table.requiredClasses.length
  const classHit = upstream?.checked ? classTotal - upstream.missingClasses.length : null
  const summary = ok
    ? `${table.displayName} 依赖就绪：模型 ${table.requiredModels.length - missingModels.length}/${table.requiredModels.length}` +
      (classHit != null ? ` · 节点类 ${classHit}/${classTotal}` : ' · 节点类未探测（ComfyUI 未运行）') +
      (table.requiredOptions.length ? ` · ${table.requiredOptions[0].classType} ${table.requiredOptions[0].input}=${table.requiredOptions[0].options[0]} ${upstream ? '✓' : '未探测'}` : '')
    : messages[0] || `${table.displayName} 依赖存在缺口`

  return {
    ok,
    packageId: table.packageId,
    root,
    rootSource,
    rootExists,
    modelsDir,
    missingModels,
    missingOptionalModels,
    upstream,
    nodes,
    summary,
    messages,
  }
}

export async function checkKrea2ComfyDeps(opts: ComfyDepsCheckOptions = {}): Promise<ComfyDepsReport> {
  return checkPackageDeps(KREA2_TABLE, opts)
}

/** MiniMax H3 依赖自检（四模式共用模型五件套 + 节点类；TE-Speed 标可选不阻断） */
async function checkMinimaxH3ComfyDeps(opts: ComfyDepsCheckOptions = {}): Promise<ComfyDepsReport> {
  return checkPackageDeps(MINIMAX_H3_TABLE, opts)
}

/**
 * 千问2.1 依赖自检（）。
 * 与两兄弟的差别只在「阻断口径不含可选档」那一处（见 QWEN21_TABLE 上方那段），
 * 检查引擎、文案结构、探测失败降级全都共用同一份 —— 三条链各写一份「怎么问 ComfyUI 装了啥」
 * 就是 §0 硬规则 2 的反例，而漂移的表现是「krea2 报得出缺件而 qwen21 报不出」。
 */
export async function checkQwen21ComfyDeps(opts: ComfyDepsCheckOptions = {}): Promise<ComfyDepsReport> {
  return checkPackageDeps(QWEN21_TABLE, opts)
}

/** 按包 id 取检查器（路由分发用；未知包 = null） */
export function depsCheckerOf(packageId: string | null): ((opts: ComfyDepsCheckOptions) => Promise<ComfyDepsReport>) | null {
  if (!packageId || packageId === KREA2_PACKAGE_ID) return checkKrea2ComfyDeps
  if (packageId === MINIMAX_H3_PACKAGE_ID) return checkMinimaxH3ComfyDeps
  if (packageId === QWEN21_PACKAGE_ID) return checkQwen21ComfyDeps
  return null
}

/** 便捷入口：只问「krea2 能不能出图」（Board 预检用）——有缺口时返回首条人话 */
export async function quickKrea2Gate(opts: ComfyDepsCheckOptions = {}): Promise<{ ok: boolean; message: string }> {
  const report = await checkKrea2ComfyDeps(opts)
  return { ok: report.ok, message: report.ok ? report.summary : report.messages[0] || 'krea2 依赖不完整' }
}

/** 节点类型 → 依赖声明（透传包内表，便于 mock 其它模块引用而不重复 import 路径） */
export { krea2RequirementOf as requirementOf }
