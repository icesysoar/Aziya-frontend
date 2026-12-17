/**
 * node-plate-tokens.test.ts — JS 令牌 × CSS 默认档逐值交叉断言。
 *
 * 蓝图 docs/node-style-blueprint.md §7 与 node-plate-tokens.ts 头注反复声称
 * 本文件「交叉断言，缺一即红」，但 git 全历史从未有过。
 * 本测试把那句话变成真的：改 JS 不跟 CSS（或反过来）立即失败。
 *
 * 抽取口径：取 CSS 中该变量的**首个定义**（:root 默认档）。
 * 后续主题档 / 板块覆盖（如 --an-port-gap:27px、亮色 --an-port-dim:0.72）
 * 是有意的分支，不参与默认档交叉断言。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PORT, BUTTON } from './node-plate-tokens.ts'

const CSS = path.resolve(process.cwd(), 'src/node-alpha-node-layout-fix.css')
const cssText = readFileSync(CSS, 'utf8')

/** 抽首个 `--an-<name>: <value>;` 的数值；找不到返回 null 让断言点名失败。 */
function tokenNumber(name: string): number | null {
  const m = cssText.match(new RegExp(`--an-${name}:\\s*([0-9.]+)(?:px)?\\s*;`))
  return m ? Number(m[1]) : null
}

describe('node-plate-tokens — JS × CSS 默认档交叉断言', () => {
  const pairs: [string, keyof typeof PORT, string][] = [
    ['node-port-size', 'size', '端口视觉直径'],
    ['port-hit-size', 'pickSize', '端口命中直径'],
    ['port-gap', 'gap', '端口间距上限'],
    ['port-offset', 'offset', '端口推出间隙'],
    ['port-dim', 'dim', '未连线透明度'],
    ['sgio-slot-w', 'slotW', '二级扇形槽宽'],
  ]

  for (const [cssName, jsKey, label] of pairs) {
    it(`${label}：CSS --an-${cssName} = JS PORT.${jsKey}`, () => {
      expect(tokenNumber(cssName), `CSS 缺 --an-${cssName} 默认档定义`).not.toBeNull()
      expect(tokenNumber(cssName)).toBe(PORT[jsKey])
    })
  }

  it('按钮几何：CSS --an-node-btn-size/radius = JS BUTTON（蓝图原无按钮章节，现以代码为准）', () => {
    expect(tokenNumber('node-btn-size')).toBe(BUTTON.size)
    expect(tokenNumber('node-btn-radius')).toBe(BUTTON.radius)
  })

  it('所有被点名的 CSS 令牌都在文件里有定义（不是只在注释里出现过）', () => {
    const missing = pairs
      .map(([name]) => name)
      .filter((name) => tokenNumber(name) === null)
    expect(missing).toEqual([])
  })
})
