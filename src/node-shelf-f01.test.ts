// @vitest-environment node
/**
 * F01 节点搜索和工具架：
 * - manifest 全部可用包可搜（每个可用包的每个类型都搜得到，非可用包/WIP 不出现）；
 * - 快捷入口顺序固定：内置 → 非 WIP 包 → 预设工作流，最多 20 条；
 * - 不足 20 时如实返回 gap（不硬造条目）。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  F01_QUICK_LIMIT,
  DEFAULT_LOOP_PRESET_WORKFLOWS,
  buildShelfNodeIndex,
  searchShelfNodes,
  buildQuickShelf,
} from './node-shelf-f01.ts'

const SRC_ROOT = path.join(__dirname, '..')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(SRC_ROOT, 'docs', 'aziya-baseline-manifest.json'), 'utf8'))

const usablePackages = (MANIFEST.packages || []).filter((p: any) => p && p.usable === true && p.wip === false)
const unusablePackages = (MANIFEST.packages || []).filter((p: any) => !p || p.usable !== true || p.wip === true)
const usablePkgWorkflows = (MANIFEST.workflows || []).filter(
  (w: any) => w && w.usable === true && w.wip === false && w.source === 'package-workflow',
)

describe('F01 节点搜索: manifest 全部可用包可搜', () => {
  it('索引覆盖 manifest 全部可用包的每个类型，不含 WIP / 不可用包', () => {
    const index = buildShelfNodeIndex(MANIFEST)
    for (const pkg of usablePackages) {
      for (const type of pkg.types || []) {
        expect(index.some((e) => e.type === type && e.package === pkg.id), `缺 ${pkg.id} 的 ${type}`).toBe(true)
      }
    }
    for (const pkg of unusablePackages) {
      for (const type of pkg.types || []) {
        expect(index.some((e) => e.type === type), `不可用包 ${pkg.id} 的 ${type} 不应入索引`).toBe(false)
      }
    }
    // T12 扩量后 43 型 = 内置 5 + 样例 1 + D05/E01 新包 13 + util.* 24
    expect(index.length).toBeGreaterThanOrEqual(18)
    expect(new Set(index.map((e) => e.type)).size).toBe(index.length)
  })

  it('每个可用包都能被搜到：按类型精确搜 / 按包 id 搜 / 大小写不敏感', () => {
    const index = buildShelfNodeIndex(MANIFEST)
    for (const pkg of usablePackages) {
      for (const type of pkg.types || []) {
        const hit = searchShelfNodes(index, type)
        expect(hit.some((e) => e.type === type), `按类型 ${type} 搜不到`).toBe(true)
        expect(hit[0].type, `精确类型应排第一：${type}`).toBe(type)
        expect(searchShelfNodes(index, type.toUpperCase()).some((e) => e.type === type), `大写搜不到 ${type}`).toBe(true)
      }
      if (pkg.id !== 'core-nodes') {
        const byPkg = searchShelfNodes(index, pkg.id)
        expect(byPkg.some((e) => e.package === pkg.id), `按包 id ${pkg.id} 搜不到`).toBe(true)
      }
    }
  })

  it('空查询返回全部，无匹配返回空数组', () => {
    const index = buildShelfNodeIndex(MANIFEST)
    expect(searchShelfNodes(index, '')).toEqual(index)
    expect(searchShelfNodes(index, '   ')).toEqual(index)
    expect(searchShelfNodes(index, 'zzz-no-such-node-zzz')).toEqual([])
  })
})

describe('F01 工具架快捷入口: 内置 → 非 WIP 包 → 预设工作流，最多 20', () => {
  it('真实 manifest：恰好 20 条，前三段顺序单调，段内来源正确', () => {
    const shelf = buildQuickShelf(MANIFEST)
    expect(shelf.limit).toBe(F01_QUICK_LIMIT)
    expect(F01_QUICK_LIMIT).toBe(20)
    expect(shelf.items.length).toBe(20)
    expect(shelf.returned).toBe(20)
    expect(shelf.truncated).toBe(true)
    expect(shelf.shortfall).toBe(0)
    expect(shelf.gap).toBeNull()

    const order = { builtin: 0, package: 1, workflow: 2 }
    let last = -1
    for (const it of shelf.items) {
      const cur = order[it.section as keyof typeof order]
      expect(cur, `未知 section ${it.section}`).toBeGreaterThanOrEqual(0)
      expect(cur, `段顺序倒挂：${it.section}`).toBeGreaterThanOrEqual(last)
      last = cur
    }

    const builtin = shelf.items.filter((it) => it.section === 'builtin')
    expect(builtin.length).toBeGreaterThan(0)
    for (const it of builtin) expect(it.kind === 'node' && it.builtin === true, 'builtin 段应为内置节点').toBe(true)

    const pkgItems = shelf.items.filter((it) => it.section === 'package')
    for (const it of pkgItems) {
      if (it.kind !== 'node') throw new Error('package 段应为节点')
      expect(it.builtin, 'package 段不应含内置节点').toBe(false)
      const pkg = MANIFEST.packages.find((p: any) => p.id === it.package)
      expect(pkg && pkg.usable === true && pkg.wip === false, `${it.type} 来自不可用包 ${it.package}`).toBe(true)
    }

    // T12 扩量后可用节点 43 型（> 20 硬顶）：20 条截断全由内置/包节点组成，工作流段占位按候选数动态推算
    const nodeCandidateCount = usablePackages.reduce((n: number, p: any) => n + (p.types || []).length, 0)
    const expectedWfSlots = Math.max(0, Math.min(F01_QUICK_LIMIT, shelf.total) - nodeCandidateCount)
    const wfItems = shelf.items.filter((it) => it.section === 'workflow')
    expect(wfItems.length).toBe(expectedWfSlots)
    for (const it of wfItems) {
      if (it.kind !== 'workflow') throw new Error('workflow 段应为工作流')
      expect(it.section).toBe('workflow')
    }
    // 总候选 = 可用包节点（含 core-nodes 5 型 + util.* 24 型）+ 包工作流 31 + 循环默认 3
    expect(shelf.total).toBe(nodeCandidateCount + usablePkgWorkflows.length + DEFAULT_LOOP_PRESET_WORKFLOWS.length)
    expect(shelf.total).toBeGreaterThan(20)
    expect(shelf.counts.builtin + shelf.counts.package + shelf.counts.workflow).toBe(shelf.total)
  })

  it('不截断时（放宽 limit 到 20 上限内仍受 20 硬顶）与不足 20 时如实返回 shortfall 与 gap', () => {
    const tiny = {
      packages: [
        { id: 'core-nodes', usable: true, wip: false, kind: 'builtin', types: ['甲', '乙'] },
        { id: 'p1', usable: true, wip: false, kind: 'node-package', types: ['p.one'] },
        { id: 'wip-p', usable: false, wip: true, kind: 'node-package', types: ['wip.node'] },
      ],
      workflows: [
        { id: 'package-workflow:p1/wf.json', name: '预设甲', source: 'package-workflow', package: 'p1', usable: true, wip: false },
        { id: 'package-workflow:wip-p/wf.json', name: 'WIP 流', source: 'package-workflow', package: 'wip-p', usable: false, wip: true },
        { id: 'user-workflow:mine.json', name: '用户流', source: 'user-workflow', package: 'user-store', usable: true, wip: false },
        { id: 'a00-arraySrc-merge', name: '基线图', source: 'a00-baseline', usable: true, wip: false },
      ],
    }
    const shelf = buildQuickShelf(tiny, { includeLoopPresets: false })
    expect(shelf.items.map((it) => it.section)).toEqual(['builtin', 'builtin', 'package', 'workflow'])
    expect(shelf.total).toBe(4)
    expect(shelf.returned).toBe(4)
    expect(shelf.truncated).toBe(false)
    expect(shelf.shortfall).toBe(16)
    expect(shelf.gap).toBeTruthy()
    expect(shelf.gap!.id).toBe('gap-f01-preset-workflows')
    expect(shelf.gap!.gapReason).toContain('4')
    expect(shelf.gap!.gapReason).toContain('20')
    // 不得混入 WIP / 用户流 / 基线图
    expect(shelf.items.some((it) => (it.kind === 'node' ? it.type : it.id) === 'wip.node')).toBe(false)
    expect(shelf.items.some((it) => it.kind === 'workflow' && (it.name === 'WIP 流' || it.name === '用户流' || it.name === '基线图'))).toBe(false)
  })

  it('limit 硬顶 20：传更大值也不超过 20；传更小值按小值截断且 shortfall 指向缺口', () => {
    expect(buildQuickShelf(MANIFEST, { limit: 99 }).items.length).toBe(20)
    const small = buildQuickShelf(MANIFEST, { limit: 5 })
    expect(small.items.length).toBe(5)
    expect(small.shortfall).toBe(0)
    const tinyShelf = buildQuickShelf({ packages: [{ id: 'core-nodes', usable: true, wip: false, kind: 'builtin', types: ['甲', '乙'] }], workflows: [] }, { limit: 1, includeLoopPresets: false })
    expect(tinyShelf.items.length).toBe(1)
    expect(tinyShelf.total).toBe(2)
    expect(tinyShelf.shortfall).toBe(0)
  })

  it('默认循环预设 3 条来自 E03 固定枚举（数组/文本/JSON）', () => {
    expect(DEFAULT_LOOP_PRESET_WORKFLOWS.map((w) => w.id)).toEqual(['loop-default-array', 'loop-default-text', 'loop-default-json'])
    const shelf = buildQuickShelf(MANIFEST, { limit: 20 })
    const wfItems = shelf.items.filter((it) => it.kind === 'workflow') as any[]
    // 包工作流 7 条排在 3 条循环预设之前；20 条截断下进榜 2 条包工作流
    expect(wfItems.every((w) => w.presetSource === 'manifest')).toBe(true)
  })
})

describe('F01 接线：节点库面板消费清单驱动搜索与快捷入口', () => {
  it('ui-NodeLibraryPanel.vue 导入基线清单，接 searchShelfNodes 与 buildQuickShelf，模板含快捷入口分组', () => {
    const src = fs.readFileSync(path.join(SRC_ROOT, 'src', 'ui-NodeLibraryPanel.vue'), 'utf8')
    expect(src).toMatch(/import baselineManifest from '\.\.\/docs\/aziya-baseline-manifest\.json'/)
    expect(src).toMatch(/buildShelfNodeIndex\(baselineManifest\)/)
    expect(src).toMatch(/buildQuickShelf\(baselineManifest\)/)
    expect(src).toMatch(/searchShelfNodes\(shelfIndex, query\)/)
    expect(src).toContain('快捷入口')
    expect(src).toContain('quickShelfItems')
  })
})
