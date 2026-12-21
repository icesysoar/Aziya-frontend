// @vitest-environment node
/**
 * H01 回归库复核（D02/D03 后）：锁定 A01 底账的复核结果。
 * - 真实最小可用包（D05/E01 落地）进入可用样本，未造空包/假工作流；
 * - 目标计数复核：可用节点 >=20、可用工作流 >=10 已达成；可用包 30 未达 → 如实留 gap-target-packages；
 * - 过时的 D05/E01/E03 缺口条目已更新为 E03 默认循环工作流运行时播种说明；
 * - 独立复核脚本 scripts/aziya-baseline-verify.mjs 重算 PASS。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const SRC_ROOT = path.join(__dirname, '..')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(SRC_ROOT, 'docs', 'aziya-baseline-manifest.json'), 'utf8'))
const GAPS = JSON.parse(fs.readFileSync(path.join(SRC_ROOT, 'docs', 'aziya-baseline-gaps.json'), 'utf8'))
const NEW_PACKAGES = ['pure-fn', 'sub-text-clean', 'sub-json-map', 'sub-array-filter']
const NEW_TYPES = [
  'pure.date-format', 'pure.text-template', 'pure.json-pick',
  'subtext.clean', 'subtext.merge', 'subtext.flow',
  'subjson.pick', 'subjson.map', 'subjson.flow',
  'subarray.source', 'subarray.filter', 'subarray.merge', 'subarray.flow',
]

describe('H01 底账复核：真实新包入样本，目标计数按实有量复核', () => {
  it('4 个真实新包及其 13 型全部 usable=true 且 wip=false', () => {
    for (const id of NEW_PACKAGES) {
      const pkg = MANIFEST.packages.find((p: any) => p.id === id)
      expect(pkg, `缺包 ${id}`).toBeTruthy()
      expect(pkg.usable, `${id} 应可用`).toBe(true)
      expect(pkg.wip, `${id} 不应为 WIP`).toBe(false)
      expect(pkg.gapReason, `${id} 可用项 gapReason 应为空`).toBe('')
    }
    for (const type of NEW_TYPES) {
      const node = MANIFEST.nodes.find((n: any) => n.type === type)
      expect(node, `缺节点 ${type}`).toBeTruthy()
      expect(node.usable, `${type} 应可用`).toBe(true)
      expect(node.wip, `${type} 不应为 WIP`).toBe(false)
    }
  })

  it('新包 6 张工作流进入可用工作流；可用节点 >=20、可用工作流 >=10 已达成', () => {
    const usableWf = MANIFEST.workflows.filter((w: any) => w.usable && !w.wip)
    const newPkgWf = usableWf.filter((w: any) => NEW_PACKAGES.includes(w.package))
    expect(newPkgWf.length, '新包可用工作流应为 6 张（pure-fn 3 + 3 子图包各 1）').toBe(6)
    for (const w of newPkgWf) expect(w.source).toBe('package-workflow')

    const usableNodes = MANIFEST.nodes.filter((n: any) => n.usable && !n.wip).length
    const usableWorkflows = usableWf.length
    const usablePackages = MANIFEST.packages.filter((p: any) => p.usable && !p.wip && p.kind !== 'template').length
    expect(usableNodes).toBeGreaterThanOrEqual(20)
    expect(usableWorkflows).toBeGreaterThanOrEqual(10)
    expect(usablePackages).toBe(6)
    expect(MANIFEST.summary.nodesUsable).toBe(usableNodes)
    expect(MANIFEST.summary.workflowsUsable).toBe(usableWorkflows)
    expect(MANIFEST.summary.packagesUsable).toBe(usablePackages)
  })

  it('目标缺口只留 packages（当前 6/30）；nodes/workflows 达标不硬造缺口', () => {
    const targetGaps = GAPS.gaps.filter((g: any) => g.category === 'target')
    expect(targetGaps.map((g: any) => g.id)).toEqual(['gap-target-packages'])
    expect(targetGaps[0].gapReason).toContain('6/30')
    expect(GAPS.gaps.some((g: any) => g.id === 'gap-target-nodes')).toBe(false)
    expect(GAPS.gaps.some((g: any) => g.id === 'gap-target-workflows')).toBe(false)
  })

  it('过时缺口已复核更新：无 gap-default-cases-d05-e01-e03；E03 运行时播种与 F01 快捷入口缺口如实记录', () => {
    expect(GAPS.gaps.some((g: any) => g.id === 'gap-default-cases-d05-e01-e03')).toBe(false)
    const seedGap = GAPS.gaps.find((g: any) => g.id === 'gap-default-loop-workflow-runtime-seed')
    expect(seedGap, '缺 E03 默认循环工作流运行时播种缺口').toBeTruthy()
    expect(seedGap.target).toBe('E03 默认循环工作流')
    const f01 = GAPS.gaps.find((g: any) => g.id === 'gap-f01-preset-workflows')
    expect(f01, '缺 F01 预设工作流缺口').toBeTruthy()
    expect(f01.gapReason).toContain('11 条')
    expect(f01.gapReason).toContain('20 上限')
    expect(GAPS.summary.total).toBe(GAPS.gaps.length)
  })

  it('WIP 列表保持 5 条受保护路径不变', () => {
    const paths = MANIFEST.wip.map((w: any) => w.path)
    expect(paths).toEqual([
      'node-packages/registry.json',
      'node-packages/workbuddy-workflow/',
      '还原 Houdini 合并节点逻辑.miora',
      'src/node-chip-progress.test.ts',
      'src/node-alpha-node-layout-fix.css',
    ])
  })

  it('独立复核脚本 scripts/aziya-baseline-verify.mjs 重算 PASS', () => {
    const run = spawnSync(process.execPath, ['scripts/aziya-baseline-verify.mjs'], {
      cwd: SRC_ROOT,
      encoding: 'utf8',
    })
    const out = `${run.stdout || ''}${run.stderr || ''}`
    expect(run.status, out).toBe(0)
    expect(out).toContain('PASS')
  })
})
