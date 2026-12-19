import { describe, expect, it } from 'vitest'
import { DEFAULT_COLORS } from './node-groups.ts'

/**
 * 节点可选色板的真相源锁：必须是 Houdini 原版选色板的 36 色（6 列 × 6 行）。
 * 色值来源：直接从用户提供的 Houdini 21.0.440 节点颜色面板截图逐块采样
 * （证据 .scratch/verify-aziya/121429-houdini-color-palette/EVIDENCE.md），
 * 按 Houdini 面板的行优先顺序排列；末行是黑→白的灰阶。
 */
const HOUDINI_PALETTE_42 = [
  // 红系
  '#CC0404', '#FF0000', '#FA4646', '#FEAEAE', '#FF879F', '#9F5465',
  // 橙黄系
  '#925A00', '#B58401', '#F9C743', '#FFF9AA', '#FEEE00', '#FFB900',
  // 绿青系
  '#4D861D', '#79CF34', '#C3FF93', '#9DDEC4', '#25AA8E', '#308775',
  // 蓝系
  '#185EB0', '#4A90E2', '#95C6FF', '#B5C8FF', '#848FBD', '#61688D',
  // 紫洋红系
  '#524294', '#735ECB', '#907EDC', '#E369C2', '#933579', '#622F54',
  // 灰阶
  '#000000', '#4E4E4E', '#7A7A7A', '#999999', '#D6D6D6', '#FFFFFF',
]

describe('DEFAULT_COLORS — Houdini 原版选色板', () => {
  it('恰好 36 色（Houdini 6×6 选色板，不是旧的 ComfyUI 12 色）', () => {
    expect(DEFAULT_COLORS).toHaveLength(36)
  })

  it('逐块等于从 Houdini 面板采样的 36 色，顺序一致', () => {
    expect(DEFAULT_COLORS.map((c) => c.toUpperCase())).toEqual(HOUDINI_PALETTE_42)
  })
})
