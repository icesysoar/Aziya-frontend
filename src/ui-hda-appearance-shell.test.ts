// @vitest-environment jsdom
// H9：真壳 HDA 实例容器（画布蓝图壳 + 右栏外观预览）的加法接线断言
import { describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
// 先加载节点注册表：避免 ui-store ⇄ node-registry ⇄ container-node 的循环在动态 import 时撞上 markRaw(undefined)
import './node-registry.ts'
import {
  HDA_APPEARANCE_PROFILE_ATTR, HDA_APPEARANCE_STYLE_ATTR, HDA_INSTANCE_SCOPE_ATTR,
  buildScopedProfileCss, removeScopedProfile,
} from './ui-hda-appearance-injector.ts'
import {
  hdaShellAppearanceAttrsOf, hdaShellAppearanceBindingOf, hdaShellAppearanceLabelOf,
  mountHdaShellAppearance, unmountHdaShellAppearance,
} from './ui-hda-appearance-shell.ts'
import { bindVariantAppearance, variantAppearanceBindingsOf } from './blueprint-hda.ts'
import { HDA_APPEARANCE_PROFILE_IDS, HDA_APPEARANCE_PROFILES } from './hda-appearance-registry.ts'

const baseDef = {
  id: 'bp_shell_h9', name: '真壳外观蓝图', display_name: '真壳外观蓝图', category: '用户', version: 2,
  inputs: [], outputs: [], nodes: [], links: [],
  params: { __hda: { variants: [
    { id: 'v.dsh', name: 'DSH', widgetValues: {} },
    { id: 'v.workbuddy', name: 'WorkBuddy', widgetValues: {} },
    { id: 'v.evox', name: 'EvoX', widgetValues: {} },
    { id: 'v.trae', name: 'Trae', widgetValues: {} },
  ] } },
}

function nodeOf(def: Record<string, unknown>, variantId?: string) {
  return {
    id: String(def.id),
    type: 'canonical::session-list::1',
    data: {
      title: '对话列表',
      subgraph: { id: def.id, name: def.name, version: def.version, params: def.params, nodes: def.nodes, links: def.links, inputs: def.inputs, outputs: def.outputs },
      bpLatest: def,
      ...(variantId !== undefined ? { variantId } : {}),
      widgetValues: { title: '对话列表' },
    },
  }
}

describe('H9 真壳外观档接线（纯函数与 DOM）', () => {
  it('四变体绑定逐档解析出稳定实例 id、档位标记与档位标题', () => {
    const def = bindVariantAppearance(baseDef)
    const bindings = variantAppearanceBindingsOf(def)
    expect(bindings.map((b) => b.profileId)).toEqual([...HDA_APPEARANCE_PROFILE_IDS])
    for (const b of bindings) {
      const node = nodeOf(def, b.variantId)
      expect(hdaShellAppearanceBindingOf(node)).toEqual({
        instanceId: b.instanceId, profileId: b.profileId, variantId: b.variantId,
      })
      expect(hdaShellAppearanceAttrsOf(node)).toEqual({
        [HDA_INSTANCE_SCOPE_ATTR]: b.instanceId,
        [HDA_APPEARANCE_PROFILE_ATTR]: b.profileId,
      })
      expect(hdaShellAppearanceLabelOf(node)).toBe(HDA_APPEARANCE_PROFILES[b.profileId].label)
    }
  })

  it('无外观档老实例零属性、零标题、零注入；mount/unmount 幂等且不串扰', async () => {
    const legacy = { id: 'bp_old', name: '老蓝图', display_name: '老蓝图', category: '用户', version: 1, inputs: [], outputs: [], nodes: [], links: [] }
    const node = nodeOf(legacy)
    expect(hdaShellAppearanceBindingOf(node)).toBeNull()
    expect(hdaShellAppearanceAttrsOf(node)).toEqual({})
    expect(hdaShellAppearanceLabelOf(node)).toBe('')
    const host = document.createElement('div')
    expect(await mountHdaShellAppearance({ node, host })).toBeNull()
    expect(host.attributes.length).toBe(0)
    expect(await unmountHdaShellAppearance(node)).toBe(false)

    const def = bindVariantAppearance(baseDef)
    const b = variantAppearanceBindingsOf(def)[2]
    const tagged = nodeOf(def, b.variantId)
    const r1 = await mountHdaShellAppearance({ node: tagged, host })
    const r2 = await mountHdaShellAppearance({ node: tagged, host })
    expect(r1?.ok).toBe(true)
    expect(r2?.ok).toBe(true)
    expect(r1?.styleElement).toBe(r2?.styleElement)
    expect(r1?.css).toBe(buildScopedProfileCss(b.profileId, b.instanceId))
    expect(host.getAttribute(HDA_INSTANCE_SCOPE_ATTR)).toBe(b.instanceId)
    expect(host.getAttribute(HDA_APPEARANCE_PROFILE_ATTR)).toBe(b.profileId)
    expect(await unmountHdaShellAppearance(tagged)).toBe(true)
    expect(document.head.querySelector(`style[${HDA_APPEARANCE_STYLE_ATTR}][${HDA_INSTANCE_SCOPE_ATTR}="${b.instanceId}"]`)).toBeNull()
  })

  it('画布 HDA 实例容器：带档容器带作用域属性并注入样式，老实例零属性增加', async () => {
    setActivePinia(createPinia())
    const NodeBlueprintContainer = (await import('./node-blueprint-container-node.ts')).default
    const def = bindVariantAppearance(baseDef)
    for (const b of variantAppearanceBindingsOf(def)) {
      const node = nodeOf(def, b.variantId)
      const w = mount(NodeBlueprintContainer, { props: { id: b.instanceId, data: node.data, selected: false } })
      await flushPromises()
      const root = w.find('.alpha-node')
      expect(root.attributes(HDA_INSTANCE_SCOPE_ATTR)).toBe(b.instanceId)
      expect(root.attributes(HDA_APPEARANCE_PROFILE_ATTR)).toBe(b.profileId)
      const style = document.head.querySelector(`style[${HDA_APPEARANCE_STYLE_ATTR}][${HDA_INSTANCE_SCOPE_ATTR}="${b.instanceId}"]`)
      expect(style?.textContent).toBe(buildScopedProfileCss(b.profileId, b.instanceId))
      w.unmount()
      removeScopedProfile(b.instanceId)
    }
    const legacy = nodeOf({ id: 'bp_old_canvas', name: '老蓝图', display_name: '老蓝图', category: '用户', version: 1, inputs: [], outputs: [], nodes: [], links: [] })
    const w = mount(NodeBlueprintContainer, { props: { id: 'old_canvas_1', data: legacy.data, selected: false } })
    expect(w.find('.alpha-node').attributes(HDA_INSTANCE_SCOPE_ATTR)).toBeUndefined()
    expect(w.find('.alpha-node').attributes(HDA_APPEARANCE_PROFILE_ATTR)).toBeUndefined()
    w.unmount()
  })
})
