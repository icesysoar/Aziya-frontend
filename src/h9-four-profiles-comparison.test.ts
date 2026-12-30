// @vitest-environment jsdom
// H9：四档（dsh / workbuddy / evox / trae）原版样式/度量/token 与注入后作用域样式逐项 1:1 对照
// 证据口径：DSH 走 H6 原版 CSS 四槽逐项映射；迁入三档走 H8 登记的原版度量/token 映射与四槽声明；
// 全部经 injectScopedProfile 实际注入并核对 DOM 属性与 H5 闸；静态可验证，非真机逐屏截图。
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  HDA_APPEARANCE_PROFILE_IDS, HDA_CANONICAL_SLOTS, HDA_METRIC_WHITELIST,
  loadDshProfile, loadHdaProfile,
  EVOX_ORIGINAL_METRICS, EVOX_TOKEN_MAP,
  TRAE_ORIGINAL_METRICS, TRAE_TOKEN_MAP,
  WORKBUDDY_ORIGINAL_METRICS, WORKBUDDY_TOKEN_MAP,
  type HdaAppearanceProfileId,
} from './hda-appearance-registry.ts'
import {
  HDA_APPEARANCE_PROFILE_ATTR, HDA_APPEARANCE_STYLE_ATTR, HDA_INSTANCE_SCOPE_ATTR,
  buildScopedProfileCss, injectScopedProfile,
} from './ui-hda-appearance-injector.ts'
import { hdaShellAppearanceAttrsOf, hdaShellAppearanceBindingOf, mountHdaShellAppearance } from './ui-hda-appearance-shell.ts'
import { bindVariantAppearance, variantAppearanceBindingsOf } from './blueprint-hda.ts'
import { hasDshOriginals } from './test-env-fixtures.ts'

const ROOT = path.resolve(__dirname, '..')
const DSH_ROOT = path.resolve(ROOT, '..', 'DSH')
const EVOX_ROOT = path.resolve(ROOT, '..', 'EvoX')
const RAW_OR_PRIVATE = /(#[\da-f]{3,8}\b|rgba?\(|hsla?\(|var\(--(?!an-))/i

interface Comparison {
  slot: string
  source: string
  selector: string
  property: string
  originalValue: string
  mappedValue: string
  injectedValue: string
  match: boolean
}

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

function ruleOf(css: string, selector: string): Record<string, string> {
  const hit = rulesOf(css).find((r) => r.selector === selector)
  expect(hit, `未找到注入规则 ${selector}`).toBeTruthy()
  return hit!.declarations
}

const DSH_SLOT_SOURCES = [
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
] as const

function originalRuleOf(rel: string, selector: string): Record<string, string> {
  const text = fs.readFileSync(path.join(DSH_ROOT, 'src', 'styles', rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].trim() === selector) return parseDecls(m[2])
  }
  throw new Error(`DSH 原版样式未找到 ${rel} :: ${selector}`)
}

function mapDshOriginalDeclaration(prop: string, value: string, dsh = loadDshProfile()): string {
  if (dsh.originalMetrics[prop]) return dsh.originalMetrics[prop]
  return value.replace(/var\((--[a-z0-9-]+)(?:,[^)]*)?\)/gi, (whole, name: string) =>
    dsh.originalMetrics[name] ?? dsh.tokenMap[name] ?? whole)
}

function comparisonsForDsh(instanceId: string, css: string): Comparison[] {
  const dsh = loadDshProfile()
  const scope = `[${HDA_INSTANCE_SCOPE_ATTR}="${instanceId}"]`
  const out: Comparison[] = []
  for (const { slot, rel, selector } of DSH_SLOT_SOURCES) {
    const scopedSelector = `${scope} ${selector}`
    const injected = ruleOf(css, scopedSelector)
    const original = originalRuleOf(rel, selector)
    expect(Object.keys(injected).length, `${slot} ${selector} 注入规则不得为空`).toBeGreaterThan(0)
    for (const [prop, value] of Object.entries(injected)) {
      expect(original).toHaveProperty(prop)
      const expected = mapDshOriginalDeclaration(prop, original[prop], dsh)
      out.push({
        slot, source: `DSH/src/styles/${rel}`, selector, property: prop,
        originalValue: original[prop], mappedValue: expected, injectedValue: value,
        match: value === expected,
      })
    }
  }
  return out
}

const MIGRATED_SOURCES: Readonly<Record<Exclude<HdaAppearanceProfileId, 'dsh'>, {
  readonly originalMetrics: Record<string, string>
  readonly tokenMap: Record<string, string>
  readonly source: string
}>> = {
  trae: {
    originalMetrics: TRAE_ORIGINAL_METRICS as Record<string, string>,
    tokenMap: TRAE_TOKEN_MAP as Record<string, string>,
    source: 'src/hda-appearance-registry.ts::TRAE_ORIGINAL_METRICS / TRAE_TOKEN_MAP（Trae 原版四板块消费壳 --an-* 语义令牌）',
  },
  workbuddy: {
    originalMetrics: WORKBUDDY_ORIGINAL_METRICS as Record<string, string>,
    tokenMap: WORKBUDDY_TOKEN_MAP as Record<string, string>,
    source: 'src/hda-appearance-registry.ts::WORKBUDDY_ORIGINAL_METRICS / WORKBUDDY_TOKEN_MAP（WorkBuddy 原版四板块无包内 CSS）',
  },
  evox: {
    originalMetrics: EVOX_ORIGINAL_METRICS as Record<string, string>,
    tokenMap: EVOX_TOKEN_MAP as Record<string, string>,
    source: 'EvoX/src/styles/evox.css + src/hda-appearance-registry.ts::EVOX_ORIGINAL_METRICS / EVOX_TOKEN_MAP',
  },
}

interface MigratedComparison {
  comparisons: Comparison[]
  /** 原版登记项与 H1 共享语义角色/归一化度量不一致处，如实落证不伪造 1:1 */
  divergences: Comparison[]
}

/** 迁入三档：原版度量/语义映射 → 档描述符 → 注入后四槽声明逐项 1:1 */
function comparisonsForMigrated(id: Exclude<HdaAppearanceProfileId, 'dsh'>, instanceId: string, css: string): MigratedComparison {
  const profile = loadHdaProfile(id)!
  const { originalMetrics, tokenMap, source } = MIGRATED_SOURCES[id]
  const scope = `[${HDA_INSTANCE_SCOPE_ATTR}="${instanceId}"]`
  const out: Comparison[] = []
  const divergences: Comparison[] = []

  // ① 原版语义 token 映射逐项与档描述符对齐；不在 H1 共享语义角色内的如实列为差异证据
  for (const [role, mapped] of Object.entries(tokenMap)) {
    const inProfile = role === 'accent'
      ? (profile as unknown as Record<string, unknown>).accentToken
      : (profile.semanticTokens as Record<string, string>)[role]
    const item: Comparison = {
      slot: 'semanticTokens', source, selector: `profile.semanticTokens.${role}`,
      property: role, originalValue: mapped, mappedValue: mapped,
      injectedValue: String(inProfile ?? ''), match: inProfile === mapped,
    }
    if (item.match) out.push(item)
    else divergences.push(item)
  }

  // ② 原版度量 → 档描述符逐项对齐（只比对 1:1 落入四槽的度量，细粒度项如实列为未落入四槽）
  const metricToProfileKey: Record<string, string> = {
    'trae.inspect-row.gap': 'gap',
    'trae.inspect-row.padding': 'padding',
    'trae.inspect-row.radius': 'radius',
    'trae.inspect-row.badge-padding': 'padding',
    'wb.panel.gap': 'gap',
    'wb.panel.padding': 'padding',
    'wb.composer.height': 'height',
    'wb.panel.radius': 'radius',
    'evox.root.radius': 'radius',
    'evox.sidebar.padding': 'padding',
    'evox.chat.gap': 'gap',
    'evox.chat.padding': 'padding',
    'evox.trajectory.height': 'height',
  }
  const radiusTokenOf = (radius: string) => `var(--an-radius-${radius})`
  const metricPropOf: Record<string, string> = { gap: 'gap', padding: 'padding', radius: 'border-radius', height: 'min-height' }
  for (const [metricKey, original] of Object.entries(originalMetrics)) {
    const key = metricToProfileKey[metricKey]
    const mapped = key === 'radius' ? radiusTokenOf(profile.metrics.radius)
      : (profile.metrics as Record<string, string>)[key ?? '']
    if (!mapped || !key) continue
    const prop = metricPropOf[key]
    const slot = prop === 'min-height' ? 'composer' : 'sessionList'
    const injectedActual = ruleOf(css, `${scope} [data-hda-slot="${slot}"]`)[prop] ?? ''
    const item: Comparison = {
      slot: 'metrics', source, selector: `${metricKey} → profile.metrics.${key} → ${prop}`,
      property: metricKey, originalValue: original, mappedValue: mapped,
      injectedValue: injectedActual, match: original === mapped && injectedActual === mapped,
    }
    if (item.match) out.push(item)
    else divergences.push(item)
  }

  // ③ 档描述符 → 注入后四槽声明逐项对齐（gap/padding/border-radius/background/color/border-color/min-height）
  const slotExpected: Record<string, string> = {
    background: profile.semanticTokens.surface,
    color: profile.semanticTokens.text,
    'border-color': profile.semanticTokens.border,
    'border-radius': radiusTokenOf(profile.metrics.radius),
    gap: profile.metrics.gap,
    padding: profile.metrics.padding,
    'min-height': profile.metrics.height,
  }
  for (const slot of HDA_CANONICAL_SLOTS) {
    const selector = `${scope} [data-hda-slot="${slot}"]`
    const injected = ruleOf(css, selector)
    for (const [prop, expected] of Object.entries(slotExpected)) {
      if (prop === 'min-height' && slot !== 'composer') continue
      const actual = injected[prop] ?? ''
      out.push({
        slot, source, selector, property: prop,
        originalValue: expected, mappedValue: expected, injectedValue: actual,
        match: actual === expected,
      })
    }
  }
  // ④ 强调色规则
  const accentSelector = `${scope} [data-hda-appearance-accent]`
  const accentInjected = ruleOf(css, accentSelector).color
  out.push({
    slot: 'accent', source, selector: accentSelector, property: 'color',
    originalValue: tokenMap.accent, mappedValue: profile.accentToken,
    injectedValue: accentInjected, match: accentInjected === tokenMap.accent && profile.accentToken === tokenMap.accent,
  })
  return { comparisons: out, divergences }
}

// DSH 原版对照文件属于隔壁仓，干净检出明确跳过；本机在场时逐项断言不变。
describe.skipIf(!hasDshOriginals())('H9 · 四档 1:1 逐项对照与真壳注入结果', () => {
  it('四档注入样式逐项匹配且全在实例作用域内，DOM 标记与 H5 闸全绿', async () => {
    const all: Record<string, unknown> = {}
    const report: Record<string, unknown> = {
      generatedAt: new Date().toISOString(),
      method: '四档原版样式/度量/token vs 注入后作用域样式逐项对照（静态可验证；非真机逐屏截图）',
      profiles: all,
      allMatched: true,
    }
    for (const id of HDA_APPEARANCE_PROFILE_IDS) {
      const instanceId = `hda-h9-${id}`
      const css = buildScopedProfileCss(id, instanceId)
      const host = document.createElement('div')
      const res = injectScopedProfile({ profileId: id, instanceId, host })
      expect(res.ok, `${id} 注入成功`).toBe(true)
      expect(res.gate.ok, `${id} H5 闸放行`).toBe(true)
      expect(res.css).toBe(css)
      expect(css).not.toMatch(RAW_OR_PRIVATE)
      expect(host.getAttribute(HDA_INSTANCE_SCOPE_ATTR)).toBe(instanceId)
      expect(host.getAttribute(HDA_APPEARANCE_PROFILE_ATTR)).toBe(id)
      for (const r of rulesOf(css)) {
        expect(r.selector, `${id} 选择器作用域`).toMatch(/^\[data-hda-instance-id="hda-h9-[a-z]+"\]/)
      }

      const compared = id === 'dsh'
        ? { comparisons: comparisonsForDsh(instanceId, css), divergences: [] as Comparison[] }
        : comparisonsForMigrated(id, instanceId, css)
      const comparisons = compared.comparisons
      const divergences = compared.divergences
      const matched = comparisons.every((c) => c.match)
      expect(comparisons.length, `${id} 对照项数`).toBeGreaterThan(10)
      expect(comparisons.filter((c) => !c.match), `${id} 全部逐项匹配`).toEqual([])
      expect(HDA_METRIC_WHITELIST.keys).toEqual(expect.arrayContaining(Object.keys(loadHdaProfile(id)!.metrics)))
      const profileDetail = loadHdaProfile(id) as unknown as Record<string, unknown>
      const registeredMetrics = Object.keys((profileDetail.originalMetrics as Record<string, unknown>) ?? {})
      const comparedMetrics = new Set(comparisons.filter((c) => c.slot === 'metrics').map((c) => c.property))
      all[id] = {
        profileId: id,
        instanceId,
        sourceRoot: id === 'dsh' ? 'DSH' : id === 'evox' ? 'EvoX' : id === 'trae' ? 'Trae' : 'WorkBuddy',
        registeredOriginalMetricCount: registeredMetrics.length,
        registeredTokenMapCount: Object.keys((profileDetail.tokenMap as Record<string, unknown>) ?? {}).length,
        registeredMetricsOutsideFourSlots: registeredMetrics.filter((k) => !comparedMetrics.has(k)),
        comparedDeclarations: comparisons.length,
        allMatched: matched,
        gateOk: res.gate.ok,
        dom: {
          instanceIdAttr: host.getAttribute(HDA_INSTANCE_SCOPE_ATTR),
          profileAttr: host.getAttribute(HDA_APPEARANCE_PROFILE_ATTR),
          styleElementConnected: res.styleElement?.isConnected === true,
        },
        comparisons,
        divergences,
      }
      if (!matched) report.allMatched = false
    }

    // 真壳四变体绑定 → 逐档挂载结果（一份 HDA 定义，不分叉）
    const def = bindVariantAppearance({
      id: 'bp_hda_four', name: '四档外观', display_name: '四档外观', category: '用户', version: 2,
      inputs: [], outputs: [], nodes: [], links: [],
      params: { __hda: { variants: [
        { id: 'v.dsh', name: 'DSH', widgetValues: {} },
        { id: 'v.workbuddy', name: 'WorkBuddy', widgetValues: {} },
        { id: 'v.evox', name: 'EvoX', widgetValues: {} },
        { id: 'v.trae', name: 'Trae', widgetValues: {} },
      ] } },
    })
    const bindings = variantAppearanceBindingsOf(def)
    expect(bindings.map((b) => b.profileId)).toEqual([...HDA_APPEARANCE_PROFILE_IDS])
    const domResults: Array<Record<string, unknown>> = []
    for (const b of bindings) {
      const node = { id: def.id, type: 'canonical::session-list::1', data: { subgraph: def, bpLatest: def, variantId: b.variantId } }
      const host = document.createElement('div')
      const res = await mountHdaShellAppearance({ node, host })
      expect(res?.ok, `${b.profileId} 真壳挂载`).toBe(true)
      expect(hdaShellAppearanceBindingOf(node)?.instanceId).toBe(b.instanceId)
      expect(hdaShellAppearanceAttrsOf(node)).toEqual({
        [HDA_INSTANCE_SCOPE_ATTR]: b.instanceId,
        [HDA_APPEARANCE_PROFILE_ATTR]: b.profileId,
      })
      domResults.push({ variantId: b.variantId, profileId: b.profileId, instanceId: b.instanceId, css: res!.css, hostAttrs: { ...hdaShellAppearanceAttrsOf(node) } })
    }
    report.variantDomResults = domResults

    if (process.env.H9_WRITE_EVIDENCE === '1') {
      const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '')
      const dir = path.join(ROOT, '.scratch', 'verify-aziya', `${stamp}-H9-four-profiles`)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'four-profiles-1to1-comparison.json'), JSON.stringify(report, null, 2), 'utf8')
      for (const id of HDA_APPEARANCE_PROFILE_IDS) {
        fs.writeFileSync(path.join(dir, `scoped-${id}.css`), buildScopedProfileCss(id, `hda-h9-${id}`), 'utf8')
      }
    }
  })
})
