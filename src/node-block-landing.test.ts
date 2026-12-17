// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { blockZoneOfDeclaredKinds, declaredZoneForNode, pkgOfBlockType } from './node-block-landing.ts'
import {
  declaredBlockKindsOfPkg, registerCapabilityRequests, unregisterCapabilitiesByPkg,
} from './node-capability-requests.ts'
import { resetOfficialBlocks } from './node-block-catalog.ts'

const PKG = 'probe-block-zone'

afterEach(() => {
  unregisterCapabilitiesByPkg(PKG)
  resetOfficialBlocks()
})

describe('积木目录 zone 接进落栏判据', () => {
  it('目录是 zone 唯一真相源：chart→right / form→left / log→bottom', () => {
    expect(blockZoneOfDeclaredKinds(['chart'])).toBe('right')
    expect(blockZoneOfDeclaredKinds(['form'])).toBe('left')
    expect(blockZoneOfDeclaredKinds(['log'])).toBe('bottom')
  })

  it('包声明经目录落栏；没声明就是 null，不按节点名或包名硬猜', () => {
    expect(declaredBlockKindsOfPkg(PKG)).toEqual([])
    expect(blockZoneOfDeclaredKinds(declaredBlockKindsOfPkg(PKG))).toBeNull()
    const dispose = registerCapabilityRequests(PKG, [{ kind: 'block', key: 'chart' }])
    expect(declaredBlockKindsOfPkg(PKG)).toEqual(['chart'])
    expect(blockZoneOfDeclaredKinds(declaredBlockKindsOfPkg(PKG))).toBe('right')
    dispose()
    expect(blockZoneOfDeclaredKinds(declaredBlockKindsOfPkg(PKG))).toBeNull()
  })

  it('从 usage.block 解析包 id；非 shell 形状返回空，杜绝串包', () => {
    expect(pkgOfBlockType(`shell:${PKG}:demo.node`)).toBe(PKG)
    expect(pkgOfBlockType('plain-board')).toBe('')
    expect(pkgOfBlockType('')).toBe('')
  })

  it('多声明落栏冲突不猜一个；同栏多次声明才收敛', () => {
    expect(blockZoneOfDeclaredKinds(['chart', 'form'])).toBeNull()
    expect(blockZoneOfDeclaredKinds(['details', 'list'])).toBe('center')
    expect(blockZoneOfDeclaredKinds(['chart', 'chart'])).toBe('right')
  })

  it('目录外 key 不算落栏证据', () => {
    expect(blockZoneOfDeclaredKinds(['no-such-block'])).toBeNull()
  })
})

describe('生产路径判据（AppDockLayout 直接调用）', () => {
  const otherPkgType = 'shell:other-pkg:demo.node'
  const ownType = `shell:${PKG}:demo.node`

  it('没有声明就回 center，不靠节点类型名猜', () => {
    expect(declaredZoneForNode(ownType, '')).toBe('center')
  })

  it('包声明 chart 且节点没写 layout.zone → right', () => {
    registerCapabilityRequests(PKG, [{ kind: 'block', key: 'chart' }])
    expect(declaredZoneForNode(ownType, '')).toBe('right')
  })

  it('节点自己声明 bottom 时压过目录 zone（优先级不变）', () => {
    registerCapabilityRequests(PKG, [{ kind: 'block', key: 'chart' }])
    expect(declaredZoneForNode(ownType, 'bottom')).toBe('bottom')
  })

  it('不串包：别包声明的积木不能把本包节点搬到 right', () => {
    registerCapabilityRequests(PKG, [{ kind: 'block', key: 'chart' }])
    expect(declaredZoneForNode(otherPkgType, '')).toBe('center')
  })
})
