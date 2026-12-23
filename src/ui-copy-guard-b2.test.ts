// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { UI_COPY_BASELINE, diffUiCopyBaseline, scanUiCopy } from './ui-copy-guard.ts'

const TARGET_FILES = [
  'src/AppDockLayout.vue',
  'src/ui-AppTopShell.vue',
  'src/ui-NodeLibraryPanel.vue',
  'src/ui-MarketPanel.vue',
]

const UI_FILES = [
  'src/SettingsModal.vue',
  ...TARGET_FILES,
  'src/ui-NodePackagesPanel.vue',
  'src/ui-LogPanel.vue',
  'src/ui-GenesPanel.vue',
  'src/ui-PortBusPanel.vue',
  'src/ui-NodeEditorShell.vue',
]

const SETTINGS_BASELINE_SHA256 = '510adc539a5376531417ca641fc253a24e96df6b70441a214051234f6daa8616'

function readFiles(files: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of files) out[f] = readFileSync(resolve(process.cwd(), f), 'utf8')
  return out
}

describe('B2：四个界面文件的长说明句清零且基线只减不增', () => {
  it('四个目标文件长说明句命中数均为 0，且基线中不再有这些文件的条目', () => {
    const entries = scanUiCopy(readFiles(TARGET_FILES))
    for (const file of TARGET_FILES) {
      expect(entries.filter((e) => e.file === file), file).toEqual([])
      expect(UI_COPY_BASELINE.filter((e) => e.file === file), file).toEqual([])
    }
  })

  it('新扫描无基线违规，基线总数 48（仅 SettingsModal），SettingsModal 48 条原样保留', () => {
    const entries = scanUiCopy(readFiles(UI_FILES))
    expect(diffUiCopyBaseline(entries)).toEqual([])
    expect(UI_COPY_BASELINE).toHaveLength(48)
    expect(new Set(UI_COPY_BASELINE.map((e) => e.file))).toEqual(new Set(['src/SettingsModal.vue']))
    const settingsBase = UI_COPY_BASELINE.filter((e) => e.file === 'src/SettingsModal.vue')
    expect(settingsBase).toHaveLength(48)
    const digest = createHash('sha256').update(JSON.stringify(settingsBase.map((e) => e.text))).digest('hex')
    expect(digest).toBe(SETTINGS_BASELINE_SHA256)
    expect(entries.filter((e) => e.file === 'src/SettingsModal.vue')).toHaveLength(48)
    expect(entries).toHaveLength(48)
  })

  it('必要提示信息未丢失：恢复连接、未保存改动、滚轮翻看、展开剩余、卸载失败原因', () => {
    const src = readFiles(TARGET_FILES)
    expect(src['src/AppDockLayout.vue']).toContain('后端已恢复连接（${backendAddr}）')
    expect(src['src/ui-AppTopShell.vue']).toContain('有未保存改动（Ctrl+S 保存）')
    expect(src['src/ui-AppTopShell.vue']).toContain('（滚轮翻看）')
    expect(src['src/ui-AppTopShell.vue']).toContain('Browser 插件')
    expect(src['src/ui-NodeLibraryPanel.vue']).toContain('展开本节剩余 ${restOf(block)} 条')
    expect(src['src/ui-MarketPanel.vue']).toContain('卸载失败：${p.name} 正在使用')
  })
})
