// 2026-12-26 剩余两项对齐 Houdini：
// ① 返回栏 = Network Path 条（左端向上箭头 + 每级图标/名字 + 当前层亮字，无右端胶囊按钮）
// ② 组框（「答主/大组」）= Houdini Network Box（组色 50% 透明框体、80% 标题条、选中黄框 #EEF81C）
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (f: string) => readFileSync(resolve(process.cwd(), 'src', f), 'utf8')

describe('返回栏：Houdini Network Path 条', () => {
  const css = read('node-alpha-node-layout-fix.css')
  const panel = read('node-canvas-panel.ts')

  it('DOM：左端向上箭头返回钮 + 每级「图标 + 名字」，不再有右端胶囊「↥ 返回」', () => {
    const at = panel.indexOf('alpha-subgraph-crumbs')
    expect(at).toBeGreaterThan(-1)
    const block = panel.slice(at, at + 4200)
    expect(block).toMatch(/class: 'alpha-subgraph-back'/)
    expect(block).toMatch(/'aria-label': '返回上一层'/)
    // 箭头钮排在路径容器之前
    expect(block.indexOf("class: 'alpha-subgraph-back'")).toBeLessThan(block.indexOf("class: 'alpha-subgraph-path'"))
    // 根与子层都是「小图标 + 名字」
    expect(block).toMatch(/class: 'alpha-subgraph-nodeicon'/)
    expect(block).toMatch(/class: 'alpha-subgraph-name'/)
    expect(block).not.toMatch(/↥ 返回/)
    expect(block).not.toMatch(/alpha-subgraph-glyph/)
  })

  it('CSS：箭头钮是方形透明按钮（无胶囊/无描边），路径层级带图标，当前层亮字', () => {
    expect(css).toMatch(/\.alpha-subgraph-back\s*\{[^}]*width:\s*24px[^}]*height:\s*24px[^}]*border:\s*0/)
    expect(css).toMatch(/\.alpha-subgraph-back\s*\{[^}]*border-radius:\s*3px/)
    expect(css).not.toMatch(/\.alpha-subgraph-back\s*\{[^}]*border-radius:\s*var\(--an-radius-pill\)/)
    expect(css).not.toMatch(/\.alpha-subgraph-glyph\b/)
    expect(css).toMatch(/\.alpha-subgraph-nodeicon\s*\{[^}]*width:\s*12px/)
    expect(css).toMatch(/\.alpha-subgraph-cur\s*\{[^}]*color:\s*var\(--an-foreground\)[^}]*font-weight:\s*500/)
    // 返回箭头不再 margin-left:auto 挤到右端
    expect(css).not.toMatch(/\.alpha-subgraph-back\s*\{[^}]*margin-left:\s*auto/)
  })
})

describe('组框（答主/大组）：Houdini Network Box 形制', () => {
  const css = read('node-alpha-node-layout-fix.css')
  it('框体 = 组色 50% 透明填充（GraphNetworkBoxAlpha 0.5）、小直角', () => {
    expect(css).toMatch(/\.alpha-group\s*\{[^}]*border:\s*1px solid var\(--group-color\)[^}]*border-radius:\s*2px[^}]*background:\s*color-mix\(in srgb, var\(--group-color\) 50%, transparent\)/)
  })
  it('标题条 = 组色 80% 透明填充（GraphNetworkBoxTitleAlpha 0.8）+ 白字 + 无分割线', () => {
    expect(css).toMatch(/\.alpha-group__header\s*\{[^}]*background:\s*color-mix\(in srgb, var\(--group-color\) 80%, transparent\)[^}]*border-bottom:\s*0/)
    expect(css).toMatch(/\.alpha-group__title\s*\{[^}]*color:\s*#fff/)
  })
  it('选中 = Houdini 选中色亮黄 #EEF81C（GraphItemSelection），框体与标题条不加深', () => {
    expect(css).toMatch(/\.alpha-group\.is-active\s*\{[^}]*border-color:\s*#eef81c[^}]*border-width:\s*2px[^}]*background:\s*color-mix\(in srgb, var\(--group-color\) 50%, transparent\)/)
    expect(css).toMatch(/\.alpha-group__zone\.is-active \.alpha-group__header\s*\{[^}]*background:\s*color-mix\(in srgb, var\(--group-color\) 80%, transparent\)/)
  })
  it('旧皮肤已撤：不再有 5% 淡彩底 / 26% 标题条 / 46% 选中加深', () => {
    expect(css).not.toMatch(/--group-color\) 5%, transparent/)
    expect(css).not.toMatch(/--group-color\) 26%, transparent/)
    expect(css).not.toMatch(/--group-color\) 46%, transparent/)
  })
  it('功能按钮仍在，改成标题条上的中性小钮（半透明黑底白字）', () => {
    expect(css).toMatch(/\.alpha-group__btn\s*\{[^}]*color:\s*#fff[^}]*background:\s*rgba\(0, 0, 0, 0\.2\)/)
    expect(css).toMatch(/\.alpha-group__btn--bypass\.is-on\s*\{[^}]*color:\s*#e7cd2f/)
  })
})
