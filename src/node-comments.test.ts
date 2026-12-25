// @vitest-environment node
/**
 * C3 注释对象：画布注释的唯一形状与归一判据。
 * 注释不是节点（不进 cook、不可连线、不参与分组归属），是与 groups 并列的自由文本卡片。
 */
import { describe, expect, it } from 'vitest'
import {
  COMMENT_DEFAULT_H,
  COMMENT_DEFAULT_W,
  COMMENT_MAX_TEXT,
  COMMENT_MIN_H,
  COMMENT_MIN_W,
  clampCommentSize,
  makeComment,
  normalizeWorkflowComments,
} from './node-comments.ts'

describe('注释对象数据模型：形状与归一判据', () => {
  it('创建：缺省尺寸按默认档、文本与坐标原样', () => {
    const c = makeComment('c1', '说明', { x: 10, y: 20 })
    expect(c).toEqual({
      id: 'c1', text: '说明', x: 10, y: 20,
      width: COMMENT_DEFAULT_W, height: COMMENT_DEFAULT_H,
    })
  })

  it('创建：给尺寸则夹到最小档之上', () => {
    const c = makeComment('c2', '', { x: 0, y: 0, width: 10, height: 10 })
    expect(c.width).toBe(COMMENT_MIN_W)
    expect(c.height).toBe(COMMENT_MIN_H)
  })

  it('归一：坏条目跳过、重复 id 去重、不猜默认值', () => {
    const out = normalizeWorkflowComments([
      null, 'x', 7, { text: 'no id' }, { id: '   ', text: 'blank id' },
      { id: 'a', text: '第一块', x: 5, y: 6, width: 300, height: 150 },
      { id: 'a', text: '重复 id' },
      { id: 'b', x: 'bad', y: 0, width: -4, height: 'nope' },
    ])
    expect(out.map((c) => c.id)).toEqual(['a', 'b'])
    expect(out[0]).toEqual({ id: 'a', text: '第一块', x: 5, y: 6, width: 300, height: 150 })
    expect(out[1].text).toBe('')
    expect(out[1].x).toBe(0)
    expect(out[1].width).toBe(COMMENT_DEFAULT_W)
    expect(out[1].height).toBe(COMMENT_DEFAULT_H)
  })

  it('非数组/undefined → 空表（旧文档没有注释字段）', () => {
    expect(normalizeWorkflowComments(undefined)).toEqual([])
    expect(normalizeWorkflowComments(null)).toEqual([])
    expect(normalizeWorkflowComments({})).toEqual([])
  })

  it('文本超长截断到上限，非字符串回落空串', () => {
    const long = 'x'.repeat(COMMENT_MAX_TEXT + 50)
    const out = normalizeWorkflowComments([{ id: 'a', text: long }, { id: 'b', text: 123 }])
    expect(out[0].text.length).toBe(COMMENT_MAX_TEXT)
    expect(out[1].text).toBe('')
  })

  it('尺寸夹紧：不小于最小档', () => {
    expect(clampCommentSize(1, 1)).toEqual({ width: COMMENT_MIN_W, height: COMMENT_MIN_H })
    const out = normalizeWorkflowComments([{ id: 'a', width: 1, height: 1 }])
    expect(out[0].width).toBe(COMMENT_MIN_W)
    expect(out[0].height).toBe(COMMENT_MIN_H)
  })

  it('归一幂等：归一两次深等', () => {
    const raw = [{ id: 'a', text: 't', x: 1, y: 2, width: 200, height: 100 }]
    const once = normalizeWorkflowComments(raw)
    expect(normalizeWorkflowComments(once)).toEqual(once)
  })
})
