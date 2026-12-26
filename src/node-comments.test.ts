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
  clampCommentAnchorToVisible,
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
      fontSize: 'normal', minimized: false,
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
    expect(out[0]).toEqual({ id: 'a', text: '第一块', x: 5, y: 6, width: 300, height: 150, minimized: false })
    expect(out[1].text).toBe('')
    expect(out[1].x).toBe(0)
    expect(out[1].width).toBe(COMMENT_DEFAULT_W)
    expect(out[1].height).toBe(COMMENT_DEFAULT_H)
    expect(out[1].minimized).toBe(false)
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

describe('新便签落点夹紧到可见画布（真机右栏遮挡缺陷）', () => {
  it('鼠标靠右栏时整张便签退到可见区内，标题条与右键菜单不被侧栏盖住', () => {
    // 画布从 x=0 到 1068，右侧栏从 x=750 起盖住画布右段；视口缩放 1.4、平移 x=291
    const anchor = { x: 315, y: 96.5 }
    const vp = { x: 291, y: 191, zoom: 1.4 }
    const flowRect = { left: 0, top: 0, right: 1068, bottom: 900 }
    const visibleRect = { left: 0, top: 0, right: 750, bottom: 900 }
    const out = clampCommentAnchorToVisible(anchor, vp, flowRect, visibleRect)
    // 可见右世界坐标 = (750 - 0 - 291)/1.4 = 327.86；卡片宽 240、留白 12 → 最大 x = 75.86
    expect(out.x).toBeLessThanOrEqual(76)
    expect(out.y).toBe(anchor.y)
    // 换算回屏幕：右边 = 291 + (out.x + 240) * 1.4 <= 750 - 12
    expect(291 + (out.x + COMMENT_DEFAULT_W) * vp.zoom).toBeLessThanOrEqual(750 - 11)
  })

  it('鼠标已在可见区内时保持原位，不被平移', () => {
    const out = clampCommentAnchorToVisible(
      { x: 40, y: 50 },
      { x: 0, y: 0, zoom: 1 },
      { left: 0, top: 0, right: 1000, bottom: 800 },
    )
    expect(out).toEqual({ x: 40, y: 50 })
  })

  it('画布比便签还窄时落到可见区左上留白，不产生负坐标回退', () => {
    const out = clampCommentAnchorToVisible(
      { x: 500, y: 500 },
      { x: 0, y: 0, zoom: 1 },
      { left: 0, top: 0, right: 100, bottom: 80 },
      { left: 0, top: 0, right: 100, bottom: 80 },
    )
    expect(out).toEqual({ x: 12, y: 12 })
  })
})
