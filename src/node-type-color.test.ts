/**
 * node-type-color.test.ts —— 颜色表「数据→消费」断链的锁测试（2026-12-16）
 * 审计 G1：node-color-map.ts 211 条来自 Houdini default.nodecolors，但除自身与测试外零组件引用。
 * 本测试锁住四件事：
 *   ① 映射表引用的 Houdini key 全部真实存在（不许悬空）
 *   ② 本仓类型 → Houdini 类型色，精确命中优先于族默认，未知类型回落 null（交给 CSS 中性灰）
 *   ③ 优先级：用户图标色 > 包声明类型色 > Houdini 类型色（原型观察用，包声明优先）
 *   ④ 接线只改 --node-color（图标/端口点色），不碰 --node-bg（板体素板，用户 v25 裁定）
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { NODE_COLOR_MAP, nodeColorOf } from './node-color-map.ts'
import {
  EXACT_HOUDINI_KEY_BY_TYPE,
  HOUDINI_KEY_BY_PREFIX,
  nodeTypeColorOf,
  resolveNodeColor,
} from './node-type-color.ts'

describe('类型→Houdini 颜色映射（node-type-color）', () => {
  it('① 精确表里的每个 Houdini key 都在 211 条色表里（不许悬空）', () => {
    const missing = Object.entries(EXACT_HOUDINI_KEY_BY_TYPE)
      .filter(([, key]) => !NODE_COLOR_MAP[key])
      .map(([type, key]) => `${type} → ${key}`)
    expect(missing, `悬空 key：\n${missing.join('\n')}`).toEqual([])
  })

  it('① 族默认表里的每个 Houdini key 都在色表里', () => {
    const missing = Object.entries(HOUDINI_KEY_BY_PREFIX)
      .filter(([, key]) => !NODE_COLOR_MAP[key])
      .map(([prefix, key]) => `${prefix} → ${key}`)
    expect(missing, `悬空 key：\n${missing.join('\n')}`).toEqual([])
  })

  it('② 装载类节点取 Houdini file 色，输出类取 rop 色，分支类取 switch 色', () => {
    expect(nodeTypeColorOf('comfyui-nodes/load-image')).toBe(nodeColorOf('Sop/file'))
    expect(nodeTypeColorOf('comfyui-nodes/save-image')).toBe(nodeColorOf('Sop/rop_alembic'))
    expect(nodeTypeColorOf('minimax-h3/ksampler-select')).toBe(nodeColorOf('Sop/switch'))
  })

  it('② nodeTypeColorOf 返回可消费的 rgb() 字符串', () => {
    expect(nodeTypeColorOf('comfyui-nodes/load-image')).toMatch(/^rgb\(\d+, \d+, \d+\)$/)
  })

  it('② 未登记类型回落 null（交给 CSS 中性灰，不硬造颜色）', () => {
    expect(nodeTypeColorOf('某个没登记过的类型')).toBeNull()
    expect(nodeTypeColorOf('')).toBeNull()
    expect(nodeTypeColorOf(null)).toBeNull()
  })

  it('③ 优先级：用户图标色 > 包声明色 > Houdini 类型色 > null', () => {
    const type = 'comfyui-nodes/load-image'
    const houdiniColor = nodeTypeColorOf(type)
    // 包声明色压过 Houdini 色
    expect(resolveNodeColor({ declaredColor: '', defColor: '#4F8CFF', type })).toBe('#4F8CFF')
    // 用户从拾色板选的图标色压过包声明色
    expect(resolveNodeColor({ declaredColor: '#123456', defColor: '#4F8CFF', type })).toBe('#123456')
    // 都没给 → Houdini 类型色
    expect(resolveNodeColor({ declaredColor: '', defColor: '', type })).toBe(houdiniColor)
    // 连类型都没登记 → null（CSS 兜底）
    expect(resolveNodeColor({ declaredColor: '', defColor: '', type: '未登记' })).toBeNull()
  })

  it('④ 接线只写 --node-color；板体 --node-bg 仍只由 bgColor 决定', () => {
    const src = readFileSync(path.join(process.cwd(), 'src', 'node-registry.ts'), 'utf8')
    // 图标色变量由新解析器产出（实现分两步：先 resolve 成 nodeColor，再写进 style）
    expect(src).toMatch(/const nodeColor = resolveNodeColor\(/)
    expect(src).toMatch(/'--node-color':\s*nodeColor/)
    // 板体仍走原 nodeBgStyle，不受类型色接线影响
    expect(src).toMatch(/nodeBgStyle\(props\.data\)/)
    // 不能把类型色写进 --node-bg（用户 v25 素板裁定）
    expect(src).not.toMatch(/'--node-bg':\s*resolveNodeColor\(/)
    expect(src).not.toMatch(/'--node-bg':\s*nodeColor/)
  })
})
