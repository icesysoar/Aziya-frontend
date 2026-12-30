// @vitest-environment jsdom
// H4：外观档消费者用例（用户可见行为层：加载档位 → 呈现 → 保存/同步重载后不丢）
//
// RED 证据：.scratch/verify-aziya/111229-H4-red/red.log
//   （真壳尚未注入外观档：用户可见 DOM 上不存在 [data-hda-appearance-profile]，故呈现层判红）
//
// H9：呈现层已强化为真壳 Vue 组件的用户可见 DOM 断言（加载档位 → 呈现 → 保存/同步重载后不丢）；
// 原有等价断言层逐条保留，在其上追加 [data-hda-appearance-profile] / [data-hda-instance-id]、
// 作用域注入样式与档位标题的 DOM 断言；老实例零属性增加。
import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import RightPanel from './ui-RightPanel.vue'
import {
  BLUEPRINT_HDA_PARAM_KEY, bindVariantAppearance, blueprintAssetIdentityOf, blueprintInternalNameOf,
  hdaTypeIdOfDef, initialBlueprintHdaMeta, normalizeBlueprintAppearance,
  readBlueprintHdaMeta, variantAppearanceBindingsOf, withBlueprintHdaMeta,
} from './blueprint-hda.ts'
import {
  HDA_APPEARANCE_PROFILE_IDS, HDA_CANONICAL_SLOTS, HDA_METRIC_WHITELIST,
  HDA_PANEL_VARIANT_IDS, HDA_PROFILE_ACCENT_TOKENS, HDA_SEMANTIC_TOKEN_ROLES,
  getHdaAppearanceProfile, isAllowedHdaMetric, isAllowedHdaPanelVariant,
  loadDshProfile, validateHdaAppearanceProfile,
  type HdaAppearanceProfile,
} from './hda-appearance-registry.ts'
import {
  HDA_APPEARANCE_PROFILE_ATTR, HDA_APPEARANCE_STYLE_ATTR, HDA_INSTANCE_SCOPE_ATTR,
  buildScopedProfileCss, injectScopedProfile, removeScopedProfile,
} from './ui-hda-appearance-injector.ts'
import { hdaShellAppearanceAttrsOf, hdaShellAppearanceBindingOf } from './ui-hda-appearance-shell.ts'
import { isShellTokenColor } from './node-appearance-contract.ts'
import { canonicalBlueprintDef } from './node-blueprint-ref.ts'
import { handleWorkflowMetaRoutes } from '../node-packages/routes/core/routes-workflow.ts'

const SHELL_TOKEN_RE = /^var\(--an-[a-z0-9-]+\)$/
const PRIVATE_OR_RAW_COLOR_RE = /(#[\da-f]{3,8}\b|rgba?\(|hsla?\(|var\(--(?!an-))/i

/** 消费者从档位解析出的用户可见呈现描述（语义 token / 度量 / 面板变体 / 档位标识） */
function visibleAppearanceOf(profileId: unknown): HdaAppearanceProfile {
  const id = normalizeBlueprintAppearance(profileId)
  expect(id, `外观档 ${String(profileId)} 必须在 H1 四档闭表内`).not.toBeNull()
  const profile = id === 'dsh' ? loadDshProfile() : getHdaAppearanceProfile(id)
  expect(profile, `外观档 ${String(profileId)} 必须可加载`).toBeTruthy()
  expect(validateHdaAppearanceProfile(profile!)).toEqual([])
  return profile!
}

/** 呈现层等价断言：档位解析出的语义 token / 度量 / 面板变体均落在壳白名单，且用户可区分四档 */
function assertPresentation(profile: HdaAppearanceProfile) {
  expect(profile.label.length).toBeGreaterThan(0)
  expect(profile.workflow.length).toBeGreaterThan(0)
  expect(profile.page.length).toBeGreaterThan(0)
  expect(profile.sourcePanels.length).toBeGreaterThan(0)

  // 语义 token：角色闭表 + 壳 --an-* token，零硬编码色值、零私有变量
  expect(Object.keys(profile.semanticTokens).sort()).toEqual([...HDA_SEMANTIC_TOKEN_ROLES].sort())
  for (const [role, value] of Object.entries(profile.semanticTokens)) {
    expect(HDA_SEMANTIC_TOKEN_ROLES, `${profile.id}.${role}`).toContain(role)
    expect(value, `${profile.id}.${role}`).toMatch(SHELL_TOKEN_RE)
    expect(isShellTokenColor(value)).toBe(true)
    expect(value).not.toMatch(PRIVATE_OR_RAW_COLOR_RE)
  }
  expect(profile.accentToken).toBe(HDA_PROFILE_ACCENT_TOKENS[profile.id])
  expect(profile.semanticTokens.accent).toBe(profile.accentToken)

  // 度量与面板变体：用户可见的密度/圆角/间距/面板组合全部来自壳白名单
  expect(profile.metrics.density).toBe('normal')
  expect(profile.metrics.radius).toBe('md')
  expect(profile.metrics.skin).toBe('standard')
  for (const [key, value] of Object.entries(profile.metrics)) {
    expect(isAllowedHdaMetric(key, value), `${profile.id}.${key}=${value}`).toBe(true)
  }
  expect(HDA_METRIC_WHITELIST.keys).toEqual(expect.arrayContaining(Object.keys(profile.metrics)))
  expect(profile.panelVariants.length).toBeGreaterThan(0)
  expect(profile.panelVariants).toEqual(expect.arrayContaining([...HDA_CANONICAL_SLOTS]))
  for (const variant of profile.panelVariants) {
    expect(isAllowedHdaPanelVariant(variant), `${profile.id}:${variant}`).toBe(true)
  }
  expect(JSON.stringify(profile)).not.toMatch(PRIVATE_OR_RAW_COLOR_RE)
}

function routeCtx(store: Record<string, unknown>, method: string, path: string, json: Record<string, unknown>) {
  const out: { code?: number; body?: Record<string, unknown> } = {}
  const ctx = {
    method, path, q: new Map(), json,
    res: {},
    send: (_res: unknown, code: number, obj: Record<string, unknown>) => { out.code = code; out.body = obj },
    objectInfoPayload: () => ({}),
    subgraphsStore: store,
    persistSubgraphs: () => {},
    WORKFLOWS_ROOT: '', pageWorkflows: {}, getPageWf: () => null,
  }
  handleWorkflowMetaRoutes(ctx as never)
  return out
}

function blueprintWithAppearance(profileId: string, typeVersion = 2) {
  const def = {
    id: 'bp_consumer', name: '外观蓝图', display_name: '外观蓝图', category: '用户', version: 2,
    inputs: [{ id: 'in_1', label: '输入' }],
    outputs: [],
    nodes: [{
      id: 'n1', type: 'canonical::session-list::1',
      data: { widgetValues: { title: '对话列表' }, appearanceProfile: profileId },
    }],
    links: [],
  }
  return withBlueprintHdaMeta(def, {
    ...initialBlueprintHdaMeta('user', '1.2.0'),
    typeVersion,
    appearanceProfile: normalizeBlueprintAppearance(profileId)!,
  })
}

/** 真壳右栏的外观预览块（与原 bridge 用例同一形状） */
const DOM_PREVIEW = {
  ok: true, presetId: 'fifth', issues: [],
  blocks: [{ type: 'canonical::session-list::1', label: '会话列表', presetId: 'fifth', widgetValues: {} }],
}

/** 把蓝图定义挂成真壳 HDA 容器节点（data.subgraph / bpLatest 与 node-blueprint-ref 水合形状一致） */
function hdaNodeOfDef(def: unknown, variantId?: string) {
  const d = def as Record<string, unknown>
  return {
    id: String(d.id || 'bp_consumer'),
    type: 'canonical::session-list::1',
    data: {
      title: '对话列表',
      subgraph: {
        id: d.id, name: d.name, version: d.version, params: d.params,
        nodes: d.nodes, links: d.links, inputs: d.inputs, outputs: d.outputs,
      },
      bpLatest: def,
      ...(variantId !== undefined ? { variantId } : {}),
      widgetValues: { title: '对话列表' },
    },
  }
}

/** 挂载真实壳 RightPanel 并切到「外观预览」页，返回用户可见 DOM */
async function mountVisibleHdaAppearance(node: unknown) {
  setActivePinia(createPinia())
  const w = mount(RightPanel, {
    attachTo: document.body,
    props: {
      nodes: [], nodeDefs: {}, panelMode: 'node',
      blueprintSelf: { node: node as never, appPreview: DOM_PREVIEW },
      appPreview: DOM_PREVIEW, renderAppBlock: () => null,
    },
  })
  const tab = w.findAll('.rsp-tab').find((b) => b.text().includes('外观预览'))
  expect(tab, '真壳右栏应有「外观预览」页签').toBeTruthy()
  tab!.trigger('click')
  await flushPromises()
  const host = w.find('[data-hda-app-preview]')
  expect(host.exists(), '真壳右栏应呈现 [data-hda-app-preview] 容器').toBe(true)
  return { w, host }
}

/** 用户可见 DOM 断言：档位标记、实例作用域、注入样式、档位标题与槽位标题 */
async function expectVisibleAppearanceDom(node: unknown, profileId: string, profile: HdaAppearanceProfile) {
  const binding = hdaShellAppearanceBindingOf(node)
  expect(binding, `真壳节点应解析出外观档 ${profileId}`).toBeTruthy()
  expect(binding!.profileId).toBe(profileId)
  const { w, host } = await mountVisibleHdaAppearance(node)
  expect(host.attributes(HDA_APPEARANCE_PROFILE_ATTR)).toBe(profileId)
  expect(host.attributes(HDA_INSTANCE_SCOPE_ATTR)).toBe(binding!.instanceId)
  expect(hdaShellAppearanceAttrsOf(node)).toEqual({
    [HDA_INSTANCE_SCOPE_ATTR]: binding!.instanceId,
    [HDA_APPEARANCE_PROFILE_ATTR]: profileId,
  })
  const style = document.head.querySelector(
    `style[${HDA_APPEARANCE_STYLE_ATTR}][${HDA_INSTANCE_SCOPE_ATTR}="${binding!.instanceId}"]`,
  )
  expect(style, '真壳文档头应注入该实例作用域样式').toBeTruthy()
  expect(style!.getAttribute(HDA_APPEARANCE_PROFILE_ATTR)).toBe(profileId)
  expect(style!.textContent).toBe(buildScopedProfileCss(profileId, binding!.instanceId))
  expect(style!.textContent).not.toMatch(PRIVATE_OR_RAW_COLOR_RE)
  for (const sel of (style!.textContent || '').matchAll(/([^{}]+)\{/g)) {
    expect(sel[1].trim(), '注入选择器必须在实例作用域内').toMatch(/^\[data-hda-instance-id="/)
  }
  // 用户可见文本：档位标题 + 板块槽位标题
  expect(w.find('[data-hda-appearance-label]').exists(), '档位标题应可见').toBe(true)
  expect(w.find('[data-hda-appearance-label]').text()).toBe(profile.label)
  expect(w.text()).toContain('会话列表')
  return { w, host, instanceId: binding!.instanceId, style: style! }
}

export async function testHdaProfileRendersAndRoundtrips() {
  const store: Record<string, unknown> = {}
  const previews: Record<string, HdaAppearanceProfile> = {}

  for (const id of HDA_APPEARANCE_PROFILE_IDS) {
    // 1) 加载档位：四档闭表逐一解析成完整档描述符
    const profile = visibleAppearanceOf(id)
    assertPresentation(profile)
    previews[id] = profile

    // 2) 呈现：等价断言层 + 真壳用户可见 DOM 断言（档位标记、作用域样式、档位标题）
    //    档位解析出的语义 token / 度量 / 面板变体呈现描述可稳定复现，四档强调色与面板变体可区分
    expect(visibleAppearanceOf(readBlueprintHdaMeta(blueprintWithAppearance(id)).appearanceProfile))
      .toEqual(profile)
    const presented = await expectVisibleAppearanceDom(
      hdaNodeOfDef(blueprintWithAppearance(id)), id, profile,
    )
    const presentedAttrs = { ...presented.host.attributes() }
    const presentedCss = presented.style.textContent
    const presentedLabel = presented.w.find('[data-hda-appearance-label]').text()
    presented.w.unmount()

    // 3) 保存/同步重载后档位不丢、typeVersion 不变、呈现描述与用户可见 DOM 一致
    const def = blueprintWithAppearance(id, 2)
    const out = routeCtx(store, 'POST', '/api/subgraph/sync', {
      id: 'bp_consumer', name: '外观蓝图', definition: def,
    })
    expect(out.code).toBe(200)
    const saved = canonicalBlueprintDef(store.bp_consumer as Record<string, unknown>, 'bp_consumer')!
    expect(readBlueprintHdaMeta(saved).appearanceProfile).toBe(id)
    expect(readBlueprintHdaMeta(saved).typeVersion).toBe(2)
    expect((saved.params as any)[BLUEPRINT_HDA_PARAM_KEY].appearanceProfile).toBe(id)
    expect(hdaTypeIdOfDef(saved)).toBe('user::外观蓝图::2')
    expect(blueprintAssetIdentityOf(saved).typeVersion).toBe(2)
    expect(blueprintInternalNameOf(readBlueprintHdaMeta(saved), '外观蓝图')).toBe('user::外观蓝图::2')

    // 同步后再保存一次（切档不升版），重载后呈现描述与保存前逐字段相同
    const reloadedDef = canonicalBlueprintDef(JSON.parse(JSON.stringify(saved)))!
    const out2 = routeCtx(store, 'POST', '/api/subgraph/save', {
      id: 'bp_consumer', name: '外观蓝图', subgraph: reloadedDef,
    })
    expect(out2.code).toBe(200)
    const reloaded = canonicalBlueprintDef(store.bp_consumer as Record<string, unknown>, 'bp_consumer')!
    expect(readBlueprintHdaMeta(reloaded).appearanceProfile).toBe(id)
    expect(readBlueprintHdaMeta(reloaded).typeVersion).toBe(2)
    expect(visibleAppearanceOf(readBlueprintHdaMeta(reloaded).appearanceProfile)).toEqual(profile)
    const reloadedDom = await expectVisibleAppearanceDom(hdaNodeOfDef(reloaded), id, profile)
    expect(reloadedDom.host.attributes()).toEqual(presentedAttrs)
    expect(reloadedDom.style.textContent).toBe(presentedCss)
    expect(reloadedDom.w.find('[data-hda-appearance-label]').text()).toBe(presentedLabel)
    reloadedDom.w.unmount()
    removeScopedProfile(reloadedDom.instanceId)
  }

  // 四档呈现描述确实互不相同的用户可见区分：accent 语义 token 与面板变体集合各有差异
  expect(Object.keys(previews).sort()).toEqual(['dsh', 'evox', 'trae', 'workbuddy'])
  expect(new Set(HDA_APPEARANCE_PROFILE_IDS.map((id) => previews[id].accentToken)).size).toBe(4)
  expect(new Set(HDA_APPEARANCE_PROFILE_IDS.map((id) => previews[id].label)).size).toBe(4)
  expect(previews.workbuddy.panelVariants).toEqual(expect.arrayContaining(['workbench.taskList', 'workbench.agentChat']))
  expect(previews.trae.panelVariants).toEqual(expect.arrayContaining([...HDA_PANEL_VARIANT_IDS]))
  // DSH 第一档加载后还带原版度量 / token 映射 / 原生控件例外，且全量只引用壳语义 token
  const dsh = loadDshProfile()
  expect(dsh.metrics.gap).toBe('var(--an-space-3)')
  expect(dsh.originalMetrics['--dsh-chat-flow-gap']).toBe('var(--an-space-3)')
  expect(dsh.tokenMap['--dsw-alias-bg-base']).toBe('var(--an-card)')
  expect(Object.keys(dsh.nativeControlExceptions).sort()).toEqual(['dsh.chat', 'dsh.input', 'dsh.sessions', 'dsh.start'])
  expect(dsh.legacyPresetId).toBe('deepseek')
  expect(JSON.stringify({ originalMetrics: dsh.originalMetrics, tokenMap: dsh.tokenMap }))
    .not.toMatch(PRIVATE_OR_RAW_COLOR_RE)
}

describe('H4 外观档消费者（用户可见行为层）', () => {
  it('testHdaProfileRendersAndRoundtrips', testHdaProfileRendersAndRoundtrips)

  it('H7 一份 HDA 四变体在真壳逐屏呈现四档，实例作用域互不串扰', async () => {
    const base = {
      id: 'bp_hda_four', name: '四变体外观', display_name: '四变体外观', category: '用户', version: 2,
      inputs: [], outputs: [], nodes: [], links: [],
      params: { __hda: { variants: [
        { id: 'v.dsh', name: 'DSH', widgetValues: {} },
        { id: 'v.workbuddy', name: 'WorkBuddy', widgetValues: {} },
        { id: 'v.evox', name: 'EvoX', widgetValues: {} },
        { id: 'v.trae', name: 'Trae', widgetValues: {} },
      ] } },
    }
    const bound = bindVariantAppearance(base)
    const bindings = variantAppearanceBindingsOf(bound)
    expect(bindings.map((b) => b.profileId)).toEqual([...HDA_APPEARANCE_PROFILE_IDS])
    for (const b of bindings) {
      const node = hdaNodeOfDef(bound, b.variantId)
      const profile = visibleAppearanceOf(b.profileId)
      const dom = await expectVisibleAppearanceDom(node, b.profileId, profile)
      expect(dom.instanceId).toBe(b.instanceId)
      expect(dom.style.textContent).toBe(buildScopedProfileCss(b.profileId, b.instanceId))
      // 本实例样式不串扰其他变体
      for (const other of bindings) {
        if (other.instanceId !== b.instanceId) {
          expect(dom.style.textContent).not.toContain(`[data-hda-instance-id="${other.instanceId}"]`)
        }
      }
      dom.w.unmount()
      removeScopedProfile(b.instanceId)
    }
  })

  it('无外观档的老实例零属性增加、零注入、零档位标题', async () => {
    const legacy = {
      id: 'bp_legacy', name: '老蓝图', display_name: '老蓝图', category: '用户', version: 1,
      inputs: [], outputs: [], nodes: [], links: [],
    }
    expect(readBlueprintHdaMeta(legacy).appearanceProfile).toBeUndefined()
    expect(variantAppearanceBindingsOf(legacy)).toEqual([])
    const node = hdaNodeOfDef(legacy)
    expect(hdaShellAppearanceAttrsOf(node)).toEqual({})
    expect(hdaShellAppearanceBindingOf(node)).toBeNull()
    const { w, host } = await mountVisibleHdaAppearance(node)
    expect(host.attributes(HDA_APPEARANCE_PROFILE_ATTR)).toBeUndefined()
    expect(host.attributes(HDA_INSTANCE_SCOPE_ATTR)).toBeUndefined()
    expect(w.findAll('[data-hda-appearance-label]')).toHaveLength(0)
    expect(document.head.querySelector('style[data-hda-appearance-scope]')).toBeNull()
    w.unmount()
  })
})
