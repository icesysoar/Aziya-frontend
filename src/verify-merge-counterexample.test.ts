/**
 * 目标 B 行家步骤 1：反例先于判据。
 *
 * 目的：造一对"看着该合并、实际不等价"的真节点，证伪表面合并判据。
 * 样本参数来自用户实际存的图 ~/.aziya/workflows/wf-verify-chain.json，不自造节点。
 * 判重口径：真实 cook 输出逐例比对，不靠标题/类型名相似。
 *
 * 候选一(清单推荐) verify.assert vs verify.gate 作废：gate 本仓与装机后端均只有端口
 * 声明、无画布级执行器，跑不出 cook 输出 —— 违反"靠 cook 输出比对"的硬约束。
 * 改用同一条链上 assert → trust 的真实直连边：两者都有纯执行器，都吃 evidence，
 * 都输出通过/失败结论，肉眼最像该合并。
 */
import { describe, it, expect } from 'vitest'
import { makeAssertExecutor } from '../node-packages/verify-assert/assert-engine.ts'
import { makeTrustExecutor } from '../node-packages/verify-trust/trust-engine.ts'

// 真实图里 assert 的三条断言(orig: not_empty / contains "name" / contains "version")
const ASSERT_RULES = [
  { op: 'not_empty', desc: '读取内容非空' },
  { op: 'contains', desc: '含包名字段', expected: '"name"' },
  { op: 'contains', desc: '含版本字段', expected: '"version"' },
]

const assertCook = makeAssertExecutor()
const trustCook = makeTrustExecutor()

type NodeFace = { name: string; inputs: string[]; outputs: string[] }

/**
 * 表面合并判据（待证伪，故意朴素）：两个节点吃同名输入、都吐一个通过/失败结论 → 判"重复可合并"。
 * 这正是"看标题/端口名相似就合并"的做法。
 */
function looksMergeable(a: NodeFace, b: NodeFace): boolean {
  const shared = a.inputs.filter((i) => b.inputs.includes(i))
  return (
    a.name.startsWith('verify.') &&
    b.name.startsWith('verify.') &&
    shared.includes('evidence') &&
    a.outputs.includes('PASSED') &&
    b.outputs.includes('PASSED')
  )
}

const FACE_ASSERT: NodeFace = { name: 'verify.assert', inputs: ['evidence', 'target', 'assertions'], outputs: ['EVIDENCE', 'PASSED'] }
const FACE_TRUST: NodeFace = { name: 'verify.trust', inputs: ['evidence', 'gate_verdict'], outputs: ['TRUST', 'PASSED'] }
const FACE_GATE: NodeFace = { name: 'verify.gate', inputs: ['evidence', 'verdicts'], outputs: ['VERDICT', 'PASSED'] }

/** 输出形状签名：只取语义字段，剔除 checked_at / lastAt 等时间戳，避免噪声判定 */
function assertShape(o: any) {
  return {
    kind: o?.kind,
    passed: o?.passed,
    score: o?.score,
    resultCount: Array.isArray(o?.results) ? o.results.length : -1,
    failedCount: Array.isArray(o?.results) ? o.results.filter((r: any) => !r.passed).length : -1,
    hasCheckpoints: Object.prototype.hasOwnProperty.call(o ?? {}, 'checkpoints'),
    hasStateJson: Object.prototype.hasOwnProperty.call(o ?? {}, 'state_json'),
  }
}
function trustShape(o: any) {
  return {
    kind: o?.kind,
    passed: o?.passed,
    verdict: o?.verdict,
    confidence: o?.confidence,
    resultCount: -1,
    failedCount: -1,
    hasCheckpoints: Object.prototype.hasOwnProperty.call(o ?? {}, 'checkpoints'),
    hasStateJson: Object.prototype.hasOwnProperty.call(o ?? {}, 'state_json'),
  }
}

/** 正确等价判据：同一输入下，输出的种类、结论、形状全一致才算可合并 */
function equivalentByCook(aShape: ReturnType<typeof assertShape>, tShape: ReturnType<typeof trustShape>): boolean {
  return (
    aShape.kind === tShape.kind &&
    aShape.passed === tShape.passed &&
    aShape.resultCount === tShape.resultCount &&
    aShape.hasCheckpoints === tShape.hasCheckpoints &&
    aShape.hasStateJson === tShape.hasStateJson
  )
}

async function cookSameInput(evidence: unknown) {
  const a: any = await assertCook({ evidence } as any, { assertions: ASSERT_RULES } as any, {} as any)
  const t: any = await trustCook({ evidence } as any, {} as any, {} as any)
  return { aShape: assertShape(a.EVIDENCE), tShape: trustShape(t.TRUST), aRaw: a, tRaw: t }
}

describe('反例 ①：表面判据把这对判为"该合并"', () => {
  it('assert/trust 吃同名输入 evidence、都吐 PASSED → 表面判据=可合并', () => {
    expect(looksMergeable(FACE_ASSERT, FACE_TRUST)).toBe(true)
  })
  it('gate 也满足同一表面判据（说明判据会连它也一起误合并）', () => {
    expect(looksMergeable(FACE_ASSERT, FACE_GATE)).toBe(true)
  })
})

describe('反例 ②：真实 cook 输出逐例证伪（同一份输入喂两者）', () => {
  it('样本 A「断言不全过、但 passed 字段为真」→ 两者结论相反', async () => {
    // evidence 同时带 target(assert 取它做断言) 与 passed(trust 取它聚合)。
    // target 缺 version → assert 第 3 条 contains 失败 → passed=false；
    // trust 只看 passed=true → 1 个检查点 PASS → verdict=PASS。
    const { aShape, tShape } = await cookSameInput({ target: { name: 'pkg' }, passed: true })
    expect(aShape.passed).toBe(false)
    expect(aShape.failedCount).toBe(1)
    expect(tShape.passed).toBe(true)
    expect(tShape.verdict).toBe('PASS')
    expect(aShape.passed).not.toBe(tShape.passed) // 结论相反 = 硬反例
  })

  it('样本 B「全通过」→ 结论都真，但输出种类/形状仍不同', async () => {
    const { aShape, tShape } = await cookSameInput({ target: { name: 'pkg', version: '1.2' }, passed: true })
    expect(aShape.passed).toBe(true)
    expect(tShape.passed).toBe(true)
    expect(aShape.kind).toBe('verify.evidence')
    expect(tShape.kind).toBe('verify.trust.score')
    expect(aShape.resultCount).toBe(3)
    expect(tShape.hasCheckpoints).toBe(true)
  })

  it('样本 C「空证据」→ assert 走 parse 失败、trust 走 SKIP，语义分叉', async () => {
    const a: any = await assertCook({} as any, { assertions: '' } as any, {} as any)
    const t: any = await trustCook({} as any, {} as any, {} as any)
    expect(a.EVIDENCE.passed).toBe(false)
    expect(a.EVIDENCE.parse_error).toBeTruthy()
    expect(t.TRUST.verdict).toBe('SKIP')
    expect(t.TRUST.passed).toBe(false)
    expect(a.EVIDENCE.kind).not.toBe(t.TRUST.kind)
  })
})

describe('证伪结论：表面判据说可合并，真实输出判不可合并 → 判据不成立', () => {
  it('三例输出都不等价，等价判据一律给 false', async () => {
    for (const ev of [
      { target: { name: 'pkg' }, passed: true },
      { target: { name: 'pkg', version: '1.2' }, passed: true },
      { target: {}, passed: false },
    ]) {
      const { aShape, tShape } = await cookSameInput(ev)
      expect(equivalentByCook(aShape, tShape)).toBe(false)
    }
  })
  it('合并判据被证伪：predict=可合并 但 real=不等价（矛盾成立）', async () => {
    const predicted = looksMergeable(FACE_ASSERT, FACE_TRUST)
    const { aShape, tShape } = await cookSameInput({ target: { name: 'pkg' }, passed: true })
    const real = equivalentByCook(aShape, tShape)
    expect(predicted).toBe(true)
    expect(real).toBe(false)
    expect(predicted && !real).toBe(true)
  })
})
