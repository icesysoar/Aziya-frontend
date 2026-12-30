import { describe, expect, it } from 'vitest'
import { defaultHdaStageLayout, keepKnownStageItems } from './hda-stage-layout.ts'

describe('HDA 预览舞台默认布局', () => {
  it('主对话落中间舞台，输入栏落底部停靠，会话列表/上下文侧栏落顶部停靠', () => {
    const layout = defaultHdaStageLayout([
      'canonical::session-list::1',
      'canonical::conversation::1',
      'canonical::composer::1',
      'canonical::context::1',
    ])
    const slotOf = (t: string) => layout.find((c) => c.typeId === t)?.slot
    expect(slotOf('canonical::conversation::1')).toBe('stage')
    expect(slotOf('canonical::composer::1')).toBe('bottom')
    expect(slotOf('canonical::session-list::1')).toBe('top')
    expect(slotOf('canonical::context::1')).toBe('top')
    // 同槽 order 连续
    const top = layout.filter((c) => c.slot === 'top')
    expect(top.map((c) => c.order)).toEqual([0, 1])
  })

  it('旧布局里不存在的区块/旧控件被丢弃，只留真实区块', () => {
    const saved = [
      { id: 'dsh.task-title', typeId: 'dsh.task-title', slot: 'top' as const, order: 0, span: 2 as const, props: {} },
      { id: 'canonical::composer::1', typeId: 'canonical::composer::1', slot: 'top' as const, order: 1, span: 4 as const, props: {} },
    ]
    const kept = keepKnownStageItems(saved, ['canonical::composer::1'])
    expect(kept.map((c) => c.typeId)).toEqual(['canonical::composer::1'])
  })
})
