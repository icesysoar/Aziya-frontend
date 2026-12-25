/**
 * responsive-panels-guard.test.ts — 多端适配 · 批次 3（面板与弹层）接线守卫。
 *
 * 与批次 0/1/2 的 `responsive-spec.test.ts` 分开落盘，便于并行推进不撞同一文件。
 * 守两件事：
 * 1) 面板与弹层的窄屏分支逐项落地（改回原样即红）；
 * 2) 桌面档（>=1024）既有宽度基准逐像素不动，新增断点只用规范档 639/1023。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '..')
const read = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf8')

/** 每个文件必须命中的“窄屏接线”锚点：文件改回批次 3 之前即红 */
const BATCH3_WIRING: Record<string, string[]> = {
  'src/ui-NodeLibraryPanel.vue': [
    '@media (max-width: 1023px)',
    '.alpha-lib { max-width: min(420px, calc(100vw - 24px)); }',
    '@media (max-width: 639px)',
  ],
  'src/ui-NodePackagesPanel.vue': [
    '.alpha-pkgs__tools { flex-wrap: wrap; }',
    '.alpha-pkgs__remote { flex-wrap: wrap; }',
    '@media (max-width: 639px)',
  ],
  'src/node-alpha-editor-shell.css': [
    '.node-editor-shell .alpha-mkt__remote { flex-wrap: wrap; }',
    '.node-editor-shell .alpha-mkt__head { flex-wrap: wrap; }',
    '.node-editor-shell .alpha-mkt__acts { margin-left: 0; }',
  ],
  'src/ui-right-side-panel.css': [
    'width: clamp(240px, 30vw, 320px);',
    'width: 100vw;',
  ],
  'src/ui-AppRightDrawer.vue': [
    'max-width: calc(100vw - 32px);',
    '@media (max-width: 639px)',
  ],
  'src/ui-AppConfirmModal.vue': [
    'max-height: calc(100dvh - 32px);',
    '.an-modal-button-container { display: flex; flex-wrap: wrap;',
    '@media (max-width: 639px)',
  ],
  'src/ui-WorkflowStartList.vue': [
    '.w1-start__head { display: flex; flex-wrap: wrap;',
    '.w1-start__actions { display: flex; flex-wrap: wrap;',
  ],
  'src/ui-CapabilityPanel.vue': [
    '@media (max-width: 1023px)',
    '.cap-panel__ctl { width: auto; flex: 1 1 120px; max-width: 100%; }',
  ],
}

/** 桌面档宽度基准：这些值一动，>=1024 的既有外观就变了 */
const DESKTOP_BASELINE: Array<[string, string]> = [
  ['src/ui-right-side-panel.css', '  width: 320px;'],
  ['src/ui-AppRightDrawer.vue', '  width: 280px;'],
  ['src/ui-AppConfirmModal.vue', '  width: 560px;'],
  ['src/ui-CapabilityPanel.vue', '.cap-panel__ctl { width: 140px; min-width: 0; }'],
]

function mediaWidths(css: string): number[] {
  const out: number[] = []
  const re = /@media([^{]*)\{/g
  let m: RegExpExecArray | null
  while ((m = re.exec(css))) {
    const w = /(?:min|max)-width:\s*([0-9.]+)px/g
    let hit: RegExpExecArray | null
    while ((hit = w.exec(m[1] || ''))) out.push(Number(hit[1]))
  }
  return out
}

describe('批次 3 · 面板与弹层窄屏接线', () => {
  it('八份面板/弹层样式全部落了窄屏分支，逐项锚点可核对', () => {
    const misses: string[] = []
    for (const [file, anchors] of Object.entries(BATCH3_WIRING)) {
      const text = read(file)
      for (const anchor of anchors) {
        if (!text.includes(anchor)) misses.push(`${file} 缺 ${anchor}`)
      }
    }
    expect(misses).toEqual([])
  })

  it('这些文件的媒体查询宽度只用规范档 639 / 1023', () => {
    const bad: string[] = []
    for (const file of Object.keys(BATCH3_WIRING)) {
      for (const w of mediaWidths(read(file))) {
        if (w !== 639 && w !== 1023) bad.push(`${file}: ${w}px`)
      }
    }
    expect(bad).toEqual([])
  })

  it('桌面档宽度基准零改动', () => {
    const misses = DESKTOP_BASELINE
      .filter(([file, line]) => !read(file).includes(line))
      .map(([file, line]) => `${file} 桌面基准被改: ${line}`)
    expect(misses).toEqual([])
  })
})
