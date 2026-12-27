// 2026-12-25 Houdini subnet 壳 + 逐口接口瓦片回归锁（普通节点皮肤不动）
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (f: string) => readFileSync(resolve(process.cwd(), 'src', f), 'utf8')

describe('普通节点保持原皮肤（2026-12-25 用户：普通节点不要改）', () => {
  const css = read('node-alpha-node-layout-fix.css')
  it('板体仍吃 --node-bg / --an-card，选中环仍是 logo 绿', () => {
    expect(css).toMatch(/\.node-editor-shell \.alpha-node__plate-body\s*\{[^}]*fill:\s*var\(--node-bg,\s*var\(--an-card\)\)/)
    expect(css).not.toMatch(/--an-plate-face:/)
    expect(read('node-houdini-node-skin.css')).toMatch(/--an-node-ring-selected:\s*#249c92/)
  })
})

describe('Houdini subnet 壳（只改蓝图，不碰普通节点）', () => {
  const css = read('node-alpha-node-layout-fix.css')
  it('板色跟普通节点（--node-bg / --an-card，随主题）+ 橙文件夹图标（覆盖只认 bp-tile）', () => {
    expect(css).not.toContain('--an-bp-plate')
    expect(css).toMatch(/\.alpha-node--bp-tile \.alpha-node__plate-body\s*\{[^}]*fill:\s*var\(--node-bg,\s*var\(--an-card\)\)/)
    expect(css).toMatch(/\.alpha-node--bp-tile \.alpha-node__tile \.an-chip\s*\{[^}]*background:\s*transparent[^}]*color:\s*var\(--an-chip-bg,\s*var\(--an-subnet-folder\)\)/)
  })
  // 票05：板内左上小锁角标 + 底部下巴退役 → 名字下一行小圆点徽标（锁/状态；点击切锁）
  it('名字下一行小圆点徽标（绝对定位、不占节点高度；下巴无残留）', () => {
    expect(css).toMatch(/\.alpha-node--bp-tile \.alpha-node__bp-badge\s*\{[^}]*position:\s*absolute[^}]*left:\s*calc\(100% \+ 9px\)[^}]*top:\s*calc\(50% \+ 9px\)/)
    expect(css).toMatch(/\.alpha-node--bp-tile \.alpha-node__bp-badge-dot\s*\{[^}]*border-radius:\s*50%/)
    expect(css).not.toContain('.alpha-node__bp-chin')
  })
  it('只有一个外形：根 outline 关掉、形状环不画、旗标按钮保留可点、选中走普通节点同一条环 token', () => {
    expect(css).toMatch(/\.node-editor-shell \.alpha-node\.alpha-node--bp-tile\s*\{[^}]*outline:\s*none\s*!important/)
    expect(css).toMatch(/\.node-editor-shell \.alpha-node--bp-tile \.alpha-node__plate-ring\s*\{\s*display:\s*none/)
    // 旗标层（四槽按钮）不再隐藏：显示旗点亮时就是板右端蓝条
    expect(css).not.toMatch(/\.alpha-node--bp-tile \.alpha-node__plate-flags[^{]*\{[^}]*display:\s*none/)
    const bp = read('node-blueprint-container-node.ts')
    expect(bp).toMatch(/onFlagClick:\s*\(slot:\s*number,\s*e:\s*MouseEvent\)/)
    expect(bp).toMatch(/dispatchNodeFlagToggle\(props\.id,\s*name,\s*slot,/)
    expect(css).not.toMatch(/\.alpha-node--bp-tile\.alpha-node--selected\s+\.alpha-node__plate-outline/)
    expect(css).toMatch(/\.alpha-node--bp-tile \.alpha-node__plate-outline\s*\{[^}]*stroke:\s*var\(--an-node-flag-ring,\s*transparent\)/)
    // 单层偏移影（普通板色 + 第二层影子），不再叠板体柔影 / 黑色大块影
    expect(css).toMatch(/\.alpha-node--bp-tile \.alpha-node__plate\s*\{[^}]*filter:\s*drop-shadow\(5px 5px 0 var\(--an-bp-shadow\)\)/)
    // 暗主题偏移影必须看得见（白字灰影，不再黑叠黑）
    expect(css).toMatch(/--an-bp-shadow:\s*rgba\(255,\s*255,\s*255,\s*0\.2\)/)
    expect(css).not.toMatch(/drop-shadow\(6px 6px 0 rgba\(0, 0, 0, 0\.42\)\)/)
    expect(css).toMatch(/\.alpha-node--bp-tile \.alpha-node__plate-body\s*\{[^}]*filter:\s*none/)
    // 2026-12-27：HDA 与普通节点同套扇形环（只排除接口伪节点），不再被 isBlueprintShell 跳过
    expect(read('node-title-bar.ts')).not.toMatch(/isBlueprintShell/)
    // 端口圆点与普通节点共用 Houdini 连接器直径令牌（V27 用户裁定：6px 缩放下接口几乎看不见）
    expect(css).toMatch(/\.alpha-node--bp-tile \.alpha-node__handle\s*\{[^}]*width:\s*var\(--an-node-port-size\)\s*!important[^}]*height:\s*var\(--an-node-port-size\)\s*!important/)
  })
})

describe('Houdini 逐口接口瓦片：板内只有编号，名字在板外右侧', () => {
  const css = read('node-alpha-node-layout-fix.css')
  const ts = read('node-subgraph-io-node.ts')
  it('瓦片结构 = 编号板 + 牌外名字（不再有 head/kind/body 两行文字）', () => {
    expect(ts).toMatch(/alpha-node--sgio-tile/)
    expect(ts).toMatch(/alpha-sgio-tile__plate/)
    expect(ts).toMatch(/alpha-sgio-tile__num/)
    expect(ts).toMatch(/alpha-sgio-tile__label/)
    expect(ts).not.toMatch(/alpha-sgio-tile__head/)
    expect(ts).not.toMatch(/alpha-sgio-tile__kind/)
    expect(ts).not.toMatch(/alpha-sgio-tile__body/)
    expect(css).not.toMatch(/\.alpha-sgio-tile__head\b/)
  })
  it('接口瓦片跟普通节点同色系（--an-card / --an-plate-border，随主题），不写死灰底黑字', () => {
    expect(css).toMatch(/\.alpha-sgio-tile__plate\s*\{[^}]*border:\s*1px solid var\(--an-plate-border\)[^}]*background:\s*var\(--an-card\)/)
    expect(css).not.toMatch(/\.alpha-sgio-tile__plate\s*\{[^}]*background:\s*#c8c8c8/)
    expect(css).toMatch(/\.alpha-sgio-tile__num\s*\{[^}]*color:\s*var\(--an-nodeinfo-value\)/)
    expect(ts).not.toMatch(/--node-color/)
    expect(css).toMatch(/\.alpha-sgio-tile__label\s*\{[^}]*left:\s*calc\(100% \+ 8px\)[^}]*top:\s*50%/)
  })
})
