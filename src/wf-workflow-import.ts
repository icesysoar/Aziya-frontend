/**
 * workflow-import.ts — 「导入工作流」的归一与落盘（POST /api/workflows/import 的承载层）
 * ============================================================================
 * 为什么要有这一层：导出有三口（顶栏导出 = version:1 信封 / Ctrl+E = vue-flow-1 /
 * 工作流库右键 = 服务端文档全文），形状各不相同；而「给成员看」要求导入这一口
 * **三种都认**，并且落进与开机读盘同一条链路（applyWfDoc 迁移 → writeWfDoc 落盘），
 * 不在路由里另搭第二套写盘。
 *
 * 三条铁律：
 *   ① **同名永不覆盖** —— page 撞了（盘上有文件 / 内存里有桶）就加尾号让位，
 *      与画布「造新节点让尾号」同一条精神；导入是「多看一份」，不是「替换一份」。
 *   ② 迁移与读侧共读同一份判据（applyWfDoc / writeWfDoc 里那两份），本层不另写映射。
 *   ③ 身份折（重名/重 id）不在这里做 —— 前端 loadFromServer 读盘时经 foldCanvasIdentity
 *      统一折（workflow-storage.ts），导入的文档与任何盘上文档走同一条读路。
 *
 * 本层可单测（tmp 目录 + 裸桶），不起浏览器也不碰用户真根。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { safeFileSegment } from './core-fs-segment.ts'
import { applyWfDoc, writeWfDoc } from './wf-workflow-store.ts'
// H6 V9: 导入进来的老导出同样自动升级（与启动读盘/保存写侧同一份判据与登记闸）
import { autoUpgradeH6LegacyDoc, type H6AutoUpgradeOptions } from './h6-auto-upgrade.ts'
/** page 键的白名单（与 fs-segment 的 PLAIN 同形）：URL/文件名/桶键三处都干净。
 *  中文名字留在 name（显示标签），不进 page —— 否则文件名走 _enc_ 编码，成员对不上号。 */
const PAGE_PLAIN = /^[A-Za-z0-9_-]{1,64}$/

export interface NormalizedImport {
  ok: true
  name: string
  basePage: string
  nodes: Array<Record<string, any>>
  edges: Array<Record<string, any>>
  appLayout: unknown
  groups?: unknown[]
  uiState?: unknown
  stashed?: unknown
}

/**
 * 把三种导出形状归一成「可落盘的一份图」。纯函数，不碰盘。
 * 校验口径与前端 workflow-io.validateWorkflow 对齐（nodes 非空、每颗有 id/type），
 * 但消费方不同：那边是「灌进当前画布」，这边是「落成一份新文档」。
 */
export function normalizeImportedDoc(raw: unknown, filename: string): NormalizedImport | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '不是有效的工作流 JSON（需要一个对象）' }
  }
  const outer = raw as Record<string, any>
  // 旧嵌套信封 { workflow: {...} }（useWorkflowPersistence 那一口认的形状）一并认
  const doc: Record<string, any> = (outer.workflow && typeof outer.workflow === 'object' && Array.isArray(outer.workflow.nodes))
    ? outer.workflow
    : outer
  if (!Array.isArray(doc.nodes) || doc.nodes.length === 0) {
    return { ok: false, error: 'nodes 必须是非空数组（空图没有可导入的内容）' }
  }
  for (const n of doc.nodes) {
    if (!n || typeof n.id !== 'string' || !n.id || !n.type) {
      return { ok: false, error: `有节点缺少 id/type：${JSON.stringify(n && n.id)}` }
    }
  }
  const edgesRaw = Array.isArray(doc.edges) ? doc.edges : []
  const edges: Array<Record<string, any>> = []
  for (let i = 0; i < edgesRaw.length; i++) {
    const e = edgesRaw[i]
    if (!e || !e.source || !e.target) continue // 悬空/残缺边不落盘（读侧同样会滤）
    edges.push({ ...e, id: e.id || `e_imp_${i}` })
  }
  const stem = String(filename || '').replace(/\.json$/i, '').trim()
  const name = String(doc.name || stem || '导入的工作流').trim() || '导入的工作流'
  const pageRaw = String(doc.page || '').trim()
  const basePage = PAGE_PLAIN.test(pageRaw) ? pageRaw
    : PAGE_PLAIN.test(stem) ? stem
    : `imported-${Date.now()}`
  const out: NormalizedImport = {
    ok: true,
    name,
    basePage,
    nodes: doc.nodes,
    edges,
    appLayout: doc.appLayout ?? null,
  }
  if (Array.isArray(doc.groups)) out.groups = doc.groups
  if (doc.uiState && typeof doc.uiState === 'object') out.uiState = doc.uiState
  if (doc.stashed != null) out.stashed = doc.stashed
  return out
}

export interface ImportResult {
  ok: boolean
  page?: string
  name?: string
  /** 原名被占 ⇒ 让了尾号（界面要如实说出来，不静默改名） */
  renamed?: boolean
  nodeCount?: number
  edgeCount?: number
  error?: string
}

/** T7 异常守卫：路径落在普通文件之下时，mkdirSync 只会报 ENOENT；
 *  显式判成 EACCES，让「权限/路径不可写」与「目录不存在」不混为一谈。 */
function ensureWritableDir(dir: string): void {
  for (const p of [dir, pathMod.dirname(dir)]) {
    if (fs.existsSync(p) && !fs.statSync(p).isDirectory()) {
      const err: NodeJS.ErrnoException = new Error(`EACCES: 目标目录不可写（路径上存在普通文件）：${p}`)
      err.code = 'EACCES'
      throw err
    }
  }
}

/** T7 半写守卫：清掉本轮让位过的 page 对应的 `.tmp-<pid>-<ts>` 半截临时文件；
 *  只删文件，不碰目录，也不碰其他 page 的临时产物。 */
function cleanupImportTemps(dir: string, pages: string[]): void {
  try {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return
    const prefixes = pages.map((p) => `${safeFileSegment(p)}.json.tmp-`)
    for (const name of fs.readdirSync(dir)) {
      if (!prefixes.some((pre) => name.startsWith(pre))) continue
      const full = pathMod.join(dir, name)
      try {
        if (fs.statSync(full).isFile()) fs.unlinkSync(full)
      } catch { /* 清不掉不掩盖主流程错误 */ }
    }
  } catch { /* 目录不可读时跳过清理 */ }
}

/**
 * 归一 → 让位 → 灌桶 → 落盘。pageWorkflows 就是 server 那只内存桶（引用传入）。
 * 落盘走 writeWfDoc（原子写 + 写侧迁移），灌桶走 applyWfDoc（读侧迁移）——
 * 与开机读盘、显式保存是同一条链路，导入的文档开机即在、清单即见。
 * T7：先落盘成功再灌内存桶；写入中断/权限拒绝时清掉半截临时文件，同名永不覆写。
 */
export function importWorkflowDoc(
  dir: string,
  pageWorkflows: Record<string, any>,
  raw: unknown,
  filename: string,
  h6Opts: H6AutoUpgradeOptions | false = {},
): ImportResult {
  const norm = normalizeImportedDoc(raw, filename)
  if (!norm.ok) return norm
  const taken = (p: string) =>
    fs.existsSync(pathMod.join(dir, safeFileSegment(p) + '.json')) || pageWorkflows[p] !== undefined
  let page = norm.basePage
  let n = 2
  const candidates: string[] = []
  while (taken(page)) {
    candidates.push(page)
    if (n > 999) return { ok: false, error: `同名让位超过 999 次（${norm.basePage}），请先清理同名文档` }
    page = `${norm.basePage}-${n++}`
  }
  candidates.push(page)
  const wf: any = { nodes: new Map(), edges: new Map(), name: norm.name }
  const doc: Record<string, any> = {
    page,
    name: norm.name,
    version: 1,
    nodes: norm.nodes,
    edges: norm.edges,
    appLayout: norm.appLayout,
    savedAt: new Date().toISOString(),
  }
  if (norm.groups !== undefined) doc.groups = norm.groups
  if (norm.uiState !== undefined) doc.uiState = norm.uiState
  if (norm.stashed !== undefined) doc.stashed = norm.stashed
  // 导入的老导出也过同一道自动升级（闸关交回原文档，不伪造规范身份）
  const finalDoc = h6Opts === false ? doc : (autoUpgradeH6LegacyDoc(doc, h6Opts).doc as Record<string, any>)
  applyWfDoc(finalDoc, () => wf)
  try {
    ensureWritableDir(dir)
    fs.mkdirSync(dir, { recursive: true })
    const target = pathMod.join(dir, safeFileSegment(page) + '.json')
    if (fs.existsSync(target)) {
      const err: NodeJS.ErrnoException = new Error(`EEXIST: 同名文档已存在，拒绝覆写：${target}`)
      err.code = 'EEXIST'
      throw err
    }
    writeWfDoc(dir, page, wf)
  } catch (e: any) {
    cleanupImportTemps(dir, candidates)
    return { ok: false, error: `落盘失败：${e?.code ? e.code + '：' : ''}${e?.message || e}` }
  }
  cleanupImportTemps(dir, candidates)
  pageWorkflows[page] = wf
  return { ok: true, page, name: wf.name, renamed: page !== norm.basePage, nodeCount: wf.nodes.size, edgeCount: wf.edges.size }
}