import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
// 外观各维度都是「查表层」——加一个节点只声明 type/IO，外观由壳按 type 查表派生。
import { shapeForNodeType, plateGeometry } from './node-shape-registry.ts'
import { shapeForType, isExplicitShapeType, isAnchorEnabledType } from './node-shape-map.ts'
import { nodeTypeColorOf } from './node-type-color.ts'
import { nodeColorOf } from './node-color-map.ts'
import { flagFamilyOf } from './node-flag-family.ts'
import { portAnchorsOf } from './node-port-anchors.ts'
import { WIRE_STYLE_TABLE, wireStyleFor, resolveWireStyle } from './wire-style-table.ts'

describe('声明式外观：加一个节点只改一处配置，外观/状态/连线自动跟着变', () => {
  it('新增一个未登记的节点类型 → 形状自动派生，且走「精确 → 族通配 → 内建默认」链', () => {
    // 精确登记的类型
    expect(shapeForNodeType('comfyui-nodes/load-image')).toBe('tabbed_left')
    // 只声明族前缀、未精确登记的新节点 → 族默认形状自动生效
    const brandNew = 'comfyui-nodes/brand-new-operator'
    expect(shapeForType(brandNew)).toBe(shapeForType('comfyui-nodes/anything-else'))
    expect(plateGeometry(shapeForNodeType(brandNew)).name).toBeTruthy()
    // 完全陌生的族 → 内建默认（tilted），不崩、不回 rect「未规划」
    expect(shapeForNodeType('totally-unknown-family/xyz')).toBe('tilted')
  })

  it('类型色只走壳表：本仓 type id 无需包声明即派生出 Houdini 语义色，未知类型安全回落', () => {
    // 本仓 type → 语义映射表 → Houdini 色表：包不写色值，壳自动上色
    const derived = nodeTypeColorOf('minimax-h3/ksampler-select')
    expect(derived).toBe(nodeColorOf('Sop/switch'))
    expect(derived).not.toBeNull()
    // 未知类型不抛、返回 null（CSS 侧 --an-muted 兜底）
    expect(nodeTypeColorOf('no/such/type')).toBeNull()
  })

  it('旗标语义按族查表：同族节点共用一套槽语义，IP 不散落在渲染代码', () => {
    const chop = flagFamilyOf('chop')
    expect(chop).toBeDefined()
    expect(chop!.slots.length).toBeGreaterThanOrEqual(4)
    expect(chop!.slots[0].color).toBe('GraphBypassFlag')
    // 颜色是语义名（Graph*），不是色值 —— 色值由壳 token 层落地
    for (const s of chop!.slots) expect(s.color).toMatch(/^Graph/)
  })

  it('端口锚点按形状配：换形状即换端口数量/角度，渲染代码不动', () => {
    const tilted = portAnchorsOf('tilted', 'input')
    const bone = portAnchorsOf('bone', 'input')
    const bulge = portAnchorsOf('bulge', 'input')
    expect(tilted.length).not.toBe(bone.length) // 数量逐形状配：11 vs 8
    // 角度随形状：tilted 是平顶（恒 90），bulge 是弧线（首个 117.75）—— 形状决定角度
    expect(bulge[0].angle).not.toBe(tilted[0].angle)
  })

  it('连线样式独立表默认为空：未配置的边全回落内建默认（零视觉变化），可为空', () => {
    expect(resolveWireStyle('never/configured', false)).toEqual({
      colorToken: null, width: null, dashArray: null,
    })
    // 表本身可为空 —— 就是「可为空的独立样式表」
    expect(typeof WIRE_STYLE_TABLE).toBe('object')
    expect(wireStyleFor('*')).toBeNull()
  })

  it('真实节点（非合成）：形状表登记一行 → 形状取到真锚点；但普通型不自动启端口锚点', () => {
    // load-image 是本仓真实存在、形状表精确登记的节点类型
    const realType = 'comfyui-nodes/load-image'
    expect(isExplicitShapeType(realType)).toBe(true)
    const shape = shapeForNodeType(realType)
    expect(shape).toBe('tabbed_left')
    // 形状数据真带锚点（角度逐口配）—— 数据是齐的，但是否启用由白名单决定
    const anchors = portAnchorsOf(shape, 'input')
    expect(anchors.length).toBeGreaterThan(0)
    expect(anchors[0]).toHaveProperty('angle')
    // 2026-12-17 拆判据：精确登记 ≠ 启锚点。普通型不自动启 → 形状扩面零视觉变化
    expect(isAnchorEnabledType(realType)).toBe(false)
    expect(isAnchorEnabledType('wq/memory')).toBe(true)
    // 未精确登记的合成节点仍不认
    expect(isExplicitShapeType('comfyui-nodes/unregistered-node')).toBe(false)
  })

  it('静态守卫：渲染函数不写死形状/颜色/端口位置（只查表）', () => {
    const registry = readFileSync('src/node-registry.ts', 'utf8')
    // 渲染链消费查表函数，而不是内联一堆材质常量
    expect(registry).toMatch(/shapeForNodeType\(/)
    expect(registry).toMatch(/anchorForPort\(/)
    expect(registry).toMatch(/isAnchorEnabledType\(nodeName\)/)
  })
})
