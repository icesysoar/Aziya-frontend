/**
 * seed-package-workflows.ts — 节点包系统默认工作流播种（宪法② 2026-11-20 用户裁定）
 * ============================================================================
 * 判据与 executor-loader.ts / catalog.ts 同口径：`node-packages/<slug>/workflow.json`
 * 在场即节点包（包 = 工作流 + 节点们）。把 workflow.json 转成画布工作流文档 ——
 * 「参数形式实例化」：文档节点 = 节点ID + 类型名（node.json 的 name）+ 位置 +
 * data.widgetValues（workflow.json 里该节点 ID 的参数表）—— 节点按参数被读取生成。
 *
 * 边界（与 seed-repo-workflows 同型）：① 只补少的，盘上已有（用户保存过参数）
 * ⇒ 一个字节不动；② 源 workflow.json 一个字节不动；③ 文档带 systemDefault:true +
 * package 字段，删除闸门在 workflow-store.deleteWorkflowDoc（系统默认不可删）。
 * ============================================================================
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { PROJECT_ROOT, WORKFLOWS_ROOT } from './core-runtime-data.ts'
import { atomicWriteFile } from './core-atomic-write.ts'
import { safeFileSegment } from './core-fs-segment.ts'

export interface PackageWorkflowSeed {
  upgraded: string[]
  /** 本次真的铺下去的系统默认工作流（page key） */
  seeded: string[]
  /** 盘上已有 ⇒ 一个字节没动的 page key */
  skipped: string[]
  /** 该有而没铺成的 page key → 原因（只有失败才落） */
  errors: Record<string, string>
}

/** 仓库那份节点包根 */
function packagesRoot(): string {
  return pathMod.join(PROJECT_ROOT, 'node-packages')
}

/** workflow.json 文档 → 画布工作流文档（节点按 node.json 的类型名 + 参数实例化） */
function packageWorkflowToDoc(slug: string, wf: Record<string, any>, pkgsDir: string): Record<string, any> | null {
  if (!wf || typeof wf !== 'object' || !wf.id) return null
  const pkgDir = pathMod.join(pkgsDir, slug)
  const nodes: Record<string, unknown>[] = []
  for (const n of (Array.isArray(wf.nodes) ? wf.nodes : [])) {
    if (!n || !n.id || !n.node) continue
    // 类型名唯一真相源 = 该节点 node.json 的 name（契约装载两侧同读一个文件）
    let typeName = String(n.node)
    try {
      const jf = pathMod.join(pkgDir, 'nodes', String(n.node), 'node.json')
      const def = JSON.parse(fs.readFileSync(jf, 'utf8'))
      if (def && def.name) typeName = String(def.name)
    } catch { /* node.json 缺席/坏 ⇒ 退回 slug，画布上该节点呈现为未知型（不自造名字） */ }
    nodes.push({
      id: String(n.id),
      type: typeName,
      position: n.position && typeof n.position === 'object' ? n.position : { x: 0, y: 0 },
      data: { nodeType: typeName, widgetValues: (n.params && typeof n.params === 'object') ? n.params : {} },
    })
  }
  const edges = (Array.isArray(wf.edges) ? wf.edges : []).map((e: Record<string, any>, i: number) => ({
    id: String(e.id || `e_${i}`),
    source: e.source ?? null,
    target: e.target ?? null,
    sourceHandle: e.sourceHandle ?? null,
    targetHandle: e.targetHandle ?? null,
    type: e.type ?? 'default',
  }))
  return {
    page: String(wf.id),
    name: String(wf.name || wf.id),
    version: wf.version ?? null,
    // 系统默认旗标：删除闸门与工作流库的「不可删」展示都读这一格
    systemDefault: true,
    package: slug,
    // 出厂默认版式（用户 2026-11-20 裁定）：包内 workflow.json 若带 appLayout /
    // stashed / uiState，播种时一并落下 —— 「恢复出厂设置」恢复到的就是包里存的
    // 这一版；包没带（旧包）⇒ null，走应用态默认构造。
    appLayout: wf.appLayout ?? null,
    stashed: Array.isArray(wf.stashed) ? wf.stashed : null,
    uiState: wf.uiState ?? null,
    layoutRev: null,
    savedAt: null,
    groups: null,
    nodes,
    edges,
  }
}

/** 扫全部节点包，把缺的系统默认工作流补进 WORKFLOWS_ROOT（只补少的） */
export function seedPackageWorkflows(pkgsDir = packagesRoot(), dstDir = WORKFLOWS_ROOT): PackageWorkflowSeed {
  const out: PackageWorkflowSeed = { seeded: [], upgraded: [], skipped: [], errors: {} }
  let tops: fs.Dirent[] = []
  try {
    tops = fs.readdirSync(pkgsDir, { withFileTypes: true }).filter((e) => e.isDirectory())
  } catch {
    return out
  }
  for (const top of tops) {
    const wfFile = pathMod.join(pkgsDir, top.name, 'workflow.json')
    if (!fs.existsSync(wfFile)) continue
    let wf: Record<string, any> | null = null
    try {
      wf = JSON.parse(fs.readFileSync(wfFile, 'utf8'))
    } catch (e) {
      out.errors[top.name] = 'workflow.json 解析失败: ' + String((e as Error)?.message || e)
      continue
    }
    if (!wf || typeof wf !== 'object') {
      out.errors[top.name] = 'workflow.json 必须是对象'
      continue
    }
    const page = safeFileSegment(String(wf.id || top.name))
    const doc = packageWorkflowToDoc(top.name, wf, pkgsDir)
    if (!doc) {
      out.errors[top.name] = 'workflow.json 缺 id，无法实例化'
      continue
    }
    const target = pathMod.join(dstDir, page + '.json')
    if (fs.existsSync(target)) {
      if (top.name === 'model-monitor' && wf?.version === '1.2.0') {
        try {
          const existing = JSON.parse(fs.readFileSync(target, 'utf8'))
          let existingNodes = Array.isArray(existing.nodes) ? existing.nodes : []
          let existingEdges = Array.isArray(existing.edges) ? existing.edges : []
          const panels: Record<string, any> = { ...(existing.appLayout?.panels || {}) }
          const oldNodes = existingNodes.filter((node: { type?: string }) => node.type === '上下文监控')
          const newNodes = existingNodes.filter((node: { type?: string }) => node.type === '上下文窗口')
          const removedNodeIds = new Set<string>()
          const removedPanelIds = new Set<string>()
          let renamedOldId = ''
          if (oldNodes.length) {
            if (newNodes.length) {
              for (const node of oldNodes) removedNodeIds.add(String(node.id))
            } else {
              const keep = oldNodes[0]
              renamedOldId = String(keep.id)
              keep.type = '上下文窗口'
              if (keep.data && typeof keep.data === 'object') keep.data.nodeType = '上下文窗口'
              for (const node of oldNodes.slice(1)) removedNodeIds.add(String(node.id))
            }
          }
          if (removedNodeIds.size) {
            existingNodes = existingNodes.filter((node: { id: string }) => !removedNodeIds.has(String(node.id)))
            existingEdges = existingEdges.filter((edge: { source?: string; target?: string }) =>
              !removedNodeIds.has(String(edge.source)) && !removedNodeIds.has(String(edge.target)))
            for (const [id, panel] of Object.entries(panels)) {
              if (removedNodeIds.has(String((panel as any)?.params?.nodeId))) {
                removedPanelIds.add(id)
                delete panels[id]
              }
            }
          }
          if (renamedOldId) {
            for (const panel of Object.values(panels)) {
              if ((panel as any)?.params?.nodeId === renamedOldId) panel.title = '上下文窗口'
            }
          }
          const pruneLayout = (node: any): any => {
            if (!node || typeof node !== 'object') return null
            if (node.type === 'leaf') {
              const views = (node.data?.views || []).filter((id: string) => !removedPanelIds.has(id))
              if (!views.length) return null
              return { ...node, data: { ...node.data, views, activeView: views.includes(node.data?.activeView) ? node.data.activeView : views[0] } }
            }
            if (node.type === 'branch' && Array.isArray(node.data)) {
              const children = node.data.map(pruneLayout).filter(Boolean)
              if (!children.length) return null
              return { ...node, data: children }
            }
            return node
          }
          if (existing.appLayout?.grid?.root && removedPanelIds.size) {
            existing.appLayout.grid.root = pruneLayout(existing.appLayout.grid.root) || {
              type: 'leaf', data: { views: [], activeView: '', id: '101' },
            }
            for (const id of removedPanelIds) delete existing.appLayout.__aziyaZones?.[id]
          }
          const nodeIds = new Set(existingNodes.map((node: { id: string }) => node.id))
          const nodeTypes = new Set(existingNodes.map((node: { type: string }) => node.type))
          const edgeIds = new Set(existingEdges.map((edge: { id: string }) => edge.id))
          const addedNodes = doc.nodes.filter((node: { id: string; type: string }) => !nodeIds.has(node.id) && !nodeTypes.has(node.type))
          const addedNodeIds = new Set(addedNodes.map((node: { id: string }) => node.id))
          const addedEdges = doc.edges.filter((edge: { id: string; source: string; target: string }) =>
            !edgeIds.has(edge.id) && nodeIds.has(edge.source) && (nodeIds.has(edge.target) || addedNodeIds.has(edge.target)))
          const panelIds = new Set(Object.keys(panels))
          const panelNodeIds = new Set(Object.values(panels).map((panel: any) => panel?.params?.nodeId).filter(Boolean))
          const finalNodeIds = new Set([...nodeIds, ...addedNodeIds])
          const addedPanelIds: string[] = []
          for (const [id, panel] of Object.entries(doc.appLayout?.panels || {})) {
            const nodeId = (panel as any)?.params?.nodeId
            if (!panelIds.has(id) && finalNodeIds.has(nodeId) && !panelNodeIds.has(nodeId)) {
              panels[id] = panel
              panelIds.add(id)
              panelNodeIds.add(nodeId)
              addedPanelIds.push(id)
            }
          }
          if (removedNodeIds.size || renamedOldId || addedNodes.length || addedEdges.length || addedPanelIds.length) {
            existing.nodes = [...existingNodes, ...addedNodes]
            existing.edges = [...existingEdges, ...addedEdges]
            existing.appLayout = existing.appLayout || { grid: { root: { type: 'leaf', data: { views: [], activeView: '', id: '101' } } }, panels: {} }
            existing.appLayout.panels = panels
            if (addedPanelIds.includes('panel:n_window')) {
              const panelId = 'panel:n_window'
              const root = existing.appLayout.grid?.root
              if (root?.type === 'branch' && Array.isArray(root.data)) {
                root.data.push({ type: 'leaf', data: { views: [panelId], activeView: panelId, id: 'window-101' }, size: 900 })
              } else if (root?.type === 'leaf') {
                root.data.views = [...(root.data.views || []), panelId]
              }
            }
            existing.version = wf!.version
            atomicWriteFile(target, JSON.stringify(existing, null, 2))
            out.upgraded.push(page)
          } else {
            out.skipped.push(page)
          }
        } catch (e) {
          out.errors[page] = '升级失败: ' + String((e as Error)?.message || e)
        }
      } else {
        out.skipped.push(page)
      }
      continue
    }
    try {
      fs.mkdirSync(dstDir, { recursive: true })
      atomicWriteFile(target, JSON.stringify(doc, null, 2))
      out.seeded.push(page)
    } catch (e) {
      out.errors[page] = String((e as Error)?.message || e)
    }
  }
  return out
}
