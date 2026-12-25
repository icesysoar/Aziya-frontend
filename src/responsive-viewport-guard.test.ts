/**
 * responsive-viewport-guard.test.ts — 批次 4 第二段（动态视口高度 / 安全区 / 四视口基线）守卫。
 * 锁住：viewport-fit=cover、三处全高容器的 100vh→100dvh 渐进增强、
 *       安全区 env() 只在窄屏/粗指针分支出现（桌面 0 规则）、验收视口单一出处。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { BASELINE_VIEWPORTS, MIN_VIEWPORT } from './core-responsive.ts'

const ROOT = path.resolve(__dirname, '..')
const read = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf8')

describe('批次 4 第二段 · 动态视口与安全区', () => {
  it('验收视口与底线沿唯一出处，四视口齐全', () => {
    expect(BASELINE_VIEWPORTS.map((v) => [v.id, v.width, v.height])).toEqual([
      ['phone', 390, 844],
      ['tablet', 768, 1024],
      ['desktop', 1180, 800],
    ])
    expect(MIN_VIEWPORT).toEqual({ width: 360, height: 640 })
  })

  it('viewport meta 声明 viewport-fit=cover 才允许 env(safe-area-inset-*) 生效', () => {
    expect(read('src/index.html')).toMatch(/<meta name="viewport"[^>]*viewport-fit=cover/)
  })

  it('三处全高容器保留 100vh 回退并渐进增强到 100dvh', () => {
    for (const [file, selector] of [
      ['src/App.vue', '.app-root'],
      ['src/core-05-app-layout.css', '.app-shell'],
      ['src/ui-chat-workbench.css', '.cw'],
    ]) {
      const src = read(file)
      const m = src.match(new RegExp(`\\${selector}\\s*\\{[\\s\\S]*?\\}`))
      expect(m, `${file} 缺少 ${selector} 规则`).toBeTruthy()
      const block = m![0]
      expect(block).toMatch(/height:\s*100vh;/)
      expect(block).toMatch(/height:\s*100dvh;/)
      expect(block.indexOf('100vh;')).toBeLessThan(block.indexOf('100dvh;'))
    }
  })

  it('安全区 env() 只落在窄屏/粗指针分支，桌面档零规则', () => {
    const css = read('src/ui-responsive-touch.css').replace(/\/\*[\s\S]*?\*\//g, '')
    let depth = 0
    for (const ch of css.replace(/@media[^{]+\{/g, '{')) {
      if (ch === '{') depth++
      else if (ch === '}') depth--
      else if (depth === 0 && /[a-zA-Z]/.test(ch)) {
        throw new Error('ui-responsive-touch.css 出现媒体分支之外的顶层样式')
      }
    }
    expect(depth).toBe(0)
    for (const edge of ['top', 'right', 'bottom', 'left']) {
      expect(css).toContain(`env(safe-area-inset-${edge}, 0px)`)
    }
    const mediaBlocks = css.match(/@media[^{]+\{[\s\S]*?\n\}/g) ?? []
    const safeBlock = mediaBlocks.find((b) => b.includes('env(safe-area-inset-top'))
    expect(safeBlock).toContain('@media (max-width: 1023px), (pointer: coarse)')
    const outside = css.replace(/@media[^{]+\{[\s\S]*?\n\}/g, '')
    expect(outside).not.toContain('env(safe-area-inset')
  })

  it('四视口真机回归脚本从唯一出处解析视口，不另抄常量', () => {
    const script = read('scripts/audit-responsive-viewports.mjs')
    expect(script).toContain("path.join(ROOT, 'src/core-responsive.ts')")
    expect(script).toContain('BASELINE_VIEWPORTS')
    expect(script).toContain('MIN_VIEWPORT')
  })
})
