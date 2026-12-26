/**
 * node-parm-actions.ts — 参数声明的三类附加行为（菜单参数 / callback script / Autoscope）
 * ============================================================================
 * 参数声明除了「值」还会声明三件事，这里各给一份**可单测纯函数**（面板只接线，不另算）：
 *  1. 菜单参数（`menu` / `options`）：`menuOptionsOf` 把各种写法归一成 `[{value,label}]`，
 *     只允许从名单里选；`checkMenuValue` 拒绝名单外的值（给出明确原因，不静默吞）。
 *  2. callback script（`callback` 声明）：`runParmCallback` 在取值变化（set）或按钮按下（press）
 *     时真实执行一次受限脚本（复用 core-expr-eval 的递归下降，不 eval / 不 new Function），
 *     结果与写入效果可断言；没有声明 ⇒ `ran:false`，不触发。
 *  3. Autoscope（`autoscope` 条件声明）：条件满足 → 参数可见/可用；不满足 → 按 action
 *     隐藏（hide，默认）或禁用（disable）。`autoscopeVisibleOf` / `autoscopeStateOf` 实时判定，
 *     `filterSavableValues` 把条件不满足（隐藏/禁用）的键从保存/导出值表里剔除。
 */

import {
  evalChannelExpr,
  evalParamExpressionWith,
  EXPRESSION_FORBIDDEN_IDENTIFIERS,
} from './core-expr-eval.ts'

/** 参数声明的最小形状（PanelField / HoudiniParm / widget meta 都兼容，扩展位可挂声明） */
export interface ParmActionDecl {
  key?: string
  kind?: string
  control?: string
  menu?: unknown
  options?: unknown
  callback?: unknown
  autoscope?: unknown
  [k: string]: unknown
}

// ─── 1. 菜单参数 ────────────────────────────────────────────────────────────

export interface ParmMenuOption {
  value: string | number
  label: string
  hint?: string
}

function toMenuOption(raw: unknown): ParmMenuOption | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'string' || typeof raw === 'number') return { value: raw, label: String(raw) }
  if (typeof raw === 'boolean') return { value: String(raw), label: String(raw) }
  if (typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const rawValue = o.value !== undefined ? o.value : (o.id !== undefined ? o.id : o.label)
  if (rawValue === undefined || rawValue === null) return null
  const value: string | number = typeof rawValue === 'number' ? rawValue : String(rawValue)
  const label = String(o.label ?? o.name ?? rawValue)
  const hint = typeof o.hint === 'string' && o.hint ? o.hint : undefined
  return hint ? { value, label, hint } : { value, label }
}

function splitMenuText(text: string): string[] {
  const t = text.trim()
  if (!t) return []
  if (/[|,\n]/.test(t)) return t.split(/[|,\n]+/).map((s) => s.trim()).filter(Boolean)
  if (/\s/.test(t)) return t.split(/\s+/).filter(Boolean)
  return [t]
}

function menuListOfRaw(raw: unknown, values: Record<string, unknown>): ParmMenuOption[] {
  if (raw === null || raw === undefined) return []
  if (typeof raw === 'string') {
    // 已经解引用后的名单文本：`'a|b|c'` / `'a b c'` / 单个值
    return splitMenuText(raw).map(toMenuOption).filter((o): o is ParmMenuOption => !!o)
  }
  if (Array.isArray(raw)) {
    return raw.map(toMenuOption).filter((o): o is ParmMenuOption => !!o)
  }
  if (typeof raw === 'object') {
    const o = raw as Record<string, unknown>
    if (Array.isArray(o.options)) return menuListOfRaw(o.options, values)
    if (Array.isArray(o.values)) return menuListOfRaw(o.values, values)
    if (Array.isArray(o.items)) return menuListOfRaw(o.items, values)
    if (typeof o.key === 'string') return menuListOfRaw((values || {})[o.key], values)
    // 单条选项 {value,label} 与映射表 {a:'A', b:'B'} 的区分：有 value 键即单条选项
    if ('value' in o) {
      const one = toMenuOption(o)
      return one ? [one] : []
    }
    return Object.entries(o).map(([k, v]) => {
      const label = typeof v === 'string' ? v : (v && typeof v === 'object' && typeof (v as Record<string, unknown>).label === 'string'
        ? String((v as Record<string, unknown>).label)
        : k)
      return { value: k, label }
    })
  }
  return []
}

/** 这一格声明了菜单（`menu` 或 `options`）；没有声明的参数不按菜单控件处理 */
export function hasMenuDeclaration(parm: ParmActionDecl | null | undefined): boolean {
  if (!parm || typeof parm !== 'object') return false
  if (parm.menu !== undefined && parm.menu !== null && parm.menu !== '') return true
  if (Array.isArray(parm.options)) return parm.options.length > 0
  return parm.options !== undefined && parm.options !== null
}

/**
 * 规范化菜单选项列表 `[{value,label}]`（可选 `hint`）。
 * 收：字符串/数字数组、`{value,label,hint}` 数组、`{值: 标签}` 映射、
 * `{options|values|items: [...]}`、`{key: '另一个参数键'}`，以及 `menu: '另一个参数键'`
 * （动态名单从 `values` 取）与 `'a|b|c'` / `'a b c'` 文本名单。
 */
export function menuOptionsOf(parm: ParmActionDecl | null | undefined, values: Record<string, unknown> = {}): ParmMenuOption[] {
  if (!parm || typeof parm !== 'object') return []
  const vals = values || {}
  const m = parm.menu
  if (m !== undefined && m !== null && m !== '') {
    if (typeof m === 'string') {
      // 字符串：动态名单来源键（另一个参数的值）或 `'a|b|c'` / `'a b c'` 文本名单
      if (Object.prototype.hasOwnProperty.call(vals, m)) return menuListOfRaw(vals[m], vals)
      if (/[|,\n\s]/.test(m.trim())) return menuListOfRaw(m, vals)
      return []
    }
    return menuListOfRaw(m, vals)
  }
  return menuListOfRaw(parm.options, vals)
}

export interface MenuValueCheck {
  ok: boolean
  /** ok 时是名单里的规范值（保留原始类型） */
  value?: unknown
  reason?: string
  allowed?: Array<string | number>
}

/** 菜单值校验：名单外的值明确拒绝并给出原因；未声明菜单的字段原样通过 */
export function checkMenuValue(
  parm: ParmActionDecl | null | undefined,
  values: Record<string, unknown> | undefined,
  candidate: unknown,
): MenuValueCheck {
  if (!hasMenuDeclaration(parm)) return { ok: true, value: candidate }
  const opts = menuOptionsOf(parm, values || {})
  const hit = opts.find((o) => Object.is(o.value, candidate) || String(o.value) === String(candidate))
  if (hit) return { ok: true, value: hit.value }
  const allowed = opts.map((o) => o.value)
  const labels = opts.map((o) => o.label).join(' / ')
  return {
    ok: false,
    allowed,
    reason: `值「${String(candidate ?? '')}」不在菜单选项内${labels ? `（可选：${labels}）` : '（菜单当前无可选项）'}`,
  }
}

/** 当前存着的值是否落在菜单名单外：是 ⇒ 返回明确原因（面板把它摆出来），否则 null */
export function menuValueErrorOf(
  parm: ParmActionDecl | null | undefined,
  values: Record<string, unknown> | undefined,
): string | null {
  if (!hasMenuDeclaration(parm)) return null
  const key = typeof parm?.key === 'string' ? parm.key : ''
  if (!key) return null
  const cur = values?.[key]
  if (cur === undefined || cur === null || cur === '') return null
  const check = checkMenuValue(parm, values || {}, cur)
  return check.ok ? null : (check.reason || `值「${String(cur)}」不在菜单选项内`)
}

// ─── 2. callback script ─────────────────────────────────────────────────────

export interface ParmCallbackContext {
  /** 触发回调的参数键 */
  key?: string
  /** 本次新值（setVal 写回的值；按钮按下时是按钮 action） */
  value?: unknown
  /** 触发时的取值表（应已含本次新值） */
  values?: Record<string, unknown>
  /** set = 参数值变化；press = 按钮按下；缺省按 set */
  trigger?: 'set' | 'press'
}

export interface ParmCallbackOutcome {
  /** 是否真的执行了（无 callback 声明 / 声明只挂在另一种触发上 ⇒ false） */
  ran: boolean
  ok: boolean
  /** 最后一条语句的值（供断言） */
  result?: unknown
  /** 脚本写入的参数键值（赋值 / set(...)） */
  effects: Record<string, unknown>
  error?: string
}

interface CallbackDecl {
  script: string
  on?: 'set' | 'press' | 'both'
}

function callbackDeclOf(parm: ParmActionDecl | null | undefined): CallbackDecl | null {
  const raw = parm?.callback
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw === 'string') return raw.trim() ? { script: raw } : null
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>
    const script = typeof o.script === 'string' ? o.script
      : (typeof o.body === 'string' ? o.body : (typeof o.source === 'string' ? o.source : ''))
    if (!script.trim()) return null
    const rawOn = o.on ?? o.trigger
    const on = rawOn === 'set' || rawOn === 'press' || rawOn === 'both' ? rawOn : undefined
    return { script, on }
  }
  return null
}

/** 按顶层 `;` / 换行切语句；引号与括号里的分隔符不算 */
function splitStatements(src: string): string[] {
  const out: string[] = []
  let buf = ''
  let quote = ''
  let depth = 0
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quote) {
      buf += c
      if (c === quote) quote = ''
      continue
    }
    if (c === "'" || c === '"') { quote = c; buf += c; continue }
    if (c === '(') { depth++; buf += c; continue }
    if (c === ')') { depth = Math.max(0, depth - 1); buf += c; continue }
    if (depth === 0 && (c === ';' || c === '\n' || c === '\r')) {
      if (buf.trim()) out.push(buf.trim())
      buf = ''
      continue
    }
    buf += c
  }
  if (buf.trim()) out.push(buf.trim())
  return out
}

/** 切函数实参（顶层逗号）；引号与括号内不算 */
function splitArgs(inner: string): string[] {
  const out: string[] = []
  let buf = ''
  let quote = ''
  let depth = 0
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]
    if (quote) {
      buf += c
      if (c === quote) quote = ''
      continue
    }
    if (c === "'" || c === '"') { quote = c; buf += c; continue }
    if (c === '(' || c === '[' || c === '{') { depth++; buf += c; continue }
    if (c === ')' || c === ']' || c === '}') { depth = Math.max(0, depth - 1); buf += c; continue }
    if (depth === 0 && c === ',') { out.push(buf.trim()); buf = ''; continue }
    buf += c
  }
  if (buf.trim()) out.push(buf.trim())
  return out
}

function unquoteLiteral(text: string): string | null {
  const t = text.trim()
  if (t.length >= 2 && ((t[0] === "'" && t[t.length - 1] === "'") || (t[0] === '"' && t[t.length - 1] === '"'))) {
    return t.slice(1, -1)
  }
  return null
}

function pathCandidates(path: string): string[] {
  const raw = String(path ?? '').trim()
  const stripped = raw.replace(/^(?:\.\.?\/)+/, '')
  const lastSlash = stripped.split('/').pop() || ''
  const lastDot = stripped.split('.').pop() || ''
  return [raw, stripped, lastSlash, lastDot].filter(Boolean)
}

/** 单表达式求值：字符串字面量 / true/false/null / 受限算术 + `ch('key')` 通道 */
function evalCallbackExpr(expr: string, env: { value: unknown; values: Record<string, unknown> }): unknown {
  const text = expr.trim()
  if (!text) throw new Error('回调表达式为空')
  if (text[0] === "'" || text[0] === '"') {
    const lit = unquoteLiteral(text)
    if (lit !== null && !lit.includes(text[0])) return lit
  }
  if (text === 'true') return true
  if (text === 'false') return false
  if (text === 'null') return null
  return evalChannelExpr(text, (name) => {
    if (EXPRESSION_FORBIDDEN_IDENTIFIERS.has(name)) throw new Error(`回调禁止访问标识符「${name}」`)
    if (name === 'value') return Number(env.value ?? 0)
    if (Object.prototype.hasOwnProperty.call(env.values, name)) return Number(env.values[name] ?? 0)
    throw new Error(`回调未知变量「${name}」`)
  }, (path) => {
    for (const candidate of pathCandidates(path)) {
      if (Object.prototype.hasOwnProperty.call(env.values, candidate)) return Number(env.values[candidate] ?? 0)
    }
    throw new Error(`回调 ch() 找不到参数「${String(path)}」`)
  })
}

/**
 * 执行 callback script（真实解释，不 eval / 不 new Function；词法+递归下降来自 core-expr-eval）。
 * 语法（最小但真实）：
 *  · `目标键 = 表达式` 或 `set('目标键', 表达式)` —— 写入 effects（并立即可被后续语句 ch()/变量读到）
 *  · 独立表达式 —— 求值并成为 `result`
 *  · 表达式支持数字/字符串字面量、`+ - * /`、括号、变量（`value` = 本次新值、同节点参数名）、`ch('参数键')`
 * 无 callback 声明 ⇒ `{ ran:false, ok:true, effects:{} }`；声明 `on` 与触发不符 ⇒ 同样不触发。
 */
export function runParmCallback(
  parm: ParmActionDecl | null | undefined,
  ctx: ParmCallbackContext = {},
): ParmCallbackOutcome {
  const decl = callbackDeclOf(parm)
  if (!decl) return { ran: false, ok: true, effects: {} }
  const trigger = ctx.trigger || 'set'
  if (decl.on && decl.on !== 'both' && decl.on !== trigger) return { ran: false, ok: true, effects: {} }

  const working: Record<string, unknown> = { ...(ctx.values || {}) }
  if (ctx.key && trigger !== 'press' && ctx.value !== undefined) working[ctx.key] = ctx.value
  const env = { value: ctx.value, values: working }
  const effects: Record<string, unknown> = {}
  let result: unknown

  const assign = (key: string, val: unknown): void => {
    if (!key) throw new Error('回调赋值目标为空')
    working[key] = val
    effects[key] = val
    result = val
  }

  try {
    for (const rawStmt of splitStatements(decl.script)) {
      let stmt = rawStmt.trim()
      // 去掉行尾 // 注释（只在引号外）
      let quote = ''
      for (let i = 0; i < stmt.length - 1; i++) {
        const c = stmt[i]
        if (quote) { if (c === quote) quote = ''; continue }
        if (c === "'" || c === '"') { quote = c; continue }
        if (c === '/' && stmt[i + 1] === '/') { stmt = stmt.slice(0, i).trim(); break }
      }
      if (!stmt) continue
      const call = /^(?:set|setVal|setval|setParm|setparm)\s*\(([\s\S]*)\)$/.exec(stmt)
      if (call) {
        const args = splitArgs(call[1])
        if (args.length !== 2) throw new Error(`set() 需要 2 个参数: ${stmt}`)
        const rawKey = args[0].trim()
        const key = unquoteLiteral(rawKey) ?? (/^[A-Za-z_][A-Za-z0-9_]*$/.test(rawKey) ? rawKey : null)
        if (key === null) throw new Error(`set() 目标键必须是字符串: ${rawKey}`)
        assign(key, evalCallbackExpr(args[1], env))
        continue
      }
      const asg = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)\s*([\s\S]+)$/.exec(stmt)
      if (asg) {
        assign(asg[1], evalCallbackExpr(asg[2], env))
        continue
      }
      result = evalCallbackExpr(stmt, env)
    }
  } catch (err) {
    return {
      ran: true,
      ok: false,
      result,
      effects,
      error: err instanceof Error ? err.message : String(err),
    }
  }
  return { ran: true, ok: true, result, effects }
}

// ─── 3. Autoscope ───────────────────────────────────────────────────────────

export type AutoscopeAction = 'hide' | 'disable'

export interface AutoscopeState {
  /** 是否声明了 autoscope */
  declared: boolean
  /** 条件是否满足（未声明恒 true） */
  satisfied: boolean
  /** 参数是否可见（hide 档不满足时 false） */
  visible: boolean
  /** 参数是否禁用（disable 档不满足时 true） */
  disabled: boolean
  action: AutoscopeAction
}

interface AutoscopeRule {
  conditions: unknown[]
  action: AutoscopeAction
}

const AUTOSCOPE_ACTION_KEYS = ['action', 'disabled', 'disable', 'hide', 'when', 'conditions']

function autoscopeActionOf(o: Record<string, unknown>): AutoscopeAction {
  if (o.action === 'disable' || o.disabled === true || o.disable === true) return 'disable'
  return 'hide'
}

function autoscopeRuleOf(parm: ParmActionDecl | null | undefined): AutoscopeRule | null {
  const raw = parm?.autoscope
  if (raw === undefined || raw === null) return null
  if (typeof raw === 'boolean') return { conditions: [raw], action: 'hide' }
  if (Array.isArray(raw)) return { conditions: raw, action: 'hide' }
  if (typeof raw === 'string') return { conditions: [raw], action: 'hide' }
  if (typeof raw === 'object') {
    const o = raw as Record<string, unknown>
    const action = autoscopeActionOf(o)
    if ('when' in o) {
      const w = o.when
      return { conditions: Array.isArray(w) ? w : [w], action }
    }
    if (Array.isArray(o.conditions)) return { conditions: o.conditions, action }
    if (typeof o.expr === 'string') return { conditions: [{ expr: o.expr }], action }
    const cond: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(o)) {
      if (!AUTOSCOPE_ACTION_KEYS.includes(k)) cond[k] = v
    }
    return { conditions: [cond], action }
  }
  return null
}

function evalConditionExpr(expr: string, values: Record<string, unknown>): boolean {
  try {
    const num = evalParamExpressionWith(
      expr,
      (name) => Number(values[name] ?? 0),
      (path) => {
        for (const candidate of pathCandidates(path)) {
          if (Object.prototype.hasOwnProperty.call(values, candidate)) return Number(values[candidate] ?? 0)
        }
        return 0
      },
    )
    return num !== 0 && Number.isFinite(num)
  } catch {
    return false
  }
}

function conditionSatisfied(rule: unknown, values: Record<string, unknown>): boolean {
  if (typeof rule === 'boolean') return rule
  if (typeof rule === 'string') {
    if (Object.prototype.hasOwnProperty.call(values, rule)) return Boolean(values[rule])
    return evalConditionExpr(rule, values)
  }
  if (rule === null || rule === undefined) return false
  if (Array.isArray(rule)) return rule.every((r) => conditionSatisfied(r, values))
  if (typeof rule !== 'object') return Boolean(rule)
  const o = rule as Record<string, unknown>
  if (typeof o.expr === 'string') return evalConditionExpr(o.expr, values)
  if (Array.isArray(o.all)) return o.all.every((r) => conditionSatisfied(r, values))
  if (Array.isArray(o.any)) return o.any.some((r) => conditionSatisfied(r, values))
  if (typeof o.key === 'string') {
    const cur = values?.[o.key]
    if ('equals' in o) return Object.is(cur, o.equals)
    if (Array.isArray(o.in)) return o.in.some((v) => Object.is(cur, v))
    if ('notEquals' in o) return !Object.is(cur, o.notEquals)
    return Boolean(cur)
  }
  return false
}

/**
 * Autoscope 判定结果：条件满足 ⇒ visible=true / disabled=false；
 * 条件不满足 ⇒ action=hide: visible=false；action=disable: visible=true & disabled=true。
 * 未声明 autoscope ⇒ declared=false 且恒可见可用。
 */
export function autoscopeStateOf(
  parm: ParmActionDecl | null | undefined,
  values: Record<string, unknown> | undefined,
): AutoscopeState {
  const rule = autoscopeRuleOf(parm)
  if (!rule) return { declared: false, satisfied: true, visible: true, disabled: false, action: 'hide' }
  const vals = values || {}
  const satisfied = rule.conditions.length === 0 ? true : rule.conditions.every((c) => conditionSatisfied(c, vals))
  const visible = satisfied || rule.action !== 'hide'
  const disabled = !satisfied && rule.action === 'disable'
  return { declared: true, satisfied, visible, disabled, action: rule.action }
}

/** 参数当前是否该渲染出来（autoscope 条件不满足且 hide ⇒ false） */
export function autoscopeVisibleOf(
  parm: ParmActionDecl | null | undefined,
  values: Record<string, unknown> | undefined,
): boolean {
  return autoscopeStateOf(parm, values).visible
}

/** 单个参数当下是否参与保存（声明了 autoscope 且条件不满足的隐藏/禁用参数不参与） */
export function isParmSavable(
  parm: ParmActionDecl | null | undefined,
  values: Record<string, unknown> | undefined,
): boolean {
  const st = autoscopeStateOf(parm, values)
  return !st.declared || st.satisfied
}

/**
 * 保存/导出前剔除 autoscope 条件不满足（隐藏或禁用）的参数键。
 * 不在 fields 声明里的键（份数键、元数据键等）原样保留。
 */
export function filterSavableValues(
  fields: readonly ParmActionDecl[] | null | undefined,
  values: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(values || {}) }
  for (const f of fields || []) {
    if (!f || typeof f !== 'object') continue
    const key = typeof f.key === 'string' ? f.key : ''
    if (!key) continue
    if (!isParmSavable(f, values)) delete out[key]
  }
  return out
}
