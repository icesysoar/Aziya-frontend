// G02 old-scene migration: pure data, zero Vue.
// Keep node appearance and edge wiring untouched; migrate only version stamps and
// legacy field aliases, then reuse G01's real serializer/deserializer for the result check.
import { normalizeWorkflowGroups } from './node-groups.ts'
import { normalizeWorkflowComments } from './node-comments.ts'
import { sanitizeCanvasViewport } from './layout-keep-f03.ts'
import { roundTripScene, sceneFieldDiffs, type RawScene } from './scene-roundtrip-g01.ts'
import { migrateChatWidgetValues } from './chat-migration.ts'

export const SCENE_MIGRATION_SCHEMA = 'aziya-scene-migration/v1'
export const CURRENT_WORKFLOW_VERSION = 2
// 0.4 = core-converter legacy blueprint, 1 = wf-workflow-io / package workflows,
// 1.5 = transitional vue-flow doc with split zoom/pan before uiState.viewport.
export const LEGACY_VERSIONS = [0.4, 1, 1.5] as const
export type LegacyVersion = (typeof LEGACY_VERSIONS)[number]

export interface MigrationResult {
  doc: any
  fromVersion: number
  toVersion: number
  changes: string[]
  nodes: number
  edges: number
  /** 本次迁移产生了变更，调用方据此把升级后的文档写回（二次打开为 false） */
  writeBack: boolean
}

function clone(v: any): any {
  return JSON.parse(JSON.stringify(v))
}

/** Build a genuine legacy doc from a current scene: stamp version + rename layout/param fields. */
export function downgradeSceneDoc(scene: RawScene, version: LegacyVersion): any {
  if (!(LEGACY_VERSIONS as readonly number[]).includes(version)) {
    throw new Error(`不支持的旧版本: ${version}（可用: ${LEGACY_VERSIONS.join(', ')}）`)
  }
  const doc: any = clone(scene)
  doc.version = version
  doc.name = doc.name || '迁移场景'
  const vp = doc.viewport ?? doc.uiState?.viewport ?? null
  delete doc.viewport

  if (version === 0.4) {
    // LiteGraph era: node parameters lived under data.params
    for (const n of doc.nodes || []) {
      if (n?.data && 'widgetValues' in n.data) {
        n.data.params = n.data.widgetValues
        delete n.data.widgetValues
      }
    }
    doc.meta = { version: '0.4', last_node_id: (doc.nodes || []).length, last_link_id: (doc.edges || []).length }
    doc.ui = { ...(doc.uiState || {}) }
    if (vp) doc.ui.viewport = clone(vp)
    delete doc.uiState
  } else if (version === 1) {
    // package workflow v1: version stamp + legacy ui key
    doc.ui = { ...(doc.uiState || {}) }
    if (vp) doc.ui.viewport = clone(vp)
    delete doc.uiState
  } else {
    // 1.5: uiState present but zoom/pan stored separately
    if (vp) {
      doc.uiState = { ...(doc.uiState || {}), zoom: vp.zoom, pan: { x: vp.x, y: vp.y } }
    }
    for (const e of doc.edges || []) delete e.animated
  }
  return doc
}

/**
 * Forward-migrate a legacy doc to the current v2 schema.
 * Invariants: node id/type/position/appearance/flags/widget values and edge
 * endpoints/handles are never rewritten; only version + legacy aliases change.
 */
export function migrateSceneDoc(raw: any): MigrationResult {
  if (!raw || typeof raw !== 'object') throw new Error('迁移输入不是对象')
  const v = Number(raw.version)
  if (!Number.isFinite(v) || v < 0) throw new Error(`非法工作流版本: ${raw.version}`)
  if (v > CURRENT_WORKFLOW_VERSION) {
    throw new Error(`工作流版本 ${v} 高于当前支持版本 ${CURRENT_WORKFLOW_VERSION}，拒绝降级迁移`)
  }
  const doc = clone(raw)
  const changes: string[] = []

  if (v !== CURRENT_WORKFLOW_VERSION) {
    changes.push(`version ${v} → ${CURRENT_WORKFLOW_VERSION}`)
    doc.version = CURRENT_WORKFLOW_VERSION
  }
  doc.schema = SCENE_MIGRATION_SCHEMA

  if (doc.ui && typeof doc.ui === 'object' && (!doc.uiState || typeof doc.uiState !== 'object')) {
    doc.uiState = clone(doc.ui)
    delete doc.ui
    changes.push('ui → uiState')
  }
  if (doc.meta && typeof doc.meta === 'object') {
    delete doc.meta
    changes.push('移除 LiteGraph meta')
  }

  const nodes = Array.isArray(doc.nodes) ? doc.nodes : []
  let paramMigrated = 0
  for (const n of nodes) {
    const d = n?.data
    if (d && 'params' in d) {
      if (!('widgetValues' in d)) d.widgetValues = d.params
      delete d.params
      paramMigrated++
    }
  }
  if (paramMigrated) changes.push(`data.params → data.widgetValues (${paramMigrated} 节点)`)

  const edges = Array.isArray(doc.edges) ? doc.edges : []
  let edgeDefaulted = 0
  for (const e of edges) {
    if (!('animated' in e)) { e.animated = false; edgeDefaulted++ }
  }
  if (edgeDefaulted) changes.push(`补齐 edges[].animated=false (${edgeDefaulted} 条)`)

  const ui = doc.uiState && typeof doc.uiState === 'object' ? doc.uiState : {}
  let vp: any = doc.viewport ?? ui.viewport ?? null
  if (!vp && ('zoom' in ui || 'pan' in ui)) {
    const pan = ui.pan && typeof ui.pan === 'object' ? ui.pan : {}
    vp = { x: Number(pan.x) || 0, y: Number(pan.y) || 0, zoom: Number(ui.zoom) || 1 }
    delete ui.zoom
    delete ui.pan
    changes.push('uiState.zoom/pan → uiState.viewport')
  }
  delete doc.viewport
  ui.viewport = sanitizeCanvasViewport(vp)
  if (!('mode' in ui)) ui.mode = 'use'
  if (!('subState' in ui)) ui.subState = null
  doc.uiState = ui
  doc.groups = normalizeWorkflowGroups(doc.groups)
  // C3 注释对象：旧文档没有 comments 字段 → 归一为空表；有则只做形状归一，不改写内容
  doc.comments = normalizeWorkflowComments(doc.comments)

  // 服务票 06：老聊天节点参数键随场景打开自动升级；changes 即写回凭据，二次打开为空
  const chat = migrateChatWidgetValues(doc)
  if (chat.changed) changes.push(...chat.changes.map((c) => `聊天参数键 ${c}`))

  return {
    doc: chat.scene,
    fromVersion: v,
    toVersion: CURRENT_WORKFLOW_VERSION,
    changes,
    nodes: nodes.length,
    edges: edges.length,
    writeBack: changes.length > 0,
  }
}

/** Full migration chain: real scene → legacy doc → migrate → serialize/JSON/deserialize → field diff. */
export function migrateAndVerify(scene: RawScene, version: LegacyVersion) {
  const legacy = downgradeSceneDoc(scene, version)
  const migrated = migrateSceneDoc(legacy)
  const rt = roundTripScene({
    name: migrated.doc.name,
    nodes: migrated.doc.nodes,
    edges: migrated.doc.edges,
    groups: migrated.doc.groups,
    comments: migrated.doc.comments,
    viewport: migrated.doc.uiState?.viewport,
  })
  return {
    version,
    legacy,
    migrated,
    restored: rt.restored,
    diffs: sceneFieldDiffs(scene, rt.restored),
  }
}

export function futureVersionError(version: number): string {
  try {
    migrateSceneDoc({ version, nodes: [], edges: [] })
    return ''
  } catch (e: any) {
    return String(e?.message || e)
  }
}
