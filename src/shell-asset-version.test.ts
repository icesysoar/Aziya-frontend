// @vitest-environment node
// M4-a：Houdini 式资产/类型版本化 —— 版本解析、命名空间、旧版本别名、外观回落、存盘往返
import { describe, expect, it } from 'vitest'
import {
  ASSET_VERSION_SEPARATOR,
  AssetVersionRegistry,
  assetBaseType,
  assetNamespace,
  assetTypeStem,
  compareAssetVersions,
  isValidAssetType,
  isValidAssetVersion,
  parseAssetRef,
} from './shell-asset-version.ts'
import { shapeForType } from './node-shape-map.ts'
import { resolveFamilyForType } from './node-flag-family-wiring.ts'
import { nodeTypeColorOf } from './node-type-color.ts'
import { serializeNodes, deserializeVueFlowWorkflow } from './wf-workflow-storage.ts'
import { toPlainGraphNodes } from './graph-plain.ts'

describe('M4-a 版本解析', () => {
  it('分隔符与 Houdini 一致（::）', () => {
    expect(ASSET_VERSION_SEPARATOR).toBe('::')
  })

  it('不带版本 → 只有干名', () => {
    expect(parseAssetRef('my.hello')).toEqual({ base: 'my.hello', version: '', raw: 'my.hello' })
  })

  it('带版本 → 拆出干名与版本', () => {
    expect(parseAssetRef('my.hello::1.2.0')).toEqual({ base: 'my.hello', version: '1.2.0', raw: 'my.hello::1.2.0' })
    expect(parseAssetRef('my.hello::1.0.0-beta.1')?.version).toBe('1.0.0-beta.1')
  })

  it('非法形态一律判 null（空版本 / 多段 :: / 非数字版本 / 空串）', () => {
    expect(parseAssetRef('my.hello::')).toBeNull()
    expect(parseAssetRef('my.hello::1::2')).toBeNull()
    expect(parseAssetRef('my.hello::v1')).toBeNull()
    expect(parseAssetRef('my.hello::1.0.0.0')).toBeNull()
    expect(parseAssetRef('')).toBeNull()
  })

  it('合法性判据与解析一致', () => {
    expect(isValidAssetType('my.hello::1.2.0')).toBe(true)
    expect(isValidAssetType('my.hello::1.2.0.0')).toBe(false)
    expect(isValidAssetVersion('1')).toBe(true)
    expect(isValidAssetVersion('1.0')).toBe(true)
    expect(isValidAssetVersion('1.0.0')).toBe(true)
    expect(isValidAssetVersion('1.0.0-beta.1')).toBe(true)
    expect(isValidAssetVersion('v1')).toBe(false)
    expect(isValidAssetVersion('')).toBe(false)
  })

  it('命名空间取第一段，版本不参与（my.hello::1.0.0 → my）', () => {
    expect(assetNamespace('my.hello::1.0.0')).toBe('my')
    expect(assetNamespace('shell.agent')).toBe('shell')
    expect(assetNamespace('bare')).toBe('')
  })

  it('干名取法：版本形态非法时也要拿得到干名（好报错）', () => {
    expect(assetBaseType('my.hello::1.0.0')).toBe('my.hello')
    expect(assetTypeStem('my.hello::1.0.0')).toBe('my.hello')
    expect(assetTypeStem('my.hello::v1')).toBe('my.hello')
    expect(assetTypeStem('my.hello')).toBe('my.hello')
  })

  it('版本比较：逐段比，预发布视为更小', () => {
    expect(compareAssetVersions('1.0.0', '1.0.1')).toBe(-1)
    expect(compareAssetVersions('1.0.1', '1.0.0')).toBe(1)
    expect(compareAssetVersions('2.0', '1.9.9')).toBe(1)
    expect(compareAssetVersions('1.0.0', '1.0.0')).toBe(0)
    expect(compareAssetVersions('1.0.0-beta.1', '1.0.0')).toBe(-1)
    expect(compareAssetVersions('1.0.0', '1.0.0-beta.1')).toBe(1)
  })
})

describe('M4-a 旧版本别名表', () => {
  it('登记当前版本；重复登记把旧版本收成别名', () => {
    const reg = new AssetVersionRegistry()
    expect(reg.register('shell.agent', '1.0.0')).toBe(true)
    expect(reg.currentVersion('shell.agent')).toBe('1.0.0')
    expect(reg.register('shell.agent', '2.0.0')).toBe(true)
    expect(reg.currentVersion('shell.agent')).toBe('2.0.0')
    expect(reg.resolve('shell.agent::1.0.0')).toEqual({ base: 'shell.agent', version: '2.0.0', upgraded: true, known: true })
  })

  it('不写后缀 = 当前版本', () => {
    const reg = new AssetVersionRegistry()
    reg.register('shell.agent', '1.2.0')
    expect(reg.resolve('shell.agent')).toEqual({ base: 'shell.agent', version: '1.2.0', upgraded: false, known: true })
  })

  it('没登记的旧版本如实报未登记，不静默替换', () => {
    const reg = new AssetVersionRegistry()
    reg.register('shell.agent', '2.0.0')
    expect(reg.resolve('shell.agent::9.9.9')).toEqual({ base: 'shell.agent', version: '9.9.9', upgraded: false, known: false })
  })

  it('未登记的类型报 known:false（不猜）', () => {
    const reg = new AssetVersionRegistry()
    expect(reg.resolve('other.x')).toEqual({ base: 'other.x', version: '', upgraded: false, known: false })
    expect(reg.resolve('other.x::1.0.0')).toEqual({ base: 'other.x', version: '1.0.0', upgraded: false, known: false })
  })

  it('显式登记别名；非法版本与未登记类型都被拒', () => {
    const reg = new AssetVersionRegistry()
    reg.register('shell.agent', '2.0.0')
    expect(reg.alias('shell.agent', '1.0.0')).toBe(true)
    expect(reg.resolve('shell.agent::1.0.0')?.upgraded).toBe(true)
    expect(reg.alias('shell.agent', 'x')).toBe(false)
    expect(reg.alias('never.registered', '1.0.0')).toBe(false)
    expect(reg.register('', '1.0.0')).toBe(false)
    expect(reg.register('x.y', 'bad')).toBe(false)
  })
})

describe('M4-a 版本不参与外观判定（按干名回落）', () => {
  it('形状：带版本回落干名', () => {
    expect(shapeForType('example.hello')).toBe('tilted')
    expect(shapeForType('example.hello::1.0.0')).toBe('tilted')
  })

  it('旗标族：带版本回落干名', () => {
    expect(resolveFamilyForType('example.hello').family).toBe('sop')
    expect(resolveFamilyForType('example.hello::1.0.0').family).toBe('sop')
  })

  it('类型色：带版本回落干名', () => {
    expect(nodeTypeColorOf('example.hello')).toBe(nodeTypeColorOf('example.hello::1.0.0'))
    expect(nodeTypeColorOf('example.hello::1.0.0')).not.toBeNull()
  })
})

describe('M4-a assetVersion 存盘往返', () => {
  const node = { id: 'n1', type: 'shell.agent', position: { x: 1, y: 2 }, data: { assetVersion: '1.0.0', loopProtocol: 'decision' } }

  it('存盘写得住', () => {
    const saved = serializeNodes([node]) as Array<{ data: Record<string, unknown> }>
    expect(saved[0].data.assetVersion).toBe('1.0.0')
  })

  it('载回来还在（读侧白名单不能漏）', () => {
    const saved = serializeNodes([node])
    const back = deserializeVueFlowWorkflow({ nodes: saved, edges: [] }) as { nodes: Array<{ data: Record<string, unknown> }> }
    expect(back.nodes[0].data.assetVersion).toBe('1.0.0')
  })

  it('受控执行进程看得见（plain 白名单不能漏）', () => {
    const plain = toPlainGraphNodes([node]) as Array<{ data: Record<string, unknown> }>
    expect(plain[0].data.assetVersion).toBe('1.0.0')
  })

  it('没有这个字段的节点不受影响（不凭空多写键）', () => {
    const saved = serializeNodes([{ id: 'n2', type: 'x.y', position: { x: 0, y: 0 }, data: {} }]) as Array<{ data: Record<string, unknown> }>
    expect('assetVersion' in saved[0].data).toBe(false)
  })
})
