import pathMod from 'node:path'
import { readExperienceRecords, recordExperience, readGeneCandidates, consolidateCandidates } from '../../experience/core/experience-store.ts'
import { appendGenesToFile, agentGenesPath, globalGenesPath, safeAgentGeneId } from '../../experience/core/experience-gene-store.ts'
import { readGeneStats, recordGeneSamples } from '../../experience/core/experience-gene-stats-store.ts'
import { readCapsulesWithStats, recordCapsule } from '../../experience/core/experience-capsule-store.ts'
import { recordCapsuleRouting } from '../../experience/core/experience-capsule-routing-store.ts'
import { recordEvolutionEvent, readEvolutionEvents } from '../../experience/core/experience-evolution-events-store.ts'
import { candidateToGene, foldEvolutionEvents, type ExperienceInput } from '../../experience/core/experience-core.ts'
import { detectPlateau, type PlateauEventView } from '../../experience/core/experience-evolution-state-core.ts'
import type { EvolutionRunner } from '../../experience/core/experience-evolution-state.ts'

interface ExperienceRouteContext {
  method: string
  path: string
  res: unknown
  send: (res: unknown, code: number, obj: unknown) => void
  json: Record<string, unknown>
  evolution?: EvolutionRunner
}

function adoptCandidate(candidateId: string): Record<string, unknown> {
  const id = String(candidateId || '').trim()
  if (!id) return { ok: false, error: '缺少候选 id' }
  const candidate = readGeneCandidates().candidates.find((x) => String(x.id) === id)
  if (!candidate) return { ok: false, error: `未知候选 ${id}（可能尚未提炼或文件被清）` }
  const agent = String(candidate.agentId || '').trim()
  let target = 'global'
  let file = globalGenesPath()
  if (agent) {
    const safe = safeAgentGeneId(agent)
    if (!safe) return { ok: false, error: `候选归属助手 id 非法: ${agent}` }
    target = safe
    file = agentGenesPath(safe)
  }
  const result = appendGenesToFile(file, [candidateToGene(candidate)])
  const appended = result.appended.length > 0
  const skipped = result.skipped.length > 0
  let capsule: { id: string; asset_id: string } | undefined
  let capsuleError: string | undefined
  if (appended) {
    const recorded = recordCapsule(candidate, target)
    if (recorded.ok && recorded.capsule) capsule = { id: recorded.capsule.id, asset_id: recorded.capsule.asset_id }
    else capsuleError = recorded.error || '胶囊未写'
  }
  return {
    ok: appended || skipped,
    ...(skipped && !appended ? { alreadyAdopted: true } : {}),
    target, geneId: candidate.id, appended: result.appended, skipped: result.skipped, rejected: result.rejected,
    file: pathMod.relative(process.cwd(), result.file) || result.file,
    ...(capsule ? { capsule } : {}),
    ...(capsuleError ? { capsuleError } : {}),
    ...(result.error ? { error: result.error } : {}),
  }
}

export function handleExperienceRoutes(ctx: ExperienceRouteContext): boolean {
  const { method, path, res, send, json, evolution } = ctx
  const rsend = (code: number, obj: unknown): boolean => { send(res, code, obj); return true }

  if (method === 'GET' && path === '/api/experience') {
    const { records, badLines } = readExperienceRecords()
    return rsend(200, { ok: true, records, total: records.length, badLines })
  }
  if (method === 'POST' && path === '/api/experience') {
    const result = recordExperience((json || {}) as unknown as ExperienceInput)
    return rsend(200, result.ok ? { ok: true, recordId: result.recordId } : { ok: false, error: result.error })
  }
  if (method === 'GET' && path === '/api/experience/candidates') {
    const { candidates, badLines } = readGeneCandidates()
    return rsend(200, { ok: true, candidates, total: candidates.length, badLines })
  }
  if (method === 'POST' && path === '/api/experience/consolidate') {
    const result = evolution ? evolution.runCycle('manual') : consolidateCandidates()
    return rsend(200, {
      ok: result.ok, produced: result.produced.length, newIds: result.produced.map((x) => x.id),
      revised: result.revised.length, revisedIds: result.revised.map((x) => x.id),
      total: result.total, records: result.records,
      ...('busy' in result && result.busy ? { busy: true } : {}), ...(result.error ? { error: result.error } : {}),
    })
  }
  if (method === 'GET' && path === '/api/gene-stats') {
    const result = readGeneStats()
    return rsend(200, { ok: true, stats: result.stats, samples: result.samples, total: result.stats.length, badLines: result.badLines })
  }
  if (method === 'POST' && path === '/api/gene-stats') {
    const raw = Array.isArray(json.samples) ? json.samples : json.sample ? [json.sample] : Array.isArray(json) ? json : []
    const result = recordGeneSamples(raw)
    return rsend(200, { ok: result.ok, appended: result.appended, rejected: result.rejected, ...(result.error ? { error: result.error } : {}) })
  }
  if (method === 'GET' && path === '/api/capsules') {
    const result = readCapsulesWithStats()
    return rsend(200, { ok: true, capsules: [...result.capsules].reverse(), total: result.total })
  }
  if (method === 'POST' && path === '/api/capsules/routed') {
    const ids = Array.isArray(json.ids) ? json.ids : []
    const result = recordCapsuleRouting(ids.map((id) => ({
      capsuleId: String(id || ''), domain: String(json.domain || ''), agentId: String(json.agentId || ''),
    })))
    if (result.ok && result.appended && evolution) evolution.noteRouted(result.appended)
    if (result.ok && result.appended) {
      recordEvolutionEvent({
        at: new Date().toISOString(), type: 'routed',
        intent: `胶囊复用 ×${result.appended}（${String(json.domain || '') || '未知域'}）`,
        genes_used: ids.map((x) => String(x || '').trim()).filter(Boolean), outcome: 'success',
        admission: { kind: 'capsule', provenance: String(json.domain || '') || 'unknown', recall_id: String(ids[0] || '').trim() || undefined },
      })
    }
    return rsend(200, { ok: result.ok, appended: result.appended, rejected: result.rejected, ...(result.error ? { error: result.error } : {}) })
  }
  if (method === 'GET' && path === '/api/evolution/state') {
    if (!evolution) return rsend(200, { ok: false, error: '进化循环未接线' })
    const events = readEvolutionEvents().events
    const recent: PlateauEventView[] = events.slice(-10).map((event) => ({
      outcome: event.outcome,
      ...(event.feedback_envelope ? { mean_confidence: event.feedback_envelope.mean_confidence, failure_kinds: event.feedback_envelope.failure_kinds } : {}),
      ...(event.admission ? { admission: event.admission } : {}),
    }))
    const capsules = readCapsulesWithStats().capsules
    const plateau = detectPlateau({
      candidatesTotal: readGeneCandidates().candidates.length,
      adoptedEvents: foldEvolutionEvents(events).adopt,
      capsuleCount: capsules.length,
      capsuleRoutedMax: capsules.reduce((max, x) => Math.max(max, Number(x.routed) || 0), 0),
      geneRunCountMax: readGeneStats().stats.reduce((max, x) => Math.max(max, Number(x.run_count) || 0), 0),
      capsuleEffectivenessKnown: capsules.some((x) => x.effectiveness != null),
      recentEvents: recent,
    })
    return rsend(200, { ok: true, state: evolution.snapshot(), plateau })
  }
  if (method === 'POST' && path === '/api/evolution/config') {
    if (!evolution) return rsend(200, { ok: false, error: '进化循环未接线' })
    const result = evolution.configure(json || {})
    return rsend(200, { ok: result.ok, ...(result.error ? { error: result.error } : {}), ...(result.state ? { state: result.state } : {}) })
  }
  if (method === 'GET' && path === '/api/evolution/events') {
    const result = readEvolutionEvents()
    return rsend(200, {
      ok: true, events: [...result.events].reverse(), total: result.events.length,
      badLines: result.badLines, byType: foldEvolutionEvents(result.events),
    })
  }
  if (method === 'POST' && path === '/api/genes/candidates/adopt') {
    const result = adoptCandidate(String(json.id || ''))
    const appended = Array.isArray(result.appended) ? result.appended : []
    if (appended.length && evolution) evolution.noteAdopted(appended.length)
    if (appended.length) {
      recordEvolutionEvent({
        at: new Date().toISOString(), type: 'adopt',
        intent: `采纳 ${String(json.id || '')} → ${result.target || '私有基因库'}`,
        genes_used: [String(result.geneId || json.id || '')].filter(Boolean), outcome: 'success',
        admission: {
          kind: 'candidate', provenance: 'api', recall_id: String(result.geneId || json.id || '').trim() || undefined,
          selected: appended.length, validation_status: 'not_run',
        },
      })
    }
    return rsend(200, result)
  }
  return false
}
