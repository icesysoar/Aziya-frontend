/* shell-package-contract.ts —— 节点包契约的**唯一可执行定义**（`node-packages/PACKAGE-CONTRACT.md` 的代码面）；为什么要有这一格：规则写在文档里，写包的人可以假装没看见；闸装在三个地方各写一遍；三处口径迟早会漂。所以判定只有这一份实现，三处调用者（扫描接口 / 后端执行器装载；`npm run check:package`）都调它 —— 文档与代码同一个版本号；它**只能跑在 Node 侧**（读文件系统、读 builtin 模块表）：渲染层拿不到 fs，前端那道闸；读的是后端扫描接口回传的 `conformance` 结果，不自己重算；判定的是 R1/R2 与目录形状这些**静态可判**的项。运行期项（import 求值期副作用、；register 里的端口类型、defaults 键）留在 `sys-check-shell-package.ts` —— 那里要真跑；一次模块，扫描接口每次请求都跑一遍会把后端拖死 */
import fs from 'node:fs'
import path from 'node:path'
import { builtinModules } from 'node:module'
import { checkShellPackageManifest, type ShellPackageManifest } from './shell-package-manifest.ts'
import { PACKAGE_FILE_EXTS } from './sys-package-protocol.ts'

/** 契约版本：唯一落点在 shell-contract-version.ts（渲染层 capabilities 也要读它，这里不能带 node 内置） */
export { SHELL_PACKAGE_CONTRACT_VERSION } from './shell-contract-version.ts'
import { SHELL_PACKAGE_CONTRACT_VERSION } from './shell-contract-version.ts'
import { isShellBuiltinType, isShellReservedNamespace } from './shell-builtin-defs.ts'
import { ASSET_VERSION_SEPARATOR, assetTypeStem, parseAssetRef } from './shell-asset-version.ts'
import { DISTRIBUTED_BLUEPRINT_DIR, validateDistributedBlueprint } from './blueprint-azpkg.ts'
/** R7：包内必须自带规则副本，文件名固定 */
export const PACKAGE_CONTRACT_FILE = 'PACKAGE-CONTRACT.md'
const MAX_PACKAGE_BYTES = 50 * 1024 * 1024
const PAGE_RE = /^[A-Za-z0-9_-]{1,64}$/

export interface ContractWorkflowRef {
  /** 相对包根的路径（posix 分隔），就是 manifest.workflows 里那一项 */
  file: string
  /** 物化到工作流目录时用的页面名 */
  page: string
  nodes: number
  edges: number
  /** 这张图用到的节点类型（去重） */
  types: string[]
}

export interface PackageContractCheck {
  id: string
  ok: boolean
  /** 阻断项：命中任一条，这个包不装载 */
  errors: string[]
  /** 提示项：不拦，但会显示在面板上 */
  warnings: string[]
  types: string[]
  /** manifest.version 直通（依赖版本精确匹配用） */
  version: string
  workflows: ContractWorkflowRef[]
  permissions: string[]
  hasServer: boolean
  bytes: number
  /** 本包声明依赖的其他包 {id, version}（manifest.dependencies 直通） */
  dependencies: Array<{ id: string; version: string }>
  /** 对外共享的节点（exports 直通；空数组 = 未声明 = 默认全公开） */
  exports: string[]
  /** 弃用标记 */
  deprecated: boolean
  /** R16：随包分发的蓝图定义清单 */
  blueprints: string[]
}

const BUILTIN = new Set<string>([...builtinModules, ...builtinModules.map((name) => 'node:' + name)])

function readJson(file: string): unknown {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function isUnder(root: string, target: string): boolean {
  const rel = path.relative(root, target)
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function listFiles(dir: string, base = dir): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      out.push(...listFiles(file, base))
    } else if (entry.isFile()) {
      out.push(path.relative(base, file).split(path.sep).join('/'))
    }
  }
  return out
}

/* 从源码里抠出所有模块说明符。正则而非 AST：包入口是我们自己规定的 ESM 形状；而这里要挡的是"偷偷引了包外的东西"，宁可多报（多报的会被人工判掉）不可漏报；`import.meta` 不会被误伤 —— 三支都要求后面跟引号 */
function specifiersOf(source: string): string[] {
  const out: string[] = []
  const patterns = [
    /(?:^|[^\w$.])(?:import|export)\s+(?:[\s\S]*?\sfrom\s*)?['"]([^'"]+)['"]/g,
    /(?:^|[^\w$.])import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /(?:^|[^\w$.])require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ]
  for (const re of patterns) {
    let m: RegExpExecArray | null
    while ((m = re.exec(source))) out.push(m[1])
  }
  return out
}

function resolveRelative(fromFile: string, spec: string): string | null {
  const base = path.resolve(path.dirname(fromFile), spec)
  const candidates = [base, base + '.mjs', base + '.js', base + '.json', path.join(base, 'index.mjs'), path.join(base, 'index.js')]
  for (const candidate of candidates) if (fs.existsSync(candidate)) return candidate
  return null
}

/** R2：包内代码只许引 ① node 内置 ② 包内相对文件 ③ 包内 node_modules 里的第三方 */
function checkImports(dir: string, entryFiles: string[]): string[] {
  const errors: string[] = []
  const seen = new Set<string>()
  const queue = entryFiles.map((name) => path.join(dir, name))
  while (queue.length) {
    const file = queue.shift() as string
    if (seen.has(file)) continue
    seen.add(file)
    if (seen.size > 400) { errors.push('包内文件过多（>400），无法完成依赖闭包检查'); break }
    let source: string
    try { source = fs.readFileSync(file, 'utf8') } catch { continue }
    const where = path.relative(dir, file).split(path.sep).join('/')
    for (const spec of specifiersOf(source)) {
      if (BUILTIN.has(spec)) continue
      if (/^(https?|file|data):/i.test(spec)) {
        errors.push(`R2 ${where} 引用了包外地址：${spec}（依赖必须随包交付）`)
        continue
      }
      if (path.isAbsolute(spec) || /^[A-Za-z]:[\\/]/.test(spec)) {
        errors.push(`R2 ${where} 使用了绝对路径：${spec}（换个盘就不存在）`)
        continue
      }
      if (spec.startsWith('./') || spec.startsWith('../')) {
        const target = resolveRelative(file, spec)
        if (!target) { errors.push(`R2 ${where} 引用的文件不存在：${spec}`); continue }
        if (!isUnder(dir, target)) { errors.push(`R2 ${where} 越出包根：${spec}`); continue }
        if (/\.(mjs|js)$/.test(target)) queue.push(target)
        continue
      }
      // 裸包名：只认包内 node_modules（壳不会帮你装依赖）
      const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]
      if (!fs.existsSync(path.join(dir, 'node_modules', name, 'package.json'))) {
        errors.push(`R2 ${where} 引用了包外第三方：${spec}（请把依赖放进本包 node_modules/ 或事先打包进来）`)
      }
    }
  }
  return errors
}

/** BE-04（contract-7）：后端目录形状与命名统一 —— 只看路径/文件名，不解析业务内容，兼容任意技术栈。
 *  允许两种节点实现形态：① nodes/<slug>/register.js + execute.js；② nodes/<slug>.js 单文件。
 *  文件名只许 [A-Za-z0-9._-]；有 nodes/<slug>/ 目录却既无 register/execute 又无同名单文件 → 判红。 */
function checkBackendShape(dir: string, files: string[]): string[] {
  const errors: string[] = []
  const fileSet = new Set(files)
  for (const rel of files) {
    const name = rel.split('/').pop() || ''
    if (!/^[A-Za-z0-9._-]+$/.test(name)) {
      errors.push(`BE-04 文件名/目录名不合规：${rel}（只许 [A-Za-z0-9._-]，禁空格/大写/中文）`)
    }
  }
  const dirs = new Set<string>()
  for (const rel of files) {
    const parts = rel.split('/')
    if (parts[0] === 'nodes' && parts.length >= 3) dirs.add(parts[1])
  }
  for (const slug of dirs) {
    const prefix = `nodes/${slug}/`
    const hasReg = files.some((f) => f.startsWith(prefix) && /register\.(js|mjs)$/.test(f))
    const hasExec = files.some((f) => f.startsWith(prefix) && /(execute|executor)\.(js|mjs)$/.test(f))
    const hasSingle = fileSet.has(`nodes/${slug}.js`) || fileSet.has(`nodes/${slug}.mjs`) ||
      files.some((f) => {
        if (!f.startsWith(prefix)) return false
        const rest = f.slice(prefix.length)
        return /^[^/]+\.(js|mjs)$/.test(rest) && !/register|execute|executor/.test(rest)
      })
    if (!hasReg || !hasExec) {
      if (!hasSingle) errors.push(`BE-04 节点目录 ${prefix} 缺 register.js/execute.js，且无单文件实现（${slug}.js）`)
    }
  }
  return errors
}

/** R15：类型名可带 `::版本` 后缀（Houdini 式，版本是类型身份的一部分）—— 本闸只判两件事：**形态**（版本段写得像不像版本号）与**归属**（基础类型是不是壳内置/保留命名空间）；「这个版本存不存在、能不能解析到」由装载期别名表负责（M3-a），本闸不猜。 */
function checkAssetVersionSuffix(type: string, where: string): string[] {
  const raw = String(type || '')
  if (!raw.includes(ASSET_VERSION_SEPARATOR)) return []
  if (!parseAssetRef(raw)) {
    return [`R15 ${where} 类型 ${raw} 的版本后缀非法（形态：主.次.修，最多三段数字，可带 -预发布 后缀，如 my.hello::1.2.0）`]
  }
  return []
}

/** R1：至少一张预设工作流，且图里每个节点都是本包声明过的类型，或已声明依赖包的节点（T2 放宽：数据层跨包引用合法，代码隔离照旧） */
function checkWorkflows(dir: string, manifest: ShellPackageManifest, seenPages?: Map<string, string>): { errors: string[]; workflows: ContractWorkflowRef[] } {
  const errors: string[] = []
  const workflows: ContractWorkflowRef[] = []
  const declared = Array.isArray(manifest.workflows) ? manifest.workflows : []
  const local = new Set(manifest.types)
  // 干名 → 本包声明过的完整类型名（带版本与不带版本互为同族，名字要逐字一致才有意义）
  const localByStem = new Map<string, string[]>()
  for (const t of local) {
    const stem = assetTypeStem(t)
    const list = localByStem.get(stem) || []
    list.push(t)
    localByStem.set(stem, list)
  }
  const declaredDeps = new Set((Array.isArray(manifest.dependencies) ? manifest.dependencies : []).map((dep) => String(dep.id)))
  for (const rel of declared) {
    const file = path.resolve(dir, rel)
    if (!isUnder(dir, file)) { errors.push(`R1 workflows 路径越出包根：${rel}`); continue }
    if (!fs.existsSync(file)) { errors.push(`R1 workflows 声明的文件不存在：${rel}`); continue }
    let doc: Record<string, unknown>
    try {
      const parsed = readJson(file)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('不是对象')
      doc = parsed as Record<string, unknown>
    } catch (error) {
      errors.push(`R1 ${rel} 不是合法工作流 JSON：${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    const nodes = Array.isArray(doc.nodes) ? doc.nodes as Array<Record<string, unknown>> : []
    if (!nodes.length) { errors.push(`R1 ${rel} 没有节点（预设工作流必须是能直接打开的完整图）`); continue }
    const types = new Set<string>()
    for (const node of nodes) {
      const type = String(node?.type || '')
      if (!type) { errors.push(`R1 ${rel} 有节点缺 type：${String(node?.id || '?')}`); continue }
      types.add(type)
      errors.push(...checkAssetVersionSuffix(type, rel))
      const stem = assetTypeStem(type)
      const hasVersion = type.includes(ASSET_VERSION_SEPARATOR)
      if (local.has(type)) continue
      if (hasVersion && isShellBuiltinType(stem)) {
        errors.push(`R15 ${rel} 引用壳内置类型 ${stem} 时类型名不要带版本后缀（${type}）—— 壳内置 def 与资产的版本由壳持有，资产的版本记在节点的 data.assetVersion 里（见 §14.4）`)
        continue
      }
      if (isShellBuiltinType(stem)) continue
      if (isShellReservedNamespace(stem)) {
        errors.push(`R14 ${rel} 引用了壳保留命名空间节点 ${type}（未登记为壳内置资产；包只能声明式引用已登记的壳内置 def）`)
        continue
      }
      const sameStem = localByStem.get(stem)
      if (sameStem && sameStem.length) {
        errors.push(`R1 ${rel} 引用了 ${type}，本包 manifest.types 声明的是 ${sameStem.join('、')} —— 带版本后缀的类型名要逐字一致`)
        continue
      }
      const external = /^[A-Za-z0-9][A-Za-z0-9_-]*([./])[A-Za-z0-9]/.test(type)
      if (external && declaredDeps.size) {
        // 带命名空间的跨包引用：是否真属于某个已声明依赖包，由 checkPackageRoot 全名比对复核；单包校验（check:package）只查声明形式
        continue
      }
      if (external) {
        errors.push(`R1 ${rel} 引用了外部节点 ${type} —— 跨包引用必须在 manifest.dependencies 声明，如加 "dependencies":[{"id":"<包id>","version":"<该包版本>"}]`)
      } else {
        errors.push(`R1 ${rel} 用了非本包节点 ${type} —— 预设工作流只能由本包 types 或已声明依赖包的节点构成（否则删包后这张图会留悬空节点）`)
      }
    }
    const rawPage = String(doc.page || path.basename(rel).replace(/\.json$/i, '')).trim()
    if (!PAGE_RE.test(rawPage)) { errors.push(`R1 ${rel} 的 page 名不合法：${rawPage}（只允许字母数字下划线连字符，≤64）`); continue }
    if (seenPages) {
      const owner = seenPages.get(rawPage)
      if (owner && owner !== manifest.id) errors.push(`R1 工作流页面 ${rawPage} 与包 ${owner} 撞名（page 必须全局唯一）`)
      else seenPages.set(rawPage, manifest.id)
    }
    workflows.push({
      file: rel.split(path.sep).join('/'),
      page: rawPage,
      nodes: nodes.length,
      edges: Array.isArray(doc.edges) ? doc.edges.length : 0,
      types: [...types].sort(),
    })
  }
  return { errors, workflows }
}

/** R7：包内必须自带本契约副本，且版本不落后于壳 */
function checkRuleCopy(dir: string): string[] {
  const file = path.join(dir, PACKAGE_CONTRACT_FILE)
  if (!fs.existsSync(file)) {
    return [`R7 包内缺 ${PACKAGE_CONTRACT_FILE}（规则必须随包走：从 <安装目录>/node-packages/ 复制一份到包根）`]
  }
  let text = ''
  try { text = fs.readFileSync(file, 'utf8') } catch {
    return [`R7 ${PACKAGE_CONTRACT_FILE} 读不出来（权限或编码问题）`]
  }
  // 版本只认首屏声明行「契约版本：contract-N」，正文里任何 contract-N 字面（历史引用、
  // 迁移说明、未来版本占位）都不参与判定——全文取 max 会让正文更大的数字掩盖真实落后，
  // 也会让没有声明行的文档靠正文数字蒙混过关（contract-version-parse.test.ts 锁死）。
  const decl = text.match(/契约版本[：:]\s*`?contract-(\d+)`?/m)
  const current = Number(SHELL_PACKAGE_CONTRACT_VERSION)
  if (!decl) return [`R7 ${PACKAGE_CONTRACT_FILE} 首屏找不到「契约版本：contract-N」声明行（正文里的 contract-N 不算；是不是只留了链接或删节了？）`]
  const version = Number(decl[1])
  if (version < current) {
    return [`R7 包内规则副本是 contract-${version}，壳当前是 contract-${current}：把新版 ${PACKAGE_CONTRACT_FILE} 复制进去再交付`]
  }
  return []
}

/** R13：板内参数控件禁自绘（2026-12-10 用户令，contract-5 新增）——统一走 ctx.controls.* 工厂，
 *  三种禁止模式：
 *  A 复刻壳类名直造（'an-toggle' / 'an-number-step' / 'an-select' 出现在包源码 = 复刻壳皮肤）
 *  B 裸原生控件直造（h('input' / h('select' / h('textarea' / createElement(...) —— 工厂本体不在包内，包里出现就是自绘）
 *  C 自造开关全套（__switch / switch-knob 类名）—— 同一开关多种长相的根源
 *  启发式判定：宁可多报（作者照规范改成工厂调用即可消红）不可漏报。 */
function checkSelfDrawnControls(dir: string, files: string[], pkgId: string): string[] {
  const errors: string[] = []
  // vendor/ 也扫（自己写的样式塞进 vendor 不算第三方）；只豁免 node_modules 与纯样式模块（CSS 文本里的开关样式不算自绘控件本体）
  const codeFiles = files.filter((rel) => /\.(mjs|js)$/.test(rel)
    && !rel.startsWith('node_modules/')
    && !/(^|\/)[^/]*(css|style)[^/]*\.(mjs|js)$/.test(rel))
  const patternA = /['"`]an-(toggle|number-step|select|slider-block|color|dropdown)['"`]/
  const patternB = /\bh\(\s*['"`](input|select|textarea)['"`]|createElement\(\s*['"`](input|select|textarea)['"`]/
  const patternC = /__switch[\s{.'`-]|switch-knob/
  for (const rel of codeFiles) {
    let source = ''
    try { source = fs.readFileSync(path.join(dir, rel), 'utf8') } catch { continue }
    if (patternA.test(source)) errors.push(`R13 ${rel} 里复刻了壳控件类名（an-toggle/an-number-step 等）—— 板内参数控件必须走 ctx.controls.* 工厂，不得复制壳皮肤自造；官方词表没有你要的型时，用 ctx.registerWidget('${pkgId}.<名>') 注册，攒够后由壳收编进官方词表`)
    if (patternB.test(source)) errors.push(`R13 ${rel} 里直造了裸原生控件（h('input'/'select'/'textarea')）—— 文本/选择/开关一律走 ctx.controls.text/select/toggle，工厂本体与画布、属性栏同源；官方词表没有你要的型时，用 ctx.registerWidget('${pkgId}.<名>') 注册，攒够后由壳收编进官方词表`)
    if (patternC.test(source)) errors.push(`R13 ${rel} 里自造了开关样式（__switch/switch-knob）—— 开关统一用 ctx.controls.toggle，不再各包一套长相；确需新型开关时用 ctx.registerWidget('${pkgId}.<名>') 注册，攒够后由壳收编进官方词表`)
  }
  return errors
}

/** R12：数值步进器标题内嵌（2026-12-09 用户令，contract-4 新增）——包内自绘数字控件经壳控件工厂
 *  （ctx.controls.number）创建时必须传 label（参数名画进胶囊左端），不得在外面再画一行重复标签。
 *  静态判定：抓 `CONTROLS.number(` / `controls.number(` 调用，其调用参数窗口里必须出现 `label:`。
 *  正则近似即可：宁可多报（人工判掉）不可漏报；直接用壳 widget 声明路径（widget_type:'number'）的包天然合规。 */
function checkNumberWidgetLabel(dir: string, files: string[]): string[] {
  const errors: string[] = []
  const codeFiles = files.filter((rel) => /\.(mjs|js)$/.test(rel) && !rel.startsWith('node_modules/'))
  for (const rel of codeFiles) {
    let source = ''
    try { source = fs.readFileSync(path.join(dir, rel), 'utf8') } catch { continue }
    const re = /\b(?:CONTROLS|controls)\.number\s*\(/g
    let m: RegExpExecArray | null
    while ((m = re.exec(source))) {
      // 调用参数窗口：从命中点起 400 字符（够覆盖一行式与多行式调用）
      const window = source.slice(m.index, m.index + 400)
      if (!/\blabel\s*:/.test(window)) {
        errors.push(`R12 ${rel} 里 controls.number(...) 调用没传 label —— 数值步进器的参数名必须内嵌进胶囊（不传会兜出误导性文字，且外部不得再画一行重复标签）`)
        break
      }
    }
  }
  return errors
}

/** §8.6：Board 根背景/文字色归壳主题桥接，包写死 background:#fff / color:#fff = 白壳黑壳两副面孔。
 *  启发式只警告不判红：内容元素（图表/状态点）用语义色合法，命中请人工确认是不是根节点。 */
function checkBoardHardcodedBackground(dir: string, files: string[]): string[] {
  const warnings: string[] = []
  const targets = files.filter((rel) => /\.(mjs|js|css|vue)$/.test(rel) && !rel.startsWith('node_modules/'))
  const pattern = /background(?:-color)?\s*:\s*(?:#fff\b|#ffffff\b|white\b)|(?<![-a-z])color\s*:\s*(?:#fff\b|#ffffff\b|white\b)/i
  for (const rel of targets) {
    let source = ''
    try { source = fs.readFileSync(path.join(dir, rel), 'utf8') } catch { continue }
    if (pattern.test(source)) warnings.push(`§8.6 ${rel} 里出现写死的白底/白字（background/color: #fff|white）—— Board 根节点背景应为 transparent 或 var(--panel)，文字用 var(--fg)；内容元素确认后再保留`)
  }
  return warnings
}

/** DS-01：颜色归壳设计系统，包不得自带硬编码色值（主题只换值不换名，包只声明语义） */
const CSS_NAMED_COLORS = new Set([
  'black', 'silver', 'gray', 'grey', 'white', 'maroon', 'red', 'purple', 'fuchsia', 'magenta',
  'green', 'lime', 'olive', 'yellow', 'navy', 'blue', 'teal', 'aqua', 'cyan', 'orange',
  'aliceblue', 'antiquewhite', 'aquamarine', 'azure', 'beige', 'bisque', 'blanchedalmond',
  'blueviolet', 'brown', 'burlywood', 'cadetblue', 'chartreuse', 'chocolate', 'coral',
  'cornflowerblue', 'cornsilk', 'crimson', 'darkblue', 'darkcyan', 'darkgoldenrod', 'darkgray',
  'darkgreen', 'darkkhaki', 'darkmagenta', 'darkolivegreen', 'darkorange', 'darkorchid',
  'darkred', 'darksalmon', 'darkseagreen', 'darkslateblue', 'darkslategray', 'darkturquoise',
  'darkviolet', 'deeppink', 'deepskyblue', 'dimgray', 'dodgerblue', 'firebrick', 'floralwhite',
  'forestgreen', 'gainsboro', 'ghostwhite', 'gold', 'goldenrod', 'greenyellow', 'honeydew',
  'hotpink', 'indianred', 'indigo', 'ivory', 'khaki', 'lavender', 'lavenderblush', 'lawngreen',
  'lemonchiffon', 'lightblue', 'lightcoral', 'lightcyan', 'lightgoldenrodyellow', 'lightgray',
  'lightgreen', 'lightpink', 'lightsalmon', 'lightseagreen', 'lightskyblue', 'lightslategray',
  'lightsteelblue', 'lightyellow', 'limegreen', 'linen', 'mediumaquamarine', 'mediumblue',
  'mediumorchid', 'mediumpurple', 'mediumseagreen', 'mediumslateblue', 'mediumspringgreen',
  'mediumturquoise', 'mediumvioletred', 'midnightblue', 'mintcream', 'mistyrose', 'moccasin',
  'navajowhite', 'oldlace', 'olivedrab', 'orangered', 'orchid', 'palegoldenrod', 'palegreen',
  'paleturquoise', 'palevioletred', 'papayawhip', 'peachpuff', 'peru', 'pink', 'plum',
  'powderblue', 'rebeccapurple', 'rosybrown', 'royalblue', 'saddlebrown', 'salmon', 'sandybrown',
  'seagreen', 'seashell', 'sienna', 'skyblue', 'slateblue', 'slategray', 'snow', 'springgreen',
  'steelblue', 'tan', 'thistle', 'tomato', 'turquoise', 'violet', 'wheat', 'whitesmoke', 'yellowgreen',
])

function checkPackageColors(dir: string, files: string[]): string[] {
  const errors: string[] = []
  const targets = files.filter((rel) => /\.(mjs|js|css|vue|ts)$/.test(rel) && !rel.startsWith('node_modules/'))
  const hex = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/
  const fn = /\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|color-mix)\s*\(/i
  const namedRe = /\b(?:color|background|background-color|border-color|outline-color|fill|stroke)\s*[:=]\s*['"`]?([a-zA-Z]+)['"`]?/gi
  for (const rel of targets) {
    let source = ''
    try { source = fs.readFileSync(path.join(dir, rel), 'utf8') } catch { continue }
    let hit: string | null = null
    const hexHit = source.match(hex)
    if (hexHit) hit = hexHit[0]
    if (!hit) {
      const fnHit = source.match(fn)
      if (fnHit) hit = fnHit[0]
    }
    if (!hit) {
      for (const m of source.matchAll(namedRe)) {
        const word = String(m[1] || '').toLowerCase()
        if (CSS_NAMED_COLORS.has(word)) { hit = m[0].trim(); break }
      }
    }
    if (hit) errors.push(`DS-01 ${rel} 出现硬编码颜色 ${hit}（裸色值）—— 外观归壳设计系统，包只准用 var(--an-*) 或省略让壳按类型派生`)
  }
  return errors
}

/** DS-02：包不得自带样式文件（壳提供外观/排版/主题，包只声明业务积木） */
function checkPackageStyles(dir: string, files: string[]): string[] {
  return files.filter((rel) => /\.css$/i.test(rel) && !rel.startsWith('node_modules/'))
    .map((rel) => `DS-02 包内自带样式文件 ${rel} —— 外观由壳设计系统统一提供，包不得注入 CSS`)
}

// DS-03：外观 token 只有壳能定义；只拦定义(--name:值)不拦消费(var)，--an-* 壳前缀同样禁定义（T05 封堵），悬空消费交 R16。
function checkPrivateTokens(dir: string, files: string[]): string[] {
  const errors: string[] = []
  const targets = files.filter((rel) => /\.(mjs|js|css|vue|ts)$/.test(rel) && !rel.startsWith('node_modules/'))
  // CSS 自定义属性定义：`--name:` 声明位；前面不得是类名字符（排除 .btn--primary:hover 这类 BEM 后缀）
  const def = /(?<![a-zA-Z0-9_-])(--([a-zA-Z][a-zA-Z0-9-]*))\s*:/g
  for (const rel of targets) {
    let source = ''
    try { source = fs.readFileSync(path.join(dir, rel), 'utf8') } catch { continue }
    const seen = new Set<string>()
    for (const m of source.matchAll(def)) {
      const name = m[1]
      if (seen.has(name)) continue
      seen.add(name)
      const suffix = name.startsWith('--an-') ? '（--an-* 是壳标准前缀，定义权唯一归壳）' : ''
      errors.push(`DS-03 ${rel} 自定义外观 token ${name} —— 外观 token 只有壳能定义，包只准消费 var(--an-*)；自造变量换主题不跟随${suffix}`)
    }
  }
  return errors
}

/** CP-01：包只能在壳开放的槽位内贡献 UI，不得自造菜单 */
function checkSelfMadeMenu(dir: string, files: string[]): string[] {
  const errors: string[] = []
  const targets = files.filter((rel) => /\.(mjs|js|vue)$/.test(rel) && !rel.startsWith('node_modules/'))
  const pattern = /addEventListener\s*\(\s*['"`]contextmenu|class\s*:\s*['"`][^'"`]*menu/i
  for (const rel of targets) {
    let source = ''
    try { source = fs.readFileSync(path.join(dir, rel), 'utf8') } catch { continue }
    const hit = source.match(pattern)
    if (hit) errors.push(`CP-01 ${rel} 自造菜单 ${hit[0].trim()} —— 包只能在壳开放的槽位内贡献 UI，菜单/面板由壳提供`)
  }
  return errors
}

/** 后端 server.mjs 联网权限判据（与 CN-01 同口径，供 sys-check 复用）：fetchJson→network.fetch、fetchStream→network.stream 各自独立 */
export function serverNetworkPermissionErrors(serverSource: string, permissions: string[]): string[] {
  const set = new Set(permissions.map(String))
  const errors: string[] = []
  if (/\bfetchJson\s*\(/.test(serverSource) && !set.has('network.fetch')) {
    errors.push('server.mjs 使用 fetchJson，但 manifest.permissions 未登记 network.fetch（契约 §10 B4）')
  }
  if (/\bfetchStream\s*\(/.test(serverSource) && !set.has('network.stream')) {
    errors.push('server.mjs 使用 fetchStream，但 manifest.permissions 未登记 network.stream（与 network.fetch 独立，契约 §10 B7）')
  }
  return errors
}

/** CN-01/CN-02：网络与文件读取能力必须在 permissions 登记（缺能力不拦载 = 运行时静默失败） */
function checkCapabilityDeclarations(dir: string, manifest: ShellPackageManifest, files: string[]): string[] {
  const errors: string[] = []
  const permissions = new Set((Array.isArray(manifest.permissions) ? manifest.permissions : []).map(String))
  const targets = files.filter((rel) => /\.(mjs|js)$/.test(rel) && !rel.startsWith('node_modules/'))
  const fetchCall = /(?<![\w$.])fetch\s*\(/
  const fetchStreamCall = /(?<![\w$])fetchStream\s*\(/
  const readTextCall = /(?:ctx|context|\bthis)\s*\.\s*(?:readFileText|readFileDataUrl|files\s*\.\s*readText)\s*\(|(?<![\w$.])(?:readFileText|readFileDataUrl)\s*\(/
  const writeTextCall = /(?:ctx|context|\bthis)\s*\.\s*(?:files\s*\.\s*writeText|writeFileText)\s*\(|(?<![\w$.])(?:writeFileText|files\s*\.\s*writeText)\s*\(/
  for (const rel of targets) {
    let source = ''
    try { source = fs.readFileSync(path.join(dir, rel), 'utf8') } catch { continue }
    if (!permissions.has('network.fetch') && fetchCall.test(source)) {
      errors.push(`CN-01 ${rel} 使用了 fetch 但 manifest.permissions 未登记 network.fetch —— 缺能力不拦载，运行时静默失败`)
    }
    if (!permissions.has('network.stream') && fetchStreamCall.test(source)) {
      errors.push(`CN-01 ${rel} 使用了 fetchStream 但 manifest.permissions 未登记 network.stream —— 与 network.fetch 独立，必须单独登记`)
    }
    if (!permissions.has('files.read') && readTextCall.test(source)) {
      errors.push(`CN-02 ${rel} 使用了 readFileText/readFileDataUrl 但 manifest.permissions 未登记 files.read —— 读用户文件须登记权限`)
    }
    if (!permissions.has('files.write') && writeTextCall.test(source)) {
      errors.push(`CN-03 ${rel} 使用了 files.writeText/writeFileText 但 manifest.permissions 未登记 files.write —— 写用户文件须登记权限`)
    }
  }
  return errors
}

/* ══════════════════════════════════════════════════════════════════════════
 * CTRL-01..04：板内四类应用控件禁自绘（.vue 模板面；判据口径与 scripts/audit-app-controls.ts 的 T0 清点一致）
 *   CTRL-01 dropdown  裸 <select> / 未挂壳下拉类的自造下拉容器（provider-model-select__menu、an-select__menu）
 *   CTRL-02 output    自绘 <pre>（class 含 output/log/result 词段）或任意元素带 llm-board__output
 *   CTRL-03 button    未挂壳基类的 <button>，或任意元素带自绘按钮族（canvas-card-menu-button 等）
 *   CTRL-04 popover   自绘浮层/菜单容器族（canvas-popover/cap-canvas__menu/canvas-menu/k2-zoom 等）
 * 壳控件豁免只认真实壳控件本身：壳组件 <AnSelect>、壳基类（an-select/alpha-select-pop/azb__select、
 *   log-block-node/an-control-output、azb__btn/an-control-btn/azb__menu-item、an-menu-pop/azb__menu），
 *   以及脚本里的 ctx.controls.select/button/output/menu/popover(...) / shellControls.* 调用（逻辑由壳渲染，不在模板重复报）。
 * 注意：data-shell-control="<类别>" 只是元数据标记，不单独构成合规；裸标签/自绘类只贴标记仍按所属类别判红。
 * 注释不参与命中：模板 HTML 注释、脚本单行/块注释、样式注释；行号按元素起始标签行；同一行同类只报一次。
 * ══════════════════════════════════════════════════════════════════════════ */
export type ControlSkinCategory = 'dropdown' | 'output' | 'button' | 'popover'

const CONTROL_SKIN_SHELL_CLASSES: Record<ControlSkinCategory, string[]> = {
  dropdown: ['an-select', 'alpha-select-pop', 'azb__select'],
  output: ['log-block-node', 'an-control-output'],
  button: ['azb__btn', 'an-control-btn', 'azb__menu-item'],
  popover: ['an-menu-pop', 'azb__menu'],
}
/** 壳组件标签（下拉）：<AnSelect> 对应壳 .an-select 控件，不能误报为自绘 */
const CONTROL_SKIN_SHELL_COMPONENTS: Record<ControlSkinCategory, string[]> = {
  dropdown: ['AnSelect', 'an-select'],
  output: [],
  button: [],
  popover: [],
}
const CONTROL_SKIN_DROPDOWN_BYPASS_TOKENS = ['provider-model-select__menu', 'an-select__menu']
const CONTROL_SKIN_BUTTON_BYPASS_FAMILIES = [
  'canvas-card-menu-button',
  'canvas-color-picker-item',
  'canvas-prompt__item',
  'cap-canvas__swatch',
  'seed-board__btn',
]
const CONTROL_SKIN_POPOVER_FAMILY_MAP: Record<string, string> = {
  'canvas-popover': 'canvas-popover',
  'cap-canvas__menu': 'cap-canvas__menu',
  'canvas-card-menu': 'canvas-card-menu',
  'canvas-menu': 'canvas-menu',
  'canvas-menu-container': 'canvas-menu',
  'canvas-prompt': 'canvas-prompt',
  'canvas-submenu': 'canvas-submenu',
  'k2-zoom': 'k2-zoom',
}

interface ControlSkinTag {
  name: string
  line: number
  attrs: Record<string, string>
}

interface ControlSkinHit {
  category: ControlSkinCategory
  variant: string
  bypass: boolean
  evidence: string
}

/** 遮蔽一行里的 HTML 注释（保持行宽与后续字符位置；跨行状态保存在 state.inComment） */
function maskControlSkinHtmlComments(line: string, state: { inComment: boolean }): string {
  let res = ''
  let i = 0
  while (i < line.length) {
    if (state.inComment) {
      const end = line.indexOf('-->', i)
      if (end === -1) {
        res += ' '.repeat(line.length - i)
        i = line.length
      } else {
        res += ' '.repeat(end + 3 - i)
        i = end + 3
        state.inComment = false
      }
    } else {
      const start = line.indexOf('<!--', i)
      if (start === -1) {
        res += line.slice(i)
        i = line.length
      } else {
        res += line.slice(i, start) + '    '
        i = start + 4
        state.inComment = true
      }
    }
  }
  return res
}

/** 只取顶层 <template> 区（与 lines 等长，行号不变）；脚本/样式区与注释字样不参与控件命中 */
function controlSkinTemplateText(lines: string[]): string {
  const out: string[] = new Array(lines.length).fill('')
  let open = -1
  for (let i = 0; i < lines.length; i++) {
    if (/^<template(\s[^>]*)?>\s*$/.test(lines[i])) { open = i; break }
  }
  if (open === -1) return ''
  let close = -1
  for (let i = open + 1; i < lines.length; i++) {
    if (/^<\/template>\s*$/.test(lines[i])) { close = i; break }
  }
  if (close === -1) return ''
  const state = { inComment: false }
  for (let i = open + 1; i < close; i++) out[i] = maskControlSkinHtmlComments(lines[i], state)
  return out.join('\n')
}

function parseControlSkinAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const re = /([^\s"'=<>`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  let m: RegExpExecArray | null
  while ((m = re.exec(raw)) !== null) {
    const name = m[1]
    const value = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : ''
    if (name) attrs[name] = value
  }
  return attrs
}

function scanControlSkinTags(text: string): ControlSkinTag[] {
  const tags: ControlSkinTag[] = []
  const n = text.length
  const newlines: number[] = []
  for (let k = 0; k < n; k++) if (text[k] === '\n') newlines.push(k)
  const lineOf = (idx: number): number => {
    let lo = 0
    let hi = newlines.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (newlines[mid] < idx) lo = mid + 1
      else hi = mid
    }
    return lo + 1
  }
  let i = 0
  while (i < n) {
    const lt = text.indexOf('<', i)
    if (lt === -1) break
    const next = text[lt + 1] || ''
    if (next === '!' || next === '?') {
      const gt = text.indexOf('>', lt)
      i = gt === -1 ? n : gt + 1
      continue
    }
    if (next === '/') {
      const gt = text.indexOf('>', lt)
      i = gt === -1 ? n : gt + 1
      continue
    }
    if (!/[A-Za-z]/.test(next)) {
      i = lt + 1
      continue
    }
    let j = lt + 1
    while (j < n && /[A-Za-z0-9_.:-]/.test(text[j])) j++
    const name = text.slice(lt + 1, j)
    let quote = ''
    let k = j
    while (k < n) {
      const ch = text[k]
      if (quote) {
        if (ch === quote) quote = ''
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '>') {
        break
      }
      k++
    }
    if (k >= n) break
    const rawAttrs = text.slice(j, k)
    const selfClosing = /\/\s*$/.test(rawAttrs)
    tags.push({ name, line: lineOf(lt), attrs: parseControlSkinAttrs(selfClosing ? rawAttrs.replace(/\/\s*$/, '') : rawAttrs) })
    i = k + 1
  }
  return tags
}

function controlSkinTokens(attrs: Record<string, string>): string[] {
  return (attrs['class'] || '').split(/\s+/).filter(Boolean)
}

function controlSkinTokenMatchesFamily(tokens: string[], family: string): boolean {
  return tokens.some((t) => t === family || t.startsWith(family + '--'))
}

function controlSkinShellClassFrom(tokens: string[], classes: string[]): string | null {
  for (const cls of classes) {
    if (controlSkinTokenMatchesFamily(tokens, cls)) return cls
  }
  return null
}

function controlSkinShellClass(tokens: string[], category: ControlSkinCategory): string | null {
  return controlSkinShellClassFrom(tokens, CONTROL_SKIN_SHELL_CLASSES[category])
}

function controlSkinFindFamily(tokens: string[], families: string[]): string | null {
  for (const fam of families) {
    if (controlSkinTokenMatchesFamily(tokens, fam)) return fam
  }
  return null
}

/** 单个模板标签归类：壳控件返回 bypass=false（豁免），自绘绕过返回 bypass=true（判红）
 *  buttonShellClasses 默认即 node 包口径；壳自身界面（shellUiControlErrors）传入含 azb__tab 的按钮白名单 */
function classifyControlSkinTag(tag: ControlSkinTag, buttonShellClasses: string[] = CONTROL_SKIN_SHELL_CLASSES.button): ControlSkinHit | null {
  const name = tag.name
  const lower = name.toLowerCase()
  const tokens = controlSkinTokens(tag.attrs)

  // 注意：data-shell-control 仅作元数据，不在此处提前豁免；必须命中下方真实壳组件/壳基类才合规。
  // 1) dropdown（最高优先）：壳组件 <AnSelect> / 壳基类先豁免
  if (CONTROL_SKIN_SHELL_COMPONENTS.dropdown.includes(name) || CONTROL_SKIN_SHELL_COMPONENTS.dropdown.includes(lower)) {
    return { category: 'dropdown', variant: 'shell', bypass: false, evidence: `component:<${name}>` }
  }
  const ddShell = controlSkinShellClass(tokens, 'dropdown')
  if (ddShell) return { category: 'dropdown', variant: 'shell', bypass: false, evidence: `shell-class:${ddShell}` }
  const ddTok = tokens.find((t) => CONTROL_SKIN_DROPDOWN_BYPASS_TOKENS.includes(t))
  if (ddTok) return { category: 'dropdown', variant: ddTok, bypass: true, evidence: `class:${ddTok}` }
  if (lower === 'select') return { category: 'dropdown', variant: 'native:select', bypass: true, evidence: '<select>' }

  // 2) output：壳输出类先豁免；<pre> 带 output/log/result 词段或任意元素带 llm-board__output 判红
  const outShell = controlSkinShellClass(tokens, 'output')
  if (outShell) return { category: 'output', variant: 'shell', bypass: false, evidence: `shell-class:${outShell}` }
  if (lower === 'pre') {
    const tok = tokens.find((t) => /(?:^|[-_])(?:output|logs?|result)(?:$|[-_])/i.test(t))
    if (tok) return { category: 'output', variant: tok, bypass: true, evidence: `<pre class="${tok}">` }
  }
  const outTok = tokens.find((t) => t === 'llm-board__output' || t.startsWith('llm-board__output--'))
  if (outTok) return { category: 'output', variant: outTok, bypass: true, evidence: `class:${outTok}` }

  // 3) button：壳基类先豁免（壳界面白名单多一枚 azb__tab）；<button> 无壳基类、任意元素带自绘按钮族判红
  const btnShell = controlSkinShellClassFrom(tokens, buttonShellClasses)
  if (btnShell) return { category: 'button', variant: 'shell', bypass: false, evidence: `shell-class:${btnShell}` }
  if (lower === 'button') {
    const fam = controlSkinFindFamily(tokens, CONTROL_SKIN_BUTTON_BYPASS_FAMILIES)
    if (fam) return { category: 'button', variant: fam, bypass: true, evidence: `class:${fam}` }
    const first = tokens.find((t) => !/^(is-|mod-)/.test(t)) ?? tokens[0]
    const variant = first ? first.split('--')[0] : 'native:button'
    return { category: 'button', variant, bypass: true, evidence: first ? `class:${first}` : 'native:<button>' }
  }
  const btnFam = controlSkinFindFamily(tokens, CONTROL_SKIN_BUTTON_BYPASS_FAMILIES)
  if (btnFam) return { category: 'button', variant: btnFam, bypass: true, evidence: `class:${btnFam}` }

  // 4) popover（最低优先）：壳浮层类先豁免；浮层族 token（精确或 族--modifier）判红
  const popShell = controlSkinShellClass(tokens, 'popover')
  if (popShell) return { category: 'popover', variant: 'shell', bypass: false, evidence: `shell-class:${popShell}` }
  for (const tok of tokens) {
    if (CONTROL_SKIN_POPOVER_FAMILY_MAP[tok]) {
      return { category: 'popover', variant: CONTROL_SKIN_POPOVER_FAMILY_MAP[tok], bypass: true, evidence: `class:${tok}` }
    }
    if (tok.includes('--')) {
      const base = tok.split('--')[0]
      if (CONTROL_SKIN_POPOVER_FAMILY_MAP[base]) {
        return { category: 'popover', variant: CONTROL_SKIN_POPOVER_FAMILY_MAP[base], bypass: true, evidence: `class:${tok}` }
      }
    }
  }

  return null
}

const CONTROL_SKIN_META: Record<ControlSkinCategory, { code: string; reason: string; fix: string }> = {
  dropdown: {
    code: 'CTRL-01',
    reason: '自绘下拉控件',
    fix: '下拉必须走 ctx.controls.select(...)（或壳组件 <AnSelect>、壳基类 an-select / alpha-select-pop / azb__select），不得裸 <select> 或自造下拉容器',
  },
  output: {
    code: 'CTRL-02',
    reason: '自绘输出窗口',
    fix: '输出窗口必须走 ctx.controls.output(...) 或挂壳基类 log-block-node / an-control-output，不得自绘 <pre> 或 output 容器',
  },
  button: {
    code: 'CTRL-03',
    reason: '自绘按钮',
    fix: '按钮必须走 ctx.controls.button(...) 或挂壳基类 azb__btn / an-control-btn / azb__menu-item，不得裸 <button> 或自绘按钮族',
  },
  popover: {
    code: 'CTRL-04',
    reason: '自绘浮层/菜单容器',
    fix: '浮层/菜单必须走 ctx.controls.menu(...) / ctx.controls.popover(...) 或挂壳基类 an-menu-pop / azb__menu，不得自造浮层容器（data-shell-control 只是元数据，不单独豁免）',
  },
}

/** 静态判定一份 .vue 源码里绕过壳控件的自绘控件：逐行报 CTRL-01..04（含 rel:line 与原因）；同一行同类只报一次 */
export function controlSkinErrors(source: string, rel: string): string[] {
  const lines = String(source || '').split(/\r?\n/)
  const template = controlSkinTemplateText(lines)
  if (!template) return []
  const errors: string[] = []
  const seen = new Set<string>()
  for (const tag of scanControlSkinTags(template)) {
    const hit = classifyControlSkinTag(tag)
    if (!hit || !hit.bypass) continue
    const key = `${tag.line}:${hit.category}`
    if (seen.has(key)) continue
    seen.add(key)
    const meta = CONTROL_SKIN_META[hit.category]
    errors.push(`${meta.code} ${rel}:${tag.line} <${tag.name}> ${meta.reason}（${hit.evidence}，variant=${hit.variant}）—— ${meta.fix}`)
  }
  return errors
}

/* ══════════════════════════════════════════════════════════════════════
 * 壳自身界面（src/ui-*.vue）控件守卫 —— shellUiControlErrors
 *   与 controlSkinErrors 同口径：注释遮蔽、rel:line、同一行同类只报一次、data-shell-control 不单独豁免；
 *   四类 CTRL-01..04 不变，仅按壳界面放宽壳按钮白名单：
 *     · <button> 挂 azb__btn / an-control-btn / azb__menu-item 或壳页签类 azb__tab（src/node-cap-board-skin.css）即豁免；
 *     · 未挂壳按钮基类的 <button>（含 rsp-iconbtn / rsp-swatch / rsp-shape / rsp-subgraph-enter / rsp-header-action
 *       这类布局类）仍判 CTRL-03；一旦挂上壳按钮基类，这些布局类不再判红（迁移后的合法形态）。
 *   新增 CTRL-05（壳 UI 资产守卫）：模板里的搜索 <input type="text|search">（class 含 search 或 placeholder 含
 *     「搜索/搜」）必须使用壳搜索控件/资产（class 含 alpha-select-pop__search 或 alpha-search，
 *     或 data-control-asset="search"），否则判红。
 *   不改动 controlSkinErrors 对 node-packages 的任何既有判定（31 包与 4 个内建 UI 目录结果不变）。
 * ══════════════════════════════════════════════════════════════════════ */
const SHELL_UI_BUTTON_SHELL_CLASSES = [...CONTROL_SKIN_SHELL_CLASSES.button, 'azb__tab']
const SHELL_UI_SEARCH_META = {
  code: 'CTRL-05',
  reason: '自绘搜索框',
  fix: '搜索栏必须走壳搜索资产/控件（class 含 alpha-select-pop__search 或 alpha-search，或 data-control-asset="search"，如注册表 AnSearch），不得用裸 <input> 自绘搜索框',
}

function shellUiSearchHit(tag: ControlSkinTag): { variant: string; evidence: string } | null {
  if (tag.name.toLowerCase() !== 'input') return null
  const type = String(tag.attrs['type'] || '').trim().toLowerCase()
  if (type !== 'text' && type !== 'search') return null
  const classAttr = String(tag.attrs['class'] || '')
  const tokens = controlSkinTokens(tag.attrs)
  const searchTok = tokens.find((t) => /search/i.test(t)) || null
  const classHasSearch = !!searchTok || /search/i.test(classAttr)
  let placeholder = ''
  if (!classHasSearch) {
    for (const key of ['placeholder', ':placeholder', 'v-bind:placeholder']) {
      const value = tag.attrs[key]
      if (value && /搜/.test(value)) { placeholder = value; break }
    }
    if (!placeholder) return null
  }
  // 壳搜索控件/资产豁免：alpha-select-pop__search / alpha-search / data-control-asset="search"
  if (/alpha-select-pop__search/.test(classAttr) || /alpha-search/.test(classAttr)) return null
  if (String(tag.attrs['data-control-asset'] || '') === 'search') return null
  return {
    variant: searchTok || 'search-input',
    evidence: searchTok ? `class:${searchTok}` : `placeholder:${placeholder}`,
  }
}

/** 静态判定壳自身界面（src/ui-*.vue）里的自绘控件与搜索资产：CTRL-01..05（含 rel:line）；返回空数组 = 合规 */
export function shellUiControlErrors(source: string, rel: string): string[] {
  const lines = String(source || '').split(/\r?\n/)
  const template = controlSkinTemplateText(lines)
  if (!template) return []
  const errors: string[] = []
  const seen = new Set<string>()
  const push = (line: number, category: string, tagName: string, code: string, reason: string, fix: string, evidence: string, variant: string): void => {
    const key = `${line}:${category}`
    if (seen.has(key)) return
    seen.add(key)
    errors.push(`${code} ${rel}:${line} <${tagName}> ${reason}（${evidence}，variant=${variant}）—— ${fix}`)
  }
  for (const tag of scanControlSkinTags(template)) {
    const hit = classifyControlSkinTag(tag, SHELL_UI_BUTTON_SHELL_CLASSES)
    if (hit && hit.bypass) {
      const meta = CONTROL_SKIN_META[hit.category]
      push(tag.line, hit.category, tag.name, meta.code, meta.reason, meta.fix, hit.evidence, hit.variant)
    }
    const search = shellUiSearchHit(tag)
    if (search) {
      push(tag.line, 'search', tag.name, SHELL_UI_SEARCH_META.code, SHELL_UI_SEARCH_META.reason, SHELL_UI_SEARCH_META.fix, search.evidence, search.variant)
    }
  }
  return errors
}

/** 目录形状：残留文件、死资源、支持的资产类型、体积 */
function checkShape(dir: string): { errors: string[]; warnings: string[]; bytes: number; files: string[] } {
  const errors: string[] = []
  const warnings: string[] = []
  const files = listFiles(dir)
  const junkRe = /(\.bak($|-)|\.bak-|\.orig$|\.tmp$|\.temp$|~$|^\.DS_Store$|^Thumbs\.db$)/i
  for (const rel of files) {
    const name = path.basename(rel)
    if (junkRe.test(name)) errors.push(`R4 包内残留备份/临时文件：${rel}（安装版不是工作区）`)
  }
  const assets = files.filter((rel) => rel.startsWith('assets/'))
  for (const rel of assets) {
    if (!PACKAGE_FILE_EXTS.includes(path.extname(rel).toLowerCase())) errors.push(`assets 文件类型不支持：${rel}`)
  }
  if (assets.length) {
    const code = files.filter((rel) => /\.(mjs|js)$/.test(rel) && !rel.startsWith('node_modules/') && !rel.startsWith('assets/'))
      .map((rel) => { try { return fs.readFileSync(path.join(dir, rel), 'utf8') } catch { return '' } })
      .join('\n')
    const dead = assets.filter((rel) => !code.includes(rel) && !code.includes(rel.replace(/^assets\//, '')))
    if (dead.length) errors.push(`assets 未被任何入口引用：${dead.join('、')}（死资源请删除或真正用起来）`)
  }
  let bytes = 0
  for (const rel of files) { try { bytes += fs.statSync(path.join(dir, rel)).size } catch { /* 读不到不计 */ } }
  if (bytes > MAX_PACKAGE_BYTES) errors.push(`包体积 ${(bytes / 1048576).toFixed(1)}MB 超过 50MB 上限`)
  if (files.some((rel) => rel.startsWith('src/'))) warnings.push('包内带 src/ 源码目录：可以留，但请确认它确实是运行时需要的')
  return { errors, warnings, bytes, files }
}

export interface ContractOptions {
  /** 跨包页面撞名表（扫描一个根时由调用方共享，同一个包单独校验可不传） */
  seenPages?: Map<string, string>
  /** 部署工具专用：它会在投放前自动补 R7 副本，所以「缺副本」不当场判红（避免自己把自己拦住） */
  expectRuleCopyAuto?: boolean
}

/** R16：校验随包分发的蓝图定义（保留归属、资产版本、依赖声明与包级依赖一致）。 */
function checkBlueprintFiles(dir: string, manifest: ShellPackageManifest, types: string[]): { errors: string[]; warnings: string[]; files: string[] } {
  const errors: string[] = []
  const warnings: string[] = []
  const files: string[] = []
  if (!Array.isArray(manifest.blueprints) || !manifest.blueprints.length) return { errors, warnings, files }
  const localTypes = new Set(types.map((t) => assetTypeStem(t)))
  const depIds = new Set((manifest.dependencies || []).map((d) => String(d.id)))
  for (const rel of manifest.blueprints) {
    const full = path.join(dir, ...rel.split('/'))
    if (!fs.existsSync(full)) { errors.push('R16 声明的蓝图文件不存在：' + rel); continue }
    let raw: unknown
    try { raw = readJson(full) } catch (error) { errors.push('R16 蓝图 JSON 解析失败 ' + rel + '：' + String(error)); continue }
    const check = validateDistributedBlueprint(raw, { idHint: path.basename(rel, '.json') })
    for (const e of check.errors) errors.push(e + '（' + rel + '）')
    for (const w of check.warnings) warnings.push(w + '（' + rel + '）')
    for (const dep of check.dependencies) {
      const prefix = dep.split('.')[0]
      if (!localTypes.has(dep) && !depIds.has(prefix)) {
        errors.push('R16 蓝图 ' + rel + ' 依赖的节点类型 ' + dep + ' 既不在本包 types，也未在 manifest.dependencies 声明')
      }
    }
    files.push(rel)
  }
  return { errors, warnings, files }
}


/* 判定一只包。`dir` 必须是包目录本身（目录名已等于 manifest.id 才叫合规包）；这里的失败一律是**阻断**：调用方不许"记一条警告然后照跑" */
export function checkPackageContract(dir: string, opts: ContractOptions = {}): PackageContractCheck {
  const id = path.basename(dir)
  const out: PackageContractCheck = { id, ok: false, errors: [], warnings: [], types: [], version: '', workflows: [], permissions: [], hasServer: false, bytes: 0, dependencies: [], exports: [], deprecated: false, blueprints: [] }
  const manifestFile = path.join(dir, 'package.json')
  if (!fs.existsSync(manifestFile)) { out.errors.push('缺 package.json'); return out }
  let manifest: ShellPackageManifest
  try {
    const parsed = readJson(manifestFile)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('不是对象')
    manifest = parsed as ShellPackageManifest
  } catch (error) {
    out.errors.push(`package.json 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`)
    return out
  }
  out.errors.push(...checkShellPackageManifest(manifest).map((error) => `manifest：${error}`))
  out.types = Array.isArray(manifest.types) ? manifest.types.map(String) : []
  for (const type of out.types) {
    out.errors.push(...checkAssetVersionSuffix(type, 'manifest.types'))
    // 归属按**干名**判：版本后缀不改变归属（shell.agent::1.0.0 与 合并::2.0 仍然归壳）
    const stem = assetTypeStem(type)
    if (isShellBuiltinType(stem)) out.errors.push(`R14 包不得声明/覆盖壳内置类型 ${type}（内置节点与通用 Agent 资产由壳持有，包只能在工作流里声明式引用）`)
    else if (isShellReservedNamespace(stem)) out.errors.push(`R14 包不得占用壳保留命名空间类型 ${type}（shell.* 归壳；带版本后缀也不改变归属）`)
  }
  out.version = typeof manifest.version === 'string' ? manifest.version : ''
  out.permissions = Array.isArray(manifest.permissions) ? manifest.permissions.map(String) : []
  out.dependencies = Array.isArray(manifest.dependencies) ? manifest.dependencies.map((dep) => ({ id: String(dep.id), version: String(dep.version) })) : []
  out.exports = Array.isArray(manifest.exports) ? manifest.exports.map(String) : []
  out.deprecated = manifest.deprecated === true
  const bpFiles = checkBlueprintFiles(dir, manifest, out.types)
  out.blueprints = bpFiles.files
  out.errors.push(...bpFiles.errors)
  out.warnings.push(...bpFiles.warnings)
  if (manifest.id !== id) out.errors.push(`R5 目录名 ${id} 与 manifest.id ${String(manifest.id)} 不一致（目录名是唯一身份）`)

  const entry = path.join(dir, 'index.mjs')
  if (!fs.existsSync(entry)) out.errors.push('缺 index.mjs（前端入口是硬要求）')
  const serverFile = path.join(dir, 'server.mjs')
  out.hasServer = !!manifest.server
  if (manifest.server && !fs.existsSync(serverFile)) out.errors.push('manifest 声明了 server，但缺 server.mjs')

  const wf = checkWorkflows(dir, manifest, opts.seenPages)
  out.workflows = wf.workflows
  out.errors.push(...wf.errors)

  const entryFiles = ['index.mjs', ...(manifest.server ? ['server.mjs'] : [])].filter((name) => fs.existsSync(path.join(dir, name)))
  out.errors.push(...checkImports(dir, entryFiles))
  const ruleErrors = checkRuleCopy(dir)
  // 部署工具会自动补副本：缺文件这一条它自己兜，但「版本落后」仍然要报（那是内容问题，不是漏拷）
  out.errors.push(...(opts.expectRuleCopyAuto ? ruleErrors.filter((e) => !e.includes('缺 ')) : ruleErrors))

  const shape = checkShape(dir)
  out.errors.push(...shape.errors)
  out.warnings.push(...shape.warnings)
  out.bytes = shape.bytes
  out.errors.push(...checkNumberWidgetLabel(dir, shape.files))
  out.errors.push(...checkSelfDrawnControls(dir, shape.files, String(manifest.id || '')))
  out.errors.push(...checkPackageColors(dir, shape.files))
  out.errors.push(...checkPackageStyles(dir, shape.files))
  out.errors.push(...checkPrivateTokens(dir, shape.files))
  out.errors.push(...checkSelfMadeMenu(dir, shape.files))
  out.errors.push(...checkCapabilityDeclarations(dir, manifest, shape.files))
  out.errors.push(...checkBackendShape(dir, shape.files))
  out.warnings.push(...checkBoardHardcodedBackground(dir, shape.files))
  // CTRL-01..04：只扫 .vue（31 个无 .vue 的可安装包基线不受影响）；自绘控件逐行判红
  for (const rel of shape.files) {
    if (!/\.vue$/i.test(rel)) continue
    let vueSource = ''
    try { vueSource = fs.readFileSync(path.join(dir, rel), 'utf8') } catch { continue }
    out.errors.push(...controlSkinErrors(vueSource, rel))
  }

  out.ok = out.errors.length === 0
  return out
}

/** 扫描整个包根：一次跑完，页面撞名表在包之间共享 */
export function checkPackageRoot(root: string): PackageContractCheck[] {
  if (!root || !fs.existsSync(root)) return []
  const seenPages = new Map<string, string>()
  const out: PackageContractCheck[] = []
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.startsWith('_') || entry.name === 'node_modules') continue
    if (!fs.existsSync(path.join(root, entry.name, 'package.json'))) continue
    out.push(checkPackageContract(path.join(root, entry.name), { seenPages }))
  }
  checkCrossPackage(out)
  return out.sort((a, b) => a.id.localeCompare(b.id))
}

/** 跨包复核（T2/T3 闸门，root 级才有全量信息）：依赖存在与版本精确匹配、exports 收窄、引用全名归属、循环依赖、类型撞名。错误写进对应包的 errors（= blocked） */
export function checkCrossPackage(checks: PackageContractCheck[]): void {
  const byId = new Map<string, PackageContractCheck>()
  for (const check of checks) byId.set(check.id, check)
  // 归属表：type 全名 → 注册包。同一 type 多包注册 = 撞名，全部判红（注册归属是唯一真源，type 前缀不等于包 id）
  const ownerOf = new Map<string, string[]>()
  for (const check of checks) for (const type of check.types) (ownerOf.get(type) || ownerOf.set(type, []).get(type)!).push(check.id)
  for (const [type, owners] of ownerOf) {
    if (owners.length > 1) for (const id of owners) byId.get(id)!.errors.push(`R1 类型撞名：${type} 同时由 ${owners.join('、')} 注册 —— 节点地址全壳唯一，后装载会静默覆盖前者的历史到此为止`)
  }
  // 循环依赖检测（依赖图 DFS）
  const color = new Map<string, 1 | 2>()
  const stack: string[] = []
  const visit = (id: string): void => {
    const mark = color.get(id)
    if (mark === 2) return
    if (mark === 1) {
      const cycle = [...stack.slice(stack.indexOf(id)), id].join(' → ')
      for (const member of stack.slice(stack.indexOf(id))) byId.get(member)?.errors.push(`依赖成环：${cycle}（循环依赖一律判红，请拆公共节点进上游或公共包）`)
      return
    }
    color.set(id, 1)
    stack.push(id)
    for (const dep of byId.get(id)?.dependencies || []) if (byId.has(dep.id)) visit(dep.id)
    stack.pop()
    color.set(id, 2)
  }
  for (const check of checks) visit(check.id)
  // 逐包：依赖存在性 / 版本精确匹配 / exports 收窄 / 工作流外部引用全名归属
  for (const check of checks) {
    if (check.deprecated) check.warnings.push('该包已标记 deprecated（弃用）：装载照常，请迁移到替代节点后下架')
    for (const dep of check.dependencies) {
      const target = byId.get(dep.id)
      if (!target) { check.errors.push(`依赖的包不存在：${dep.id}（检查包是否已安装、id 拼写）`); continue }
      if (target.version !== dep.version) { check.errors.push(`依赖版本不符：${dep.id} 需要 ${dep.version}，实际 ${target.version || '?'}（版本精确匹配）`); continue }
      if (target.deprecated) check.warnings.push(`依赖的包 ${dep.id} 已弃用：请尽快迁移`)
    }
    const exported = check.exports.length ? new Set(check.exports) : null
    if (exported) {
      for (const type of check.types) {
        if (exported.has(type)) continue
        for (const other of checks) {
          if (other.id === check.id) continue
          if (!other.dependencies.some((dep) => dep.id === check.id)) continue
          // 只拦真正引用了这个未导出节点的依赖方（其它包只用导出面时不误伤）
          const references = other.workflows.some((wf) => wf.types.includes(type))
          if (references) other.errors.push(`引用了 ${check.id} 未导出的节点 ${type} —— 该包用 exports 收窄了共享面（可引：${check.exports.join('、') || '（空）'}）`)
        }
      }
    }
    for (const wf of check.workflows) {
      for (const type of wf.types) {
        if (check.types.includes(type)) continue
        const owners = ownerOf.get(type) || []
        const declared = new Set(check.dependencies.map((dep) => dep.id))
        const hit = owners.find((owner) => declared.has(owner))
        if (hit) continue
        if (!owners.length) check.errors.push(`R1 ${wf.file} 引用的节点 ${type} 在任何包里都不存在（依赖包未装载或类型已改名）`)
        else check.errors.push(`R1 ${wf.file} 引用了 ${owners.join('、')} 的节点 ${type} —— 未在 manifest.dependencies 声明，请加 {"id":"${owners[0]}","version":"<版本>"} 后再交付`)
      }
    }
  }
  // 跨包错误同样要落成 ok=false：调用方（bootstrap/扫描）只看 ok 决定 active/blocked
  for (const check of checks) check.ok = check.errors.length === 0
}

/** 装载排序（T3）：依赖在前被依赖方在后（拓扑序）；有环或依赖缺失的包原地返回（调用方已判红 blocked，不参与装载） */
export function loadOrderOf(checks: PackageContractCheck[]): PackageContractCheck[] {
  const ok = checks.filter((check) => check.ok)
  const byId = new Map(ok.map((check) => [check.id, check]))
  const done = new Set<string>()
  const out: PackageContractCheck[] = []
  const visit = (check: PackageContractCheck, seen: Set<string>): void => {
    if (done.has(check.id) || seen.has(check.id)) return
    seen.add(check.id)
    for (const dep of check.dependencies) {
      const target = byId.get(dep.id)
      if (target) visit(target, seen)
    }
    seen.delete(check.id)
    done.add(check.id)
    out.push(check)
  }
  for (const check of ok) visit(check, new Set())
  for (const check of checks) if (!check.ok) out.push(check)
  return out
}
