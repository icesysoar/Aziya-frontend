import { describe, expect, it } from 'vitest'
import { setLocale, useI18n } from './ui-i18n.ts'

const { locale } = useI18n()

describe('界面语言默认中文', () => {
  it('无本地记录时默认中文，不按浏览器语言切英文', () => {
    expect(locale.value).toBe('zh-CN')
  })

  it('设置页传 zh/en 简写也能切到对应语言', () => {
    setLocale('en')
    expect(locale.value).toBe('en-US')
    setLocale('zh')
    expect(locale.value).toBe('zh-CN')
  })
})
