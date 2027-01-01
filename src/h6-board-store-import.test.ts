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
})

describe('h6 板只读输入口接线守卫（源码级）', () => {
  it('1. sessionList 板 watch inputs.SESSIONS，conversation 板 watch inputs.CHAT', () => {
    expect(BOARDS_SRC).toContain('Array.isArray(v.SESSIONS)')
    expect(BOARDS_SRC).toContain('Array.isArray(v.CHAT)')
    expect(BOARDS_SRC).toContain('store.importSessions(rows)')
    expect(BOARDS_SRC).toContain('store.importMessages(msgs)')
  })

  it('2. 断环护栏：指纹跳过 + 有变更才发布（NodeContent inputs 身份恒新，无条件发布会无限递归）', () => {
    expect(BOARDS_SRC).toContain('this._lastSessFp')
    expect(BOARDS_SRC).toContain('this._lastChatFp')
    expect(BOARDS_SRC).toContain('if (store.importSessions(rows)) publish(this, { SESSIONS: store.snapshot().sessions })')
  })
})

describe('h6 板 HDA 接口段守卫（源码级）', () => {
  it('1. 容器端口真源=data.subgraph.inputs：会话列表子图声明 SESSIONS 入口，主对话子图声明 CHAT 入口', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'node-packages', 'h6-canonical-nodes', 'subgraphs.mjs'), 'utf8')
    expect(src).toContain("{ id: 'SESSIONS', name: 'SESSIONS', label: '会话列表', type: 'JSON' }")
    expect(src).toContain("{ id: 'CHAT', name: 'CHAT', label: '对话消息（投影）', type: 'JSON' }")
  })
})
