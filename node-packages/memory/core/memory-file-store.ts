// @ts-nocheck
// 助手记忆文件存储（/23 + platform-29 B3 schema/原子写）——自 server.ts 纯搬运拆出，行为零改动。
// `let memoryEntrySeq` 计数器随域迁入模块闭包（单实例），nextMemoryEntrySeq 导出面保持不变。
import fs from 'node:fs'
import pathMod from 'node:path'
import { writeAtomic } from '../../../src/core-atomic-write.ts'
import { memoryKeyToPath } from '../../../src/core-runtime-data.ts'
// 第2件（存储侧）：超体量红线的旧条目搬进归档，判据与线住 lib/memory-archive.ts（两个记忆库共用一把尺子）
import { archiveFileName, archiveLines, planArchiveBySize } from './memory-archive.ts'
// 记忆传送带（吸收自 IcesyAgent lib/memory/compile.ts 的结构语义）：判据只住 lib/memory-conveyor.ts 一份，
// 本文件只做 I/O —— 日记层 = `<memory 家目录>/daily/<日期>.md`（由 memoryPathOf 派生，不新增根常量）。
import {
  compileDailyEntries,
  dateFromDailyFileName,
  dateKeyOf,
  entryToDailyLine,
  normalizeConveyorState,
  parseDailyDoc,
  planRoll,
} from './memory-conveyor.ts'
// 深度记忆沉淀账（吸收自 IcesyAgent lib/memory/deep-memory.ts 的确定性骨架；LLM 拆解不在本域）：
// 判据只住 lib/deep-memory.ts，本文件只做账本 I/O —— deep.jsonl 挂助手家 memory/ 下（路径派生，不新增根常量）。
// 蒸馏执行体（LLM 拆元事实）由 server.ts 注入（setDeepDistillExecutor，接 execLlm——§1.6 同一份契约两种驱动）：
// 本文件不 import llm-runtime（它反过来 import 本域的注册面会成环），照 path-guard loader 的手法走注入。
import {
  DISTILL_BATCH_MAX,
  buildDistillPrompt,
  deepRecordLine,
  mergeDeepRecords,
  mergeDistillIntoRecords,
  normalizeDeepRecord,
  parseDistillResponse,
} from '../../memory/core/core-deep-memory.ts'
import { MEMORY_IMPORTANCE_MAX, MEMORY_HIT_BUMP } from './memory-decay.ts'
// : 助手记忆运行时存储 —— 按 key 落盘 data/memory/<safe>.json。
//   key 约定：`agent:<id>` = 某个助手的长期记忆；其余按调用方给的 key（默认 session_memory）。
//   记忆此前只有一个 UI 开关（agentConfig.memory.enabled），既无存储也无接口。
const MAX_MEMORY_ENTRIES = 200
// platform-29 (MS-4 B3): 记忆条目扩 schema —— 兼容读旧 `{at,text}`，归一为新形状。
//   `{id, kind: fact|preference|decision, content, created(ms), ttl?(ms)}`；
//   过期条目（created+ttl < now）在 loadMemory 单点过滤（读写共用一处，视图天然一致）。
//   2026-10-23（第2件存储侧）：磁盘上仍然「不过期即不删」，但**超体量红线的旧条目会搬进归档**
//   （`memory/archive/long-term-YYYYMM.jsonl`，只搬不丢），主文件留一条指针 —— 见 persistMemory。
type MemoryKind = 'fact' | 'preference' | 'decision'
interface MemoryEntry {
  id: string
  kind: MemoryKind
  content: string
  created: number
  ttl?: number
  /** 重要度 0..1（M5 四格之一）。缺字段走默认 0 —— 兼容存量（新字段可选，缺走默认）。 */
  importance?: number
  /** 置顶（记忆治理 A2）：未标注即 0。置顶条目永不衰减遗忘。 */
  pinned?: number
}
const MEMORY_KINDS: MemoryKind[] = ['fact', 'preference', 'decision']
let memoryEntrySeq = 0
// agents 域拆出路由经它保住 `let memoryEntrySeq` 自增语义 (见 mock/routes-agents.ts)
function nextMemoryEntrySeq() { return memoryEntrySeq++ }
function normalizeMemoryEntry(e: unknown, i: number): MemoryEntry | null {
  if (!e || typeof e !== 'object') return null
  const raw = e as Record<string, unknown>
  const content = String(raw.content ?? raw.text ?? '').trim()
  if (!content) return null
  const created = Number(raw.created ?? raw.at) || 0
  const kind = MEMORY_KINDS.includes(raw.kind as MemoryKind) ? (raw.kind as MemoryKind) : 'fact'
  const ttlNum = Number(raw.ttl)
  const entry: MemoryEntry = {
    id: String(raw.id || `m-${created || 'x'}-${i}-${memoryEntrySeq++}`),
    kind,
    content,
    created,
  }
  if (Number.isFinite(ttlNum) && ttlNum > 0) entry.ttl = ttlNum
  // 重要度 0..1；缺/非数/越界走默认 0（兼容存量，不抛）
  const impNum = Number(raw.importance)
  if (Number.isFinite(impNum) && impNum >= 0 && impNum <= 1) entry.importance = impNum
  if (raw.pinned === true) entry.pinned = 1
  return entry
}
function isMemoryExpired(e: MemoryEntry, now: number): boolean {
  return !!(e.ttl && e.created && now - e.created > e.ttl)
}
// 原子写走 mock/atomic-write.ts 那一份（tmp+rename、rename 失败先清现场再抛）；本文件只做记忆域 I/O。// : 记忆归位——`agent:<id>` 键落 `data/agents/<id>/memory/long-term.json`（助手家），
//   其他 key 保持 data/memory/。读端 legacy 兜底：命中旧扁平文件即自动搬新（迁移期双读）。
function memoryPathOf(key: string) {
  return memoryKeyToPath(key)
}
function readMemoryFile(p: string) {
  try {
    const v = JSON.parse(fs.readFileSync(p, 'utf-8'))
    if (v && typeof v === 'object' && Array.isArray(v.entries)) return v
  } catch { /* 无文件 / 损坏 → 空 */ }
  return null
}
// ── 深度记忆沉淀账（deep.jsonl，append-only 改写式合并）────────────────────
// 来源判定的现实约束：folded id 集合只在 rollMemoryDaily 同一调用路径里可得，
// 用模块闭包传一次（进程重启后 deep.jsonl 已有旧 id，不依赖跨重启记忆）。
let lastFoldedIds = new Set<string>()

/** 沉淀账文件 = `<memory 家目录>/deep.jsonl` */
function deepPathOf(key: string): string {
  return pathMod.join(pathMod.dirname(memoryPathOf(key).primary), 'deep.jsonl')
}

function readDeepRecords(key: string): { records: ReturnType<typeof normalizeDeepRecord>[] } {
  const p = deepPathOf(key)
  const out: NonNullable<ReturnType<typeof normalizeDeepRecord>>[] = []
  try {
    for (const line of fs.readFileSync(p, 'utf-8').split(/\r?\n/)) {
      if (!line.trim()) continue
      const r = normalizeDeepRecord(JSON.parse(line))
      if (r) out.push(r)
    }
  } catch { /* 无账/坏账 → 从零起账；坏行跳过与归档读端同口径 */ }
  return { records: out }
}

/**
 * 快照 diff → 沉淀账（读端懒触发，与传送带同一时刻：loadMemory 的 agent: 分支）。
 * 账与主档不一致的唯一合法形态 = 账落后于主档（本函数把它追平）；反向（账里有主档没有的
 * 未退场行）由 mergeDeepRecords 落 goneAt，永不手工删行。
 */
function syncDeepMemory(key: string, opts: { now?: number } = {}): { added: number; gone: number } {
  const foldedIds = lastFoldedIds
  lastFoldedIds = new Set<string>()
  try {
    const { records } = readDeepRecords(key)
    const m = loadMemoryRaw(key)
    if (!m) return { added: 0, gone: 0 }
    const merged = mergeDeepRecords(
      records as never,
      m.entries.map((e) => ({ id: e.id, kind: e.kind, content: e.content })),
      opts.now ?? Date.now(),
      (id) => (foldedIds.has(id) ? 'daily-roll' : 'direct-write'),
    )
    if (!merged.added && !merged.gone) return { added: 0, gone: 0 }
    // JSONL = 一行一条原文（deepRecordLine 已是 JSON 字符串，直接拼接；不许再 stringify 一层）
    const doc = merged.records.map((r) => deepRecordLine(r as never)).join('\n') + '\n'
    writeAtomic(deepPathOf(key), doc)
    return { added: merged.added, gone: merged.gone }
  } catch (e) { console.error('[mock] memory 沉淀账同步失败:', String(e)); return { added: 0, gone: 0 } }
}

/** 读主档原文（不做传送带触发）—— 沉淀账与滚动各有触发点，别互相点火 */
function loadMemoryRaw(key: string) {
  const { primary, legacy } = memoryPathOf(key)
  return readMemoryFile(primary) || (legacy !== primary ? readMemoryFile(legacy) : null)
}

// ── 深度记忆蒸馏（LLM 拆元事实，2026-10-24 接通 llm-call 链）────────────────
// 执行体注入面：server.ts 在 createLlmRuntime 之后调 setDeepDistillExecutor（接 execLlm）。
// 没接线时 distillDeepMemory 如实报「未接线」，不假成功（§1.6：说不出话的静默 = 假红之源）。
type DeepDistillExecutor = (inputs: { system_prompt: string; user_prompt: string; temperature?: number }) =>
  Promise<{ content?: string; error?: string; ok?: boolean } | null>
let deepDistillExecutor: DeepDistillExecutor | null = null

export function setDeepDistillExecutor(fn: DeepDistillExecutor | null): void {
  deepDistillExecutor = fn
}

export interface DeepDistillResult {
  ok: boolean
  /** 本轮并进账的条目数 */
  distilled: number
  /** 还没蒸馏、留给下一批的条目数 */
  remaining: number
  /** 未接线 / LLM 失败 / 回包全拒时的可诊断原因（ok=false 或全拒时给） */
  reason?: string
  /** 解析端拒收的条目数（模型答了但形状/id 对不上——如实计数，不静默吞） */
  rejected?: number
}

/**
 * 对一位助手的沉淀账跑一轮蒸馏：取「未蒸馏且未退场」的前 DISTILL_BATCH_MAX 条 → LLM 拆元事实 → 并账写回。
 * 幂等：distilledAt 是水位线，已有水位线的行不进下一批 —— 重复点按钮零成本；账空也如实说「无事可蒸」。
 * 只在确认要写盘时才写（mergeDistillIntoRecords 返回 distilled>0），失败不动画——账落后于真值可以追平，账被写坏追不回。
 */
export async function distillDeepMemory(key: string, opts: { now?: number } = {}): Promise<DeepDistillResult> {
  if (!deepDistillExecutor) return { ok: false, distilled: 0, remaining: 0, reason: '蒸馏器未接线（后端 LLM 执行体没注册）——检查模型设置' }
  const now = opts.now ?? Date.now()
  const { records } = readDeepRecords(key)
  const candidates = records.filter((r) => r && !r.goneAt && !r.distilledAt).slice(0, DISTILL_BATCH_MAX)
  const remaining = records.filter((r) => r && !r.goneAt && !r.distilledAt).length - candidates.length
  if (!candidates.length) return { ok: true, distilled: 0, remaining: 0 }
  const prompt = buildDistillPrompt(candidates.map((r) => ({ id: r.id, kind: r.kind, content: r.content })))
  let res: Awaited<ReturnType<DeepDistillExecutor>> = null
  try {
    res = await deepDistillExecutor({ system_prompt: prompt.system, user_prompt: prompt.user, temperature: 0.2 })
  } catch (e) {
    return { ok: false, distilled: 0, remaining, reason: `蒸馏调用异常：${e instanceof Error ? e.message : String(e)}` }
  }
  if (!res || res.ok === false || !String(res.content || '').trim()) {
    return { ok: false, distilled: 0, remaining, reason: res?.error || '蒸馏回包为空——模型没答' }
  }
  let parsed
  try {
    parsed = parseDistillResponse(String(res.content), new Set(candidates.map((r) => r.id)))
  } catch (e) {
    return { ok: false, distilled: 0, remaining, reason: e instanceof Error ? e.message : String(e) }
  }
  const merged = mergeDistillIntoRecords(records as never, parsed.byId, now)
  if (merged.distilled > 0) {
    const doc = merged.records.map((r) => deepRecordLine(r as never)).join('\n') + '\n'
    writeAtomic(deepPathOf(key), doc)
  }
  return {
    ok: true,
    distilled: merged.distilled,
    remaining,
    rejected: parsed.rejected,
    ...(merged.distilled === 0 && parsed.rejected > 0 ? { reason: `模型回了 ${parsed.rejected} 条但一条都没收下（id 对不上或全空）` } : {}),
  }
}

// ── 记忆传送带（daily 滚动层）──────────────────────────────────────────────
// I/O 落点唯一写者 = 本文件；判据在 lib/memory-conveyor.ts。日记目录由 primary 路径派生：
// `<memory 家目录>/daily/`（助手家 = .aziya/agents/<id>/memory/daily/）， rolled/ 子目录存已滚原件。
function memoryDailyDirOf(key: string): string {
  const { primary } = memoryPathOf(key)
  return pathMod.join(pathMod.dirname(primary), 'daily')
}

/** 把新增条目按天追进日记（人可读一行一条）。只追加不重写；失败吼一声不崩（日记是增益项）。 */
function appendMemoryDaily(key: string, entries: MemoryEntry[]): void {
  if (!entries.length) return
  try {
    const dir = memoryDailyDirOf(key)
    fs.mkdirSync(dir, { recursive: true })
    const byDay = new Map<string, MemoryEntry[]>()
    for (const e of entries) {
      const day = dateKeyOf(Number(e.created) || Date.now())
      const list = byDay.get(day) || []
      list.push(e)
      byDay.set(day, list)
    }
    for (const [day, list] of byDay) {
      const file = pathMod.join(dir, `${day}.md`)
      const head = fs.existsSync(file) ? '' : `# 记忆日记 ${day}\n\n`
      const lines = list.map((e) => entryToDailyLine(e, day)).join('\n') + '\n'
      fs.appendFileSync(file, head + lines)
    }
  } catch (e) { console.error('[mock] memory 日记追加失败:', String(e)) }
}

/** 列未滚日记（旧→新）。rolled/ 子目录与不合形文件如实跳过。 */
function listDailyFiles(key: string): Array<{ name: string; date: string; path: string }> {
  const dir = memoryDailyDirOf(key)
  let names: string[] = []
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.md')) } catch { return [] }
  const out: Array<{ name: string; date: string; path: string }> = []
  for (const name of names) {
    const date = dateFromDailyFileName(name)
    if (date) out.push({ name, date, path: pathMod.join(dir, name) })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

/** 读某天日记的原文 */
function readDailyDoc(p: string): string {
  try { return fs.readFileSync(p, 'utf-8') } catch { return '' }
}

/**
 * 近 N 天（默认 7，含今天）未滚日记的条目——检索与注入面的「近期层」读口。
 * 只读不滚：滚动走 rollMemoryDaily 的水位线纪律，两条线不混。
 */
function loadMemoryDaily(key: string, opts: { days?: number; now?: number } = {}): MemoryEntry[] {
  const now = opts.now ?? Date.now()
  const days = Math.max(1, Math.floor(Number(opts.days) || 7))
  const horizon = now - days * 86_400_000
  const out: MemoryEntry[] = []
  for (const f of listDailyFiles(key)) {
    for (const e of compileDailyEntries(parseDailyDoc(readDailyDoc(f.path), f.date))) {
      if (e.created && e.created < horizon) continue
      const norm = normalizeMemoryEntry({ ...e, id: e.id || undefined }, out.length)
      if (norm) out.push(norm)
    }
  }
  return out
}

/**
 * 懒滚动：把「昨天及更早、且比水位线新」的日记折进主文档（走 persistMemory，
 * 自动享受体量红线归档），原件挪进 daily/rolled/ 留档。幂等：水位线防重跑。
 * 返回 { rolledFiles, folded } 供调用方/测试读数；无工作可做时零写盘。
 */
function rollMemoryDaily(key: string, opts: { now?: number } = {}): { rolledFiles: string[]; folded: number } {
  const today = dateKeyOf(opts.now ?? Date.now())
  const { primary } = memoryPathOf(key)
  const v = readMemoryFile(primary)
  if (!v) return { rolledFiles: [], folded: 0 }
  const state = normalizeConveyorState(v.conveyor)
  const files = listDailyFiles(key)
  if (!files.length) return { rolledFiles: [], folded: 0 }
  const plan = planRoll(files, { todayKey: today, lastRolledDate: state.lastRolledDate })
  // 无可滚 → 零写盘（lastRunDate 不再当「跳过闸」：它挡不住当天新出现的旧日记，
  // 而每次读端都写水位线又把 GET 变成写端。防重滚靠 lastRolledDate 就够了）。
  if (!plan.roll.length) return { rolledFiles: [], folded: 0 }
  const existing = new Set<string>(v.entries.map((e: { id?: string }) => String(e?.id || '')))
  const byId = new Map<string, MemoryEntry>()
  for (const e of v.entries) byId.set(String(e.id), e)
  let folded = 0
  const rolledNames: string[] = []
  const rolledDir = pathMod.join(memoryDailyDirOf(key), 'rolled')
  const dateKeys: string[] = []
  for (const name of plan.roll) {
    const f = files.find((x) => x.name === name)
    if (!f) continue
    const entries = compileDailyEntries(parseDailyDoc(readDailyDoc(f.path), f.date))
    for (const e of entries) {
      const id = e.id || `m-${e.created || 'x'}-${nextMemoryEntrySeq()}`
      if (existing.has(id)) continue
      const norm = normalizeMemoryEntry({ ...e, id }, byId.size)
      if (!norm) continue
      byId.set(id, norm)
      existing.add(id)
      lastFoldedIds.add(id)
      folded++
    }
    try {
      fs.mkdirSync(rolledDir, { recursive: true })
      fs.renameSync(f.path, pathMod.join(rolledDir, name))
      rolledNames.push(name)
      dateKeys.push(f.date)
    } catch (e) { console.error('[mock] memory 日记滚存挪件失败:', String(e)) }
  }
  if (folded > 0 || rolledNames.length) {
    const merged = [...byId.values()].sort((a, b) => (a.created || 0) - (b.created || 0))
    const newRolled = dateKeys.length ? dateKeys.reduce((a, b) => (b > a ? b : a)) : state.lastRolledDate
    // journal:false —— 折进来的条目不能再记回当天日记（无限回声）；conveyor 一格随 m 走，persist 原样落盘
    persistMemory(
      { key, updatedAt: Date.now(), entries: merged, conveyor: { ...state, lastRolledDate: newRolled, lastRunDate: today } },
      { journal: false },
    )
  }
  return { rolledFiles: rolledNames, folded }
}

function loadMemory(key: string): { key: string; updatedAt: number; entries: MemoryEntry[] } {
  if (String(key).startsWith('agent:')) {
    rollMemoryDaily(key)
    syncDeepMemory(key)
  }
  const { primary, legacy } = memoryPathOf(key)
  let v = readMemoryFile(primary)
  if (!v && legacy !== primary) {
    // 兼容读：旧扁平路径命中 → 搬进新家（搬家失败不影响本次读取）
    v = readMemoryFile(legacy)
    if (v) {
      try {
        fs.mkdirSync(pathMod.dirname(primary), { recursive: true })
        writeAtomic(primary, JSON.stringify(v, null, 2))
      } catch { /* 容错 */ }
    }
  }
  if (v) {
    const now = Date.now()
    return {
      key,
      updatedAt: Number(v.updatedAt) || 0,
      entries: v.entries
        .map((e: unknown, i: number) => normalizeMemoryEntry(e, i))
        .filter((e): e is MemoryEntry => !!e && !isMemoryExpired(e, now)),
    }
  }
  return { key, updatedAt: 0, entries: [] }
}
function persistMemory(
  m: { key: string; updatedAt: number; entries: MemoryEntry[]; conveyor?: unknown },
  opts: { journal?: boolean } = {},
): void {
  try {
    const { primary } = memoryPathOf(m.key)
    fs.mkdirSync(pathMod.dirname(primary), { recursive: true })
    const prev = readMemoryFile(primary) || {}
    // 量的是**整份文档**（含上一轮的归档指针/水位线）：只量 entries 会让指针那几十字节永远在线外
    const carry = {
      ...(prev.archive ? { archive: prev.archive } : {}),
      // 传送带水位线：调用方没带就沿用盘上那格（普通写入不冲掉滚动进度）
      ...(m.conveyor !== undefined ? { conveyor: normalizeConveyorState(m.conveyor) } : prev.conveyor ? { conveyor: prev.conveyor } : {}),
    }
    const serialize = (entries: MemoryEntry[]) => JSON.stringify({ ...m, entries, ...carry }, null, 2)
    const plan = planArchiveBySize(m.entries, serialize)
    let archive = prev.archive
    if (plan.archive.length) {
      const dir = pathMod.join(pathMod.dirname(primary), 'archive')
      fs.mkdirSync(dir, { recursive: true })
      const file = archiveFileName(pathMod.basename(primary, '.json'))
      const abs = pathMod.join(dir, file)
      const before = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf-8') : ''
      writeAtomic(abs, before + archiveLines(plan.archive))
      archive = {
        count: Number(archive?.count || 0) + plan.archive.length,
        files: [...new Set([...(Array.isArray(archive?.files) ? archive.files : []), file])],
        lastArchivedAt: Date.now(),
      }
    }
    const doc = { ...m, entries: plan.keep, ...(archive ? { archive } : {}), ...carry }
    writeAtomic(primary, JSON.stringify(doc, null, 2))
    // 日记追加（默认开；滚动路径显式关 —— 折进来的条目当天再记一遍 = 无限回声）。
    // 判「新增」= 盘上上一版没有的 id；重启安全（prev 读自盘，不靠内存态）。
    if (opts.journal !== false && String(m.key).startsWith('agent:')) {
      const prevIds = new Set<string>(
        (Array.isArray(prev.entries) ? prev.entries : []).map((e: { id?: string }) => String(e?.id || '')),
      )
      appendMemoryDaily(m.key, m.entries.filter((e) => !prevIds.has(String(e.id))))
    }
  } catch (e) { console.error('[mock] memory 持久化失败:', String(e)) }
}

/** 读该 key 的归档条目（旧→新）。归档是冷存储：主文件与注入链路都不读它，只有体检/人工翻旧账读。 */
function loadMemoryArchive(key: string): MemoryEntry[] {
  try {
    const { primary } = memoryPathOf(key)
    const v = readMemoryFile(primary)
    const files: string[] = Array.isArray(v?.archive?.files) ? v.archive.files : []
    const dir = pathMod.join(pathMod.dirname(primary), 'archive')
    const out: MemoryEntry[] = []
    for (const f of files) {
      const abs = pathMod.join(dir, String(f))
      if (!fs.existsSync(abs)) continue
      for (const line of fs.readFileSync(abs, 'utf-8').split(/\r?\n/)) {
        if (!line.trim()) continue
        try {
          const e = normalizeMemoryEntry(JSON.parse(line), out.length)
          if (e) out.push(e)
        } catch { /* 半截行/坏行跳过：归档是只追加的，坏一行不该毁掉整份可读性 */ }
      }
    }
    return out
  } catch {
    return []
  }
}

/**
 * 命中加分（记忆治理 A2）：对已注入条目的 importance 抬升 min(1, imp+bump)，
 * 仅更新不新增、不写日记（只更新盘上已有 id）。未接线/失败不抛，发送链路零影响。
 * */
function bumpMemoryImportance(key: string, ids: string[] | null, now = Date.now()): void {
  const idSet = new Set(ids || [])
  if (!idSet.size) return
  const raw = loadMemoryRaw(key)
  if (!raw || !Array.isArray(raw.entries)) return
  const matched = raw.entries.some((e) => idSet.has(String((e as MemoryEntry)?.id || '')))
  if (!matched) return
  const next = raw.entries.map((e, i) => {
    const norm = normalizeMemoryEntry(e, i)
    if (!norm) return null
    if (!idSet.has(String(norm.id))) return norm
    norm.importance = Math.min(MEMORY_IMPORTANCE_MAX, (norm.importance ?? 0) + MEMORY_HIT_BUMP)
    return norm
  }).filter((e): e is MemoryEntry => !!e)
  const doc: { key: string; updatedAt: number; entries: MemoryEntry[] } = {
    key,
    updatedAt: Number(raw.updatedAt) || now,
    entries: next,
  }
  persistMemory(doc, { journal: false })
}

export { MAX_MEMORY_ENTRIES, normalizeMemoryEntry, memoryPathOf, loadMemory, loadMemoryArchive, persistMemory, nextMemoryEntrySeq, loadMemoryDaily, rollMemoryDaily, memoryDailyDirOf, readDeepRecords, bumpMemoryImportance }
