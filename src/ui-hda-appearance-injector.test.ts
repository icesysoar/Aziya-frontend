// @vitest-environment jsdom
// H6：作用域注入与 DSH 档 1:1 呈现（先写失败测试，再写实现）
// 证据口径：与 DSH 原版样式/度量逐项对照；不碰 8201 已装实例，不声称真机逐屏截图。
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  HDA_APPEARANCE_PROFILE_IDS, HDA_CANONICAL_SLOTS,
  loadDshProfile,
} from './hda-appearance-registry.ts'
import { checkHdaAppearanceGate } from '../scripts/aziya-gates.mjs'
import {
  buildScopedProfileCss,
  injectScopedProfile,
  isNativeControlException,
  removeScopedProfile,
  scopedProfileDeclarations,
  type ScopedInjectionResult,
} from './ui-hda-appearance-injector.ts'
import { hasDshOriginals } from './test-env-fixtures.ts'

// 隔壁 DSH 仓的原版样式只在开发机在场；干净检出明确跳过这两条逐字对照，
// 其余作用域隔离/原生控件/移除断言不依赖隔壁仓，照常全量执行。
const HAS_DSH_ORIGINALS = hasDshOriginals()
const dshOriginalsIt = it.skipIf(!HAS_DSH_ORIGINALS)

const ROOT = path.resolve(__dirname, '..')
const DSH_ROOT = path.resolve(ROOT, '..', 'DSH')
const STYLE_ATTR = 'data-hda-appearance-scope'
const ID_ATTR = 'data-hda-instance-id'

function parseDecls(body: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of body.split(';')) {
    const line = part.trim()
    if (!line) continue
    const idx = line.indexOf(':')
    if (idx < 0) continue
    out[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim()
  }
  return out
}

function rulesOf(css: string): Array<{ selector: string; declarations: Record<string, string> }> {
  const out: Array<{ selector: string; declarations: Record<string, string> }> = []
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    out.push({ selector: m[1].trim(), declarations: parseDecls(m[2]) })
  }
  return out
}

function selectorsOf(css: string): string[] {
  return rulesOf(css).map((r) => r.selector)
}

function ruleOf(css: string, selector: string): Record<string, string> {
  const hit = rulesOf(css).find((r) => r.selector === selector)
  expect(hit, `未找到规则 ${selector}`).toBeTruthy()
  return hit!.declarations
}

function styleElements(): HTMLStyleElement[] {
  return Array.from(document.querySelectorAll(`style[${STYLE_ATTR}]`))
}

function originalRuleOf(rel: string, selector: string): Record<string, string> {
  const text = fs.readFileSync(path.join(DSH_ROOT, 'src', 'styles', rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].trim() === selector) return parseDecls(m[2])
  }
  throw new Error(`DSH 原版样式未找到 ${rel} :: ${selector}`)
}

/** 按 H2 已登记的 DSH 原版度量 / token 映射，把原版声明逐项映射到壳 --an-* */
function mapDshOriginalDeclaration(prop: string, value: string, dsh = loadDshProfile()): string {
  if (dsh.originalMetrics[prop]) return dsh.originalMetrics[prop]
  return value.replace(/var\((--[a-z0-9-]+)(?:,[^)]*)?\)/gi, (whole, name: string) => {
    return dsh.originalMetrics[name] ?? dsh.tokenMap[name] ?? whole
  })
}

afterEach(() => {
  for (const el of styleElements()) el.remove()
  document.body.innerHTML = ''
})

describe('H6 · 作用域隔离（实例 id 互不串扰 / 同 id 幂等 / 档外样式不出现）', () => {
  it('作用域隔离：两个不同 HDA 实例 id 注入后样式选择器互不串扰、同 id 重复注入幂等、档外样式不会出现', () => {
    const a = injectScopedProfile({ profileId: 'dsh', instanceId: 'hda-dsh-A' })
    const b = injectScopedProfile({ profileId: 'workbuddy', instanceId: 'hda-wb-B' })

    expect(a.ok).toBe(true)
    expect(b.ok).toBe(true)
    expect(a.styleElement).toBeTruthy()
    expect(b.styleElement).toBeTruthy()

    // 两个不同实例 id 的选择器严格隔离：每条规则都带自身实例作用域，绝不出现另一个 id
    const selectorsA = selectorsOf(a.css)
    const selectorsB = selectorsOf(b.css)
    expect(selectorsA.length).toBeGreaterThan(0)
    expect(selectorsB.length).toBeGreaterThan(0)
    for (const sel of selectorsA) {
      expect(sel, `A 选择器必须带自身作用域：${sel}`).toMatch(/^\[data-hda-instance-id="hda-dsh-A"\]/)
      expect(sel, `A 选择器不得串扰 B：${sel}`).not.toContain('hda-wb-B')
    }
    for (const sel of selectorsB) {
      expect(sel, `B 选择器必须带自身作用域：${sel}`).toMatch(/^\[data-hda-instance-id="hda-wb-B"\]/)
      expect(sel, `B 选择器不得串扰 A：${sel}`).not.toContain('hda-dsh-A')
    }
    expect(styleElements()).toHaveLength(2)
    for (const el of styleElements()) {
      const id = el.getAttribute(ID_ATTR)
      expect(id).toBeTruthy()
      expect(el.textContent).toContain(`[data-hda-instance-id="${id}"]`)
      for (const other of styleElements()) {
        if (other !== el) expect(el.textContent).not.toContain(`[data-hda-instance-id="${other.getAttribute(ID_ATTR)}"]`)
      }
    }

    // 宿主元素带上自身实例作用域与档位标记，且不覆写其他宿主
    const hostA = document.createElement('section')
    const hostB = document.createElement('section')
    document.body.append(hostA, hostB)
    injectScopedProfile({ profileId: 'dsh', instanceId: 'hda-dsh-A', host: hostA })
    injectScopedProfile({ profileId: 'workbuddy', instanceId: 'hda-wb-B', host: hostB })
    expect(hostA.getAttribute(ID_ATTR)).toBe('hda-dsh-A')
    expect(hostB.getAttribute(ID_ATTR)).toBe('hda-wb-B')
    expect(hostA.getAttribute('data-hda-appearance-profile')).toBe('dsh')
    expect(hostB.getAttribute('data-hda-appearance-profile')).toBe('workbuddy')

    // 同 id 重复注入幂等：style 元素唯一、CSS 文本逐字节一致、宿主属性不变
    const aAgain = injectScopedProfile({ profileId: 'dsh', instanceId: 'hda-dsh-A', host: hostA })
    expect(aAgain.ok).toBe(true)
    expect(aAgain.styleElement).toBe(a.styleElement)
    expect(aAgain.css).toBe(a.css)
    expect(styleElements()).toHaveLength(2)
    expect(styleElements().filter((el) => el.getAttribute(ID_ATTR) === 'hda-dsh-A')).toHaveLength(1)
    expect(selectorsOf(aAgain.css)).toEqual(selectorsA)

    // 档外样式不会出现：未登记档名 / 旧 preset 名一律判红且不注入任何 style
    for (const bad of ['fifth', 'deepseek', 'DSH', 'dsh ', 'unknown', '']) {
      const before = styleElements().length
      const badResult = injectScopedProfile({ profileId: bad, instanceId: `hda-bad-${bad.trim() || 'empty'}` })
      expect(badResult.ok, `档外 ${bad} 必须判红`).toBe(false)
      expect(badResult.css).toBe('')
      expect(badResult.styleElement).toBeNull()
      expect(badResult.gate.violations.map((v) => v.code)).toContain('UNREGISTERED_PROFILE')
      expect(styleElements()).toHaveLength(before)
    }
    // 档外私有变量 / 裸色值不出现在任何已注入样式中
    const allCss = styleElements().map((el) => el.textContent || '').join('\n')
    expect(allCss).not.toMatch(/(#[\da-f]{3,8}\b|rgba?\(|hsla?\()/i)
    expect(a.css).toContain('--dsw-alias-bg-base: var(--an-card);')
    expect(b.css).not.toContain('--dsw-')
    expect(b.css).not.toContain('--dsh-')
    expect(b.css).not.toContain('var(--an-el-deepseek-accent)')
    expect(a.css).toContain('var(--an-el-deepseek-accent)')
    expect(b.css).toContain('var(--an-el-workbuddy-accent)')
    expect(hostA.getAttribute(ID_ATTR)).toBe('hda-dsh-A')
    expect(hostB.getAttribute(ID_ATTR)).toBe('hda-wb-B')
  })

  it('按档注入：四档按 H1/H2 白名单生成纯作用域 CSS 且全部通过 H5 契约闸', () => {
    for (const profileId of HDA_APPEARANCE_PROFILE_IDS) {
      const css = buildScopedProfileCss(profileId, `hda-${profileId}-1`)
      expect(css, `${profileId} 必须产出 CSS`).toBeTruthy()
      for (const sel of selectorsOf(css)) {
        expect(sel, `${profileId}:${sel}`).toMatch(/^\[data-hda-instance-id="hda-[a-z]+-1"\]/)
      }
      const declarations = scopedProfileDeclarations(profileId, `hda-${profileId}-1`)
      const verdict = checkHdaAppearanceGate({ profileId, declarations })
      expect(verdict.violations, `${profileId} 档内声明必须全部放行`).toEqual([])
      expect(verdict.allow.length).toBeGreaterThan(0)
      expect(css).not.toMatch(/(#[\da-f]{3,8}\b|rgba?\(|hsla?\()/i)
    }
    expect(buildScopedProfileCss('fifth', 'hda-bad-1')).toBe('')
  })
})

describe('H6 · DSH 档 1:1 呈现（原版样式/度量逐项对照）', () => {
  // DSH 四槽原版根选择器 → 原版 CSS 文件（逐项对照来源）
  const DSL_SLOT_SOURCES: Array<{ slot: string; rel: string; selector: string }> = [
    { slot: 'sessionList', rel: 'dsh-sidebar-original.css', selector: '.dsh-sess .root' },
    { slot: 'conversation', rel: 'dsh-chat-original.css', selector: '.dsh-chat .convRoot' },
    { slot: 'conversation', rel: 'dsh-chat-original.css', selector: '.dsh-chat .header' },
    { slot: 'conversation', rel: 'dsh-chat-original.css', selector: '.dsh-chat .mdBody' },
    { slot: 'conversation', rel: 'dsh-chat-original.css', selector: '.dsh-chat .composerStack' },
    { slot: 'composer', rel: 'dsh-inputbar-original.css', selector: '.dsh-in .root' },
    { slot: 'composer', rel: 'dsh-inputbar-original.css', selector: '.dsh-in .dock' },
    { slot: 'composer', rel: 'dsh-inputbar-original.css', selector: '.dsh-in .notice' },
    { slot: 'context', rel: 'dsh-trajectory-original.css', selector: '.dsh-tl .root' },
    { slot: 'context', rel: 'dsh-trajectory-original.css', selector: '.dsh-tl .inner' },
  ]

  dshOriginalsIt('DSH 原版度量与 token 映射逐项落入实例作用域根（与 .build/shell-dsh-tokens.css、dsw-to-an.mjs 对齐）', () => {
    const dsh = loadDshProfile()
    const tokensCss = fs.readFileSync(path.join(DSH_ROOT, '.build', 'shell-dsh-tokens.css'), 'utf8')
    const dswToAn = fs.readFileSync(path.join(DSH_ROOT, 'scripts', 'dsw-to-an.mjs'), 'utf8')
    const scope = '[data-hda-instance-id="hda-dsh-1"]'
    const css = buildScopedProfileCss('dsh', 'hda-dsh-1')
    const root = ruleOf(css, scope)

    for (const [name, target] of Object.entries(dsh.originalMetrics)) {
      expect(root[name], `原版度量 ${name}`).toBe(target)
      if (name.startsWith('--dsh-')) expect(tokensCss).toContain(`${name}:`)
      else expect(dswToAn).toContain(`'${name}':`)
      expect(target).toMatch(/^var\(--an-[a-z0-9-]+\)$/)
    }
    for (const [name, target] of Object.entries(dsh.tokenMap)) {
      expect(root[name], `原版 token ${name}`).toBe(target)
      expect(dswToAn).toContain(`'${name}':`)
      expect(target).toMatch(/^var\(--an-[a-z0-9-]+\)$/)
    }
    const vendorTokensCss = fs.readFileSync(path.join(DSH_ROOT, 'src', 'compiled-vendor', 'assets', 'dsh-tokens.css'), 'utf8')
    expect(vendorTokensCss).toContain('--dsw-radius-xs: 4px;')
    // 原版 px 真值核对（.build/shell-dsh-tokens.css）
    expect(tokensCss).toContain('--dsh-chat-flow-gap: 12px;')
    expect(tokensCss).toContain('--dsh-assistant-block-gap: 16px;')
    expect(tokensCss).toContain('--dsh-composer-dock-inset: 8px;')
    expect(tokensCss).toContain('--dsh-composer-stack-gap: 6px;')
    expect(tokensCss).toContain('--dsh-sidebar-row-padding: 12px;')
    expect(tokensCss).toContain('--dsh-sidebar-inline-padding: 8px;')
    expect(tokensCss).toContain('--dsh-sidebar-label-gap: 6px;')
    expect(tokensCss).toContain('--dsh-trajectory-toolbar-height: 32px;')
  })

  dshOriginalsIt('DSH 四槽原版规则逐项对照：注入后作用域声明 = 原版声明经 H2 映射（零裸色值 / 零未登记私有变量）', () => {
    const dsh = loadDshProfile()
    const css = buildScopedProfileCss('dsh', 'hda-dsh-1')
    const comparisons: Array<Record<string, unknown>> = []
    const seenSlots = new Set<string>()

    for (const { slot, rel, selector } of DSL_SLOT_SOURCES) {
      const scopedSelector = `[data-hda-instance-id="hda-dsh-1"] ${selector}`
      const injected = ruleOf(css, scopedSelector)
      const original = originalRuleOf(rel, selector)
      seenSlots.add(slot)
      expect(Object.keys(injected).length, `${slot} ${selector} 注入规则不得为空`).toBeGreaterThan(0)
      for (const [prop, value] of Object.entries(injected)) {
        expect(original, `${slot} ${selector} 原版必须有 ${prop}`).toHaveProperty(prop)
        const expected = mapDshOriginalDeclaration(prop, original[prop], dsh)
        expect(value, `${rel} ${selector} ${prop}`).toBe(expected)
        expect(value).not.toMatch(/var\(--(?!an-)/)
        expect(value).not.toMatch(/(#[\da-f]{3,8}\b|rgba?\(|hsla?\()/i)
        comparisons.push({ slot, source: `DSH/src/styles/${rel}`, selector, property: prop, originalValue: original[prop], mappedValue: expected, injectedValue: value, match: value === expected })
      }
    }
    expect([...seenSlots].sort()).toEqual([...HDA_CANONICAL_SLOTS].sort())
    expect(comparisons.length).toBeGreaterThan(40)

    // 真壳 1:1 对照证据落盘（可复核；不触碰 8201 已装实例，不声称真机逐屏截图）
    if (process.env.H6_WRITE_EVIDENCE === '1') {
      const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '')
      const dir = path.join(ROOT, '.scratch', 'verify-aziya', `${stamp}-H6-dsh`)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'dsh-1to1-comparison.json'), JSON.stringify({
        generatedAt: new Date().toISOString(),
        profileId: 'dsh',
        instanceId: 'hda-dsh-1',
        method: 'DSH 原版样式/度量 vs 注入后作用域样式逐项对照（静态可验证；非真机逐屏截图）',
        registeredOriginalMetricCount: Object.keys(dsh.originalMetrics).length,
        registeredTokenMapCount: Object.keys(dsh.tokenMap).length,
        comparedDeclarations: comparisons.length,
        allMatched: comparisons.every((c) => c.match === true),
        comparisons,
      }, null, 2), 'utf8')
      fs.writeFileSync(path.join(dir, 'scoped-dsh.css'), css, 'utf8')
    }
  })

  it('DSH 原生控件例外严格限定 H2 登记范围：注入样式不覆盖 input/select/textarea，例外声明经 H5 闸放行', () => {
    const dsh = loadDshProfile()
    const result = injectScopedProfile({ profileId: 'dsh', instanceId: 'hda-dsh-native' })
    expect(result.ok).toBe(true)

    // 例外集合与 H2 完全一致，且每条声明过 H5 原生控件例外闸
    expect(Object.keys(result.nativeControlExceptions).sort()).toEqual(Object.keys(dsh.nativeControlExceptions).sort())
    const nativeDecls = Object.entries(result.nativeControlExceptions).flatMap(([node, scope]) =>
      scope.components.flatMap((component) => scope.tags.map((tag) => ({
        kind: 'native-control', node, component, renderAlias: scope.renderAlias, tag,
      }))),
    )
    const gate = checkHdaAppearanceGate({ profileId: 'dsh', declarations: nativeDecls })
    expect(gate.violations).toEqual([])
    expect(gate.allow.length).toBe(nativeDecls.length)

    expect(isNativeControlException('dsh', 'dsh.start', 'dshStart__TimelineAnnotations', '_dshH', 'textarea')).toBe(true)
    expect(isNativeControlException('dsh', 'dsh.chat', 'dshChat__Board', 'h', 'input')).toBe(false)
    expect(isNativeControlException('dsh', 'dsh.engine', 'dshEngine__Board', '_dshH', 'input')).toBe(false)
    expect(isNativeControlException('workbuddy', 'dsh.start', 'dshStart__TimelineAnnotations', '_dshH', 'textarea')).toBe(false)

    // 注入的规则不含原生表单标签选择器，不覆写原生控件
    for (const sel of selectorsOf(result.css)) {
      expect(sel).not.toMatch(/(^|[\s>+~])(input|select|textarea)(\b|$)/i)
    }
    // 档外原生控件例外不放行
    const out = checkHdaAppearanceGate({ profileId: 'trae', declarations: [nativeDecls[0]] })
    expect(out.violations.map((v) => v.code)).toContain('NATIVE_CONTROL_OUT_OF_PROFILE')
  })

  it('removeScopedProfile 仅移除指定实例样式，不影响其他实例', () => {
    const a: ScopedInjectionResult = injectScopedProfile({ profileId: 'dsh', instanceId: 'hda-dsh-rm-A' })
    const b: ScopedInjectionResult = injectScopedProfile({ profileId: 'evox', instanceId: 'hda-evox-rm-B' })
    expect(styleElements()).toHaveLength(2)
    expect(removeScopedProfile('hda-dsh-rm-A')).toBe(true)
    expect(styleElements().map((el) => el.getAttribute(ID_ATTR))).toEqual(['hda-evox-rm-B'])
    expect(b.styleElement?.isConnected).toBe(true)
    expect(a.styleElement?.isConnected).toBe(false)
    expect(removeScopedProfile('hda-dsh-rm-A')).toBe(false)
  })
})
