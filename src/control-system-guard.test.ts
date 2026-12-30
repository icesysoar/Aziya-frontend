// @vitest-environment node
/**
 * control-system-guard.test.ts — 通用层守卫闸。
 *
 * 目的：证明控件系统「通用层」没有 DSH 业务硬编码 —— 控件 id 前缀 `dsh.`、
 * deepseek 字样、DSH 大写缩写，以及「自动审查 / 任务标题 / 模型下拉」三个业务中文字面量，
 * 都只能留在声明层（src/dsh-composer-declaration.ts 一类 *-declaration 文件），
 * 不得渗进通用层源码。
 *
 * 扫描对象是写死的清单；清单里的文件尚未创建时跳过该文件（console 提示，不算失败）。
 * 结构断言另查 core-control-registry / core-control-layout 的 import：通用层不得
 * 反向依赖任何 *-declaration 文件。
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 通用层文件清单（写死；文件不存在 = 尚未创建，跳过不算失败）。 */
const GENERIC_LAYER_FILES = [
  'src/core-control-registry.ts',
  'src/core-control-layout.ts',
  'src/core-control-stage.vue',
  'src/ui-ControlPaletteDock.vue',
  'src/ui-ControlInspector.vue',
] as const

/** 判据：通用层源码里不得出现的模式（源码文本逐条打靶）。 */
const FORBIDDEN_PATTERNS: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: '控件 id 前缀 dsh.', re: /dsh\./i },
  { label: 'deepseek 字样', re: /deepseek/i },
  { label: 'DSH 大写缩写', re: /DSH\b/ },
  { label: '中文字面量「自动审查」', re: /自动审查/u },
  { label: '中文字面量「任务标题」', re: /任务标题/u },
  { label: '中文字面量「模型下拉」', re: /模型下拉/u },
]

function readIfExists(relPath: string): string | null {
  const abs = path.join(REPO_ROOT, relPath)
  if (!existsSync(abs)) {
    console.log(`[control-system-guard] 跳过（文件尚未创建）：${relPath}`)
    return null
  }
  return readFileSync(abs, 'utf8')
}

describe('通用层无 DSH 硬编码', () => {
  it('清单里的通用层文件不出现 dsh./deepseek/DSH 与三个业务中文字面量', () => {
    let scanned = 0
    for (const rel of GENERIC_LAYER_FILES) {
      const src = readIfExists(rel)
      if (src === null) continue
      scanned += 1
      for (const { label, re } of FORBIDDEN_PATTERNS) {
        const m = src.match(re)
        expect(m, `${rel} 命中禁则「${label}」：${m ? JSON.stringify(m[0]) : ''}`).toBeNull()
      }
    }
    // 通用层文件尚未创建时全部跳过属预期（不算失败）；一旦有文件存在，上面的判红即生效。
    console.log(`[control-system-guard] 实际扫描 ${scanned}/${GENERIC_LAYER_FILES.length} 个文件`)
    expect(scanned).toBeLessThanOrEqual(GENERIC_LAYER_FILES.length)
  })

  it('core-control-registry / core-control-layout 不 import 任何 *-declaration 文件', () => {
    const importRe = /(?:\bimport\b[\s\S]*?\bfrom\b|\bimport\s*\(\s*|\bexport\b[\s\S]*?\bfrom\b)\s*['"]([^'"]+)['"]/g
    const structural = ['src/core-control-registry.ts', 'src/core-control-layout.ts']
    let scanned = 0
    for (const rel of structural) {
      const src = readIfExists(rel)
      if (src === null) continue
      scanned += 1
      for (const m of src.matchAll(importRe)) {
        const spec = m[1]
        expect(spec, `${rel} 反向依赖了声明层：${spec}`).not.toMatch(/-declaration$/)
        expect(spec, `${rel} 反向依赖了声明层（目录形式）：${spec}`).not.toMatch(/\/[^/']*declaration[^/']*$/i)
      }
    }
    console.log(`[control-system-guard] 结构断言实际扫描 ${scanned}/2 个文件（0 个属预期跳过）`)
    expect(scanned).toBeLessThanOrEqual(2)
  })
})