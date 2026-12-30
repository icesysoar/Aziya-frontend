// @vitest-environment node
/**
 * G01 场景保存恢复：manifest 全部可用工作流 + A00 证据图，保存→读回后
 * 节点/连线/参数/折叠/缩放/分组逐字段一致；注释缺口如实登记（T12 后可用工作流 35 条达标）。
 * 走真实 serializeNodes → JSON → deserializeVueFlowWorkflow 链路，不另造序列化。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { exportWorkflow, importWorkflow } from './wf-workflow-io.ts'
import {
  G01_TARGET_WORKFLOWS,
  G01_COMMENT_ROUNDTRIP,
  SCENE_ROUNDTRIP_SCHEMA,
  loadUsableWorkflowScenes,
  buildEnrichedScene,
  roundTripScene,
  sceneFieldDiffs,
} from './scene-roundtrip-g01.ts'
import { isEnvironmentOnlyFixturePath, resolveFixturePath } from './test-env-fixtures.ts'

const ROOT = path.join(__dirname, '..')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'aziya-baseline-manifest.json'), 'utf8'))
const GAPS = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'aziya-baseline-gaps.json'), 'utf8'))
const readRel = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8')

const scenes = loadUsableWorkflowScenes(MANIFEST, readRel)
const missingEnvOnly = MANIFEST.workflows.filter(
  (w: any) => w.usable && !w.wip && isEnvironmentOnlyFixturePath(w.path) && !fs.existsSync(resolveFixturePath(w.path)),
).length

describe('G01 场景保存恢复：可用工作流 + A00 证据图 往返一致', () => {
  it('样本：manifest 在场可用工作流全部载入（包工作流 + 4 A00 基线图），含 A00 证据图 ArraySrc→合并', () => {
    expect(scenes.length).toBe(MANIFEST.workflows.filter((w: any) => w.usable && !w.wip).length - missingEnvOnly)
    expect(scenes.length).toBe(35 - missingEnvOnly)
    expect(scenes.filter((s: any) => s.source === 'package-workflow').length).toBe(31 - missingEnvOnly)
    expect(scenes.filter((s: any) => s.source === 'a00-baseline').length).toBe(4)
    for (const s of scenes) {
      expect(s.wip, `${s.id} 不应是 WIP`).toBe(false)
      expect(s.raw.nodes.length, `${s.id} 至少 1 节点`).toBeGreaterThanOrEqual(1)
    }
    const a00: any = scenes.find((s: any) => s.id === 'a00-arraySrc-merge')
    if (!a00) throw new Error('缺 A00 证据图 a00-arraySrc-merge')
    expect(a00.raw.nodes.map((n: any) => n.type)).toEqual(['ArraySrc', '合并'])
    expect(a00.raw.nodes[0].data.widgetValues.value).toBe('1,2,3')
    expect(a00.raw.edges.length).toBe(1)
    expect(a00.raw.edges[0].sourceHandle).toBe('OUTPUT')
    expect(a00.raw.edges[0].targetHandle).toBe('IN')
  })

  it('每条可用工作流原始场景保存→读回：节点 id/类型/坐标/参数/连线逐字段一致', () => {
    for (const s of scenes) {
      const r = roundTripScene(s.raw)
      expect(r.doc.schema, `${s.id} schema`).toBe(SCENE_ROUNDTRIP_SCHEMA)
      const parsed = JSON.parse(r.savedJson)
      expect(parsed.nodes.length, `${s.id} 落盘节点数`).toBe(s.raw.nodes.length)
      expect(parsed.edges.length, `${s.id} 落盘连线数`).toBe(s.raw.edges.length)
      const diffs = sceneFieldDiffs(s.raw, r.restored)
      expect(diffs, `${s.id} 往返差异: ${diffs.join(' ; ')}`).toEqual([])
      expect(r.restored.viewport, `${s.id} 原始文档无视口应为 null`).toBeNull()
      expect(r.restored.groups, `${s.id} 原始文档无分组应为空表`).toEqual([])
    }
  })

  it('每条叠加折叠/自定义尺寸/缩放视口/分组/绕过静音出口后往返一致', () => {
    for (const s of scenes) {
      const enriched = buildEnrichedScene(s.raw)
      const r = roundTripScene(enriched)
      const diffs = sceneFieldDiffs(enriched, r.restored)
      expect(diffs, `${s.id} 布局态往返差异: ${diffs.join(' ; ')}`).toEqual([])
      const first = r.restored.nodes[0]
      expect(first.data.collapsed, `${s.id} 折叠态`).toBe(true)
      expect(first.data.width, `${s.id} 自定义宽`).toBe(260)
      expect(first.data.height, `${s.id} 自定义高`).toBe(140)
      expect(first.data.sized, `${s.id} sized 标记`).toBe(true)
      expect(first.data.bypass, `${s.id} 绕过标志`).toBe(true)
      expect(first.data.widgetValues, `${s.id} 参数`).toEqual(enriched.nodes[0].data.widgetValues)
      expect(r.restored.viewport, `${s.id} 视口`).toEqual({ x: -120, y: 45, zoom: 1.6 })
      expect(r.restored.groups.length, `${s.id} 分组`).toBe(1)
      expect(r.restored.groups[0].id).toBe('g01_scene')
      expect(r.restored.groups[0].collapsed, `${s.id} 分组折叠`).toBe(true)
      expect(r.restored.comments.length, `${s.id} 注释`).toBe(1)
      expect(r.restored.comments[0].text).toBe('G01 场景注释')
    }
  })

  it('缩放视口越界夹到画布范围 [0.2, 2.5]：5 → 2.5，0.05 → 0.2', () => {
    const hi = roundTripScene({ ...buildEnrichedScene(scenes[0].raw), viewport: { x: 10, y: 20, zoom: 5 } })
    expect(hi.restored.viewport).toEqual({ x: 10, y: 20, zoom: 2.5 })
    const lo = roundTripScene({ ...buildEnrichedScene(scenes[0].raw), viewport: { x: 10, y: 20, zoom: 0.05 } })
    expect(lo.restored.viewport).toEqual({ x: 10, y: 20, zoom: 0.2 })
    const bad = roundTripScene({ ...buildEnrichedScene(scenes[0].raw), viewport: { x: 1, y: 2, zoom: -1 } })
    expect(bad.restored.viewport).toBeNull()
  })

  it('exportWorkflow → importWorkflow 往返（layoutCases layout-export-roundtrip）节点/连线/layout 不丢', () => {
    for (const s of scenes) {
      const layout = [{ id: 'panel-chat', x: 0, y: 0, width: 640, height: 360 }]
      const text = exportWorkflow(s.raw.nodes, s.raw.edges, layout)
      const res = importWorkflow(text)
      expect(res.ok, `${s.id} 导入失败: ${res.error}`).toBe(true)
      expect(res.nodes, `${s.id} 节点数`).toEqual(s.raw.nodes)
      expect(res.edges, `${s.id} 连线`).toEqual(s.raw.edges)
      expect(res.layout, `${s.id} layout`).toEqual(layout)
    }
  })

  it('差异检出：位置/折叠/参数/连线/缩放任一被改都能指名，diff 不是恒空', () => {
    const sc = buildEnrichedScene(scenes[0].raw)
    const r = roundTripScene(sc)
    expect(sceneFieldDiffs(sc, r.restored)).toEqual([])
    const moved = JSON.parse(JSON.stringify(r.restored))
    moved.nodes[0].position.x += 5
    expect(sceneFieldDiffs(sc, moved).join('|')).toContain('位置')
    const folded = JSON.parse(JSON.stringify(r.restored))
    folded.nodes[0].data.collapsed = false
    expect(sceneFieldDiffs(sc, folded).join('|')).toContain('折叠')
    const param = JSON.parse(JSON.stringify(r.restored))
    const k = Object.keys(param.nodes[0].data.widgetValues)[0]
    if (k) {
      param.nodes[0].data.widgetValues[k] = '__changed__'
      expect(sceneFieldDiffs(sc, param).join('|')).toContain('参数')
    } else {
      param.nodes[0].data.widgetValues = { injected: '1' }
      expect(sceneFieldDiffs(sc, param).join('|')).toContain('参数')
    }
    const zoomed = JSON.parse(JSON.stringify(r.restored))
    zoomed.viewport.zoom = 0.5
    expect(sceneFieldDiffs(sc, zoomed).join('|')).toContain('缩放')
    const edgeTampered = JSON.parse(JSON.stringify(r.restored))
    if (edgeTampered.edges.length) edgeTampered.edges[0].targetHandle = 'TAMPERED'
    else edgeTampered.edges.push({ id: 'x', source: 'a', target: 'b', sourceHandle: null, targetHandle: null, animated: false })
    expect(sceneFieldDiffs(sc, edgeTampered).join('|')).toContain('连线')
    const commentTampered = JSON.parse(JSON.stringify(r.restored))
    commentTampered.comments[0].text = '被改过的注释'
    expect(sceneFieldDiffs(sc, commentTampered).join('|')).toContain('注释')
    const commentMoved = JSON.parse(JSON.stringify(r.restored))
    commentMoved.comments[0].x += 12
    expect(sceneFieldDiffs(sc, commentMoved).join('|')).toContain('注释')
    const nodeGone = JSON.parse(JSON.stringify(r.restored))
    nodeGone.nodes.pop()
    expect(sceneFieldDiffs(sc, nodeGone).join('|')).toContain('丢失')
  })

  it('注释：对象随场景往返一致，缺口 gap-f02-comment-node 已收口移除', () => {
    expect(G01_COMMENT_ROUNDTRIP.supported).toBe(true)
    const g = GAPS.gaps.find((x: any) => x.id === 'gap-f02-comment-node')
    expect(g, 'C3 落地后不应再留 gap-f02-comment-node').toBeUndefined()
    const sc = buildEnrichedScene(scenes[0].raw)
    expect(Array.isArray(sc.comments) ? sc.comments.length : 0).toBe(1)
    const r = roundTripScene(sc)
    expect(r.restored.comments).toEqual(sc.comments)
  })

  it('目标 30 条：可用工作流已达 35 条（≥30），gap-g01-target-workflows 已闭环移除', () => {
    expect(G01_TARGET_WORKFLOWS).toBe(30)
    expect(scenes.length).toBeGreaterThanOrEqual(G01_TARGET_WORKFLOWS)
    const g = GAPS.gaps.find((x: any) => x.id === 'gap-g01-target-workflows')
    expect(g, 'T12 扩量后可用工作流 35 条，不应再留 gap-g01-target-workflows').toBeUndefined()
  })
})
