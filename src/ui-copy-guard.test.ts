// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  UI_COPY_BASELINE,
  UI_COPY_MIN_CJK,
  UI_COPY_MIN_LENGTH,
  diffUiCopyBaseline,
  scanUiCopy,
  type UiCopyEntry,
} from './ui-copy-guard.ts'

const UI_FILES = [
  'src/SettingsModal.vue',
  'src/ui-NodeLibraryPanel.vue',
  'src/ui-NodePackagesPanel.vue',
  'src/ui-LogPanel.vue',
  'src/ui-GenesPanel.vue',
  'src/ui-MarketPanel.vue',
  'src/ui-PortBusPanel.vue',
  'src/ui-NodeEditorShell.vue',
  'src/AppDockLayout.vue',
  'src/ui-AppTopShell.vue',
]

const PUNCT = /[，。；：！？、（）「」《》“”…—]/

function readRepo(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of UI_FILES) out[f] = readFileSync(resolve(process.cwd(), f), 'utf8')
  return out
}

function keyOf(e: { file: string; text: string }): string {
  return JSON.stringify([e.file, e.text])
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function sortEntries<T extends { file: string; line: number; text: string }>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => cmp(a.file, b.file) || a.line - b.line || cmp(a.text, b.text))
}

function countByKey(entries: readonly { file: string; text: string }[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const e of entries) map.set(keyOf(e), (map.get(keyOf(e)) ?? 0) + 1)
  return map
}

function injectTemplateCopy(source: string, copy: string): string {
  const idx = source.lastIndexOf('</template>')
  const probe = `<div class="alpha-copy-guard-probe">${copy}</div>\n`
  if (idx === -1) return `${source}\n${probe}`
  return source.slice(0, idx) + probe + source.slice(idx)
}

function copyWithLength(n: number): string {
  return [...('说明：' + '这是一段说明文字'.repeat(8))].slice(0, n).join('')
}

describe('ui-copy-guard：界面说明长句守卫（只许减不许增）', () => {
  it('真实扫描覆盖 ≥8 个界面文件，输出 { file, line, text } 且基线非空', () => {
    const entries = scanUiCopy(readRepo())
    const scannedFiles = new Set(entries.map((e) => e.file))
    const baselineFiles = new Set(UI_COPY_BASELINE.map((e) => e.file))
    expect(UI_FILES.length).toBeGreaterThanOrEqual(8)
    // B2/B3 清零的文件必须零命中；命中来源 + 已清零文件合计覆盖仍 ≥ 8
    const cleaned = [
      'src/AppDockLayout.vue',
      'src/ui-AppTopShell.vue',
      'src/ui-NodeLibraryPanel.vue',
      'src/ui-NodePackagesPanel.vue',
      'src/ui-GenesPanel.vue',
      'src/ui-LogPanel.vue',
      'src/ui-MarketPanel.vue',
      'src/ui-PortBusPanel.vue',
    ]
    for (const f of cleaned) expect(scannedFiles.has(f)).toBe(false)
    expect(new Set([...scannedFiles, ...cleaned]).size).toBeGreaterThanOrEqual(8)
    expect([...baselineFiles]).toEqual(['src/SettingsModal.vue'])
    expect(UI_COPY_BASELINE).toHaveLength(48)
    expect(entries.length).toBe(48)
    expect(UI_COPY_BASELINE.length).toBe(entries.length)
    for (const e of entries) {
      expect(typeof e.file).toBe('string')
      expect(Number.isInteger(e.line) && e.line >= 1).toBe(true)
      expect(typeof e.text).toBe('string')
      expect(PUNCT.test(e.text)).toBe(true)
      expect([...e.text].length).toBeGreaterThanOrEqual(UI_COPY_MIN_LENGTH)
      expect((e.text.match(/[\u3400-\u9fff]/g) || []).length).toBeGreaterThanOrEqual(UI_COPY_MIN_CJK)
      expect(UI_FILES).toContain(e.file)
    }
  })

  it('清单可复跑且确定性：同样输入两次结果相同，且不受文件键顺序影响', () => {
    const real = readRepo()
    const first = scanUiCopy(real)
    const second = scanUiCopy(real)
    expect(second).toEqual(first)
    expect(JSON.stringify(second)).toBe(JSON.stringify(first))
    const reversed: Record<string, string> = {}
    for (const key of Object.keys(real).reverse()) reversed[key] = real[key]
    expect(scanUiCopy(reversed)).toEqual(first)
    expect(first).toEqual(sortEntries(first))
  })

  it('当前仓库扫描命中全部包含在基线里（零新增，diff 无违规）', () => {
    const entries = scanUiCopy(readRepo())
    expect(diffUiCopyBaseline(entries)).toEqual([])
    const baseCounts = countByKey(UI_COPY_BASELINE)
    const curCounts = countByKey(entries)
    for (const [k, n] of curCounts) {
      expect(baseCounts.get(k), `未进基线：${k}`).toBeGreaterThanOrEqual(n)
    }
  })

  it('往任一界面文件加一句新长说明句 → diffUiCopyBaseline 报违规（判红）', () => {
    const real = readRepo()
    const baselineTotal = scanUiCopy(real).length
    const addedCopy = '这是新增的一段界面说明文字，用来确认守卫会把基线之外的长说明句判成违规。'
    for (const file of UI_FILES) {
      const modified = { ...real, [file]: injectTemplateCopy(real[file], addedCopy) }
      const entries = scanUiCopy(modified)
      const violations = diffUiCopyBaseline(entries)
      expect(violations.some((v) => v.file === file && v.text === addedCopy), `${file} 未判红`).toBe(true)
      expect(violations).toHaveLength(1)
      expect(violations[0].currentCount).toBeGreaterThan(violations[0].baselineCount)
      expect(entries.length).toBe(baselineTotal + 1)
    }
  })

  it('脚本字符串里新增长说明句同样报违规，且带正确行号', () => {
    const real = readRepo()
    const file = 'src/ui-MarketPanel.vue'
    const marker = '</script>'
    const idx = real[file].lastIndexOf(marker)
    expect(idx).toBeGreaterThan(-1)
    const added = '这是新增的一段脚本说明文字，用来确认脚本字符串里的长说明句也会被守卫判成违规。'
    const line = `<script setup lang="ts">\nconst __copyGuardProbe = '${added}'\n${marker}`
    const next = real[file].slice(0, idx) + line + real[file].slice(idx + marker.length)
    const violations = diffUiCopyBaseline(scanUiCopy({ ...real, [file]: next }))
    expect(violations).toHaveLength(1)
    expect(violations[0].file).toBe(file)
    expect(violations[0].text).toBe(added)
    expect(violations[0].line).toBeGreaterThan(0)
  })

  it('删掉一条基线命中 → 不判红（只许减）', () => {
    const real = readRepo()
    const file = 'src/SettingsModal.vue'
    const target = '清空六个覆盖值，回落到 typography.css 默认阶梯'
    const before = scanUiCopy(real)
    expect(before.some((e) => e.file === file && e.text === target)).toBe(true)
    expect(real[file]).toContain(target)
    const modified = { ...real, [file]: real[file].replace(target, '恢复默认') }
    const after = scanUiCopy(modified)
    expect(after.some((e) => e.file === file && e.text === target)).toBe(false)
    expect(after.length).toBe(before.length - 1)
    expect(after.length).toBeLessThan(UI_COPY_BASELINE.length)
    expect(diffUiCopyBaseline(after)).toEqual([])
  })

  it('同一基线文本多复制一份到界面里 → 计数超出基线仍判违规', () => {
    const real = readRepo()
    const file = 'src/SettingsModal.vue'
    const target = '每一行是一类活用它自己的模型；留空就跟会话当前选的那颗。'
    const baseCount = countByKey(UI_COPY_BASELINE).get(keyOf({ file, text: target })) ?? 0
    expect(baseCount).toBe(1)
    const modified = { ...real, [file]: injectTemplateCopy(real[file], target) }
    const violations = diffUiCopyBaseline(scanUiCopy(modified))
    expect(violations).toHaveLength(1)
    expect(violations[0].file).toBe(file)
    expect(violations[0].text).toBe(target)
    expect(violations[0].baselineCount).toBe(1)
    expect(violations[0].currentCount).toBe(2)
  })

  it('阈值边界：长度 23 不报、24 报；不含中文的代码与短标签「保存」不误伤', () => {
    expect(UI_COPY_MIN_LENGTH).toBe(24)
    expect(UI_COPY_MIN_CJK).toBeGreaterThanOrEqual(1)
    const s23 = copyWithLength(23)
    const s24 = copyWithLength(24)
    expect([...s23]).toHaveLength(23)
    expect([...s24]).toHaveLength(24)
    expect(scanUiCopy({ 'src/Boundary23.vue': `<template><div>${s23}</div></template>` })).toEqual([])
    const hit = scanUiCopy({ 'src/Boundary24.vue': `<template><div>${s24}</div></template>` })
    expect(hit).toHaveLength(1)
    expect(hit[0].text).toBe(s24)
    expect(hit[0].line).toBe(1)
    const noCopy = [
      '<template>',
      '  <button>保存</button>',
      '  <button>取消</button>',
      '</template>',
      '<script setup lang="ts">',
      "const endpoint = 'this-is-a-long-english-identifier-without-any-chinese-characters'",
      "const cls = 'alpha-settings__panel-desc alpha-settings__row-desc alpha-settings__models-hint'",
      '</script>',
    ].join('\n')
    expect(scanUiCopy({ 'src/NoCopy.vue': noCopy })).toEqual([])
    expect(scanUiCopy({})).toEqual([])
  })

  it('排除注释、样式、测试文件、开发日志/异常与属性键名', () => {
    const vueFixture = [
      '<template>',
      '  <!-- 这是一段很长的中文注释说明，长度远远超过二十四字，绝不应该被当成界面说明文案 -->',
      '  <button>保存</button>',
      '</template>',
      '<script setup lang="ts">',
      '// 这是一段很长的中文行注释说明，长度远远超过二十四字，绝不应该被当成界面说明文案',
      '/* 这是一段很长的中文块注释说明，长度远远超过二十四字，绝不应该被当成界面说明文案 */',
      "const w = () => console.warn('这是一段很长的中文开发日志提示，长度超过二十四字但不应算界面文案。')",
      "const l = () => logger.warn('App', '这是一段很长的中文运行日志提示，长度超过二十四字但不应算界面文案。', 1)",
      "const boom = () => { throw new Error('这是一段很长的中文异常信息，长度超过二十四字但它属于代码异常而非界面文案。') }",
      "const dict = { '这是一段很长的中文键名说明文字，长度超过二十四字但不属于界面文案。': 1 }",
      "const code = 'this string is long enough but contains no chinese characters at all'",
      '</script>',
      '<style>',
      ".x::after { content: '这是一段样式里的中文内容，长度也很长但属于样式不应被扫描'; }",
      '/* 这是一段很长的中文样式注释说明，长度远远超过二十四字，绝不应该被当成界面说明文案 */',
      '</style>',
    ].join('\n')
    expect(scanUiCopy({ 'src/Fixture.vue': vueFixture })).toEqual([])
    expect(
      scanUiCopy({
        'src/foo.test.ts': "const s = '这是一段足够长的中文说明文字，长度超过二十四字但测试文件必须排除。'",
        'src/bar.spec.ts': "const s = '这是一段足够长的中文说明文字，长度超过二十四字但测试文件必须排除。'",
        'src/__tests__/helper.ts': "const s = '这是一段足够长的中文说明文字，长度超过二十四字但测试目录必须排除。'",
      }),
    ).toEqual([])
  })

  it('识别模板文本、静态属性、绑定属性表达式与脚本字符串中的长说明句', () => {
    const fixture = [
      '<template>',
      '  <p>这里是一段足够长的界面说明文案，用来告诉用户当前这个区域到底该怎么操作。</p>',
      '  <button title="这里是一段足够长的悬停说明文案，用来告诉用户这个按钮点下去会发生什么。">按钮</button>',
      "  <button :title=\"ok ? '这是一段足够长的动态说明文案，用来告诉用户当前状态的含义是什么。' : '短'\">按钮</button>",
      '</template>',
      '<script setup lang="ts">',
      "const tip = '这是一段足够长的脚本说明文案，用来告诉用户保存之后会发生什么变化。'",
      "const short = '保存'",
      '</script>',
    ].join('\n')
    const entries = scanUiCopy({ 'src/Probe.vue': fixture })
    expect(entries).toHaveLength(4)
    const byText = new Map<string, UiCopyEntry>(entries.map((e) => [e.text, e]))
    expect(byText.get('这里是一段足够长的界面说明文案，用来告诉用户当前这个区域到底该怎么操作。')?.line).toBe(2)
    expect(byText.get('这里是一段足够长的悬停说明文案，用来告诉用户这个按钮点下去会发生什么。')?.line).toBe(3)
    expect(byText.get('这是一段足够长的动态说明文案，用来告诉用户当前状态的含义是什么。')?.line).toBe(4)
    expect(byText.get('这是一段足够长的脚本说明文案，用来告诉用户保存之后会发生什么变化。')?.line).toBe(7)
  })

  it('冻结基线形状：按文件/行/文本排序、键唯一、只含界面文件', () => {
    expect(UI_COPY_BASELINE).toEqual(sortEntries(UI_COPY_BASELINE))
    const counts = countByKey(UI_COPY_BASELINE)
    for (const [k, n] of counts) expect(n, `基线键重复：${k}`).toBe(1)
    for (const b of UI_COPY_BASELINE) {
      expect(UI_FILES).toContain(b.file)
      expect(b.file.endsWith('.test.ts')).toBe(false)
      expect(PUNCT.test(b.text)).toBe(true)
    }
  })
})
