// node-capability-requests.ts — 能力声明与缺口登记：包声明所需积木/菜单槽位/权限，壳核对官方目录给出缺哪项+申请入口+状态（待审/已收编/暂不提供）；判据单一出处，契约闸与运行时共读
import { MENU_CONTEXTS, MENU_SLOTS, isMenuContext } from './node-mode-slots.ts'
import { isOfficialBlock } from './node-block-catalog.ts'

export type CapabilityKind = 'block' | 'slot' | 'permission'
export type CapabilityStatus = 'pending' | 'adopted' | 'declined'

export interface CapabilityRequest {
  kind: CapabilityKind
  key: string
  reason?: string
}
export interface CapabilityAssessment extends CapabilityRequest {
  status: CapabilityStatus
  available: boolean
  applyEntry: string
  note: string | null
}

export const CAPABILITY_KINDS: readonly CapabilityKind[] = ['block', 'slot', 'permission']
export const CAPABILITY_STATUSES: readonly CapabilityStatus[] = ['pending', 'adopted', 'declined']
export const CAPABILITY_APPLY_ENTRY = '在 .scratch/node-state/issues/ 新开能力申请票（写明 kind / key / 用途），由壳方审核收编；收编前不要自绘绕过；同一能力需 ≥2 个不同包声明才准转正'

/** 转正门槛（用户 2026-12-18 拍板「双包复用才审」）：同一 (kind,key) 至少这几个不同包声明才准进官方目录 */
export const ADOPTION_MIN_PKGS = 2

export function capabilityKey(req: CapabilityRequest): string {
  return `${req.kind}:${String(req.key || '').trim()}`
}

export function validateCapabilityRequest(input: unknown): string[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['能力声明必须是对象']
  const r = input as Record<string, unknown>
  const errors: string[] = []
  if (r.kind !== 'block' && r.kind !== 'slot' && r.kind !== 'permission') errors.push('kind 必须是 block/slot/permission 之一')
  const key = String(r.key || '').trim()
  if (!key) errors.push('缺少能力 key')
  if (r.kind === 'slot' && key) {
    const [ctx, ...rest] = key.split('.')
    if (!isMenuContext(ctx) || rest.join('.') !== 'custom' && !MENU_SLOTS[ctx].some((s) => s.id === rest.join('.'))) {
      errors.push(`菜单槽位 key 必须是 <context>.<slot>（官方槽位或 custom）：${key}`)
    }
  }
  if (r.kind === 'permission' && key && !/^[a-z0-9]+(?:\.[a-z0-9]+)+$/.test(key)) errors.push('权限 key 必须是小写点分名')
  if (r.kind === 'block' && key && !/^[a-z0-9][a-z0-9-]*$/.test(key)) errors.push('积木 key 必须是小写短横线词')
  if (r.reason !== undefined && typeof r.reason !== 'string') errors.push('reason 必须是字符串')
  return errors
}

const official = new Map<string, { note: string | null }>()
const reviews = new Map<string, { pkg: string; status: CapabilityStatus; note: string | null; at: number }>()
const declared = new Map<string, { pkg: string; requests: CapabilityRequest[]; at: number }>()

export function registerOfficialCapability(kind: CapabilityKind, key: string, note?: string): void {
  if (!CAPABILITY_KINDS.includes(kind) || !String(key || '').trim()) throw new Error('官方能力登记需要合法 kind 与 key')
  official.set(`${kind}:${String(key).trim()}`, { note: note ? String(note) : null })
}
export function isOfficialCapability(kind: CapabilityKind, key: string): boolean {
  return official.has(`${kind}:${String(key || '').trim()}`)
}
export function listOfficialCapabilities(): Array<{ kind: CapabilityKind; key: string; note: string | null }> {
  return [...official.entries()].map(([id, v]) => {
    const [kind, ...rest] = id.split(':')
    return { kind: kind as CapabilityKind, key: rest.join(':'), note: v.note }
  }).sort((a, b) => a.kind.localeCompare(b.kind) || a.key.localeCompare(b.key))
}

// 官方目录种子：菜单槽位（模式/上下文注册表那份真源）+ 契约已开放的权限；积木目录本票未建，保持空（声明即缺口，符合预期）
for (const context of MENU_CONTEXTS) {
  for (const slot of MENU_SLOTS[context]) registerOfficialCapability('slot', `${context}.${slot.id}`, `${context} 上下文槽位：${slot.label}（模式 ${slot.modes.join('/')}）`)
}
registerOfficialCapability('permission', 'workspace.read', '契约 §9 B 已开放')
registerOfficialCapability('permission', 'network.fetch', '契约 §10 B4 已开放（需 fetchJson）')
registerOfficialCapability('permission', 'network.stream', '后端 context.fetchStream 已开放（与 network.fetch 独立）')

export function assessCapability(req: CapabilityRequest): CapabilityAssessment {
  const errs = validateCapabilityRequest(req)
  if (errs.length) throw new Error(errs.join('；'))
  const id = capabilityKey(req)
  // 积木增加「目录已启用」通道，与旧 adopted 通道（official）并集；其余能力仍只查 official
  const available = official.has(id) || (req.kind === 'block' && isOfficialBlock(req.key))
  const review = reviews.get(id)
  const status: CapabilityStatus = available ? 'adopted' : (review?.status || 'pending')
  return {
    ...req,
    status,
    available,
    applyEntry: available ? '' : CAPABILITY_APPLY_ENTRY,
    note: review?.note ?? official.get(id)?.note ?? null,
  }
}

/** 声明某能力的不同包集合（按包 id 去重；同包重复声明不算两包） */
export function declaringPkgsOf(kind: CapabilityKind, key: string): string[] {
  const id = capabilityKey({ kind, key })
  const pkgs = new Set<string>()
  for (const entry of declared.values()) {
    if (entry.requests.some((r) => capabilityKey(r) === id)) pkgs.add(entry.pkg)
  }
  return [...pkgs].sort()
}

/** 门槛核验：原生已在官方目录的能力免检；临时件必须 ≥ADOPTION_MIN_PKGS 个不同包声明 */
export function adoptionGate(req: CapabilityRequest): { allowed: boolean; pkgs: string[]; reason: string } {
  const errs = validateCapabilityRequest(req)
  if (errs.length) throw new Error(errs.join('；'))
  const alreadyOfficial = isOfficialCapability(req.kind, req.key) || (req.kind === 'block' && isOfficialBlock(req.key))
  if (alreadyOfficial) return { allowed: true, pkgs: [], reason: '原生官方能力，免门槛' }
  const pkgs = declaringPkgsOf(req.kind, req.key)
  const allowed = pkgs.length >= ADOPTION_MIN_PKGS
  return {
    allowed,
    pkgs,
    reason: allowed
      ? `双包复用达标：${pkgs.join(' / ')}`
      : `转正门槛未达：需 ≥${ADOPTION_MIN_PKGS} 个不同包声明，当前 ${pkgs.length} 个${pkgs.length ? `（${pkgs.join(' / ')}）` : ''}`,
  }
}

export function setCapabilityReview(pkg: string, req: CapabilityRequest, status: CapabilityStatus, note?: string): void {
  if (!CAPABILITY_STATUSES.includes(status)) throw new Error('状态必须是 pending/adopted/declined')
  const id = capabilityKey(req)
  if (status === 'adopted') {
    const gate = adoptionGate(req)
    if (!gate.allowed) throw new Error(gate.reason)
  }
  reviews.set(id, { pkg: String(pkg || '').trim(), status, note: note ? String(note) : null, at: Date.now() })
  if (status === 'adopted') registerOfficialCapability(req.kind, req.key, note)
}
export function clearCapabilityReview(kind: CapabilityKind, key: string): boolean {
  return reviews.delete(capabilityKey({ kind, key }))
}

export function registerCapabilityRequests(pkg: string, requests: CapabilityRequest[]): () => void {
  const p = String(pkg || '').trim()
  if (!p) throw new Error('缺少包 id')
  if (!Array.isArray(requests)) throw new Error('能力声明必须是数组')
  for (const req of requests) {
    const errs = validateCapabilityRequest(req)
    if (errs.length) throw new Error(`能力声明 ${capabilityKey(req)} 非法：${errs.join('；')}`)
  }
  const entry = { pkg: p, requests: requests.map((r) => ({ kind: r.kind, key: String(r.key).trim(), ...(r.reason ? { reason: r.reason } : {}) })), at: Date.now() }
  declared.set(p, entry)
  return () => { if (declared.get(p) === entry) declared.delete(p) }
}
export function unregisterCapabilitiesByPkg(pkg: string): number {
  const p = String(pkg || '').trim()
  let n = 0
  for (const [id, review] of [...reviews.entries()]) if (review.pkg === p) { reviews.delete(id); n++ }
  if (declared.delete(p)) n++
  return n
}

export function capabilityGaps(pkg: string): CapabilityAssessment[] {
  const p = String(pkg || '').trim()
  const entry = declared.get(p)
  if (!entry) return []
  return entry.requests.map(assessCapability)
    .filter((a) => !a.available)
    .sort((a, b) => capabilityKey(a).localeCompare(capabilityKey(b)))
}
/**
 * 只读：某包声明过的积木 key（去空白，可能已 available，不是缺口视图）。
 * 落栏判据用它查目录 zone；这里只如实给声明，不按 key 判可用、不猜落栏。
 */
export function declaredBlockKindsOfPkg(pkg: string): string[] {
  const entry = declared.get(String(pkg || '').trim())
  if (!entry) return []
  return entry.requests.filter((r) => r.kind === 'block').map((r) => String(r.key).trim()).filter(Boolean)
}
/** 全局缺口视图（只读）：聚合所有已声明包的缺口，带 pkg 字段，供自动化清单查询。 */
export function allCapabilityGaps(): Array<CapabilityAssessment & { pkg: string }> {
  const out: Array<CapabilityAssessment & { pkg: string }> = []
  for (const [pkg, entry] of declared) {
    for (const a of entry.requests.map(assessCapability)) {
      if (!a.available) out.push({ ...a, pkg })
    }
  }
  return out.sort((a, b) => a.pkg.localeCompare(b.pkg) || capabilityKey(a).localeCompare(capabilityKey(b)))
}

export function checkCapabilityRequests(pkg: string): string[] {
  return capabilityGaps(pkg).map((gap) => `${capabilityKey(gap)} [${gap.status}] 壳未提供：${gap.reason || gap.key}；申请：${gap.applyEntry}`)
}
export function listCapabilityReviews(): Array<{ pkg: string; kind: CapabilityKind; key: string; status: CapabilityStatus; note: string | null; at: number }> {
  return [...reviews.entries()].map(([id, r]) => {
    const [kind, ...rest] = id.split(':')
    return { pkg: r.pkg, kind: kind as CapabilityKind, key: rest.join(':'), status: r.status, note: r.note, at: r.at }
  }).sort((a, b) => b.at - a.at)
}
