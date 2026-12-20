/**
 * staleness-core.ts — 自进化环「滞老判据」（D3=A · D4=A：90 天统一口径）
 * ============================================================================
 * 纯函数 · 零 I/O · 浏览器宿主安全（判据住 runtime；读文件由宿主 mock/evolution-state.ts 喂进来）。
 * 与 kb-decay.ts 同一哲学：拿不到时间戳 ⇒ 不判滞老，如实计入「无数据」，不许拿缺省当很旧（§1.6）。
 *
 * **只判不写**：基因库/胶囊库是 append-only（appendGenesToFile / recordCapsule 都不重写既有行），
 * 所以「待复核」是**读数**，不是落盘标记 —— 与 readCapsulesWithStats 读时 join、readGeneStats 读时折叠
 * 同一纪律（落盘不带、读时算）。这样对存量零改写、兼容 append-only 契约，且同一判据可反复读。
 */

import type { GeneCandidate, GeneSample, Capsule, CapsuleRoutingEvent } from './experience-core.ts'
export const STALENESS_THRESHOLD_DAYS = 90
/** 连续空转触发告警轮数（D6=A；spec §4.4 的 K=12） */
export const NOOP_ALERT_CYCLES = 12
const DAY_MS = 86_400_000

/** 判滞老所需的基因最小面（只取 id/summary，不引入 gene-store 的 node 依赖） */
export interface GeneLike {
  id: string
  summary?: string
}

export interface StalenessEntry {
  kind: 'candidate' | 'gene' | 'capsule'
  id: string
  summary: string
  ageDays: number | null
  hasTimestamp: boolean
  reason: string
}

export interface HygieneReport {
  at: string
  scanned: { candidates: number; genes: number; capsules: number; total: number }
  stale: { candidates: number; genes: number; capsules: number; total: number }
  noTimestamp: number
  failed: number
  /** 恒 0：本机制只「标记待人复核」，机器不代判删除/归档（自动删真内容 = 越界） */
  archived: 0
  /** 待复核明细（stale 才进；非滞老的不列，列表即「需复核清单」） */
  staleItems: StalenessEntry[]
  staleIds: { candidates: string[]; genes: string[]; capsules: string[] }
  /** 给 hygiene 事件 intent 用的人读一句话 */
  intent: string
}

function stampMsLoose(v: unknown): number | null {
  const s = String(v ?? '').trim()
  if (!s) return null
  const ms = Date.parse(s)
  return Number.isFinite(ms) ? ms : null
}

/**
 * 四域滞老判据（候选吃自身证据/诞生时刻；基因/胶囊各**吃计量**——
 * 其「是否还活」真值本来就活在 gene-stats / capsule-routing 样本流里，判据不碰资产形状）。
 * 只判不写；nowMs / thresholdDays 可注入（假时钟可证伪）。
 */
export function detectNeedsReview(
  inputs: {
    candidates: GeneCandidate[]
    genes: GeneLike[]
    geneSamples: GeneSample[]
    capsules: Capsule[]
    capsuleEvents: CapsuleRoutingEvent[]
    /** 宿主干掉/读失败的读数（文件真读不出的项），如实回显，不计入 stale */
    readErrors?: number
  },
  opts: { nowMs?: number; thresholdDays?: number } = {},
): HygieneReport {
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now()
  const days = Number.isFinite(Number(opts.thresholdDays)) && Number(opts.thresholdDays) > 0
    ? Number(opts.thresholdDays)
    : STALENESS_THRESHOLD_DAYS

  const staleItems: StalenessEntry[] = []
  const ids = { candidates: [] as string[], genes: [] as string[], capsules: [] as string[] }
  let noTimestamp = 0
  let scannedCandidates = 0
  let scannedGenes = 0
  let scannedCapsules = 0

  // ① 候选：reference = lastEvidenceAt ?? created；90 天无新证据且仍 candidate ⇒ 滞老
  for (const c of inputs.candidates || []) {
    const cid = String(c.id || '').trim()
    if (!cid) continue
    scannedCandidates++
    const summary = String(c.summary || '').trim() || cid
    const ref = stampMsLoose(c.lastEvidenceAt) ?? stampMsLoose(c.created)
    if (ref === null) {
      noTimestamp++
      continue
    }
    const ageDays = Math.floor((nowMs - ref) / DAY_MS)
    if (c.status === 'candidate' && ageDays > days) {
      ids.candidates.push(cid)
      staleItems.push({
        kind: 'candidate',
        id: cid,
        summary,
        ageDays,
        hasTimestamp: true,
        reason: `同类证据 ${ageDays} 天无更新（${ref}），仍为 candidate ⇒ 需复核`,
      })
    }
    // 非 candidate（已采纳/取消）与未滞老的 candidate：不列（不是待复核）
  }

  // ② 基因：判据吃计量 —— 该 geneId 在 geneStats 近 90 天有无用量行
  const latestGeneSample = new Map<string, number>()
  for (const s of inputs.geneSamples || []) {
    const gid = String(s.geneId ?? '').trim()
    if (!gid) continue
    const ts = stampMsLoose(s.at)
    if (ts === null) continue
    const cur = latestGeneSample.get(gid)
    if (ts > (cur ?? -Infinity)) latestGeneSample.set(gid, ts)
  }
  for (const g of inputs.genes || []) {
    const gid = String(g.id || '').trim()
    if (!gid) continue
    scannedGenes++
    const ts = latestGeneSample.get(gid)
    // Map.get 缺项给 undefined（非 null）—— 无可用用量行 = 无数据可判，不假判滞老
    if (ts === undefined || ts === null) {
      noTimestamp++
      continue
    }
    const ageDays = Math.floor((nowMs - ts) / DAY_MS)
    if (ageDays > days) {
      ids.genes.push(gid)
      staleItems.push({
        kind: 'gene',
        id: gid,
        summary: String(g.summary || '').trim() || gid,
        ageDays,
        hasTimestamp: true,
        reason: `近 ${days} 天无用量（上次用量 ${ageDays} 天前）⇒ 需复核`,
      })
    }
  }

  // ③ 胶囊：判据吃 routing —— 该 capsuleId 近 90 天有无复用行
  const latestCapsuleEvent = new Map<string, number>()
  for (const e of inputs.capsuleEvents || []) {
    const cid = String(e.capsuleId ?? '').trim()
    if (!cid) continue
    const ts = stampMsLoose(e.at)
    if (ts === null) continue
    const cur = latestCapsuleEvent.get(cid)
    if (ts > (cur ?? -Infinity)) latestCapsuleEvent.set(cid, ts)
  }
  for (const cap of inputs.capsules || []) {
    const cid = String(cap.id || '').trim()
    if (!cid) continue
    scannedCapsules++
    const ts = latestCapsuleEvent.get(cid)
    const summary = String(cap.summary || '').trim() || cid
    // Map.get 缺项给 undefined（非 null）—— 从未被路由/复用 = 无数据可判，不假判滞老
    if (ts === undefined || ts === null) {
      noTimestamp++
      continue
    }
    const ageDays = Math.floor((nowMs - ts) / DAY_MS)
    if (ageDays > days) {
      ids.capsules.push(cid)
      staleItems.push({
        kind: 'capsule',
        id: cid,
        summary,
        ageDays,
        hasTimestamp: true,
        reason: `近 ${days} 天无复用（上次 ${ageDays} 天前）⇒ 需复核`,
      })
    }
  }

  const totalScanned = scannedCandidates + scannedGenes + scannedCapsules
  const staleTotal = ids.candidates.length + ids.genes.length + ids.capsules.length
  const failed = Number.isFinite(Number(inputs.readErrors ?? 0)) ? Math.max(0, Math.round(Number(inputs.readErrors))) : 0
  const intent =
    `进化环维护（滞老判据 ${days} 天）：扫 候选 ${scannedCandidates} / 基因 ${scannedGenes} / 胶囊 ${scannedCapsules} = ${totalScanned}；` +
    `滞老 候选 ${ids.candidates.length} / 基因 ${ids.genes.length} / 胶囊 ${ids.capsules.length} = ${staleTotal}；` +
    `无数据 ${noTimestamp} · 失败 ${failed}；归档恒 0（只标记待人复核，机器不代判删除/归档）`

  return {
    at: new Date(nowMs).toISOString(),
    scanned: { candidates: scannedCandidates, genes: scannedGenes, capsules: scannedCapsules, total: totalScanned },
    stale: {
      candidates: ids.candidates.length,
      genes: ids.genes.length,
      capsules: ids.capsules.length,
      total: staleTotal,
    },
    noTimestamp,
    failed,
    archived: 0,
    staleItems,
    staleIds: { candidates: ids.candidates, genes: ids.genes, capsules: ids.capsules },
    intent,
  }
}
