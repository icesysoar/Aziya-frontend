/**
 * node-plate-tokens.test.ts — 板 / 口 / 边 / 控件 几何令牌的两道锁。
 *
 * ① 数值锁（golden）：本文件把每个令牌的期望值按出处钉死；
 *    改 JS 里的任何数（哪怕同步改了 CSS）都会红 —— 「改值必须红」由这里兑现。
 * ② 双源锁（JS × CSS）：JS 与 CSS 默认档逐值相等，只改一边也红。
 *
 * 改一个数的正确顺序：改本文件 GOLDEN/出处注释 → 同轮改 JS + CSS → 本文件绿。
 * 三步都在 diff 里，值没法悄悄漂走。
 *
 * 抽取口径：取 CSS 中该变量的**首个定义**（:root 默认档）。
 * 后续主题档 / 板块覆盖（如 --an-port-gap:27px、亮色 --an-port-dim:0.72）
 * 是有意的分支，不参与默认档交叉断言。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PLATE, PORT, BUTTON, CONTROL, LAYOUT, EDGE } from './node-plate-tokens.ts'

const SRC = path.resolve(process.cwd(), 'src')
const read = (f: string) => readFileSync(path.join(SRC, f), 'utf8')
const layoutCss = read('node-alpha-node-layout-fix.css')
const designCss = read('node-alpha-design-tokens.css')
const typoCss = read('ui-typography.css')

/** 抽首个 `--an-<name>: <value>;` 的数值；找不到返回 null 让断言点名失败。 */
function tokenNumber(name: string, css = layoutCss): number | null {
  const m = css.match(new RegExp(`--an-${name}:\\s*([0-9.]+)(?:px)?\\s*;`))
  return m ? Number(m[1]) : null
}

/** 抽变量原始定义串（值不含分号）；找不到返回 null。 */
function rawDef(name: string, css: string): string | null {
  const m = css.match(new RegExp(`--an-${name}:\\s*([^;]+);`))
  return m ? m[1].trim() : null
}

/** 把 `var(--an-text-xs)` 这类别名解到最终数值；普通值直接取数。 */
function resolveNumber(raw: string): number | null {
  const alias = raw.match(/^var\((--an-[a-z0-9-]+)\)$/)
  if (alias) {
    const name = alias[1].replace(/^--an-/, '')
    const def = rawDef(name, typoCss) ?? rawDef(name, designCss)
    return def === null ? null : resolveNumber(def)
  }
  const m = raw.match(/^([0-9.]+)(?:px)?$/)
  return m ? Number(m[1]) : null
}

/** 控件令牌字段 → CSS 变量名：radiusSm → control-radius-sm。 */
const kebab = (key: string) => key.replace(/([A-Z])/g, '-$1').toLowerCase()

/**
 * 出处值锁。每行对应 node-plate-tokens.ts 字段注释里的来源：
 * - 端口：GraphConnectorRadius 0.045 / GraphConnectorPickRadius 0.15 × 牌宽 110；
 *   间距 13.5 / 推出 5.4 / 未连线 0.62 / 加宽 5 / 槽宽 88。
 * - 边：GraphWireMaxCurveRadius 0.30 / GraphWireMinCurveRadius 0.15 /
 *   GraphWireStubLength 0.20 × 110；线宽按 110/192 换算 0.6；cos60° = 0.5。
 * - 板：rect.json icon 区 (0.38..0.62) × (0.03..0.27)/0.3、角跨度 0.04。
 * - 按钮 / 控件：2026-12-17 / 2026-12-24 收编时的现网真值，零视觉变化。
 * - 布局：本仓自动排版默认，无 Houdini 对应项。
 * 改任何一项都必须先改这里并在提交信息写明依据。
 */
const GOLDEN = {
  PLATE: {
    defaultW: 260,
    defaultH: 150,
    cornerSpan: 0.04,
    cornerFactor: 0.133,
    iconZone: { wFrac: 0.24, hFrac: 0.8 },
  },
  PORT: {
    size: 9.9,
    pickSize: 33,
    gap: 13.5,
    offset: 5.4,
    dim: 0.62,
    stretchW: 5,
    stretchMax: 5,
    slotW: 88,
  },
  BUTTON: {
    size: 20,
    radius: 999,
    iconSize: 22,
    iconRadius: 4,
    tileSize: 24,
    tileRadius: 5,
    filledRadius: 6,
    glyphSize: 12,
  },
  CONTROL: {
    radiusSm: 4,
    radiusMd: 8,
    radiusPill: 999,
    radiusFilled: 6,
    gap: 4,
    gapSm: 6,
    gapMd: 8,
    btnGap: 3,
    padX: 8,
    padY: 4,
    padMenu: 4,
    menuItemPadY: 6,
    menuItemPadX: 10,
    fontSizeMicro: 11,
    fontSizeBase: 12,
    fontSizeMenu: 14,
    btnHeight: 22,
    selectHeight: 28,
    selectHeightMd: 26,
    iconSize: 22,
    tileSize: 24,
    glyphSize: 12,
    selectChevron: 13,
    selectCheck: 14,
    borderWidth: 1,
    outputWidth: 340,
    outputHeight: 280,
    outputMinWidth: 240,
    outputMinHeight: 180,
  },
  LAYOUT: { dir: 'TB', gapX: 80, gapY: 120, marginX: 40, marginY: 40, barycenterPasses: 4 },
  EDGE: { R_MAX: 33, R_MIN: 16.5, WIDTH: 0.6, STUB: 22 },
} as const

describe('数值锁：令牌改值即红（golden 与出处值逐字段比对）', () => {
  it('PLATE 全部字段 = 锁定值', () => {
    expect(PLATE).toEqual(GOLDEN.PLATE)
  })

  it('PORT 全部字段 = 锁定值', () => {
    expect(PORT).toEqual(GOLDEN.PORT)
  })

  it('BUTTON 全部字段 = 锁定值', () => {
    expect(BUTTON).toEqual(GOLDEN.BUTTON)
  })

  it('CONTROL 全部字段 = 锁定值（控件令牌表任何增删改都红）', () => {
    expect(CONTROL).toEqual(GOLDEN.CONTROL)
  })

  it('LAYOUT 全部字段 = 锁定值', () => {
    expect(LAYOUT).toEqual(GOLDEN.LAYOUT)
  })

  it('EDGE 几何字段 = 锁定值（STRAIGHT_COS 是 Math.cos 的浮点结果，按精度比）', () => {
    const { STRAIGHT_COS, ...rest } = EDGE
    expect(rest).toEqual(GOLDEN.EDGE)
    expect(STRAIGHT_COS).toBeCloseTo(0.5, 12)
  })
})

describe('数值锁：出处公式（不是死快照，能查账）', () => {
  it('端口视觉直径 = 2 × GraphConnectorRadius(0.045) × 牌宽 110', () => {
    expect(PORT.size).toBeCloseTo(2 * 0.045 * 110, 3)
  })

  it('端口命中直径 = 2 × GraphConnectorPickRadius(0.15) × 牌宽 110', () => {
    expect(PORT.pickSize).toBeCloseTo(2 * 0.15 * 110, 3)
  })

  it('连线曲率上下限 = GraphWire{Min,Max}CurveRadius × 牌宽 110', () => {
    expect(EDGE.R_MAX).toBeCloseTo(0.3 * 110, 3)
    expect(EDGE.R_MIN).toBeCloseTo(0.15 * 110, 3)
  })

  it('直导引段 = GraphWireStubLength(0.20) × 牌宽 110', () => {
    expect(EDGE.STUB).toBeCloseTo(0.2 * 110, 3)
  })

  it('共线判定阈值 = cos60°', () => {
    expect(EDGE.STRAIGHT_COS).toBeCloseTo(Math.cos(Math.PI / 3), 6)
  })

  it('板角系数 = 角跨度 / Houdini 板高 0.3（0.04 / 0.3 ≈ 0.133）', () => {
    expect(PLATE.cornerFactor).toBeCloseTo(PLATE.cornerSpan / 0.3, 2)
  })

  it('图标区 = rect.json icon 区换算（宽 0.62−0.38 / 高 (0.27−0.03)/0.3）', () => {
    expect(PLATE.iconZone.wFrac).toBeCloseTo(0.62 - 0.38, 5)
    expect(PLATE.iconZone.hFrac).toBeCloseTo((0.27 - 0.03) / 0.3, 5)
  })
})

describe('双源锁：JS × CSS 默认档交叉断言（只改一边即红）', () => {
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

  it('按钮几何：CSS --an-node-btn-size/radius = JS BUTTON', () => {
    expect(tokenNumber('node-btn-size')).toBe(BUTTON.size)
    expect(tokenNumber('node-btn-radius')).toBe(BUTTON.radius)
  })

  it('连线线宽：CSS --an-wire-width = JS EDGE.WIDTH', () => {
    expect(tokenNumber('wire-width'), 'CSS 缺 --an-wire-width 默认档定义').not.toBeNull()
    expect(tokenNumber('wire-width')).toBe(EDGE.WIDTH)
  })

  it('所有被点名的 CSS 令牌都在文件里有定义（不是只在注释里出现过）', () => {
    const missing = pairs.map(([name]) => name).filter((name) => tokenNumber(name) === null)
    expect(missing).toEqual([])
  })

  it('控件令牌：CSS --an-control-<kebab> 逐字段 = JS CONTROL（29 项全量，含别名解算）', () => {
    const mismatched: string[] = []
    for (const [key, jsValue] of Object.entries(CONTROL)) {
      const raw = rawDef(`control-${kebab(key)}`, designCss)
      const cssValue = raw === null ? null : resolveNumber(raw)
      if (cssValue !== jsValue) {
        mismatched.push(`--an-control-${kebab(key)}: CSS=${raw ?? '缺失'} / JS=${jsValue}`)
      }
    }
    expect(mismatched).toEqual([])
  })

  it('控件令牌反向：CSS 新增 --an-control-* 必须同步进 JS CONTROL（不留单向定义）', () => {
    const inCss = [...designCss.matchAll(/--an-control-([a-z0-9-]+):/g)].map((m) => m[1])
    const inJs = Object.keys(CONTROL).map(kebab)
    expect([...new Set(inCss)].sort()).toEqual([...inJs].sort())
  })
})
