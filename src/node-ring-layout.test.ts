// @vitest-environment jsdom
/**
 * node-ring-layout.test.ts — 节点环（旧环）对齐 Houdini 原版的布局/图标/底座/配色锁（2026-12-21）。
 * 真源（不是猜的）：
 *  - 原版截图 clipboard-2026-12-20T15-06-43-251Z-d105df3f.png（Sop/merge 选中态，牌宽 171px）：
 *    显示=右上45°（蓝眼）/ 忽略=左上135°（黄箭头）/ 信息=左180°（白 i）/
 *    锁定=左下225°（浅蓝雪花）/ 模板=右下315°（淡紫 T 恤）；圆盘/紫芯/灰帽/灰点底座。
 *  - NodeGraphDark.inc/NodeGraphCommon.inc：GraphFlyoutBackgroundBlendFlagOff 0.95 /
 *    FlagOn 0.78（=底色78%+旗色22%）/ GraphFlyoutRegionAlpha 0.8 / EdgeFlagOff GREY(0.3)。
 *  - 层级：Houdini 同一时刻只有一个弹层——其他菜单（contextmenu）一开，环收起（用户裁定）。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const src = (f: string) => readFileSync(resolve(__dirname, f), 'utf8')

describe('扇形角度 = Houdini 原版位置（指南针角：正北起顺时针）', () => {
  it('FLAG_ACTS：display 45 / template 135 / lock 225 / info 270 / bypass 315，数组保持顺时针序', () => {
    const bar = src('node-title-bar.ts')
    const block = bar.slice(bar.indexOf('const FLAG_ACTS'), bar.indexOf('FAN_SLOT_HALF_DEG'))
    const degs = [...block.matchAll(/key: '(\w+)'[^}]*deg: (\d+)/g)].map((m) => [m[1], Number(m[2])])
    expect(degs).toEqual([
      ['display', 45],
      ['template', 135],
      ['lock', 225],
      ['info', 270],
      ['bypass', 315],
    ])
  })
})

describe('图标字形抄原版截图', () => {
  it('忽略=黄粗下箭头 / 显示=蓝眼 / 信息=白粗 i / 锁定=浅蓝雪花 / 模板=淡紫 T 恤', () => {
    const bar = src('node-title-bar.ts')
    // 下穿箭头（bypass）：顶横杠 + 竖杆 + 下箭头，粗线
    expect(bar).toContain('M6 13.5 12 19.5 18 13.5')
    // 眼睛（display）：轮廓 + 实心瞳孔
    expect(bar).toContain('M2 12c3-5.5 6.8-7.5 10-7.5')
    expect(bar).toMatch(/ICON_DISPLAY = \[[\s\S]*circle[\s\S]*fill: 'currentColor'[\s\S]*\]/)
    // 信息（info）：圆点 + 粗体 i 路径
    expect(bar).toMatch(/ICON_INFO = \[[\s\S]*circle[\s\S]*M10 10h4\.2v8h2\.6v2\.4[\s\S]*\]/)
    // 雪花（lock）：六向辐条
    expect(bar).toMatch(/ICON_LOCK = \[[\s\S]*M12 12L21\.00 12\.00[\s\S]*\]/)
    // T 恤（template）：实心衣身 + 中缝
    expect(bar).toContain('M8.5 3.5 3.5 8l3 3 2-1.5V20.5h9V9.5l2 1.5 3-3-5-4.5')
    expect(bar).toContain('sel-ring__icon-spine')
  })
})

describe('浮窗底座：只有圆盘 / 紫芯，画在旧环的垫底层（灰帽/灰点是节点接口，不重复画）', () => {
  it('flyoutBase 用 node-ring-geometry 的圆盘/紫芯比例，不再画 cap/dot', () => {
    const bar = src('node-title-bar.ts')
    expect(bar).toContain("from './node-ring-geometry.ts'")
    expect(bar).toContain('RING_FLYOUT.discRadius')
    expect(bar).toContain('RING_FLYOUT.coreRadius')
    // 持久环半径必须从同一真源派生，禁止再写死 54（曾误把原版半径 85 当直径除 2）
    expect(bar).toMatch(/const DISC_R_PX = RING_FLYOUT\.discRadius \* REF_SELECT_W_PX/)
    expect(bar).not.toMatch(/const DISC_R_PX = 54\b/)
    // 盘外缘钳制只算 DISC_R_PX，不再叠加环宽/间隙（叠加会把 0.497W 压到 0.464W）
    expect(bar).toMatch(/\/ \(2 \* DISC_R_PX\)\)/)
    expect(bar).not.toMatch(/RING_CLEARANCE_PX|RING_WIDTH_PX/)
    expect(bar).not.toContain('ringCapPath')
    expect(bar).not.toContain('sel-ring__base-cap')
    expect(bar).not.toContain('sel-ring__base-dot')
    expect(bar).toContain('function flyoutBase')
  })
  it('CSS 只有两个底座类；圆盘/紫芯用 Houdini 源码高亮色 + 半透明；不再有另画的 .alpha-node__ring 那套', () => {
    const css = src('node-alpha-node-layout-fix.css')
    for (const cls of ['sel-ring__base-disc', 'sel-ring__base-core']) {
      expect(css).toContain('.' + cls)
    }
    expect(css).not.toContain('sel-ring__base-cap')
    expect(css).not.toContain('sel-ring__base-dot')
    // 暗档 = NodeGraphDark.inc GraphDisplayHighlight #44679A / GraphRenderHighlight #9273CB
    expect(css).toContain('--an-ring-disc: #44679a')
    expect(css).toContain('--an-ring-core: #9273cb')
    // 浅档 = NodeGraphLight.inc GraphDisplayHighlight #37547D
    expect(css).toMatch(/\[data-theme='light'\] \.node-editor-shell[\s\S]*?--an-ring-disc: #37547d/)
    expect(css).toMatch(/\.sel-ring__base-disc\s*\{[^}]*fill-opacity: 0\.5/)
    expect(css).toMatch(/\.sel-ring__base-core\s*\{[^}]*fill-opacity: 0\.4/)
    expect(css).not.toContain('alpha-node__ring')
    expect(src('node-title-bar.ts')).not.toContain('isMergeRingNode')
  })
})

describe('外缘指示条 / 信息格 / 图标色 = 原版', () => {
  it('扇区外缘条厚由几何给（strip），灭态 --an-flyout-edge、亮态 --sel-flag-color', () => {
    const bar = src('node-title-bar.ts')
    expect(bar).toContain("class: 'sel-ring__strip'")
    expect(bar).toContain('g.rOut - g.strip')
    const css = src('node-alpha-node-layout-fix.css')
    expect(css).toMatch(/\.sel-ring__strip\s*\{[^}]*fill: var\(--an-flyout-edge\)/)
    expect(css).toMatch(/\.sel-ring__slot--on \.sel-ring__strip\s*\{[^}]*fill: var\(--sel-flag-color\)/)
  })
  it('信息格没有指示条，整块 GREY(0.1) 底', () => {
    const bar = src('node-title-bar.ts')
    expect(bar).toContain("const isInfo = act.key === 'info'")
    expect(bar).toContain('const stripD = isInfo ? null')
    const css = src('node-alpha-node-layout-fix.css')
    expect(css).toMatch(/\.sel-ring__slot--info\[data-key="info"\] \.sel-ring__sector\s*\{[^}]*fill: var\(--an-ring-info\)/)
  })
  it('图标色按旗走原版令牌（--an-ring-icon-*）', () => {
    const css = src('node-alpha-node-layout-fix.css')
    for (const k of ['bypass', 'display', 'info', 'lock', 'template']) {
      expect(css).toContain(`--an-ring-icon-${k}:`)
    }
    expect(css).toMatch(/\.sel-ring__slot\[data-key="display"\]\s*\{[^}]*--sel-icon-color: var\(--an-ring-icon-display\)/)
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
  it('组三动作占同一角栅格：rename 45 / color 225 / ungroup 315（不再占 180 信息位）', () => {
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

describe('旧环遗留死代码已清（v30 收成 5 格扇形后无消费者）', () => {
  it('node-title-bar 不再留 getNodeColor/getNodeName/onResetNode/runProgress/pctOf 与未用的 geometry.alpha', () => {
    const bar = src('node-title-bar.ts')
    expect(bar).not.toMatch(/function getNodeColor|function getNodeName|function onResetNode|const runProgress|function pctOf/)
    expect(bar).not.toContain("emit('reset-node'")
    expect(bar).not.toContain('FLYOUT_REGION_ALPHA')
    expect(bar).not.toMatch(/alpha:[ \t]*[A-Z_]+/)
  })
})
