import { describe, expect, it } from 'vitest'
import { migrateChatWidgetValues } from './chat-migration.ts'

function scene(widgetValues: Record<string, unknown>) {
  return {
    version: 2,
    nodes: [
      {
        id: 'c1',
        type: 'wb.conversation-content',
        position: { x: 0, y: 0 },
        data: { title: '对话内容', widgetValues },
      },
    ],
    edges: [],
  }
}

describe('服务票 06 · 老聊天节点参数键迁移', () => {
  it('旧字段存在：按映射升级为新键，值不变，旧键清除，返回 changed=true', () => {
    const old = scene({
      emptyText: '开始与 Agent 对话',
      composerPlaceholder: '发消息或创建任务',
      sendLabel: '发送',
      unrelated: 'keep',
    })
    const before = JSON.stringify(old)
    const res = migrateChatWidgetValues(old)
    expect(res.changed).toBe(true)
    expect(res.changes).toEqual(['emptyText → empty_text', 'composerPlaceholder → placeholder', 'sendLabel → send_label'])
    expect(res.scene.nodes[0].data.widgetValues).toEqual({
      empty_text: '开始与 Agent 对话',
      placeholder: '发消息或创建任务',
      send_label: '发送',
      unrelated: 'keep',
    })
    expect(JSON.stringify(old)).toBe(before) // 纯函数：不改输入
  })

  it('新旧字段并存与字段缺失：以新键为准，缺字段不补造，非聊天参数不动', () => {
    const both = scene({ emptyText: '旧欢迎语', empty_text: '新欢迎语', placeholder: '占位' })
    const res = migrateChatWidgetValues(both)
    expect(res.changed).toBe(true)
    expect(res.scene.nodes[0].data.widgetValues).toEqual({ empty_text: '新欢迎语', placeholder: '占位' })

    const missing = scene({ title: '对话内容', placeholder: '仅占位' })
    const none = migrateChatWidgetValues(missing)
    expect(none.changed).toBe(false)
    expect(none.scene).toEqual(missing)
  })

  it('二次调用幂等：已迁移图再迁移返回 changed=false 且内容不变', () => {
    const once = migrateChatWidgetValues(scene({
      emptyText: '开始与 Agent 对话',
      composerPlaceholder: '发消息或创建任务',
      sendLabel: '发送',
    }))
    const twice = migrateChatWidgetValues(once.scene)
    expect(twice.changed).toBe(false)
    expect(twice.changes).toEqual([])
    expect(twice.scene).toEqual(once.scene)
  })
})
