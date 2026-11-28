/**
 * memory-loader.ts — 长期记忆段「渲染 + 排序」口（platform-29 / MS-4 B3 + 记忆治理）
 * ============================================================================
 * 判据分层（§1.4 一实体一位置，§0 硬规则2）：
 *   · 文本渲染（长期记忆段）= 本文件 renderSectionFromList 唯一实现
 *   · 排序 = 本文件两处：rankMemoryEntries（相关性+衰减+pinned，记忆治理） /
 *     buildRenderable（重要度+recency，兼容存量 renderMemoryEntries）
 *   · 数据拉取 / 遗忘集(治理) / 召回读数 / 命中加分 = 服务器侧 mock/memory-assembly.ts
 *     （浏览器无 fs，收口到服务器，与人机一致 §1.6）
 * 与 B1 基因库划界：基因=策略，记忆=事实。
 */

import { effectiveMemoryImportance, MEMORY_CREDIT_MIN_IMPORTANCE } from './memory-decay.ts'
import { tokenizeQuery, scoreMemoryEntry } from './memory-search.ts'
export interface MemoryEntryLike {
  id?: string
  kind?: string
  content?: string
  text?: string
  created?: number
  at?: number
  ttl?: number
  /** 重要度 0..1（M5 ）。缺字段走默认 0（兼容存量，不影响排序） */
  importance?: number
  /** pinned（Icesy 置顶）：未标注即 false。置顶条目永不衰减遗忘。 */
  pinned?: boolean
}

export interface MemoryRecallDiscards {
  governance: number
  filter: number
  budget: number
}

const KIND_LABEL: { [k: string]: string } = {
  fact: '事实',
  preference: '偏好',
  decision: '决策',
}

export interface RenderMemoryEntriesOptions {
  /** 截断条数（缺省 5 = MS-4 B3 判据 Top5） */
  top?: number
  /** 注入时钟（单测确定性） */
  now?: () => number
}

export interface RankMemoryEntriesOptions {
  /** 本轮用户输入（相关性判据；空 = 纯衰减+recency 排序） */
  query?: string
  /** 截断条数（默认 5） */
  top?: number
  /** 注入时钟（单测确定性） */
  now?: () => number
  /** 已排序入口（跳过内部排序，保持传入序） */
  alreadyRanked?: boolean
}

interface RenderedMemoryEntry {
  id?: string
  pinned?: boolean
  content: string
  created: number
  ttl: number
  kind?: string
  importance: number
}

export interface MemoryRenderStats {
  filter: number
  credit: number
  budget: number
  kept: number
}

function buildRenderable(entries: MemoryEntryLike[] | undefined, opts: RankMemoryEntriesOptions = {}): {
  list: RenderedMemoryEntry[]
  stats: MemoryRenderStats
} {
  const list = Array.isArray(entries) ? entries : []
  const now = (opts.now ? opts.now() : Date.now())
  const mapped: RenderedMemoryEntry[] = list.map((e) => {
    const content = String(e?.content ?? e?.text ?? '').trim()
    const created = Number(e?.created ?? e?.at) || 0
    const ttl = Number(e?.ttl)
    const importance = Number.isFinite(Number(e?.importance)) ? Number(e?.importance) : 0
    return {
      id: e?.id,
      pinned: !!e?.pinned,
      content,
      created,
      ttl: Number.isFinite(ttl) && ttl > 0 ? ttl : 0,
      kind: e?.kind,
      importance,
    }
  })
  const withContent = mapped.filter((e) => e.content)
  const withLife = withContent.filter((e) => !(e.ttl && e.created && now - e.created > e.ttl))
  let sorted: RenderedMemoryEntry[]
  if (opts.alreadyRanked) {
    sorted = withLife
  } else {
    sorted = withLife.slice().sort((a, b) => (b.importance - a.importance) || (b.created - a.created))
  }
  const top = Math.max(1, Number(opts.top) || 5)
  const listOut = sorted.slice(0, top)
  return { list: listOut, stats: { filter: mapped.length - withLife.length, credit: 0, budget: withLife.length - listOut.length, kept: listOut.length } }
}

function renderSectionFromList(list: RenderedMemoryEntry[]): string {
  if (!list.length) return ''
  const finalLines = list.map((e, i) => {
    const label = KIND_LABEL[String(e.kind || '')]
    const kindTag = label ? '（' + label + '）' : ''
    return (i + 1) + '. ' + String(e.content).slice(0, 400) + kindTag
  })
  const title = '# 长期记忆（本助手已沉淀的事实与偏好）'
  const note = '以下条目按相关性与近度排序，作为你已知背景直接使用；与用户本轮明确说法冲突时以用户为准。'
  return [title, note, ...finalLines].join('\n')
}

/**
 * 纯渲染：条目 → 长期记忆段文本（全仓唯一渲染实现）。兼容存量入口（重要度+recency 排序）。
 * */
export function renderMemoryEntries(entries: MemoryEntryLike[] | undefined, opts: RenderMemoryEntriesOptions = {}): string {
  const { list } = buildRenderable(entries, opts)
  return renderSectionFromList(list)
}

/**
 * 记忆治理排序（相关性召回，EvoX/Icesy 口径）：pinned 永先；
 * 有 query 按 memory-search 三层命中分排（近因/重要度仅做稳定次级）；
 * 无 query 退近因（recencyWeight 主导，重要度次级）；零命中不造分、空 query 不进 search。
 */
const DAY = 86_400_000
/** 近因因子（0..1）：越大越近；无 query 时主导信号。 */
export function recencyWeight(e: RenderedMemoryEntry, now: number): number {
  const ageDays = (now - (e.created || 0)) / DAY
  if (ageDays <= 0) return 1
  if (ageDays <= 7) return 0.8
  if (ageDays <= 30) return 0.5
  if (ageDays <= 90) return 0.25
  if (ageDays <= 365) return 0.1
  return 0.05
}
export function rankMemoryEntries(entries: MemoryEntryLike[] | undefined, opts: RankMemoryEntriesOptions = {}): {
  list: RenderedMemoryEntry[]
  stats: MemoryRenderStats
} {
  const list = Array.isArray(entries) ? entries : []
  const now = (opts.now ? opts.now() : Date.now())
  const query = String(opts.query || '').trim()
  const tokens = query ? tokenizeQuery(query) : []
  const mapped: RenderedMemoryEntry[] = list.map((e) => {
    const content = String(e?.content ?? e?.text ?? '').trim()
    const created = Number(e?.created ?? e?.at) || 0
    const ttl = Number(e?.ttl)
    const importance = Number.isFinite(Number(e?.importance)) ? Number(e?.importance) : 0
    return {
      id: e?.id,
      pinned: !!e?.pinned,
      content,
      created,
      ttl: Number.isFinite(ttl) && ttl > 0 ? ttl : 0,
      kind: e?.kind,
      importance,
    }
  })
  const withContent = mapped.filter((e) => e.content)
  const withLife = withContent.filter((e) => !(e.ttl && e.created && now - e.created > e.ttl))
  // 信用(质量)门：已标注(重要度>0)且衰减后有效重要度低于质量下限者，降权排除；未标注(0)与 pinned 不受限。
  const withCredit = withLife.filter((e) => !((e.importance > 0 && effectiveMemoryImportance(e, now) < MEMORY_CREDIT_MIN_IMPORTANCE) && !e.pinned))
  const withRank = withCredit.map((e) => {
    const matchScore = tokens.length ? (scoreMemoryEntry(e, tokens, now)?.score ?? 0) : 0
    const recency = recencyWeight(e, now)
    const eff = effectiveMemoryImportance(e, now)
    const rank = tokens.length
      ? matchScore * 100 + recency + eff * 0.1  // 有 query：命中分为主
      : recency * 100 + eff * 0.1               // 无 query：近因为主
    return { ...e, rank }
  })
  const sorted = withRank.sort((a, b) =>
    (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) ||  // pinned 永先
    b.rank - a.rank ||
    b.created - a.created ||
    String(a.id || '').localeCompare(String(b.id || ''))
  )
  const top = Math.max(1, Number(opts.top) || 5)
  const listOut = sorted.slice(0, top)
  return {
    list: listOut,
    stats: { filter: mapped.length - withLife.length, credit: withLife.length - withCredit.length, budget: withCredit.length - listOut.length, kept: listOut.length },
  }
}

/** 相关性+衰减+置顶排序后渲染（服务器侧装配用）。 */
export function renderMemoryEntriesFromRanked(entries: MemoryEntryLike[] | undefined, opts: RankMemoryEntriesOptions = {}): string {
  const { list } = rankMemoryEntries(entries, opts)
  return renderSectionFromList(list)
}

/** 助手档案 memory.enabled 归一值（false/缺省 = 关；显式 true 才开） */
export function resolveMemoryEnabled(cfg: { memory?: { enabled?: boolean } } | null | undefined): boolean {
  return cfg?.memory?.enabled === true
}
