/**
 * node-button-tokens.test.ts —— 按钮几何令牌的唯一真相源 + 散点清零锁。
 *
 * 审计发现：节点壳按钮有 --an-node-btn-* 令牌，但面板按钮族（azb / runbar / workbench /
 * editor-shell）仍各写各的 px —— 同一个壳里五套圆角/尺寸来源。本锁把几何收编进
 * BUTTON 表（JS）+ design-tokens :root（CSS），逐值交叉；并静态禁止这些按钮规则再写死几何。
 *
 * 等值搬运：所有 token 值 = 收编前的现网真值，零视觉变化。排版（padding/font）不属几何，不动。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { BUTTON } from './node-plate-tokens.ts'

const CSS_DIR = path.resolve(process.cwd(), 'src')
const design = readFileSync(path.join(CSS_DIR, 'node-alpha-design-tokens.css'), 'utf8')

/** 抽首个 `--an-btn-<name>: <value>;` 数值（:root 默认档）。 */
function tokenNumber(name: string): number | null {
  const m = design.match(new RegExp(`--an-btn-${name}:\\s*([0-9.]+)(?:px)?\\s*;`))
  return m ? Number(m[1]) : null
}

/** 取某文件里包含选择器的那一行。 */
function ruleLine(file: string, selector: string): string {
  const text = readFileSync(path.join(CSS_DIR, file), 'utf8')
  const line = text.split('\n').find((l) => l.includes(selector) && l.includes('{'))
  if (!line) throw new Error(`${file} 里找不到规则 ${selector}`)
  return line
}

describe('按钮几何令牌：CSS × JS 交叉', () => {
  const pairs: Array<[string, keyof typeof BUTTON, string]> = [
    ['icon-size', 'iconSize', '面板图标钮边长'],
    ['icon-radius', 'iconRadius', '面板图标钮圆角'],
    ['tile-size', 'tileSize', '实底图标钮边长'],
    ['tile-radius', 'tileRadius', '实底图标钮圆角'],
    ['filled-radius', 'filledRadius', '实底文字钮圆角'],
    ['glyph-size', 'glyphSize', '标题栏图标字形边长'],
  ]

  for (const [cssName, jsKey, label] of pairs) {
    it(`${label}：CSS --an-btn-${cssName} = JS BUTTON.${jsKey}`, () => {
      expect(tokenNumber(cssName), `CSS 缺 --an-btn-${cssName} 默认档`).not.toBeNull()
      expect(tokenNumber(cssName)).toBe(BUTTON[jsKey])
    })
  }
})

describe('按钮规则不再写死几何（收编后必须由令牌供值）', () => {
  const fixedGeom = /\b(?:width|height|border-radius):\s*[0-9]+px/
  const cases: Array<[string, string]> = [
    ['node-cap-board-skin.css', '.azb__btn--filled {'],
    ['node-cap-board-skin.css', '.azb__btn--icon--sq {'],
    ['ui-runbar.css', '.alpha-runbar__btn--step {'],
    ['ui-runbar.css', '.alpha-runbar__btn--continue {'],
    ['workbench-panels.css', '.an-wb-graph__tools .an-wb-iconbtn {'],
    ['workbench-panels.css', '.an-wb-iconbtn--sm {'],
    ['node-alpha-editor-shell.css', '.alpha-lib__header-btn svg {'],
  ]

  for (const [file, selector] of cases) {
    it(`${file} ${selector} 不含写死 width/height/radius`, () => {
      const line = ruleLine(file, selector)
      expect(fixedGeom.test(line), `仍在写死几何：${line}`).toBe(false)
    })
  }
})
