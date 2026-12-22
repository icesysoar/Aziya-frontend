/**
 * expr-eval.ts — 「数值运算」节点的受限四则表达式求值（**不编译字符串成代码**）
 * ============================================================================
 * 为什么单独一个文件：旧实现是
 *   `new Function(...names, 'return (' + expr + ')')`
 * 外面套一层字符白名单 `/^[\w\s.\+\-\*\/\(\)]+$/`。那道门是纸糊的 —— 白名单里的字符
 * 足够拼出「拿到 Function 构造器 + 造字符串」的 gadget（`.constructor.constructor`、
 * `toString(36)`、`/…/.source`），实测在服务端跑通过并取到 pid / os.platform。
 * 而这个表达式来自工作流数据：谁能保存并触发一张图（群聊调度器、HTTP 触达的编排），
 * 谁就在服务端跑任意 JS ⇒ 远程代码执行。
 *
 * 收口方式只有一种：**词法 + 递归下降**，让「字符串里出现什么」与「能执行什么」彻底脱钩。
 * 这里没有任何 eval / new Function / Function 构造器 / Proxy 缝隙：标识符只会去查表，
 * 函数调用、成员访问、字面量对象、位运算、赋值语法都在这套文法里不存在。
 *
 * 语义与旧实现**逐条对齐**（不多不少）：数字（含 `.5` 这种前导小数点）、变量、
 * 一元正负、`+ - * /`、圆括号；其余字符一律拒绝。
 * ============================================================================
 */

type Tok =
  | { kind: 'num'; value: number; at: number }
  | { kind: 'id'; name: string; at: number }
  | { kind: 'str'; value: string; at: number }
  | { kind: 'op'; op: string; at: number }

const isDigit = (c: string) => c >= '0' && c <= '9'
const isIdentStart = (c: string) => (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c === '_'
const isIdentPart = (c: string) => isIdentStart(c) || isDigit(c)
const isSpace = (c: string) => c === ' ' || c === '\t' || c === '\n' || c === '\r'

/** 报错回显用的 token 原文（不回显求值结果，只回显源码片段） */
const describeTok = (t: Tok): string =>
  t.kind === 'id' ? t.name : t.kind === 'num' ? String(t.value) : t.kind === 'str' ? JSON.stringify(t.value) : t.op

function tokenize(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (isSpace(c)) { i++; continue }
    if (isDigit(c) || c === '.') {
      let j = i
      let dot = false
      while (j < src.length) {
        const d = src[j]
        if (isDigit(d)) { j++; continue }
        if (d === '.' && !dot) { dot = true; j++; continue }
        break
      }
      // 指数尾（旧实现交给 JS 数字字面量，`2e3` 是能算的 —— 语义要对齐，不能悄悄收窄）
      if (j < src.length && (src[j] === 'e' || src[j] === 'E')) {
        let k = j + 1
        if (src[k] === '+' || src[k] === '-') k++
        if (isDigit(src[k] || '')) { while (k < src.length && isDigit(src[k])) k++; j = k }
      }
      const text = src.slice(i, j)
      if (text === '.') throw new Error(`非法字符「.」（第 ${i + 1} 个字符）`)
      const value = Number(text)
      if (Number.isNaN(value)) throw new Error(`非法数字「${text}」（第 ${i + 1} 个字符）`)
      out.push({ kind: 'num', value, at: i })
      i = j
      continue
    }
    if (isIdentStart(c)) {
      let j = i
      while (j < src.length && isIdentPart(src[j])) j++
      out.push({ kind: 'id', name: src.slice(i, j), at: i })
      i = j
      continue
    }
    if (c === "'" || c === '"') {
      const quote = c
      let j = i + 1
      let text = ''
      while (j < src.length && src[j] !== quote) {
        text += src[j]
        j++
      }
      if (j >= src.length) throw new Error(`字符串未闭合「${quote}」（第 ${i + 1} 个字符）`)
      out.push({ kind: 'str', value: text, at: i })
      i = j + 1
      continue
    }
    if (c === '(' || c === ')' || c === '+' || c === '-' || c === '*' || c === '/') {
      out.push({ kind: 'op', op: c, at: i })
      i++
      continue
    }
    throw new Error(`非法字符「${c}」（第 ${i + 1} 个字符）`)
  }
  return out
}

/**
 * 求值 `expr`；变量取值由 `readVar` 提供（调用方负责 Number 化）。
 * 语法错误 / 多余内容 / 结果非有限数值 → 抛 Error，消息带定位，由执行器转成
 * `[数值运算失败] …`（与旧实现的失败口径一致）。
 */
export function evalNumericExpr(expr: string, readVar: (name: string) => number): number {
  return evalExpr(expr, readVar, null)
}

/**
 * 通道表达式求值：在 `evalNumericExpr` 基础上允许 `ch('节点ID/参数名')`。
 * `resolveChannel` 负责把路径折成数值；循环引用与缺失节点都会抛 Error。
 */
export function evalChannelExpr(
  expr: string,
  readVar: (name: string) => number,
  resolveChannel: (path: string) => number,
): number {
  return evalExpr(expr, readVar, resolveChannel)
}

function evalExpr(
  expr: string,
  readVar: (name: string) => number,
  resolveChannel: ((path: string) => number) | null,
): number {
  const t = tokenize(String(expr ?? ''))
  let p = 0
  const peek = (): Tok | undefined => t[p]

  const parseExpr = (): number => {
    let v = parseTerm()
    for (;;) {
      const x = peek()
      if (!x || x.kind !== 'op' || (x.op !== '+' && x.op !== '-')) break
      p++
      const r = parseTerm()
      v = x.op === '+' ? v + r : v - r
    }
    return v
  }
  const parseTerm = (): number => {
    let v = parseUnary()
    for (;;) {
      const x = peek()
      if (!x || x.kind !== 'op' || (x.op !== '*' && x.op !== '/')) break
      p++
      const r = parseUnary()
      v = x.op === '*' ? v * r : v / r
    }
    return v
  }
  const parseUnary = (): number => {
    const x = peek()
    if (x && x.kind === 'op' && (x.op === '-' || x.op === '+')) {
      p++
      const v = parseUnary()
      return x.op === '-' ? -v : v
    }
    return parsePrimary()
  }
  const parseStringArg = (): string => {
    const x = peek()
    if (!x || x.kind !== 'str') throw new Error(`ch() 参数必须是字符串（第 ${x ? x.at : -1} 个字符）`)
    p++
    return x.value
  }
  const parsePrimary = (): number => {
    const x = peek()
    if (!x) throw new Error('表达式意外结束')
    if (x.kind === 'num') { p++; return x.value }
    if (x.kind === 'str') throw new Error(`不允许独立字符串（第 ${x.at + 1} 个字符）`)
    // 标识符**只查表**：拿不到任何对象、任何函数 —— 这是整件事的意义所在
    if (x.kind === 'id') {
      p++
      const next = peek()
      if (next && next.kind === 'op' && next.op === '(') {
        p++
        if (x.name !== 'ch') throw new Error(`未知函数「${x.name}」（第 ${x.at + 1} 个字符）`)
        if (!resolveChannel) throw new Error(`不支持通道表达式（第 ${x.at + 1} 个字符）`)
        const path = parseStringArg()
        const close = peek()
        if (!close || close.kind !== 'op' || close.op !== ')') throw new Error(`缺少右括号「)」（第 ${x.at + 1} 个字符之后）`)
        p++
        return resolveChannel(path)
      }
      return readVar(x.name)
    }
    if (x.kind === 'op' && x.op === '(') {
      p++
      const v = parseExpr()
      const close = peek()
      if (!close || close.kind !== 'op' || close.op !== ')') throw new Error(`缺少右括号「)」（第 ${x.at + 1} 个字符之后）`)
      p++
      return v
    }
    throw new Error(`无法解析「${describeTok(x)}」（第 ${x.at + 1} 个字符）`)
  }

  const value = parseExpr()
  if (p < t.length) {
    const x = t[p]
    throw new Error(`多余内容「${describeTok(x)}」（第 ${x.at + 1} 个字符）`)
  }
  if (!Number.isFinite(value)) throw new Error('结果非有限数值')
  return value
}

/** C01：表达式参数禁访问的宿主标识符（window/document/process 一族；只查表，永远拿不到对象） */
export const EXPRESSION_FORBIDDEN_IDENTIFIERS: ReadonlySet<string> = new Set([
  'window', 'document', 'process', 'globalThis', 'global', 'self', 'top', 'parent', 'frames',
  'require', 'module', 'exports', '__dirname', '__filename', 'eval', 'Function',
  'constructor', 'prototype', '__proto__', 'this',
])

/**
 * C01 表达式参数求值：沿用受限词法+递归下降（evalExpr，不 eval / 不 new Function）。
 * 变量只从传入的 vars 表读；未声明名字按 0（与 executors 的数值运算旧口径一致），
 * 但 window/document/process 等宿主标识符一律先拒绝 —— 表达式里永远拿不到宿主对象。
 * `resolveChannel` 提供 `ch('节点/参数')` 通道引用（可省略，省略时 ch() 报不支持）。
 */
export function evalParamExpressionWith(
  expr: string,
  readVar: (name: string) => number,
  resolveChannel?: (path: string) => number,
): number {
  return evalExpr(String(expr ?? ''), (name) => {
    if (EXPRESSION_FORBIDDEN_IDENTIFIERS.has(name)) throw new Error(`表达式禁止访问「${name}」`)
    return Number(readVar(name))
  }, resolveChannel ?? null)
}

export function evalParamExpression(
  expr: string,
  vars: Record<string, unknown> = {},
  resolveChannel?: (path: string) => number,
): number {
  return evalParamExpressionWith(expr, (name) => {
    const v = vars && Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : undefined
    return Number(v ?? 0)
  }, resolveChannel)
}

export interface NodeExpressionContext {
  nodeId: string
  node: unknown
  nodeMap: Map<string, unknown>
  resolved: Map<string, Record<string, unknown>>
  visiting: Set<string>
}

/**
 * 解析一个节点的 widgetValues；`data.expressions` 里的键会用通道表达式求值。
 * 没有表达式时返回原 widgetValues（不复制，保持既有引用语义）。
 */
export function resolveNodeWidgetValues(
  nodeId: string,
  node: unknown,
  nodeMap: Map<string, unknown>,
  resolved: Map<string, Record<string, unknown>> = new Map(),
  visiting: Set<string> = new Set(),
): Record<string, unknown> {
  const data = node && typeof node === 'object' ? (node as Record<string, unknown>).data : undefined
  const widgetValues = ((data && typeof data === 'object' ? (data as Record<string, unknown>).widgetValues : undefined) as Record<string, unknown> | undefined) || {}
  const expressions = ((data && typeof data === 'object' ? (data as Record<string, unknown>).expressions : undefined) as Record<string, unknown> | undefined) || {}
  if (!Object.keys(expressions).length) return widgetValues as Record<string, unknown>

  if (visiting.has(nodeId)) {
    const err = new Error(`表达式循环引用: ${nodeId}`)
    ;(err as { reason?: string }).reason = 'expression-cycle'
    throw err
  }
  visiting.add(nodeId)

  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(widgetValues)) out[key] = value

  for (const [key, expr] of Object.entries(expressions)) {
    if (typeof expr !== 'string' || !expr) continue
    out[key] = evalChannelExpr(expr, (name) => {
      if (name === key) return Number(widgetValues[key] ?? 0)
      if (Object.prototype.hasOwnProperty.call(out, name)) return Number(out[name] ?? 0)
      return Number(widgetValues[name] ?? 0)
    }, (path) => {
      const idx = path.indexOf('/')
      if (idx <= 0) throw new Error(`非法通道路径「${path}」`)
      const targetId = path.slice(0, idx)
      const paramName = path.slice(idx + 1)
      if (targetId === nodeId) return Number(widgetValues[paramName] ?? 0)
      const target = nodeMap.get(targetId)
      if (!target) throw new Error(`通道引用找不到节点「${targetId}」`)
      const targetValues = resolveNodeWidgetValues(targetId, target, nodeMap, resolved, visiting)
      if (targetValues[paramName] === undefined || targetValues[paramName] === null) {
        throw new Error(`通道引用找不到参数「${targetId}/${paramName}」`)
      }
      return Number(targetValues[paramName])
    })
  }

  visiting.delete(nodeId)
  resolved.set(nodeId, out)
  return out
}
