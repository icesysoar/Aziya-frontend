import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const css = () => fs.readFileSync(path.join(__dirname, 'node-alpha-node-layout-fix.css'), 'utf8')

describe('高 DPI 描边单独加粗（Houdini GraphBorderWidth 2 / GraphHighDPIBorderWidth 3）', () => {
  it('板描边宽度走独立度量 token（真值 2px），不写死在 border 简写里', () => {
    expect(css()).toContain('--an-plate-border-w: 2px')
    // 瓦片描边走 Houdini 真轮廓 SVG（rect 切角多边形），不再用圆角矩形 border
    expect(css()).toMatch(/stroke-width:\s*var\(--an-plate-border-w\)/)
  })

  it('高 DPI 档（≥2dppx）单独加粗到 3px，1x 屏保持 2px 零变化', () => {
    expect(css()).toMatch(/@media[^{]*min-resolution:\s*2dppx/)
    // 媒体查询块内把 token 覆盖成 3px
    const m = css().match(/@media[^{]*min-resolution:\s*2dppx[^{]*\{([\s\S]*?)\n\}/)
    expect(m).not.toBeNull()
    expect(m![1]).toContain('--an-plate-border-w: 3px')
  })
})
