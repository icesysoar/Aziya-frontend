/**
 * workspace-instructions.ts — 工作区指令文件的发现与合并（纯判据，不碰 fs）
 * 病：会话绑了工作目录，工具都在那个仓库里跑，但她不知道那个仓库自己的规矩
 * （AGENTS.md / CLAUDE.md 写着「提交必须带 pathspec」「门禁怎么跑」），只能人每轮重交代。
 * 判据照参照物 DSH 的 `context/agent-instructions`（默认开、总量 65536 字节）：
 * 根 = 向上找到带 `.git` 那层；名单 = 四个文件名；同内容按摘要去重；
 * 超预算先丢最外层，再把最内层那份**留头部**裁（它的规矩是「开场只读开头几段」）。
 * 读口与路径由宿主注入：这条链有两个宿主，渲染进程没有 fs（同 loop-proxy-contract 的理由）。
 */

export const INSTRUCTION_FILENAMES: readonly string[] = ['AGENTS.md', 'CLAUDE.md']
/** DSH 的「本地覆盖」那一档：每人自己的机器上追加、不进版本库 */
export const LOCAL_FILENAMES: readonly string[] = ['AGENTS.local.md', 'CLAUDE.local.md']
/** 认哪一层是项目根 */
export const ROOT_MARKER = '.git'
/** 单份超过这个字节数整份丢掉（DSH 原值 1MiB；它挡的是误指向日志这类东西） */
export const MAX_SOURCE_BYTES = 1_048_576
/** 一条链（全局或项目）的合计预算，DSH bundle 里的现值 */
const MAX_TOTAL_BYTES = 65_536

export type SkipReason = 'unreadable' | 'not-regular-file' | 'too-large' | 'budget-dropped' | 'duplicate'

export interface InstructionFileOutcome {
  path: string
  /** 'global' | 'project'：两条链各有一份预算 */
  chain: 'global' | 'project'
  /** 第几层：0 = 这条链最外那层 */
  level: number
  bytes: number
  loaded: boolean
  /** 进了正文但只给了头部 */
  truncated?: boolean
  omittedBytes?: number
  reason?: SkipReason
  /** 真进了正文的那一段渲染结果与其指纹 —— 会话基线要按**每一份**记，不能按整帧记 */
  rendered?: string
  digest?: string
}

export interface InstructionReadResult {
  content?: string
  /** 不存在 = 不点名（那层没放规矩文件，不是读不了） */
  missing?: boolean
  /** `too-large` 由读口先 stat 再报：不把 500MB 的东西读进内存才知道它大 */
  reason?: 'unreadable' | 'not-regular-file' | 'too-large'
  bytes?: number
}

/** 注入的读口：Node 侧走同步 fs（那条路由的处理器本身是同步形状），单测走内存表 */
export type InstructionReader = (absPath: string) => InstructionReadResult

export interface DiscoverInput {
  /** 全局那一条链的目录（由内到外无所谓，给序就是正文序）；没有就传空 */
  globalDirs: string[]
  /** 项目链：从项目根到 cwd，**由外向内**（调用方负责走 `.git` 那一段） */
  projectDirs: string[]
  read: InstructionReader
  join: (dir: string, name: string) => string
  maxSourceBytes?: number
  maxTotalBytes?: number
}

export interface DiscoverResult {
  files: InstructionFileOutcome[]
  /** 合并后的正文（不含外层标题）；什么都没读到 = 空串 */
  text: string
  bytes: number
  loadedCount: number
  /** 预算标记那一行（点名被丢与被裁的），没发生过 = null */
  budgetNote: string | null
}

/** UTF-8 字节数。不 import node:Buffer —— 这一支要进浏览器包；判据只在这一处 */
export function utf8Bytes(s: string): number {
  let n = 0
  for (const ch of s || '') {
    const code = ch.codePointAt(0) || 0
    n += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4
  }
  return n
}

/** 按字节留头部，且不切进多字节字符中间（切坏了模型看到的是乱码，不是少一段） */
function headByBytes(s: string, cap: number): { text: string; bytes: number } {
  let out = ''
  let used = 0
  for (const ch of s) {
    const size = utf8Bytes(ch)
    if (used + size > cap) break
    out += ch
    used += size
  }
  return { text: out, bytes: used }
}

/** 内容指纹（FNV-1a 64 位形状）。导出给宿主当缓存键与「这份注入过没有」的签名用 */

function digest(s: string): string {
  let h = 0xcbf29ce484222325n
  const mask = 0xfffffffffffffffcn
  for (let i = 0; i < s.length; i++) {
    h ^= BigInt(s.charCodeAt(i))
    h = (h * 0x100000001b3n) & mask
  }
  return h.toString(16)
}

function renderOne(path: string, body: string, omitted: number): string {
  const note = omitted > 0 ? `\n（这份超出预算，只给了开头 ${utf8Bytes(body)} 字节；其余用 read(file_path="${path}", offset=…, limit=…) 接着取）` : ''
  return `Instructions from: ${path}${note}\n\n${body}`
}

/**
 * 把每份**真进了正文**的那一段挂到它的读数上：会话基线按每一份记，不按整帧记
 * （整帧记 ⇒ 子目录里新增一份就把整帧重灌一遍，模型看到同一批规矩两次）。
 * 读数行缺了就在这儿补上 —— 「正文里有它」与「读数说它进了」必须是同一件事，
 * 少一边就是界面报「读到 0 份」而模型其实收到了三份那种形状。
 */
function attach(list: Candidate[], chunks: string[], outcomes: InstructionFileOutcome[]): void {
  list.forEach((c, i) => {
    let row = outcomes.find((o) => o.path === c.path && o.loaded)
    if (!row) {
      row = { path: c.path, chain: c.chain, level: c.level, bytes: c.bytes, loaded: true }
      outcomes.push(row)
    }
    row.rendered = chunks[i]
    row.digest = digest(chunks[i])
  })
}

interface Candidate { path: string; chain: 'global' | 'project'; level: number; body: string; bytes: number }

/** 一条链：先按摘要去重，再走 DSH 那两级阶梯（丢最外层 → 裁最内层的头部） */
function packChain(items: Candidate[], cap: number): { chunks: string[]; outcomes: InstructionFileOutcome[]; dropped: string[]; truncatedFrom: { path: string; from: number; to: number } | null } {
  const seen = new Set<string>()
  const kept: Candidate[] = []
  const outcomes: InstructionFileOutcome[] = []
  for (const it of items) {
    const key = digest(it.body)
    if (seen.has(key)) {
      outcomes.push({ path: it.path, chain: it.chain, level: it.level, bytes: it.bytes, loaded: false, reason: 'duplicate' })
      continue
    }
    seen.add(key)
    kept.push(it)
  }
  const dropped: string[] = []
  let truncatedFrom: { path: string; from: number; to: number } | null = null
  const cost = (list: Candidate[], trimLastTo = -1): number => list.reduce((t, c, i) => {
    const omitted = Math.max(0, c.bytes - (trimLastTo >= 0 && i === list.length - 1 ? trimLastTo : c.bytes))
    const body = trimLastTo >= 0 && i === list.length - 1 ? headByBytes(c.body, trimLastTo).text : c.body
    return t + utf8Bytes(renderOne(c.path, body, omitted))
  }, 0)

  let list = kept
  // 第一级：超预算先丢**最外层**那些（DSH 说"drop broadest files first as a prefix"）。
  // 2026-11-07 用户裁定：同一层里不丢主文件 —— 最外层组内从**队尾**丢（CLAUDE.md 在后），
  // AGENTS.md 在前、优先保留。此前固定丢 list[0]，同层恰好把 AGENTS.md 先丢掉（实测）。
  while (list.length > 1 && cost(list) > cap) {
    const minLevel = Math.min(...list.map((c) => c.level))
    let victim = -1
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].level === minLevel) { victim = i; break }
    }
    if (victim < 0) break
    const [gone] = list.splice(victim, 1)
    dropped.push(gone.path)
    outcomes.push({ path: gone.path, chain: gone.chain, level: gone.level, bytes: gone.bytes, loaded: false, reason: 'budget-dropped', omittedBytes: gone.bytes })
  }
  // 第二级：还剩一份装不下 ⇒ 二分找「留头部最多能到多少字节」
  if (list.length && cost(list) > cap) {
    const last = list[list.length - 1]
    const fixed = cost(list.slice(0, -1))
    let lo = 0
    let hi = last.bytes
    let best = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (fixed + utf8Bytes(renderOne(last.path, headByBytes(last.body, mid).text, Math.max(0, last.bytes - mid))) <= cap) {
        best = mid
        lo = mid + 1
      } else hi = mid - 1
    }
    if (best <= 0) {
      // 连一份正文都塞不进（预算被配得极小）：这一份也不进，点名而不是硬塞
      dropped.push(last.path)
      outcomes.push({ path: last.path, chain: last.chain, level: last.level, bytes: last.bytes, loaded: false, reason: 'budget-dropped', omittedBytes: last.bytes })
      list = []
    } else {
      const keptBytes = best
      const omitted = Math.max(0, last.bytes - keptBytes)
      truncatedFrom = { path: last.path, from: last.bytes, to: keptBytes }
      outcomes.push({
        path: last.path, chain: last.chain, level: last.level, bytes: last.bytes, loaded: true,
        truncated: omitted > 0, ...(omitted > 0 ? { omittedBytes: omitted } : {}),
      })
      const head = headByBytes(last.body, keptBytes).text
      const finalList = [...list.slice(0, -1), { ...last, body: head }]
      const finalChunks = finalList.map((c, i) => renderOne(c.path, c.body, i === finalList.length - 1 ? omitted : 0))
      attach(finalList, finalChunks, outcomes)
      return { chunks: finalChunks, outcomes, dropped, truncatedFrom }
    }
  }
  const plain = list.map((c) => renderOne(c.path, c.body, 0))
  attach(list, plain, outcomes)
  return { chunks: plain, outcomes, dropped, truncatedFrom }
}

/**
 * 发现并合并。调用方给两条链的目录序（项目链必须由外向内），正文按
 * 「全局 → 项目外层 → 项目内层」拼，越具体的规矩离正文更近。
 */
export function discoverWorkspaceInstructions(input: DiscoverInput): DiscoverResult {
  const empty: DiscoverResult = { files: [], text: '', bytes: 0, loadedCount: 0, budgetNote: null }
  const perSource = Number.isFinite(Number(input.maxSourceBytes)) && Number(input.maxSourceBytes) > 0
    ? Math.floor(Number(input.maxSourceBytes)) : MAX_SOURCE_BYTES
  const cap = Number.isFinite(Number(input.maxTotalBytes)) && Number(input.maxTotalBytes) > 0
    ? Math.floor(Number(input.maxTotalBytes)) : MAX_TOTAL_BYTES

  const candidates: Candidate[] = []
  const outcomes: InstructionFileOutcome[] = []
  const scan = (dirs: string[], chain: 'global' | 'project') => {
    for (let level = 0; level < dirs.length; level++) {
      for (const name of [...INSTRUCTION_FILENAMES, ...LOCAL_FILENAMES]) {
        const p = input.join(String(dirs[level]), name)
        const r = input.read(p)
        if (r.missing) continue
        if (r.reason) {
          outcomes.push({ path: p, chain, level, bytes: Number(r.bytes) || 0, loaded: false, reason: r.reason })
          continue
        }
        const body = String(r.content ?? '').trim()
        if (!body) continue
        const size = utf8Bytes(body)
        if (size > perSource) {
          outcomes.push({ path: p, chain, level, bytes: size, loaded: false, reason: 'too-large', omittedBytes: size })
          continue
        }
        candidates.push({ path: p, chain, level, body, bytes: size })
      }
    }
  }
  scan(input.globalDirs || [], 'global')
  scan(input.projectDirs || [], 'project')

  const globalPack = packChain(candidates.filter((c) => c.chain === 'global'), cap)
  const projectPack = packChain(candidates.filter((c) => c.chain === 'project'), cap)
  const chunks = [...globalPack.chunks, ...projectPack.chunks]
  const all = [...outcomes, ...globalPack.outcomes, ...projectPack.outcomes]
  const text = chunks.join('\n\n')
  const dropped = [...globalPack.dropped, ...projectPack.dropped]
  const trunc = [globalPack.truncatedFrom, projectPack.truncatedFrom].filter(Boolean) as Array<{ path: string; from: number; to: number }>
  // 2026-11-07 用户裁定：预算标记要写清「合计多少超多少」，否则只看「丢掉 AGENTS.md」
  // 会以为单份文件超了，而真实原因是同链两份相加超（实测 129930 > 65536）。
  const totalOf = (chain: 'global' | 'project') => candidates.filter((c) => c.chain === chain).reduce((n, c) => n + c.bytes, 0)
  const over: string[] = []
  for (const [chain, pack] of [['global', globalPack], ['project', projectPack]] as const) {
    if (!pack.dropped.length && !pack.truncatedFrom) continue
    const total = totalOf(chain)
    if (total > cap) over.push(`${chain === 'project' ? '项目链' : '全局链'}合计 ${total} B > 预算 ${cap} B（超出 ${total - cap} B）`)
  }
  const budgetNote = dropped.length || trunc.length
    ? `工作区指令预算 ${cap} 字节${over.length ? `（${over.join('；')}）` : ''}：${dropped.length ? `丢掉 ${dropped.join('、')}；` : ''}${trunc.map((t) => `把 ${t.path} 从 ${t.from} 裁到 ${t.to} 字节`).join('；')}`
    : null
  return { files: all, text, bytes: utf8Bytes(text), loadedCount: chunks.length, budgetNote }
}

/** 给 system prompt 之外那一层的话术：谁读到了什么、越具体的越优先（DSH render.ts:16-25,18-20） */
export function renderInstructionsFrame(text: string, budgetNote: string | null): string {
  if (!text.trim()) return ''
  const head = 'Workspace instructions may be relevant to this task. More specific instructions take precedence over broader ones.'
  return `<system-reminder>\n${head}\n\n${text}${budgetNote ? `\n\n${budgetNote}` : ''}\n</system-reminder>`
}
