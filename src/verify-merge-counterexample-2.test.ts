/**
 * 目标 B 行家步骤 1（第二对反例）：证伪 automation 家族的"表面像 = 可合并"。
 *
 * 表面判据：两个节点同为「数据」族、都吃 text、都吐一个结果与 OK ⇒ 判"重复可合并"。
 * 这正是"看族名/端口名相似就合并"的做法。
 *
 * 样本全部来自用户实际存的图（不自造业务参数）：
 *   - auto.json_parse : ~/.aziya/workflows/wf-extract-good-product-links.json（pick='pass' 那颗）
 *   - auto.regex_match: ~/.aziya/workflows/automation.json
 *
 * 真 cook 路径说明（如实，不编）：画布执行器 dry_run=false 会 POST /api/automation/execute，
 * 此前本仓与装机后端只挂 /api/automation/invoke ⇒ 语义级真 cook 走不通（与上一对 gate 作废同源）。
 * 2026-12-18 已补 src/automation-execute-core.ts（纯计算白名单内核）+ 路由，
 * 真 execute 路径的三例契约比对见 src/automation-execute-core.test.ts（危险动作拒绝无沙箱执行）。
 * 本文件保留执行器**默认 dry_run 分支**的历史证伪——它是执行器真实、可复现、零外部依赖的那条路径
 * （不 fetch）。证伪对象是**输出端口契约形状**（几个口、什么口），代码级硬事实，不靠标题/类型名。
 */
import { describe, it, expect } from 'vitest'
import { makeAutomationExecutor } from '../node-packages/automation/core/automation-executors.ts'
import { AUTOMATION_ACTIONS } from '../node-packages/automation/core/automation-actions.ts'

const actionOf = (id: string) => {
  const a = AUTOMATION_ACTIONS.find((x) => x.action === id)
  if (!a) throw new Error(`动作表里没有 ${id}`)
  return a
}
const parseCook = makeAutomationExecutor(actionOf('auto.json_parse'))
const regexCook = makeAutomationExecutor(actionOf('auto.regex_match'))

// 用户真实图里的业务参数原样；执行模式显式设为执行器默认 dry_run=true。
// 原图存的是 'false'：彼时无 execute 路由，置 false 必然 POST 失败；现路由已补，
// 但本文件仍固定演练分支以保持历史证伪可复现，真执行路径由 automation-execute-core.test.ts 覆盖。
const PARSE_REAL = { text: '', pick: 'pass', dry_run: 'true' }
const REGEX_REAL = { text: '{"name":"aziya"}', pattern: '"name":\\s*"([^"]+)"', flags: 'g', dry_run: 'true' }

type Face = { family: string; inputs: string[]; outputs: string[] }
const FACE_PARSE: Face = { family: '数据', inputs: ['text', 'pick'], outputs: ['RESULT', 'VALUE', 'OK'] }
const FACE_REGEX: Face = { family: '数据', inputs: ['text', 'pattern', 'flags'], outputs: ['MATCHES', 'OK'] }

/** 朴素表面判据（待证伪）：同族 + 都吃 text + 都吐 OK 与一个结果口 → 判"可合并" */
function looksMergeableByFace(a: Face, b: Face): boolean {
  return (
    a.family === b.family &&
    a.inputs.includes('text') &&
    b.inputs.includes('text') &&
    a.outputs.includes('OK') &&
    b.outputs.includes('OK') &&
    a.outputs.some((o) => o !== 'OK') &&
    b.outputs.some((o) => o !== 'OK')
  )
}

/** 输出形状签名：只取端口键集合与口数 —— dry_run 计划文本随 label/参数变，不作为判据 */
function shape(o: Record<string, unknown>) {
  const keys = Object.keys(o || {}).sort()
  return { keys, count: keys.length, hasResult: 'RESULT' in (o || {}), hasMatches: 'MATCHES' in (o || {}), hasValue: 'VALUE' in (o || {}) }
}

/** 正确等价判据：同一输入下，输出端口契约（键集合）完全一致才算可合并 */
function equivalentByCook(a: ReturnType<typeof shape>, b: ReturnType<typeof shape>): boolean {
  return a.keys.join('|') === b.keys.join('|')
}

/** 旧（错误）判据：只看"都有 OK 且 OK=dry_run"就算等价 —— 模拟靠表面判重 */
function equivalentByOldRule(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  return a?.OK === 'dry_run' && b?.OK === 'dry_run'
}

async function cookSameInput(overrides: { parse?: Record<string, unknown>; regex?: Record<string, unknown> } = {}) {
  const shared = { dry_run: 'true' }
  const p: any = await parseCook({ ...shared, ...overrides.parse } as any, { ...PARSE_REAL, ...overrides.parse } as any, {} as any)
  const r: any = await regexCook({ ...shared, ...overrides.regex } as any, { ...REGEX_REAL, ...overrides.regex } as any, {} as any)
  return { pRaw: p, rRaw: r, pShape: shape(p), rShape: shape(r) }
}

describe('反例 ①：表面判据把这对判为"该合并"', () => {
  it('json_parse / regex_match 同为数据族、都吃 text、都吐结果+OK → 表面判据=可合并', () => {
    expect(looksMergeableByFace(FACE_PARSE, FACE_REGEX)).toBe(true)
  })
})

describe('反例 ②：执行器真实 cook（dry_run 分支）逐例证伪', () => {
  it('例 A：同一份 text 输入 → 端口契约不同（3 口 RESULT/VALUE/OK vs 2 口 MATCHES/OK）', async () => {
    const { pShape, rShape } = await cookSameInput()
    expect(pShape).toEqual({ keys: ['OK', 'RESULT', 'VALUE'], count: 3, hasResult: true, hasMatches: false, hasValue: true })
    expect(rShape).toEqual({ keys: ['MATCHES', 'OK'], count: 2, hasResult: false, hasMatches: true, hasValue: false })
    expect(pShape.count).not.toBe(rShape.count)
  })

  it('例 B：换一份 text（用户另一颗 json_parse 的 pick 值）→ 形状仍不同', async () => {
    const { pShape, rShape } = await cookSameInput({ parse: { text: '{"pass":1}', pick: 'pass' }, regex: { text: 'x1 y2' } })
    expect(pShape.hasResult).toBe(true)
    expect(rShape.hasMatches).toBe(true)
    expect(pShape.count).toBe(3)
    expect(rShape.count).toBe(2)
  })

  it('例 C：空输入 → 两者都只吐 dry_run 计划，但端口契约仍不同', async () => {
    const { pShape, rShape } = await cookSameInput({ parse: { text: '', pick: '' }, regex: { text: '', pattern: '' } })
    expect(pShape.count).toBe(3)
    expect(rShape.count).toBe(2)
    expect(equivalentByCook(pShape, rShape)).toBe(false)
  })
})

describe('证伪结论：表面判据说可合并，真实 cook 契约判不可合并 → 判据不成立', () => {
  it('三例输出契约都不等价，正确判据一律给 false', async () => {
    for (const ov of [
      {},
      { parse: { text: '{"pass":1}' }, regex: { text: 'x1 y2' } },
      { parse: { text: '' }, regex: { text: '' } },
    ]) {
      const { pShape, rShape } = await cookSameInput(ov)
      expect(equivalentByCook(pShape, rShape)).toBe(false)
    }
  })

  it('旧判据在同一份真 cook 上误判为等价（before），正确判据给 false（after）', async () => {
    const { pRaw, rRaw, pShape, rShape } = await cookSameInput()
    const oldPredict = equivalentByOldRule(pRaw, rRaw) // before：靠 OK=dry_run 表面值 → true（误判）
    const real = equivalentByCook(pShape, rShape) // after：靠端口契约 → false
    expect(oldPredict).toBe(true)
    expect(real).toBe(false)
    expect(looksMergeableByFace(FACE_PARSE, FACE_REGEX)).toBe(true)
    // 表面判据说可合并 + 旧判据也误判可合并，但真实契约不等价 ⇒ 表面判据被证伪
    expect(looksMergeableByFace(FACE_PARSE, FACE_REGEX) && !real).toBe(true)
  })
})
