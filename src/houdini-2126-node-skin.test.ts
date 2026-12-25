// 2026-12-25 Houdini 节点皮肤回归锁：灰板 + 黑缘 / 无圆底图标 / 黄色选中环 / 选中后不弹扇形 / 蓝图白板
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (f: string) => readFileSync(resolve(process.cwd(), 'src', f), 'utf8')

describe('Houdini 节点板（素板灰 + 黑描边）', () => {
  const css = read('node-alpha-node-layout-fix.css')
  it('暗/亮两档都声明 Houdini 灰板与黑缘', () => {
    expect(css).toMatch(/--an-plate-face:\s*#8f8f8f/)
    expect(css).toMatch(/--an-plate-face:\s*#c4c4c4/)
    expect(css).toMatch(/--an-plate-edge:/)
  })
  it('板体填灰、轮廓走黑缘（不再吃 --an-card 近黑）', () => {
    expect(css).toMatch(/\.node-editor-shell \.alpha-node__plate-body\s*\{[^}]*fill:\s*var\(--an-plate-face\)/)
    expect(css).toMatch(/\.node-editor-shell \.alpha-node__plate-outline\s*\{[^}]*stroke:\s*var\(--an-plate-edge\)/)
  })
  it('用户节点色只在 [data-bg] 时盖到染色层上', () => {
    expect(css).toMatch(/\.node-editor-shell \.alpha-node__plate-tint\s*\{[^}]*fill:\s*transparent/)
    expect(css).toMatch(/\.node-editor-shell \.alpha-node\[data-bg\] \.alpha-node__plate-tint\s*\{[^}]*fill:\s*var\(--node-bg\)/)
  })
})

describe('Houdini 节点图标：板上直接画字形，无彩色圆底', () => {
  const css = read('node-alpha-node-layout-fix.css')
  it('瓦片内芯片透明底、字形取节点色/覆盖色', () => {
    expect(css).toMatch(/\.node-editor-shell \.alpha-node__tile \.an-chip\s*\{[^}]*background:\s*transparent/)
    expect(css).toMatch(/color:\s*var\(--an-chip-bg,\s*var\(--np-color,\s*var\(--node-color/)
  })
})

describe('Houdini 选中态：GraphItemSelection 亮黄 + 选中后无扇形浮窗', () => {
  it('选中环色 = #eef81c（NodeGraph*.inc GraphItemSelection）', () => {
    expect(read('node-houdini-node-skin.css')).toMatch(/--an-node-ring-selected:\s*#eef81c/)
  })
  it('选中节点 hover 不再弹 ring（ringHoverInput 返回 other），选区内变化时收环', () => {
    const bar = read('node-title-bar.ts')
    expect(bar).toMatch(/if \(n && n\.selected\) return \{ kind: 'other' \}/)
    expect(bar).toMatch(/watch\(selectedIds,\s*\(\)\s*=>\s*\{[\s\S]*?fanOpen\.value = false/)
  })
  it('组框选中也用同一枚 Houdini 黄（Network Box 选中描边）', () => {
    const css = read('node-alpha-node-layout-fix.css')
    expect(css).toMatch(/\.alpha-group\.is-active\s*\{[^}]*border-color:\s*var\(--an-node-ring-selected,\s*#eef81c\)/)
  })
})

describe('Houdini subnet 壳：白板 + 橙文件夹字形 + 左上锁角标', () => {
  const css = read('node-alpha-node-layout-fix.css')
  it('蓝图板面 = 白板 --an-bp-plate，根不再铺矩形底', () => {
    expect(css).toMatch(/--an-bp-plate:\s*#f0f0f0/)
    expect(css).toMatch(/\.alpha-node--bp-tile \.alpha-node__plate-body\s*\{\s*fill:\s*var\(--an-bp-plate\)/)
    expect(css).toMatch(/\.alpha-node--bp-tile\s*\{[^}]*background:\s*transparent !important/)
  })
  it('锁角标在左上（避开右侧节点名）', () => {
    expect(css).toMatch(/\.alpha-node--bp-tile \.alpha-node__bp-corner\s*\{[^}]*left:\s*-8px[^}]*right:\s*auto/)
  })
})
