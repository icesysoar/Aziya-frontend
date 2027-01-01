/**
 * workflow-store.ts — 画布工作流落盘存储层（mock/server.ts 接线，本层可单测）
 * ============================================================================
 * platform-09 起家：nodes/edges 曾只存内存，mock 重启即丢用户画布 → 单包 data/workflows.json。
 * 2026-09-20（用户「每一个工作流都要存成文档的形式，方便我后面加载」+「所有数据都用本地，
 * 不要用浏览器缓存」）升级为 **每工作流一个文档**：
 *   <dir>/<page>.json  { page, name, version, nodes: [], edges: [] }
 * 首载时若目录不存在而旧单包存在 → 自动逐工作流拆出迁移，原文件改名 *.migrated 备份。
 * version 一并落盘（旧单包丢失 version → mock 重启后乐观锁版本回到 2 的问题顺带修掉）。
 * page 来自客户端 URL 参数，进文件路径前必须过白名单（防 `..`/分隔符穿越）。
 */

import { atomicWriteFile } from './core-atomic-write.ts'
import fs from 'node:fs'
import pathMod from 'node:path'
// ③: 分组的形状判据与前端共读同一份（lib/node-groups.ts 是唯一实现；这里不写第二份）
import { normalizeWorkflowGroups } from './node-groups.ts'
import { normalizeWorkflowComments } from './node-comments.ts'
import { safeFileSegment } from './core-fs-segment.ts'
// ③: 与前端 deserializeNodes 共读同一张旧名映射（后端 run-surface 按 type 查执行器，
// 不迁移就会让旧图上的节点在机器面「类型未注册」，而画面上看着是正常的）
import { migrateGraphNodes, migrateGraphEdges } from './node-type-names.ts'
// H6 V9: 老图自动升级写回（登记闸 + 幂等）—— 读盘/导入/保存写侧共用同一份判据
import { autoUpgradeH6LegacyDoc, autoUpgradeH6LegacyWorkflowFile, hydrateHdaDoc, type H6AutoUpgradeOptions } from './h6-auto-upgrade.ts'
/** page → 文件名（白名单直用；不命中走 base64url 编码，文档内仍存原始 page 可复原） */
function wfFileNameOf(page: string): string {
  return safeFileSegment(page) + '.json'
}

/** 文件名 → page：wfFileNameOf 的逆运算。页身份**以文件名为准**：写侧永远落 `<page>.json`，
 *  清单/读单文档也按这个文件名找；盘上文档内嵌的 `page` 只是元数据，可能是旧版种子按包内
 *  basename 落盘时留下的异名（`dsh.json` 里写 page=dsh-workflow）。按内嵌 page 灌桶会让
 *  两份文件指向同一个页桶 —— 后读的那份覆盖 name/savedAt/version/data 且与先读那份的节点并集
 *  （实测：用户 8 节点带 boardOnly 的 dsh-workflow 被 6 节点种子洗回 2026-11-30/ver1）。 */
function wfPageOfFile(fileName: string): string {
  const stem = fileName.replace(/\.json$/, '')
  if (stem.startsWith('_enc_')) {
    try { return Buffer.from(stem.slice('_enc_'.length), 'base64url').toString('utf-8') } catch { /* 坏编码按原文 */ }
  }
  return stem
}

/** platform-29 同款 tmp+rename 原子写（崩在中间不留半截 JSON）
 * ⚠ 这一份留在原地（锁 write-atomic-single ④ 钉着）：它带 Windows 上 rename 撞占用的退避重试，
 *   与 mock/atomic-write.ts 那一颗「三行形状」不是同一件事，并进来就是改功能。 */
function writeAtomic(p: string, data: string): void {
  const tmp = `${p}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, data)
  // Windows 上杀软/索引器瞬时握着目标文件 → rename 会 EPERM/EACCES/EBUSY 抖一下;
  // 退避重试几次, 全部失败才抛 (抛前清掉自己的 tmp, 不留残留)。
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(tmp, p)
      return
    } catch (e: any) {
      const code = e?.code
      if (i >= 4 || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) {
        try { fs.unlinkSync(tmp) } catch { /* 尽力清理 */ }
        throw e
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * (i + 1))
    }
  }
}

function readWfDoc(file: string): any | null {
  try {
    const w = JSON.parse(fs.readFileSync(file, 'utf-8'))
    if (!w || typeof w !== 'object' || !Array.isArray(w.nodes)) return null
    return w
  } catch {
    return null
  }
}

/**
 * aziya 新增: 工作流清单 — 列出目录下全部工作流文档 (供节点库「工作流」Tab 消费)。
 * 每条 = { page, name, nodeCount, edgeCount, savedAt, modified }，按修改时间倒序。
 * 坏文档跳过；目录不存在 → 空数组（空壳零工作流是合法态）。
 */
export function listWorkflowDocs(dir: string): Array<Record<string, any>> {
  let names: string[] = []
  try {
    names = fs.readdirSync(dir).filter((f) => f.endsWith('.json'))
  } catch {
    return []
  }
  const out: Array<Record<string, any>> = []
  for (const f of names) {
    const full = pathMod.join(dir, f)
    const doc = readWfDoc(full)
    if (!doc) continue
    let modified = 0
    try { modified = fs.statSync(full).mtimeMs } catch { /* ignore */ }
    out.push({
      page: wfPageOfFile(f),
      name: String(doc.name || wfPageOfFile(f)),
      nodeCount: Array.isArray(doc.nodes) ? doc.nodes.length : 0,
      edgeCount: Array.isArray(doc.edges) ? doc.edges.length : 0,
      savedAt: doc.savedAt || null,
      modified,
      // 系统默认旗标直通：工作流库据此隐藏删除项（宪法②：包内工作流不可删）
      systemDefault: !!doc.systemDefault,
      package: doc.package ? String(doc.package) : null,
    })
  }
  out.sort((a, b) => (b.modified || 0) - (a.modified || 0))
  return out
}

/**
 * aziya: 读取单个工作流文档全文 (节点库「导出 (JSON)」消费)。
 * @returns 文档对象; 不存在返回 null
 */
export function readWorkflowDoc(dir: string, page: string): Record<string, any> | null {
  return readWfDoc(pathMod.join(dir, wfFileNameOf(page)))
}

/** 单个工作流写成一个文档 */
export function writeWfDoc(dir: string, page: string, wf: any): void {
  // 落盘前过**同一份**迁移判据（与 applyWfDoc 读侧那一步成对）：读侧负责「旧图看得见」，
  // 写侧负责「旧名不再被烘回盘上」。少了这一半，应用退出时把内存里那份（客户端从缓存/导入
  // 带来的旧型名）原样写回去，下一次开机读侧再迁一遍 —— 盘上永远是历史名，
  // 于是所有「直接读文档对账」的锁（comfyui-nodes-mirror ②k/②m/②n、load-image-merged…）
  // 每次都被同一批旧名绊倒，而画面上其实一切正常。判据幂等：现名直通，不改一个字节。
  type WfNodeDoc = { id: string; type?: unknown; position?: unknown; data?: Record<string, unknown> }
  type WfEdgeDoc = { id: string; source?: unknown; target?: unknown; sourceHandle?: unknown; targetHandle?: unknown }
  const nodesRaw = Array.from(wf.nodes.values()) as WfNodeDoc[]
  const edgesRaw = Array.from(wf.edges.values()) as WfEdgeDoc[]
  const nodes = migrateGraphNodes<WfNodeDoc>(nodesRaw)
  const edges = migrateGraphEdges(nodes, edgesRaw)
  const doc = {
    page,
    name: wf.name,
    version: wf.version ?? null,
    // 应用态布局/暂存区/界面态/保存时间随图一并上盘
    appLayout: wf.appLayout ?? null,
    // 布局实时通道专用计数（不占 wf.version 乐观锁, 跨窗轮询比对用）
    layoutRev: wf.layoutRev ?? null,
    // 出身旗标上盘（systemDefault/package 与播种文档同源；非预置图 undefined 被 JSON 省略, 不污染手工文档）
    ...(wf.systemDefault === true ? { systemDefault: true, package: wf.package ?? undefined } : {}),
    stashed: wf.stashed ?? null,
    uiState: wf.uiState ?? null,
    savedAt: wf.savedAt ?? null,
    // ③: 分组上盘（没存过 = null；空数组是有意义的定稿「这张图没组」）
    groups: wf.groups ?? null,
    // C3: 注释对象上盘（与分组同一口径；没存过 = null）
    comments: wf.comments ?? null,
    nodes,
    edges: edges ?? edgesRaw,
  }
  atomicWriteFile(pathMod.join(dir, wfFileNameOf(page)), JSON.stringify(doc, null, 2))
}

/**
 * aziya: 重命名工作流文档 — 只改 name 字段, page/文件名保持不变（page 是打开 key）。
 * @returns true=成功; false=文档不存在
 */
export function renameWorkflowDoc(dir: string, page: string, newName: string): boolean {
  const full = pathMod.join(dir, wfFileNameOf(page))
  const doc = readWfDoc(full)
  if (!doc) return false
  doc.name = newName
  atomicWriteFile(full, JSON.stringify(doc, null, 2))
  return true
}

/**
 * 工作流文档删除（宪法② 2026-11-20 用户裁定）：**节点包系统默认工作流不可删** ——
 * 文档带 systemDefault:true（来自 node-packages/<slug>/workflow.json 播种，见
 * seed-package-workflows.ts）⇒ 拒删；其余文档不设限（空壳裁定「无出厂预置页」
 * 指的是手工预置，与包播种的这一种是两回事，判据只认 systemDefault 旗标）。
 * @returns { ok: true } | { ok: false, error }
 */
export function deleteWorkflowDoc(dir: string, page: string): { ok: boolean; error?: string } {
  const full = pathMod.join(dir, wfFileNameOf(page))
  const doc = readWfDoc(full)
  if (!doc) return { ok: false, error: '工作流文档不存在: ' + page }
  if (doc.systemDefault) {
    return { ok: false, error: '系统默认工作流（来自节点包 ' + String(doc.package || '?') + '），不可删除' }
  }
  try {
    fs.unlinkSync(full)
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) }
  }
  return { ok: true }
}

/** 全量落盘：pageWorkflows 里每个工作流各写一个文档 */
export function persistWorkflowsTo(dir: string, pageWorkflows: Record<string, any>): void {
  fs.mkdirSync(dir, { recursive: true })
  for (const [page, wf] of Object.entries(pageWorkflows)) writeWfDoc(dir, page, wf)
}

/** 单个文档灌回内存桶 */
export function applyWfDoc(w: any, getPageWf: (page: string) => any): void {
  const page = w.page
  if (!page) return
  const wf = getPageWf(page)
  // 出身标记: 该桶由盘上文档灌入 (GET 带回给客户端裁决「空图=定稿」还是「空图=从未落盘」)
  wf.hasDoc = true
  if (w.name) wf.name = w.name
  if (w.version != null) wf.version = Number(w.version)
  // 文档里有字段才灌（旧文档缺字段 = 保持未定义, 不抹内存态）
  if ('appLayout' in w) wf.appLayout = w.appLayout ?? null
  if ('layoutRev' in w) wf.layoutRev = w.layoutRev ?? null
  // 出身旗标随图灌内存（2026-12-11 修复：此前读侧漏灌 ⇒ 写盘白名单也漏 ⇒ 任何一次全量落盘就把
  // 播种写的 systemDefault 洗掉，「恢复出厂」对所有被保存过的包预置图永久失效）
  if ('systemDefault' in w) wf.systemDefault = w.systemDefault === true
  if ('package' in w) wf.package = w.package ?? undefined
  if ('stashed' in w) wf.stashed = w.stashed ?? null
  if ('uiState' in w) wf.uiState = w.uiState ?? null
  // ③: 开机水合分组 —— 文档里没有这个键（老文档）保持未定义，
  // 有就过一份归一判据（坏条目跳过，不猜默认值）。
  if ('groups' in w) wf.groups = w.groups == null ? null : normalizeWorkflowGroups(w.groups)
  // C3: 注释同口径（旧文档没有这个键 = 保持未定义，不凭空造一份空表）
  if ('comments' in w) wf.comments = w.comments == null ? null : normalizeWorkflowComments(w.comments)
  if ('savedAt' in w) wf.savedAt = w.savedAt ?? null
  // ③ / / 本轮「储存图片」合一：读入这一步就过**同一份**迁移判据 ——
  // type 与 data.nodeType 必须同时改（只改一个就是「组件按 type 找、标题按 nodeType 找」的两半
  // 不一致，付过学费），widget 键也要跟着搬（旧图存 `file` 而通用件只读 `image`），
  // 最后是边的把手端口名（`output-image` 的 `image`/`IMAGE` → 储存图片的 `images`/`images_out`）：
  // 一份判据散在两处各做一半，表现就是「这台机器没事，别人 clone 到的图半新半旧」。
  type WfNodeDoc = { id: string; type?: unknown; position?: unknown; data?: Record<string, unknown> }
  const migratedNodes = migrateGraphNodes<WfNodeDoc>(((w.nodes || []).filter((n: any) => n && n.id)) as WfNodeDoc[])
  // 一份文档就是整桶：灌入前清空节点/边（此前只 set 不清 —— 同一页被两份文档先后灌入时
  // 节点并集成残图；mem sync / 重置 / 导入都要的是替换语义，不是并入）
  wf.nodes.clear()
  for (const n of migratedNodes) {
    wf.nodes.set(n.id, {
      id: n.id,
      type: n.type,
      position: n.position || { x: 0, y: 0 },
      data: n.data || {},
    })
  }
  const migratedEdges = migrateGraphEdges(migratedNodes, (w.edges || []).filter((e: any) => e && e.id)) || []
  wf.edges.clear()
  for (const e of migratedEdges) {
    wf.edges.set(e.id, { id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle || null, targetHandle: e.targetHandle || null })
  }
}

/**
 * 开机加载：优先读 <dir>/*.json 逐文档；目录缺失且旧单包 legacyFile 存在 →
 * 迁移（逐工作流拆成文档落 dir，原单包改名 legacyFile + '.migrated' 备份）。
 * 返回迁移时写出的工作流数（0 = 未迁移）。
 */
export interface LoadWorkflowsOptions {
  /** H6 老图自动升级写回闸注入；false = 本次关闭（默认按包登记表判闸） */
  h6?: H6AutoUpgradeOptions | false
}

export function loadWorkflowsFrom(
  dir: string,
  legacyFile: string,
  pageWorkflows: Record<string, any>,
  getPageWf: (page: string) => any,
  log: (msg: string) => void = () => {},
  opts: LoadWorkflowsOptions = {},
): number {
  // 缺省启用：闸只看「4 个规范身份是否已在包登记表 active」，闸关不写盘、也不把规范名递给运行时
  const h6Opts: H6AutoUpgradeOptions | null = opts.h6 === false ? null : (opts.h6 ?? {})
  let h6Upgraded = 0
  let h6Pending = 0
  let h6Failed = 0
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json') || f.includes('.tmp-')) continue
      const full = pathMod.join(dir, f)
      const w = readWfDoc(full)
      if (!w) continue
      // 页身份以文件名为准（wfPageOfFile）并覆盖内嵌 page：读单文档按 `<page>.json` 找、
      // 写侧按 page 落 `<page>.json`，若这里信内嵌 page，异名文件就会和同名页文档互相覆盖。
      w.page = wfPageOfFile(f)
      let doc: any = w
      if (h6Opts) {
        const up = autoUpgradeH6LegacyWorkflowFile(full, { ...h6Opts, hydrateHda: false })
        if (up.outcome.applied && up.doc) {
          doc = up.doc
          h6Upgraded++
        } else if (up.outcome.reason === 'pending-canonical-registration') h6Pending++
        else if (up.outcome.reason === 'write-failed' || up.outcome.reason === 'io-error') h6Failed++
        // 读盘补齐 HDA 实例子图只进内存桶，不改写磁盘上的用户源文件
        doc = hydrateHdaDoc(doc, h6Opts)
      }
      applyWfDoc(doc, getPageWf)
    }
    if (h6Upgraded || h6Pending || h6Failed) {
      log(`H6 老图自动升级写回：已升级 ${h6Upgraded} 张、待规范身份登记 ${h6Pending} 张${h6Failed ? `、异常 ${h6Failed} 张` : ''}`)
    }
    return 0
  }
  if (!fs.existsSync(legacyFile)) return 0
  let raw: Record<string, any>
  try {
    raw = JSON.parse(fs.readFileSync(legacyFile, 'utf-8'))
  } catch {
    return 0
  }
  for (const [page, w] of Object.entries(raw || {})) {
    const entry = { ...(w || {}), page } as Record<string, unknown>
    let doc: any = entry
    if (h6Opts) {
      const up = autoUpgradeH6LegacyDoc(entry, h6Opts)
      doc = up.doc
      if (up.outcome.applied) h6Upgraded++
      else if (up.outcome.reason === 'pending-canonical-registration') h6Pending++
      doc = hydrateHdaDoc(doc, h6Opts)
    }
    applyWfDoc(doc, getPageWf)
  }
  if (h6Upgraded || h6Pending) {
    log(`H6 老图自动升级写回：已升级 ${h6Upgraded} 张、待规范身份登记 ${h6Pending} 张`)
  }
  persistWorkflowsTo(dir, pageWorkflows)
  fs.renameSync(legacyFile, legacyFile + '.migrated')
  log('旧 workflows.json 已拆分为每工作流文档: ' + Object.keys(pageWorkflows).join(', '))
  return Object.keys(pageWorkflows).length
}

// 后端注记键的「缺席不覆盖」合并 —— 知识库图三个节点的 data.standalone
// （§2.1 孤儿声明）曾被「保存」抹掉并随提交丢进 git 历史（契约闸 3 红）。
// 病根两头: 浏览器 serializeNodes 是白名单重建（不认识 standalone ⇒ 内存里就没有），
// 服务端 POST /api/workflow/default 收到后整桶替换（不与盘上旧档合并）。
// 本判据治服务端那半: 本次提交里缺席的注记键，从盘上旧节点原样带回来。
// **刻意用白名单而不是「缺席即保留」**: bypass 在序列化侧是「只在 true 时写键」，
// 缺席语义 = 用户已取消忽略 —— 按缺席保留会让忽略开关永远关不掉
// （「保存丢字段」反过来变成「删不掉状态」，同一种病换方向复发）。
// 所以只收「后端写、浏览器序列化从不写」的键；浏览器也写的键一律以本次提交为准。
// 实测另两条节点写路径（PUT /api/nodes/:id、PUT /api/workflow/state）
// 前端零消费方 —— 若将来接活，必须走本判据，不许各写一份。
export const PRESERVED_NODE_DATA_KEYS: readonly string[] = ['standalone']

/**
 * 单节点 data 的注记键合并：盘上(prev)有、本次提交(incoming)缺席的注记键原样带过来。
 * 只在确需补键时拷贝（零合并快路径原样返回 incoming 引用，与原 `n.data || {}` 同形）；
 * 不改 prev（存储层对象只读）、不突变 incoming。
 */
export function mergePreservedNodeData(
  incoming: Record<string, unknown> | null | undefined,
  prev: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const inc = (incoming && typeof incoming === 'object') ? incoming : {}
  if (!prev || typeof prev !== 'object') return inc
  let out: Record<string, unknown> | null = null
  for (const k of PRESERVED_NODE_DATA_KEYS) {
    if (inc[k] === undefined && prev[k] !== undefined) {
      if (!out) out = { ...inc }
      out[k] = prev[k]
    }
  }
  return out ?? inc
}
