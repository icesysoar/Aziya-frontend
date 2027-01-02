/**
 * pkg-migration-engine.test.ts —— S13 单票：自动迁移编排引擎守门。
 *
 * ① 真实 node-packages：S5 实扫 36 个 v2 目录；按明确口径排除 gitignore 本地样包
 *    example-node 与基线后新增包 agent，得到 34 条基线迁移计划（输出 SCANNED / PLAN_COUNT / 排除说明）；
 * ② 全链路 S5 扫描 → S10 映射 → S11 载体转换 → S7 DOP 接入，逐包产出合法 aziya.geo.v1 载体与 DOP 帧；
 * ③ dry-run 默认开、不写盘、旧包与迁移产物并存可回滚；显式拒绝非 dry-run；
 * ④ 合成夹具：可配置排除口径、缺项/重复/非法入参判红；
 * ⑤ 求值期零写盘 / 零联网 / 零定时 / 零随机：文件快照逐字节不变。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type AuthorManifestInput } from './author-metadata-schema.ts'
import { DOP_SOLVER_VERSION } from './core-dop-solver.ts'
import { isDataCarrier, readAttribute } from './core-data-carrier.ts'
import { PARTICLE_EVENT_KINDS, PARTICLE_WORKFLOWS, type ParticleEventKind } from './core-particle-schema.ts'
import { POINT_REQUIRED_ATTRIBUTES } from './pkg-migration-map.ts'
import {
  BASELINE_EXCLUSIONS,
  runAutoMigration,
  type AutoMigrationOptions,
} from './pkg-migration-engine.ts'
import { hasLocalSampleNode } from './test-env-fixtures.ts'

const PACKAGE_ROOT = path.resolve(process.cwd(), 'node-packages')
const SKIP = new Set(['node_modules', '.scratch', '.tmp', 'out', 'dist'])
const tempDirs: string[] = []
afterEach(() => { for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

const flow = (source: string, target: string, kind: ParticleEventKind) => ({ source, target, kind })
const req = (id: string, text: string) => ({ id, text })

/** 六个工作流作者极简清单（与 S10/S11 同源，不复制规则） */
const AUTHOR_MANIFESTS: readonly AuthorManifestInput[] = [
  {
    workflow: 'dsh',
    requirements: [req('dsh.r1', '会话流转为粒子')],
    dataFlow: [
      flow('type', 'kind', 'message'), flow('sessionId', 'name', 'session'),
      flow('content', 'payload', 'message'), flow('ts', 'ts', 'message'),
    ],
    appearance: 'dsh',
  },
  {
    workflow: 'chat',
    requirements: [req('chat.r1', '输入栏提示词归集')],
    dataFlow: [flow('kind', 'kind', 'input'), flow('prompt', 'name', 'input'), flow('text', 'payload', 'input')],
    appearance: null,
  },
  {
    workflow: 'evox',
    requirements: [req('evox.r1', '工具调用与状态进轨迹')],
    dataFlow: [
      flow('event', 'kind', 'tool'), flow('toolName', 'name', 'tool'),
      flow('status', 'payload', 'tool'), flow('ts', 'ts', 'tool'),
    ],
    appearance: 'evox',
  },
  {
    workflow: 'workbuddy',
    requirements: [req('wb.r1', '四板块业务数据透传')],
    dataFlow: [
      flow('eventType', 'kind', 'tool'), flow('tool_calls[0].name', 'name', 'tool'),
      flow('tool_calls', 'payload', 'tool'), flow('ts', 'ts', 'tool'),
    ],
    appearance: 'workbuddy',
  },
  {
    workflow: 'trae',
    requirements: [req('trae.r1', 'IDE 面板收编进壳')],
    dataFlow: [
      flow('kind', 'kind', 'message'), flow('activeSession', 'name', 'session'),
      flow('content', 'payload', 'message'),
    ],
    appearance: 'trae',
  },
  {
    workflow: 'orca',
    requirements: [req('orca.r1', '文件动作进上下文')],
    dataFlow: [flow('type', 'kind', 'file'), flow('path', 'name', 'file'), flow('action', 'payload', 'file')],
    appearance: null,
  },
]

/** 与被测实现独立的实时 v2 目录统计 */
function liveV2Ids(root: string): string[] {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('_') && !SKIP.has(e.name))
    .filter((e) => {
      const f = path.join(root, e.name, 'package.json')
      if (!existsSync(f)) return false
      try { return JSON.parse(readFileSync(f, 'utf8')).specVersion === 2 } catch { return false }
    })
    .map((e) => e.name)
    .sort()
}

function fileSnapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name)
      const rel = path.relative(root, full).split(path.sep).join('/')
      if (e.isDirectory()) walk(full)
      else if (e.isFile()) {
        const s = readFileSync(full)
        out[rel] = `${s.length}:${s.toString('base64').slice(0, 64)}`
      }
    }
  }
  walk(root)
  return out
}

function fixture(): { root: string; artifactRoot: string } {
  const base = mkdtempSync(path.join(tmpdir(), 'pkg-engine-'))
  tempDirs.push(base)
  const root = path.join(base, 'node-packages')
  for (const id of ['alpha', 'beta', 'example-node']) {
    const pkg = path.join(root, id)
    mkdirSync(path.join(pkg, 'workflows'), { recursive: true })
    writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({
      specVersion: 2, id, name: id, version: '1.0.0',
      entry: 'index.mjs', types: [`${id}.run`], workflows: [`workflows/${id}.json`], permissions: [],
    }))
    writeFileSync(path.join(pkg, 'index.mjs'), `export const x = '${id}'\n`)
    writeFileSync(path.join(pkg, 'workflows', `${id}.json`), JSON.stringify({
      page: `${id}-main`, nodes: [{ id: 'n1', type: `${id}.run` }], edges: [],
    }))
  }
  const legacy = path.join(root, 'legacy-one')
  mkdirSync(legacy, { recursive: true })
  writeFileSync(path.join(legacy, 'package.json'), JSON.stringify({ specVersion: 1, id: 'legacy-one' }))
  return { root, artifactRoot: path.join(base, '.migration-artifacts') }
}

describe('S13 runAutoMigration：S5→S10→S11→S7 自动迁移编排（dry-run）', () => {
  it('1. 真实 node-packages：SCANNED=37、PLAN_COUNT=34，排除口径明确且如实输出', () => {
    const live = liveV2Ids(PACKAGE_ROOT)
    const before = fileSnapshot(PACKAGE_ROOT)
    const result = runAutoMigration({ root: PACKAGE_ROOT, manifests: AUTHOR_MANIFESTS })
    const after = fileSnapshot(PACKAGE_ROOT)

    console.log(`SCANNED=${result.scanned}`)
    console.log(`PLAN_COUNT=${result.planCount}`)
    console.log(`EXCLUDED=${result.excluded.map((e) => `${e.id}: ${e.reason} (${e.evidence})`).join(' | ')}`)

    const hasSample = hasLocalSampleNode()
    expect(result.scanned).toBe(live.length)
    expect(result.scanned).toBe(hasSample ? 37 : 36)
    expect(result.scannedIds).toEqual(live)
    expect(BASELINE_EXCLUSIONS.map((e) => e.id).sort()).toEqual(['agent', 'core-appearance-control', 'example-node'])
    expect(result.excluded.map((e) => e.id).sort()).toEqual(hasSample ? ['agent', 'core-appearance-control', 'example-node'] : ['agent', 'core-appearance-control'])
    expect(result.excludedAbsent.map((e) => e.id)).toEqual(hasSample ? [] : ['example-node'])
    expect(result.excluded.every((e) => e.reason.length > 0 && e.evidence.length > 0)).toBe(true)
    expect(result.planCount).toBe(34)
    expect(result.plans.map((p) => p.id).sort()).toEqual(
      live.filter((id) => !result.excludedIds.includes(id)).sort(),
    )
    expect(result.dryRun).toBe(true)
    expect(result.written).toBe(false)
    expect(result.plans.every((p) => p.dryRun === true && p.written === false)).toBe(true)
    expect(after).toEqual(before)
  })

  it('2. S5→S10→S11→S7 全链路：每条计划都有合法 aziya.geo.v1 载体与 DOP 帧', () => {
    const result = runAutoMigration({ root: PACKAGE_ROOT, manifests: AUTHOR_MANIFESTS })
    expect(result.fieldMap.schema).toBe('aziya.geo.v1')
    expect(result.fieldMap.workflowOrder).toEqual([...PARTICLE_WORKFLOWS])
    expect(isDataCarrier(result.carrier)).toBe(true)
    expect(isDataCarrier(result.dopFrame)).toBe(true)
    expect(readAttribute(result.dopFrame, 'detail', 0, 'dop.version').value).toBe(DOP_SOLVER_VERSION)
    expect(result.dopFrames.length).toBe(1)
    expect(result.dopFrames[0]).toEqual(result.dopFrame)

    for (const plan of result.plans) {
      expect(plan.fieldMapSchema).toBe('aziya.geo.v1')
      expect(plan.workflows.length).toBeGreaterThan(0)
      expect(plan.mappedWorkflows.length).toBeGreaterThan(0)
      for (const wf of plan.mappedWorkflows) expect(PARTICLE_WORKFLOWS).toContain(wf)
      expect(plan.privateDataPaths).toContain(`package-data/${plan.id}/`)
      expect(isDataCarrier(plan.carrier)).toBe(true)
      expect(isDataCarrier(plan.dopFrame)).toBe(true)
      expect(plan.sampleCount).toBeGreaterThan(0)
      const points = Object.keys(plan.carrier.levels.point ?? {}).length
      expect(points).toBe(plan.sampleCount)
      expect(points).toBeGreaterThan(0)
      for (const key of Object.keys(plan.carrier.levels.point ?? {})) {
        const rec = plan.carrier.levels.point![Number(key)]!
        for (const attr of POINT_REQUIRED_ATTRIBUTES) {
          expect(Object.prototype.hasOwnProperty.call(rec, attr), `${plan.id}:${attr}`).toBe(true)
        }
        expect(PARTICLE_WORKFLOWS).toContain(rec.workflow)
        expect(PARTICLE_EVENT_KINDS).toContain(rec.kind)
      }
      expect(readAttribute(plan.dopFrame, 'detail', 0, 'dop.version').value).toBe(DOP_SOLVER_VERSION)
      expect(readAttribute(plan.dopFrame, 'detail', 0, 'count').value).toBe(points)
      expect(readAttribute(plan.dopFrame, 'detail', 0, 'dop.step').value).toBe(0)
    }
  })

  it('3. 旧包与迁移产物并存可回滚：路径隔离、无写盘、显式拒绝非 dry-run', () => {
    const root = fileSnapshot(PACKAGE_ROOT)
    const gitignore = readFileSync(path.resolve(process.cwd(), '.gitignore'), 'utf8')
    const opts: AutoMigrationOptions = { root: PACKAGE_ROOT, manifests: AUTHOR_MANIFESTS }
    const result = runAutoMigration(opts)
    const again = runAutoMigration(opts)
    expect(again).toEqual(result)

    expect(result.artifactRoot).not.toBe(PACKAGE_ROOT)
    expect(result.artifactRoot).not.toContain('8201')
    expect(result.rollback.strategy).toBe('remove-migration-artifacts-only')
    expect(result.rollback.legacyPackagesUntouched).toBe(true)
    expect(result.rollback.artifactRoot).toBe(result.artifactRoot)
    for (const plan of result.plans) {
      expect(plan.legacyPackagePath).toBe(path.join(PACKAGE_ROOT, plan.id))
      expect(existsSync(plan.legacyPackagePath)).toBe(true)
      expect(path.isAbsolute(plan.artifactPath)).toBe(true)
      expect(plan.artifactPath.startsWith(result.artifactRoot + path.sep)).toBe(true)
      expect(existsSync(plan.artifactPath)).toBe(false)
      expect(plan.coexistence.legacyUntouched).toBe(true)
      expect(plan.coexistence.separatePath).toBe(true)
      expect(plan.rollback.strategy).toBe('remove-migration-artifacts-only')
      expect(plan.rollback.target).toBe(plan.artifactPath)
      expect(plan.rollback.legacyUntouched).toBe(true)
    }
    expect(() => runAutoMigration({ ...opts, dryRun: false })).toThrow(/不写盘|dryRun/)
    expect(fileSnapshot(PACKAGE_ROOT)).toEqual(root)
    expect(readFileSync(path.resolve(process.cwd(), '.gitignore'), 'utf8')).toBe(gitignore)
  })

  it('4. 合成夹具：自定义排除口径、零写盘、缺项与非法入参判红', () => {
    const { root, artifactRoot } = fixture()
    const before = fileSnapshot(path.dirname(root))
    const result = runAutoMigration({
      root,
      artifactRoot,
      manifests: AUTHOR_MANIFESTS,
      exclusions: [{ id: 'example-node', reason: '本地样包', evidence: 'fixture' }],
    })
    expect(result.scanned).toBe(3)
    expect(result.planCount).toBe(2)
    expect(result.plans.map((p) => p.id).sort()).toEqual(['alpha', 'beta'])
    expect(result.artifactRoot).toBe(artifactRoot)
    expect(result.plans.every((p) => !existsSync(p.artifactPath))).toBe(true)
    expect(fileSnapshot(path.dirname(root))).toEqual(before)

    expect(() => runAutoMigration({ root, manifests: AUTHOR_MANIFESTS, exclusions: [] })).not.toThrow()
    expect(() => runAutoMigration({ root })).toThrow(/缺项|FieldMap|清单/)
    expect(() => runAutoMigration({ root, manifests: AUTHOR_MANIFESTS, dopSteps: -1 })).toThrow(/dopSteps/)
    expect(() => runAutoMigration({
      root, manifests: AUTHOR_MANIFESTS,
      exclusions: [
        { id: 'alpha', reason: 'x', evidence: 'y' },
        { id: 'alpha', reason: 'z', evidence: 'w' },
      ],
    })).toThrow(/重复/)
    expect(() => runAutoMigration({
      root, manifests: AUTHOR_MANIFESTS,
      exclusions: [{ id: 'missing-pkg', reason: 'x', evidence: 'y' }],
    })).toThrow(/不存在的 v2 包/)
  })

  it('5. 求值期零写盘 / 零联网 / 零定时 / 零随机的源码守卫', () => {
    const src = readFileSync(path.resolve(process.cwd(), 'src/pkg-migration-engine.ts'), 'utf8')
    expect(src).not.toMatch(/\b(?:writeFileSync|writeFile|appendFile|appendFileSync|mkdirSync|mkdir|rmSync|unlinkSync|renameSync|copyFileSync|createWriteStream)\s*\(/)
    expect(src).not.toMatch(/\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|Math\.random|\bsetTimeout\b|\bsetInterval\b|\bDate\.now\b|\bnew Date\b/)
  })
})
