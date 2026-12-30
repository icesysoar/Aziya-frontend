// @vitest-environment node
/**
 * G03 automation: all usable workflows built/connected/run/verified/exported
 * through real shell_* command dispatch (new shell_graph_export included).
 */
import { describe, expect, it, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  SHELL_AUTOMATION_TOOLS,
  SHELL_AUTOMATION_VERSION,
  checkShellAutomationArgs,
  shellAutomationTool,
} from './shell-automation-contract.ts'
import { invokeShellAutomation, registerShellCanvasAutomationHost, type ShellCanvasAutomationHost } from './shell-automation-runtime.ts'
import { loadUsableWorkflowScenes, buildEnrichedScene } from './scene-roundtrip-g01.ts'
import { isEnvironmentOnlyFixturePath, resolveFixturePath } from './test-env-fixtures.ts'
import {
  G03_TARGET_WORKFLOWS,
  SCENARIO_COMMANDS,
  planScenarioOperations,
  scenarioPlanErrors,
  runScenario,
  runUsableWorkflowScenarios,
} from './shell-scenario-g03.ts'

const ROOT = path.join(__dirname, '..')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'aziya-baseline-manifest.json'), 'utf8'))
const scenes = loadUsableWorkflowScenes(MANIFEST, (p) => fs.readFileSync(path.join(ROOT, p), 'utf8'))
const enriched = scenes.map((s) => ({ ...s, raw: buildEnrichedScene(s.raw) }))
const missingEnvOnly = MANIFEST.workflows.filter(
  (w: any) => w.usable && !w.wip && isEnvironmentOnlyFixturePath(w.path) && !fs.existsSync(resolveFixturePath(w.path)),
).length

// Minimal faithful canvas host backed by plain graph objects, registered into the
// real invokeShellAutomation dispatcher so contract + args + commands are exercised.
function makeHost() {
  let nodes: any[] = []
  let edges: any[] = []
  let seq = 0
  const host: ShellCanvasAutomationHost = {
    snapshot: () => ({ workflow: 'g03-test', nodes: JSON.parse(JSON.stringify(nodes)), edges: JSON.parse(JSON.stringify(edges)) }),
    catalog: () => [],
    addNode: ({ type, x, y, widgets }) => {
      const id = `g03_${++seq}`
      nodes.push({
        id,
        type,
        position: { x: Number(x ?? 0), y: Number(y ?? 0) },
        data: { nodeType: type, title: type, widgetValues: { ...(widgets || {}) }, status: 'idle', collapsed: false },
      })
      return id
    },
    updateNode: ({ nodeId, widgets, position }) => {
      const n = nodes.find((x) => x.id === nodeId)
      if (!n) throw new Error(`缺节点 ${nodeId}`)
      if (widgets) n.data.widgetValues = { ...n.data.widgetValues, ...widgets }
      if (position) n.position = { ...position }
    },
    removeNode: (nodeId) => {
      nodes = nodes.filter((n) => n.id !== nodeId)
      edges = edges.filter((e) => e.source !== nodeId && e.target !== nodeId)
    },
    setNodeEnabled: ({ nodeId, enabled }) => {
      const n = nodes.find((x) => x.id === nodeId)
      if (n) n.data.bypass = !enabled
    },
    portsOf: ({ nodeId }) => ({
      id: nodeId || null,
      type: nodes.find((n) => n.id === nodeId)?.type || 'unknown',
      outputs: [],
      inputs: [],
    }),
    connect: ({ source, target, sourceHandle, targetHandle }) => {
      const id = `g03e_${++seq}`
      edges.push({
        id,
        source,
        target,
        sourceHandle: sourceHandle || null,
        targetHandle: targetHandle || null,
        animated: false,
      })
      return id
    },
    disconnect: (edgeId) => { edges = edges.filter((e) => e.id !== edgeId) },
    run: () => ({ ok: true, status: '完成', nodeCount: nodes.length, edgeCount: edges.length }),
    save: () => ({ ok: true }),
    undo: () => {},
    redo: () => {},
  }
  return host
}

const invoke = (command: string, args?: Record<string, unknown>): any => invokeShellAutomation(command, args || {})

afterEach(() => { registerShellCanvasAutomationHost(null) })

describe('G03 自动化脚本：shell_* 命令 + 可用工作流全量复现', () => {
  it('新增 shell_graph_export 命令已入契约，参数校验与分发生效', async () => {
    expect(SHELL_AUTOMATION_VERSION).toBe(7)
    expect(SCENARIO_COMMANDS).toContain('shell_graph_export')
    expect(shellAutomationTool('shell_graph_export')).toBeTruthy()
    expect(SHELL_AUTOMATION_TOOLS.some((t) => t.name === 'shell_graph_export')).toBe(true)
    expect(checkShellAutomationArgs('shell_graph_export', { pretty: true })).toEqual([])
    expect(checkShellAutomationArgs('shell_graph_export', { pretty: 'yes' }).length).toBeGreaterThan(0)
    registerShellCanvasAutomationHost(makeHost())
    const r = await invoke('shell_graph_export', { pretty: true })
    expect(r.ok).toBe(true)
    expect(r.result.schema).toBe('aziya-shell-graph-export/v1')
    expect(r.result.version).toBe(7)
    expect(JSON.parse(r.result.json)).toEqual({ nodes: [], edges: [] })
  })

  it('planScenarioOperations 产出建图→连线→校验→运行→导出序列，全部过契约参数校验', () => {
    for (const s of enriched) {
      const ops = planScenarioOperations(s.raw)
      expect(ops.map((o) => o.command)).toEqual([
        ...s.raw.nodes.map(() => 'shell_node_add'),
        ...s.raw.edges.map(() => 'shell_edge_connect'),
        'shell_verify',
        'shell_run',
        'shell_graph_export',
      ])
      expect(scenarioPlanErrors(s.raw)).toEqual([])
    }
  })

  it('单条真实工作流经真实 shell_* 分发完成建图/连线/运行/检查/导出，导出逐字段一致并清理现场', async () => {
    registerShellCanvasAutomationHost(makeHost())
    const target = enriched.find((s) => s.id === 'a00-arraySrc-merge') || enriched[0]
    const res = await runScenario(invoke, target.raw, { id: target.id, name: target.name })
    expect(res.error, res.error || '').toBeUndefined()
    expect(res.ok).toBe(true)
    expect(res.createdIds.length).toBe(target.raw.nodes.length)
    expect(res.edgeCount).toBe(target.raw.edges.length)
    expect(res.verify.ok).toBe(true)
    expect(res.verify.nodeCount).toBe(target.raw.nodes.length)
    expect(res.verify.edgeCount).toBe(target.raw.edges.length)
    expect(res.run.ok).toBe(true)
    expect(res.exported.schema).toBe('aziya-shell-graph-export/v1')
    expect(res.diffs).toEqual([])
    const after = await invoke('shell_snapshot')
    expect(after.result.nodes.length).toBe(0)
    expect(after.result.edges.length).toBe(0)
  })

  it('manifest 全部在场可用工作流逐条通过，达 10 条目标', async () => {
    registerShellCanvasAutomationHost(makeHost())
    const report = await runUsableWorkflowScenarios(enriched, invoke)
    expect(report.total).toBe(enriched.length)
    expect(report.total).toBe(35 - missingEnvOnly)
    expect(report.passed).toBe(report.total)
    expect(report.failed).toBe(0)
    expect(report.target).toBe(G03_TARGET_WORKFLOWS)
    expect(report.targetMet).toBe(true)
    expect(report.gap).toBeNull()
    for (const r of report.results) {
      expect(r.ok, `${r.id}: ${r.error || ''}`).toBe(true)
      expect(r.diffs).toEqual([])
    }
    const after = await invoke('shell_snapshot')
    expect(after.result.nodes).toEqual([])
    expect(after.result.edges).toEqual([])
  })

  it('失败路径如实返回：宿主未挂载时不报成功', async () => {
    registerShellCanvasAutomationHost(null)
    const res = await runScenario(invoke, enriched[0].raw, { id: 'no-host' })
    expect(res.ok).toBe(false)
    expect(String(res.error)).toContain('宿主未挂载')
    expect(res.steps.some((s) => s.command === 'error' && !s.ok)).toBe(true)
  })
})
