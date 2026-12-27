// @vitest-environment node
// H6 V8：右栏 5 套外观预设切换（先立 RED 断言）
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { H6_CANONICAL_TYPES, H6_OPALIAS, H6_PRESET_IDS, resolveH6CanonicalType } from './h6-canonical-alias.ts'
import { applyH6Preset, nodeCodeSpecOf } from './node-code-spec.ts'
import { h6ShellAppearanceOf } from './h6-preset-appearance.ts'
import { h6V5KernelSignature } from './h6-v5-drift-gate.ts'

import { registerH6FixtureCodeSpecs } from './h6-test-fixtures.ts'
registerH6FixtureCodeSpecs()

const ROOT = path.join(__dirname, '..')
const switchModule = () => import('./h6-preset-switch.ts' as string)
const CANONICAL_IDS = H6_CANONICAL_TYPES.map((c) => c.id)

describe('H6 V8 右栏外观预设切换', () => {
  it('1. 仅 canonical 身份与升级节点提供切换；24 旧别名与其它节点不出现', async () => {
    const mod: any = await switchModule()
    for (const id of CANONICAL_IDS) {
      const view = mod.h6PresetSwitchOf(id, {})
      expect(view, id).toBeTruthy()
      expect(view.canonical).toBe(id)
      expect(view.presetId).toBe('fifth')
      expect(mod.h6PresetSwitchOf(id, { h6Canonical: id })).toBeTruthy()
    }
    for (const a of H6_OPALIAS) expect(mod.h6PresetSwitchOf(a.alias, {}), a.alias).toBeNull()
    expect(mod.h6PresetSwitchOf('wb.input-box', { h6Canonical: 'canonical::composer::1' })?.canonical).toBe('canonical::composer::1')
    expect(mod.h6PresetSwitchOf('my.other-node', {})).toBeNull()
  })

  it('2. 5 个选项与现行预设表同序，当前预设读节点标记', async () => {
    const mod: any = await switchModule()
    const view = mod.h6PresetSwitchOf('canonical::composer::1', { h6PresetId: 'deepseek' })
    expect(view.choices.map((c: any) => c.id)).toEqual([...H6_PRESET_IDS])
    expect(view.presetId).toBe('deepseek')
    expect(view.choices.every((c: any) => typeof c.label === 'string' && c.label)).toBe(true)
  })

  it('3. 切换补丁只写 h6PresetId 并清挡路外观，老图颜色与其它字段零改动', async () => {
    const mod: any = await switchModule()
    const data = {
      h6PresetId: 'workbuddy',
      shape: 'tilted',
      title: 'WorkBuddy 输入',
      color: '#123456',
      bgColor: '#654321',
      widgetValues: { placeholder: 'hi' },
    }
    const res = mod.h6PresetSwitchPatch('canonical::composer::1', data, 'trae')
    expect(res.ok).toBe(true)
    expect(res.patch.h6PresetId).toBe('trae')
    expect('shape' in res.patch && res.patch.shape === undefined).toBe(true)
    expect('title' in res.patch && res.patch.title === undefined).toBe(true)
    expect(res.patch.color).toBeUndefined()
    expect(res.patch.bgColor).toBeUndefined()
    expect(res.patch.widgetValues).toBeUndefined()
    const next = { ...data, ...res.patch }
    const expected = applyH6Preset(nodeCodeSpecOf('canonical::composer::1')!, 'trae').shell
    expect(h6ShellAppearanceOf('canonical::composer::1', next)?.shape).toBe(expected.shape)
    expect(h6ShellAppearanceOf('canonical::composer::1', next)?.label).toBe(expected.label)
  })

  it('4. 非法预设与非法身份拒绝，不产生写补丁', async () => {
    const mod: any = await switchModule()
    expect(mod.h6PresetSwitchPatch('canonical::composer::1', {}, 'unknown').ok).toBe(false)
    expect(mod.h6PresetSwitchPatch('wb.input-box', {}, 'trae').ok).toBe(false)
    expect(mod.h6PresetSwitchPatch('my.other-node', {}, 'trae').ok).toBe(false)
  })

  it('5. 5 预设切换不改内核签名', async () => {
    const mod: any = await switchModule()
    for (const id of CANONICAL_IDS) {
      const spec = nodeCodeSpecOf(id)!
      const base = h6V5KernelSignature(spec)
      for (const choice of mod.h6PresetSwitchOf(id, {}).choices) {
        const patch = mod.h6PresetSwitchPatch(id, {}, choice.id)
        expect(patch.ok).toBe(true)
        expect(h6V5KernelSignature(applyH6Preset(spec, choice.id))).toBe(base)
      }
    }
  })

  it('6. 已保存形态不提供外观预设直改按钮（V27 用户裁定：可调项只在节点/编辑态参数树）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'ui-RightPanel.vue'), 'utf8')
    expect(src).not.toContain('data-h6-preset-switch')
    expect(src).not.toContain('h6PresetSwitchPatch')
    expect(src).toContain("emit('update-node-meta'")
  })

  it('7. 画布瓦片与标题吃规范预设外观：切预设后名称与形状同源变化', async () => {
    const { resolveNodeTitle } = (await import('./node-content.ts' as string)) as typeof import('./node-content.ts')
    expect(resolveNodeTitle({ type: 'canonical::conversation::1', data: { h6PresetId: 'trae' } } as any)).toBe('Trae 对话')
    expect(resolveNodeTitle({ type: 'canonical::conversation::1', data: { h6PresetId: 'deepseek' } } as any)).toBe('DeepSeek 对话')
    expect(resolveNodeTitle({ type: 'canonical::conversation::1', data: { title: '我起的名字', h6PresetId: 'trae' } } as any)).toBe('我起的名字')
    const reg = fs.readFileSync(path.join(ROOT, 'src', 'node-registry.ts'), 'utf8')
    expect(reg).toContain('shapeName: _shapeName')
    const tile = fs.readFileSync(path.join(ROOT, 'src', 'node-tile-view.ts'), 'utf8')
    expect(tile).toContain('o.shapeName')
  })

  it('8. 属性栏标题仍订阅修订号，预设切换不再走已保存形态直改', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'ui-RightPanel.vue'), 'utf8')
    expect(src).not.toContain('h6PresetView')
    expect(src).toMatch(/const panelTitle = computed\(\(\) => \{\s*void nodeDataRev\.value/)
  })
})
