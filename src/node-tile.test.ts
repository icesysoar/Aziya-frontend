/**
 * node-tile.test.ts — 收起态瓦片比例交叉断言（CSS × JS × Houdini rect.json）。
 *
 * CSS node-alpha-node-layout-fix.css 与 src/node-tile.ts 两处注释都声称
 * 「`src/tests/unit/node-tile.test.ts` 钉着两边相等」，但全仓只有
 * node-tile-view.test.ts，该文件 git 全历史从未存在——与蓝图里的
 * node-plate-tokens.test.ts 是同一类「文档撒谎」。本测试把那句话变成真的。
 *
 * 真相源：rect.json outline 把板高归一到 0..1，板比例 0.3:1 是原文唯一
 * 「牌的胖瘦」定义。CSS 用 110×33 = 0.300 对齐；圆角 = tileRadiusPx(33)。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { tileRadiusPx } from './node-tile.ts'

const CSS = path.resolve(process.cwd(), 'src/node-alpha-node-layout-fix.css')
const cssText = readFileSync(CSS, 'utf8')

function tokenNumber(name: string): number | null {
  const m = cssText.match(new RegExp(`--an-tile-${name}:\\s*([0-9.]+)px\\s*;`))
  return m ? Number(m[1]) : null
}

describe('node-tile — Houdini 0.3 板比例交叉断言', () => {
  const w = tokenNumber('w')
  const h = tokenNumber('h')

  it('CSS 有 tile 宽高默认档定义', () => {
    expect(w, 'CSS 缺 --an-tile-w').not.toBeNull()
    expect(h, 'CSS 缺 --an-tile-h').not.toBeNull()
  })

  it('板高 / 板宽 = 0.3（rect.json 唯一「牌胖瘦」定义，110×33 逐位对齐）', () => {
    expect(h! / w!).toBeCloseTo(0.3, 10)
  })

  it('圆角 CSS = tileRadiusPx(板高)（改板高忘改圆角即红）', () => {
    expect(tokenNumber('radius')).toBe(tileRadiusPx(h!))
  })

  it('tileRadiusPx 边界：非正数与 NaN 回落 0，不抛', () => {
    expect(tileRadiusPx(0)).toBe(0)
    expect(tileRadiusPx(-33)).toBe(0)
    expect(tileRadiusPx(NaN)).toBe(0)
  })

  it('布局兜底尺寸不得再冒充板高宽比：PLATE 无 aspectRatioCurrent 字段', async () => {
    const { PLATE } = await import('./node-plate-tokens.ts')
    expect(PLATE).not.toHaveProperty('aspectRatioCurrent')
    expect(PLATE).not.toHaveProperty('aspectRatioTarget')
    // 兜底尺寸仍在（布局层要用），但不等于板比例
    expect(PLATE.defaultW).toBe(260)
    expect(PLATE.defaultH).toBe(150)
    expect(PLATE.defaultH / PLATE.defaultW).not.toBeCloseTo(0.3, 3)
  })
})
