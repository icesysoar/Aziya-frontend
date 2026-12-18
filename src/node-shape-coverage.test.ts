/**
 * node-shape-coverage.test.ts —— 形状精确登记的「覆盖面」与「锚点边界」双锁。
 *
 * 背景：EXACT_SHAPE_BY_TYPE 原有 29 条，全仓默认靠族前缀兜底 tilted —— 审计列为「覆盖面窄」。
 * 本锁两件事：
 *   ① 覆盖面：静态可枚举的真实节点全集，必须逐型精确登记（形状是语义，不能靠族兜底）
 *   ② 锚点边界：2026-12-18 用户拍板全形状启用（NODE_ANCHOR_TYPES 白名单退役）——
 *      注册层不得再出现启用门，锚点有无由 anchorForPort 的数据兜底决定。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  EXACT_SHAPE_BY_TYPE,
  isExplicitShapeType,
  shapeForType,
} from './node-shape-map.ts'

/** 静态可枚举的真实类型全集：LEGACY 迁移目标(带 / 的本仓 id) + wq register.js + core-nodes。 */
function realTypeIds(): string[] {
  const names = readFileSync('src/node-type-names.ts', 'utf8')
  const block = names.match(/export const LEGACY_TYPE_NAMES[^=]*=\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
  const fromLegacy = [...block.matchAll(/:\s*'([^']+)'/g)].map((m) => m[1]).filter((t) => t.includes('/'))
  const fromWq = readFileSync('node-packages/registry.json', 'utf8')
  // wq 类型以 register.js 的 type 字段为准，目录收集在测试里显式列出（静态、可复现）
  const wqDirs = ['alphas-db','data-source','digging','gate','harden','hypothesis','launcher','memory','pyramid','repair','scope','strategy','submit','vault']
  const fromRegister = wqDirs.map((d) => {
    const src = readFileSync(`node-packages/wq-blueprint/nodes/${d}/register.js`, 'utf8')
    return src.match(/type:\s*'(wq\/[^']+)'/)?.[1] ?? ''
  }).filter(Boolean)
  // 避开 unused：registry.json 仅用于确认包存在
  void fromWq
  return [...new Set([...fromLegacy, ...fromRegister])].sort()
}

describe('形状登记覆盖面', () => {
  it('静态真实类型全集（LEGACY 目标 + wq 14）逐型精确登记', () => {
    const types = realTypeIds()
    const missing = types.filter((t) => !isExplicitShapeType(t))
    expect(missing, `未精确登记（会靠族前缀兜底 tilted）：\n${missing.join('\n')}`).toEqual([])
  })

  it('补进来的每个类型都命中合法形状（不是空串/未定义）', () => {
    const bad = realTypeIds()
      .filter((t) => isExplicitShapeType(t))
      .filter((t) => !shapeForType(t) || shapeForType(t) === 'rect')
    expect(bad).toEqual([])
  })
})

describe('锚点边界（2026-12-18 全形状启用）', () => {
  it('所有精确登记类型都自动吃锚点（白名单退役）：注册层不再有启用门', () => {
    for (const t of ['comfyui-nodes/load-image', 'comfyui-nodes/save-video', 'wq/data-source', 'prompt-enhancer/text']) {
      expect(isExplicitShapeType(t), `${t} 应已精确登记`).toBe(true)
    }
    const reg = readFileSync('src/node-registry.ts', 'utf8')
    expect(reg).not.toMatch(/isAnchorEnabledType|NODE_ANCHOR_TYPES/)
    expect(reg).toMatch(/anchorForPort\(_shapeName, 'input'/)
    expect(reg).toMatch(/anchorForPort\(_shapeName, 'output'/)
  })
})
