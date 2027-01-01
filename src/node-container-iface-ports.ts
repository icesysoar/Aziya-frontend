/**
 * node-container-iface-ports.ts — 容器（子图）实例接口段 → 自动化可用的三段把手。
 *
 * 为什么要有这一份：自动化连线口（node-canvas-panel 的 portsOf/connect）此前只列 def 级端口
 * （getNodeDef(type).input/output），而复合节点的端口真源是它自己的接口段
 * （data.subgraph.inputs/outputs，node-graph-contract.portsFor 的语义）。结果：图契约认得的口，
 * 自动化却报「不在可用端口里」—— 闸与口各说各话。
 *
 * 统一用三段格式 `type:端口名:端口类型`：parsePortName / 图契约 portOfHandle /
 * wireInputValues 全链都解析这一种；拖拽用的 `sg-in:`/`sg-out:` 把手属于接口段编辑 UI，不在这里。
 */
export function containerIfaceHandles(node: unknown, dir: 'inputs' | 'outputs'): string[] {
  const data = (node as { data?: Record<string, unknown> } | null | undefined)?.data
  const sub = data?.subgraph as { inputs?: unknown; outputs?: unknown } | undefined
  const raw = sub ? sub[dir] : undefined
  const list = Array.isArray(raw) ? raw : []
  const out: string[] = []
  for (const p of list) {
    if (!p || typeof p !== 'object') continue
    const port = p as { id?: unknown; name?: unknown; type?: unknown }
    const name = String(port.name ?? port.id ?? '').trim()
    if (!name) continue
    const type = String(port.type ?? '').trim() || 'JSON'
    out.push(`type:${name}:${type}`)
  }
  return [...new Set(out)]
}
