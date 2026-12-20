// @ts-nocheck
/**
 * nodes/verify-assert/assert-engine.ts — verify.assert 断言引擎纯实现 (MS-11 nodes-68 / A3)
 * ============================================================================
 * 职责: 对被验产出做多条断言编组求值 —— 逐条 pass/fail + 权重扣分, 产出 VerifyEvidence。
 *
 * 断言规则（JSON 数组, 来自 widget `assertions` 或上游连线）:
 *   [{ "op": "equals", "path": "a.b.0.c", "expected": 42, "weight": 25, "desc": "…" }]
 *   op ∈ equals | not_equals | contains | not_contains | regex | json_path | gte | lte | not_empty
 *   - path: 点路径 + 数组下标（"a.b.0.c"）；缺省作用于整个 target
 *   - weight: 断言权重, 缺省 10；score = 100 × 通过权重/总权重, clamp 0..100（归一收口）
 *   - regex: flags 可选（如 "i"）
 *
 * 纪律（docs/verify-chain.md §11）:
 *  - 失败须显式呈现（每条含 actual/expected/message）, 不静默吞;
 *  - 断言定义坏 JSON = 配置证据缺失 → 显式 parse_error 证据 + PASSED=false, 不伪装;
 *  - "负向测试必做" 由配套单测承担（故意 expected 错误验证必红）。
 * ============================================================================
 */

export interface AssertionRule {
  id?: string
  desc?: string
  op: string
  path?: string
  expected?: unknown
  weight?: number
  flags?: string
}

export interface AssertionResult {
  id: string
  desc: string
  op: string
  path: string
  passed: boolean
  weight: number
  actual?: unknown
  expected?: unknown
  message?: string
}

export interface AssertEvidence {
  kind: 'verify.evidence'
  version: 1
  source: 'verify.assert'
  checked_at: string
  parse_error?: string
  target_kind: string
  score: number
  passed: boolean
  results: AssertionResult[]
}

export const SUPPORTED_OPS = [
  'equals', 'not_equals', 'contains', 'not_contains',
  'regex', 'json_path', 'gte', 'lte', 'not_empty',
] as const

/** 点路径 + 数组下标取值: "a.b.0.c"；任何一段缺失返回 undefined（不抛错, 缺失也是证据） */
export function resolvePath(target: unknown, path: string): unknown {
  if (!path || typeof path !== 'string') return target
  const segs = path.split('.').filter((s) => s.length > 0)
  let cur: unknown = target
  for (const seg of segs) {
    if (cur === null || cur === undefined) return undefined
    if (Array.isArray(cur)) {
      const idx = Number(seg)
      if (!Number.isInteger(idx)) return undefined
      cur = cur[idx]
      continue
    }
    if (typeof cur === 'object') {
      cur = (cur as Record<string, unknown>)[seg]
      continue
    }
    return undefined // 原始值上再取路径 = 缺失
  }
  return cur
}

/** 稳定字符串化（键排序, 供对象/数组相等比较） */
function stableStringify(v: unknown): string {
  if (v === null || v === undefined) return String(v)
  if (typeof v !== 'object') return JSON.stringify(v) ?? String(v)
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']'
  const keys = Object.keys(v as object).sort()
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify((v as Record<string, unknown>)[k])).join(',') + '}'
}

/** 宽松值比较: 数值跨字符串化比较; 对象/数组稳定 stringify; 其余 String 化兜底 */
export function compareValues(actual: unknown, expected: unknown): boolean {
  if (actual === undefined || actual === null) return actual === expected
  // 数值语义对齐（42 === "42"）
  const aNum = typeof actual === 'number' ? actual : (typeof actual === 'string' && actual.trim() !== '' && Number.isFinite(Number(actual)) ? Number(actual) : undefined)
  const eNum = typeof expected === 'number' ? expected : (typeof expected === 'string' && expected.trim() !== '' && Number.isFinite(Number(expected)) ? Number(expected) : undefined)
  if (aNum !== undefined && eNum !== undefined) return aNum === eNum
  if (typeof actual === 'object' || typeof expected === 'object') return stableStringify(actual) === stableStringify(expected)
  return actual === expected || String(actual) === String(expected)
}

/** 单条断言求值（纯函数） */
export function evalRule(rule: AssertionRule, target: unknown): AssertionResult {
  const id = String(rule.id ?? `r${Math.abs(hashOf(JSON.stringify(rule ?? {})))}`)
  const op = String(rule.op ?? '')
  const path = String(rule.path ?? '')
  const weight = normalizeWeight(rule.weight)
  const desc = String(rule.desc ?? rule.op ?? '')
  const actual = path ? resolvePath(target, path) : target

  const base = { id, desc, op, path, weight, actual, expected: rule.expected }
  const fail = (message: string): AssertionResult => ({ ...base, passed: false, message })

  if (!SUPPORTED_OPS.includes(op as (typeof SUPPORTED_OPS)[number])) return fail(`不支持的操作符: ${op || '(空)'}（合法: ${SUPPORTED_OPS.join('/')}）`)

  switch (op) {
    case 'equals':
      return compareValues(actual, rule.expected)
        ? { ...base, passed: true }
        : fail(`期望 ${stableStringify(rule.expected)}，实际 ${stableStringify(actual)}`)
    case 'not_equals':
      return !compareValues(actual, rule.expected)
        ? { ...base, passed: true }
        : fail(`期望不等于 ${stableStringify(rule.expected)}，实际相同`)
    case 'contains': {
      if (actual === undefined || actual === null) return fail('取值为空，无法包含判断')
      const hay = typeof actual === 'string' ? actual : stableStringify(actual)
      const needle = typeof rule.expected === 'string' ? rule.expected : stableStringify(rule.expected)
      return hay.includes(needle) ? { ...base, passed: true } : fail(`未包含 ${needle}`)
    }
    case 'not_contains': {
      if (actual === undefined || actual === null) return fail('取值为空，无法包含判断')
      const hay = typeof actual === 'string' ? actual : stableStringify(actual)
      const needle = typeof rule.expected === 'string' ? rule.expected : stableStringify(rule.expected)
      return !hay.includes(needle) ? { ...base, passed: true } : fail(`不应包含却包含: ${needle}`)
    }
    case 'regex': {
      if (typeof actual !== 'string') return fail(`regex 只作用于字符串，实际 ${typeof actual}`)
      try {
        const re = new RegExp(String(rule.expected ?? ''), String(rule.flags ?? ''))
        return re.test(actual) ? { ...base, passed: true } : fail(`不匹配 /${rule.expected}/${rule.flags ?? ''}`)
      } catch (e) {
        return fail(`正则非法: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    case 'json_path': {
      // 语义: path 取值存在且与 expected 相等（expected 缺省 = 只要求"存在"）
      if (actual === undefined) return fail(`路径 ${path || '(根)'} 取值为空`)
      return rule.expected === undefined
        ? { ...base, passed: true }
        : compareValues(actual, rule.expected)
          ? { ...base, passed: true }
          : fail(`路径取值期望 ${stableStringify(rule.expected)}，实际 ${stableStringify(actual)}`)
    }
    case 'gte': {
      const a = toNumber(actual)
      const e = toNumber(rule.expected)
      if (a === undefined || e === undefined) return fail(`数值比较失败: actual=${stableStringify(actual)} expected=${stableStringify(rule.expected)}`)
      return a >= e ? { ...base, passed: true } : fail(`${a} < 期望下限 ${e}`)
    }
    case 'lte': {
      const a = toNumber(actual)
      const e = toNumber(rule.expected)
      if (a === undefined || e === undefined) return fail(`数值比较失败: actual=${stableStringify(actual)} expected=${stableStringify(rule.expected)}`)
      return a <= e ? { ...base, passed: true } : fail(`${a} > 期望上限 ${e}`)
    }
    case 'not_empty': {
      const empty =
        actual === undefined || actual === null ||
        (typeof actual === 'string' && actual.trim() === '') ||
        (Array.isArray(actual) && actual.length === 0)
      return empty ? fail('取值为空') : { ...base, passed: true }
    }
    default:
      return fail(`不支持的操作符: ${op}`)
  }
}

function toNumber(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    return Number.isFinite(n) ? n : undefined
  }
  return undefined
}

function normalizeWeight(w: unknown): number {
  const n = typeof w === 'number' ? w : Number(w)
  if (!Number.isFinite(n) || n <= 0) return 10
  return Math.min(100, Math.max(0, Math.round(n)))
}

function hashOf(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0
  return h
}

/** 解析断言定义（widget JSON 字符串或已解析数组）；坏定义显式报错不静默 */
export function parseAssertions(raw: unknown): { rules?: AssertionRule[]; error?: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { error: '断言定义为空（assertions 未填写）' }
  }
  if (Array.isArray(raw)) return { rules: raw as AssertionRule[] }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) return { error: '断言定义须为 JSON 数组' }
      return { rules: parsed as AssertionRule[] }
    } catch (e) {
      return { error: `断言定义 JSON 解析失败: ${e instanceof Error ? e.message : String(e)}` }
    }
  }
  return { error: `断言定义类型不支持: ${typeof raw}` }
}

export interface AssertEngineOptions {
  /** 断言定义原始值（widget 字符串或连线数组） */
  assertions: unknown
  /** 被验产出本体（优先 inputs.target 直连, 兜底 evidence.target） */
  target: unknown
  /** 是否提供了 target（区分"未接线"与"产出为 null"） */
  hasTarget: boolean
}

/**
 * 构造 verify.assert 执行器（纯函数入口, 依赖零注入需求）。
 * 输出: EVIDENCE（VerifyEvidence: 逐条结果 + score）+ PASSED（Bool）
 */
export function makeAssertExecutor() {
  return async function verifyAssertExecutor(
    inputs: Record<string, unknown> = {},
    wv: Record<string, unknown> = {},
    ctx: Record<string, unknown> = {},
  ) {
    const evidenceIn = inputs ? inputs['evidence'] : undefined
    // 遗留修复：面板 widget 的空串缺省（target:"" / evidence:""）经值袋合并进来后，
    // `'' !== undefined` 为真 → 空串直接遮蔽上游 run 传来的真 target（2026-09-27 实战实测）。
    // 空串/纯空白视同「未提供」，让上游证据包的 target 有机会生效。
    const nonEmpty = (v: unknown): boolean => v !== undefined && v !== null && String(v).trim() !== ''
    const directTarget = inputs && nonEmpty(inputs['target']) ? inputs['target'] : undefined
    const assertionsRaw =
      (inputs && inputs['assertions']) ?? (wv ? wv['assertions'] : undefined)

    // 被验产出: 直连 target 优先, 否则从上游证据包取（verify.run 的 EVIDENCE 内嵌 target）
    const evTarget =
      evidenceIn && typeof evidenceIn === 'object' && 'target' in (evidenceIn as object)
        ? (evidenceIn as Record<string, unknown>)['target']
        : undefined
    const hasTarget = directTarget !== undefined || evTarget !== undefined
    const target = directTarget !== undefined ? directTarget : evTarget

    const checkedAt = new Date().toISOString()
    const parsed = parseAssertions(assertionsRaw)

    // 坏定义/未接线 → 显式失败证据（不伪装成功）
    if (parsed.error) {
      const msg = `[verify.assert] ${parsed.error}`
      if (typeof ctx.warn === 'function') (ctx.warn as (m: string) => void)(msg)
      const ev: AssertEvidence = {
        kind: 'verify.evidence', version: 1, source: 'verify.assert', checked_at: checkedAt,
        parse_error: parsed.error, target_kind: 'n/a', score: 0, passed: false, results: [],
      }
      return { EVIDENCE: ev, PASSED: false }
    }

    const rules = parsed.rules as AssertionRule[]
    const results = rules.map((r) => evalRule(r, hasTarget ? target : undefined))
    // 收口（2026-10-02 用户裁定）：评分归一 —— 100 × 通过权重 / 总权重。
    // 旧式 100-Σweight 会让「10 条里错 1 条(权重10)」得 90，被读成「90% 可信」；
    // 归一后同况得 90%×通过占比，含义自解释（Consensus Loop 西蒙斯项）。
    const totalWeight = results.reduce((s, r) => s + (Number(r.weight) || 0), 0)
    const failedWeight = results.filter((r) => !r.passed).reduce((s, r) => s + (Number(r.weight) || 0), 0)
    const score = totalWeight > 0
      ? Math.max(0, Math.min(100, Math.round((100 * (totalWeight - failedWeight)) / totalWeight)))
      : (results.length > 0 && results.every((r) => r.passed) ? 100 : 0)
    const passed = results.length > 0 && results.every((r) => r.passed)

    const snapKind =
      !hasTarget ? 'missing'
      : target === null ? 'null'
      : Array.isArray(target) ? 'array'
      : typeof target

    if (typeof ctx.log === 'function') {
      ;(ctx.log as (m: string) => void)(
        `[verify.assert] 断言 ${results.length} 条 → 通过 ${results.filter((r) => r.passed).length}, score=${score}`,
      )
    }

    const ev: AssertEvidence = {
      kind: 'verify.evidence', version: 1, source: 'verify.assert', checked_at: checkedAt,
      target_kind: snapKind, score, passed, results,
    }
    return { EVIDENCE: ev, PASSED: passed }
  }
}
