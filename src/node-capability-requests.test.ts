// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  assessCapability, capabilityGaps, capabilityKey, CAPABILITY_APPLY_ENTRY,
  checkCapabilityRequests, clearCapabilityReview, isOfficialCapability,
  listCapabilityReviews, listOfficialCapabilities, registerCapabilityRequests,
  setCapabilityReview, unregisterCapabilitiesByPkg, validateCapabilityRequest,
  type CapabilityRequest,
} from './node-capability-requests.ts'

const GAP_PKG = 'gaps-fixture'
// 转正门槛：adopted 需 ≥2 个不同包声明。第二包只为满足新门槛，断言语义不变。
const GAP_PKG_2 = 'gaps-fixture-second'

afterEach(() => {
  unregisterCapabilitiesByPkg(GAP_PKG)
  unregisterCapabilitiesByPkg(GAP_PKG_2)
  clearCapabilityReview('block', 'chart')
  clearCapabilityReview('block', 'status-probe')
})

describe('官方能力目录', () => {
  it('菜单槽位与两条已开放权限在目录内；未收编积木不在目录内', () => {
    expect(isOfficialCapability('slot', 'node.flags')).toBe(true)
    expect(isOfficialCapability('slot', 'edge.connection')).toBe(true)
    expect(isOfficialCapability('permission', 'network.fetch')).toBe(true)
    expect(isOfficialCapability('permission', 'network.stream')).toBe(true)
    expect(isOfficialCapability('permission', 'workspace.read')).toBe(true)
    expect(isOfficialCapability('block', 'chart')).toBe(false)
    expect(isOfficialCapability('block', 'never-adopted')).toBe(false)
  })
})

describe('能力声明校验（正反样本）', () => {
  it('合法三类声明通过；非法 kind/key 判红', () => {
    expect(validateCapabilityRequest({ kind: 'slot', key: 'node.custom' })).toEqual([])
    expect(validateCapabilityRequest({ kind: 'permission', key: 'clipboard.read' })).toEqual([])
    expect(validateCapabilityRequest({ kind: 'block', key: 'chart' })).toEqual([])
    expect(validateCapabilityRequest({ kind: 'widget' as never, key: 'x' })[0]).toContain('kind')
    expect(validateCapabilityRequest({ kind: 'block', key: '' })[0]).toContain('key')
    expect(validateCapabilityRequest({ kind: 'slot', key: 'node.nope' })[0]).toContain('槽位')
    expect(validateCapabilityRequest({ kind: 'permission', key: 'Bad Key' })[0]).toContain('点分')
  })
})

describe('缺口判定与状态流转', () => {
  it('官方已有的能力 available/adopted 且无申请入口', () => {
    const a = assessCapability({ kind: 'slot', key: 'node.flags' })
    expect(a.available).toBe(true)
    expect(a.status).toBe('adopted')
    expect(a.applyEntry).toBe('')
  })

  it('官方没有的能力 available=false、status=pending，带明确申请入口', () => {
    const req: CapabilityRequest = { kind: 'block', key: 'my-chart', reason: '画趋势图' }
    const a = assessCapability(req)
    expect(a.available).toBe(false)
    expect(a.status).toBe('pending')
    expect(a.applyEntry).toBe(CAPABILITY_APPLY_ENTRY)
    expect(a.note).toBeNull()
    expect(capabilityKey(req)).toBe('block:my-chart')
  })

  it('壳方拒绝后 status=declined 仍算缺口；收编后变 available/adopted 且进官方目录', () => {
    const req: CapabilityRequest = { kind: 'block', key: 'status-probe', reason: '状态流转探针' }
    setCapabilityReview(GAP_PKG, req, 'declined', '本版不做')
    expect(assessCapability(req).status).toBe('declined')
    expect(assessCapability(req).available).toBe(false)
    clearCapabilityReview('block', 'status-probe')
    expect(assessCapability(req).status).toBe('pending')
    registerCapabilityRequests(GAP_PKG, [req])
    registerCapabilityRequests(GAP_PKG_2, [req])
    setCapabilityReview(GAP_PKG, req, 'adopted', '收编进目录')
    expect(assessCapability(req).available).toBe(true)
    expect(isOfficialCapability('block', 'status-probe')).toBe(true)
    expect(listCapabilityReviews()[0]).toMatchObject({ pkg: GAP_PKG, status: 'adopted', note: '收编进目录' })
  })

  it('同一 key 状态可查：待审/已收编/暂不提供三态都在清单里', () => {
    setCapabilityReview(GAP_PKG, { kind: 'permission', key: 'clipboard.read' }, 'pending')
    const states = listCapabilityReviews().filter((r) => r.key === 'clipboard.read').map((r) => r.status)
    expect(states).toContain('pending')
    clearCapabilityReview('permission', 'clipboard.read')
  })
})

describe('装载闸判据与删包即净', () => {
  it('缺口清单写明缺哪项+状态+申请入口；合法声明不拦', () => {
    const dispose = registerCapabilityRequests(GAP_PKG, [
      { kind: 'block', key: 'my-chart', reason: '趋势图' },
      { kind: 'slot', key: 'node.flags' },
      { kind: 'permission', key: 'network.fetch' },
    ])
    const gaps = capabilityGaps(GAP_PKG)
    expect(gaps).toHaveLength(1)
    expect(gaps[0].key).toBe('my-chart')
    const check = checkCapabilityRequests(GAP_PKG)
    expect(check).toHaveLength(1)
    expect(check[0]).toContain('block:my-chart [pending]')
    expect(check[0]).toContain(CAPABILITY_APPLY_ENTRY)

    registerCapabilityRequests(GAP_PKG_2, [{ kind: 'block', key: 'my-chart' }])
    setCapabilityReview(GAP_PKG, { kind: 'block', key: 'my-chart' }, 'adopted')
    expect(checkCapabilityRequests(GAP_PKG)).toEqual([])
    dispose()
    expect(capabilityGaps(GAP_PKG)).toEqual([])
  })

  it('卸载连审核记录一起注销，不留下壳方状态残影', () => {
    registerCapabilityRequests(GAP_PKG, [{ kind: 'block', key: 'chart' }])
    setCapabilityReview(GAP_PKG, { kind: 'block', key: 'chart' }, 'declined')
    expect(unregisterCapabilitiesByPkg(GAP_PKG)).toBeGreaterThanOrEqual(1)
    expect(listCapabilityReviews().some((r) => r.pkg === GAP_PKG)).toBe(false)
    clearCapabilityReview('block', 'chart')
  })
})
