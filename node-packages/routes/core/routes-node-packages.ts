/**
 * routes-node-packages.ts — 节点包**外置目录**的读面（第一步）。
 * 为什么要这一格：包清单今天是 `import.meta.glob` 编译期固化进产物的（见 `node-packages/index.ts` 头注），
 * 所以「盘上放一只包」与「应用里有几只包」是两件事 —— 后者根本不读盘。第一步先把真相挪到盘上：
 * 后端扫节点包根（落点唯一在 `runtime-data.ts` 的 `NODE_PACKAGES_ROOT`：装机态 = 安装目录旁那一格，
 * 开发态 = 仓库同名那一格，翻档）出清单，谁往目录里丢/删文件都立刻能从这条口看到。
 * 这一支读盘也写状态：`/state` 那条 PUT 写的是 `<隐私根>/settings/node-packages.json`（开启名单），
 * **包目录本身永不写** —— 那是程序目录，而且"哪些开着"是用户状态、不是包的内容。
 */
import fs from 'node:fs'
import path from 'node:path'
import { NODE_PACKAGES_ROOT, NODE_PACKAGES_STATE_FILE, WORKFLOWS_ROOT, resolveUnder } from '../../../src/core-runtime-data.ts'
import { typesOfWorkflowDoc, type WorkflowTypeUsage } from '../../../src/node-package-usage.ts'
import { writeJsonAtomic } from '../../../src/core-atomic-write.ts'
import { checkPackageContract, SHELL_PACKAGE_CONTRACT_VERSION, type ContractWorkflowRef } from '../../../src/shell-package-contract.ts'
export interface NodePackageDirEntry {
  slug: string
  /** 目录里有没有 index.mjs（外置包的可加载入口；第二步的产物形状） */
  hasEntry: boolean
  /** `<slug>/package.json` 的内容；读不到或不是 JSON 时为 null（清单仍会列出这只包，只是没元数据） */
  manifest: Record<string, unknown> | null
  files: string[]
  /**
   * 契约判定（PACKAGE-CONTRACT.md）。`ok:false` ⇒ 装载器一律不加载、工作流不物化。
   * 判定只有一份实现（`shell-package-contract.ts`），这里只是把它端给渲染层 ——
   * 渲染层拿不到 fs，不能自己重算，也不该另立一套口径。
   */
  conformance: { ok: boolean; errors: string[]; warnings: string[]; workflows: ContractWorkflowRef[] }
}

/** 扫外置根。目录不存在 = 空清单（不是错误：出厂态就该是空的） */
export function listExternalPackages(root: string = NODE_PACKAGES_ROOT): { root: string; rootExists: boolean; packages: NodePackageDirEntry[]; contract: { version: string; doc: string; docPath: string; present: boolean } } {
  const out = {
    root,
    rootExists: false,
    packages: [] as NodePackageDirEntry[],
    contract: {
      version: SHELL_PACKAGE_CONTRACT_VERSION,
      doc: 'PACKAGE-CONTRACT.md',
      docPath: path.join(root, 'PACKAGE-CONTRACT.md'),
      present: !!root && fs.existsSync(path.join(root, 'PACKAGE-CONTRACT.md')),
    },
  }
  if (!root || !fs.existsSync(root)) return out
  out.rootExists = true
  // 页面撞名表在包之间共享：两个包都交 workflows/main.json 时必须判得出来
  const seenPages = new Map<string, string>()
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    if (!e.isDirectory() || !e.name || e.name.startsWith('.') || e.name.startsWith('_') || e.name === 'node_modules') continue
    const dir = path.join(root, e.name)
    let files: string[] = []
    try {
      files = fs.readdirSync(dir).filter((f) => !f.startsWith('.')).sort()
    } catch { continue }
    let manifest: Record<string, unknown> | null = null
    try {
      const raw = fs.readFileSync(path.join(dir, 'package.json'), 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') manifest = parsed as Record<string, unknown>
    } catch { /* 没带 manifest 也照样列出来 —— 列目录的真相不该被元数据卡住 */ }
    let conformance: NodePackageDirEntry['conformance'] = { ok: false, errors: ['缺 package.json'], warnings: [], workflows: [] }
    try {
      if (manifest && manifest.specVersion !== 2) {
        // 只有 specVersion 2 才进契约判定：仓库里那些 npm 用途的 package.json 不是节点包
        conformance = { ok: false, errors: [`不是 specVersion 2 的外置包（当前 ${String(manifest.specVersion ?? '未声明')}），壳不会装载`], warnings: [], workflows: [] }
      } else {
        const check = checkPackageContract(dir, { seenPages })
        conformance = { ok: check.ok, errors: check.errors, warnings: check.warnings, workflows: check.workflows }
      }
    } catch (error) {
      conformance = { ok: false, errors: [`契约检查异常：${error instanceof Error ? error.message : String(error)}`], warnings: [], workflows: [] }
    }
    out.packages.push({ slug: e.name, hasEntry: files.includes('index.mjs'), manifest, files, conformance })
  }
  out.packages.sort((a, b) => a.slug.localeCompare(b.slug))
  return out
}

/**
 * 盘上每张工作流用到了哪些节点类型（：面板要能说「关掉这组会碰到哪几张图」）。
 * 现算而不另存一份索引 —— 图是用户在画布上改的，任何第二份「包↔图」账都会先漂。
 * 读不到 JSON 的那张**跳过并算进 untyped 读数**（坏文档不该让整条关联消失，也不该被静默当成"没用到"）。
 */
export function listWorkflowTypeUsage(root: string = WORKFLOWS_ROOT): { workflows: WorkflowTypeUsage[]; skipped: string[] } {
  const workflows: WorkflowTypeUsage[] = []
  const skipped: string[] = []
  if (!root || !fs.existsSync(root)) return { workflows, skipped }
  for (const f of fs.readdirSync(root).sort()) {
    if (!f.endsWith('.json') || f.startsWith('.') || f.endsWith('.migrated')) continue
    const page = f.replace(/\.json$/, '')
    let doc: unknown = null
    try {
      doc = JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'))
    } catch { skipped.push(page); continue }
    const name = String((doc as { name?: unknown })?.name || '').trim() || page
    workflows.push({ page, name, types: typesOfWorkflowDoc(doc) })
  }
  return { workflows, skipped }
}

/**
 * 开启状态（`settings/node-packages.json`）：`{ opened, seen }`；**文档不存在 ⇒ null**。
 * 为什么单独一份文档而不写进包目录：装机态那一格是程序目录（可能只读），而且"哪些开着"是**用户状态**，
 * 不是包的内容。null 与"空文档"必须分得开：前者 = 从没开过任何开关（装载器按"盘上全开"起步并补写一份），
 * 后者 = 用户自己把开关都关过（那就真的一个都不装）。混成一格就是"更新完应用变空"。
 */
export interface NodePackagesState { opened: string[]; seen: string[] }
export function readPackagesState(file: string = NODE_PACKAGES_STATE_FILE): NodePackagesState | null {
  if (!fs.existsSync(file)) return null
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<NodePackagesState>
    return {
      opened: Array.isArray(v?.opened) ? v.opened.map(String) : [],
      seen: Array.isArray(v?.seen) ? v.seen.map(String) : [],
    }
  } catch { return { opened: [], seen: [] } }
}

/**
 * PUT 只改 `opened`；`seen` 自动并上盘上现有那些 —— 「见过」不等于「开着」：
 * 用户刚丢进来的包进 seen 而**不进 opened**，要他在面板上自己开启（用户 2026-10-20 点名的那条）。
 */
export function writePackagesState(body: { opened?: unknown }, root: string = NODE_PACKAGES_ROOT, file: string = NODE_PACKAGES_STATE_FILE): NodePackagesState {
  const cur = readPackagesState(file) || { opened: [], seen: [] }
  const opened = (Array.isArray(body?.opened) ? body.opened.map(String) : cur.opened).filter((s) => !!s && !/[\\/]/.test(s))
  const onDisk = listExternalPackages(root).packages.map((p) => p.slug)
  const next: NodePackagesState = { opened, seen: [...new Set([...cur.seen, ...onDisk])].sort() }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  writeJsonAtomic(file, next)
  return next
}

/** 把外置根里的一个文件端出去（第二步的 `import()` 要用）。越权一律走 resolveUnder，不用 startsWith。 */
export function readExternalPackageFile(slug: string, name: string, root: string = NODE_PACKAGES_ROOT): { ok: boolean; code: number; body?: Buffer; type?: string; error?: string } {
  if (!slug || !name) return { ok: false, code: 400, error: 'slug 与 name 都要给' }
  const dir = resolveUnder(root, String(slug))
  if (!dir) return { ok: false, code: 400, error: 'slug 越出外置包根目录' }
  const target = resolveUnder(dir, String(name))
  if (!target) return { ok: false, code: 400, error: 'name 越出该包目录' }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return { ok: false, code: 404, error: '文件不在盘上' }
  return { ok: true, code: 200, body: fs.readFileSync(target), type: target.endsWith('.mjs') || target.endsWith('.js') ? 'text/javascript' : 'application/json' }
}

export function handleNodePackageRoutes(ctx: { method: string; path: string; q?: unknown; res: unknown; send: (res: unknown, code: number, obj: unknown) => boolean; json?: unknown }): boolean {
  const { method, path: p, q, res, send, json } = ctx
  // `q` 的形状由调用方给（本仓两种都有：普通对象与 URL 实例）⇒ 两种读法都认，别赌其中一种
  const pick = (k: string): string => {
    const anyQ = q as { [key: string]: unknown } & { get?: (k: string) => string | null }
    const v = anyQ && typeof anyQ.get === 'function' ? anyQ.get(k) : (anyQ || {})[k]
    return String(v == null ? '' : v)
  }
  if (method === 'GET' && p === '/api/node-packages/state') {
    send(res, 200, readPackagesState())
    return true
  }
  if (method === 'PUT' && p === '/api/node-packages/state') {
    send(res, 200, writePackagesState(json as { opened?: unknown }))
    return true
  }
  if (method !== 'GET') return false
  if (p === '/api/node-packages') {
    const r = listExternalPackages()
    // 一次往返带回开启状态：装载器要按它决定"哪些真的 import"，新丢进来的默认关
    const st = readPackagesState()
    send(res, 200, { ...r, count: r.packages.length, state: st })
    return true
  }
  // 契约正文：Agent 与写包的人都从这里读规则，不必去翻安装目录
  if (p === '/api/node-packages/contract') {
    const file = path.join(NODE_PACKAGES_ROOT || '', 'PACKAGE-CONTRACT.md')
    const present = !!NODE_PACKAGES_ROOT && fs.existsSync(file)
    send(res, 200, {
      version: SHELL_PACKAGE_CONTRACT_VERSION,
      present,
      path: file,
      markdown: present ? fs.readFileSync(file, 'utf8') : '',
      note: present ? '' : '安装目录缺 PACKAGE-CONTRACT.md：请重新安装，或从仓库 node-packages/ 拷一份到节点包根目录',
    })
    return true
  }
  if (p === '/api/node-packages/usage') {
    send(res, 200, listWorkflowTypeUsage())
    return true
  }
  if (p === '/api/node-packages/file') {
    const f = readExternalPackageFile(pick('slug'), pick('name'))
    if (!f.ok) { send(res, f.code, { error: f.error }); return true }
    // 渲染层是 file:// 源（origin=null），要能 import() 这个模块就得放行跨源 —— 只放本机回环这条口，
    // 且只放外置包根里的文件（越权在上面 resolveUnder 那一步已经拦掉）。
    const r = res as { writeHead: (c: number, h: Record<string, string>) => void; end: (b: Buffer) => void }
    r.writeHead(f.code, { 'content-type': String(f.type), 'access-control-allow-origin': '*', 'cache-control': 'no-store' })
    r.end(f.body as Buffer)
    return true
  }
  // 路径形别名 `/file/<slug>/<name…>`：包内**相对 import**（`./lib/x.js`）贴着模块 URL 解析，
  // 查询串形状（`file?slug=…`）会把它解析到 `/api/node-packages/...` 404（2026-12-08 实测）；
  // 装机态的 aziya-package:/ 协议本来就是路径形，这条给浏览器预览档的 HTTP 回退口补齐同一形状
  const fileAlias = p.match(/^\/api\/node-packages\/file\/([^/]+)\/(.+)$/)
  if (fileAlias) {
    const f = readExternalPackageFile(decodeURIComponent(fileAlias[1]), decodeURIComponent(fileAlias[2]))
    if (!f.ok) { send(res, f.code, { error: f.error }); return true }
    const r = res as { writeHead: (c: number, h: Record<string, string>) => void; end: (b: Buffer) => void }
    r.writeHead(f.code, { 'content-type': String(f.type), 'access-control-allow-origin': '*', 'cache-control': 'no-store' })
    r.end(f.body as Buffer)
    return true
  }
  return false
}
