// @ts-nocheck
// nodes-17: 工作流拓扑工具（纯函数，从 mock-server.ts 提取，便于单测）
// 不依赖 mock-server 模块级状态，调用方（computeInputs / executeGraph）经 import 引用，单向依赖。

function topoSort(nodes, edges) {
  const ids = nodes.map((n) => n.id)
  const indeg = {}
  const adj = {}
  ids.forEach((id) => { indeg[id] = 0; adj[id] = [] })
  for (const e of edges) {
    if (adj[e.source] && indeg[e.target] != null) {
      adj[e.source].push(e.target)
      indeg[e.target]++
    }
  }
  const queue = ids.filter((id) => indeg[id] === 0)
  const order = []
  while (queue.length) {
    const id = queue.shift()
    order.push(id)
    for (const nx of adj[id]) {
      indeg[nx]--
      if (indeg[nx] === 0) queue.push(nx)
    }
  }
  if (order.length < ids.length) {
    for (const id of ids) if (!order.includes(id)) order.push(id)
  }
  return order
}

function portOf(handle) {
  if (!handle) return null
  // handle id 约定: "type:端口名:端口类型" → 端口名取第二段
  //              "widget:端口名"         → 端口名取 : 后部分
  if (handle.startsWith('type:')) {
    const parts = handle.split(':')
    return parts[1] || null
  }
  const i = handle.indexOf(':')
  return i >= 0 ? handle.slice(i + 1) : handle
}

export { topoSort, portOf }
