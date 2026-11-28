'use strict'
/**
 * kb-vaults.ts — 「仓库」清单（Obsidian 的 vault 列表在我们这边的对应物）。
 * 分工一句话，免得日后长歪：**清单只说"有哪些库、各自能不能写"**，
 * **库里有什么一律现读盘**。清单不是内容的第二真相源，也不该是。
 *
 * 为什么它必须存在（2026-10-14 用户追加口径后才成立）：仓库可以是盘上**任意路径**
 * （WQ 那批语料外部已有，不该再拷一份进我们根里），而"路径"与"只读/可写"从目录本身
 * 推不出来 —— 之前那句"盘上目录即真相源、不必造清单"只覆盖得了"库 = 根下顶层目录"。
 * 主库**不落清单**：它的路径永远等于当前知识根（跟着 AZIYA_PRIVATE_ROOT 走），
 * 写进文件就是第二处真相 —— 换根之后清单还指着旧路径，那是最难查的一类错。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { PRIVATE_ROOT , isNode, settingsFile } from '../../../src/core-runtime-data.ts'
// 两枚内置仓库的 id 只有那一份定义（lib/kb-vault-ids）：浏览器那边也要用同一个名字认它们
import { KB_VAULT_ID, TASK_VAULT_ID, isBuiltInVaultId } from './kb-vault-ids.ts'
import { writeJsonAtomic } from '../../../src/core-atomic-write.ts'
export { KB_VAULT_ID, TASK_VAULT_ID }

/**
 * 清单落点：`<隐私根>/settings/kb-vaults.json`（用户数据，整根不入库）。
 * 与 `kb-shares.json` 同一族 —— 那一族也是"策略清单"，不是内容真相源。
 */
export const KB_VAULTS_FILE = isNode ? settingsFile(PRIVATE_ROOT, 'kb-vaults.json') : ''

export interface KbVault {
  id: string
  name: string
  /** 绝对路径；主库由知识根现算，不经这里 */
  path: string
  /** 只读 = 只学不改。闸在服务端：只让界面判断，绕开界面照样写得动就不算闸 */
  readonly: boolean
  addedAt?: string
  lastOpenedAt?: string
  /** 那个路径此刻还在不在 —— 读出来给界面看的派生读数，不落清单 */
  missing?: boolean
}

/**
 * 两枚**内置仓库**（用户 2026-10-15 口径：文件列表的「可选」项统一成仓库，知识库与任务规划链
 * 各是一枚独立仓库，不再区分「主库」）。
 * 它们的 id 固定、不进清单文件：路径永远由当下的根现算（写进文件就是第二处真相 —— 换根之后
 * 清单还指着旧路径，那是最难查的一类错），也就没有「从列表移除」这一说。
 */
export function isBuiltInVault(id: unknown): boolean { return isBuiltInVaultId(id) }
export function builtInVaults(kbRoot: string, tasksRoot?: string): KbVault[] {
  const out: KbVault[] = [{ id: KB_VAULT_ID, name: '知识库', path: kbRoot, readonly: false }]
  if (tasksRoot) out.push({ id: TASK_VAULT_ID, name: '任务规划链', path: tasksRoot, readonly: false })
  return out
}

interface VaultFileShape {
  version: number
  vaults: Array<{ id?: string; name?: string; path?: string; readonly?: boolean; addedAt?: string; lastOpenedAt?: string }>
}

function normPath(raw: unknown): string | null {
  const p = String(raw ?? '').trim().replace(/[\\/]+$/, '')
  if (!p || !pathMod.isAbsolute(p)) return null
  try { return pathMod.normalize(fs.realpathSync(p)) } catch { return pathMod.normalize(p) }
}

/** 标签清洗：去控制字符、截 60。名字不参与路径拼接，所以不用目录名那套判据 */
function cleanLabel(raw: unknown, fallback: string): string {
  let s = ''
  for (const ch of String(raw ?? '')) {
    const c = ch.codePointAt(0) ?? 0
    if (c >= 32 && c !== 127) s += ch
  }
  s = s.trim().slice(0, 60)
  return s || fallback
}

function hashId(p: string): string {
  let h = 5381
  for (let i = 0; i < p.length; i++) h = ((h << 5) + h + p.charCodeAt(i)) | 0
  return Math.abs(h).toString(36)
}

/**
 * 读清单：**开头两枚永远是内置仓库**（知识库 / 任务规划链，给了任务根才带第二枚），
 * 后面才是挂进来的外部库。文件不在 = 只有那两枚，且**不写盘**（读一次就造一个文件，
 * 是把"没有"说成"空的"）。路径已经不存在的条目照样交回并标 missing ——
 * 静默丢掉就是"用户的库凭空少一个"。
 */
export function readVaults(file: string, globalKbRoot: string, tasksRoot?: string): KbVault[] {
  const out = builtInVaults(globalKbRoot, tasksRoot)
  // 与内置那两枚**同路径**的外部条目不再列第二遍（下面那句 `out.some(x => x.path === path)` 就是这一条）：
  // 一枚仓库在清单里出现两次，「只读/可写」就各说各话（内置的知识库可写、手工挂进来的那枚默认只读，
  // 而切哪一个看到的都是同一批字）。只跳读数、不动盘：那条记录仍在文件里，要清理由人在
  // 「管理仓库」那一屏点「从列表移除」。
  let parsed: VaultFileShape | null = null
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as VaultFileShape } catch { return out }
  const list = Array.isArray(parsed?.vaults) ? parsed!.vaults : []
  for (const v of list) {
    const path = normPath(v?.path)
    if (!path || out.some((x) => x.path === path)) continue
    let missing = false
    try { missing = !fs.statSync(path).isDirectory() } catch { missing = true }
    out.push({
      id: String(v.id || `v-${hashId(path)}`),
      name: cleanLabel(v?.name, pathMod.basename(path)),
      path,
      // 缺省可写：这一格是"人主动勾的保护档"，不是默认（2026-10-15 用户口径）
      readonly: v.readonly === true,
      addedAt: typeof v.addedAt === 'string' ? v.addedAt : undefined,
      lastOpenedAt: typeof v.lastOpenedAt === 'string' ? v.lastOpenedAt : undefined,
      missing,
    })
  }
  return out
}

export function writeVaults(file: string, vaults: KbVault[]): { ok: boolean; reason?: string } {
  const body: VaultFileShape = {
    version: 1,
    vaults: vaults.filter((v) => !isBuiltInVault(v.id)).map((v) => ({
      id: v.id, name: v.name, path: v.path, readonly: !!v.readonly, addedAt: v.addedAt, lastOpenedAt: v.lastOpenedAt,
    })),
  }
  try {
    fs.mkdirSync(pathMod.dirname(file), { recursive: true })
    writeJsonAtomic(file, body)
  } catch (e) {
    return { ok: false, reason: `清单写不进去：${(e as Error).message}` }
  }
  return { ok: true }
}

export function resolveVault(vaults: KbVault[], id: unknown): KbVault | null {
  const want = String(id ?? KB_VAULT_ID)
  return vaults.find((v) => v.id === want) || null
}

/**
 * 加一个库。三条拒因都说话：不是绝对路径 / 不是目录 / 与已有那条指同一个地方
 * （同一个地方列两遍，"只读"与"可写"就会各说各话）。
 */
export function addVault(
  vaults: KbVault[],
  raw: { name?: unknown; path?: unknown; readonly?: unknown },
): { ok: boolean; vault?: KbVault; reason?: string } {
  const path = normPath(raw?.path)
  if (!path) return { ok: false, reason: '库的路径必须是一条绝对路径（像 F:\\Notes\\WQ 或 /srv/books）' }
  let st: fs.Stats
  try { st = fs.statSync(path) } catch { return { ok: false, reason: `那个路径不存在或读不到：${path}` } }
  if (!st.isDirectory()) return { ok: false, reason: `那是一个文件，不是目录：${path}` }
  if (vaults.some((v) => v.path === path)) return { ok: false, reason: '这个路径已经在列表里了' }
  const vault: KbVault = {
    id: `v-${hashId(path)}-${Date.now().toString(36)}`,
    name: cleanLabel(raw?.name, pathMod.basename(path)),
    path,
    // 缺省**可写**（2026-10-15 用户口径："用户自己添加的东西应该是可以直接使用的，而不是每次添加一个都要找你"）。
    // 只读是一格可选的保护档，要人主动勾；默认挡住 = 每挂一个库都得回来问一次。
    readonly: raw?.readonly === undefined ? false : !!raw.readonly,
    addedAt: new Date().toISOString().slice(0, 10),
    lastOpenedAt: '',
  }
  return { ok: true, vault }
}

/**
 * 改一枚仓库的**标签**（不是改路径，也不是改盘上任何东西）。
 * 为什么要这一口（用户 2026-11-11 实拍：「改名字」那颗钮按了没反应）：清单里那一格 `name`
 * 此前**没有任何写口** ⇒ 界面上那颗钮只能退出编辑态，改了什么都不落盘 ⇒ 用户看着像假控件。
 * 三条口径：
 *  · **只改标签**：路径与盘上一个字节都不动（名字本来就不参与路径拼接）；
 *  · **内置两枚不許改**：它们跟着当下的根走，"名字"是那枚内置的固定叫法（改了就与别处对不上）；
 *  · **名字照清洗那一份走**（`cleanLabel`）：去控制字符、截 60 —— 与加库时同一个判据。
 */
export function renameVault(
  vaults: KbVault[],
  id: unknown,
  rawName: unknown,
): { ok: boolean; vaults: KbVault[]; vault?: KbVault; reason?: string } {
  const want = String(id ?? '')
  if (!want) return { ok: false, vaults, reason: '没说是改哪一枚' }
  if (want === KB_VAULT_ID || want === TASK_VAULT_ID) {
    return { ok: false, vaults, reason: `${want === KB_VAULT_ID ? '知识库' : '任务规划链'}是内置仓库：它跟着当下那个根走，名字是固定的` }
  }
  const hit = vaults.find((v) => v.id === want)
  if (!hit) return { ok: false, vaults, reason: '列表里没有这一条库（可能已经被别处去掉了）' }
  const name = cleanLabel(rawName, hit.name)
  if (name === hit.name) return { ok: true, vaults, vault: hit }
  const next = vaults.map((v) => (v.id === want ? { ...v, name } : v))
  return { ok: true, vaults: next, vault: next.find((v) => v.id === want) as KbVault }
}

/**
 * 从清单里去掉一条。**只删清单条目，永不删盘上文件** —— 参照物那一档叫
 * "从列表中移除"，它动的从来不是用户的内容；我们这边更没有删任意目录的权力。
 */
/**
 * 「创建本地仓库」那一档的盘上判据（参照物：仓库名称 + 仓库位置 ⇒ 在位置**下面**新建一层目录当仓库）。
 * 三道闸各有实测理由：
 *  ① 名字里带分隔符 / `..` / Windows 非法字符 ⇒ 那是借名字越出位置，一律拒（名字只是一层目录名）；
 *  ② 位置必须是**已存在的绝对目录** ⇒ 不替人凭空造父目录，打错的路径不该变成盘上一层真目录；
 *  ③ 目标已存在就拒 ⇒ 往别人既有内容里塞一个库不叫"创建"（参照物那里也是报错，不是并进去）。
 * 这一支只做盘上这一件事；登记交回 `addVault`（一口一事，不在这儿再写一遍清单逻辑）。
 */
export function createVaultDir(parent: unknown, name: unknown): { ok: boolean; dir?: string; reason?: string } {
  const n = String(name ?? '').trim()
  const p = String(parent ?? '').trim()
  if (!n) return { ok: false, reason: '仓库名字是空的' }
  if (/[\\/:*?"<>|]/.test(n) || n === '.' || n === '..' || n.startsWith('.')) {
    return { ok: false, reason: `仓库名字里不能带路径分隔符或这些字符：\\ / : * ? " < > |（拿到的是「${n}」）` }
  }
  if (!p || !pathMod.isAbsolute(p)) return { ok: false, reason: '仓库位置要给一个绝对路径' }
  let isDir = false
  try { isDir = fs.statSync(p).isDirectory() } catch { isDir = false }
  if (!isDir) return { ok: false, reason: `这个位置不存在或不是一层目录：${p}` }
  const dir = pathMod.join(p, n)
  // 同名那一格把**算出来的 dir 也交回来**：调用方要分得开「这一层是我们上一次建的、已经在清单里」
  // 与「那是别人既有的内容」—— 前一种界面上该说"已经建好了"，后一种才是"这里不许建"。
  if (fs.existsSync(dir)) return { ok: false, dir, reason: `那个位置下已经有同名的一层目录：${dir} —— 要挂进来用「打开本地仓库」那一条，这里不覆盖别人的内容` }
  try { fs.mkdirSync(dir, { recursive: true }) } catch (e) { return { ok: false, reason: `建不出来：${(e as Error).message}` } }
  return { ok: true, dir }
}

export function forgetVault(vaults: KbVault[], id: unknown): { ok: boolean; vaults: KbVault[]; reason?: string } {
  const want = String(id ?? '')
  if (want === KB_VAULT_ID || want === TASK_VAULT_ID) {
    return { ok: false, vaults, reason: `${want === KB_VAULT_ID ? '知识库' : '任务规划链'}是内置仓库：它跟着当下那个根走，不在清单里，也就没有"移除"这一说` }
  }
  const hit = vaults.find((v) => v.id === want)
  if (!hit) return { ok: false, vaults, reason: '列表里没有这一条（可能已经被别处去掉了）' }
  return { ok: true, vaults: vaults.filter((v) => v.id !== want) }
}

/** 扫一个目录最多数到多少条（**清单与列表共用这一枚**：两处各写一遍，就会出现
 *  「管理那一屏说 3000+ 篇，切进去列表摆了 8000 篇」这种自相矛盾）。参照物没有上限，
 *  我们有 ⇒ 撞上就照实说（`truncated` 一路带到界面上那句话）。 */
export const VAULT_SCAN_CAP = 10000

/** 有数地数一遍那个目录里的 .md（外部库可能很大，数到上限就报"不止这些"） */
function countMarkdown(dir: string, cap = VAULT_SCAN_CAP): { docs: number; truncated: boolean } {
  let docs = 0
  const stack = [dir]
  while (stack.length) {
    const cur = stack.pop() as string
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(cur, { withFileTypes: true }) } catch { continue }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue
      if (e.isDirectory()) { stack.push(pathMod.join(cur, e.name)); continue }
      if (!e.isFile() || !/\.md$/i.test(e.name)) continue
      docs++
      if (docs >= cap) return { docs, truncated: true }
    }
  }
  return { docs, truncated: false }
}

/**
 * 篇数统计的那一份短缓存（**按路径**，唯一定义处）。
 * 病根（用户 2026-11-11「仓库打开都很卡」）：清单那一条口在「打开仓库 / 加一个库 / 翻只读位 /
 * 重命名」时都会走一遍 `vaultsWithStats` ⇒ 每一次都把每个外部库**全量递归数一遍**，
 * 而外部库动辄几千篇（实测主库单遍 14.8s）⇒ 每次点一下都把 Node 事件循环堵住。
 * 三条口径（与 `kb-vault-scan.ts` 那份 5 秒缓存同族，同一族的理由）：
 *  · **TTL 内复用**（同一枚库连着问几次只数一遍）；
 *  · **显式作废**（`dropVaultStatsCache`）：改盘之后必须立刻看得见；
 *  · **fresh 绕过**（`?fresh=1`）：界面上「刷新一下」不许是假动作。
 * ⚠ 它**不是第二真相源**：TTL 到期必重新数；计数只数**文件名**，不解析任何正文。
 */
const STATS_TTL_MS = 5000
const statsCache = new Map<string, { at: number; docs: number; truncated: boolean }>()

/** 作废某一枚（或全部）库的篇数统计缓存：改盘/增删之后叫这一声，否则改完看不见 */
export function dropVaultStatsCache(dir?: string): void {
  if (dir) statsCache.delete(dir)
  else statsCache.clear()
}

function countMarkdownCached(dir: string, fresh = false): { docs: number; truncated: boolean } {
  const hit = statsCache.get(dir)
  if (!fresh && hit && Date.now() - hit.at < STATS_TTL_MS) return { docs: hit.docs, truncated: hit.truncated }
  const c = countMarkdown(dir)
  statsCache.set(dir, { at: Date.now(), docs: c.docs, truncated: c.truncated })
  return c
}

export interface VaultRow extends KbVault { docs: number; docsTruncated: boolean }

/**
 * 清单 + 每个库里有多少篇。
 * 知识库那一枚走**内存那批**（开机已经读过一遍，再扫一次盘就是白付 —— 开机两遍全盘实测单遍 14.8s，
 * 这一格不能再犯同一个病）；任务规划链与外部库不在内存里，只能现数（有界），数到上限就说"不止这些"。
 * 外部库那几枚走**短缓存**（见上面 `countMarkdownCached`）：这份读数只在「管理仓库」那一屏显示，
 * 每秒问不到一次却每次全量重数，是「打开仓库卡住」的直接来源。
 */
export function vaultsWithStats(
  file: string,
  globalKbRoot: string,
  docs: Array<{ folder?: string; owner?: string }>,
  tasksRoot?: string,
  opts: { fresh?: boolean } = {},
): VaultRow[] {
  return readVaults(file, globalKbRoot, tasksRoot).map((v) => {
    if (v.id === KB_VAULT_ID) {
      const mine = docs.filter((d) => (d.owner ?? 'global') === 'global')
      return { ...v, docs: mine.length, docsTruncated: false }
    }
    const c = countMarkdownCached(v.path, opts.fresh === true)
    return { ...v, docs: c.docs, docsTruncated: c.truncated }
  })
}

/** 打开一次 = 记一个时间，给管理页那句「上次打开」用 */
export function touchVault(vaults: KbVault[], id: unknown): KbVault[] {
  const want = String(id ?? '')
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
  return vaults.map((v) => (v.id === want ? { ...v, lastOpenedAt: stamp } : v))
}
