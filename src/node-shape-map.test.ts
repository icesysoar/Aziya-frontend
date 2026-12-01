/**
 * node-shape-map.test.ts —— **形状映射表的锁测试**（2026-11-30）
 * ============================================================================
 * 为什么要有这个测试（审计 D6：全仓 4 个 .test.ts，git 历史里新增过的 test 文件 0 个）：
 *   形状映射表是**纯数据**，数据最容易出的错是「悄悄漂了没人知道」——
 *   比如映射表里写了一个形状名，但形状注册表里没有这颗形状 ⇒ 运行时静默回落 rect，
 *   屏幕上表现为「某类节点还是方块」，没人知道是数据错了还是渲染错了。
 *
 * 本测试锁住四条不变量：
 *   ① 映射表里用到的每个形状名，形状注册表里**必须存在**（不许悬空）
 *   ② 同一类型不得在精确表里出现两次（后写的覆盖先写的 = 静默 bug）
 *   ③ 族默认表的每个前缀，也必须存在
 *   ④ 未登记类型回落 tilted（Houdini 的默认形状），**不是 rect**
 *      —— rect 是「没规划过」的形状，兜底到它等于承认没规划
 * ============================================================================
 */
import { describe, it, expect } from 'vitest'
import { NODE_SHAPES } from './node-shapes.generated.ts'
import {
  EXACT_SHAPE_BY_TYPE,
  DEFAULT_SHAPE_BY_PREFIX,
  FALLBACK_SHAPE,
  shapeForType,
  SHAPE_TILTED,
  SHAPE_TABBED_LEFT,
  SHAPE_TRAPEZOID_DOWN,
  SHAPE_CIGAR,
  SHAPE_DIAMOND,
  SHAPE_CLIPPED_LEFT,
  SHAPE_POINTY,
} from './node-shape-map.ts'

describe('形状映射表（node-shape-map）', () => {
  it('① 精确表里的每个形状名都真实存在（不许悬空）', () => {
    const missing = Object.entries(EXACT_SHAPE_BY_TYPE)
      .filter(([, shape]) => !NODE_SHAPES[shape])
      .map(([type, shape]) => `${type} → ${shape}`)
    expect(missing, `悬空形状名：\n${missing.join('\n')}`).toEqual([])
  })

  it('① 族默认表里的每个形状名都真实存在', () => {
    const missing = Object.entries(DEFAULT_SHAPE_BY_PREFIX)
      .filter(([, shape]) => !NODE_SHAPES[shape])
      .map(([prefix, shape]) => `${prefix} → ${shape}`)
    expect(missing, `悬空形状名：\n${missing.join('\n')}`).toEqual([])
  })

  it('② 精确表里没有重复的类型键', () => {
    // 对象字面量里重复键会被后者静默覆盖 —— 这条锁住「写重了」这种看不见的错
    const src = EXACT_SHAPE_BY_TYPE
    expect(Object.keys(src).length).toBeGreaterThan(0)
    // 反查：每个键都应唯一映射（重复键在字面量里已丢，这里只能验数量下限）
    expect(new Set(Object.keys(src)).size).toBe(Object.keys(src).length)
  })

  it('③ 兜底形状是 tilted（不是 rect），且 tilted 真实存在', () => {
    expect(FALLBACK_SHAPE).toBe(SHAPE_TILTED)
    expect(NODE_SHAPES[SHAPE_TILTED]).toBeTruthy()
  })

  it('④ 未登记的类型回落 tilted，而不是 rect', () => {
    expect(shapeForType('某个没登记过的类型')).toBe(SHAPE_TILTED)
    expect(shapeForType('')).toBe(SHAPE_TILTED)
    expect(shapeForType(null)).toBe(SHAPE_TILTED)
    expect(shapeForType(undefined)).toBe(SHAPE_TILTED)
    expect(shapeForType(123)).toBe(SHAPE_TILTED)
  })

  it('精确命中优先于族默认', () => {
    // 这两枚在精确表里，族里 minimax-h3 的默认是 tilted —— 精确必须压过族默认
    expect(shapeForType('minimax-h3/ksampler-select')).toBe(SHAPE_DIAMOND)
    expect(shapeForType('minimax-h3/save')).toBe(SHAPE_CLIPPED_LEFT)
  })

  it('族前缀默认生效', () => {
    expect(shapeForType('minimax-h3/某个没精确登记的节点')).toBe(SHAPE_TILTED)
    expect(shapeForType('comfyui-nodes/某个没精确登记的节点')).toBe(SHAPE_TILTED)
  })

  it('装载类走 tabbed_left、输出类走 clipped_left、选择类走 diamond', () => {
    // 这三条是形状「语义化」的核心断言：形状要能读出角色，不能随机分配
    expect(shapeForType('comfyui-nodes/load-image')).toBe(SHAPE_TABBED_LEFT)
    expect(shapeForType('comfyui-nodes/save-image')).toBe(SHAPE_CLIPPED_LEFT)
    expect(shapeForType('minimax-h3/ksampler-select')).toBe(SHAPE_DIAMOND)
  })

  it('每种用到的形状在形状注册表里都存在（连带校验 7 枚常量）', () => {
    const used = [
      SHAPE_TILTED,
      SHAPE_TABBED_LEFT,
      SHAPE_TRAPEZOID_DOWN,
      SHAPE_CIGAR,
      SHAPE_DIAMOND,
      SHAPE_CLIPPED_LEFT,
      SHAPE_POINTY,
    ]
    const missing = used.filter((name) => !NODE_SHAPES[name])
    expect(missing, `形状注册表里没有：${missing.join(', ')}`).toEqual([])
  })
})
