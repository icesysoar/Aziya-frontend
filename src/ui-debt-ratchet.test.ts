// @vitest-environment node
/**
 * T04 六包样式欠债棘轮闸：
 * 冻结基线（scripts/fixtures/ui-debt-baseline.json）对照当前工作区，每包每类只许减不许增。
 * 正例：持平/减少 → 绿；反例：新增一处裸圆角/裸 px → 红并指到文件行号。
 */
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_DEBT_BASELINE,
  DEBT_METRICS,
  DEBT_PACKAGES,
  buildDebtBaseline,
  evaluateDebtGate,
  formatDebtGate,
  loadDebtBaseline,
  measureDebtPackages,
} from '../scripts/audit-app-controls.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGES_ROOT = path.join(ROOT, 'node-packages')
const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function makeTempPackage(initial: string): { root: string; file: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-debt-'))
  tempDirs.push(root)
  const pkgDir = path.join(root, 'canvas-board')
  fs.mkdirSync(pkgDir, { recursive: true })
  const file = path.join(pkgDir, 'Board.vue')
  fs.writeFileSync(file, initial)
  return { root, file }
}

describe('欠债棘轮闸（T04）', () => {
  it('冻结基线存在且覆盖六包与六类指标', () => {
    expect(fs.existsSync(DEFAULT_DEBT_BASELINE)).toBe(true)
    const baseline = loadDebtBaseline(DEFAULT_DEBT_BASELINE)
    expect(baseline.packages).toEqual([...DEBT_PACKAGES])
    expect(baseline.metrics).toEqual([...DEBT_METRICS])
    for (const pkg of DEBT_PACKAGES) {
      for (const metric of DEBT_METRICS) {
        expect(baseline.baseline[pkg]?.[metric], `${pkg}/${metric} 缺基线`).toBeTruthy()
      }
    }
  })

  it('当前工作区对基线判绿（持平或已减少）', () => {
    const baseline = loadDebtBaseline(DEFAULT_DEBT_BASELINE)
    const measured = measureDebtPackages(PACKAGES_ROOT, baseline.packages)
    const verdict = evaluateDebtGate(baseline, measured)
    expect(verdict.violations).toEqual([])
    expect(verdict.ok).toBe(true)
  })

  it('反例：新增一处裸圆角判红并指名文件行号；减少判绿放行', () => {
    const clean = '<template><div class="a" /></template>\n<style scoped>\n.a { border-radius: 4px; }\n</style>\n'
    const { root, file } = makeTempPackage(clean)
    const frozen = buildDebtBaseline(root, ['canvas-board'])
    expect(frozen.baseline['canvas-board'].radiusPx.count).toBe(1)

    // 减少：删掉裸圆角 → 放行并记入 decreased
    fs.writeFileSync(file, '<template><div class="a" /></template>\n<style scoped>\n.a { border-radius: 4px; }\n</style>\n')
    fs.writeFileSync(file, '<template><div class="a" /></template>\n<style scoped>\n.a { border-radius: var(--an-radius-sm); }\n</style>\n')
    const afterDecrease = evaluateDebtGate(frozen, measureDebtPackages(root, frozen.packages))
    expect(afterDecrease.ok).toBe(true)
    expect(afterDecrease.decreased).toContainEqual({ package: 'canvas-board', metric: 'radiusPx', baseline: 1, current: 0 })

    // 新增：往 Board.vue 加一行裸圆角 7px → 判红，指到行号 4
    fs.writeFileSync(file, '<template><div class="a" /></template>\n<style scoped>\n.a { border-radius: 4px; }\n.b { border-radius: 7px; }\n</style>\n')
    const afterAdd = evaluateDebtGate(frozen, measureDebtPackages(root, frozen.packages))
    expect(afterAdd.ok).toBe(false)
    const v = afterAdd.violations.find((x) => x.package === 'canvas-board' && x.metric === 'radiusPx')
    expect(v).toBeTruthy()
    expect(v!.baseline).toBe(1)
    expect(v!.current).toBe(2)
    expect(v!.added[0]).toMatchObject({ file: 'Board.vue', line: 4 })
    expect(formatDebtGate(afterAdd)).toContain('Board.vue:4')
    expect(formatDebtGate(afterAdd)).toContain('FAIL')
  })

  it('反例：新增裸 px 字号同样判红（fontSizePx）', () => {
    const { root, file } = makeTempPackage('<style scoped>\n.a { font-size: 12px; }\n</style>\n')
    const frozen = buildDebtBaseline(root, ['canvas-board'])
    fs.writeFileSync(file, '<style scoped>\n.a { font-size: 12px; }\n.b { font-size: 23px; }\n</style>\n')
    const verdict = evaluateDebtGate(frozen, measureDebtPackages(root, frozen.packages))
    expect(verdict.ok).toBe(false)
    expect(verdict.violations.some((x) => x.metric === 'fontSizePx' && x.added.some((a) => a.line === 3))).toBe(true)
  })
})
