// @vitest-environment node
/**
 * G02 old-scene migration: copy 3 real workflows into legacy version stamps
 * (0.4 / 1 / 1.5), migrate forward, and prove field-wise equality before vs after.
 * No appearance or edge wiring changes allowed.
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { loadUsableWorkflowScenes, buildEnrichedScene } from './scene-roundtrip-g01.ts'
import { isEnvironmentOnlyFixturePath, resolveFixturePath } from './test-env-fixtures.ts'
import {
  SCENE_MIGRATION_SCHEMA,
  CURRENT_WORKFLOW_VERSION,
  LEGACY_VERSIONS,
  downgradeSceneDoc,
  migrateSceneDoc,
  migrateAndVerify,
  futureVersionError,
} from './scene-migration-g02.ts'

const ROOT = path.join(__dirname, '..')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'aziya-baseline-manifest.json'), 'utf8'))
const readRel = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8')
const scenes = loadUsableWorkflowScenes(MANIFEST, readRel)
const enriched = scenes.map((s) => ({ ...s, raw: buildEnrichedScene(s.raw) }))
const missingEnvOnly = MANIFEST.workflows.filter(
  (w: any) => w.usable && !w.wip && isEnvironmentOnlyFixturePath(w.path) && !fs.existsSync(resolveFixturePath(w.path)),
).length

describe('G02 旧场景迁移：3 个真实旧版本复制自可用工作流，迁移前后结果一致', () => {
  it('固定三档旧版本 0.4/1/1.5，目标版本 2；样本来自 manifest usable&&!wip', () => {
    expect([...LEGACY_VERSIONS]).toEqual([0.4, 1, 1.5])
    expect(CURRENT_WORKFLOW_VERSION).toBe(2)
    expect(scenes.length).toBe(35 - missingEnvOnly)
    expect(enriched.every((s: any) => s.wip === false)).toBe(true)
  })

  it('3 个旧版本各取 1 条真实工作流：降级确实产生旧字段，迁移后逐字段一致', () => {
    const PICKED_IDS = [
      'package-workflow:node-packages/example-node/workflows/my-hello.json',
      'package-workflow:node-packages/pure-fn/workflows/date-format.json',
      'package-workflow:node-packages/sub-array-filter/workflows/array-filter.json',
    ]
    const picked = enriched.filter((s: any) => PICKED_IDS.includes(s.id))
    expect(picked.map((s: any) => s.id)).toEqual(
      PICKED_IDS.filter((id) => {
        const rel = id.slice('package-workflow:'.length)
        return !isEnvironmentOnlyFixturePath(rel) || fs.existsSync(resolveFixturePath(rel))
      }),
    )
    for (let i = 0; i < LEGACY_VERSIONS.length; i++) {
      const v = LEGACY_VERSIONS[i]
      const s = picked[i % picked.length]
      const r = migrateAndVerify(s.raw, v)
      expect(r.legacy.version, `旧版本戳 ${v}`).toBe(v)
      expect(JSON.stringify(r.legacy), `旧文档应不同于改前场景 (${v})`).not.toBe(JSON.stringify(s.raw))
      expect(r.migrated.fromVersion).toBe(v)
      expect(r.migrated.toVersion).toBe(2)
      expect(r.migrated.doc.schema).toBe(SCENE_MIGRATION_SCHEMA)
      expect(r.diffs, `${s.id}@v${v} 迁移差异: ${r.diffs.join(' ; ')}`).toEqual([])
    }
    // version-specific legacy field evidence
    const v04 = migrateAndVerify(picked[0].raw, 0.4)
    expect(v04.legacy.meta.version).toBe('0.4')
    expect(v04.legacy.nodes[0].data.params).toBeDefined()
    expect(v04.legacy.nodes[0].data.widgetValues).toBeUndefined()
    expect(v04.migrated.changes.join('|')).toContain('data.params → data.widgetValues')
    const v1 = migrateAndVerify(picked[1].raw, 1)
    expect(v1.legacy.ui).toBeDefined()
    expect(v1.legacy.uiState).toBeUndefined()
    expect(v1.migrated.changes.join('|')).toContain('ui → uiState')
    const v15 = migrateAndVerify(enriched[Math.min(4, enriched.length - 1)].raw, 1.5)
    expect(v15.legacy.uiState.zoom).toBe(1.6)
    expect(v15.legacy.uiState.pan).toEqual({ x: -120, y: 45 })
    expect(v15.migrated.changes.join('|')).toContain('uiState.zoom/pan → uiState.viewport')
  })

  it('全部在场可用工作流 × 3 档旧版本迁移逐字段一致', () => {
    let count = 0
    for (const s of enriched) {
      for (const v of LEGACY_VERSIONS) {
        const r = migrateAndVerify(s.raw, v)
        expect(r.diffs, `${s.id}@v${v}: ${r.diffs.join(' ; ')}`).toEqual([])
        count++
      }
    }
    expect(count).toBe((35 - missingEnvOnly) * LEGACY_VERSIONS.length)
  })

  it('迁移不改外观与连线：节点类型/位置/折叠/尺寸/旗标/参数、边端点/handle 全量不变', () => {
    for (const s of enriched.slice(0, 4)) {
      for (const v of LEGACY_VERSIONS) {
        const r = migrateAndVerify(s.raw, v)
        expect(r.migrated.doc.nodes.length).toBe(s.raw.nodes.length)
        expect(r.migrated.doc.edges.length).toBe(s.raw.edges.length)
        for (let i = 0; i < s.raw.nodes.length; i++) {
          const a = s.raw.nodes[i]
          const b = r.migrated.doc.nodes[i]
          expect(b.id).toBe(a.id)
          expect(b.type).toBe(a.type)
          expect(b.position).toEqual(a.position)
          expect(b.data.title).toBe(a.data.title)
          expect(b.data.collapsed).toBe(a.data.collapsed)
          expect(b.data.width).toBe(a.data.width)
          expect(b.data.height).toBe(a.data.height)
          expect(b.data.color ?? null).toBe(a.data.color ?? null)
          expect(b.data.bypass).toBe(a.data.bypass)
          expect(b.data.muted).toBe(a.data.muted)
          expect(b.data.display).toBe(a.data.display)
          expect(b.data.widgetValues).toEqual(a.data.widgetValues)
        }
        for (let i = 0; i < s.raw.edges.length; i++) {
          const a = s.raw.edges[i]
          const b = r.migrated.doc.edges[i]
          expect(b.id).toBe(a.id)
          expect(b.source).toBe(a.source)
          expect(b.target).toBe(a.target)
          expect(b.sourceHandle ?? null).toBe(a.sourceHandle ?? null)
          expect(b.targetHandle ?? null).toBe(a.targetHandle ?? null)
        }
      }
    }
  })

  it('迁移幂等：二次迁移结果深等于一次；未来版本拒绝降级', () => {
    const first = migrateSceneDoc(downgradeSceneDoc(enriched[0].raw, 0.4))
    const second = migrateSceneDoc(first.doc)
    expect(second.doc).toEqual(first.doc)
    expect(second.changes.length).toBe(0)
    expect(futureVersionError(3)).toContain('高于当前支持版本')
    expect(futureVersionError(-1)).toContain('非法工作流版本')
    expect(() => downgradeSceneDoc(enriched[0].raw, 9 as any)).toThrow('不支持的旧版本')
  })

  it('服务票 06：老聊天工作流打开即升级参数键并标记写回，二次打开变更数=0', () => {
    const legacy = {
      version: 1,
      nodes: [{
        id: 'c1', type: 'wb.conversation-content', position: { x: 0, y: 0 },
        data: { title: '对话内容', widgetValues: { emptyText: '旧欢迎语', composerPlaceholder: '旧占位', sendLabel: '发送', unrelated: 'keep' } },
      }],
      edges: [],
    }
    const once = migrateSceneDoc(legacy)
    expect(once.writeBack).toBe(true)
    expect(once.changes.join('|')).toContain('聊天参数键 emptyText → empty_text')
    expect(once.doc.nodes[0].data.widgetValues).toEqual({ empty_text: '旧欢迎语', placeholder: '旧占位', send_label: '发送', unrelated: 'keep' })
    expect(JSON.stringify(legacy)).not.toContain('empty_text')
    const twice = migrateSceneDoc(once.doc)
    expect(twice.changes.length).toBe(0)
    expect(twice.writeBack).toBe(false)
    expect(twice.doc).toEqual(once.doc)
  })

  it('注释随迁移保留：旧场景迁移不改写注释对象，gap-f02-comment-node 已收口移除', () => {
    const gaps = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'aziya-baseline-gaps.json'), 'utf8'))
    expect(gaps.gaps.some((g: any) => g.id === 'gap-f02-comment-node')).toBe(false)
    for (const s of enriched) {
      const r = migrateAndVerify(s.raw, 1)
      expect(r.migrated.doc.comments).toEqual(s.raw.comments ?? [])
      expect(r.restored.comments).toEqual(s.raw.comments ?? [])
    }
  })
})
