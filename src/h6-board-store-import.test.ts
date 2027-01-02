// @vitest-environment node
// h6-board-store-import.test.ts — canonical 板共享 store 的只读输入口灌数守卫（DSH Houdini 化）
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createBoardStore } from '../node-packages/h6-canonical-nodes/boards.mjs'

const BOARDS_SRC = fs.readFileSync(path.join(__dirname, '..', 'node-packages', 'h6-canonical-nodes', 'boards.mjs'), 'utf8')

describe('h6 板 store 灌数（importSessions）', () => {
  it('1. dsh 原始行 {sessionId,title,blank} 合并进共享 store，activeId 选中首个非空白会话', () => {
    const store = createBoardStore()
    const seen: Array<{ sessions: Array<{ id: string; name: string }>; activeId: string }> = []
    store.subscribe((s: { sessions: Array<{ id: string; name: string }>; activeId: string }) => seen.push(s))
    const changed = store.importSessions([
      { sessionId: 'session-a', title: '空白会话', blank: true, updatedAt: 100 },
      { sessionId: 'session-b', title: '真实会话', blank: false, updatedAt: 200 },
    ])
    expect(changed).toBe(true)
    const snap = store.snapshot()
    expect(snap.sessions.map((x) => x.id)).toEqual(['session-a', 'session-b'])
    expect(snap.sessions[1].name).toBe('真实会话')
    expect(snap.activeId).toBe('session-b')
    expect(seen.length).toBeGreaterThan(0)
  })

  it('2. 幂等：同批行再灌不重复建会话、无变化不再广播', () => {
    const store = createBoardStore()
    const rows = [{ sessionId: 'session-a', title: 'A', blank: false, updatedAt: 100 }]
    store.importSessions(rows)
    const snap1 = store.snapshot()
    let emits = 0
    store.subscribe(() => { emits += 1 })
    expect(store.importSessions(rows)).toBe(false)
    expect(emits).toBe(0)
    expect(store.snapshot().sessions.length).toBe(snap1.sessions.length)
  })

  it('3. 本地交互与灌数共存：本地新会话不被真实行清掉', () => {
    const store = createBoardStore()
    store.newSession('本地草稿')
    expect(store.importSessions([{ sessionId: 'session-real', title: '真实会话', blank: false, updatedAt: 5 }])).toBe(true)
    const ids = store.snapshot().sessions.map((x) => x.id)
    expect(ids).toContain('session-real')
    expect(store.snapshot().sessions.find((x) => x.name === '本地草稿')).toBeTruthy()
  })
})

describe('h6 板 store 灌数（importMessages）', () => {
  it('1. dsh 投影消息 {role,text} 写入当前选中会话并映射为 {role,content}', () => {
    const store = createBoardStore()
    store.importSessions([{ sessionId: 'session-a', title: 'A', blank: false, updatedAt: 1 }])
    const n = store.importMessages([
      { id: 'm0', role: 'user', text: '你好' },
      { id: 'm1', role: 'assistant', text: '你好，有什么可以帮你？', reasoning: '思考中' },
    ])
    expect(n).toBe(2)
    const snap = store.snapshot()
    const target = snap.sessions.find((x) => x.id === 'session-a')
    expect(target?.messages.length).toBe(2)
    expect(target?.messages[0]).toMatchObject({ role: 'user', content: '你好' })
    expect(target?.messages[1].content).toBe('你好，有什么可以帮你？')
  })

  it('2. 无选中会话时自动新建会话承载消息；重复灌同内容不重复追加', () => {
    const store = createBoardStore()
    store.importMessages([{ role: 'user', text: '第一条' }])
    const snap1 = store.snapshot()
    expect(snap1.sessions.length).toBe(1)
    expect(snap1.sessions[0].messages[0].content).toBe('第一条')
    let emits = 0
    store.subscribe(() => { emits += 1 })
    store.importMessages([{ role: 'user', text: '第一条' }])
    expect(emits).toBe(0)
    expect(store.snapshot().sessions[0].messages.length).toBe(1)
  })

  it('3. 上游 CHAT 重灌不抹掉本地输入栏刚发出的 user 消息', () => {
    const store = createBoardStore()
    store.importSessions([{ sessionId: 'session-a', title: 'A', blank: false, updatedAt: 1 }])
    store.importMessages([{ role: 'user', text: '历史消息' }])
    store.addMessage('本地刚发的消息')
    expect(store.snapshot().sessions[0].messages.map((m: any) => m.content)).toEqual(['历史消息', '本地刚发的消息'])
    store.importMessages([{ role: 'user', text: '历史消息' }, { role: 'assistant', text: '上游新回复' }])
    expect(store.snapshot().sessions[0].messages.map((m: any) => m.content)).toEqual([
      '历史消息', '上游新回复', '本地刚发的消息',
    ])
  })
})

describe('h6 板 store 发送回路（appendSent）', () => {
  it('1. 经边递来的 SEND payload 追加用户消息，紧邻同内容去重', () => {
    const store = createBoardStore()
    store.importSessions([{ sessionId: 'session-a', title: 'A', blank: false, updatedAt: 1 }])
    const msg = store.appendSent({ role: 'user', content: '经 Houdini 连线发送', at: 123 })
    expect(msg).toMatchObject({ role: 'user', content: '经 Houdini 连线发送' })
    expect(store.appendSent({ role: 'user', content: '经 Houdini 连线发送', at: 123 })).toBeNull()
    expect(store.snapshot().sessions[0].messages.length).toBe(1)
  })

  it('2. composer 已写共享 store 时，SEND 到达不再重复追加', () => {
    const store = createBoardStore()
    store.importSessions([{ sessionId: 'session-a', title: 'A', blank: false, updatedAt: 1 }])
    store.addMessage('只发一次')
    expect(store.appendSent({ role: 'user', content: '只发一次', at: 456 })).toBeNull()
    expect(store.snapshot().sessions[0].messages.map((m: any) => m.content)).toEqual(['只发一次'])
  })
})

describe('h6 板只读输入口接线守卫（源码级）', () => {
  it('1. sessionList 板 watch inputs.SESSIONS，conversation 板 watch inputs.CHAT + inputs.SEND', () => {
    expect(BOARDS_SRC).toContain('Array.isArray(v.SESSIONS)')
    expect(BOARDS_SRC).toContain('Array.isArray(v.CHAT)')
    expect(BOARDS_SRC).toContain('v.SEND')
    expect(BOARDS_SRC).toContain('store.importSessions(rows)')
    expect(BOARDS_SRC).toContain('store.importMessages(msgs)')
    expect(BOARDS_SRC).toContain('store.appendSent(sent)')
  })

  it('2. 断环护栏：指纹跳过 + 有变更才发布（NodeContent inputs 身份恒新，无条件发布会无限递归）', () => {
    expect(BOARDS_SRC).toContain('this._lastSessFp')
    expect(BOARDS_SRC).toContain('this._lastChatFp')
    expect(BOARDS_SRC).toContain('this._lastSendFp')
    expect(BOARDS_SRC).toContain('if (store.importSessions(rows)) publish(this, { SESSIONS: store.snapshot().sessions })')
  })

  it('3. 发送回路业务侧触发（2027-01-01）：composer onSend 经 onNodeEvent 请求重算图，下游消费节点在重算时执行包写契约', () => {
    expect(BOARDS_SRC).toContain("node.onNodeEvent({ kind: 'run-graph'")
  })
})

describe('h6 板 HDA 接口段守卫（源码级）', () => {
  it('1. 容器端口真源=data.subgraph.inputs：会话列表 SESSIONS、主对话 CHAT + SEND 发送口', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'node-packages', 'h6-canonical-nodes', 'subgraphs.mjs'), 'utf8')
    expect(src).toContain("{ id: 'SESSIONS', name: 'SESSIONS', label: '会话列表', type: 'JSON' }")
    expect(src).toContain("{ id: 'CHAT', name: 'CHAT', label: '对话消息（投影）', type: 'JSON' }")
    expect(src).toContain("{ id: 'SEND', name: 'SEND', label: '输入栏发送（用户消息）', type: 'JSON' }")
  })
})
