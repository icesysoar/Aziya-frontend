/**
 * B 线收口清单：覆盖用户真实图里所有「端口签名相同」的候选对，逐对判定。
 *
 * 之前三对是逐个手挑反例——永远有下一对，无法收口。这一件把边界钉死：
 * 用户图 ~/.aziya/workflows/*.json 里出现过的 auto.* 动作中，outputs 签名相同的只有两簇
 * （OK 单口 4 颗、INFO|OK|X|Y 2 颗），全部是危险副作用动作（真 cook 会动用户鼠标/键盘/文件）。
 * 因此对这一簇只能按可复现的**声明契约**判（输入端口 + 副作用标记 + 族 + 标题），
 * 绝不真执行——如实标注此限制，不假称真 cook。
 *
 * before：本测试引用不存在的 merge-candidate-matrix.ts → 红（真实缺口：没有覆盖全图的判据清单）。
 * after：模块实现 + 清单导出 → 绿。
 */
import { describe, it, expect } from 'vitest'
import {
  ActionDecl, declOf, outputSignature, inputSignature, looksMergeableByOutput,
  equivalentByContract, allSameOutputPairs, mergeVerdict, resolvableIds, USER_GRAPH_ACTIONS,
} from './merge-candidate-matrix.ts'

describe('声明提取：来自动作表唯一真相源', () => {
  it('动作表能解析的 id 都有声明；老图残留类型（auto.foreach）剔除并如实记录', () => {
    const ok = resolvableIds(USER_GRAPH_ACTIONS)
    expect(ok.length).toBeGreaterThan(0)
    expect(ok).not.toContain('auto.foreach') // 老图残留，不在动作表
    for (const id of ok) {
      const d = declOf(id)
      expect(d.id).toBe(id)
      expect(Array.isArray(d.outputs)).toBe(true)
      expect(Array.isArray(d.params)).toBe(true)
    }
  })
  it('签名可复现：同一声明两次算出的输出/输入签名一致', () => {
    const d = declOf('auto.os_click_element')
    expect(outputSignature(d)).toBe(outputSignature(d))
    expect(inputSignature(d)).toBe(inputSignature(d))
  })
})

describe('旧判据（只看输出签名）把两簇全判「可合并」', () => {
  it('用户图里同输出签名的对全部 surface=true', () => {
    const pairs = allSameOutputPairs(USER_GRAPH_ACTIONS)
    expect(pairs.length).toBeGreaterThan(0)
    for (const [a, b] of pairs) expect(looksMergeableByOutput(declOf(a), declOf(b))).toBe(true)
  })
})

describe('新判据（输出+输入+副作用+族+标题）逐对证伪', () => {
  it('每一对同签名动作的完整契约都不同 → 不可合并', () => {
    for (const [a, b] of allSameOutputPairs(USER_GRAPH_ACTIONS)) {
      expect(equivalentByContract(declOf(a), declOf(b))).toBe(false)
    }
  })
  it('INFO|OK|X|Y 簇：点击元素 vs 移动鼠标——输出一样，输入/语义不同', () => {
    const click = declOf('auto.os_click_element')
    const move = declOf('auto.os_move_mouse')
    expect(outputSignature(click)).toBe(outputSignature(move))
    expect(inputSignature(click)).not.toBe(inputSignature(move))
    expect(click.label).not.toBe(move.label)
    expect(equivalentByContract(click, move)).toBe(false)
  })
  it('OK 簇：写文件 / 打印日志 / 激活窗口 / 按键——输出都是 OK，契约各异', () => {
    const ids = ['auto.fs_write', 'auto.log_print', 'auto.os_activate_window', 'auto.os_press_key']
    const sigs = ids.map((id) => inputSignature(declOf(id)))
    expect(new Set(sigs).size).toBe(ids.length)
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        expect(equivalentByContract(declOf(ids[i]), declOf(ids[j]))).toBe(false)
      }
    }
  })
})

describe('收口清单：当前用户图无可合并对', () => {
  it('mergeVerdict 给出全部候选对与逐一结论，mergeable 为空', () => {
    const v = mergeVerdict(USER_GRAPH_ACTIONS)
    expect(v.pairs.length).toBeGreaterThan(0)
    expect(v.notMergeable.length).toBe(v.pairs.length)
    expect(v.mergeable).toEqual([])
    // 每对都带可复现的契约差异理由，不是空断言
    for (const row of v.notMergeable) expect(row.reason).toBeTruthy()
  })
  it('所有候选对都标 contract-only，含危险动作的单独标 danger=且不真 cook', () => {
    const v = mergeVerdict(USER_GRAPH_ACTIONS)
    expect(v.pairs.length).toBeGreaterThan(0)
    for (const row of v.pairs) {
      expect(row.mode).toBe('contract-only')
      // hasDanger 如实来自声明：含危险动作的对必须为 true（不硬套所有对都 danger）
      const a = declOf(row.a)
      const b = declOf(row.b)
      expect(row.hasDanger).toBe(a.danger || b.danger)
    }
    // 至少有一对确实含危险动作——这一簇才需要「不真 cook」的硬约束
    expect(v.pairs.some((r) => r.hasDanger)).toBe(true)
  })
})
