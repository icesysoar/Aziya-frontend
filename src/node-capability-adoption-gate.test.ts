/**
 * 临时件转正门槛：同一 (kind,key) 必须被 ≥2 个不同包声明，才准入官方目录。
 * 用户 2026-12-18 00:42 拍板「双包复用才审」；单包私有需求不污染官方目录。
 *
 * before（本文件先于实现写）：setCapabilityReview(...,'adopted') 单包即可转正 → 下述应抛的断言全红。
 * after：门槛强制后全部转绿；门槛判据在 node-capability-requests.ts 单一出处。
 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  assessCapability, clearCapabilityReview, isOfficialCapability,
  registerCapabilityRequests, setCapabilityReview, unregisterCapabilitiesByPkg,
} from './node-capability-requests.ts'

const PKGS = ['gate-pkg-a', 'gate-pkg-b', 'gate-pkg-c']
const KEYS = ['gate-single', 'gate-nodecl', 'gate-samepkg', 'gate-twopkgs', 'gate-drop', 'gate-flag']
const afterEachClean = () => {
  for (const p of PKGS) unregisterCapabilitiesByPkg(p)
  for (const k of KEYS) clearCapabilityReview('block', k)
  clearCapabilityReview('slot', 'node.flags')
}
afterEach(afterEachClean)

describe('转正门槛：单包私有不得进官方目录', () => {
  it('只有一个包声明 → adopted 被拒，能力仍是缺口', () => {
    registerCapabilityRequests('gate-pkg-a', [{ kind: 'block', key: 'gate-single' }])
    const req = { kind: 'block' as const, key: 'gate-single' }
    expect(() => setCapabilityReview('gate-pkg-a', req, 'adopted')).toThrow()
    expect(assessCapability(req).available).toBe(false)
    expect(isOfficialCapability('block', 'gate-single')).toBe(false)
  })

  it('没有任何包声明 → adopted 被拒（不能凭壳方一句话凭空造官方能力）', () => {
    const req = { kind: 'block' as const, key: 'gate-nodecl' }
    expect(() => setCapabilityReview('gate-pkg-a', req, 'adopted')).toThrow()
    expect(isOfficialCapability('block', 'gate-nodecl')).toBe(false)
  })

  it('同一个包重复声明多次不算两包 → adopted 仍被拒', () => {
    registerCapabilityRequests('gate-pkg-a', [
      { kind: 'block', key: 'gate-samepkg', reason: '第一次' },
      { kind: 'block', key: 'gate-samepkg', reason: '第二次' },
    ])
    expect(() => setCapabilityReview('gate-pkg-a', { kind: 'block', key: 'gate-samepkg' }, 'adopted')).toThrow()
  })
})

describe('转正门槛：双包复用才放行', () => {
  it('两个不同包声明同一 key → adopted 成功并进官方目录', () => {
    registerCapabilityRequests('gate-pkg-a', [{ kind: 'block', key: 'gate-twopkgs' }])
    registerCapabilityRequests('gate-pkg-b', [{ kind: 'block', key: 'gate-twopkgs' }])
    const req = { kind: 'block' as const, key: 'gate-twopkgs' }
    expect(() => setCapabilityReview('gate-pkg-a', req, 'adopted', '双包复用')).not.toThrow()
    expect(assessCapability(req).available).toBe(true)
    expect(isOfficialCapability('block', 'gate-twopkgs')).toBe(true)
  })

  it('卸掉第二个包后回到单包 → 不能再转正（门槛跟着声明走，不跟着旧审核走）', () => {
    const dispose = registerCapabilityRequests('gate-pkg-b', [{ kind: 'block', key: 'gate-drop' }])
    registerCapabilityRequests('gate-pkg-a', [{ kind: 'block', key: 'gate-drop' }])
    dispose()
    expect(() => setCapabilityReview('gate-pkg-a', { kind: 'block', key: 'gate-drop' }, 'adopted')).toThrow()
  })

  it('已在官方目录的原生能力不需要过门槛', () => {
    expect(() => setCapabilityReview('gate-pkg-a', { kind: 'slot', key: 'node.flags' }, 'adopted')).not.toThrow()
  })
})
