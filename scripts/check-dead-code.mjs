// T3 · 死导出/死文件棘轮闸（零依赖）。
// 口径：静态解析 src/ 与 scripts/ 下 TS/Vue/JS 源码的 import/export/require/动态 import/re-export
// 引用图；无人引用的导出与无人引用且非入口的文件计入清单；默认阈值 = 首轮实测死代码数（只许减不许增）。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SCAN_DIRS = ['src', 'scripts']
const SOURCE_EXTS = new Set(['.ts', '.tsx', '.mts', '.cts', '.mjs', '.cjs', '.js', '.jsx', '.vue'])
// §7.5 黏菌规则禁扫区：命中即整棵子树跳过，不读不写
const FORBIDDEN_DIRS = new Set(['node_modules', 'out', 'build', '.scratch', '.tmp', '.git'])

// 棘轮阈值：并发提交 ec0f494（GPU 沙盒守卫测试）+ 波2 五票合入主仓后的实测上界，
// 由 `node scripts/check-dead-code.mjs --root <主仓> --check --quiet` 得出：
// scannedFiles=1167, deadExports=1771, deadFiles=46, forbiddenSkipped=1（相对 1769 新增两枚
// 真实死导出：ec0f494 的 GPU 沙盒守卫测试与波2 T8
// src/opt-error-branch.test.ts::assertErrorBranches，即第 1770、1771 项）。
// 干净检出不含本机样包时 deadExports <= 1771，同样满足此上界；之后只许减不许增；
// 不得通过放宽判定口径或扩大入口白名单来「达标」，只能删除真实死代码后同步下调此常量。
const DEFAULT_RATCHET = Object.freeze({ deadExports: 1771, deadFiles: 46 })

// ---------------- 轻量词法器（去注释、保留字符串字面量） ----------------

const IDENT_START = /[A-Za-z_$]/
const IDENT_PART = /[A-Za-z0-9_$]/
const VALUE_BEFORE_REGEX = new Set([
  'return', 'of', 'in', 'case', 'typeof', 'yield', 'await', 'new', 'delete', 'void',
  'throw', 'else', 'do', 'instanceof', 'const', 'let', 'var',
])

function decodeString(raw) {
  return raw.replace(/\\(x[0-9a-fA-F]{2}|u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|.)/g, (_, esc) => {
    if (esc[0] === 'x') return String.fromCharCode(parseInt(esc.slice(1), 16))
    if (esc[0] === 'u') {
      const hex = esc[1] === '{' ? esc.slice(2, -1) : esc.slice(1)
      return String.fromCodePoint(parseInt(hex, 16))
    }
    return { n: '\n', r: '\r', t: '\t', '0': '\0' }[esc] ?? esc
  })
}

function tokenize(text) {
  const tokens = []
  let i = 0
  let line = 1
  const n = text.length
  const push = (t, v, ln) => tokens.push({ t, v, line: ln })

  while (i < n) {
    const ch = text[i]
    if (ch === '\n') { line++; i++; continue }
    if (/\s/.test(ch)) { i++; continue }
    if (ch === '/' && text[i + 1] === '/') {
      i += 2
      while (i < n && text[i] !== '\n') i++
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      i += 2
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] === '\n') line++
        i++
      }
      i += 2
      continue
    }
    if (ch === '"' || ch === "'") {
      const startLine = line
      const quote = ch
      let j = i + 1
      let raw = ''
      while (j < n && text[j] !== quote) {
        if (text[j] === '\\' && j + 1 < n) {
          raw += text[j] + text[j + 1]
          if (text[j + 1] === '\n') line++
          j += 2
        } else {
          if (text[j] === '\n') line++
          raw += text[j]
          j++
        }
      }
      i = Math.min(j + 1, n)
      push('str', decodeString(raw), startLine)
      continue
    }
    if (ch === '`') {
      const startLine = line
      let j = i + 1
      let exprDepth = 0
      while (j < n) {
        const c = text[j]
        if (c === '\\' && j + 1 < n) { j += 2; continue }
        if (c === '\n') line++
        if (exprDepth === 0) {
          if (c === '`') { j++; break }
          if (c === '$' && text[j + 1] === '{') { exprDepth = 1; j += 2; continue }
        } else {
          if (c === '{') exprDepth++
          else if (c === '}') exprDepth--
          else if (c === '"' || c === "'" || c === '`') {
            const q = c
            j++
            while (j < n && text[j] !== q) {
              if (text[j] === '\\') j++
              else if (text[j] === '\n') line++
              j++
            }
          }
        }
        j++
      }
      i = j
      push('template', '', startLine)
      continue
    }
    if (ch === '/') {
      // 粗略正则字面量识别，防止正则中的引号/斜杠污染词法流
      const prev = tokens[tokens.length - 1]
      const canStartRegex = !prev || (prev.t === 'punct' && ![')', ']', '}', '++', '--'].includes(prev.v)) ||
        (prev.t === 'word' && VALUE_BEFORE_REGEX.has(prev.v))
      if (canStartRegex) {
        const startLine = line
        let j = i + 1
        let inClass = false
        let closed = false
        while (j < n && text[j] !== '\n') {
          if (text[j] === '\\') { j += 2; continue }
          if (text[j] === '[') inClass = true
          else if (text[j] === ']') inClass = false
          else if (text[j] === '/' && !inClass) { closed = true; j++; break }
          j++
        }
        if (closed) {
          while (j < n && IDENT_PART.test(text[j])) j++
          i = j
          push('regex', '', startLine)
          continue
        }
      }
      push('punct', '/', line)
      i++
      continue
    }
    if (IDENT_START.test(ch)) {
      const startLine = line
      let j = i + 1
      while (j < n && IDENT_PART.test(text[j])) j++
      push('word', text.slice(i, j), startLine)
      i = j
      continue
    }
    const startLine = line
    push('punct', ch, startLine)
    i++
  }
  return tokens
}

// ---------------- Vue SFC 拆块 ----------------

function vueSegments(text) {
  const scripts = []
  let template = ''
  const re = /<(script|template)\b([^>]*)>([\s\S]*?)<\/\1>/gi
  let m
  while ((m = re.exec(text)) !== null) {
    const offsetLine = text.slice(0, m.index).split('\n').length
    if (m[1].toLowerCase() === 'template') {
      template += m[3].replace(/<!--[\s\S]*?-->/g, ' ')
    } else {
      scripts.push({ code: m[3], offsetLine })
    }
  }
  return { scripts, template }
}

function parseModule(tokens, templateText = '') {
  const imports = []
  const exports = []
  const dynamicSpecs = []
  const requireSpecs = []
  const globPatterns = []
  const stringLiterals = []
  let hasCjsExport = false
  const templateIdents = new Set()
  if (templateText) {
    for (const w of templateText.match(/[A-Za-z_$][A-Za-z0-9_$]*/g) ?? []) templateIdents.add(w)
  }

  const isWord = (idx, w) => tokens[idx]?.t === 'word' && tokens[idx].v === w
  const isPunct = (idx, p) => tokens[idx]?.t === 'punct' && tokens[idx].v === p

  const parseBracedSpecifiers = (start, end) => {
    const out = []
    let p = start
    while (p < end) {
      if (isWord(p, 'type')) { p++; continue }
      if (tokens[p]?.t !== 'word') { p++; continue }
      const imported = tokens[p].v
      p++
      let local = imported
      if (isWord(p, 'as') && tokens[p + 1]?.t === 'word') {
        local = tokens[p + 1].v
        p += 2
      }
      out.push({ imported, local })
      while (p < end && !isPunct(p, ',')) p++
      if (isPunct(p, ',')) p++
    }
    return out
  }

  const DECL_KEYWORDS = new Set(['const', 'let', 'var', 'function', 'async', 'class', 'interface', 'type', 'enum', 'declare', 'export', 'import'])
  const parseDeclaratorNames = (start, kw) => {
    // function/class/interface/type/enum 只声明一个具名符号，其后是参数或类型体
    if (kw !== 'const' && kw !== 'let' && kw !== 'var') {
      return tokens[start]?.t === 'word' ? [tokens[start].v] : []
    }
    // const/let/var：逐逗号解析绑定名，跳过类型标注（: ...）与初始化表达式（= ...）
    const names = []
    let p = start
    while (p < tokens.length) {
      if (tokens[p]?.t !== 'word' || DECL_KEYWORDS.has(tokens[p].v)) break
      names.push(tokens[p].v)
      p++
      let depth = 0
      let angle = 0
      let inType = false
      while (p < tokens.length) {
        const tk = tokens[p]
        if (tk.t === 'punct') {
          if (['(', '[', '{'].includes(tk.v)) depth++
          else if ([')', ']', '}'].includes(tk.v)) {
            if (depth === 0) break
            depth--
          } else if (depth === 0 && tk.v === ':') inType = true
          else if (depth === 0 && tk.v === '=') { inType = false; angle = 0 }
          else if (depth === 0 && inType && tk.v === '<') angle++
          else if (depth === 0 && inType && tk.v === '>') angle = Math.max(0, angle - 1)
          else if (depth === 0 && angle === 0 && tk.v === ',') { p++; break }
          else if (depth === 0 && angle === 0 && tk.v === ';') return names
        } else if (depth === 0 && angle === 0 && tk.t === 'word' && DECL_KEYWORDS.has(tk.v)) break
        p++
      }
      if (tokens[p]?.t === 'punct' && [')', '}'].includes(tokens[p].v)) break
    }
    return names
  }

  for (let p = 0; p < tokens.length; p++) {
    if (tokens[p].t === 'str') stringLiterals.push(tokens[p].v)
    // module.exports / exports.foo → CJS 模块，豁免死文件判定
    if (isWord(p, 'module') && isPunct(p + 1, '.') && isWord(p + 2, 'exports')) hasCjsExport = true
    if (isWord(p, 'exports') && isPunct(p + 1, '.') && tokens[p + 2]?.t === 'word') hasCjsExport = true

    // require('...')
    if (isWord(p, 'require') && isPunct(p + 1, '(') && tokens[p + 2]?.t === 'str') {
      requireSpecs.push(tokens[p + 2].v)
      p += 2
      continue
    }
    if (isWord(p, 'import')) {
      if (isPunct(p + 1, '(')) {
        // 动态 import（字面量 specifier）
        const spec = tokens[p + 2]?.t === 'str' ? tokens[p + 2].v : null
        if (spec) dynamicSpecs.push(spec)
        continue
      }
      if (isWord(p + 1, '.') && isWord(p + 2, 'meta') && isWord(p + 3, '.') && isWord(p + 4, 'glob')) {
        const spec = tokens[p + 5]?.t === 'str' ? tokens[p + 5].v : null
        if (spec) globPatterns.push(spec)
        continue
      }
      // 静态 import：找 from 'spec' 或直接 import 'spec'
      let q = p + 1
      let fromIdx = -1
      let strIdx = -1
      while (q < tokens.length && !isPunct(q, ';')) {
        if (isWord(q, 'from') && tokens[q + 1]?.t === 'str') { fromIdx = q; strIdx = q + 1; break }
        if (tokens[q]?.t === 'str' && q === p + 1) { strIdx = q; break }
        if (isWord(q, 'import') || isWord(q, 'export')) break
        q++
      }
      if (strIdx < 0) continue
      const spec = tokens[strIdx].v
      const clauseEnd = fromIdx > 0 ? fromIdx : strIdx
      const named = []
      let defaultBinding = null
      let namespaceBinding = null
      let c = p + 1
      if (c < clauseEnd && tokens[c]?.t === 'word' && tokens[c].v !== 'type') {
        if (isPunct(c + 1, ',') || isWord(c + 1, 'from')) defaultBinding = tokens[c].v
      }
      if (isPunct(c, '{') || (isWord(c, 'type') && isPunct(c + 1, '{'))) {
        const open = isPunct(c, '{') ? c : c + 1
        let depth = 0
        let close = -1
        for (let k = open; k < clauseEnd; k++) {
          if (isPunct(k, '{')) depth++
          else if (isPunct(k, '}') && --depth === 0) { close = k; break }
        }
        if (close > 0) named.push(...parseBracedSpecifiers(open + 1, close))
      }
      if (isPunct(c, '*')) {
        const asIdx = isWord(c + 1, 'as') ? c + 2 : c + 1
        if (tokens[asIdx]?.t === 'word') namespaceBinding = tokens[asIdx].v
      }
      imports.push({ spec, defaultBinding, namespaceBinding, named, all: Boolean(namespaceBinding) })
      p = strIdx
      continue
    }
    if (isWord(p, 'export')) {
      const q = p + 1
      if (isWord(q, 'default')) {
        exports.push({ name: 'default', kind: 'own', line: tokens[q].line })
        continue
      }
      if (isPunct(q, '*')) {
        let r = q + 1
        let alias = null
        if (isWord(r, 'as') && tokens[r + 1]?.t === 'word') { alias = tokens[r + 1].v; r += 2 }
        if (isWord(r, 'from') && tokens[r + 1]?.t === 'str') {
          exports.push({ name: alias ?? '*', kind: alias ? 'reexport-ns' : 'reexport-star', spec: tokens[r + 1].v, line: tokens[q].line })
          p = r + 1
        }
        continue
      }
      if (isPunct(q, '{') || (isWord(q, 'type') && isPunct(q + 1, '{'))) {
        const open = isPunct(q, '{') ? q : q + 1
        let depth = 0
        let close = -1
        for (let k = open; k < tokens.length; k++) {
          if (isPunct(k, '{')) depth++
          else if (isPunct(k, '}') && --depth === 0) { close = k; break }
        }
        if (close < 0) continue
        let fromSpec = null
        if (isWord(close + 1, 'from') && tokens[close + 2]?.t === 'str') fromSpec = tokens[close + 2].v
        const items = parseBracedSpecifiers(open + 1, close)
        for (const item of items) {
          exports.push({ name: item.local, local: item.imported, kind: fromSpec ? 'reexport-named' : 'local-alias', spec: fromSpec, line: tokens[q].line })
        }
        p = fromSpec ? close + 2 : close
        continue
      }
      // export (declare) (async) function/class/const/let/var/interface/type/enum
      let r = q
      if (isWord(r, 'declare')) r++
      if (isWord(r, 'async')) r++
      const kw = tokens[r]?.t === 'word' ? tokens[r].v : ''
      if (['const', 'let', 'var', 'function', 'class', 'interface', 'type', 'enum'].includes(kw)) {
        const names = parseDeclaratorNames(r + 1, kw)
        for (const name of names) exports.push({ name, kind: 'own', line: tokens[r].line })
      }
    }
  }
  return { imports, exports, dynamicSpecs, requireSpecs, globPatterns, stringLiterals, hasCjsExport, templateIdents }
}

// ---------------- 文件收集与 specifier 解析 ----------------

function isForbiddenDir(name) {
  return FORBIDDEN_DIRS.has(name) || name.startsWith('dist')
}

function collectSourceFiles(root) {
  const files = []
  const forbiddenSkipped = []
  const walk = (dir, relDir) => {
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name
      const abs = path.join(dir, ent.name)
      if (ent.isDirectory()) {
        if (isForbiddenDir(ent.name)) { forbiddenSkipped.push(rel + '/'); continue }
        walk(abs, rel)
      } else if (ent.isFile() && SOURCE_EXTS.has(path.extname(ent.name)) && !ent.name.endsWith('.d.ts')) {
        files.push(rel)
      }
    }
  }
  for (const d of SCAN_DIRS) {
    const abs = path.join(root, d)
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) walk(abs, d)
  }
  files.sort()
  forbiddenSkipped.sort()
  return { files, forbiddenSkipped }
}

function resolveSpec(root, fromRel, spec) {
  if (!spec || spec.startsWith('node:') || spec.includes('\0')) return null
  let base
  if (spec.startsWith('@/')) base = path.posix.join('src', spec.slice(2))
  else if (spec.startsWith('/')) base = spec.replace(/^\/+/, '')
  else if (spec.startsWith('.')) base = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), spec))
  else return null
  // 目录化的 glob 模式不解析
  if (/[*?]/.test(base)) return null
  const candidates = [base]
  const ext = path.posix.extname(base)
  if (ext) {
    if (['.js', '.jsx', '.mjs', '.cjs'].includes(ext)) candidates.push(base.slice(0, -ext.length) + '.ts')
    candidates.push(base.slice(0, -ext.length))
  } else {
    for (const e of ['.ts', '.tsx', '.mts', '.cts', '.mjs', '.cjs', '.js', '.jsx', '.vue']) candidates.push(base + e)
    for (const e of ['.ts', '.tsx', '.mjs', '.cjs', '.js', '.vue']) candidates.push(`${base}/index${e}`)
  }
  for (const c of candidates) {
    const abs = path.join(root, c)
    if (filesSetHas(c)) return c
    void abs
  }
  return null
}

let CURRENT_FILES = new Set()
function filesSetHas(rel) { return CURRENT_FILES.has(rel) }

function readAnchorTexts(root) {
  const names = ['package.json', 'vite.config.ts', 'vitest.config.ts', 'src/vitest.config.ts', 'index.html', 'src/index.html']
  const out = []
  for (const name of names) {
    const abs = path.join(root, name)
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) out.push({ name, text: fs.readFileSync(abs, 'utf8') })
  }
  return out
}

function collectEntries(root, fileSet, parsed) {
  const entries = new Set()
  const incoming = new Set()
  const bareNameIndex = new Map()
  for (const f of fileSet) {
    const bare = path.posix.basename(f)
    if (!bareNameIndex.has(bare)) bareNameIndex.set(bare, [])
    bareNameIndex.get(bare).push(f)
  }

  // 1) 配置/HTML 中的路径引用与 package.json scripts 命令里的路径 token
  for (const { name, text } of readAnchorTexts(root)) {
    const anchorDir = path.posix.dirname(name)
    for (const m of text.matchAll(/['"`]([^'"`\n]{1,240})['"`]/g)) {
      const raw = m[1].trim()
      if (!raw) continue
      for (const candidate of [raw, raw.replace(/^\.\//, '')]) {
        const rel = candidate.startsWith('.') || candidate.startsWith('@/') || candidate.startsWith('/')
          ? (resolveSpec(root, '.', candidate) ?? (anchorDir === '.' ? null : resolveSpec(root, anchorDir, candidate)))
          : null
        if (rel) { incoming.add(rel); entries.add(rel) }
      }
      const bare = path.posix.basename(raw)
      if (SOURCE_EXTS.has(path.posix.extname(bare))) {
        for (const f of bareNameIndex.get(bare) ?? []) { incoming.add(f); entries.add(f) }
      }
    }
    if (name === 'package.json') {
      try {
        const pkg = JSON.parse(text)
        for (const cmd of Object.values(pkg.scripts ?? {})) {
          if (typeof cmd !== 'string') continue
          for (const token of cmd.split(/\s+/)) {
            const clean = token.replace(/^['"]|['"]$/g, '')
            const rel = resolveSpec(root, '.', clean)
            if (rel) { incoming.add(rel); entries.add(rel) }
          }
        }
      } catch { /* 配置损坏时不阻断扫描 */ }
    }
  }

  // 2) 代码片段中的字符串路径 / 裸文件名：注册表或构建清单的动态加载锚点（保守计入入边）
  for (const info of parsed.values()) {
    for (const tk of info.stringLiterals) {
      const s = tk.trim()
      if (!s || SOURCE_EXTS.has(path.posix.extname(s)) === false) continue
      const rel = resolveSpec(root, '.', s)
      if (rel) incoming.add(rel)
      const bare = path.posix.basename(s)
      if (!s.includes('/')) for (const f of bareNameIndex.get(bare) ?? []) incoming.add(f)
    }
  }

  // 3) scripts/ 顶层可执行脚本、测试文件与 CJS 入口
  for (const rel of fileSet) {
    if (/^scripts\/[^/]+\.(mjs|cjs|ts|js)$/.test(rel) || rel.startsWith('scripts/release/')) entries.add(rel)
    if (/\.(test|spec)\.(ts|tsx|mts|cts|mjs|cjs|js|jsx)$/.test(rel) || /\.selftest\.mjs$/.test(rel)) entries.add(rel)
    if (parsed.get(rel)?.hasCjsExport) entries.add(rel)
    if (/^(src\/index\.js|src\/eslint\.config\.js|src\/sys-build-frontend\.mjs|src\/scripts\/[^/]+\.cjs)$/.test(rel)) entries.add(rel)
    if (/-worker\.js$/.test(rel)) entries.add(rel)
    if (/^src\/vitest.*\.ts$/.test(rel)) entries.add(rel)
  }
  return { entries, incoming }
}

// ---------------- 主扫描 ----------------

export function scanDeadExports(rootDir = REPO_ROOT, options = {}) {
  const root = path.resolve(rootDir)
  const ratchet = {
    deadExports: options.maxDeadExports ?? DEFAULT_RATCHET.deadExports,
    deadFiles: options.maxDeadFiles ?? DEFAULT_RATCHET.deadFiles,
  }
  const { files, forbiddenSkipped } = collectSourceFiles(root)
  CURRENT_FILES = new Set(files)
  const fileSet = CURRENT_FILES

  const parsed = new Map()
  for (const rel of files) {
    const text = fs.readFileSync(path.join(root, rel), 'utf8')
    if (rel.endsWith('.vue')) {
      const { scripts, template } = vueSegments(text)
      const allTokens = []
      for (const seg of scripts) {
        for (const tk of tokenize(seg.code)) allTokens.push({ ...tk, line: tk.line + seg.offsetLine - 1 })
      }
      parsed.set(rel, parseModule(allTokens, template))
    } else {
      parsed.set(rel, parseModule(tokenize(text)))
    }
  }

  const { entries, incoming } = collectEntries(root, fileSet, parsed)
  const visible = new Map(files.map((f) => [f, new Set()]))
  const used = new Map(files.map((f) => [f, new Set()]))
  const usedAll = new Set()
  const starEdges = []
  const namedReexports = []

  for (const [from, info] of parsed) {
    for (const exp of info.exports) {
      if (exp.kind === 'own' || exp.kind === 'local-alias') {
        if (exp.name !== '*') visible.get(from).add(exp.name)
      } else if (exp.kind === 'reexport-named') {
        visible.get(from).add(exp.name)
        const to = resolveSpec(root, from, exp.spec)
        if (to) {
          incoming.add(to)
          namedReexports.push({ from, to, imported: exp.local, exported: exp.name })
        }
      } else if (exp.kind === 'reexport-star' || exp.kind === 'reexport-ns') {
        const to = resolveSpec(root, from, exp.spec)
        if (to) {
          incoming.add(to)
          if (exp.kind === 'reexport-star') starEdges.push({ from, to })
          else {
            visible.get(from).add(exp.name)
            usedAll.add(to)
          }
        }
      }
    }
    const addImport = (spec, names, all) => {
      const to = resolveSpec(root, from, spec)
      if (!to) return
      incoming.add(to)
      if (all) usedAll.add(to)
      else {
        for (const nm of names) if (nm) used.get(to).add(nm)
      }
    }
    for (const imp of info.imports) {
      // 默认导入对应目标 default 导出；命名别名不改变目标导出名
      addImport(imp.spec, imp.named.map((nm) => nm.imported).concat(imp.defaultBinding ? ['default'] : []), imp.all)
    }
    for (const spec of info.dynamicSpecs) addImport(spec, [], true)
    for (const spec of info.requireSpecs) addImport(spec, [], true)
    for (const spec of info.globPatterns) addImport(spec, [], true)
  }

  // 可见导出（含 export * 传播）与已用导出（含反向传播）求不动点
  for (let iter = 0; iter < 8; iter++) {
    let changed = false
    for (const { from, to } of starEdges) {
      for (const nm of visible.get(to)) {
        if (nm !== '*' && !visible.get(from).has(nm)) { visible.get(from).add(nm); changed = true }
      }
    }
    if (!changed) break
  }
  for (let iter = 0; iter < 8; iter++) {
    let changed = false
    for (const { from, to, imported } of namedReexports) {
      if (!used.get(to).has(imported)) { used.get(to).add(imported); changed = true }
    }
    for (const { from, to } of starEdges) {
      if (!usedAll.has(to)) { usedAll.add(to); changed = true }
      for (const nm of visible.get(to)) {
        if (used.get(from).has(nm) && !used.get(to).has(nm)) { used.get(to).add(nm); changed = true }
      }
      if (usedAll.has(from) && !usedAll.has(to)) { usedAll.add(to); changed = true }
    }
    if (!changed) break
  }

  // 入口模块默认导出即入口值，不计为死导出
  for (const rel of entries) used.get(rel).add('default')

  // 模板对 <script> 命名的引用（Vue 单文件组件常见）
  for (const [rel, info] of parsed) {
    if (!rel.endsWith('.vue') || info.templateIdents.size === 0) continue
    for (const exp of info.exports) {
      if (exp.name !== '*' && info.templateIdents.has(exp.name)) used.get(rel).add(exp.name)
    }
  }

  const deadExports = []
  for (const rel of files) {
    if (usedAll.has(rel)) continue
    for (const nm of [...visible.get(rel)].sort()) {
      if (nm !== '*' && !used.get(rel).has(nm)) deadExports.push(`${rel}::${nm}`)
    }
  }
  const deadFiles = files.filter((f) => !incoming.has(f) && !entries.has(f))
  const pass = deadExports.length <= ratchet.deadExports && deadFiles.length <= ratchet.deadFiles

  return {
    root,
    scannedFiles: files.length,
    forbiddenSkipped,
    deadExports,
    deadFiles,
    ratchet,
    pass,
    criteria: {
      scanDirs: SCAN_DIRS,
      extensions: [...SOURCE_EXTS],
      excludes: '*.d.ts 及禁扫区（node_modules/out/build/dist*/.scratch/.tmp/.git）与符号链接；外部目录（node-packages/ 等）不作为引用边来源，故清单为保守上界',
      entryPoints: 'package.json/vite.config.ts/vitest.config.ts/src/vitest.config.ts/index.html 引用、scripts 顶层脚本与 release 脚本、*.test.*/*.selftest.mjs、CJS 模块、worker 与构建入口',
      liveExport: '被任意静态/动态 import、require、re-export、import.meta.glob 或配置锚点按名引用的导出（命名空间/动态导入保守视为整文件已用）；入口文件的 default 导出视为已用',
      deadFile: '既无静态/动态入边、无字符串路径/裸文件名动态加载锚点、又非入口的源码文件',
      ratchet: '默认阈值固化首轮实测上界，deadExports 与 deadFiles 同时不得超过',
    },
  }
}

// ---------------- CLI ----------------

function parseArgs(argv) {
  const opts = { root: REPO_ROOT, check: false, json: false, quiet: false }
  const val = (flag) => argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined
  for (const a of argv) {
    if (a === '--check') opts.check = true
    else if (a === '--json') opts.json = true
    else if (a === '--quiet') opts.quiet = true
    else if (a === '--help' || a === '-h') opts.help = true
  }
  if (argv.includes('--root')) opts.root = path.resolve(val('--root') ?? REPO_ROOT)
  else {
    const inline = argv.find((a) => a.startsWith('--root='))
    if (inline) opts.root = path.resolve(inline.slice('--root='.length))
  }
  for (const [flag, key] of [['--max-dead-exports', 'maxDeadExports'], ['--max-dead-files', 'maxDeadFiles']]) {
    let raw = val(flag)
    const inline = argv.find((a) => a.startsWith(`${flag}=`))
    if (inline) raw = inline.slice(`${flag}=`.length)
    if (raw !== undefined && /^\d+$/.test(raw)) opts[key] = Number(raw)
  }
  return opts
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    console.log('usage: node scripts/check-dead-code.mjs [--check] [--root <dir>] [--max-dead-exports <n>] [--max-dead-files <n>] [--json] [--quiet]')
    return
  }
  const report = scanDeadExports(opts.root, {
    maxDeadExports: opts.maxDeadExports,
    maxDeadFiles: opts.maxDeadFiles,
  })
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    const verdict = report.pass ? 'DEAD=OK' : 'DEAD=FAIL'
    console.log(`${verdict} deadExports=${report.deadExports.length}/${report.ratchet.deadExports} deadFiles=${report.deadFiles.length}/${report.ratchet.deadFiles} scanned=${report.scannedFiles} forbiddenSkipped=${report.forbiddenSkipped.length}`)
    if (!opts.quiet && !report.pass) {
      if (report.deadExports.length) {
        console.log(`DEAD_EXPORTS (${report.deadExports.length}):`)
        for (const x of report.deadExports) console.log(`  - ${x}`)
      }
      if (report.deadFiles.length) {
        console.log(`DEAD_FILES (${report.deadFiles.length}):`)
        for (const x of report.deadFiles) console.log(`  - ${x}`)
      }
    }
  }
  if (!report.pass) process.exitCode = 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
