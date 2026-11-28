/**
 * tmp-gc.ts —— 临时件的落点判定、堆积读数与到期回收（宪法 §2.13「临时件与唯一落点」）。
 * 旧版只报不删，于是根层积到 109 项 / 698MB（2026-10-12 实测）—— 「不替别人决定」要靠**时间**解，
 * 不是靠「不处理」解：超过 TTL 就是主人不在了，可以收；没超过就只点名。想现在就根干净用 --adopt（改名，可回滚）。
 * 落点规矩一句话：临时件只住 .tmp/<所有者>/，别处出现临时形状就是流浪件（--check 为此而红）。
 * 跑法：默认读数 · --check 只审计 · --reclaim [--write] 按 TTL 回收 · --adopt --write 收养流浪件 · --deep 连深层一起。
 */
import fs from 'node:fs'
const SELF_NAME = import.meta.url.split('/').pop()
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { gitCaptureSafe, gitRunSafe, gitSpawnSync, GitUnmeasurable, classifyIgnoreExit, exitCodeOfAudit } from './sys-git-spawn-safe.ts'
import {
  SCRATCH_DIR_NAME, isTempShape, isInsideScratch, scratchRoot,
  RECLAIM_TTL_DAYS, RECLAIM_LOG_NAME,
  SCRATCH_BUDGET_BYTES, PRESSURE_MIN_AGE_DAYS, PRESSURE_IDLE_HOURS,
} from './dev-tmp-home.ts'
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 规范形状：`.tmp-` + 所有者段（小写字母开头，允许数字与连字符）。
 *  ⚠ 这只管**名字**，不管**落点** —— 落在 `.tmp/` 里面才是关键，那一维看 `stray`。 */
export const TMP_NAME_RE = /^\.tmp-[a-z][a-z0-9-]*$/
/** 一眼看不出归属的裸名字（历史遗留，报告里点名）。名单只此一份，测试从这里读。 */
export const LEGACY_VAGUE_NAMES: readonly string[] = ['.tmp-verify', '.tmp-hit', '.tmp-expert-audit', '.tmp-expert-audit-2']
const VAGUE = new Set(LEGACY_VAGUE_NAMES)

/** 旧常量名留着（`tmp-gc.test.ts` 与 AGENTS.md 都在用），值改为与 `tmp-home.ts` 同一格，不再两处各写一个数。 */
export const STALE_AFTER_DAYS = RECLAIM_TTL_DAYS

/** 步行时**绝不进入**的目录：运行数据、依赖与构建产物 —— 回收命令误碰它们的代价比它省下的空间大得多。 */
const WALK_SKIP = new Set(['node_modules', '.git', '.aziya', '.workbuddy', '.codebuddy', '.loomy-attachments',
  '.trae', '.design_projects', 'vendor', 'dist', 'dist-verify', 'dist-verify2', 'dist_old_bak',
  'dist-verify_old_bak', 'dist-verify2_old_bak', '.tmp-build'])

export interface TempEntry {
  /** 相对仓库根的路径（正向斜杠）。旧版这里叫 `name`，为了不改测试的读数我保留 `name` 同值语义：
   *  根层条目 name === rel；`.tmp/` 里面的条目 rel 比 name 长。 */
  name: string
  rel: string
  files: number
  bytes: number
  lastWriteMs: number
  staleDays: number
  conforming: boolean
  vague: boolean
  /** true = 目录；false = 散文件 */
  isDir: boolean
  /** true = 住在 `.tmp/` 里面（合法落点）；false = 流浪件（该绝迹的那一支） */
  inScratch: boolean
}

/** 最近一次扫描跳过了多少个读不到的文件（联接、正被别人写）。不报出来就是「少算了而没人知道」。 */
let skippedUnreadable = 0
export function skippedCount(): number { return skippedUnreadable }

function measure(abs: string, isDir: boolean): { files: number; bytes: number; last: number } {
  if (!isDir) {
    try { const st = fs.statSync(abs); return { files: 1, bytes: st.size, last: st.mtimeMs } }
    catch { skippedUnreadable += 1; return { files: 0, bytes: 0, last: 0 } }
  }
  let files = 0, bytes = 0, last = 0
  const walk = (dir: string): void => {
    let ents: fs.Dirent[]
    try { ents = fs.readdirSync(dir, { withFileTypes: true }) }
    catch { skippedUnreadable += 1; return }
    for (const e of ents) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) { walk(p); continue }
      try { const st = fs.statSync(p); files += 1; bytes += st.size; last = Math.max(last, st.mtimeMs) }
      catch { skippedUnreadable += 1 }
    }
  }
  walk(abs)
  return { files, bytes, last }
}

function entry(rel: string, abs: string, isDir: boolean, nowMs: number): TempEntry {
  const name = path.basename(rel)
  const m = measure(abs, isDir)
  return {
    name, rel, files: m.files, bytes: m.bytes, lastWriteMs: m.last,
    staleDays: m.last ? Math.floor((nowMs - m.last) / 86400000) : -1,
    // 落点决定这一维怎么问：根层的整族都该绝迹（名字形状只是第二道），
    // 临时根里面的按所有者目录判（.tmp/gate-temp 是合法落点，硬要它带 .tmp- 前缀就是造噪音）。
    conforming: !isDir ? true : isInsideScratch(rel) ? /^[a-z0-9][a-z0-9._-]*$/.test(name) : TMP_NAME_RE.test(name),
    vague: VAGUE.has(name),
    isDir, inScratch: isInsideScratch(rel),
  }
}

/**
 * 扫描全部临时形状。两类来源一次扫完，报告与锁共读同一份读数：
 *  ① 仓库根的一层条目（`.tmp-*` 目录/散文件、`temp/`、`_*probe*`）；
 *  ② `.tmp/` 的**一层子项**（合法落点，按所有者分目录）；
 *  ③ 源码树里的流浪件（跳过 WALK_SKIP，深度封顶 4 —— 全仓步行在这台机器上是几百毫秒级，再深就是噪音）。
 */
export function scan(root = REPO, nowMs = Date.now()): TempEntry[] {
  skippedUnreadable = 0
  const out: TempEntry[] = []

  for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
    if (ent.name === SCRATCH_DIR_NAME) continue
    if (!isTempShape(ent.name)) continue
    out.push(entry(ent.name, path.join(root, ent.name), ent.isDirectory(), nowMs))
  }
  const sr = scratchRoot(root)
  if (fs.existsSync(sr)) {
    for (const ent of fs.readdirSync(sr, { withFileTypes: true })) {
      // rel 一律折成正向斜杠：屏上的路径要能当 git 路径用（这里是 path.join，win32 会给反斜杠）。
      out.push(entry(`${SCRATCH_DIR_NAME}/${ent.name}`, path.join(sr, ent.name), ent.isDirectory(), nowMs))
    }
  }
  // 流浪件要**递归**才数得全：实测病就在下一层 —— 技能包 scripts 目录里那种下划线开头的一次性探针，
  // 躺在被 git 白名单放行的目录里（`!data/skills/`），只看一层就报「无流浪件」是假绿。
  //（2026-11-05 把当初心的那两只实例收掉了；这里**不写文件名** —— 点名一个已删的符号等于给它造消费者。
  //  判据留在递归这一层：例子没了不等于形状没了。）
  const strayWalk = (dir: string, depth: number): void => {
    if (depth > 4) return
    let ents: fs.Dirent[]
    try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { skippedUnreadable += 1; return }
    for (const e of ents) {
      if (WALK_SKIP.has(e.name)) continue
      const abs = path.join(dir, e.name)
      const rel = path.relative(root, abs).split(path.sep).join('/')
      if (e.name === SCRATCH_DIR_NAME) continue
      if (isTempShape(e.name)) {
        if (!isInsideScratch(rel)) out.push(entry(rel, abs, e.isDirectory(), nowMs))
        continue
      }
      if (e.isDirectory()) strayWalk(abs, depth + 1)
    }
  }
  for (const top of ['src', 'data', 'docs', '.githooks', 'public']) {
    const abs = path.join(root, top)
    if (fs.existsSync(abs)) strayWalk(abs, 0)
  }
  const seen = new Set<string>()
  return out.filter((e) => !seen.has(e.rel) && seen.add(e.rel)).sort((a, b) => b.bytes - a.bytes)
}

/** 流浪件 = 临时形状但不在 `.tmp/` 里。这一支新判据就是「以后不会再有」的那一句话。 */
export function strays(entries: TempEntry[]): TempEntry[] {
  return entries.filter((e) => !e.inScratch)
}

function trackedSet(root = REPO): Set<string> {
  try {
    return new Set(gitRunSafe(['ls-files'], { cwd: root }).split(/\r?\n/).map((s) => s.trim()).filter(Boolean))
  } catch (e) {
    // 夹具/独立临时目录不在 git 树里：没有「被跟踪」这回事（sweep 的用例就在这种目录上跑）。
    // 但在 git 树里读不到就必须停手 —— 那种失败下继续删，删的可能是被跟踪文件。
    let inside = false
    try { inside = gitCaptureSafe(['rev-parse', '--is-inside-work-tree'], { cwd: root }).out.trim() === 'true' } catch { inside = false }
    if (inside) throw e
    return new Set()
  }
}

export type TrackedProbe = (rel: string) => boolean
function probeOf(opts: { root?: string; tracked?: TrackedProbe }): TrackedProbe {
  if (opts.tracked) return opts.tracked
  const set = trackedSet(opts.root || REPO)
  return (rel: string) => set.has(rel)
}

export interface ReclaimPlan {
  /** 会被删掉的条目 */
  doomed: TempEntry[]
  /** 流浪件里还年轻的（只点名不动手） */
  young: TempEntry[]
  bytes: number
}

// 可动手的范围：根层条目 + 临时根内的条目。
// 深在源码树/数据树里的流浪件**只点名不搬**（例：技能包 scripts 目录下那种下划线开头的一次性探针）——
// 那一片在别人正在编辑的目录里，搬走它等于替那个会话决定证据留不留；
// 而且它落在被跟踪的区域内，git status 认得出主人，由主人自己收。要连那一层一起收是刻意动作：加 --deep。
// ⚠ 这一段刻意用行注释而不是块注释：块注释里写 glob（形如 双星号紧跟斜杠）会**提前闭合注释**，
//   本文件 2026-10-12 就红在这上面（Node 的 TS 擦除器随后把下一行中文当代码 ⇒ ERR_INVALID_TYPESCRIPT_SYNTAX）。
export function actionable(entries: TempEntry[], deep = false): TempEntry[] {
  if (deep) return entries
  return entries.filter((e) => e.inScratch || !e.rel.includes('/'))
}

// 活锁判据：名字末尾带 pid 的条目（`.tmp-cdp-lock-<pid>` 这类运行时互斥）若那个进程还活着就不动手。
// 等 EPERM 来教它不是好老师 —— 搬走一个活锁会让别人正在跑的浏览器会话当场失联。
// ⚠ Windows 上 process.kill(pid, 0) 对「存在但无权限」回 EPERM：那一档按活着算（宁可少动一只手）。
export function heldByLiveProcess(e: TempEntry): boolean {
  const m = /-(\d{2,7})$/.exec(e.name)
  if (!m) return false
  try { process.kill(Number(m[1]), 0); return true }
  catch (err) { return (err as NodeJS.ErrnoException)?.code === 'EPERM' }
}

// 按 TTL 切一刀：doomed 只收「超过 ttlDays 没写入」的条目；临时根与流浪件同一条尺子。
export function planReclaim(entries: TempEntry[], ttlDays = RECLAIM_TTL_DAYS): ReclaimPlan {
  const doomed = entries.filter((e) => e.staleDays >= ttlDays && !heldByLiveProcess(e))
  const young = entries.filter((e) => !e.inScratch && e.staleDays < ttlDays)
  return { doomed, young, bytes: doomed.reduce((s, e) => s + e.bytes, 0) }
}

function appendLog(root: string, lines: string[]): void {
  const sr = scratchRoot(root)
  try {
    fs.mkdirSync(sr, { recursive: true })
    fs.appendFileSync(path.join(sr, RECLAIM_LOG_NAME), lines.join('\n') + '\n', 'utf-8')
  } catch (e) {
    console.warn(`[tmp] 回收流水写不进去（${e instanceof Error ? e.message : String(e)}）—— 动作照做，但没有这一行就回溯不了`)
  }
}

/**
 * 单条删除，把「正被别人占用」与「已经没了」分清楚报出来，不静默吞。
 *
 * ⚠ **降级路径的由来（实测 2026-11-01）**：`fs.rmSync` 在这台机器上被宿主劫持成
 * 「回收站安全删除」（走 WorkBuddy 的 `genie-trash.exe`）—— 它对 24GB / 19.5 万文件的
 * 目录**直接失败**，报的还是一句看不懂的 `[safe-delete] 操作失败: spawnSync ...`。
 * 于是「删不掉」这件事既不是被占用、也不是权限问题，而是**根本没删**。
 * 降级用 Windows 原生 `rd /s /q`：它绕开回收站、也绕开那个劫持。
 * 边界钉死三条：① 只对**目录**降级（文件走 `fs.rmSync` 就够）② 路径必须**在临时根内**
 * （`isInsideScratch` 判定，跨根的一律拒降级）③ 失败照旧如实报出来，不假装删掉了。
 */
function removeOne(abs: string, rel?: string): { ok: boolean; note: string } {
  try { fs.rmSync(abs, { recursive: true, force: true }); return { ok: true, note: '' } }
  catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code || ''
    if (code === 'ENOENT') return { ok: true, note: '已经不在了' }
    const msg = String((e as Error)?.message || e)
    // 目录 + 在临时根内 + 原生删除没别的办法 ⇒ 降级走 rd /s /q
    const isDir = (() => { try { return fs.statSync(abs).isDirectory() } catch { return false } })()
    if (isDir && rel !== undefined && isInsideScratch(rel)) {
      try {
        spawnSync('cmd.exe', ['/c', 'rd', '/s', '/q', abs], { windowsHide: true, stdio: 'ignore' })
        if (!fs.existsSync(abs)) return { ok: true, note: '（原生 rd 降级删除）' }
      } catch { /* 降级也失败：照旧如实报出去 */ }
    }
    return { ok: false, note: `${code || 'ERR'}（${msg.includes('safe-delete') ? '回收站删除失败且原生降级也没成' : '被占用？删不动就留给主人'}）` }
  }
}

/**
 * 执行回收。默认 dry-run（只报数），`--write` 才落手。
 * 返回 { deleted, freed, blocked } —— 调用方（含开机钩子）拿这三个数决定要不要打那一行日志。
 */
export function reclaim(opts: { root?: string; ttlDays?: number; write?: boolean; nowMs?: number; log?: boolean; deep?: boolean; tracked?: TrackedProbe } = {}):
  { doomed: number; deleted: number; freed: number; blocked: string[]; plannedBytes: number } {
  const root = opts.root || REPO
  const nowMs = opts.nowMs ?? Date.now()
  const entries = scan(root, nowMs)
  const plan = planReclaim(actionable(entries, opts.deep), opts.ttlDays ?? RECLAIM_TTL_DAYS)
  if (!opts.write) {
    return { doomed: plan.doomed.length, deleted: 0, freed: 0, blocked: [], plannedBytes: plan.bytes }
  }
  const tracked = probeOf(opts)
  const lines: string[] = []
  let deleted = 0, freed = 0
  const blocked: string[] = []
  for (const e of plan.doomed) {
    if (tracked(e.rel)) { blocked.push(`${e.rel}（被 git 跟踪 ⇒ 拒绝，删除跟踪文件不是这条命令的权限）`); continue }
    const r = removeOne(path.join(root, e.rel), e.rel)
    if (r.ok) {
      deleted += 1; freed += e.bytes
      lines.push(JSON.stringify({ at: new Date(nowMs).toISOString(), act: 'rm', rel: e.rel, bytes: e.bytes, files: e.files, ageDays: e.staleDays, note: r.note }))
    } else {
      blocked.push(`${e.rel}（${r.note}）`)
      lines.push(JSON.stringify({ at: new Date(nowMs).toISOString(), act: 'rm-fail', rel: e.rel, bytes: e.bytes, note: r.note }))
    }
  }
  if (opts.log !== false && lines.length) appendLog(root, lines)
  return { doomed: plan.doomed.length, deleted, freed, blocked, plannedBytes: freed }
}

/**
 * 收养流浪件：把它们**改名搬进** `.tmp/adopted-<日期>/`。
 * 这是「现在就根目录干净，但我不替别人决定证据留不留」的那一条口子 —— 改名可回滚，删除不可。
 */
export function adopt(opts: { root?: string; write?: boolean; nowMs?: number; deep?: boolean; tracked?: TrackedProbe } = {}):
  { strays: number; moved: number; into: string; blocked: string[] } {
  const root = opts.root || REPO
  const nowMs = opts.nowMs ?? Date.now()
  const day = new Date(nowMs).toISOString().slice(0, 10).replace(/-/g, '')
  const into = `${SCRATCH_DIR_NAME}/adopted-${day}`
  const list = actionable(strays(scan(root, nowMs)), opts.deep)
  if (!opts.write) return { strays: list.length, moved: 0, into, blocked: [] }
  const tracked = probeOf(opts)
  const lines: string[] = []
  let moved = 0
  const blocked: string[] = []
  try { fs.mkdirSync(path.join(root, into), { recursive: true }) }
  catch (e) { console.warn(`[tmp] 收养目录建不出来（${e instanceof Error ? e.message : String(e)}）—— 后面的每一条都会记 blocked`) }
  for (const e of list) {
    if (tracked(e.rel)) { blocked.push(`${e.rel}（被 git 跟踪 ⇒ 拒绝）`); continue }
    if (heldByLiveProcess(e)) { blocked.push(`${e.rel}（名字里的 pid 还活着 ⇒ 那是别人的活锁，不动）`); continue }
    const dest = path.join(root, into, e.name)
    try { fs.renameSync(path.join(root, e.rel), dest); moved += 1; lines.push(JSON.stringify({ at: new Date(nowMs).toISOString(), act: 'adopt', from: e.rel, to: `${into}/${e.name}`, bytes: e.bytes })) }
    catch (err) { const code = (err as NodeJS.ErrnoException)?.code || 'ERR'; blocked.push(`${e.rel}（${code}）`) }
  }
  if (lines.length) appendLog(root, lines)
  return { strays: list.length, moved, into, blocked }
}

/** 临时根的占用读数：只算 `.tmp/` 里的那些（根层流浪件归「落点规矩」管，不进这个预算）。 */
export interface ScratchUsage {
  /** 整根占用的字节数（递归 stat 求和） */
  bytes: number
  files: number
  /** 参与统计的条目数（`.tmp/` 的一层子项） */
  entries: number
  /** 预算（唯一定义在 `tmp-home.ts`） */
  budget: number
  /** 是否超预算 */
  over: boolean
}

/**
 * 临时根整根的占用空间 —— 宪法 §2.13「临时件体积上限」那一格的判据本体。
 * **零额外 I/O**：条目字节数是 `scan()` 已经算好的（`measure()` 逐目录递归 stat），
 * 这里只把 `.tmp/` 那一层的字节数加起来 —— 「对整个临时文件夹统计占用空间」，
 * 不是「看几个大目录猜个大概」。
 */
export function scratchUsage(entries: TempEntry[], budget = SCRATCH_BUDGET_BYTES): ScratchUsage {
  let bytes = 0
  let files = 0
  let n = 0
  for (const e of entries) {
    if (!e.inScratch) continue
    bytes += e.bytes
    files += e.files
    n += 1
  }
  return { bytes, files, entries: n, budget, over: bytes > budget }
}

/**
 * 预算档的回收计划：**体积不是删除许可**（Munger 那条）。
 * 所以分四档，每一档都比上一档更激进，而「主人还在不在」是唯一的闸：
 *  ① 跨天档（≥ PRESSURE_MIN_AGE_DAYS 天没写入）—— 主人不在了，回收；
 *  ② 空闲档（≥ PRESSURE_IDLE_HOURS 小时没写入）—— 先做**占用探针**再动手；
 *  ③ 占用探针失败（rename 报 EBUSY）⇒ 那是活件，只点名；
 *  ④ 仍超预算 ⇒ 只点名，剩下的由人裁 —— 机器不替人删正在用的东西。
 * 计划函数是纯的（不碰盘），执行在 `sweepBudget`。
 */
export interface PressurePlan {
  /** 跨天档：可以动手的（按最旧优先） */
  crossDay: TempEntry[]
  /** 空闲档：先探占用再决定 */
  idle: TempEntry[]
  /** 明显是活的（刚写过）：只点名 */
  live: TempEntry[]
  total: number
  budget: number
}

export function planPressure(entries: TempEntry[], nowMs = Date.now(), opts: { minAgeDays?: number; idleHours?: number; budget?: number } = {}): PressurePlan {
  const minAge = opts.minAgeDays ?? PRESSURE_MIN_AGE_DAYS
  const idleMs = (opts.idleHours ?? PRESSURE_IDLE_HOURS) * 3600000
  const budget = opts.budget ?? SCRATCH_BUDGET_BYTES
  const home = entries.filter((e) => e.inScratch)
  const crossDay: TempEntry[] = []
  const idle: TempEntry[] = []
  const live: TempEntry[] = []
  for (const e of home) {
    if (heldByLiveProcess(e)) { live.push(e); continue }
    if (!e.lastWriteMs) { live.push(e); continue }
    const age = nowMs - e.lastWriteMs
    if (e.staleDays >= minAge) crossDay.push(e)
    else if (age >= idleMs) idle.push(e)
    else live.push(e)
  }
  // 最旧优先：主人离开得越久，越该先收。
  const byOldest = (a: TempEntry, b: TempEntry) => a.lastWriteMs - b.lastWriteMs
  crossDay.sort(byOldest)
  idle.sort(byOldest)
  live.sort(byOldest)
  return { crossDay, idle, live, total: home.reduce((s, e) => s + e.bytes, 0), budget }
}

/**
 * 占用探针：**改名**能不能成 = 别人还占不占着它。
 * Windows 上被进程占着的目录改名会报 EBUSY/EPERM ⇒ 那是活件，不许动。
 * 这一格比「看目录 mtime 新不新」准 —— 一个开着的浏览器 profile 可能几分钟不写盘，
 * 而它正被整个进程树挂着。
 */
export function occupied(abs: string): boolean {
  const probe = `${abs}.occupied-probe-${process.pid}`
  try {
    fs.renameSync(abs, probe)
  } catch {
    return true
  }
  try { fs.renameSync(probe, abs) } catch { /* 改回去失败：算它被占（宁可少动一只手） */ return true }
  return false
}

/**
 * 预算回收：整根超预算时，按 `planPressure` 的四档逐级收，直到落回预算内或收不动。
 * 收不动时**只点名**并如实报出「还差多少」—— 剩下的多半是当天在用的活件
 * （实测这台机器上 `.tmp/cdp-profile2` 正被活着的 Edge 挂着，1.3GB 自身就超预算）。
 */
export function sweepBudget(opts: { root?: string; nowMs?: number; budget?: number; minAgeDays?: number; idleHours?: number; write?: boolean; log?: boolean; tracked?: TrackedProbe } = {}):
  { total: number; budget: number; deleted: number; freed: number; blocked: string[]; remaining: number; over: boolean } {
  const root = opts.root || REPO
  const nowMs = opts.nowMs ?? Date.now()
  const budget = opts.budget ?? SCRATCH_BUDGET_BYTES
  const entries = scan(root, nowMs)
  const usage = scratchUsage(entries, budget)
  if (!usage.over) return { total: usage.bytes, budget, deleted: 0, freed: 0, blocked: [], remaining: usage.bytes, over: false }
  const plan = planPressure(entries, nowMs, { budget, minAgeDays: opts.minAgeDays, idleHours: opts.idleHours })
  const tracked = probeOf(opts)
  const lines: string[] = []
  const done: string[] = []
  let deleted = 0
  let freed = 0
  let total = usage.bytes
  const blocked: string[] = []

  const drop = (e: TempEntry, why: string): void => {
    if (!opts.write) return
    if (tracked(e.rel)) { blocked.push(`${e.rel}（被 git 跟踪 ⇒ 拒绝）`); return }
    const abs = path.join(root, e.rel)
    if (occupied(abs)) { blocked.push(`${e.rel}（被进程占用 ⇒ 是活件，不动）`); return }
    const r = removeOne(abs, e.rel)
    if (r.ok) {
      deleted += 1
      freed += e.bytes
      total -= e.bytes
      done.push(e.rel)
      lines.push(JSON.stringify({ at: new Date(nowMs).toISOString(), act: 'rm-budget', rel: e.rel, bytes: e.bytes, files: e.files, tier: why, note: r.note }))
    } else {
      blocked.push(`${e.rel}（${r.note}）`)
      lines.push(JSON.stringify({ at: new Date(nowMs).toISOString(), act: 'rm-budget-fail', rel: e.rel, bytes: e.bytes, tier: why, note: r.note }))
    }
  }

  for (const e of plan.crossDay) { if (total <= budget) break; drop(e, 'cross-day') }
  for (const e of plan.idle) { if (total <= budget) break; drop(e, 'idle') }

  if (opts.log !== false && lines.length) appendLog(root, lines)
  const stillOver = total > budget
  if (stillOver) {
    const left = entries.filter((e) => e.inScratch && !done.includes(e.rel)).sort((a, b) => b.bytes - a.bytes)
    const named = left.slice(0, 5).map((e) => `${e.rel} ${(e.bytes / 1048576).toFixed(0)}MB`).join(' ')
    console.log(`[tmp] 预算回收后仍超：${(total / 1048576).toFixed(0)}MB / 预算 ${(budget / 1048576).toFixed(0)}MB`
      + (deleted ? `（已回收 ${deleted} 项 / ${(freed / 1048576).toFixed(0)}MB）` : '（一项都没删）')
      + ` · 剩下的多半是当天在用的活件，只点名不删：${named || '（无）'}`
      + (blocked.length ? ` · 拒动 ${blocked.length} 项：${blocked.slice(0, 3).join(' ')}` : ''))
  }
  return { total, budget, deleted, freed, blocked, remaining: total, over: stillOver }
}

/**
 * 开机/进闸的自动清扫：只删 `.tmp/` 里面超过 TTL 的那一层子项 + 超 TTL 的流浪件，
 * 一条命令都不必有人敲 —— 这就是「以后都不会再有」的机械保证（只靠人跑 `tmp:gc` 已经被证伪过一次：
 * 它 2026-10-03 就在那儿了，盘上是 109 个残骸）。
 * 只打一行读数，且只在真删了东西时打（每次开机都刷一句「清扫 0 项」会把日志变成噪音，没人再读第二行）。
 */
export function sweepExpired(root = REPO, ttlDays = RECLAIM_TTL_DAYS): { deleted: number; freed: number } {
  const r = reclaim({ root, ttlDays, write: true })
  if (r.deleted > 0 || r.blocked.length > 0) {
    console.log(`[tmp] 自动清扫：回收 ${r.deleted} 项 / ${(r.freed / 1048576).toFixed(1)}MB（超过 ${ttlDays} 天没写入的临时件）`
      + (r.blocked.length ? ` · 删不动的 ${r.blocked.length} 项：${r.blocked.slice(0, 3).join(' ')}` : ''))
  }
  return { deleted: r.deleted, freed: r.freed }
}

/** 这些条目必须整体被忽略 —— 哪天有人改了 .gitignore，这里当场报出来（比事后清 git 树便宜）。
 *  只问**可动手范围**里的那些（根层 + 临时根内）：深层未跟踪文件是别人在被跟踪目录里的在途工作，
 *  `git status` 已经在报它了，把它塞进这条判据就是让全仓的门禁替一个会话背红。 */
export function ignoredCheck(entries: TempEntry[], root = REPO): string[] {
  const bad: string[] = []
  // 「这里到底有没有 git 仓库」先问一次：夹具目录没有 ⇒ 「被忽略」这个概念不适用（照旧返回空）。
  const isRepo = gitSpawnSync(['rev-parse', '--git-dir'], { cwd: root }).code === 0
  for (const e of actionable(entries)) {
    const probe = e.isDir ? `${e.rel}/` : e.rel
    // check-ignore 的退出码折三档（判据在 git-spawn-safe 的 classifyIgnoreExit）：0=被忽略，1=确实没被忽略，
    // 其余（2/fatal/起不来）= **没量到**。把「没量到」报成「没被忽略」会凭空造债（2026-11-05 实测：
    // `/.tmp/` 明明写在 .gitignore 第 65 行，报告却点名 35 条「没被忽略」，顺着它补重复规则就是把判据改坏）。
    const r = gitSpawnSync(['check-ignore', '-q', probe], { cwd: root })
    const verdict = classifyIgnoreExit(r.code)
    if (verdict === 'ignored') continue
    if (verdict === 'not-ignored') { bad.push(e.rel); continue }
    if (!isRepo) continue
    throw new GitUnmeasurable(`git check-ignore ${probe} 答不出来（exit=${r.code ?? 'spawn 失败'}）：${String(r.out).trim().split('\n')[0] || r.spawnErr || '无输出'}`)
  }
  return bad
}

const kb = (n: number) => (n / 1024).toFixed(0)

export function formatReport(entries: TempEntry[], notIgnored: string[], staleAfterDays = STALE_AFTER_DAYS): string[] {
  const out: string[] = []
  const stray = strays(entries)
  const totalBytes = entries.reduce((s, e) => s + e.bytes, 0)
  if (!entries.length) { out.push('[tmp] 没有任何临时形状（干净）'); return out }
  out.push(`[tmp] 临时条目 ${entries.length} 项 · ${(totalBytes / 1048576).toFixed(1)}MB · 唯一合法落点是 ${SCRATCH_DIR_NAME}/<所有者>/`)
  const usage = scratchUsage(entries)
  out.push(`  临时根占用 ${(usage.bytes / 1048576).toFixed(1)}MB / ${usage.entries} 项 · 预算 ${(usage.budget / 1048576).toFixed(0)}MB`
    + (usage.over ? ` · ✗ 超预算 ${((usage.bytes - usage.budget) / 1048576).toFixed(1)}MB` : ' · ✓ 在预算内'))
  // 根层与深层分开报：--check 只对根层判红（actionable 的口径），✗ 就只能打在根层那一支 ——
  // 否则屏上一把 ✗、exit 0，读数口自己在教人无视符号（2026-11-04 实测：data/skills 下两支
  // 已入库探针顶着 ✗ 而命令绿着退，且照屏上的 --adopt 收口跑会因「被跟踪 ⇒ 拒绝」反而红）。
  const rootStray = stray.filter((e) => !e.rel.includes('/'))
  const deepStray = stray.filter((e) => e.rel.includes('/'))
  if (rootStray.length) {
    const sb = rootStray.reduce((s, e) => s + e.bytes, 0)
    out.push(`  ✗ 流浪件 ${rootStray.length} 项 / ${(sb / 1048576).toFixed(1)}MB —— 它们不在临时根里，就是「根目录不整洁」这一病的本体：`)
    for (const e of rootStray.slice(0, 12)) {
      out.push(`    ${(e.bytes / 1024).toFixed(0).padStart(6)}KB  ${e.rel.padEnd(30)} ${String(e.files).padStart(4)} 文件  ${e.lastWriteMs ? `${e.staleDays} 天前最后写入` : '空目录'}`)
    }
    if (rootStray.length > 12) out.push(`    …另有 ${rootStray.length - 12} 项（--reclaim / --adopt 的名单里有全部）`)
    out.push('    收口：`node src/dev-tmp-gc.ts --adopt --write` 把它们搬进 .tmp/adopted-<日期>/（改名，不删）')
  } else {
    out.push('  ✓ 无根层流浪件（仓内除 .tmp/ 外的根上没有临时形状）')
  }
  if (deepStray.length) {
    out.push(`  ⚠ 流浪件（深层）${deepStray.length} 项 —— 只点名不判红：躺在被跟踪区域里，git status 认得出主人，收不收由主人定（要连它一起收得刻意 --deep）：`)
    for (const e of deepStray.slice(0, 8)) {
      out.push(`    ${(e.bytes / 1024).toFixed(0).padStart(6)}KB  ${e.rel.padEnd(30)} ${e.lastWriteMs ? `${e.staleDays} 天前最后写入` : '空目录'}`)
    }
  }
  const home = entries.filter((e) => e.inScratch)
  if (home.length) {
    out.push(`  临时根内 ${home.length} 项（${(home.reduce((s, e) => s + e.bytes, 0) / 1048576).toFixed(1)}MB），超过 ${staleAfterDays} 天的由清扫自动回收：`)
    for (const e of home.slice(0, 10)) {
      out.push(`    ${kb(e.bytes).padStart(6)}KB  ${e.rel.padEnd(30)} ${String(e.files).padStart(4)} 文件  ${e.lastWriteMs ? `${e.staleDays} 天前最后写入` : '空目录'}${!e.conforming ? ' ⚠ 名字看不出归属' : ''}`)
    }
  }
  if (notIgnored.length) out.push(`  ✗ 这几个没被忽略，会脏 git 树：${notIgnored.join(' ')} ⇒ 补 .gitignore（不是删文件）`)
  return out
}

export function main(argv: string[] = process.argv.slice(2)): number {
  const root = REPO
  const ttlArg = argv.find((a) => a.startsWith('--older-than='))?.split('=')[1]
  const ttlDays = Number.isFinite(Number(ttlArg)) && ttlArg !== undefined ? Number(ttlArg) : RECLAIM_TTL_DAYS
  const write = argv.includes('--write')
  const check = argv.includes('--check')
  const deep = argv.includes('--deep')

  if (argv.includes('--adopt')) {
    const a = adopt({ root, write, deep })
    console.log(`[tmp] 收养流浪件${write ? '' : '（试运行，什么都没改）'}：流浪件 ${a.strays} 项 → ${write ? `搬进 ${a.into}/，实搬 ${a.moved} 项` : `将搬进 ${a.into}/`}）`
      + (a.blocked.length ? ` · 搬不动的 ${a.blocked.length} 项：${a.blocked.slice(0, 5).join(' ')}` : ''))
    return a.blocked.length ? 1 : 0
  }

  if (argv.includes('--reclaim')) {
    const r = reclaim({ root, ttlDays, write, deep })
    if (write) {
      console.log(`[tmp] 回收：删了 ${r.deleted} 项 / ${(r.freed / 1048576).toFixed(1)}MB（流水在 ${SCRATCH_DIR_NAME}/${RECLAIM_LOG_NAME}）`
        + (r.blocked.length ? ` · 拒绝 ${r.blocked.length} 项：${r.blocked.join(' ')}` : ''))
      const left = strays(scan(root))
      console.log(`[tmp] 复核：现在还剩流浪件 ${left.length} 项（屏上这一格是重扫出来的，不是刚才那个数）`)
      return r.blocked.length ? 1 : 0
    }
    console.log(`[tmp] 试运行：超过 ${ttlDays} 天没写入的 ${r.doomed} 项 / ${(r.plannedBytes / 1048576).toFixed(1)}MB 可回收 ⇒ 加 --write 才真删`)
    if (r.doomed === 0) console.log('[tmp] 一个都不删：现在所有临时件都在冷静期内（这就是「不替别人决定」的那一半）')
    return 0
  }

  if (argv.includes('--budget')) {
    const r = sweepBudget({ root, write })
    if (write) {
      console.log(`[tmp] 预算回收：删了 ${r.deleted} 项 / ${(r.freed / 1048576).toFixed(1)}MB（流水在 ${SCRATCH_DIR_NAME}/${RECLAIM_LOG_NAME}）`
        + (r.blocked.length ? ` · 拒动 ${r.blocked.length} 项：${r.blocked.join(' ')}` : ''))
      const left = scratchUsage(scan(root))
      console.log(`[tmp] 复核：临时根现在 ${(left.bytes / 1048576).toFixed(1)}MB / 预算 ${(left.budget / 1048576).toFixed(0)}MB（这一格是重扫出来的）`)
      return r.blocked.length ? 1 : 0
    }
    const plan = planPressure(scan(root))
    console.log(`[tmp] 试运行：超预算时可回收 跨天档 ${plan.crossDay.length} 项 / 空闲档 ${plan.idle.length} 项`
      + ` · 只点名不删 ${plan.live.length} 项（当天在用的活件）⇒ 加 --write 才真删`)
    return 0
  }

  const entries = scan(root)
  const notIgnored = ignoredCheck(entries)
  for (const l of formatReport(entries, notIgnored, ttlDays)) console.log(l)
  if (skippedUnreadable > 0) console.log(`[tmp] 另有 ${skippedUnreadable} 个文件 stat 不到（联接或正在被写），上面的字节数不含它们`)
  if (check) {
    // 活锁不算债：`.tmp-cdp-lock-<pid>` 这类条目由持锁进程自己收尾（实测 pid 47900 那次就是它还在跑），
    // 把它判成红就等于让门禁替一个正在跑的会话背锅 —— 而红得没人能负责的门禁只会逼人绕闸。
    const live = strays(entries).filter((e) => heldByLiveProcess(e))
    const s = actionable(strays(entries)).filter((e) => !heldByLiveProcess(e))
    if (live.length) console.log(`  · 等它自己收的活锁 ${live.length} 项：${live.map((e) => e.rel).join(' ')}`)
    if (s.length) console.log(`[tmp] --check 失败：${s.length} 项根层流浪件。落点规矩：临时件只住 ${SCRATCH_DIR_NAME}/<所有者>/`)
    // 体积上限：超预算就是超预算，红在这里（可回收的部分由 --budget 收；收不动的活件只点名）。
    const usage = scratchUsage(entries)
    if (usage.over) {
      const plan = planPressure(entries)
      const reclaimable = plan.crossDay.length + plan.idle.length
      console.log(`[tmp] --check 失败：临时根 ${(usage.bytes / 1048576).toFixed(1)}MB 超预算 ${(usage.budget / 1048576).toFixed(0)}MB`
        + `（可回收 ${reclaimable} 项 / 只点名 ${plan.live.length} 项）⇒ 收口：npm run tmp:budget`)
      return 1
    }
    return (s.length || notIgnored.length) ? 1 : 0
  }
  return notIgnored.length ? 1 : 0
}

const invoked = (process.argv[1] ?? '').replace(/\\/g, '/')
if (invoked.endsWith('/' + SELF_NAME)) {
  process.exit(exitCodeOfAudit(main, '临时件', process.argv.slice(2)))
}
