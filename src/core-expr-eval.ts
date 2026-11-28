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
  | { kind: 'op'; op: string; at: number }

const isDigit = (c: string) => c >= '0' && c <= '9'
const isIdentStart = (c: string) => (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c === '_'
const isIdentPart = (c: string) => isIdentStart(c) || isDigit(c)
const isSpace = (c: string) => c === ' ' || c === '\t' || c === '\n' || c === '\r'

/** 报错回显用的 token 原文（不回显求值结果，只回显源码片段） */
const describeTok = (t: Tok): string =>
  t.kind === 'id' ? t.name : t.kind === 'num' ? String(t.value) : t.op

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
  const parsePrimary = (): number => {
    const x = peek()
    if (!x) throw new Error('表达式意外结束')
    if (x.kind === 'num') { p++; return x.value }
    // 标识符**只查表**：拿不到任何对象、任何函数 —— 这是整件事的意义所在
    if (x.kind === 'id') { p++; return readVar(x.name) }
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
