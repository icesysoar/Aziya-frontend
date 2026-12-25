// @vitest-environment node
/**
 * F02 编辑操作：20 个固定动作全部可自动复现（新建/删除/复制/粘贴/连线/断线/选择/框选/
 * 移动/缩放/对齐/折叠/展开/注释/分组/解组/搜索定位/跳到节点/重命名/导出图）；
 * 「注释」由 C3 注释对象（src/node-comments.ts）补上，数据与渲染消费者均已落。
 * 另测 100 节点图跑完整动作场景耗时（不卡 = 单次场景在宽松预算内完成）。
 */
import { describe, expect, it } from 'vitest'
import {
  F02_ACTION_NAMES,
  F02_GAPS,
  F02_IMPLEMENTED_ACTIONS,
  addComment,
  GRAPH_ZOOM_MIN,
  GRAPH_ZOOM_MAX,
  emptyEditState,
  createNode,
  deleteSelection,
  copySelection,
  pasteClipboard,
  connect,
  disconnect,
  selectNodes,
  marqueeSelect,
  moveNodes,
  zoomTo,
  alignSelection,
  collapseGroup,
  expandGroup,
  groupSelection,
  ungroup,
  searchAndLocate,
  jumpToNode,
  renameNode,
  exportGraph,
  makeChainGraph,
  runEditActionsScenario,
} from './canvas-edit-actions-f02.ts'
import { collapsedHiddenNodeIds, groupMemberIds } from './node-groups.ts'

describe('F02 20 个默认动作盘点：全部可复现，无缺口', () => {
  it('固定清单 20 个；实现清单与之逐一对应，缺口为空', () => {
    expect(F02_ACTION_NAMES).toEqual([
      '新建', '删除', '复制', '粘贴', '连线', '断线', '选择', '框选', '移动', '缩放',
      '对齐', '折叠', '展开', '注释', '分组', '解组', '搜索定位', '跳到节点', '重命名', '导出图',
    ])
    expect(F02_ACTION_NAMES.length).toBe(20)
    expect(F02_IMPLEMENTED_ACTIONS.length).toBe(20)
    expect(F02_GAPS.length).toBe(0)
    expect([...F02_IMPLEMENTED_ACTIONS]).toEqual([...F02_ACTION_NAMES])
  })
})

describe('F02 20 个动作逐一自动复现', () => {
  function base() {
    let s = emptyEditState()
    s = createNode(s, { id: 'a', type: '合并', x: 0, y: 0 })
    s = createNode(s, { id: 'b', type: '分裂', x: 400, y: 60 })
    s = createNode(s, { id: 'c', type: '循环', x: 160, y: 300 })
    return s
  }

  it('新建：id 不撞、标题不撞（同名自动尾号）、位置/类型写入', () => {
    let s = emptyEditState()
    s = createNode(s, { id: 'n1', type: '合并', x: 10, y: 20 })
    s = createNode(s, { type: '合并', x: 30, y: 40 })
    s = createNode(s, { type: '合并', x: 50, y: 60 })
    expect(s.nodes.length).toBe(3)
    expect(new Set(s.nodes.map((n) => n.id)).size).toBe(3)
    expect(s.nodes[0].position).toEqual({ x: 10, y: 20 })
    const titles = s.nodes.map((n) => n.data.title)
    expect(new Set(titles).size).toBe(3)
    expect(titles[0]).toBe('合并')
    expect(titles[1]).toBe('合并 2')
    expect(titles[2]).toBe('合并 3')
  })

  it('选择 / 框选 / 移动 / 缩放', () => {
    let s = base()
    s = selectNodes(s, ['a'])
    expect(s.nodes.filter((n) => n.selected).map((n) => n.id)).toEqual(['a'])

    s = marqueeSelect(s, { x: 150, y: 50, width: 500, height: 400 })
    const picked = s.nodes.filter((n) => n.selected).map((n) => n.id).sort()
    expect(picked).toEqual(['b', 'c'])

    const yBefore = s.nodes.find((n) => n.id === 'b')!.position.y
    s = moveNodes(s, ['b'], 15, -35)
    expect(s.nodes.find((n) => n.id === 'b')!.position.y).toBe(yBefore - 35)

    expect(s.viewport.zoom).toBe(1)
    s = zoomTo(s, 10)
    expect(s.viewport.zoom).toBe(GRAPH_ZOOM_MAX)
    s = zoomTo(s, 0.001)
    expect(s.viewport.zoom).toBe(GRAPH_ZOOM_MIN)
    s = zoomTo(s, 1.6)
    expect(s.viewport.zoom).toBe(1.6)
    expect(GRAPH_ZOOM_MIN).toBe(0.2)
    expect(GRAPH_ZOOM_MAX).toBe(2.5)
  })

  it('复制 / 粘贴 / 删除：粘贴新件不撞 id 且偏移 +30，删除清掉相连边', () => {
    let s = base()
    s = connect(s, { source: 'a', target: 'b', sourceHandle: 'OUT', targetHandle: 'IN' })
    s = selectNodes(s, ['b', 'c'])
    s = copySelection(s)
    expect(s.clipboard.length).toBe(2)
    s = pasteClipboard(s)
    expect(s.nodes.length).toBe(5)
    expect(new Set(s.nodes.map((n) => n.id)).size).toBe(5)
    const pasted = s.nodes.filter((n) => n.selected)
    expect(pasted.length).toBe(2)
    expect(pasted.find((n) => n.type === '分裂')!.position).toEqual({ x: 430, y: 90 })

    // 删除全部选中（粘贴出的两颗）
    s = deleteSelection(s)
    expect(s.nodes.length).toBe(3)

    // 删除 a → 与 a 相连的边一起消失
    s = selectNodes(s, ['a'])
    s = deleteSelection(s)
    expect(s.nodes.length).toBe(2)
    expect(s.edges.length).toBe(0)
  })

  it('连线 / 断线：同两端同 handle 不重复加边，断开按 edgeId 删', () => {
    let s = base()
    s = connect(s, { source: 'a', target: 'b', sourceHandle: 'OUT', targetHandle: 'IN' })
    expect(s.edges.length).toBe(1)
    const dup = connect(s, { source: 'a', target: 'b', sourceHandle: 'OUT', targetHandle: 'IN' })
    expect(dup.edges.length).toBe(1)
    expect(() => connect(s, { source: 'a', target: 'a' })).toThrow()
    expect(() => connect(s, { source: 'a', target: 'missing' })).toThrow()
    const eid = s.edges[0].id
    const cut = disconnect(s, eid)
    expect(cut.edges.length).toBe(0)
  })

  it('对齐：左/水平居中/右/顶/垂直居中/底六向全部生效', () => {
    const modes: Array<[string, 'x' | 'y', number]> = [
      ['left', 'x', 0], ['right', 'x', 400], ['hcenter', 'x', 200],
      ['top', 'y', 0], ['bottom', 'y', 60], ['vcenter', 'y', 30],
    ]
    for (const [mode, axis, expected] of modes) {
      let s = base()
      s = selectNodes(s, ['a', 'b'])
      s = alignSelection(s, mode)
      for (const id of ['a', 'b']) {
        expect(s.nodes.find((n) => n.id === id)!.position[axis], `${mode} ${id}`).toBe(expected)
      }
    }
  })

  it('分组 / 折叠 / 展开 / 解组：折叠只隐藏成员不删节点，展开后恢复', () => {
    let s = base()
    s = selectNodes(s, ['b', 'c'])
    s = groupSelection(s, { id: 'g1', name: '测试组' })
    expect(s.groups.length).toBe(1)
    expect(groupMemberIds(s.nodes, s.groups[0]).sort()).toEqual(['b', 'c'])

    s = collapseGroup(s, 'g1')
    expect(s.groups[0].collapsed).toBe(true)
    const hidden = collapsedHiddenNodeIds(s.groups, s.nodes)
    expect([...hidden].sort()).toEqual(['b', 'c'])
    expect(s.nodes.length).toBe(3) // 折叠不删节点

    s = expandGroup(s, 'g1')
    expect(s.groups[0].collapsed).toBe(false)
    expect(collapsedHiddenNodeIds(s.groups, s.nodes).size).toBe(0)

    s = ungroup(s, 'g1')
    expect(s.groups.length).toBe(0)
    expect(s.nodes.length).toBe(3)
  })

  it('跳到节点 / 搜索定位：选中并把节点中心对到视口中心', () => {
    let s = base()
    const size = { width: 1200, height: 800 }
    s = jumpToNode(s, 'c', size)
    const node = s.nodes.find((n) => n.id === 'c')!
    expect(node.selected).toBe(true)
    expect(s.nodes.filter((n) => n.selected).length).toBe(1)
    const box = { x: node.position.x + 100, y: node.position.y + 40 }
    expect(s.viewport.x + box.x * s.viewport.zoom).toBeCloseTo(size.width / 2, 6)
    expect(s.viewport.y + box.y * s.viewport.zoom).toBeCloseTo(size.height / 2, 6)

    let s2 = base()
    s2 = zoomTo(s2, 2)
    const loc = searchAndLocate(s2, '循环', size)
    expect(loc.hits).toEqual(['c'])
    expect(loc.locatedId).toBe('c')
    expect(loc.state.nodes.find((n) => n.id === 'c')!.selected).toBe(true)
    expect(loc.state.nodes.find((n) => n.id === 'c')!.position).toBeTruthy()
    expect(loc.state.viewport.y + (loc.state.nodes.find((n) => n.id === 'c')!.position.y + 40) * 2).toBeCloseTo(400, 6)
  })

  it('重命名：撞名自动尾号，空名回落默认', () => {
    let s = base()
    s = renameNode(s, 'a', '主合并').state
    expect(s.nodes.find((n) => n.id === 'a')!.data.title).toBe('主合并')
    const r2 = renameNode(s, 'b', '主合并')
    expect(r2.title).toBe('主合并 2')
    expect(r2.state.nodes.find((n) => n.id === 'b')!.data.title).toBe('主合并 2')
  })

  it('注释：添加注释落 comments（id 不撞、默认尺寸、文本可写），不进 nodes/edges', () => {
    let s = base()
    s = addComment(s, { id: 'note', text: '这里是说明', x: 12, y: 34 })
    s = addComment(s, { text: '第二块', x: 0, y: 0 })
    expect(s.comments.length).toBe(2)
    expect(new Set(s.comments.map((c) => c.id)).size).toBe(2)
    expect(s.comments[0].id).toBe('note')
    expect(s.comments[0].text).toBe('这里是说明')
    expect(s.comments[0].x).toBe(12)
    expect(s.comments[0].y).toBe(34)
    expect(s.comments[0].width).toBeGreaterThan(0)
    expect(s.nodes.length).toBe(3)
    expect(s.edges.length).toBe(0)
  })

  it('导出图：纯 JSON（不含函数/未定义），含节点/边/分组/注释/视口且可解析回同量', () => {
    let s = base()
    s = connect(s, { source: 'a', target: 'b', sourceHandle: 'OUT', targetHandle: 'IN' })
    s = selectNodes(s, ['b', 'c'])
    s = groupSelection(s, { id: 'g1', name: '组一' })
    s = collapseGroup(s, 'g1')
    s = addComment(s, { id: 'note1', text: '导出说明', x: 5, y: 6 })
    const text = exportGraph(s)
    expect(typeof text).toBe('string')
    const doc = JSON.parse(text)
    expect(doc.schema).toBe('aziya-graph-edit/v1')
    expect(doc.nodes.length).toBe(3)
    expect(doc.edges.length).toBe(1)
    expect(doc.groups.length).toBe(1)
    expect(doc.groups[0].collapsed).toBe(true)
    expect(doc.comments.length).toBe(1)
    expect(doc.comments[0].text).toBe('导出说明')
    expect(doc.viewport).toEqual({ x: 0, y: 0, zoom: 1 })
    expect(text).not.toContain('undefined')
  })

  it('全场景 runEditActionsScenario：20 步全 ok 且最终图不变量成立（无重复 id / 无悬空边）', () => {
    const run = runEditActionsScenario(base())
    expect(run.steps.length).toBe(20)
    for (const st of run.steps) expect(st.ok, `${st.action}: ${st.detail}`).toBe(true)
    expect(run.steps.some((st) => st.action === '注释')).toBe(true)
    const s = run.state
    const ids = new Set(s.nodes.map((n) => n.id))
    expect(ids.size).toBe(s.nodes.length)
    for (const e of s.edges) {
      expect(ids.has(e.source), `悬空边源 ${e.source}`).toBe(true)
      expect(ids.has(e.target), `悬空边目标 ${e.target}`).toBe(true)
    }
    const commentIds = new Set(s.comments.map((c) => c.id))
    expect(commentIds.size).toBe(s.comments.length)
  })
})

describe('F02 性能：100 节点图跑完整动作场景', () => {
  it('100 节点 99 边链图，场景内全动作与导出均在宽松预算内完成', () => {
    const graph = makeChainGraph(100)
    expect(graph.nodes.length).toBe(100)
    expect(graph.edges.length).toBe(99)
    const t0 = performance.now()
    const run = runEditActionsScenario(graph)
    const exported = exportGraph(run.state)
    const elapsed = performance.now() - t0
    for (const st of run.steps) expect(st.ok, `${st.action}: ${st.detail}`).toBe(true)
    const doc = JSON.parse(exported)
    expect(doc.nodes.length).toBeGreaterThanOrEqual(100)
    // 宽松预算：实测通常 < 50ms；预算 1500ms 只拦数量级回归（O(n^2) 以上失控）
    expect(elapsed, `100 节点场景耗时 ${elapsed.toFixed(1)}ms 超 1500ms`).toBeLessThan(1500)
    console.log(`[F02 perf] 100 节点图 20 动作 + 导出耗时 ${elapsed.toFixed(2)}ms`)
  })
})
