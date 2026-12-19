// @vitest-environment node
// 真实缺陷：WQ 节点 register.js 声明的 icon key 有 4 个在字形目录里缺失（lock/search/vault/zap），
// catalogGlyph 会把它们画成兜底 data —— 这正是用户看到的"图标乱画/重复"。
// 失败先行：当前这 4 个 key 无字形，测试应红。
import { describe, expect, it } from 'vitest'
import { TYPE_ICON_GLYPHS } from './node-icon-catalog.ts'

// 从 WQ register.js 实际声明的 icon 集合（2026-12-19 实测）
const WQ_DECLARED_ICONS = [
  'database', 'gauge', 'lock', 'pyramid', 'search', 'send', 'sparkles', 'table', 'text', 'vault', 'wrench', 'zap',
]
const GLYPHS = TYPE_ICON_GLYPHS as unknown as Record<string, unknown>

describe('WQ 节点声明的图标 key 都有真实字形（不画兜底）', () => {
  for (const key of WQ_DECLARED_ICONS) {
    it(`${key} 有真实字形`, () => {
      expect(GLYPHS[key], `WQ 声明了 icon:'${key}' 但字形目录缺这枚 → 画兜底 data`).toBeTruthy()
    })
  }

  it('WQ 声明图标集合与目录交集 = 全部（零缺失）', () => {
    const missing = WQ_DECLARED_ICONS.filter((k) => !GLYPHS[k])
    expect(missing).toEqual([])
  })
})
