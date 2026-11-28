/**
 * task-ledger-volume.ts — 任务账分卷：哪张卡住哪一卷（宪法 §2.19，2026-10-07 立）。
 * 分卷是唯一有天花板的形状：活跃卷只装未终结态（几十张波动，不线性增长）；历史卷按完成季度封卷，
 * 一封不再重写（增长的是文件数，不是单文件体量）。
 * 三条边界：① 本文件只答「住哪一卷」，不碰盘、不算行文本（落盘在 task-board-store 与 tasks-rollup）；
 * ② 终结/活跃判据复用 statusKind，不复写正则（已吸收必须排在完成之前，否则重复落两卷）；
 * ③ 未写完成日期的终态卡归当前季度，不另开 unknown 卷（只进不出的桶同型病）。
 */
import { statusKind, doneDayOf } from './task-ledger.ts'
import type { TaskCard } from './task-board.ts'
/** 活跃卷的名字（它不是文件名，是 `board.md` 这一卷的标识） */
export const ACTIVE_VOLUME = 'active'
/** 历史卷所在目录名（挂在任务域隐私根 `.aziya/tasks/` 下） */
export const HISTORY_DIR_NAME = 'history'
/** 历史卷文件名的形状。改这一处就改全部落点 —— 别在调用处手拼（§0 硬规则 2）。 */
const HISTORY_FILE_PREFIX = 'board-'
const HISTORY_FILE_SUFFIX = '.md'

/** 会进历史卷的三档：`done` 已完成 / `absorbed` 已吸收 / `archived` 归档（取消） */
const TERMINAL_KINDS = ['done', 'absorbed', 'archived'] as const

/** 这一档是不是「已经终结」—— 终结 = 不会再被拖回进行中的那些状态。 */
export function isTerminalStatus(status: unknown): boolean {
  const k = statusKind(status)
  return (TERMINAL_KINDS as readonly string[]).includes(k)
}

/**
 * 日期 → 季度卷名（`2026-09-26` → `2026Q3`）。
 * 取不到日期回**空串**而不是某个默认值：默认成当季会把"这张卡没写日期"包装成"它确实是当季完成的"，
 * 而下一次有人照着卷名考古时，那条默认是看不出来的（本仓「取不到必须是 null 不是默认值」那条）。
 */
export function quarterOfDay(day: string): string {
  const m = String(day || '').match(/^(20\d{2})-(\d{2})/)
  if (!m) return ''
  const month = Number(m[2])
  if (month < 1 || month > 12) return ''
  return `${m[1]}Q${Math.ceil(month / 3)}`
}

/** 今天 → 季度卷名（给「终结了但没写日期」的卡兜底用，调用方显式传入，不在本模块自己取系统时间） */
export function currentQuarter(today: string): string {
  return quarterOfDay(today)
}

/**
 * 一张卡住哪一卷。**这是分卷的唯一判据**（活跃卷回 `ACTIVE_VOLUME`）。
 *
 * @param today 兜底日期：终结态卡没写完成日期时归到它所在的季度。不传 ⇒ 回空串（调用方必须自己决定怎么办）。
 */
export function volumeOfCard(card: { status?: unknown }, today = ''): string {
  if (!isTerminalStatus(card.status)) return ACTIVE_VOLUME
  return quarterOfDay(doneDayOf(card.status)) || quarterOfDay(today)
}

export interface VolumeGroup {
  /** 卷名：`active` 或 `2026Q3` 这样的季度名 */
  volume: string
  cards: TaskCard[]
}

export interface VolumeSplit {
  /** 活跃卷（board.md）的那些卡 */
  active: TaskCard[]
  /** 历史卷，按卷名升序（字典序对 `YYYYQn` 恰好等于时间序 —— 不用另写比较器） */
  volumes: VolumeGroup[]
}

/**
 * 把整本账拆成「活跃 + 若干历史卷」。
 *
 * **每张卡恰好落一卷**：活跃与历史的判据互斥且穷尽（`isTerminalStatus` 一句定），
 * 所以 `active.length + Σ volumes[].cards.length === cards.length` 恒成立 ——
 * 这条守恒是本模块唯一必须永远为真的等式，测试用往返锁钉住它（漏一张 = 那张卡从两份 md 里都消失）。
 */
export function splitCardsByVolume(cards: TaskCard[], today = ''): VolumeSplit {
  const active: TaskCard[] = []
  const byVolume = new Map<string, TaskCard[]>()
  for (const c of cards || []) {
    if (!c || !c.id) continue
    const v = volumeOfCard(c, today)
    if (v === ACTIVE_VOLUME) { active.push(c); continue }
    const vol = v || ACTIVE_VOLUME
    // 兜底：既终结又取不到季度（连 today 都没给）⇒ 留在活跃卷也不对、塞进无名卷也不对，
    // 归到一个显式的 `无日期` 卷，免得静默掉卡。
    const name = vol === ACTIVE_VOLUME ? '无日期' : vol
    const list = byVolume.get(name)
    if (list) list.push(c)
    else byVolume.set(name, [c])
  }
  return {
    active,
    volumes: [...byVolume.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map(([volume, list]) => ({ volume, cards: list })),
  }
}

/** 卷名 → 历史文件名。活跃卷没有历史文件（它就是 `board.md`），传它会得到空串。 */
export function historyFileName(volume: string): string {
  const v = String(volume || '').trim()
  if (!v || v === ACTIVE_VOLUME) return ''
  return `${HISTORY_FILE_PREFIX}${v}${HISTORY_FILE_SUFFIX}`
}

/** 历史文件里的卷名（`board-2026Q3.md` → `2026Q3`）；不认识的形状回空串（不是原样返回 —— 那会让目录里
 *  任何一张 md 都被当成历史卷读进来，包括人手写的东西）。 */
export function volumeOfHistoryFile(file: string): string {
  const base = String(file || '').split(/[\\/]/).pop() || ''
  const m = base.match(/^board-(.+)\.md$/)
  if (!m) return ''
  // 只认 `YYYYQn` 与「无日期」两种卷名：别的形状不进账，避免把任意文件当卷读。
  const v = m[1]
  return /^20\d{2}Q[1-4]$/.test(v) || v === '无日期' ? v : ''
}
