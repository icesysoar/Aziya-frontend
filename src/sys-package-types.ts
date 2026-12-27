/**
 * package-types.ts —— 「这一枚包对外贡献哪些节点类型」在**构建期**怎么读出来（/ 的地基）。
 *
 * 为什么要单独一叶：装载侧（`src/node-packages/index.ts` 的 `typeNamesOfPackage`）手里有真 manifest，
 * 而构建侧只有一份静态文本。此前构建侧只认两条道：`node.json` 的 `name` 与 `types: ['字面量']` ——
 * 现读 157 枚包里有 **128 枚把 types 写成标识符或派生表达式**（`types: [ACTION]`、`types: WQ_NODE_TYPES`、
 * `types: qwen21Capabilities.map(...)`）。那 128 枚今天没出事，纯粹是因为它们**另外**带了 node.json；
 * 五枚既没 node.json 又用标识符的包（`wq-blueprint` / `nv-writer` / `platform-panel` / `schedule-panel` /
 * `webview-browser`）就在产物清单里成了空数组 ⇒ 任何按这份清单算的闭包会**整域少发包**
 * （实测「WQ 因子研究」那张图 15 个类型全不解析、闭包 0 枚包）。
 *
 * 三条规矩：① 只读包自己写的那份表，**不在这里另抄一份类型名单**（宪法 §0 硬规则 2）；
 * ② 读不出来就如实报 gap 并让构建侧出声，不许留个空数组蒙过去；
 * ③ 故意声明为空的（退役包 `types: [] as string[]`）是**状态**不是缺口，分开记。
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
export interface TypeGap { slug: string, 原因: string }

export interface TypesResolution {
  types: string[]
  /** 每一条来源（读数要能说清是从哪儿读到的，不然下一次没人敢改） */
  via: string[]
  /** 声明为空是状态不是缺口（退役包） */
  declaredEmpty: boolean
  /** 试过所有梯子还是读不出来 —— 非空 ⇒ 构建侧点名，别当空清单发出去 */
  gap: string | null
}

/** 派生表声明由包自己放在 `derived-types.json`，壳侧不登记任何业务包 id */
function derivedTableSpecOf(slug: string, srcRoot: string): { file: string, export: string } | null {
  const p = path.join(srcRoot, slug, 'derived-types.json')
  if (!fs.existsSync(p)) return null
  try {
    const j = JSON.parse(fs.readFileSync(p, 'utf8')) as { file?: unknown, export?: unknown }
    return typeof j.file === 'string' && typeof j.export === 'string' ? { file: j.file, export: j.export } : null
  } catch { return null }
}

const q = (s: string) => `'${s}'`

/** `const NAME = 'x'` / `const NAME: string = 'x'` ⇒ 'x'；读不到给 null */
function constStringOf(src: string, name: string): string | null {
  const re = new RegExp(`(?:export\\s+)?const\\s+${name}(?:\\s*:\\s*[^=]+)?\\s*=\\s*['"\`]([^'"\`]+)['"\`]`)
  const m = re.exec(src)
  return m ? m[1] : null
}

/**
 * `const NAME = ['a', 'b']`（含 `as string[]`）⇒ ['a','b']。
 * ⚠ 只认「每一项都是字符串字面量」的数组 —— 对象数组（`[{ type: 'x' }, …]`）里也有引号，
 *  顺手抽出来就会把别处的字段当类型名报错（2026-11-05 锁的变异实测到的正是这一格）。
 * 派生表达式（`.map` / `.filter` …）这里一律读不出来，交给求值那一档。
 */
function constArrayOf(src: string, name: string): string[] | null {
  const re = new RegExp(`(?:export\\s+)?const\\s+${name}(?:\\s*:\\s*[^=]+)?\\s*=\\s*(\\[[^\\]]*\\])`)
  const m = re.exec(src)
  if (!m) return null
  const body = m[1].slice(1, -1).trim()
  if (!body) return null
  const out: string[] = []
  for (const raw of body.split(',')) {
    const t = raw.trim()
    if (!t) continue
    const lit = /^['"]([^'"]+)['"]$/.exec(t)
    if (!lit) return null // 有一项不是字符串字面量 ⇒ 这不是我们要的那张表，别猜（半张表交出去=静默少发包）
    out.push(lit[1])
  }
  return out.length ? out : null
}

/** 取 `manifest` 里 `types:` 那一格的原样文本（扫到配平的下一个逗号/花括号，别拿贪婪正则洗掉后面的字段） */
function typesValueText(src: string): string | null {
  const at = src.lastIndexOf('types:')
  if (at < 0) return null
  let i = at + 'types:'.length
  while (i < src.length && /\s/.test(src[i])) i++
  let depth = 0
  let quote = ''
  const start = i
  for (; i < src.length; i++) {
    const c = src[i]
    if (quote) { if (c === quote) quote = ''; continue }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue }
    if (c === '[' || c === '{' || c === '(') { depth++; continue }
    if (c === ']' || c === '}' || c === ')') { if (depth === 0) break; depth--; continue }
    if ((c === ',' || c === ';') && depth === 0) break
  }
  return src.slice(start, i).trim() || null
}

/** 把 `types:` 那一格拆成字面量与标识符两类（`[] as string[]` 那种声明为空也归到这里） */
function splitTypesValue(text: string): { literals: string[], idents: string[], empty: boolean } {
  const literals: string[] = []
  const idents: string[] = []
  const body = text.replace(/^\[|\]$/g, '').trim()
  if (!body) return { literals, idents, empty: /^\[\s*\]/.test(text) }
  for (const tok of body.split(',')) {
    const t = tok.trim().replace(/\s+as\s+.*$/, '').trim()
    if (!t || /^(undefined|void|null)$/.test(t)) continue
    const lit = /^['"]([^'"]+)['"]$/.exec(t)
    if (lit) { literals.push(lit[1]); continue }
    if (/^[A-Za-z_$][\w$]*$/.test(t)) { idents.push(t); continue }
    // 派生表达式（`qwen21Capabilities.map(...)`）：认得出根标识符就按标识符去查，认不出就报缺口
    const root = /^([A-Za-z_$][\w$]*)\s*\./.exec(t)
    if (root) idents.push(root[1])
  }
  return { literals, idents, empty: /^\[\s*\]/.test(text) }
}

/** 标识符在 index.ts 里就解出来；不在就顺着 `import { IDENT } from './x.ts'` 去同包的兄弟文件里找 */
function resolveIdent(srcRoot: string, slug: string, indexSrc: string, name: string): { values: string[], from: string } | null {
  const s = constStringOf(indexSrc, name)
  if (s) return { values: [s], from: `${slug}/index.ts` }
  const a = constArrayOf(indexSrc, name)
  if (a) return { values: a, from: `${slug}/index.ts` }
  for (const imp of indexSrc.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"](\.\/[^'"]+)['"]/g)) {
    const names = imp[1].split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean)
    if (!names.includes(name)) continue
    const rel = imp[2].replace(/^\.\//, '').replace(/\.ts$/, '')
    for (const cand of [`${rel}.ts`, `${rel}/index.ts`]) {
      const p = path.join(srcRoot, slug, cand)
      if (!fs.existsSync(p)) continue
      const sub = fs.readFileSync(p, 'utf8')
      const v1 = constStringOf(sub, name)
      if (v1) return { values: [v1], from: `${slug}/${cand}` }
      const v2 = constArrayOf(sub, name)
      if (v2) return { values: v2, from: `${slug}/${cand}` }
    }
  }
  return null
}

/**
 * 求值包自己那份派生表（只走包内 derived-types.json 登记过的数据模块）。
 * 两条通道：① 直接 `import()`（`node src/scripts/...` 那一侧走这条，Node 原生剥类型）；
 * ② 起一个 Node 子进程求值 —— vite/vitest 的模块图加载不了仓库外的 .ts 绝对路径（实测
 * 「Failed to load url …」），而判据不能因为宿主不同就给两种答案（装配期读数必须两边一致）。
 */
async function evalDerivedTable(slug: string, srcRoot: string): Promise<{ values: string[], from: string } | null> {
  const spec = derivedTableSpecOf(slug, srcRoot)
  if (!spec) return null
  const p = path.join(srcRoot, slug, spec.file)
  if (!fs.existsSync(p)) return null
  const asArray = (v: unknown): string[] | null =>
    Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string') ? (v as string[]) : null
  try {
    const got = asArray((await import(pathToFileURL(p).href) as Record<string, unknown>)[spec.export])
    if (got) return { values: got, from: `${slug}/${spec.file} 求值（${spec.export}）` }
  } catch { /* 宿主不认这条 import，就走子进程那一条 */ }
  try {
    const { execFileSync } = await import('node:child_process')
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', `const m=await import(${JSON.stringify(pathToFileURL(p).href)});process.stdout.write(JSON.stringify(m[${JSON.stringify(spec.export)}]??null))`], { encoding: 'utf8', timeout: 30000 })
    const parsed = JSON.parse(out) as unknown
    const got = asArray(parsed)
    if (got) return { values: got, from: `${slug}/${spec.file} 子进程求值（${spec.export}）` }
  } catch { /* 两条都不通就报缺口，不猜 */ }
  return null
}

/**
 * 构建期把一枚包的类型清单读全。梯子按顺序，每一级都记来源：
 * ① `node.json` 的 `name`（家族包是数组）② `index.ts` 里 `types:` 的字面量
 * ③ `types:` 里的标识符（同文件或同包兄弟文件的常量）④ 派生表求值（包内 derived-types.json 登记过的）。
 */
export async function resolvePackageTypes(slug: string, srcRoot: string): Promise<TypesResolution> {
  const out: TypesResolution = { types: [], via: [], declaredEmpty: false, gap: null }
  const push = (t: string) => { const v = String(t).trim(); if (v && !out.types.includes(v)) out.types.push(v) }

  const nj = path.join(srcRoot, slug, 'node.json')
  if (fs.existsSync(nj)) {
    try {
      const j = JSON.parse(fs.readFileSync(nj, 'utf8')) as Array<{ name?: unknown }> | { name?: unknown }
      for (const item of Array.isArray(j) ? j : [j]) push(String(item?.name ?? ''))
      if (out.types.length) out.via.push(`${slug}/node.json`)
    } catch { out.via.push(`${slug}/node.json 读不动（坏 JSON）`) }
  }

  const indexPath = path.join(srcRoot, slug, 'index.ts')
  if (!fs.existsSync(indexPath)) {
    if (!out.types.length) out.gap = '没有 index.ts，也没有可读的 node.json'
    return { ...out, types: out.types.sort() }
  }
  const indexSrc = fs.readFileSync(indexPath, 'utf8')
  const tv = typesValueText(indexSrc)
  if (!tv) {
    if (!out.types.length) out.gap = 'manifest 里没有 types 那一格，且 node.json 也没给名字'
    return { ...out, types: out.types.sort() }
  }
  const { literals, idents, empty } = splitTypesValue(tv)
  for (const l of literals) push(l)
  if (literals.length) out.via.push(`${q(tv)} 的字面量`)
  if (empty && !literals.length && !idents.length) {
    out.declaredEmpty = true
    return { ...out, types: out.types.sort() }
  }
  const stillMissing: string[] = []
  for (const name of idents) {
    const r = resolveIdent(srcRoot, slug, indexSrc, name)
    if (r) { for (const v of r.values) push(v); if (!out.via.includes(r.from)) out.via.push(`${name} ← ${r.from}`); continue }
    stillMissing.push(name)
  }
  if (stillMissing.length || out.types.length === 0) {
    const ev = await evalDerivedTable(slug, srcRoot)
    if (ev) { for (const v of ev.values) push(v); out.via.push(ev.from); stillMissing.length = 0 }
  }
  if (!out.types.length && !out.declaredEmpty) {
    out.gap = `读不出类型清单（${stillMissing.length ? `解不开标识符 ${stillMissing.join(', ')}；` : ''}node.json 也没给名字）⇒ 按这份清单算闭包会整域少发包`
  }
  return { ...out, types: out.types.sort() }
}

/** 一次性扫全部包，把还是读不出来的那些点名出来（`--check` 与锁都吃这个读数） */
export async function collectTypeGaps(slugs: string[], srcRoot: string): Promise<TypeGap[]> {
  const gaps: TypeGap[] = []
  for (const slug of slugs) {
    const r = await resolvePackageTypes(slug, srcRoot)
    if (r.gap) gaps.push({ slug, 原因: r.gap })
  }
  return gaps
}
