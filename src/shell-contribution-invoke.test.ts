// @vitest-environment jsdom
// 第 5 步菜单动作通道：word → pkg 解析（真查贡献表，不靠前缀猜）+ 经后端 invoke 路由调用。
import { afterEach, describe, expect, it, vi } from 'vitest'
import { pkgOfWord } from './shell-contribution-invoke.ts'
import { registerMenuContribution, unregisterMenuContributionsByPkg } from './node-mode-slots.ts'

const PROBE = 'invoke-probe'
afterEach(() => { unregisterMenuContributionsByPkg(PROBE) })

describe('菜单贡献 word → 包 id 解析', () => {
  it('已登记的词解析出包 id', () => {
    registerMenuContribution(PROBE, { word: `${PROBE}.say`, context: 'node', slot: 'custom', kind: 'action', label: '打个招呼' })
    expect(pkgOfWord(`${PROBE}.say`)).toBe(PROBE)
  })

  it('未登记的词返回 null，不靠前缀猜包', () => {
    expect(pkgOfWord('never.registered')).toBeNull()
    expect(pkgOfWord('')).toBeNull()
  })

  it('跨包同名后缀不串：词带别的包前缀查不到本包', () => {
    registerMenuContribution(PROBE, { word: `${PROBE}.say`, context: 'node', slot: 'custom', kind: 'action', label: 'x' })
    expect(pkgOfWord('other-pkg.say')).toBeNull()
  })
})
