// @vitest-environment node
// 会话选中联动守卫（2027-01-01，DSH 写契约对齐）：
// 原版点左侧会话行 → 主对话立即切到该会话消息。Houdini 形式下这条动作必须走图上的数据流：
//   sessionList 板 onSelect 发布 OUT（会话 id 字符串）→ 宿主重算图 → dsh.chat 以 inputs.SESSION 取数
//   → CHAT 投影回流 conversation 板。
// 少任何一环：点行只改本地选中，对话还是旧会话消息（或空）。
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const boards = fs.readFileSync(path.resolve('node-packages/h6-canonical-nodes/boards.mjs'), 'utf-8')
const subgraphs = fs.readFileSync(path.resolve('node-packages/h6-canonical-nodes/subgraphs.mjs'), 'utf-8')
const app = fs.readFileSync(path.resolve('src/App.vue'), 'utf-8')

describe('会话列表选中联动（Houdini 数据流）', () => {
  it('conversation 接口声明 SESSION 输入口（STRING，选中联动）', () => {
    expect(subgraphs).toContain("{ id: 'SESSION', name: 'SESSION', label: '会话 ID（选中联动）', type: 'STRING' }")
  })

  it('sessionList 行选中发布 OUT 为会话 id 字符串并请求宿主重算图', () => {
    const i = boards.indexOf('onSelect: () => {')
    expect(i).toBeGreaterThan(-1)
    const body = boards.slice(i, i + 700)
    expect(body).toContain('store.select(x.id)')
    expect(body).toContain('publish(this, { OUT: x.id })')
    expect(body).toContain("kind: 'run-graph'")
  })

  it('App 节点事件桥接 kind=run-graph → 复用 runGraph（不另起执行链）', () => {
    expect(app).toContain("if (d.kind === 'run-graph') { void runGraph(); return }")
  })
})
