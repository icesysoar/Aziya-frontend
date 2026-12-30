// @vitest-environment jsdom
// S15：HDA 作用域外观注入的明/暗/高对比随壳切换（纯加法扩展；先写失败测试，再写实现）
// 纪律：仅引用壳语义 token（var(--an-*)）；零硬编码色值 / 零私有 CSS 变量；按 HDA 实例 id 严格隔离。
import { afterEach, describe, expect, it } from 'vitest'
import { HDA_APPEARANCE_PROFILE_IDS } from './hda-appearance-registry.ts'
import { checkHdaAppearanceGate } from '../scripts/aziya-gates.mjs'
import {
  HDA_APPEARANCE_THEME_ATTR,
  HDA_APPEARANCE_THEME_MODES,
  HDA_INSTANCE_SCOPE_ATTR,
  buildScopedProfileCss,
  buildScopedProfileThemeCss,
  injectScopedProfile,
  removeScopedProfile,
  resolveHdaAppearanceThemeMode,
  scopedProfileThemeDeclarations,
} from './ui-hda-appearance-injector.ts'

const STYLE_ATTR = 'data-hda-appearance-scope'
const SHELL_VAR_ONLY = /^var\(--an-[a-z0-9-]+\)$/
const RAW_COLOR_RE = /(#[\da-f]{3,8}\b|rgba?\(|hsla?\()/i
const PRIVATE_VAR_RE = /var\(--(?!an-)/

function rulesOf(css: string): Array<{ selector: string; declarations: Record<string, string> }> {
  const out: Array<{ selector: string; declarations: Record<string, string> }> = []
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const declarations: Record<string, string> = {}
    for (const part of m[2].split(';')) {
      const line = part.trim()
      if (!line) continue
      const idx = line.indexOf(':')
      if (idx < 0) continue
      declarations[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim()
    }
    out.push({ selector: m[1].trim(), declarations })
  }
  return out
}

function styleElements(): HTMLStyleElement[] {
  return Array.from(document.querySelectorAll(`style[${STYLE_ATTR}]`))
}

afterEach(() => {
  for (const el of styleElements()) el.remove()
  document.body.innerHTML = ''
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute(HDA_APPEARANCE_THEME_ATTR)
})

describe('S15 · 作用域隔离与随壳切换', () => {
  it('作用域隔离：明/暗/高对比主题规则按 HDA 实例 id 隔离，不串扰其他实例', () => {
    const hostA = document.createElement('section')
    const hostB = document.createElement('section')
    document.body.append(hostA, hostB)

    const a = injectScopedProfile({ profileId: 'dsh', instanceId: 'hda-theme-A', themeMode: 'shell', host: hostA })
    const b = injectScopedProfile({ profileId: 'workbuddy', instanceId: 'hda-theme-B', themeMode: 'shell', host: hostB })

    expect(a.ok).toBe(true)
    expect(b.ok).toBe(true)
    expect(a.themeMode).toBe('shell')
    expect(b.themeMode).toBe('shell')
    expect(a.styleElement).toBeTruthy()
    expect(b.styleElement).toBeTruthy()

    const rulesA = rulesOf(a.css)
    const rulesB = rulesOf(b.css)
    expect(rulesA.length).toBeGreaterThan(0)
    expect(rulesB.length).toBeGreaterThan(0)
    for (const r of rulesA) {
      expect(r.selector).toMatch(/^\[data-hda-instance-id="hda-theme-A"\]/)
      expect(r.selector).not.toContain('hda-theme-B')
      for (const value of Object.values(r.declarations)) {
        expect(value).not.toMatch(RAW_COLOR_RE)
        expect(value).not.toMatch(PRIVATE_VAR_RE)
        if (r.selector.includes(':where(:root[data-theme=')) expect(value, `${r.selector} → ${value}`).toMatch(SHELL_VAR_ONLY)
      }
    }
    for (const r of rulesB) {
      expect(r.selector).toMatch(/^\[data-hda-instance-id="hda-theme-B"\]/)
      expect(r.selector).not.toContain('hda-theme-A')
      for (const value of Object.values(r.declarations)) {
        expect(value).not.toMatch(RAW_COLOR_RE)
        expect(value).not.toMatch(PRIVATE_VAR_RE)
        if (r.selector.includes(':where(:root[data-theme=')) expect(value, `${r.selector} → ${value}`).toMatch(SHELL_VAR_ONLY)
      }
    }
    expect(rulesA.filter((r) => r.selector.includes(':where(:root[data-theme=')).length).toBe(15)
    expect(rulesB.filter((r) => r.selector.includes(':where(:root[data-theme=')).length).toBe(15)
    expect(a.css).toContain(':root[data-theme="warm-paper"]')
    expect(a.css).toContain(':root[data-theme="bolt-dark"]')
    expect(a.css).toContain(':root[data-theme="high-contrast"]')
    expect(a.css).not.toContain('hda-theme-B')
    expect(b.css).not.toContain('hda-theme-A')
    expect(a.css).not.toMatch(RAW_COLOR_RE)
    expect(a.css).not.toMatch(PRIVATE_VAR_RE)
    expect(b.css).not.toMatch(RAW_COLOR_RE)
    expect(b.css).not.toMatch(PRIVATE_VAR_RE)

    expect(styleElements()).toHaveLength(2)
    for (const el of styleElements()) {
      expect(el.getAttribute(HDA_APPEARANCE_THEME_ATTR)).toBe('shell')
      expect(el.textContent).toContain(`[${HDA_INSTANCE_SCOPE_ATTR}="${el.getAttribute(HDA_INSTANCE_SCOPE_ATTR)}"]`)
      for (const other of styleElements()) {
        if (other !== el) expect(el.textContent).not.toContain(`[${HDA_INSTANCE_SCOPE_ATTR}="${other.getAttribute(HDA_INSTANCE_SCOPE_ATTR)}"]`)
      }
    }
    expect(hostA.getAttribute(HDA_APPEARANCE_THEME_ATTR)).toBe('shell')
    expect(hostB.getAttribute(HDA_APPEARANCE_THEME_ATTR)).toBe('shell')

    const aAgain = injectScopedProfile({ profileId: 'dsh', instanceId: 'hda-theme-A', themeMode: 'shell', host: hostA })
    expect(aAgain.ok).toBe(true)
    expect(aAgain.styleElement).toBe(a.styleElement)
    expect(aAgain.css).toBe(a.css)
    expect(styleElements()).toHaveLength(2)

    const gate = checkHdaAppearanceGate({ profileId: 'dsh', declarations: a.declarations })
    expect(gate.violations, '主题声明必须全部经 H5 契约闸放行').toEqual([])
  })

  it('明/暗/高对比三档随壳 data-theme 切换，仅引用壳语义 token', () => {
    expect([...HDA_APPEARANCE_THEME_MODES]).toEqual(['light', 'dark', 'high-contrast'])
    expect(resolveHdaAppearanceThemeMode('warm-paper')).toBe('light')
    expect(resolveHdaAppearanceThemeMode('bolt-dark')).toBe('dark')
    expect(resolveHdaAppearanceThemeMode('high-contrast')).toBe('high-contrast')
    expect(resolveHdaAppearanceThemeMode('sepia')).toBeNull()

    for (const profileId of HDA_APPEARANCE_PROFILE_IDS) {
      const instanceId = `hda-${profileId}-theme`
      const cssByMode = HDA_APPEARANCE_THEME_MODES.map((mode) =>
        buildScopedProfileThemeCss(profileId, instanceId, mode),
      )
      expect(new Set(cssByMode).size, `${profileId} 三档主题 CSS 必须可区分`).toBe(3)
      for (const [i, mode] of HDA_APPEARANCE_THEME_MODES.entries()) {
        const css = cssByMode[i]
        expect(css, `${profileId}:${mode}`).toBeTruthy()
        expect(css).toContain(`[${HDA_INSTANCE_SCOPE_ATTR}="${instanceId}"]`)
        expect(css).not.toMatch(RAW_COLOR_RE)
        expect(css).not.toMatch(PRIVATE_VAR_RE)
        for (const r of rulesOf(css)) {
          expect(r.selector).toMatch(new RegExp(`^\\[data-hda-instance-id="${instanceId}"\\]`))
          for (const value of Object.values(r.declarations)) expect(value).toMatch(SHELL_VAR_ONLY)
        }
        const declarations = scopedProfileThemeDeclarations(profileId, instanceId, mode)
        expect(declarations.length).toBeGreaterThan(0)
        const verdict = checkHdaAppearanceGate({ profileId, declarations })
        expect(verdict.violations, `${profileId}:${mode} 主题声明越权`).toEqual([])
      }
    }

    // 壳 data-theme 三态切换：只读判定 + 对应模式规则生效
    const expected: Array<[string, string]> = [
      ['warm-paper', 'light'],
      ['bolt-dark', 'dark'],
      ['high-contrast', 'high-contrast'],
    ]
    for (const [shellTheme, mode] of expected) {
      document.documentElement.setAttribute('data-theme', shellTheme)
      const r = injectScopedProfile({ profileId: 'evox', instanceId: 'hda-evox-shell', themeMode: 'shell' })
      expect(r.ok).toBe(true)
      expect(r.shellThemeMode).toBe(mode)
      expect(r.css).toContain(`:root[data-theme="${shellTheme}"]`)
      expect(r.css).toContain(`[data-hda-instance-id="hda-evox-shell"]`)
    }
  })

  it('非法主题模式 / 非法实例 id / 档外 profile 判红，缺省调用逐字节保持既有行为', () => {
    const before = styleElements().length
    for (const bad of ['sepia', 'DARK', '', 'auto', 123, {}, null]) {
      const r = injectScopedProfile({ profileId: 'dsh', instanceId: 'hda-bad-theme', themeMode: bad })
      expect(r.ok, `主题模式 ${String(bad)} 必须判红`).toBe(false)
      expect(r.css).toBe('')
      expect(r.styleElement).toBeNull()
      expect(styleElements().length).toBe(before)
    }
    const badId = injectScopedProfile({ profileId: 'dsh', instanceId: 'bad id!', themeMode: 'shell' })
    expect(badId.ok).toBe(false)
    expect(badId.css).toBe('')
    const badProfile = injectScopedProfile({ profileId: 'fifth', instanceId: 'hda-bad-profile', themeMode: 'shell' })
    expect(badProfile.ok).toBe(false)
    expect(badProfile.gate.violations.map((v) => v.code)).toContain('UNREGISTERED_PROFILE')

    const legacy = injectScopedProfile({ profileId: 'trae', instanceId: 'hda-trae-legacy' })
    expect(legacy.ok).toBe(true)
    expect(legacy.themeMode).toBeNull()
    expect(legacy.css).toBe(buildScopedProfileCss('trae', 'hda-trae-legacy'))
    expect(legacy.css).not.toContain(':root[data-theme=')
  })

  it('同 id 切换主题模式复用同一 style 元素，仅移除指定实例', () => {
    const a1 = injectScopedProfile({ profileId: 'trae', instanceId: 'hda-switch-A', themeMode: 'light' })
    const b = injectScopedProfile({ profileId: 'evox', instanceId: 'hda-switch-B', themeMode: 'high-contrast' })
    expect(a1.ok).toBe(true)
    expect(b.ok).toBe(true)
    expect(styleElements()).toHaveLength(2)

    const a2 = injectScopedProfile({ profileId: 'trae', instanceId: 'hda-switch-A', themeMode: 'high-contrast' })
    expect(a2.ok).toBe(true)
    expect(a2.styleElement).toBe(a1.styleElement)
    expect(a2.styleElement?.getAttribute(HDA_APPEARANCE_THEME_ATTR)).toBe('high-contrast')
    expect(a2.css).not.toBe(a1.css)
    expect(styleElements()).toHaveLength(2)
    expect(a2.css).not.toContain('hda-switch-B')
    expect(b.styleElement?.isConnected).toBe(true)

    expect(removeScopedProfile('hda-switch-A')).toBe(true)
    expect(styleElements().map((el) => el.getAttribute(HDA_INSTANCE_SCOPE_ATTR))).toEqual(['hda-switch-B'])
    expect(b.styleElement?.isConnected).toBe(true)
  })
})
