/**
 * 目标 B 线第三对反例：证伪「端口形状一样 = 可合并」。
 *
 * 前两对靠端口数不同（3 vs 2、真 cook 契约不同）证伪；这一对专门挑**端口数完全相同**的：
 *   auto.dedupe   outputs ROWS/COUNT/REMOVED/OK（用户图 wf-extract-good-product-links.json，keys='链接'）
 *   auto.top_rows outputs ROWS/TOTAL/SELECTED/OK（同图，top_n 由上游喂）
 * 同为数据族、都吃 rows、都吐 ROWS + 两个数字口 + OK，端口数都是 4 ⇒ 表面判据判「该合并」。
 * 真 cook 输出：去重保留首次 vs 按输入顺序截断，ROWS 内容不同、数字口语义不同 ⇒ 不可合并。
 *
 * before：内核还没收这两个动作 → 两者都返回 ok=false / outputs={} → 空对象被旧判据当等价 → 本测试红。
 * after：内核实现后真 cook 不等价 → 绿。
 */
import { describe, it, expect } from 'vitest'
import { executeAutomationAction, isPureAutomationAction } from './automation-execute-core.ts'

const ROWS_A = [
  { 链接: 'http://a/1', 标题: '第一' },
  { 链接: 'http://a/1', 标题: '重复' },
  { 链接: 'http://b/2', 标题: '第二' },
]
const ROWS_B = [
  { 链接: 'http://x/1', 标题: 'x1' },
  { 链接: 'http://x/1', 标题: 'x1-dup' },
  { 链接: 'http://x/1', 标题: 'x1-dup2' },
  { 链接: 'http://y/2', 标题: 'y2' },
]

type Face = { family: string; inputs: string[]; outputs: string[] }
const FACE_DEDUPE: Face = { family: '数据', inputs: ['rows', 'keys'], outputs: ['ROWS', 'COUNT', 'REMOVED', 'OK'] }
const FACE_TOP: Face = { family: '数据', inputs: ['rows', 'top_n'], outputs: ['ROWS', 'TOTAL', 'SELECTED', 'OK'] }

/** 表面判据（待证伪）：同族 + 都吃 rows + 都吐 4 口含 ROWS/OK ⇒ 判可合并 */
function looksMergeableByFace(a: Face, b: Face): boolean {
  return a.family === b.family
    && a.inputs.includes('rows') && b.inputs.includes('rows')
    && a.outputs.includes('ROWS') && b.outputs.includes('ROWS')
    && a.outputs.includes('OK') && b.outputs.includes('OK')
    && a.outputs.length === 4 && b.outputs.length === 4
}

/** 旧（错误）判据：只看端口个数一样就算等价 —— 空 outputs 也会误判为等价 */
function equivalentByPortCount(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  return Object.keys(a).length === Object.keys(b).length
}

/** 正确判据：真 cook 后端口键集合 + 每个端口的值完全一致才算可合并 */
function equivalentByCook(a: { ok: boolean; outputs: Record<string, unknown> }, b: { ok: boolean; outputs: Record<string, unknown> }): boolean {
  const normalized = (o: Record<string, unknown>) => Object.keys(o).sort().map((k) => `${k}=${JSON.stringify(o[k])}`).join('|')
  return a.ok === b.ok && normalized(a.outputs) === normalized(b.outputs)
}

function cook(rows: unknown[], opts: { keys?: string; topN?: number } = {}) {
  return {
    dedupe: executeAutomationAction('auto.dedupe', { rows: JSON.stringify(rows), keys: opts.keys ?? '链接' }),
    top: executeAutomationAction('auto.top_rows', { rows: JSON.stringify(rows), top_n: String(opts.topN ?? 2) }),
  }
}

describe('反例 ①：表面判据把这对判为「该合并」', () => {
  it('dedupe / top_rows 同族、都吃 rows、都吐 4 口（ROWS+两数字口+OK）→ 表面判据=可合并', () => {
    expect(looksMergeableByFace(FACE_DEDUPE, FACE_TOP)).toBe(true)
  })
  it('两动作已进纯计算白名单（真 cook 走 backend execute 路径）', () => {
    expect(isPureAutomationAction('auto.dedupe')).toBe(true)
    expect(isPureAutomationAction('auto.top_rows')).toBe(true)
  })
})

describe('反例 ②：真 cook 逐例证伪', () => {
  const cases: Array<[string, unknown[], { keys?: string; topN?: number }]> = [
    ['例 A 用户图 keys=链接，三行含一条重复', ROWS_A, { keys: '链接', topN: 2 }],
    ['例 B 换一组：三行同链接', ROWS_B, { keys: '链接', topN: 2 }],
    ['例 C 空行集合', [], { keys: '链接', topN: 0 }],
  ]
  for (const [label, rows, opts] of cases) {
    it(`${label}：真 cook 输出不等价`, () => {
      const { dedupe, top } = cook(rows, opts)
      expect(dedupe.ok).toBe(true)
      expect(top.ok).toBe(true)
      expect(equivalentByCook(dedupe, top)).toBe(false)
    })
  }
})

describe('证伪结论：旧判据误判、正确判据证伪', () => {
  it('例 A：ROWS 内容不同（去重保留首次 vs 按序截前 N）', () => {
    const { dedupe, top } = cook(ROWS_A, { keys: '链接', topN: 2 })
    // 前端 mapOutputs 会把非字符串端口值 JSON.stringify，断言按执行器读法取值
    const rowsOf = (v: unknown) => typeof v === 'string' ? JSON.parse(v) : v
    expect(rowsOf(dedupe.outputs.ROWS)).toEqual([ROWS_A[0], ROWS_A[2]])
    expect(rowsOf(top.outputs.ROWS)).toEqual([ROWS_A[0], ROWS_A[1]])
    expect(String(dedupe.outputs.COUNT)).toBe('2')
    expect(String(dedupe.outputs.REMOVED)).toBe('1')
    expect(String(top.outputs.TOTAL)).toBe('3')
    expect(String(top.outputs.SELECTED)).toBe('2')
  })

  it('旧判据在真 cook 上误判（before 可复现），正确判据给 false（after）', () => {
    const { dedupe, top } = cook(ROWS_A, { keys: '链接', topN: 2 })
    // 旧判据：两者端口数都是 4 → true（表面误判，可复现）
    expect(equivalentByPortCount(dedupe.outputs, top.outputs)).toBe(true)
    // 正确判据：键集合与值都不同 → false
    expect(equivalentByCook(dedupe, top)).toBe(false)
    expect(looksMergeableByFace(FACE_DEDUPE, FACE_TOP) && !equivalentByCook(dedupe, top)).toBe(true)
  })
})
