// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { UI_COPY_BASELINE, diffUiCopyBaseline, scanUiCopy } from './ui-copy-guard.ts'

const PANEL_FILES = [
  'src/ui-NodeLibraryPanel.vue',
  'src/ui-NodePackagesPanel.vue',
  'src/ui-GenesPanel.vue',
  'src/ui-LogPanel.vue',
  'src/ui-MarketPanel.vue',
  'src/ui-PortBusPanel.vue',
]

const SETTINGS = 'src/SettingsModal.vue'

function readFiles(files: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of files) out[f] = readFileSync(resolve(process.cwd(), f), 'utf8')
  return out
}

function injectTemplateCopy(source: string, copy: string): string {
  const idx = source.lastIndexOf('</template>')
  const probe = `<div class="alpha-copy-guard-probe">${copy}</div>\n`
  if (idx === -1) return `${source}\n${probe}`
  return source.slice(0, idx) + probe + source.slice(idx)
}

describe('B3：6 个面板长说明句清零且基线只剩 SettingsModal', () => {
  it('6 个面板扫描命中均为 0，基线中不再有这 6 个面板的条目', () => {
    const entries = scanUiCopy(readFiles(PANEL_FILES))
    for (const file of PANEL_FILES) {
      expect(entries.filter((e) => e.file === file), file).toEqual([])
      expect(UI_COPY_BASELINE.filter((e) => e.file === file), file).toEqual([])
    }
    expect(entries).toEqual([])
  })

  it('基线条目全部属于 SettingsModal.vue，共 48 条且保持排序', () => {
    expect(UI_COPY_BASELINE).toHaveLength(48)
    expect(UI_COPY_BASELINE.every((e) => e.file === SETTINGS)).toBe(true)
    const sorted = [...UI_COPY_BASELINE].sort((a, b) => {
      if (a.file !== b.file) return a.file < b.file ? -1 : 1
      if (a.line !== b.line) return a.line - b.line
      return a.text < b.text ? -1 : a.text > b.text ? 1 : 0
    })
    expect(UI_COPY_BASELINE).toEqual(sorted)
  })

  it('往任一清理过的面板注入长说明句 → diffUiCopyBaseline 仍判违规', () => {
    const real = readFiles(PANEL_FILES)
    const addedCopy = '这是新增的一段面板说明文字，用来确认清理之后守卫仍会把基线之外的长说明句判成违规。'
    for (const file of PANEL_FILES) {
      const modified = { ...real, [file]: injectTemplateCopy(real[file], addedCopy) }
      const entries = scanUiCopy(modified)
      const violations = diffUiCopyBaseline(entries)
      expect(violations.some((v) => v.file === file && v.text === addedCopy), `${file} 未判红`).toBe(true)
      expect(violations).toHaveLength(1)
      expect(violations[0]).toMatchObject({ file, text: addedCopy, baselineCount: 0, currentCount: 1 })
    }
  })

  it('清理后必要提示信息仍在：卸载失败原因 / 空态 / 降级原因 / 验证失败', () => {
    const src = readFiles(PANEL_FILES)
    expect(src['src/ui-NodePackagesPanel.vue']).toContain('卸载失败：${m.market?.name || m.slug} 正在使用')
    expect(src['src/ui-NodePackagesPanel.vue']).toContain('暂无节点包')
    expect(src['src/ui-LogPanel.vue']).toContain('暂无日志')
    expect(src['src/ui-GenesPanel.vue']).toContain('基因库数据源不可用')
    expect(src['src/ui-GenesPanel.vue']).toContain('这份基因库读不出来')
    expect(src['src/ui-GenesPanel.vue']).toContain('验证失败：')
    expect(src['src/ui-MarketPanel.vue']).toContain('卸载失败：${p.name} 正在使用')
  })
})
