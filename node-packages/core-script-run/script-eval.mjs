// core.script.run 的受限脚本解释器：真解释执行，不 eval / 不 new Function，零宿主访问
// 语法：可选 `return` + 表达式；可用 input / IN / value、字面量、四则、比较、三元、数组/对象、白名单函数

const tokenize = (src) => {
  const out = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (/\s/.test(c)) { i++; continue }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let n = ''
      while (i < src.length && /[0-9.]/.test(src[i])) n += src[i++]
      const num = Number(n)
      if (!Number.isFinite(num)) throw new Error(`非法数字：${n}`)
      out.push({ kind: 'num', value: num }); continue
    }
    if (c === '"' || c === "'") {
      const quote = c; i++; let s = ''
      while (i < src.length && src[i] !== quote) {
        if (src[i] === '\\' && i + 1 < src.length) {
          const e = src[++i]
          s += e === 'n' ? '\n' : e === 't' ? '\t' : e
        } else s += src[i]
        i++
      }
      if (i >= src.length) throw new Error('字符串没有闭合')
      i++; out.push({ kind: 'str', value: s }); continue
    }
    if (/[A-Za-z_$]/.test(c)) {
      let w = ''
      while (i < src.length && /[A-Za-z0-9_$]/.test(src[i])) w += src[i++]
      out.push({ kind: 'id', value: w }); continue
    }
    const two = src.slice(i, i + 2)
    if (['===', '!==', '==', '!=', '<=', '>=', '&&', '||'].includes(two)) {
      out.push({ kind: 'op', value: two }); i += 2; continue
    }
    if ('+-*/%<>=?!.,:()[]{}'.includes(c)) { out.push({ kind: 'op', value: c }); i++; continue }
    throw new Error(`不支持的字符：${c}`)
  }
  out.push({ kind: 'eof', value: '' })
  return out
}

const CALLABLES = {
  len: (v) => (Array.isArray(v) || typeof v === 'string' ? v.length : String(v ?? '').length),
  upper: (v) => String(v ?? '').toUpperCase(),
  lower: (v) => String(v ?? '').toLowerCase(),
  String: (v) => String(v ?? ''),
  Number: (v) => Number(v),
  json: (v) => JSON.stringify(v ?? null),
}

export function evalScript(source, input) {
  const text = String(source ?? '').trim()
  if (!text) throw new Error('代码为空')
  const body = text.startsWith('return ') || text.startsWith('return\t') || text.startsWith('return\n')
    ? text.slice(6).trim() : text
  if (/^\s*return\b/.test(body)) throw new Error('只支持单条 return 表达式')
  const toks = tokenize(body)
  let pos = 0
  const peek = () => toks[pos]
  const take = () => toks[pos++]
  const accept = (v) => { if (peek().value === v) { pos++; return true } return false }
  const expect = (v) => { if (!accept(v)) throw new Error(`缺少 ${v}`) }

  const parseExpr = () => parseTernary()
  const parseTernary = () => {
    const cond = parseOr()
    if (accept('?')) {
      const yes = parseExpr()
      expect(':')
      return cond ? yes : parseTernary()
    }
    return cond
  }
  const parseOr = () => {
    let left = parseAnd()
    while (accept('||')) { const right = parseAnd(); left = left || right }
    return left
  }
  const parseAnd = () => {
    let left = parseEq()
    while (accept('&&')) { const right = parseEq(); left = left && right }
    return left
  }
  const parseEq = () => {
    let left = parseCmp()
    while (['===', '!==', '==', '!='].includes(peek().value)) {
      const op = take().value
      const right = parseCmp()
      left = op === '===' || op === '==' ? left === right : left !== right
    }
    return left
  }
  const parseCmp = () => {
    let left = parseAdd()
    while (['<', '<=', '>', '>='].includes(peek().value)) {
      const op = take().value
      const right = parseAdd()
      left = op === '<' ? left < right : op === '<=' ? left <= right : op === '>' ? left > right : left >= right
    }
    return left
  }
  const parseAdd = () => {
    let left = parseMul()
    while (accept('+') || accept('-')) {
      const op = toks[pos - 1].value
      const right = parseMul()
      left = op === '+' ? left + right : left - right
    }
    return left
  }
  const parseMul = () => {
    let left = parseUnary()
    while (accept('*') || accept('/') || accept('%')) {
      const op = toks[pos - 1].value
      const right = parseUnary()
      if ((op === '/' || op === '%') && Number(right) === 0) throw new Error('除数不能为 0')
      left = op === '*' ? left * right : op === '/' ? left / right : left % right
    }
    return left
  }
  const parseUnary = () => {
    if (accept('-')) return -parseUnary()
    if (accept('!')) return !parseUnary()
    return parsePostfix()
  }
  const parsePostfix = () => {
    let node = parsePrimary()
    while (accept('.') || accept('[')) {
      const isBracket = toks[pos - 1].value === '['
      const key = isBracket ? parseExpr() : (take().kind === 'id' ? toks[pos - 1].value : (() => { throw new Error('属性名非法') })())
      if (isBracket) expect(']')
      if (node == null) throw new Error(`无法读取空值的属性：${String(key)}`)
      node = node[key]
    }
    return node
  }
  const parsePrimary = () => {
    const t = take()
    if (t.kind === 'num' || t.kind === 'str') return t.value
    if (t.kind === 'op' && t.value === '(') {
      const v = parseExpr(); expect(')'); return v
    }
    if (t.kind === 'op' && t.value === '[') {
      const arr = []
      while (peek().value !== ']') { arr.push(parseExpr()); if (!accept(',')) break }
      expect(']'); return arr
    }
    if (t.kind === 'op' && t.value === '{') {
      const obj = {}
      while (peek().value !== '}') {
        const keyTok = take()
        const key = keyTok.kind === 'id' || keyTok.kind === 'str' ? keyTok.value : (() => { throw new Error('对象键非法') })()
        expect(':')
        obj[key] = parseExpr()
        if (!accept(',')) break
      }
      expect('}'); return obj
    }
    if (t.kind === 'id') {
      if (t.value === 'true') return true
      if (t.value === 'false') return false
      if (t.value === 'null') return null
      if (t.value === 'input' || t.value === 'IN' || t.value === 'value') return input
      if (accept('(')) {
        const fn = CALLABLES[t.value]
        if (!fn) throw new Error(`未知函数：${t.value}（可用 ${Object.keys(CALLABLES).join('、')}）`)
        const args = []
        while (peek().value !== ')') { args.push(parseExpr()); if (!accept(',')) break }
        expect(')')
        if (args.length !== 1) throw new Error(`函数 ${t.value} 只接受 1 个参数`)
        return fn(args[0])
      }
      throw new Error(`未知标识符：${t.value}（可用 input / IN / value）`)
    }
    throw new Error(`无法解析：${t.value || '结尾'}`)
  }
  const value = parseExpr()
  if (peek().kind !== 'eof') throw new Error(`多余内容：${peek().value}`)
  return value
}
