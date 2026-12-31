import { describe, expect, it } from 'vitest'
import {
  APPEARANCE_FALLBACK_SCOPES,
  listAppearancePages,
  registerAppearancePage,
  resolveAppearanceScope,
} from './core-appearance-registry.ts'
import { scopeBlockCss } from '../node-packages/h6-canonical-nodes/boards.mjs'
import { compileAppearanceCss } from '../node-packages/h6-canonical-nodes/block-appearance.mjs'

describe('core-appearance-registry：登记 / 注销 / 回落', () => {
  it('1. 登记幂等：同 pageId 重复登记不重复计数，label 覆盖', () => {
    const unA = registerAppearancePage('page-a', { label: '页面甲' })
    const unAgain = registerAppearancePage('page-a')
    expect(listAppearancePages().filter((p) => p.pageId === 'page-a')).toHaveLength(1)
    expect(listAppearancePages().find((p) => p.pageId === 'page-a')!.label).toBe('page-a')
    unAgain()
    // 同 id 重复登记覆盖 label 且不重复计数；后一笔注销即移除条目
    expect(listAppearancePages().map((p) => p.pageId)).not.toContain('page-a')
    unA()
    expect(listAppearancePages().map((p) => p.pageId)).not.toContain('page-a')
  })

  it('2. 注销：只删自己那笔，重复注销安全，不同 pageId 互不影响', () => {
    const unA = registerAppearancePage('page-x')
    registerAppearancePage('page-y')
    unA()
    unA() // 重复注销不报错
    const ids = listAppearancePages().map((p) => p.pageId)
    expect(ids).not.toContain('page-x')
    expect(ids).toContain('page-y')
    listAppearancePages().find((p) => p.pageId === 'page-y') // 存在性检查，留给下一用例清理
  })

  it('3. listAppearancePages 是只读快照：改快照不回写注册表', () => {
    const un = registerAppearancePage('page-snap')
    const snap = listAppearancePages()
    ;(snap as unknown as Array<{ pageId: string; label: string }>).push({ pageId: 'fake', label: 'fake' })
    expect(listAppearancePages().map((p) => p.pageId)).toContain('page-snap')
    expect(listAppearancePages().map((p) => p.pageId)).not.toContain('fake')
    un()
  })

  it('4. resolveAppearanceScope：已登记页面返回自身；未登记回落原板块名（旧行为零变化）', () => {
    const un = registerAppearancePage('settings-page')
    expect(resolveAppearanceScope('settings-page')).toBe('settings-page')
    expect(resolveAppearanceScope('bogus-page')).toBe('bogus-page')
    for (const block of APPEARANCE_FALLBACK_SCOPES) {
      expect(resolveAppearanceScope(block)).toBe(block)
    }
    un()
  })
})

describe('作用域编译：旧作用域不变 + 新作用域生效', () => {
  it('5. scopeBlockCss 不传 scopeId：选择器仍限定在板块名作用域（向后兼容）', () => {
    const css = scopeBlockCss('.card, .title { color: red; }', 'composer')
    expect(css).toContain('[data-h6-block-appearance="composer"] .card')
    expect(css).toContain('[data-h6-block-appearance="composer"] .title')
    expect(css).not.toContain('settings-page')
  })

  it('6. scopeBlockCss 传 scopeId：选择器改用新作用域 id', () => {
    const css = scopeBlockCss('.card { color: red; }', 'composer', 'settings-page')
    expect(css).toContain('[data-h6-block-appearance="settings-page"] .card')
    expect(css).not.toContain('[data-h6-block-appearance="composer"]')
  })

  it('7. compileAppearanceCss 不传 scopeId：tokens 规则落在板块名作用域（向后兼容）', () => {
    const css = compileAppearanceCss({ tokens: { accent: '#ff0000' } }, 'sessionList')
    expect(css).toContain('[data-h6-block-appearance="sessionList"]')
    expect(css).toContain('--an-wb-accent:#ff0000')
    expect(css).not.toContain('settings-page')
  })

  it('8. compileAppearanceCss 传 scopeId：tokens 与 regions/elements 规则均落在新作用域', () => {
    const css = compileAppearanceCss(
      {
        tokens: { accent: '#00ff00' },
        regions: { composerInput: { css: { color: '#ff0000' } } },
        elements: { 'session.item': { css: { 'font-size': '14px' } } },
      },
      'composer',
      'settings-page',
    )
    expect(css).toContain('[data-h6-block-appearance="settings-page"]{--an-wb-accent:#00ff00}')
    expect(css).toContain('[data-h6-block-appearance="settings-page"] [data-az-region="composerInput"]{color:#ff0000}')
    expect(css).toContain('[data-h6-block-appearance="settings-page"] [data-az-el="session.item"]{font-size:14px}')
    expect(css).not.toContain('[data-h6-block-appearance="composer"]')
  })

  it('9. 元素圆角档取自壳设计 token，不在包内硬编码像素值', () => {
    const css = compileAppearanceCss(
      { elements: { 'composer.btn.send': { geometry: { radius: 'pill' } }, 'session.item': { geometry: { radius: 'md' } } } },
      'composer',
    )
    expect(css).toContain('[data-h6-block-appearance="composer"] [data-az-el="composer.btn.send"]{border-radius:var(--an-radius-pill)}')
    expect(css).toContain('[data-h6-block-appearance="composer"] [data-az-el="session.item"]{border-radius:var(--an-radius-md)}')
    expect(css).not.toMatch(/border-radius:\d+px/)
  })
})