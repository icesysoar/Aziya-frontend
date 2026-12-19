/**
 * node-wire-angle.test.ts — 端口角度进连线（末梢通电）的测试锁。
 *
 * 断链背景：node-port-anchors.ts 按形状算出每个端口的 angle（Houdini
 * NodeShapes inputs/outputs），写进 CSS 变量 --an-port-angle 后**零消费者**；
 * node-houdini-edge.ts 的 beltPath 只用 normalOf(sourcePosition) 的上下左右
 * 四正交方向出线。形状表配了逐口不同的角度（wq/memory 94.2→83.6、wq/gate
 * -96.3/-91.5/-86.8），但连线读不到 ⇒ 角度形同虚设。
 *
 * 本测试锁两件事：
 *  ① angleToNormal：Houdini 角度（deg，数学坐标 0=右/90=上/270=下）→ 屏幕法线单位向量；
 *  ② wireAngleOf：给边的两端上下文（node.type/data + 端口方向 + 槽位），反查
 *     该形状该端口的角度；2026-12-18 全形状启用（opt-in 白名单退役），无形状/无锚点才 null；
 *  ③ normalForWireEnd：有角度用角度、无角度回退四方向。
 *
 * 证伪：写错角度→法线换算（如把 90° 当成向下）都会红。改网线几何不得绕过这三个纯函数。
 */
import { describe, expect, it } from 'vitest'
import {
  angleToNormal,
  wireAngleOf,
  normalForWireEnd,
  portIndexInDef,
  wireNormalForHandle,
  type WireNodeRef,
} from './node-wire-angle.ts'

const near = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps)

describe('angleToNormal — Houdini 端口角度 → 屏幕单位法线', () => {
  it('90°(输入口朝上) → (0,-1)，270°/-90°(输出口朝下) → (0,1)', () => {
    const up = angleToNormal(90)!
    near(up.x, 0); near(up.y, -1)
    const down = angleToNormal(270)!
    near(down.x, 0); near(down.y, 1)
    const down2 = angleToNormal(-90)!
    near(down2.x, 0); near(down2.y, 1)
  })

  it('逐口弧线角度产生逐口不同的法线（wq/memory 输入 94.2 vs 83.6）', () => {
    const a = angleToNormal(94.2)!
    const b = angleToNormal(83.6)!
    // 两者都朝上（y<0），但 x 一负一正、彼此不等 —— 弧线扇开的本质
    expect(a.y).toBeLessThan(0)
    expect(b.y).toBeLessThan(0)
    expect(a.x).not.toBe(b.x)
    expect(Math.abs(a.x - b.x)).toBeGreaterThan(0.05)
    near(Math.hypot(a.x, a.y), 1, 1e-9) // 单位向量
    near(Math.hypot(b.x, b.y), 1, 1e-9)
  })

  it('0°→(1,0) 右、180°→(-1,0) 左', () => {
    const r = angleToNormal(0)!; near(r.x, 1); near(r.y, 0, 1e-9)
    const l = angleToNormal(180)!; near(l.x, -1); near(l.y, 0, 1e-9)
  })

  it('非数/NaN/无穷/undefined → null（坏数据不产法线，调用方回退四方向）', () => {
    expect(angleToNormal(NaN)).toBeNull()
    expect(angleToNormal(Infinity)).toBeNull()
    expect(angleToNormal(undefined)).toBeNull()
  })
})

describe('wireAngleOf — edge 上下文反查端口角度（opt-in）', () => {
  // wq/memory → cigar（弧形）；2026-12-19 实测定稿：5 口等分 11 格导轨落段中点 t=1,3,5,7,9
  // → 逐格 a1/a3/a5/a7/a9：角度 99.7/94.2/88.89/83.56/78.08（Houdini isooffset 实拍 0.0px 误差）
  const mem: WireNodeRef = { type: 'wq/memory', data: {} }

  it('精确登记节点 + 合法槽位 → 返回该形状锚点角度（index 0 = 99.7）', () => {
    expect(wireAngleOf(mem, 'input', 0, 5)).toBeCloseTo(99.7, 1)
  })

  it('逐口角度不同（5 个输入口角度严格递减，弧线可辨）', () => {
    const angles = [0, 1, 2, 3, 4].map((i) => wireAngleOf(mem, 'input', i, 5)!)
    for (const a of angles) expect(a).not.toBeNull()
    for (let i = 1; i < angles.length; i++) expect(angles[i]).toBeLessThan(angles[i - 1])
  })

  it('输出口取 output 方向角度（wq/gate→diamond 3 口逐口不同）', () => {
    const gate: WireNodeRef = { type: 'wq/gate', data: {} }
    const outs = [0, 1, 2].map((i) => wireAngleOf(gate, 'output', i, 3)!)
    expect(outs.every((a) => a !== null)).toBe(true)
    expect(new Set(outs.map((a) => a.toFixed(1))).size).toBe(3)
  })

  it('未登记节点也按兜底形状回角度（2026-12-18 全形状启用：有形状有锚点即通电）', () => {
    expect(wireAngleOf({ type: 'plain/unknown-node', data: {} }, 'input', 0, 3)).not.toBeNull()
  })

  it('data.shape 覆写形状也能反查（输入形状名优先）', () => {
    const forced: WireNodeRef = { type: 'plain/unknown-node', data: { shape: 'cigar', portAnchors: true } }
    const a = wireAngleOf(forced, 'input', 0, 5)
    expect(a).not.toBeNull()
    expect(a).toBeCloseTo(99.7, 1) // 5 口等分导轨：首口落 a1 = 99.7
  })

  it('槽位越界 → null；端口数超锚点数 → 沿模板插值的角度（v2 压缩规则，不再 null）', () => {
    expect(wireAngleOf(mem, 'input', 6, 6)).toBeNull()   // index >= total
    expect(wireAngleOf(mem, 'input', -1, 5)).toBeNull()  // 负 index
    // tilted 平顶模板角度恒 90 ⇒ 99 端口压缩后仍是 90（v2：不再回 null 走四方向）
    // （mem 是 cigar 弧形模板、角度逐点渐变，不能当恒角样本）
    expect(wireAngleOf({ type: 'plain/x', data: { shape: 'tilted' } }, 'input', 0, 99)).toBeCloseTo(90, 6)
  })

  it('非精确登记但有 data.shape → 照样回角度（opt-in 闸已退役）', () => {
    expect(wireAngleOf({ type: 'plain/x', data: { shape: 'cigar' } }, 'input', 0, 5)).not.toBeNull()
  })
})

describe('normalForWireEnd — 边端法线统一出口（角度优先 / 四方向回退）', () => {
  it('有角度→用角度法线（与四方向不同）；无角度→原样回退对象', () => {
    const fallback = { x: 0, y: -1 } // sourcePosition=Top 的四方向法线
    const angle = wireAngleOf({ type: 'wq/memory', data: {} }, 'input', 0, 5)!
    const withAngle = normalForWireEnd(angle, fallback)
    near(Math.hypot(withAngle.x, withAngle.y), 1, 1e-9)
    // 99.7° 法线 x≈-0.168，与纯上 (0,-1) 不等 ⇒ 角度真的覆盖了四方向
    expect(Math.abs(withAngle.x - 0)).toBeGreaterThan(0.01)

    const noAngle = normalForWireEnd(null, fallback)
    expect(noAngle).toBe(fallback) // 回退就是同一个对象，不多造
  })
})

describe('portIndexInDef — 从 nodeDef 端口表定位槽位（与渲染层同口径）', () => {
  // 真实 wq/memory def 形状：input.required 是 {名:类型} 对象，output_name 是数组
  const memDef = {
    input: { required: { round_result: 'JSON', reject_delta: 'JSON', exclude_delta: 'JSON', decision: 'JSON', digging_batch: 'JSON' } },
    output_name: ['state', 'lessons', 'lessons_structured'],
    output: ['JSON', 'JSON', 'JSON'],
  }

  it('输入端口按 required key 顺序定位（含 _ 开头跳过）', () => {
    expect(portIndexInDef(memDef, 'round_result', 'input')).toEqual({ slot: 0, total: 5 })
    expect(portIndexInDef(memDef, 'digging_batch', 'input')).toEqual({ slot: 4, total: 5 })
  })

  it('输出端口按 output_name 数组定位', () => {
    expect(portIndexInDef(memDef, 'state', 'output')).toEqual({ slot: 0, total: 3 })
    expect(portIndexInDef(memDef, 'lessons_structured', 'output')).toEqual({ slot: 2, total: 3 })
  })

  it('required + optional 合并计数、跳下划线', () => {
    const def = { input: { required: { a: 'JSON', _hidden: 'X' }, optional: { b: 'JSON', c: 'JSON' } } }
    expect(portIndexInDef(def, 'b', 'input')).toEqual({ slot: 1, total: 3 })
  })

  it('端口名找不到 / 无 def / 无端口表 → null（回退四方向，不硬造）', () => {
    expect(portIndexInDef(memDef, 'nope', 'input')).toBeNull()
    expect(portIndexInDef(null, 'x', 'input')).toBeNull()
    expect(portIndexInDef({}, 'x', 'output')).toBeNull()
  })
})

describe('wireNormalForHandle — 端到端：handle 字符串 → 法线（边组件唯一入口）', () => {
  const memDef = {
    input: { required: { round_result: 'JSON', reject_delta: 'JSON', exclude_delta: 'JSON', decision: 'JSON', digging_batch: 'JSON' } },
    output_name: ['state', 'lessons', 'lessons_structured'],
    output: ['JSON', 'JSON', 'JSON'],
  }
  const mem: WireNodeRef = { type: 'wq/memory', data: {} }

  it('精确登记节点 + 合法 handle → 用角度法线（≠四方向回退值）', () => {
    const fb = { x: 0, y: -1 }
    const n = wireNormalForHandle(mem, memDef, 'type:round_result:JSON', 'input', fb)
    expect(n).not.toBe(fb)                          // 确实通电了
    expect(n.y).toBeLessThan(0)                     // 输入口朝上
    expect(Math.abs(n.x)).toBeGreaterThan(0.01)    // 带弧线偏角（94.2°）
    near(Math.hypot(n.x, n.y), 1, 1e-9)
  })

  it('未登记节点也按兜底形状通电（2026-12-18 全形状启用）：角度 90° ≈ 纯上法线', () => {
    const fb = { x: 0, y: -1 }
    const n = wireNormalForHandle({ type: 'plain/x', data: {} }, memDef, 'type:round_result:JSON', 'input', fb)
    expect(n).not.toBe(fb)
    expect(n.y).toBeLessThan(0)
    // 兜底形状该口角度 90° → 法线 ≈ (0,-1)，仅浮点误差
    near(Math.abs(n.x), 0, 1e-9)
  })

  it('非 type: handle / def 无该端口 → 回退四方向', () => {
    const fb = { x: 0, y: 1 }
    expect(wireNormalForHandle(mem, memDef, 'widget:foo', 'input', fb)).toBe(fb)
    expect(wireNormalForHandle(mem, memDef, 'type:nope:JSON', 'input', fb)).toBe(fb)
  })
})
