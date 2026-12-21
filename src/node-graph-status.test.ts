// @vitest-environment jsdom
/**
 * B01 状态回传：固定 8 状态（等待/运行/完成/错误/停止/缓存/冻结/绕过）
 * 在节点瓦片、运行条、自动化 shell_node_inspect 三处可见，三处共用同一份判据 node-graph-status.ts。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { GRAPH_STATUS } from './graph-delegate.ts'
import {
  NODE_GRAPH_STATUS,
  resolveNodeGraphStatus,
  summarizeNodeGraphStatuses,
  type NodeGraphStatus,
} from './node-graph-status.ts'
import { renderNodeTile } from './node-tile-view.ts'
import RunButton from '../node-packages/task/core/task-run-button.ts'
import {
  resetNodeStatuses,
  setNodeStatus,
  setNodeRuntime,
  setNodeErrorText,
  nodeStatus,
  nodeRuntime,
  nodeErrorText,
} from './core-execution-status.ts'
import { invokeShellAutomation, registerShellCanvasAutomationHost } from './shell-automation-runtime.ts'

const EIGHT: NodeGraphStatus[] = ['等待', '运行', '完成', '错误', '停止', '缓存', '冻结', '绕过']

function mountTile(id: string, data: Record<string, unknown> = {}) {
  return mount(defineComponent({
    name: 'TileProbe',
    render: () => renderNodeTile(id, null, { id, data, selected: false }),
  }))
}

/** 给某节点施加一种固定状态（用真实状态写入口，不清表） */
function stampState(id: string, status: NodeGraphStatus, data: Record<string, unknown> = {}) {
  const d = { ...data }
  if (status === '绕过') d.bypass = true
  if (status === '冻结') d.frozen = true
  if (status === '运行') setNodeStatus(id, 'running')
  if (status === '完成') setNodeStatus(id, 'done')
  if (status === '错误') { setNodeStatus(id, 'error'); setNodeErrorText(id, 'boom') }
  if (status === '停止') setNodeRuntime(id, { status: 'aborted', cookCount: 0, revision: 0, cached: false })
  if (status === '缓存') setNodeRuntime(id, { status: 'cached', cookCount: 1, revision: 1, cached: true })
  if (status === '冻结') setNodeRuntime(id, { status: 'frozen', cookCount: 1, revision: 1, cached: false })
  return d
}

/** 给某节点施加一种固定状态（先清空状态表） */
function applyState(id: string, status: NodeGraphStatus, data: Record<string, unknown> = {}) {
  resetNodeStatuses()
  return stampState(id, status, data)
}

beforeEach(() => { resetNodeStatuses() })
afterEach(() => {
  resetNodeStatuses()
  registerShellCanvasAutomationHost(null)
})

describe('B01 固定八状态判据（唯一出处 node-graph-status.ts）', () => {
  it('枚举与整图协议的固定 8 状态逐项、同序一致', () => {
    expect([...NODE_GRAPH_STATUS]).toEqual([...GRAPH_STATUS])
    expect([...NODE_GRAPH_STATUS]).toEqual(EIGHT)
  })

  it('八种输入来源落到固定八状态', () => {
    expect(resolveNodeGraphStatus({})).toBe('等待')
    expect(resolveNodeGraphStatus({ runtime: { status: 'idle' } })).toBe('等待')
    expect(resolveNodeGraphStatus({ runtime: { status: 'stale' } })).toBe('等待')
    expect(resolveNodeGraphStatus({ runStatus: 'running' })).toBe('运行')
    expect(resolveNodeGraphStatus({ runtime: { status: 'cooking' } })).toBe('运行')
    expect(resolveNodeGraphStatus({ runStatus: 'done' })).toBe('完成')
    expect(resolveNodeGraphStatus({ runtime: { status: 'done' } })).toBe('完成')
    expect(resolveNodeGraphStatus({ runStatus: 'error' })).toBe('错误')
    expect(resolveNodeGraphStatus({ runtime: { status: 'error' } })).toBe('错误')
    expect(resolveNodeGraphStatus({ errorText: '执行失败' })).toBe('错误')
    expect(resolveNodeGraphStatus({ runtime: { status: 'aborted' } })).toBe('停止')
    expect(resolveNodeGraphStatus({ runtime: { status: 'cached' } })).toBe('缓存')
    expect(resolveNodeGraphStatus({ runtime: { status: 'done', cached: true } })).toBe('缓存')
    expect(resolveNodeGraphStatus({ runtime: { status: 'frozen' } })).toBe('冻结')
    expect(resolveNodeGraphStatus({ data: { frozen: true } })).toBe('冻结')
    expect(resolveNodeGraphStatus({ data: { bypass: true } })).toBe('绕过')
  })

  it('优先级：绕过 > 冻结 > 运行/缓存/错误/停止/完成 > 等待', () => {
    expect(resolveNodeGraphStatus({ data: { bypass: true, frozen: true }, runStatus: 'done' })).toBe('绕过')
    expect(resolveNodeGraphStatus({ data: { frozen: true }, runtime: { status: 'done' } })).toBe('冻结')
    expect(resolveNodeGraphStatus({ runStatus: 'done', runtime: { status: 'cached', cached: true } })).toBe('缓存')
    expect(resolveNodeGraphStatus({ runStatus: 'done', errorText: '错' })).toBe('错误')
  })

  it('汇总：按节点逐颗归类，八状态计数齐全', () => {
    resetNodeStatuses()
    const nodes = EIGHT.map((s, i) => {
      const id = `n${i}`
      const data = stampState(id, s)
      return { id, data }
    })
    const counts = summarizeNodeGraphStatuses(nodes, {
      runStatusOf: (id) => nodeStatus.value.get(id),
      runtimeOf: (id) => nodeRuntime.value.get(id),
      errorTextOf: (id) => nodeErrorText.value.get(id),
    })
    expect(counts).toEqual({ 等待: 1, 运行: 1, 完成: 1, 错误: 1, 停止: 1, 缓存: 1, 冻结: 1, 绕过: 1 })
  })
})

describe('B01 三处可见：节点瓦片', () => {
  for (const status of EIGHT) {
    it(`瓦片可见状态「${status}」：data-graph-status + 悬停标题`, () => {
      const id = 'a'
      const data = applyState(id, status)
      const w = mountTile(id, data)
      const tile = w.find('.alpha-node__tile')
      expect(tile.attributes('data-graph-status')).toBe(status)
      expect(tile.attributes('title') || '').toContain(`状态：${status}`)
    })
  }
})

describe('B01 三处可见：运行条', () => {
  it('运行条渲染全部 8 状态计数（data-status / data-count / 文案）', () => {
    const counts: Record<string, number> = { 等待: 2, 运行: 1, 完成: 3, 错误: 0, 停止: 0, 缓存: 1, 冻结: 1, 绕过: 1 }
    const w = mount(RunButton, {
      props: { hasNodes: true, taskCount: 0, statusCounts: counts },
    })
    const wrap = w.find('[data-testid="runbar-status-summary"]')
    expect(wrap.exists()).toBe(true)
    const chips = wrap.findAll('[data-status]')
    expect(chips.length).toBe(8)
    expect(chips.map((c) => c.attributes('data-status'))).toEqual(EIGHT)
    expect(chips.map((c) => c.attributes('data-count'))).toEqual(EIGHT.map((s) => String(counts[s])))
    for (const c of chips) {
      const s = c.attributes('data-status')!
      expect(c.text()).toContain(s)
      expect(c.text()).toContain(String(counts[s]))
    }
  })
})

describe('B01 三处可见：自动化 shell_node_inspect', () => {
  function installHost(nodes: Array<Record<string, unknown>>) {
    registerShellCanvasAutomationHost({
      snapshot: () => ({ nodes: nodes as any, edges: [] }),
    } as any)
  }

  it('inspect 返回固定八状态 status（各状态逐一），并保留 statusRaw', async () => {
    const id = 'n1'
    for (const status of EIGHT) {
      const data = applyState(id, status)
      installHost([{ id, type: '合并', data }])
      const r = await invokeShellAutomation('shell_node_inspect', { nodeId: id })
      expect(r.ok).toBe(true)
      const res = r.result as { status: string; statusRaw: string | null; exists: boolean }
      expect(res.exists).toBe(true)
      expect(res.status).toBe(status)
      if (status === '等待') expect(res.statusRaw).toBeNull()
    }
  })

  it('inspect 缺节点时 status 为 null，不编状态', async () => {
    installHost([])
    const r = await invokeShellAutomation('shell_node_inspect', { nodeId: 'ghost' })
    expect(r.ok).toBe(true)
    const res = r.result as { exists: boolean; status: unknown }
    expect(res.exists).toBe(false)
    expect(res.status).toBeNull()
  })
})
