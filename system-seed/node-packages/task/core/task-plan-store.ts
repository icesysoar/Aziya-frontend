/**
 * plan-store.ts — 会话级「计划模式」状态机 + 计划文件本体（对齐 Qoder CN 的 PlanStateManager，逐格核过那侧
 * runtime bundle）。计划模式**不是权限档**：权限枚举 {Default, AcceptEdits, Auto, DontAsk, Yolo} 里没有 plan
 * 这一格，SDK 侧映射是 `isActive ? "plan" : getPermissionMode()` —— 它是一格**工作状态**，与本仓 `approval.ts`
 * 的 `PlanModeState` 同一个决定。心脏是那条**机械闸** `redirectWritePath()`：`isPlanMode()` 且写入目标不在
 * memory 根内 ⇒ 路径被**改写**成 plans 目录下的同名文件（子代理按 agentId 各占一份），即 Write/Edit 在此状态
 * 下只可能落 plans —— 是改写不是拦下报错（拦了连计划都写不出来）。落点跟随隐私根 `PLANS_DIR`（个人数据不入库）；
 * slug 只在进程内缓存、持久化靠路径本身（resume 走 `restoreSlugFromPath()`，**不另存状态 JSON**）；`node:fs`
 * 一律**同步**（同 goal-store / task-store）：异步化会让「这一回合在不在计划模式」变成两次 await 之间的竞态。
 */

import fs from 'node:fs'
import path from 'node:path'
import {
  AGENT_HOME_ROOT,
  GLOBAL_KB_ROOT,
  LEGACY_MEMORY_ROOT,
  MEMORY_STATE_ROOT,
  PLANS_DIR,
  requireAgentRoots,
} from '../../agent/core/agent-state-root.ts'
export { PLANS_DIR }

/** 落这一张卡的工具名（`enter_plan_mode` 与 `exit_plan_mode` 的对内名字，唯一真相源在 approval.ts） */
const SUBAGENT_SEP = '-agent-'

/* ─── slug 词表（bundle `jXi()` @25200256 的三张平行表，同下标取词）──────────── */

/** 形容词表（那边 79 张：amber…wistful） */
export const PLAN_SLUG_ADJECTIVES: readonly string[] = [
  'amber', 'ancient', 'arid', 'azure', 'bold', 'brisk', 'bright', 'broad', 'calm', 'candid',
  'clear', 'cool', 'coral', 'crimson', 'curly', 'dashing', 'deep', 'dense', 'direct', 'distant',
  'dusky', 'early', 'even', 'faint', 'famed', 'final', 'fluent', 'fond', 'free', 'fresh',
  'frosty', 'full', 'gentle', 'gilded', 'gleaming', 'global', 'golden', 'gray', 'green', 'gruff',
  'hollow', 'humble', 'idle', 'icy', 'inner', 'keen', 'kind', 'lambent', 'latent', 'lively',
  'liquid', 'lofty', 'long', 'luminous', 'mild', 'misty', 'modest', 'mossy', 'moving', 'nimble',
  'noble', 'northern', 'obscure', 'ocean', 'open', 'pale', 'patient', 'pastoral', 'placid', 'plain',
  'quaint', 'quick', 'quiet', 'rapid', 'rare', 'tidal', 'trim', 'true', 'wistful',
]

/** 地形名词表（那边 76 张：alcove…wood） */
export const PLAN_SLUG_TERRAIN: readonly string[] = [
  'alcove', 'arroyo', 'atoll', 'basin', 'bay', 'bayou', 'beach', 'bluff', 'bog', 'butte',
  'canyon', 'cape', 'cave', 'cliff', 'coast', 'crag', 'crest', 'dale', 'delta', 'downs',
  'dune', 'fen', 'field', 'forest', 'glade', 'glen', 'gulf', 'gully', 'harbor', 'headland',
  'heath', 'hill', 'hollow', 'inlet', 'islet', 'knoll', 'lake', 'lava', 'marsh', 'meadow',
  'mesa', 'mill', 'mire', 'moor', 'mount', 'notch', 'oasis', 'peak', 'plain', 'plateau',
  'point', 'prairie', 'quarry', 'ravine', 'reef', 'ridge', 'river', 'rock', 'sage', 'salt',
  'shoal', 'slope', 'spring', 'stone', 'swale', 'talus', 'tarn', 'thicket', 'trail',
  'tundra', 'vale', 'valley', 'wash', 'water', 'wetland', 'wood',
]

/** 动物表（那边 99 张：asp…wren） */
export const PLAN_SLUG_FAUNA: readonly string[] = [
  'asp', 'bat', 'badger', 'bear', 'bee', 'bison', 'boar', 'brambling', 'buck', 'buffalo',
  'bull', 'bunting', 'cat', 'chub', 'clam', 'cod', 'crane', 'crow', 'cricket', 'cub',
  'deer', 'dingo', 'dog', 'dove', 'drake', 'duck', 'eagle', 'egret', 'elk', 'falcon',
  'ferret', 'finch', 'fish', 'fox', 'frog', 'gannet', 'gecko', 'goat', 'goose', 'grouse',
  'hare', 'hawk', 'heron', 'hind', 'ibis', 'jackal', 'jay', 'kestrel', 'koala', 'leech',
  'lemming', 'lemur', 'leopard', 'lion', 'lizard', 'lynx', 'magpie', 'mare', 'minnow', 'mole',
  'moorhen', 'mouse', 'newt', 'nuthatch', 'ocelot', 'octopus', 'oriole', 'osprey', 'otter', 'owl',
  'ox', 'panda', 'parrot', 'pike', 'quail', 'quokka', 'rabbit', 'raccoon', 'raven', 'robin',
  'shark', 'sheep', 'shrew', 'skink', 'snail', 'spider', 'stork', 'swan', 'tern', 'tiger',
  'toad', 'trout', 'turtle', 'viper', 'vole', 'weasel', 'whale', 'wolf', 'wren',
]

/** 随机源注入口（单测要能拿到确定 slug；生产走 Math.random，两边同一份算法） */
export type SlugRandom = () => number

/** 三张表必须**同下标可用**：取最短那张做上界，别拿最长那张（越界就是 undefined 拼进文件名） */
function slugIndexFrom(rand: SlugRandom): number {
  const n = Math.min(PLAN_SLUG_ADJECTIVES.length, PLAN_SLUG_TERRAIN.length, PLAN_SLUG_FAUNA.length)
  const r = Math.max(0, Math.min(0.999999, Number(rand()) || 0))
  return Math.floor(r * n)
}

/**
 * 一个新 slug（bundle `jXi()`）。
 * ⚠ 三张表用**同一个下标** —— 那边就是这么写的（`${ADJ[m]}-${TERRAIN[m]}-${FAUNA[m]}`）。
 *   各取各的下标在结果上看不出区别（都是三段词），但那是另一份生成器：词表一旦被按语义整理过，
 *   三处独立取数会撞出「asp-asp-asp」这种不在原表里的组合。照原样实现，不"顺手改好"。
 */
export function newPlanSlug(rand: SlugRandom = Math.random): string {
  const m = slugIndexFrom(rand)
  return `${PLAN_SLUG_ADJECTIVES[m]}-${PLAN_SLUG_TERRAIN[m]}-${PLAN_SLUG_FAUNA[m]}`
}

/** `resolveUniqueSlug` 默认尝试次数（bundle 里是 10） */
const SLUG_ATTEMPTS = 10

/**
 * 拿一个**盘上还不存在**的 slug：最多试 `attempts` 次，每次现取一个随机 slug，
 * 只要 `dir/<slug>.md` 不存在就收手。十个全撞 ⇒ 点名一句并复用最后一个。
 *
 * 为什么撞了不报错：撞车说的是「这个词已经被别人起过名」，不是「这个会话不该有计划」。
 * 报错会让 EnterPlanMode 在词表被用满的那天彻底不可用；静默换名则是把两份计划悄悄并成一份。
 * 所以这里既换（继续做事）也出声（人看得见）。
 */
export function resolveUniqueSlug(
  dir: string = PLANS_DIR,
  ctx: { rand?: SlugRandom; attempts?: number; warn?: (msg: string) => void } = {},
): string {
  const rand = ctx.rand ?? Math.random
  const attempts = Math.max(1, Math.floor(Number(ctx.attempts) || SLUG_ATTEMPTS))
  let last = ''
  for (let i = 0; i < attempts; i++) {
    last = newPlanSlug(rand)
    if (!fs.existsSync(path.join(dir, `${last}.md`))) return last
  }
  (ctx.warn ?? ((m: string) => console.warn(m)))(
    `[plan-store] ${attempts} 个随机 slug 全部撞上已有计划文件，沿用最后一个 "${last}" —— 这次写入会覆盖同名计划`,
  )
  return last
}

/* ─── 路径与「memory 根」例外 ─────────────────────────────────────────────── */

/**
 * 计划文件路径（bundle 同名的 `getPlanFilePath`）。
 * 纯函数：`join(dir, slug + (agentId ? "-agent-"+agentId : "") + ".md")` —— 子代理各占一份，
 * 否则主代理和它派出去的两个孩子写同一篇计划，最后写完的那份盖掉前面全部。
 */
export function getPlanFilePath(dir: string, slug: string, agentId?: string): string {
  const s = String(slug || 'plan').replace(/[^A-Za-z0-9._-]/g, '_')
  const id = agentId ? String(agentId).replace(/[^A-Za-z0-9._-]/g, '_') : ''
  return path.join(dir, `${s}${id ? `${SUBAGENT_SEP}${id}` : ''}.md`)
}

/**
 * 「memory 根」例外（bundle 那条 `isUnderMemoryRoot(target) ⇒ 不改写`）。
 * 为什么留这一条：计划模式管的是**动手改项目**，而助手往自己的记忆/知识/流水里记东西是
 * 另一类动作 —— 它在计划阶段也在做（"这件事我记得"）。把这一族一起改写进 plans 目录，
 * 等于让计划模式毁掉助手的记事本，而那本子上写的本来就不是要改的代码。
 * ⚠ 名单刻意**不含 PRIVATE_ROOT 本身**（PLANS_DIR 就在它下面，列进去等于把例外扩成整根）。
 */
export function memoryRoots(): readonly string[] {
  requireAgentRoots()
  return [MEMORY_STATE_ROOT, GLOBAL_KB_ROOT, AGENT_HOME_ROOT, LEGACY_MEMORY_ROOT]
}

/**
 * target 是否落在 root 之内。**用 `path.relative` 判，不用 `startsWith`**
 * （runtime-data 头注那条：Windows 下 `startsWith('/data')` 恒失效）。
 */
export function isUnderRoot(target: string, root: string): boolean {
  // ⚠ 空 root 一律不算「包含」。落点是注册制的（`agent-state-root.ts`：没注册 = 空串），
  // 而 `path.resolve('')` 等于 **进程当前目录** —— 不挡的话 `isUnderRoot(x, '')` 对仓库里
  // 任何一条路径都回 true，等于把 read/write 的沙箱闸整块取消（2026-10-11 实测：
  // tool-perms 那条「越界读必须拒绝」因此变绿不起来，而它拒绝的理由变成了「文件不存在」）。
  if (!root || !String(root).trim()) return false
  const rel = path.relative(path.resolve(root), path.resolve(target))
  return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel))
}

/** 落在任一 memory 根内 ⇒ 写它不算「动手改项目」 */
export function isUnderMemoryRoot(target: string, roots: readonly string[] = memoryRoots()): boolean {
  return roots.some(r => isUnderRoot(target, r))
}

export interface PlanPathRedirect {
  /** 改写后的落点（不改写时 = 原路径） */
  path: string
  /** 真被改写了吗（调用方据此在结果里说明，别悄悄换地方） */
  redirected: boolean
  /** 为什么没改写：本来就在 plans 目录 / 是 memory 根内的记事本 */
  via?: 'already-in-plans' | 'memory-root'
}

/**
 * ★ 写路径重写器（bundle `BJe` @24463300 的等价物，纯函数）。
 *
 * 规则只有一条：**在计划模式里，除 plans 目录与 memory 根之外没有任何可写的地方。**
 * 不改写、也不报错 —— 报错就是那条黑名单的旧做法，它会让模型写不出计划本身
 * （计划文件也是一次 write，那是这个状态唯一许可的动作）。
 */
export function redirectWritePath(
  target: string,
  opts: { plansDir?: string; memoryRoots?: readonly string[] } = {},
): PlanPathRedirect {
  const dir = opts.plansDir ?? PLANS_DIR
  const abs = path.resolve(target)
  if (isUnderRoot(abs, dir)) return { path: abs, redirected: false, via: 'already-in-plans' }
  if (isUnderMemoryRoot(abs, opts.memoryRoots ?? memoryRoots())) return { path: abs, redirected: false, via: 'memory-root' }
  // basename 为空（传进来的是个目录路径）⇒ 给一个不会读成「写到了目录」的名字
  const base = path.basename(abs) || 'plan.md'
  return { path: path.join(dir, base), redirected: true }
}

/* ─── 状态机 ─────────────────────────────────────────────────────────────── */

/**
 * 这一态是谁起的（参照物那份 composer 草稿里就有 `planModeSource`，另有 `userInitiatedPlanMode`
 * 随每次发送上报 @69159380）。记它不是装饰：「人自己按下的」与「助手请求、人批了的」
 * 在界面上必须是两句话，而拦写那条规矩两边一样。
 */
export type PlanModeSource = 'user' | 'agent'

/**
 * 人对一份计划的答案（参照物那一屏上的状态徽标就吃这一格：`specArtifact.statuses`
 * 给的是 pending / approved 两档说法，`feedback` 给的是"请求修改"时人写的那句话）。
 * 刻意**没有**第三档：参照物那个 `accepted` 在盘上找不到它和 `approved` 的判据差，
 * 造一档说不出差别的状态就是假读数（§1.6）。
 */
export interface PlanDecision {
  outcome: 'approved' | 'changes-requested'
  /** 「请求修改」时人写的那一句（`approved` 也允许带，界面上原样摆出来） */
  note: string
  at: number
}

export interface PlanEnterOptions {
  agentId?: string
  /** 访谈档：true ⇒ 提醒文本多一段「先把问题问清楚再写计划」（plan-reminders.ts 真读这一格） */
  interviewPhase?: boolean
  /** 已有计划文件时复用它而不是重新随机（会话恢复 / 同一件事的第二轮） */
  reuseSlug?: string
  /** 这一态是谁起的；不写按 'agent'（循环里那条口就是模型请求、人已批过之后才走到 enter） */
  source?: PlanModeSource
  /**
   * 为什么要先进入计划模式（bundle `PLAN_MODE_PARAM_REASON` @2516409）。
   * 这一格必须真有人读：`enter_plan_mode` 对外就声明了 `reason`，存了没人读就是假控件，
   * 而那条参数是**给人看的**——批准弹窗那句 reason 用的正是它。
   */
  reason?: string
  rand?: SlugRandom
}

export interface PlanModeSnapshot {
  isActive: boolean
  /** 这一态是谁起的；不在这一态时为 null（参照物的 planModeSource 同一口径） */
  source: PlanModeSource | null
  /** 这一份计划人答过没有（`null` = 还没答过 ⇒ 界面上是「待批准」） */
  decision: PlanDecision | null
  hasExitedPlanModeInSession: boolean
  needsPlanModeExitAttachment: boolean
  reentryPending: boolean
  turnsSincePlanExit: number
  interviewPhase: boolean
  slug: string
  planFilePath: string
  planExists: boolean
  isSubAgent: boolean
}

/**
 * 一个会话的计划模式状态（bundle `lct` 的按会话切分版：本仓的 manager 都按 sessionId 一份，
 * 见 agent-state.ts 那张表 —— 全局单例会让 A 会话的计划模式冻住 B 会话的工具）。
 */
export class PlanStateManager {
  private _isActive = false
  /** 这一态是谁起的（'user' = 人在输入栏那枚胶囊上按的；'agent' = 助手请求、人批过的） */
  private _source: PlanModeSource | null = null
  /** 本会话**曾经**退出过计划模式（= 人已批准过一次）。再进来就是「重入」，措辞不同 */
  private _hasExitedPlanModeInSession = false
  /** 欠一条 plan_mode_exit 附属件（下一次 tick 兑现并清掉，不重复挂） */
  private _needsPlanModeExitAttachment = false
  /** 刚 enter、还没挂过 reentry 提醒 */
  private _reentryPending = false
  private _interviewPhaseEnabled = false
  /** `enter_plan_mode` 带进来的那一句「为什么要先规划」（批准弹窗读它；exit 时清掉） */
  private _enterReason = ''
  get enterReason(): string { return this._enterReason }
  /** 退出之后过了几个回合（verify_plan_reminder 的节奏靠它） */
  private _turnsSincePlanExit = 0
  /** 计划模式内过了几个回合（进入后的第一回合总要给一次全文，之后走 5 的节奏） */
  private _planTurn = 0
  /** 每回合挂附属件的计数（决定 full / sparse，见 plan-reminders.ts 的常数） */
  private _attachmentCount = 0
  /** 刚 enter：下一次 tick 给全文，不等节奏（模型此刻最需要规矩） */
  private _firstPlanTurnPending = false
  /**
   * 人对**这一份**计划答过没有、怎么答的（界面那一屏上那枚徽标的唯一来源）。
   * `null` = 还没人答过 ⇒ 界面上说「待批准」，不是「已批准」也不是空。
   * 为什么存在引擎侧而不是界面侧：那一屏在参照物里是**产物面**（换标签页、重开窗口都还在），
   * 把答案只留在组件的 ref 里，切一次页就把它读成"没人答过"。
   */
  private _decision: PlanDecision | null = null
  /** bundle 的 `slugCache: Map<sessionId|agentKey, slug>` —— 键里带 agentId，孩子在各自那一格下 */
  private readonly slugCache = new Map<string, string>()

  readonly sessionId: string

  /** ⚠ 不用构造参数属性（`constructor(private readonly x)`）：Node 的 strip-only TS 模式不支持，
   *  而本仓的 ts 直接被 node 载入（`npm run mock` / 冒烟脚本都走这条路）。显式写这一格才跑得动。 */
  constructor(sessionId: string) { this.sessionId = safeKey(sessionId) }

  private cacheKey(agentId?: string): string {
    return `${this.sessionId}|${agentId ? safeKey(agentId) : ''}`
  }

  /**
   * 这个会话（或这个子代理那一格）的 slug：**首次调用才现取**，之后一直复用。
   * 每轮重新随机就是同一个会话写出十份计划文件，而模型（和人）都找不到该读哪一篇。
   */
  slug(agentId?: string): string {
    const key = this.cacheKey(agentId)
    const hit = this.slugCache.get(key)
    if (hit) return hit
    const next = resolveUniqueSlug(PLANS_DIR)
    this.slugCache.set(key, next)
    return next
  }

  /** 直接指定 slug（会话恢复：从 EnterPlanMode 那份 payload 里认回来的） */
  setSlug(slug: string, agentId?: string): string {
    const s = String(slug || '').trim()
    if (!s) return this.slug(agentId)
    this.slugCache.set(this.cacheKey(agentId), s)
    return s
  }

  /**
   * 从计划文件路径反解 slug 并灌进缓存 —— **这就是 slug 熬过会话恢复的那条路**
   * （bundle 侧同样是靠 EnterPlanMode 的 result payload = 路径本身，而不是重新随机）。
   */
  restoreSlugFromPath(filePath: string, agentId?: string): string | null {
    const base = path.basename(String(filePath || ''))
    if (!base.endsWith('.md')) return null
    const stem = base.slice(0, -3)
    const at = stem.indexOf(SUBAGENT_SEP)
    const slug = at >= 0 ? stem.slice(0, at) : stem
    if (!slug) return null
    // 路径里那一段 `-agent-<id>` 是**事实**，比调用方给的 agentId 可信（同一件事两个来源时认路径）
    const idFromPath = at >= 0 ? stem.slice(at + SUBAGENT_SEP.length) : ''
    this.slugCache.set(this.cacheKey(idFromPath || agentId), slug)
    return slug
  }

  planFilePath(agentId?: string): string {
    return getPlanFilePath(PLANS_DIR, this.slug(agentId), agentId)
  }

  isActive(): boolean { return this._isActive }
  /** 这一态是谁起的；不在这一态时给 null（界面上那句「谁起的」只读这一格） */
  source(): PlanModeSource | null { return this._isActive ? this._source : null }

  /** 这一份计划人答过没有（`null` = 还没答过 ⇒ 界面上是「待批准」） */
  decision(): PlanDecision | null { return this._decision }

  /**
   * 记下人给这一份计划的答案。只由**批准那一颗**与**请求修改那一颗**调用，
   * 界面不自己算 —— 它写一次引擎，再回读，读到的就是答案（与目标那一族同一条口径）。
   */
  recordDecision(d: PlanDecision): PlanDecision | null {
    this._decision = {
      outcome: d.outcome === 'approved' ? 'approved' : 'changes-requested',
      note: String(d.note || '').trim(),
      at: Number.isFinite(d.at) ? d.at : Date.now(),
    }
    return this._decision
  }
  hasExitedInSession(): boolean { return this._hasExitedPlanModeInSession }
  interviewPhaseEnabled(): boolean { return this._interviewPhaseEnabled }
  turnsSincePlanExit(): number { return this._turnsSincePlanExit }

  /**
   * 进入计划模式（bundle `enter()`：置 active + 置 reentry）。
   * 顺带 mkdir plans 目录 —— 那边 `EnterPlanMode` 也做这件事，理由一样：不建目录的话，
   * 模型第一次写计划文件会撞到 ENOENT，而它没法区分「目录不存在」和「这条路径被禁」。
   */
  enter(opts: PlanEnterOptions = {}): { path: string; slug: string; alreadyActive: boolean } {
    if (this._isActive) return { path: this.planFilePath(opts.agentId), slug: this.slug(opts.agentId), alreadyActive: true }
    this._isActive = true
    // 新一次进入 = 新的一页 ⇒ 上一份的答案不许跟着漂过来（界面上那枚徽标说的是**这一份**）
    this._decision = null
    // 已经在里面的那次 enter **不改这一格**：重入不改变「这一态最初是谁起的」
    this._source = opts.source === 'user' ? 'user' : 'agent'
    this._enterReason = String(opts.reason || '').trim()
    this._reentryPending = this._hasExitedPlanModeInSession
    this._interviewPhaseEnabled = opts.interviewPhase === true
    this._planTurn = 0
    this._firstPlanTurnPending = true
    if (opts.reuseSlug) this.setSlug(opts.reuseSlug, opts.agentId)
    ensurePlansDir()
    return { path: this.planFilePath(opts.agentId), slug: this.slug(opts.agentId), alreadyActive: false }
  }

  /**
   * 退出计划模式（bundle `exit()`：清 active、置 exit 标记、把回合计数归零）。
   * `needsExitAttachment` 与 `hasExited` 分开是两个事实：前者是「欠一条提醒」，后者是「这个人
   * 已经批过一次了」—— 提醒兑现掉就没了，批准过这件事不会因为提醒发完就作废。
   */
  exit(opts: { agentId?: string } = {}): { path: string; planExists: boolean } {
    this._isActive = false
    this._source = null
    this._hasExitedPlanModeInSession = true
    this._needsPlanModeExitAttachment = true
    this._turnsSincePlanExit = 0
    this._reentryPending = false
    const p = this.planFilePath(opts.agentId)
    return { path: p, planExists: fs.existsSync(p) }
  }

  /** 兑现欠着的 exit 附属件（取一次就清，别每轮都挂同一条） */
  takeExitAttachment(opts: { agentId?: string } = {}): { planFilePath: string; planExists: boolean } | null {
    if (!this._needsPlanModeExitAttachment) return null
    this._needsPlanModeExitAttachment = false
    const p = this.planFilePath(opts.agentId)
    return { planFilePath: p, planExists: fs.existsSync(p) }
  }

  /** 兑现 reentry 附属件（同上，一次性） */
  takeReentryAttachment(opts: { agentId?: string } = {}): { planFilePath: string; planExists: boolean } | null {
    if (!this._reentryPending) return null
    this._reentryPending = false
    const p = this.planFilePath(opts.agentId)
    return { planFilePath: p, planExists: fs.existsSync(p) }
  }

  /** 退出状态还在不在（界面与读数用；exit 标记不因提醒兑现而失效） */
  needsPlanModeExitAttachment(): boolean { return this._needsPlanModeExitAttachment }
  reentryPending(): boolean { return this._reentryPending }

  /**
   * **一次回合的记账**（回合计数器只在这儿推进，别处不得自己数）。
   *
   * 三个读数一次给全，因为附属件节奏（5 / 5 / 10）是一件事的三个面：
   *  - `planTurn`：计划模式内第几回合（0 = 这一回合开始前不在计划模式）—— 决定 plan_mode 挂不挂；
   *  - `turnsSincePlanExit`：离开计划模式之后第几回合 —— 决定 verify_plan_reminder 挂不挂；
   *  - `attachmentCount`：已经挂过几次 plan_mode 附属件 —— 决定这一次是全文还是摘要。
   * ⚠ 调用必须**每回合恰好一次**：两次调用之间没有任何东西能察觉自己数重了，
   *   而节奏一错就变成「提醒要么不来、要么每回合都来」—— 正是这套常数要治的那两种病。
   */
  tickTurn(): { planTurn: number; turnsSincePlanExit: number; attachmentCount: number } {
    if (this._isActive) {
      this._planTurn += 1
    } else {
      this._planTurn = 0
      if (this._hasExitedPlanModeInSession) this._turnsSincePlanExit += 1
    }
    return {
      planTurn: this._planTurn,
      turnsSincePlanExit: this._turnsSincePlanExit,
      attachmentCount: this._attachmentCount,
    }
  }

  /** 兑现「进入计划模式后的第一次全文提醒」这一格（给过就清，第二次起走节奏） */
  takeFirstPlanTurnFlag(): boolean {
    if (!this._firstPlanTurnPending) return false
    this._firstPlanTurnPending = false
    return true
  }

  /**
   * 推进附属件计数并返回它（**只在真要挂一条附属件时**调用 —— 挂而不数与数而不挂都会让
   * 「每 5 次里那一次给全文」悄悄错开，而这类偏移从不报错，只会让措辞看着不对）。
   */
  nextAttachmentCount(): number {
    this._attachmentCount += 1
    return this._attachmentCount
  }

  readPlan(agentId?: string): string | null {
    return readPlanFile(this.planFilePath(agentId))
  }

  writePlan(content: string, agentId?: string): string {
    return writePlanFile(this.planFilePath(agentId), content)
  }

  snapshot(opts: { agentId?: string } = {}): PlanModeSnapshot {
    const p = this.planFilePath(opts.agentId)
    return {
      isActive: this._isActive,
      source: this._isActive ? this._source : null,
      decision: this._decision,
      hasExitedPlanModeInSession: this._hasExitedPlanModeInSession,
      needsPlanModeExitAttachment: this._needsPlanModeExitAttachment,
      reentryPending: this._reentryPending,
      turnsSincePlanExit: this._turnsSincePlanExit,
      interviewPhase: this._interviewPhaseEnabled,
      slug: this.slug(opts.agentId),
      planFilePath: p,
      planExists: fs.existsSync(p),
      isSubAgent: !!opts.agentId,
    }
  }
}

/* ─── 文件本体（同步 I/O；plan 文件就是那篇 markdown，**它是真相源**）────────── */

/** 会话 id / agentId 会当文件名用 —— 清洗而不是猜（与 goal-store.ts 同一条正则） */
function safeKey(value: string | undefined): string {
  return String(value || 'default').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120)
}

function ensurePlansDir(dir: string = PLANS_DIR): string {
  try {
    fs.mkdirSync(dir, { recursive: true })
  } catch (e) {
    // EEXIST/EROFS 之外是真坏了：这里不抛（真正写计划那一步会带路径报得更准），
    // 但必须留一行 —— 否则「目录没建出来」要等到写失败才看得见，中间那段没人知道。
    const code = (e as { code?: string } | undefined)?.code
    if (code && code !== 'EEXIST' && code !== 'EROFS') console.warn(`[plans] 建目录失败（${code}），写计划时会再报一次：`, dir)
  }
  return dir
}

export function readPlanFile(filePath: string): string | null {
  try { return fs.readFileSync(filePath, 'utf8') } catch { return null }
}

/**
 * 原子写（tmp + rename，与 goal-store.ts 的 `atomicWriteJson` 同一条理由）：
 * 计划文件会被界面「文档阅读」那一屏和模型自己同时读，半截正文会让下一次读到一个
 * 只有标题的计划 —— 而那正好是「模型以为自己写过了」的那一刻。
 */
function writePlanFile(filePath: string, content: string): string {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, String(content ?? ''), 'utf8')
  fs.renameSync(tmp, filePath)
  return filePath
}

/** 计划文件的标题 = 第一行 `# …`（界面与那侧「从计划正文前 1000 字起会话标题」同一份读法） */
export function planTitle(content: string | null | undefined): string {
  const first = String(content || '').replace(/^\s+/, '').split(/\r?\n/)[0] || ''
  return first.replace(/^#\s*/, '').trim()
}

/* ─── 按会话的 manager 注册表（同 agent-state.ts：一张表，别每轮 new）───────── */

const planManagers = new Map<string, PlanStateManager>()

/**
 * 取这个会话的 PlanStateManager。**只 ADD 在两侧**：agent-state.ts 也 re-export 它，
 * 而工具侧（fs-tools 的重写闸）在 Node 冷路径里也要拿同一份 —— 两处各 new 就是
 * 「这一轮在不在计划模式」有两个答案（内存态那份与盘上那份都不至于这样漂，这一格会）。
 */
export function getPlanManager(sessionId?: string): PlanStateManager {
  const key = safeKey(sessionId)
  let m = planManagers.get(key)
  if (!m) { m = new PlanStateManager(key); planManagers.set(key, m) }
  return m
}

/* ─── 薄封装（bundle 的 `enter(sessionId)` / `exit(sessionId)`，名字加了前缀：
 *      裸 `enter` / `exit` 作为具名导出会读成「进程要退了」，那是另一种贵的高估）──── */

export function enterPlanMode(
  sessionId?: string,
  opts: PlanEnterOptions = {},
): { path: string; slug: string; alreadyActive: boolean } {
  return getPlanManager(sessionId).enter(opts)
}

export function exitPlanMode(sessionId?: string, opts: { agentId?: string } = {}): { path: string; planExists: boolean } {
  return getPlanManager(sessionId).exit(opts)
}

export function isPlanModeActive(sessionId?: string): boolean {
  return getPlanManager(sessionId).isActive()
}

export function planFilePath(sessionId?: string, agentId?: string): string {
  return getPlanManager(sessionId).planFilePath(agentId)
}

export function readPlan(sessionId?: string, agentId?: string): string | null {
  return getPlanManager(sessionId).readPlan(agentId)
}

export function writePlan(content: string, sessionId?: string, agentId?: string): string {
  return getPlanManager(sessionId).writePlan(content, agentId)
}
