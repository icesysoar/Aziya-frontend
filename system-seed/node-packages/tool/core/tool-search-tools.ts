/**
 * search-tools.ts — 检索工具：glob / grep（）
 * ============================================================================
 * 规格对齐 deepseek-harness 的 tool-fs-search（glob 上限 100 按修改时间排序；grep 上限 250 匹配、
 * 带行号、按文件分组输出），但**用 Node 原生实现**（dsh 走内置 rg 二进制，本项目不引入额外依赖）。
 *
 * 与 dsh 的差异（有意为之，已在工具描述里对模型说明）：
 *   - 依赖目录（node_modules / dist / dist-electron / .trash）与 VCS 元数据**一律排除** ——
 *     本项目仓库含 1.5 万+ node_modules 文件，全量遍历既慢又无意义；
 *   - 单文件 >2MB 或含 NUL 字节视为二进制跳过。
 *
 * 结果同样走 `{ __text }` 约定（agent-loop 原样回灌文本，模型可读性最好）。
 */

import type { AgentTool, ToolExecutionContext } from './tool-registry.ts'
import { resolveInputPath } from '../../../src/core-fs-common.ts'
const GLOB_LIMIT = 100
const GREP_LIMIT = 250
const GREP_MAX_FILE_BYTES = 2 * 1024 * 1024
const GREP_MAX_LINE_CHARS = 2000
const MAX_DEPTH = 12

/**
 * 遍历时跳过的目录名（依赖/VCS/构建产物/临时根/回收站）。
 * ⚠ 不按仓库根的「这一格」硬编码，而是按**名字**在任意层跳过 —— 因此别把
 * `node-packages` 这类源码里也有的名字放进来（`src/node-packages` 必须可搜）。
 */
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', '.bzr', '.jj', 'dist', 'dist-electron',
  '.trash', '.cache', 'coverage', '.vitest', '.turbo',
  '.tmp', 'dist-run', 'build', 'system-seed', 'win-dist',
  'generated-images', '.workbuddy', '.qoder',
])

async function fs(): Promise<typeof import('node:fs/promises')> {
  return import('node:fs/promises')
}

/** glob 片段 → 正则（`**` 跨目录，`*` 不跨 `/`，`?` 单字符） */
function globToRegExp(pattern: string): RegExp {
  const p = String(pattern || '').replace(/\\/g, '/').replace(/^\.\//, '')
  let re = ''
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c === '*') {
      if (p[i + 1] === '*') {
        // `**/` 允许零层目录
        if (p[i + 2] === '/') { re += '(?:.*/)?'; i += 2 } else { re += '.*'; i += 1 }
      } else re += '[^/]*'
    } else if (c === '?') re += '[^/]'
    else if ('\\^$+?.()|{}[]'.includes(c)) re += '\\' + c
    else re += c
  }
  return new RegExp(`^${re}$`, 'i')
}

/** 递归收集文件（返回绝对路径；跳过 SKIP_DIRS 与深度上限） */
async function walkFiles(root: string): Promise<string[]> {
  const fsp = await fs()
  const pathMod = await import('node:path')
  const out: string[] = []
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }]
  // 下标推进而不是 shift()：大目录下 shift 是 O(n²)，仓库根曾因未跳过 .tmp 走到 19.5 万项
  for (let head = 0; head < queue.length; head++) {
    const { dir, depth } = queue[head]
    if (depth > MAX_DEPTH) continue
    let entries: import('node:fs').Dirent[]
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      const full = pathMod.join(dir, e.name)
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue
        queue.push({ dir: full, depth: depth + 1 })
      } else if (e.isFile()) {
        out.push(full)
      }
    }
  }
  return out
}

/** glob — 按模式查找文件（按修改时间倒序，上限 100） */
export const globTool: AgentTool = {
  name: 'glob',
  description:
    'Find files whose paths match a glob pattern (supports ** and *). Returns file paths only — never directories — ' +
    'sorted by modification time (newest first), under the given directory (default: the working directory). ' +
    'Dependency and build directories (node_modules, dist, .git …) are always excluded. ' +
    'Use this tool instead of shell find/ls when you need to locate files by name or extension.',
  parameters: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'glob 模式，例如 "**/*.ts"、"src/**/Board.vue"' },
      path: { type: 'string', description: '搜索根目录（默认工作目录）' },
    },
    required: ['pattern'],
  },
  // : 只读检索 → 可并行
  concurrencySafe: true,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const pattern = String(args.pattern ?? '').trim()
    if (!pattern) throw new Error('pattern 不能为空')
    const root = args.path ? await resolveInputPath(String(args.path), ctx?.cwd) : await resolveInputPath('.', ctx?.cwd)
    const fsp = await fs()
    const pathMod = await import('node:path')
    // 模型很习惯把整条绝对路径塞进 pattern（"F:\\proj\\src\\*.ts"），而下面按 rel=relative(root,f)
    // 匹配 ⇒ 绝对 pattern 永远匹配不上，只回一句 "No files matched"，模型据此认定"我看不了目录"
    // （群聊实测症状：调了 glob/read 却说"抱歉，我无法直接查看目录内容"）。
    // 治法：pattern 落在 root 内就换成相对 root 的模式；pattern 本身就是个目录就当 root 用。
    const rootSlash = root.replace(/\\/g, '/').replace(/\/+$/, '')
    let absPattern = pattern.replace(/\\/g, '/')
    if (pathMod.isAbsolute(pattern)) {
      const p = pattern.replace(/\\/g, '/')
      const prefix = rootSlash + '/'
      // 先判"它其实是个目录"（模型常把目录当 pattern 传）：再判前缀剥离，两者顺序反了会
      // 把目录路径剥成 "src/runtime" 这种永远匹配不上任何东西的模式
      if (!p.includes('*')) {
        try {
          if ((await fsp.stat(p)).isDirectory()) return globTool.execute({ ...args, path: p, pattern: '**/*' }, ctx)
        } catch { /* 不存在/不可达 → 继续按模式处理 */ }
      }
      if (p.toLowerCase().startsWith(prefix.toLowerCase())) {
        absPattern = p.slice(prefix.length)
      }
    }
    const re = globToRegExp(absPattern)

    const files = await walkFiles(root)
    const hits: Array<{ p: string; mtime: number }> = []
    for (const f of files) {
      const rel = pathMod.relative(root, f).replace(/\\/g, '/')
      const base = pathMod.basename(f)
      if (!re.test(rel) && !re.test(base)) continue
      let mtime = 0
      try { mtime = (await fsp.stat(f)).mtimeMs } catch { /* ignore */ }
      hits.push({ p: f, mtime })
    }
    hits.sort((a, b) => b.mtime - a.mtime)
    const capped = hits.slice(0, GLOB_LIMIT)
    if (!capped.length) {
      // 「那里没有文件」与「那一条路我根本没去看」必须分开说 —— 给知识检索修过同一形状，
      // glob 这一格漏了：绝对 pattern 不在 root 内时上面那段剥离不生效，必然空手而归，而旧措辞
      // 回的是 "No files matched"。群聊实测：四位据此断言「E:\ 仅可 glob、那棵树里没有 wq.json」，
      // 把整条环境结论建立在一句假读数上（盘上那棵树真的存在，只是没被搜过）。
      const norm = pattern.replace(/\\/g, '/').toLowerCase()
      if (pathMod.isAbsolute(pattern) && !norm.startsWith(rootSlash.toLowerCase() + '/') && norm !== rootSlash.toLowerCase()) {
        return {
          __text: `这条没去搜：绝对路径 "${pattern}" 落在我这一轮的工作目录 ${root} 外面，`
            + `我没有在那棵树下找过任何东西 —— 这句**不是**「那里没有文件」，是「我没看过」。`
            + `办法：把 path 参数指到那个目录（如 path:"${pattern.replace(/[\\/]([^\\/])*$/, '')}"）我再搜一次；`
            + `或者由人把这棵树加进工作目录/档案的可读范围。`,
        }
      }
      return {
        __text: `No files matched pattern "${pattern}" under ${root}`
          + `（pattern 请用相对工作目录的写法，如 "src/**/*.ts"；要换目录请填 path 参数，而不是把绝对路径塞进 pattern）`,
      }
    }
    const head = hits.length > GLOB_LIMIT ? `Found ${hits.length} files, showing newest ${GLOB_LIMIT}:\n` : `Found ${hits.length} files:\n`
    return { __text: head + capped.map((h) => h.p).join('\n') }
  },
}

/** grep — 正则搜索文件内容（按文件分组输出，上限 250 匹配） */
export const grepTool: AgentTool = {
  name: 'grep',
  description:
    'Search file contents with a regular expression. Returns matching lines grouped by file, each prefixed with its ' +
    '1-based line number. Optional include filters file names by glob (e.g. "*.ts"). ' +
    'Dependency and build directories are always excluded; binary and >2MB files are skipped. ' +
    'Use this tool instead of shell grep/rg/findstr.',
  parameters: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: '正则表达式（JavaScript/RE2 子集语法）' },
      path: { type: 'string', description: '搜索根目录（默认工作目录）' },
      include: { type: 'string', description: '只搜索匹配该 glob 的文件名，例如 "*.ts"' },
    },
    required: ['pattern'],
  },
  // : 只读检索 → 可并行
  concurrencySafe: true,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const raw = String(args.pattern ?? '')
    if (!raw) throw new Error('pattern 不能为空')
    let re: RegExp
    try {
      re = new RegExp(raw, 'i')
    } catch (e) {
      throw new Error(`正则非法：${raw}（${e instanceof Error ? e.message : String(e)}）`, { cause: e })
    }
    const root = args.path ? await resolveInputPath(String(args.path), ctx?.cwd) : await resolveInputPath('.', ctx?.cwd)
    const includeRe = args.include ? globToRegExp(String(args.include)) : null
    const fsp = await fs()
    const pathMod = await import('node:path')

    const files = await walkFiles(root)
    const perFile = new Map<string, string[]>()
    let total = 0
    let shown = 0
    for (const f of files) {
      if (includeRe && !includeRe.test(pathMod.basename(f))) continue
      let text: string
      try {
        const st = await fsp.stat(f)
        if (st.size > GREP_MAX_FILE_BYTES) continue
        const buf = await fsp.readFile(f)
        if (buf.includes(0)) continue // 二进制
        text = buf.toString('utf8')
      } catch { continue }
      const lines = text.split(/\r\n|\n|\r/)
      const matched: string[] = []
      for (let i = 0; i < lines.length; i++) {
        if (!re.test(lines[i])) continue
        total++
        if (shown >= GREP_LIMIT) continue
        let line = lines[i]
        if (line.length > GREP_MAX_LINE_CHARS) line = line.slice(0, GREP_MAX_LINE_CHARS) + ' ... (truncated)'
        matched.push(`Line ${i + 1}: ${line}`)
        shown++
      }
      if (matched.length) perFile.set(f, matched)
    }
    if (!total) return { __text: `No matches found for /${raw}/ under ${root}` }
    const head = total > shown ? `Found ${shown} of ${total} matches (capped at ${GREP_LIMIT}):` : `Found ${total} matches:`
    const body = [...perFile.entries()].map(([f, lines]) => `${f}\n${lines.join('\n')}`).join('\n\n')
    return { __text: `${head}\n\n${body}` }
  },
}
