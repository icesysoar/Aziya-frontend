import { beforeAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  COUNTEREXAMPLE_SPECS,
  assertMergeEquivalence,
  cookCompare,
  loadUtilCookCatalog,
  makeForkTextCandidate,
  portSignature,
  type CookCase,
  type CookCompareResult,
} from './package-genericity-cook-fixture.ts'

const registry = vi.hoisted(() => ({ defs: {} as Record<string, unknown> }))
vi.mock('./node-registry.ts', () => ({
  getNodeDef: (type: string) => registry.defs[type] ?? null,
  getAvailability: async () => ({ declared: false, available: true }),
}))

let catalog: Awaited<ReturnType<typeof loadUtilCookCatalog>>
let fork: ReturnType<typeof makeForkTextCandidate>

beforeAll(async () => {
  catalog = await loadUtilCookCatalog()
  fork = makeForkTextCandidate()
  registry.defs = { ...catalog.defs, [fork.type]: fork }
})

function spec(name: string) {
  const hit = COUNTEREXAMPLE_SPECS.find((s) => s.name === name)
  if (!hit) throw new Error(`反例规格不存在: ${name}`)
  return hit
}

async function compareSpec(name: string): Promise<CookCompareResult> {
  const s = spec(name)
  const a = catalog.defs[s.nodeA]
  const b = catalog.defs[s.nodeB]
  if (!a || !b) throw new Error(`老节点定义缺失: ${s.nodeA} / ${s.nodeB}`)
  return cookCompare(a, b, s.cases, { family: s.family, executors: catalog.executors })
}

describe('G2 真 cook 反例：端口签名相同 ≠ 可合并', () => {
  it('采集 24 个 util 包真实 index.mjs 的 register(ctx) 为节点定义与 executor', () => {
    expect(Object.keys(catalog.defs)).toHaveLength(24)
    for (const [type, def] of Object.entries(catalog.defs)) {
      expect(def.type).toBe(type)
      expect(typeof def.execute).toBe('function')
      expect(typeof catalog.executors[type]).toBe('function')
    }
  })

  it('候选合并族按端口签名分组，text 族存在三颗完全同签名的老节点', () => {
    const sig = portSignature(catalog.defs['util.text-case'])
    expect(sig).toBe(portSignature(catalog.defs['util.text-pad']))
    expect(sig).toBe(portSignature(catalog.defs['util.base64-codec']))
  })

  it('array 族反例：排序与去重真 cook 输出不等', async () => {
    const r = await compareSpec('array-sort-vs-uniq')
    expect(r.inputSignatureEqual).toBe(true)
    expect(r.equivalent).toBe(false)
    expect(r.errorsA).toEqual([])
    expect(r.errorsB).toEqual([])
    expect(r.firstDifference?.equal).toBe(false)
  })

  it('array 族反例：去重与扁平真 cook 输出不等', async () => {
    const r = await compareSpec('array-uniq-vs-flatten')
    expect(r.inputSignatureEqual).toBe(true)
    expect(r.equivalent).toBe(false)
    expect(r.firstDifference?.equal).toBe(false)
  })

  it('text 族反例：大小写与补位（端口签名完全相同）真 cook 输出不等', async () => {
    const r = await compareSpec('text-case-vs-pad')
    expect(r.signatureEqual).toBe(true)
    expect(r.equivalent).toBe(false)
    expect(r.firstDifference?.outputA).toEqual({ TEXT: 'ADA' })
    expect(r.firstDifference?.outputB).toEqual({ TEXT: 'Ada00000' })
  })

  it('text 族反例：大小写与 base64（端口签名完全相同）真 cook 输出不等', async () => {
    const r = await compareSpec('text-case-vs-base64')
    expect(r.signatureEqual).toBe(true)
    expect(r.equivalent).toBe(false)
    expect(r.firstDifference?.outputA).not.toEqual(r.firstDifference?.outputB)
  })

  it('num 族反例：钳制与四舍五入真 cook 输出不等', async () => {
    const r = await compareSpec('num-clamp-vs-round')
    expect(r.inputSignatureEqual).toBe(true)
    expect(r.equivalent).toBe(false)
    expect(r.firstDifference?.equal).toBe(false)
  })

  it('json 族反例：扁平化与稳定序列化真 cook 输出不等', async () => {
    const r = await compareSpec('json-flatten-vs-sort-keys')
    expect(r.inputSignatureEqual).toBe(true)
    expect(r.equivalent).toBe(false)
    expect(r.firstDifference?.equal).toBe(false)
  })

  it('json 族反例：差异比对与合并真 cook 输出不等', async () => {
    const r = await compareSpec('json-diff-vs-merge')
    expect(r.inputSignatureEqual).toBe(true)
    expect(r.equivalent).toBe(false)
    expect(r.firstDifference?.equal).toBe(false)
  })

  it('新分叉包判红：同端口签名语义分叉的候选合并实现过不了等价性闸', async () => {
    const oldDef = catalog.defs['util.text-pad']
    const cases: CookCase[] = spec('text-case-vs-pad').cases
    const cmp = await cookCompare(fork, oldDef, cases, { family: 'text', executors: catalog.executors })
    expect(cmp.signatureEqual).toBe(true)
    expect(cmp.equivalent).toBe(false)
    await expect(assertMergeEquivalence(fork, oldDef, cases, { family: 'text', executors: catalog.executors }))
      .rejects.toThrow(/不等价/)
    expect(cmp.firstDifference?.equal).toBe(false)
  })

  it('新分叉包判红：等价性闸对其他老节点同样拦住分叉实现', async () => {
    const cases: CookCase[] = spec('text-case-vs-base64').cases
    const cmp = await cookCompare(fork, catalog.defs['util.text-case'], cases, { family: 'text', executors: catalog.executors })
    expect(cmp.signatureEqual).toBe(true)
    await expect(assertMergeEquivalence(fork, catalog.defs['util.text-case'], cases, { family: 'text', executors: catalog.executors }))
      .rejects.toThrow(/不等价/)
  })

  it('逐例真 cook 对照结果写入 counterexamples.json 证据', async () => {
    const results = await Promise.all(COUNTEREXAMPLE_SPECS.map((s) => compareSpec(s.name)))
    expect(results.length).toBeGreaterThanOrEqual(4)
    for (const r of results) {
      expect(r.equivalent).toBe(false)
      expect(r.items.some((i) => !i.equal)).toBe(true)
    }
    const evidenceDir = process.env.G2_EVIDENCE_DIR
    if (evidenceDir) {
      const forkCases: CookCase[] = spec('text-case-vs-pad').cases
      const forkCmp = await cookCompare(fork, catalog.defs['util.text-pad'], forkCases, { family: 'text', executors: catalog.executors })
      let rejected = false
      try {
        await assertMergeEquivalence(fork, catalog.defs['util.text-pad'], forkCases, { family: 'text', executors: catalog.executors })
      } catch {
        rejected = true
      }
      expect(rejected).toBe(true)
      fs.mkdirSync(evidenceDir, { recursive: true })
      const payload = {
        generatedBy: 'src/package-genericity-cook.test.ts via executeGraph',
        counterexampleCount: results.length,
        counterexamples: results.map((r) => ({
          family: r.family,
          nodeA: r.nodeA,
          nodeB: r.nodeB,
          signatureEqual: r.signatureEqual,
          inputSignatureEqual: r.inputSignatureEqual,
          equivalent: r.equivalent,
          cases: r.items.map((i) => ({
            caseName: i.caseName,
            inputs: i.inputs,
            widgetsA: i.widgetsA,
            widgetsB: i.widgetsB,
            outputA: i.outputA,
            outputB: i.outputB,
            errorsA: i.errorsA,
            errorsB: i.errorsB,
            notEqual: !i.equal,
          })),
        })),
        forkDemo: {
          forkType: fork.type,
          against: 'util.text-pad',
          signatureEqual: forkCmp.signatureEqual,
          rejectedByGate: rejected,
          cases: forkCmp.items.map((i) => ({ caseName: i.caseName, inputs: i.inputs, outputA: i.outputA, outputB: i.outputB, notEqual: !i.equal })),
        },
      }
      fs.writeFileSync(path.join(evidenceDir, 'counterexamples.json'), JSON.stringify(payload, null, 2), 'utf8')
    }
  })
})
