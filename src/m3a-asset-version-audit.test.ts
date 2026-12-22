// @vitest-environment node
// M3-a 运行时：装载期别名表同步 + 工作流版本体检（如实播报、不静默改写文档）
import { describe, expect, it } from 'vitest'
import { auditAssetVersions, syncAssetVersionRegistry } from './shell-asset-version-runtime.ts'
import { SHELL_AGENT_VERSION } from './shell-agent-asset.ts'

describe('M3-a 装载期版本表同步', () => {
  it('壳内置 shell.agent 默认登记当前版本', () => {
    const reg = syncAssetVersionRegistry()
    expect(reg.currentVersion('shell.agent')).toBe(SHELL_AGENT_VERSION)
  })

  it('defs 里同一基类的多个版本：最高版为当前，旧版收成别名', () => {
    const reg = syncAssetVersionRegistry({
      'my.hello::1.0.0': {},
      'my.hello::2.0.0': {},
      'my.hello::1.5.0': {},
    })
    expect(reg.currentVersion('my.hello')).toBe('2.0.0')
    expect(reg.resolve('my.hello::1.0.0')).toEqual({ base: 'my.hello', version: '2.0.0', upgraded: true, known: true })
    expect(reg.resolve('my.hello::1.5.0')?.upgraded).toBe(true)
    expect(reg.resolve('my.hello::2.0.0')?.upgraded).toBe(false)
  })

  it('def.assetVersion 也进版本表', () => {
    const reg = syncAssetVersionRegistry({ 'shell.agent': { assetVersion: SHELL_AGENT_VERSION } })
    expect(reg.currentVersion('shell.agent')).toBe(SHELL_AGENT_VERSION)
  })
})

describe('M3-a 工作流载入体检', () => {
  it('版本一致 → 不打扰（无提示）', () => {
    const nodes = [{ id: 'a', type: 'shell.agent', data: { assetVersion: SHELL_AGENT_VERSION } }]
    const out = auditAssetVersions(nodes, () => ({ assetVersion: SHELL_AGENT_VERSION }))
    expect(out).toEqual({ text: '', count: 0 })
  })

  it('文档资产版本落后 → 如实提示，且绝不改写文档', () => {
    const nodes = [{ id: 'a', type: 'shell.agent', data: { assetVersion: '0.9.0' } }]
    const out = auditAssetVersions(nodes, () => ({ assetVersion: SHELL_AGENT_VERSION }))
    expect(out.count).toBe(1)
    expect(out.text).toContain('v0.9.0')
    expect(out.text).toContain('当前 v' + SHELL_AGENT_VERSION)
    expect(out.text).toContain('未自动改写文档')
    expect(nodes[0].data.assetVersion).toBe('0.9.0')
  })

  it('旧版类型引用 → 提示已解析到当前版本', () => {
    const defs = { 'my.hello::1.0.0': {}, 'my.hello::2.0.0': {} }
    const nodes = [{ id: 'n', type: 'my.hello::1.0.0', data: {} }]
    const out = auditAssetVersions(nodes, () => null, defs)
    expect(out.count).toBe(1)
    expect(out.text).toContain('my.hello::1.0.0')
    expect(out.text).toContain('2.0.0')
  })

  it('未登记的版本 → 如实报未登记、节点可能不显示（不猜）', () => {
    const defs = { 'my.hello::2.0.0': {} }
    const nodes = [{ id: 'n', type: 'my.hello::9.9.9', data: {} }]
    const out = auditAssetVersions(nodes, () => null, defs)
    expect(out.count).toBe(1)
    expect(out.text).toContain('版本未登记')
  })

  it('文档标了资产版本但当前定义未声明 → 如实提示', () => {
    const nodes = [{ id: 'n', type: 'pkg.foo', data: { assetVersion: '1.0.0' } }]
    const out = auditAssetVersions(nodes, () => ({}))
    expect(out.count).toBe(1)
    expect(out.text).toContain('当前定义未声明版本')
  })

  it('超过 3 处时文案只列前 3 条 + 总数，不刷屏', () => {
    const nodes = [1, 2, 3, 4, 5].map((i) => ({ id: `a${i}`, type: 'shell.agent', data: { assetVersion: '0.1.0' } }))
    const out = auditAssetVersions(nodes, () => ({ assetVersion: SHELL_AGENT_VERSION }))
    expect(out.count).toBe(5)
    expect(out.text).toContain('等 5 处')
    expect(out.text.split('；').length).toBe(4)
  })

  it('非法版本形态跳过、不炸', () => {
    const nodes = [{ id: 'n', type: 'my.hello::v1!', data: {} }]
    expect(auditAssetVersions(nodes, () => null)).toEqual({ text: '', count: 0 })
  })
})
