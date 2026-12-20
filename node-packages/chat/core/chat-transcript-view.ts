/**
 * transcript-view.ts — 「工作步骤展示」这一族的唯一落点（对齐 DSH chat-settings 口径）
 * ============================================================================
 * 四档说的是"这一轮的过程让我看到多少"，`折叠时机`与`折叠后留哪些回复`是两条独立偏好。
 * 策略表只在这一处定义；渲染层（工具卡 / 对话板）读同一份 `presentation()` 与下面那几条
 * 纯判据，各自不判档 —— 在宿主里各写一份 if (mode === 'compact') 就是第二份判据（§0 硬规则 2）。
 * ⚠ 键必须登记进 USER_SYNC_KEYS（§2.4）：不落白名单的 localStorage 写 = 换机器就回到默认。
 */
import { computed, ref, watch } from 'vue'
import { USER_SYNC_KEYS, readHydratedUserSetting, pushUserSettingsKey } from '../../../src/core-user-settings.ts'

export const TRANSCRIPT_VIEW_MODES = ['compact', 'standard', 'detailed', 'verbose'] as const
export type TranscriptViewMode = (typeof TRANSCRIPT_VIEW_MODES)[number]

export const COLLAPSE_TIMINGS = ['completion', 'next-input'] as const
export type CollapseTiming = typeof COLLAPSE_TIMINGS[number]

export const FOLDED_REPLIES = ['all', 'final'] as const
export type FoldedReplies = typeof FOLDED_REPLIES[number]

export interface TranscriptViewPrefs {
  mode: TranscriptViewMode
  collapseTiming: CollapseTiming
  foldedReplies: FoldedReplies
}

/** 缺省取本仓今天的既有行为（详细 = 历史轮组头 + 完成即折叠 + 回复全留），不是猜对面的值 */
export const DEFAULT_TRANSCRIPT_VIEW_PREFS: TranscriptViewPrefs = {
  mode: 'detailed',
  collapseTiming: 'completion',
  foldedReplies: 'all',
}

/** 老存档读得到的两个旧值：只认不回写（界面不 offer 它们，新写一律落四档） */
const LEGACY_MODES: Record<string, TranscriptViewMode> = { normal: 'detailed', expanded: 'detailed' }

/** 认档：白名单外的（缺格 / 字符串 / null）一律退缺省，不猜 */
export function normalizeTranscriptViewPrefs(raw: unknown): TranscriptViewPrefs {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const out = { ...DEFAULT_TRANSCRIPT_VIEW_PREFS }
  const m = src.mode
  if (typeof m === 'string') {
    if ((TRANSCRIPT_VIEW_MODES as readonly string[]).includes(m)) out.mode = m as TranscriptViewMode
    else if (LEGACY_MODES[m]) out.mode = LEGACY_MODES[m]
  }
  const ct = src.collapseTiming
  if (typeof ct === 'string' && (COLLAPSE_TIMINGS as readonly string[]).includes(ct)) out.collapseTiming = ct as CollapseTiming
  const fr = src.foldedReplies
  if (typeof fr === 'string' && (FOLDED_REPLIES as readonly string[]).includes(fr)) out.foldedReplies = fr as FoldedReplies
  return out
}

/** 一档开了哪些渲染能力（结构判据，不写像素） */
export interface PresentationPolicy {
  mode: TranscriptViewMode
  collapseTiming: CollapseTiming
  foldedReplies: FoldedReplies
  /** 正常完成的这一轮，过程行收进整轮控制行后面 */
  foldCompletedTurns: boolean
  /** 组头：所有轮 / 只历史轮 / 不分组（平铺） */
  stepGrouping: 'collapsed' | 'history' | 'none'
  /** 运行中的组头与阶段芯片带不带"正在做什么"那一截详情 */
  liveProcessDetail: boolean
  /** 已完成的思考行在标题旁预览第一行 */
  settledReasoningPreview: boolean
}

const POLICIES: Readonly<Record<TranscriptViewMode, Omit<PresentationPolicy, 'collapseTiming' | 'foldedReplies'>>> = {
  compact: { mode: 'compact', foldCompletedTurns: true, stepGrouping: 'collapsed', liveProcessDetail: false, settledReasoningPreview: false },
  standard: { mode: 'standard', foldCompletedTurns: true, stepGrouping: 'collapsed', liveProcessDetail: true, settledReasoningPreview: true },
  detailed: { mode: 'detailed', foldCompletedTurns: true, stepGrouping: 'history', liveProcessDetail: true, settledReasoningPreview: true },
  verbose: { mode: 'verbose', foldCompletedTurns: false, stepGrouping: 'none', liveProcessDetail: false, settledReasoningPreview: true },
}

export function presentationPolicyFor(
  mode: TranscriptViewMode,
  collapseTiming: CollapseTiming = DEFAULT_TRANSCRIPT_VIEW_PREFS.collapseTiming,
  foldedReplies: FoldedReplies = DEFAULT_TRANSCRIPT_VIEW_PREFS.foldedReplies,
): PresentationPolicy {
  return { ...POLICIES[mode], collapseTiming, foldedReplies }
}

// ─── 渲染层消费的判据（只这一处；宿主只把现成状态位喂进来）─────────────────

/** 组头摆不摆（单件不摆是另一条既有锁，这里只管"这一档分不分组"） */
export function groupHeadAllowedFor(policy: PresentationPolicy): boolean {
  return policy.stepGrouping !== 'none'
}

/**
 * 组头开还是收：'collapsed' 一律收；'history' 只有已闭合的收（跑着的那块保持开，
 * 于是"这一档分不分组"与既有锁（运行中组头带详情）不冲突 —— 默认档就是今天的行为）。
 */
export function groupHeadOpenFor(policy: PresentationPolicy, settled: boolean): boolean {
  if (policy.stepGrouping === 'collapsed') return false
  if (policy.stepGrouping === 'history') return !settled
  return true
}

/** 行展开体默认开不开：完全展开恒开；其余听「默认展开工具调用」那一档 */
export function rowBodyOpenByDefaultFor(policy: PresentationPolicy, expandedPref: boolean): boolean {
  return policy.mode === 'verbose' || expandedPref
}

/**
 * 这一轮的过程收不收进「工作步骤」控制行（时机两条分支，缺一不折叠）。
 * `hasProcess` 是硬条件：没有可收的东西就不许关门 —— 否则界面上只剩一句"收起来了"却没有任何
 * 一格能点开（2026-11-19 实测：只有思考、没有工具调用的那一轮就是这么被关死的）。
 */
export function turnProcessFoldedFor(
  policy: PresentationPolicy,
  s: { completed: boolean; hasLaterUserInput: boolean; hasProcess: boolean },
): boolean {
  if (!policy.foldCompletedTurns || !s.completed || !s.hasProcess) return false
  return policy.collapseTiming === 'completion' ? true : s.hasLaterUserInput
}

/** 折叠后哪些助手回复仍可见：整轮收起来时，'final' 只留最后那句 */
export function replyVisibleInFold(policy: PresentationPolicy, folded: boolean): boolean {
  return !folded || policy.foldedReplies === 'all'
}

export const TRANSCRIPT_VIEW_LS_KEY = 'openaziya.chat.transcriptView' as const

function readStored(): unknown {
  const raw = readHydratedUserSetting(TRANSCRIPT_VIEW_LS_KEY)
    ?? (typeof localStorage !== 'undefined' ? localStorage.getItem(TRANSCRIPT_VIEW_LS_KEY) : null)
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return null } // 坏档 = 没存过，退缺省（§2.9④）
}

/** 界面读的那一格：响应式，改了立刻影响已渲染的卡片（不靠刷新） */
export const transcriptView = ref<TranscriptViewPrefs>(normalizeTranscriptViewPrefs(readStored()))

watch(transcriptView, (v) => {
  if (!(USER_SYNC_KEYS as readonly string[]).includes(TRANSCRIPT_VIEW_LS_KEY)) return // 白名单没登记 = 假上盘
  const next = normalizeTranscriptViewPrefs(v)
  if (typeof localStorage !== 'undefined') {
    try { localStorage.setItem(TRANSCRIPT_VIEW_LS_KEY, JSON.stringify(next)) } catch { /* 写不进去：本会话照旧生效 */ }
    pushUserSettingsKey(TRANSCRIPT_VIEW_LS_KEY)
  }
}, { deep: true })

/** 写口只走这一条（面板与任何宿主都不另拼一次），非法值在门口就被折回缺省 */
export function setTranscriptView(patch: Partial<TranscriptViewPrefs>): void {
  const next = normalizeTranscriptViewPrefs({ ...transcriptView.value, ...patch })
  if (
    next.mode === transcriptView.value.mode
    && next.collapseTiming === transcriptView.value.collapseTiming
    && next.foldedReplies === transcriptView.value.foldedReplies
  ) return
  transcriptView.value = next
}

/** 生效策略（唯一出口） */
export const presentation = computed(() =>
  presentationPolicyFor(transcriptView.value.mode, transcriptView.value.collapseTiming, transcriptView.value.foldedReplies),
)
