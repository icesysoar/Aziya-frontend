/**
 * types/novel.ts — 小说域（MS-12 nv.*）共享数据形状
 * ============================================================================
 * 一处定义、两端消费：后端 `mock/novel-store.ts` 按此落盘，前端 `lib/novels.ts`
 * 与五个 `node-packages/nv-*` 包按此读写。端口类型名（NovelPlan/…）见
 * `workflow-engine/port-types.ts`，本文件只放载荷形状。
 * 落盘真相源 = `data/novels/books/<id>/`（宪法 §1.5 / §2.3），结构：
 *   book.json      书名 + 卷纲 + 文风引用
 *   state.json     NovelState（四不变量）
 *   pipeline.json  NovelPipeline（当前管道态，崩溃恢复用）
 *   bible/*.md     设定卡（frontmatter: title/tags/chars/places + body）
 *   chapters/ch-N/ plan.md / draft.md / report.json / final.md
 * ============================================================================
 */

/** 伏笔台账条目：埋设章 → 预计回收章，超期未收即醒目 */
export interface NvHook {
  id: string
  plantedAt: number
  reapBy: number
  status: 'open' | 'reaped' | 'expired'
  desc: string
}

export interface NvCharState {
  name: string
  location?: string
  knows?: string[]
  goal?: string
}

/** STATE 四不变量（MS-12 §4.3）：缺一不可，memory 节点每章必须全量更新 */
export interface NovelState {
  version: number
  chapter_now: number
  story_so_far: string
  open_hooks: NvHook[]
  chars_state: Record<string, NvCharState>
}

/** 卷纲单行解析结果（「第N章|标题|本章目标|场景1；场景2」） */
export interface NvOutlineRow {
  chapter: number
  title: string
  goal: string
  scenes: string[]
}

/** 书级大纲·卷内章条目（书级大纲拆章的最小单元） */
export interface VolumeChapter {
  chapter: number
  title: string
  goal: string
}

/** 书级大纲·卷（卡 → 大纲 → 章节 的中间层：一卷 = 主线摘要 + 拆章表） */
export interface VolumePlan {
  index: number
  title: string
  summary: string
  chapters: VolumeChapter[]
}

/** 书级大纲（落盘 books/<id>/outline.json）：按设定卡生成，章纲引擎优先从其拆章表取本章目标 */
export interface BookOutline {
  premise: string
  volumes: VolumePlan[]
  /** 生成溯源（模型名 / hand=手编） */
  source?: string
  updatedAt?: string
}

export interface NvScene {
  index: number
  title: string
  target: string
  characters: string[]
  location: string
  pacing: '铺垫' | '推进' | '高潮' | '收束'
  plantHooks: string[]
  reapHooks: string[]
}

/** NovelPlan：本章细纲 */
export interface ChapterPlan {
  chapter: number
  title: string
  goal: string
  scenes: NvScene[]
  advance: string
  newHooks: string[]
  reapHooks: string[]
  /** 细纲来源：llm=模型按卷纲+STATE+bible 细化；structural=纯卷纲解析保底 */
  plan_source?: 'llm' | 'structural'
  /** 实际使用的模型名（plan_source=llm 时溯源） */
  model?: string
  /** plan_source=structural 时的降级原因（LLM 不可达/JSON 不合规），Board 如实展示 */
  fallback_reason?: string
  /** 到期/超期伏笔说明（Board 醒目） */
  due?: string[]
  overdue?: string[]
  /** 显式失败信息（卷纲缺失等）——禁伪装成功 */
  error?: string
}

export interface DraftSceneBlock {
  index: number
  title: string
  wordCount: number
  body: string
  target: string
  characters: string[]
  location: string
  /** 本场景注入的 bible 卡标题（证据链，供分诊看板溯源） */
  bibleRefs: string[]
}

/** NovelDraft：整章正文（逐场景，不整章一把梭） */
export interface NovelDraftDoc {
  chapter: number
  title: string
  scenes: DraftSceneBlock[]
  fullText: string
  style: string
  bibleRefs: string[]
  /** 生成本轮实际用了哪个模型（诚实上报，降级/失败时供 Board 说明） */
  model?: string
  error?: string
}

export type NvVerdict = 'pass' | 'needs_revision' | 'uncertain'

export interface ContinuityViolation {
  id: string
  category: string
  severity: 'hard' | 'warn'
  quote: string
  expected: string
  /** 证据链：引用了哪张 bible 卡 / 哪条伏笔 */
  evidence: string[]
  layer: 1 | 2 | 3
}

/** NovelReport：一致性门三态分诊报告 */
export interface ContinuityReport {
  chapter: number
  verdict: NvVerdict
  violations: ContinuityViolation[]
  round: number
  maxRounds: number
  /** 熔断已触发（同章连续超轮次） */
  triaged: boolean
  checker?: string
  /** 提示项（不判违规、不进泳道，只让人看见）：如设定卡为空、出场人物未建档、送审被截断 */
  notes?: string[]
  error?: string
}

/** 修订环产物：冻结通过场景，只重写违规场景 */
export interface RevisionOutput {
  revised: NovelDraftDoc
  /** 冻结（未动）场景标题 */
  frozen: string[]
  /** 重写场景标题 */
  rewritten: string[]
  round: number
  /** 轮次超限 → 进存疑泳道 */
  triaged: boolean
  error?: string
}

/** 前情结算产物：STATE⁺¹ + 台账增删明细 */
export interface MemoryOutput {
  state: NovelState
  delta: {
    summaryAdded: string
    reaped: string[]
    planted: string[]
    charsUpdated: string[]
    overdueWarn: string[]
  }
  /** 降级说明（模型结算失败回落结构摘要时如实记录） */
  note?: string
  error?: string
}

/** 设定卡（bible/*.md 与 styles/*.md 共用 kb 文档解析器） */
export interface BibleCard {
  title: string
  tags: string[]
  chars?: string[]
  places?: string[]
  body: string
  filename?: string
}

/** 文风模板（data/novels/styles/<id>.md） */
export interface StyleTemplate {
  id: string
  name: string
  pov: string
  tone: string
  rhythm: string
  sample: string
}

/** 管道态：五 Board 共享的单例（落盘 pipeline.json，刷新后四态重连） */
export interface NovelPipeline {
  state: NovelState | null
  plan: ChapterPlan | null
  draft: NovelDraftDoc | null
  report: ContinuityReport | null
  revised: NovelDraftDoc | null
  final: NovelDraftDoc | null
  memory: MemoryOutput | null
  cruising: boolean
  stopped: string | null
  log: string[]
  updatedAt?: string
}

/** 一书一家的书本档案 */
export interface NovelBook {
  id: string
  title: string
  /** 卷纲原文（「第N章|标题|目标|场景…」行式） */
  outline: string
  /** 引用的文风模板 id（空 = 不带文风段） */
  style: string
  createdAt?: string
  updatedAt?: string
}

export const NV_PIPELINE_EVENT = 'alpha-novel-pipeline-changed'

export function createDefaultNovelState(): NovelState {
  return { version: 0, chapter_now: 1, story_so_far: '', open_hooks: [], chars_state: {} }
}

export function createEmptyPipeline(): NovelPipeline {
  return {
    state: null, plan: null, draft: null, report: null,
    revised: null, final: null, memory: null,
    cruising: false, stopped: null, log: [],
  }
}

/** 到期伏笔（reapBy <= chapter_now 且仍 open）——outline 必须安排回收 */
export function dueHooks(state: NovelState): NvHook[] {
  return state.open_hooks.filter((h) => h.status === 'open' && h.reapBy <= state.chapter_now)
}

/** 超期伏笔（reapBy < chapter_now）——强制醒目 */
export function overdueHooks(state: NovelState): NvHook[] {
  return state.open_hooks.filter((h) => h.status === 'open' && h.reapBy < state.chapter_now)
}
