// @vitest-environment jsdom
/**
 * node-ring-layout.test.ts — 扇形菜单对齐 Houdini 原版的布局/配色/层级锁（2026-12-18）。
 * 真源（不是猜的）：
 *  - 官方 help 截图 node_ring.jpg（.scratch/houdini-help/，含四张放大裁片）：
 *    显示=右上45°（蓝眼睛）/ 模板=右下135°（粉T恤）/ 锁定=左下225°（红挂锁）/
 *    信息=左270°（i）/ 忽略=左上315°（黄箭头）。旧版整组左右镜像，用户实拍打回。
 *  - NodeGraphDark.inc/NodeGraphCommon.inc：GraphFlyoutBackgroundBlendFlagOff 0.95 /
 *    FlagOn 0.78（=底色78%+旗色22%）/ GraphFlyoutRegionAlpha 0.8 / EdgeFlagOff GREY(0.3)。
 *  - 层级：Houdini 同一时刻只有一个弹层——其他菜单（contextmenu）一开，环收起（用户裁定）。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const src = (f: string) => readFileSync(resolve(__dirname, f), 'utf8')

describe('扇形角度 = Houdini 原版位置', () => {
  it('FLAG_ACTS：display 45 / template 135 / lock 225 / page 270 / bypass 315，数组保持顺时针序', () => {
    const bar = src('node-title-bar.ts')
    const block = bar.slice(bar.indexOf('const FLAG_ACTS'), bar.indexOf('FAN_SLOT_HALF_DEG'))
    const degs = [...block.matchAll(/key: '(\w+)'[^}]*deg: (\d+)/g)].map((m) => [m[1], Number(m[2])])
    expect(degs).toEqual([
      ['display', 45],
      ['template', 135],
      ['lock', 225],
      ['page', 270],
      ['bypass', 315],
    ])
  })
})

describe('图标字形抄 Houdini（node_ring.jpg 裁片）', () => {
  it('忽略=下穿箭头 / 显示=眼睛 / 模板=T恤 / 锁定=挂锁', () => {
    const bar = src('node-title-bar.ts')
    // T 恤（template）
    expect(bar).toContain('M8.5 3.5 3.5 8l3 3')
    // 眼睛（display）：轮廓 + 实心瞳孔
    expect(bar).toContain('M2 12c3-5.5 6.8-7.5 10-7.5')
    expect(bar).toMatch(/ICON_DISPLAY = \[[\s\S]*circle[\s\S]*fill: 'currentColor'[\s\S]*\]/)
    // 下穿箭头（bypass）：顶横杠 + 竖杆 + 下箭头
    expect(bar).toMatch(/ICON_BYPASS = \[[\s\S]*line[\s\S]*line[\s\S]*path[\s\S]*\]/)
    // 挂锁（lock）：rect 锁体 + 弓形锁梁
    expect(bar).toMatch(/ICON_LOCK = \[[\s\S]*rect[\s\S]*path[\s\S]*\]/)
  })
})

describe('配色透明度 = NodeGraphDark.inc 原文参数', () => {
  it('旗未开扇区 = 95% 黑（BlendFlagOff），旗开 = 22% 旗色入底（BlendFlagOn 0.78）', () => {
    const css = src('node-alpha-node-layout-fix.css')
    expect(css).toContain('--an-flyout-blend: 0.95')
    expect(css).toContain('--an-flyout-blend-on: 0.78')
    expect(css).toMatch(/\.sel-ring__slot--on \.sel-ring__sector\s*\{[^}]*color-mix\(in srgb, var\(--sel-flag-color\) 22%/)
  })
  it('整环透明度 = GraphFlyoutRegionAlpha 0.8（只作用于交互层，不碰持久环装饰）', () => {
    const css = src('node-alpha-node-layout-fix.css')
    expect(css).toMatch(/\.sel-ring\s*\{\s*opacity: var\(--an-flyout-alpha\)/)
  })
})

describe('分组环同修（2026-12-18，Houdini 无分组环 ⇒ 按节点环同一套设计语言）', () => {
  it('组三动作占同一角栅格：rename 45 / color 225 / ungroup 315（不再占 270 信息位）', () => {
    const bar = src('node-title-bar.ts')
    const block = bar.slice(bar.indexOf("key: 'rename'"), bar.indexOf('取消分组') + 120)
    const degs = [...block.matchAll(/key: '(\w+)', deg: (\d+)/g)].map((m) => [m[1], Number(m[2])])
    expect(degs).toEqual([
      ['rename', 45],
      ['color', 225],
      ['ungroup', 315],
    ])
  })
  it('组格没有 data-key ⇒ .sel-ring__slot 兜底 --sel-flag-color，旗开混合不变黑块', () => {
    const css = src('node-alpha-node-layout-fix.css')
    expect(css).toMatch(/\.sel-ring__slot\s*\{[^}]*--sel-flag-color: var\(--an-primary\)/)
  })
})

describe('层级：其他弹层一开环就收（Houdini 单弹层）', () => {
  it('document 挂 contextmenu 监听，收环 + 清计时器 + 关色板', () => {
    const bar = src('node-title-bar.ts')
    expect(bar).toContain("addEventListener('contextmenu'")
    expect(bar).toContain("removeEventListener('contextmenu'")
    expect(bar).toContain('function onOtherMenuOpened')
  })
})
