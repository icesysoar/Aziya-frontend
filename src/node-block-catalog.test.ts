// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  BLOCK_KINDS, clearOfficialBlock, isOfficialBlock, listBlockDefs,
  listOfficialBlocks, lookupBlockDef, registerOfficialBlock, validateBlockDeclaration,
} from './node-block-catalog.ts'
import { assessCapability } from './node-capability-requests.ts'

const PROBE = 'table'

afterEach(() => {
  for (const kind of listOfficialBlocks()) clearOfficialBlock(kind)
})

describe('官方积木目录', () => {
  it('六类标准积木都在目录里，且各有字段/渲染契约/落栏规则', () => {
    expect([...BLOCK_KINDS]).toEqual(['list', 'details', 'table', 'log', 'form', 'chart'])
    const defs = listBlockDefs()
    expect(defs.length).toBe(BLOCK_KINDS.length)
    for (const kind of BLOCK_KINDS) {
      const def = lookupBlockDef(kind)
      expect(def, `${kind} 应在目录里`).not.toBeNull()
      expect(def!.fields.length).toBeGreaterThan(0)
      expect(def!.render.widget).toBeTruthy()
      expect(def!.render.target).toBeTruthy()
      expect(['left', 'center', 'right', 'bottom']).toContain(def!.zone)
    }
  })

  it('查不存在的积木返回 null，不凭空造一个', () => {
    expect(lookupBlockDef('no-such-block')).toBeNull()
  })

  it('声明校验：合法过；未知 kind / 空标题 / 非法落栏 / 字段类型非法各自判红', () => {
    expect(validateBlockDeclaration({ kind: 'table', title: '任务表', zone: 'center' })).toEqual([])
    expect(validateBlockDeclaration({ kind: 'no-such', title: 'x' })[0]).toMatch(/kind/)
    expect(validateBlockDeclaration({ kind: 'table', title: '' })[0]).toMatch(/title/)
    expect(validateBlockDeclaration({ kind: 'table', title: 'x', zone: 'nowhere' })[0]).toMatch(/zone/)
    expect(validateBlockDeclaration({ kind: 'table', title: 'x', fields: [{ name: 'a', type: 'weird' }] })[0]).toMatch(/字段/)
  })
})

describe('目录与能力缺口共读同一判据', () => {
  it('目录默认不启用任何积木：声明 table 仍是缺口，写明具体类型名', () => {
    expect(listOfficialBlocks()).toEqual([])
    const a = assessCapability({ kind: 'block', key: PROBE })
    expect(a.available).toBe(false)
    expect(a.status).toBe('pending')
    expect(a.applyEntry).toBeTruthy()
  })

  it('启用某类积木后，声明它即 available；其它类不受影响', () => {
    registerOfficialBlock('table')
    expect(isOfficialBlock('table')).toBe(true)
    expect(assessCapability({ kind: 'block', key: 'table' }).available).toBe(true)
    expect(assessCapability({ kind: 'block', key: 'chart' }).available).toBe(false)
  })

  it('注销后回到缺口，删包即净不残留', () => {
    const off = registerOfficialBlock('table')
    expect(assessCapability({ kind: 'block', key: PROBE }).available).toBe(true)
    off()
    expect(isOfficialBlock('table')).toBe(false)
    expect(assessCapability({ kind: 'block', key: PROBE }).available).toBe(false)
  })
})
