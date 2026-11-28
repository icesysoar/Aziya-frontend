'use strict'
/**
 * backend-dev-watch.ts — 开发态「后端源码看守」
 * ============================================================================
 * 为什么要它（用户 2026-10-30「优化下修改代码会自动刷新相当是重启一样的」）：
 * 改一段后端代码，原本要「停掉应用 → 重启」，观感与重启无异。本模块只干一件事：
 * **算出后端真正会加载的那些源文件，变了就报一声**。换进程的活儿在 main.ts
 * （它才是后端的持有者），本文件不 spawn、不 kill、不碰端口。
 */
/**
 * 为什么不是「盯几个目录」：目录口径两个方向都会错。
 *   · 盯少了 ⇒ 改了不在名单里的文件，后端不重启 ⇒ 界面跑的是旧行为（假绿，最坏）。
 *   · 盯多了 ⇒ 改一个纯前端文件也重启后端 ⇒ 白白断连一次（比不重启还烦）。
 * 所以口径 = **从后端入口出发的静态 import 闭包** + **节点包那一格动态装配的文件**
 *   （executor-loader / route-loader 用 import() 动态加载，静态扫不到 ⇒ 单独点名）。
 */
/**
 * 动态装配那两处的真值源（别猜，看代码）：
 *   · src/node-packages/executor-loader.ts → `<包根>/<dir>/executor.ts` + `node.json`
 *   · src/node-packages/route-loader.ts    → `<包根>/<dir>/routes.ts`
 * 开发态包根 = `src/node-packages`（lib/node-packages-root.ts 的开发档 fallback）。
 *
 * 轮询而不是 fs.watch：本仓在网络映射盘上（vite.config.ts 那条实测：chokidar 的原生
 * fs.watch 在 SMB 上直接崩 errno -4094），而 vite 自己也已经选了 usePolling。
 * 代价是有一拍延迟（默认 700ms），换来「换机器也不会崩」。
 * ============================================================================
 */
import fs from 'node:fs'
import path from 'node:path'
/** 后端入口（仓库相对路径）—— 唯一一份 */
export const BACKEND_ENTRY_REL = 'src/sys-server.ts'
/** 开发态节点包根（仓库相对路径）—— 与 lib/node-packages-root.ts 的开发档 fallback 同点 */
export const DEV_PACKAGES_ROOT_REL = 'node-packages'
/**
 * 轮询间隔（毫秒）—— 默认值。
 * 2026-11-07 卡顿排查：原值 700ms 会把后端 import 闭包（数百枚 ts/json）每 0.7s 全量 stat 一遍，
 * 实测吃掉主进程约 1.5 核（线程级采样：单线程 76%）。放慢到 3s：改后端代码最多晚 3 秒换进程，
 * 对开发手感几乎无差别，白烧的 CPU 降到 1/4。
 */
const DEFAULT_POLL_MS = 3000

/**
 * 扫源码用到的文件系统面（可注入 ⇒ 单测不必碰真盘）。
 * 只暴露三件够用的：存在否、读文本、列目录。
 */
export interface ScanIO {
  exists(p: string): boolean
  readFile(p: string): string
  readDir(p: string): string[]
}

/** 真盘实现（本文件内部用；单测要注入的是 ScanIO，不是这一份） */
const fsIO: ScanIO = {
  exists: (p) => {
    try { return fs.existsSync(p) } catch { return false }
  },
  readFile: (p) => {
    try { return fs.readFileSync(p, 'utf8') } catch { return '' }
  },
  readDir: (p) => {
    try { return fs.existsSync(p) ? fs.readdirSync(p) : [] } catch { return [] }
  },
}

/**
 * 从一段源码里取出它的**相对** import 说明符。
 *
 * 只认三种形状：
 *   · `import … from './x.ts'` / `export … from './x.ts'`
 *   · `import './x.ts'`（**副作用导入，没有 from 子句** —— 漏了它就漏看了真文件）
 *   · `import('./x.ts')`（动态）
 * 裸说明符（'vue' / 'node:fs'）不归我们管 —— 那是 node_modules 与内置模块，改它们不换后端。
 */
/**
 * ⚠ 注释与字符串里出现的 `from './x.ts'` 会被一并收进来（正则不解析语法树）。
 *   这个方向的错**是安全的**：多看一个不存在的文件只是白扫一次，不会漏看真文件。
 *   反方向（漏看）才致命，所以宁可多收。
 *
 * ⚠ `import type` / `export type` **不算**运行时导入（擦类型时就被抹掉了）⇒ 这一类要剔掉。
 *   剔不剔的差别很实：`capability-renderers.ts` 只被 `import type` 引着时，
 *   它连同它引的 8 个 Board.vue 会整串进名单 ⇒ 改一个纯前端文件也重启后端。
 */
export function relativeSpecifiers(source: string): string[] {
  const out = new Set<string>()
  // 先把纯类型导入整段抹掉（`import type … from '…'` / `export type … from '…'`）
  const runtime = source.replace(/\b(?:import|export)\s+type\b[^\n]*?from\s*['"][^'"]+['"]/g, '')
  const patterns = [
    /\bfrom\s*['"]([^'"]+)['"]/g,      // import … from '…' / export … from '…'
    /\bimport\s*['"]([^'"]+)['"]/g,     // 副作用导入 `import './x.ts'`（没有 from 子句！）
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g, // 动态 import('…')
  ]
  for (const re of patterns) {
    re.lastIndex = 0
    let m: RegExpExecArray | null = re.exec(runtime)
    while (m) {
      if (m[1].startsWith('.')) out.add(m[1])
      m = re.exec(runtime)
    }
  }
  return [...out]
}

/**
 * 后端（纯 Node + 擦类型）**能**加载的扩展名。
 *
 * 这一条不是拍脑袋：`.vue` / `.css` / `.svg` 在 Node 下压根加载不了（ERR_UNKNOWN_FILE_EXTENSION），
 * 所以它们**永远**不在后端的运行时模块图里。把它们算进名单 = 改一个纯前端文件也重启后端。
 */
export const LOADABLE_EXT = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json']

/**
 * 把一个相对说明符解析成真实文件路径；解不出（不存在 / 是裸说明符 / 加载不了的类型）返回 null。
 * 候选顺序 = 原样 → 补 `.ts` → 补 `index.ts`（目录当模块用）。
 */
export function resolveRelative(fromFile: string, spec: string, io: ScanIO = fsIO): string | null {
  if (!spec.startsWith('.')) return null
  const base = path.resolve(path.dirname(fromFile), spec)
  const candidates = [base]
  if (!/\.[a-z0-9]+$/i.test(base)) {
    candidates.push(base + '.ts', path.join(base, 'index.ts'))
  }
  for (const c of candidates) {
    if (!io.exists(c)) continue
    if (!LOADABLE_EXT.includes(path.extname(c).toLowerCase())) return null
    return c
  }
  return null
}

/**
 * 静态 import 闭包：从若干入口出发，跟着相对 import 一直走到底。
 * 返回绝对路径数组（去重、排序）。
 */
export function importClosure(entries: string[], io: ScanIO = fsIO): string[] {
  const seen = new Set<string>()
  const queue = [...entries]
  while (queue.length) {
    const file = queue.shift() as string
    if (seen.has(file)) continue
    if (!io.exists(file)) continue
    seen.add(file)
    for (const spec of relativeSpecifiers(io.readFile(file))) {
      const resolved = resolveRelative(file, spec, io)
      if (resolved && !seen.has(resolved)) queue.push(resolved)
    }
  }
  return [...seen].sort()
}

/**
 * 节点包那一格**动态装配**的文件（静态 import 扫不到的那部分）：
 * 每个包目录下的 `executor.ts` / `routes.ts` / `node.json`。
 * `node.json` 也在名单里 —— 它是 `/object_info` 的数据源，改它同样要换后端。
 */
export function packageDynamicEntries(packagesRoot: string, io: ScanIO = fsIO): string[] {
  const out: string[] = []
  for (const dir of io.readDir(packagesRoot)) {
    for (const name of ['executor.ts', 'routes.ts', 'node.json']) {
      const p = path.join(packagesRoot, dir, name)
      if (io.exists(p)) out.push(p)
    }
  }
  return out.sort()
}

/** 一次扫描的结果 */
export interface BackendSourceScan {
  /** 后端入口（绝对路径） */
  entry: string
  /** 后端真正会加载的文件（绝对路径，去重排序） */
  files: string[]
  /** 节点包根（绝对路径） */
  packagesRoot: string
}

/**
 * 扫出后端会加载的全部源文件。
 * 口径 = 静态 import 闭包（后端入口） ∪ 节点包动态装配那一格（含它们各自的 import 闭包）。
 */
export function scanBackendSources(root: string, io: ScanIO = fsIO): BackendSourceScan {
  const entry = path.join(root, BACKEND_ENTRY_REL)
  const packagesRoot = path.join(root, DEV_PACKAGES_ROOT_REL)
  const dynamic = packageDynamicEntries(packagesRoot, io)
  const files = importClosure([entry, ...dynamic], io)
  return { entry, files, packagesRoot }
}

/** 文件指纹（改动判据）：mtime + size。内容变了但大小与 mtime 都没变 = 极罕见，认了。 */
export interface FileStamp {
  mtimeMs: number
  size: number
}

function stampOf(p: string): FileStamp | null {
  try {
    const st = fs.statSync(p)
    return { mtimeMs: st.mtimeMs, size: st.size }
  } catch {
    return null
  }
}

function sameStamp(a: FileStamp | null | undefined, b: FileStamp | null | undefined): boolean {
  if (!a || !b) return a === b
  return a.mtimeMs === b.mtimeMs && a.size === b.size
}

/** 看守器对外形状 */
export interface BackendWatcher {
  /** 停掉轮询（退出时调） */
  stop(): void
  /** 立刻查一次；返回变了的文件（相对仓库根），没变返回空数组 */
  check(): string[]
  /** 当前被看的文件数（绝对路径口径） */
  fileCount(): number
}

/** 看守器的参数 */
export interface BackendWatcherOptions {
  /** 仓库根 */
  root: string
  /** 变了就调它（参数 = 变了的文件，仓库相对路径） */
  onChange: (changed: string[]) => void
  /** 轮询间隔（毫秒） */
  intervalMs?: number
  /** 注入用（单测）；缺省真盘 */
  io?: ScanIO
}

/**
 * 造一个看守器。
 *
 * 判定流程（每轮）：
 *   ① 逐个 stat 已知的文件 —— 谁的 (mtime,size) 变了 ⇒ 它进「变了的」名单；
 *   ② 节点包根目录的 mtime 变了 ⇒ 说明有包目录增删 ⇒ 重扫（可能有新 routes.ts）；
 *   ③ 名单非空 ⇒ 重算一遍闭包（把新 import 进来的文件补进来）⇒ 回调 onChange。
 *
 * ⚠ 重扫会读盘，所以只在**真的变了**的时候才做 —— 每轮只 stat，不读。
 */
export function createBackendWatcher(opts: BackendWatcherOptions): BackendWatcher {
  const io = opts.io || fsIO
  const interval = Math.max(120, opts.intervalMs || DEFAULT_POLL_MS)
  let scan = scanBackendSources(opts.root, io)
  let stamps = new Map<string, FileStamp | null>()
  let pkgRootStamp: FileStamp | null = null
  let timer: ReturnType<typeof setInterval> | null = null

  const restamp = (): void => {
    const next = new Map<string, FileStamp | null>()
    for (const f of scan.files) next.set(f, stampOf(f))
    stamps = next
    pkgRootStamp = stampOf(scan.packagesRoot)
  }
  restamp()

  const check = (): string[] => {
    const changed: string[] = []
    for (const f of scan.files) {
      const now = stampOf(f)
      const before = stamps.get(f)
      if (!sameStamp(before, now)) changed.push(f)
    }
    const pkgNow = stampOf(scan.packagesRoot)
    const pkgChanged = !sameStamp(pkgRootStamp, pkgNow)
    if (!changed.length && !pkgChanged) return []

    // 重扫：把新 import 进来的文件与新包的动态文件补进名单
    const nextScan = scanBackendSources(opts.root, io)
    const before = new Set(scan.files)
    scan = nextScan
    restamp()
    const rel = (abs: string): string => path.relative(opts.root, abs).split(path.sep).join('/')
    const out = changed.map(rel)
    // 名单本身变了（新增/移除文件）也算一次变更 —— 新 import 进来的那个文件此刻就在名单里
    for (const f of scan.files) if (!before.has(f)) out.push(rel(f))
    const uniq = [...new Set(out)].sort()
    if (uniq.length) opts.onChange(uniq)
    return uniq
  }

  timer = setInterval(() => {
    try { check() } catch (e) {
      // 看守自身出错不许拖垮壳 —— 但必须出声（§2.13 ⑧：吞异常必须有一行可见的交代）
      console.error('[dev-watch] 后端源码看守这一轮失败（继续盯）:', e instanceof Error ? e.message : e)
    }
  }, interval)
  // Node 侧定时器默认会拖住进程退出；壳退出时不该被它卡住
  if (typeof timer === 'object' && timer && typeof (timer as { unref?: () => void }).unref === 'function') {
    (timer as { unref: () => void }).unref()
  }

  return {
    stop(): void {
      if (timer !== null) { clearInterval(timer); timer = null }
    },
    check,
    fileCount(): number { return scan.files.length },
  }
}
