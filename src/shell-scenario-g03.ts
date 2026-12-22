// G03 automation scenario driver: reuse existing shell_* commands to build,
// connect, run, verify and export every usable workflow from the manifest.
import { checkShellAutomationArgs, type ShellAutomationCommand } from './shell-automation-contract.ts'
import type { RawScene } from './scene-roundtrip-g01.ts'

export const G03_TARGET_WORKFLOWS = 10
export const SCENARIO_COMMANDS = [
  'shell_node_add',
  'shell_edge_connect',
  'shell_verify',
  'shell_run',
  'shell_graph_export',
] as const satisfies readonly ShellAutomationCommand[]

export interface ShellOperation {
  command: ShellAutomationCommand
  args: Record<string, unknown>
}

export interface ShellInvoke {
  (command: string, args?: Record<string, unknown>): Promise<{ ok?: boolean; command?: string; result?: any } | any>
}

export interface ScenarioStepResult {
  command: string
  ok: boolean
  error?: string
}

export interface ScenarioResult {
  id: string
  name: string
  ok: boolean
  steps: ScenarioStepResult[]
  createdIds: string[]
  edgeCount: number
  verify: any
  run: any
  exported: any
  diffs: string[]
  error?: string
}

function asRecord(v: any): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {}
}

/** Plan the exact shell_* command sequence for a scene (static, no host needed). */
export function planScenarioOperations(scene: RawScene): ShellOperation[] {
  const ops: ShellOperation[] = []
  for (const n of scene.nodes || []) {
    const d = asRecord(n?.data)
    const widgets = asRecord(d.widgetValues)
    ops.push({
      command: 'shell_node_add',
      args: {
        type: String(n?.type || d.nodeType || ''),
        x: Number(n?.position?.x ?? 0),
        y: Number(n?.position?.y ?? 0),
        widgets,
      },
    })
  }
  const idList = (scene.nodes || []).map((n: any) => String(n?.id ?? ''))
  for (const e of scene.edges || []) {
    ops.push({
      command: 'shell_edge_connect',
      args: {
        source: String(e?.source ?? ''),
        target: String(e?.target ?? ''),
        ...(e?.sourceHandle ? { sourceHandle: String(e.sourceHandle) } : {}),
        ...(e?.targetHandle ? { targetHandle: String(e.targetHandle) } : {}),
      },
    })
  }
  ops.push({ command: 'shell_verify', args: {} })
  ops.push({ command: 'shell_run', args: {} })
  ops.push({ command: 'shell_graph_export', args: {} })
  return ops
}

/** Validate every generated operation against the real shell automation contract. */
export function scenarioPlanErrors(scene: RawScene): string[] {
  const errors: string[] = []
  for (const op of planScenarioOperations(scene)) {
    for (const err of checkShellAutomationArgs(op.command, op.args)) {
      errors.push(`${op.command}: ${err}`)
    }
  }
  return errors
}

function unwrap(res: any): any {
  if (res && typeof res === 'object' && 'ok' in res && 'result' in res && res.command) return res.result
  return res
}

/**
 * Compare the exported graph with the source scene after id remapping.
 * shell_* scenario commands transfer graph topology, node type/position/widget values;
 * groups/viewport are layout-layer state covered by G01/F03, not by these commands.
 */
export function exportGraphDiffs(scene: RawScene, idMap: Map<string, string>, exported: any): string[] {
  const diffs: string[] = []
  const nodes = Array.isArray(exported?.nodes) ? exported.nodes : []
  const edges = Array.isArray(exported?.edges) ? exported.edges : []
  const srcNodes = Array.isArray(scene.nodes) ? scene.nodes : []
  const srcEdges = Array.isArray(scene.edges) ? scene.edges : []
  if (nodes.length !== srcNodes.length) diffs.push(`节点数不符: ${srcNodes.length} → ${nodes.length}`)
  if (edges.length !== srcEdges.length) diffs.push(`连线数不符: ${srcEdges.length} → ${edges.length}`)
  const byId = new Map<string, any>(nodes.map((n: any) => [String(n?.id ?? ''), n]))
  const seen = new Set<string>()
  for (const sn of srcNodes) {
    const realId = idMap.get(String(sn?.id ?? '')) || ''
    seen.add(realId)
    const n = byId.get(realId)
    if (!n) { diffs.push(`节点 ${sn?.id} → ${realId} 丢失`); continue }
    if (String(n?.type ?? '') !== String(sn?.type ?? '')) diffs.push(`节点 ${realId} 类型变了`)
    const a = asRecord(sn?.position)
    const b = asRecord(n?.position)
    if (Number(a.x ?? 0) !== Number(b.x ?? 0) || Number(a.y ?? 0) !== Number(b.y ?? 0)) {
      diffs.push(`节点 ${realId} 位置变了: (${a.x}, ${a.y}) → (${b.x}, ${b.y})`)
    }
    const want = JSON.stringify(asRecord(asRecord(sn?.data).widgetValues))
    const got = JSON.stringify(asRecord(asRecord(n?.data).widgetValues))
    if (want !== got) diffs.push(`节点 ${realId} 参数变了: ${want} → ${got}`)
  }
  for (const n of nodes) if (!seen.has(String(n?.id ?? ''))) diffs.push(`节点 ${n?.id} 多出来了`)
  const wantEdges = srcEdges.map((e: any) => [
    idMap.get(String(e?.source ?? '')) || '',
    String(e?.sourceHandle ?? ''),
    idMap.get(String(e?.target ?? '')) || '',
    String(e?.targetHandle ?? ''),
  ].join('|')).sort()
  const gotEdges = edges.map((e: any) => [
    String(e?.source ?? ''),
    String(e?.sourceHandle ?? ''),
    String(e?.target ?? ''),
    String(e?.targetHandle ?? ''),
  ].join('|')).sort()
  if (JSON.stringify(wantEdges) !== JSON.stringify(gotEdges)) {
    diffs.push(`连线拓扑/handle 不一致: ${JSON.stringify(wantEdges)} → ${JSON.stringify(gotEdges)}`)
  }
  return diffs
}

/** Execute one scene through the real shell_* command dispatch (or an injected compatible invoke). */
export async function runScenario(
  invoke: ShellInvoke,
  scene: RawScene,
  meta: { id: string; name?: string } = { id: 'scene', name: '场景' },
): Promise<ScenarioResult> {
  const steps: ScenarioStepResult[] = []
  const idMap = new Map<string, string>()
  const createdIds: string[] = []
  const out: ScenarioResult = {
    id: meta.id,
    name: meta.name || meta.id,
    ok: false,
    steps,
    createdIds,
    edgeCount: 0,
    verify: null,
    run: null,
    exported: null,
    diffs: [],
  }
  const call = async (command: ShellAutomationCommand, args: Record<string, unknown>): Promise<any> => {
    const errs = checkShellAutomationArgs(command, args)
    if (errs.length) throw new Error(`${command} 参数不合法: ${errs.join('；')}`)
    const res = unwrap(await invoke(command, args))
    steps.push({ command, ok: true })
    return res
  }

  try {
    for (const n of scene.nodes || []) {
      const d = asRecord(n?.data)
      const res = await call('shell_node_add', {
        type: String(n?.type || d.nodeType || ''),
        x: Number(n?.position?.x ?? 0),
        y: Number(n?.position?.y ?? 0),
        widgets: asRecord(d.widgetValues),
      })
      const realId = String(res?.nodeId ?? '')
      if (!realId) throw new Error(`shell_node_add 未返回 nodeId（type=${n?.type}）`)
      idMap.set(String(n?.id ?? ''), realId)
      createdIds.push(realId)
    }
    for (const e of scene.edges || []) {
      const source = idMap.get(String(e?.source ?? ''))
      const target = idMap.get(String(e?.target ?? ''))
      if (!source || !target) throw new Error(`连线端点未映射: ${e?.source} → ${e?.target}`)
      await call('shell_edge_connect', {
        source,
        target,
        ...(e?.sourceHandle ? { sourceHandle: String(e.sourceHandle) } : {}),
        ...(e?.targetHandle ? { targetHandle: String(e.targetHandle) } : {}),
      })
      out.edgeCount++
    }
    out.verify = await call('shell_verify', {})
    if (out.verify?.ok !== true) throw new Error(`shell_verify 未通过: ${JSON.stringify(out.verify?.errors || out.verify)}`)
    out.run = await call('shell_run', {})
    const exp = await call('shell_graph_export', {})
    if (exp?.schema !== 'aziya-shell-graph-export/v1') throw new Error('shell_graph_export schema 不符')
    if (typeof exp.json !== 'string') throw new Error('shell_graph_export 未返回 JSON 文本')
    const parsed = JSON.parse(exp.json)
    out.exported = exp
    out.diffs = exportGraphDiffs(scene, idMap, parsed)
    if (out.diffs.length) throw new Error(`导出图与建图不一致: ${out.diffs.join(' ; ')}`)
    out.ok = true
  } catch (e: any) {
    out.error = String(e?.message || e)
    steps.push({ command: 'error', ok: false, error: out.error })
  } finally {
    // Cleanup in reverse order so the host canvas is left untouched between scenarios.
    for (const id of [...createdIds].reverse()) {
      try { await invoke('shell_node_remove', { nodeId: id }) } catch { /* best effort cleanup */ }
    }
  }
  return out
}

export async function runUsableWorkflowScenarios(
  scenes: Array<{ id: string; name: string; raw: RawScene }>,
  invoke: ShellInvoke,
): Promise<{
  target: number
  total: number
  passed: number
  failed: number
  targetMet: boolean
  gap: { id: string; target: string; gapReason: string } | null
  results: ScenarioResult[]
}> {
  const results: ScenarioResult[] = []
  for (const s of scenes) results.push(await runScenario(invoke, s.raw, { id: s.id, name: s.name }))
  const passed = results.filter((r) => r.ok).length
  const failed = results.length - passed
  const targetMet = passed >= G03_TARGET_WORKFLOWS
  return {
    target: G03_TARGET_WORKFLOWS,
    total: results.length,
    passed,
    failed,
    targetMet,
    gap: targetMet ? null : {
      id: 'gap-g03-automation-workflows',
      target: `G03 自动化脚本 ${G03_TARGET_WORKFLOWS} 条工作流`,
      gapReason: `实际通过 ${passed}/${G03_TARGET_WORKFLOWS} 条，不足写 gap 不造假`,
    },
    results,
  }
}
