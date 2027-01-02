/* opt-regression-baseline.test.ts — 项目优化前行为基线锁（波 1 / T1）。
 * 把 34 个 v2 包目录、6 个工作台与栏位口径、六工作流行为签名、CI 四闸口径锁成一份
 * 可导入的只读快照 `baselineBehaviorLock`；所有期望值均取自当前仓库真实文件与真实函数
 * 实测，测试中再各自从独立真相源复算一次，防止后续优化漂口径。
 * 纪律：只读、不改生产代码、不触碰 8201 装机实例与安装目录、不扫禁扫区。 */
// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { scanLegacyV2Packages } from './pkg-migration-scanner.ts'
import { BASELINE_EXCLUSIONS } from './pkg-migration-engine.ts'
import { PARTICLE_EVENT_KINDS, PARTICLE_WORKFLOWS, type ParticleWorkflow } from './core-particle-schema.ts'
import { WORKFLOW_EVENT_ADAPTERS, map_workflow_event } from './core-workflow-adapters.ts'
import { POINT_ATTRIBUTE_KEYS, POINT_OPTIONAL_ATTRIBUTES, POINT_REQUIRED_ATTRIBUTES } from './pkg-migration-map.ts'
import { assignBalancedZones, type ZoneCandidate } from './core-zone-balance.ts'
import { APP_PLACEMENTS, APP_RAIL_ZONES } from './app-panel-registry.ts'
import { PACKAGE_CONTRACT_FILE } from './shell-package-contract.ts'
import { SHELL_PACKAGE_CONTRACT_VERSION } from './shell-contract-version.ts'
import { hasLocalSampleNode } from './test-env-fixtures.ts'

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(SRC_DIR, '..')
const readRel = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf8')

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

/** 基准探针：字段名全部来自各工作流适配器的真实键序，不伪造字段 */
function probeOf(workflow: ParticleWorkflow): Record<string, unknown> {
  const a = WORKFLOW_EVENT_ADAPTERS[workflow]
  return {
    [a.kindKeys[0] as string]: 'message',
    [a.nameKeys[0] as string]: 'baseline-probe',
    [a.tsKeys[0] as string]: 1700000000000,
    [a.weightKeys[0] as string]: 1,
    [a.payloadKeys[0] as string]: 'probe-payload',
  }
}

/** CI 步骤块解析：按 `- name:` 切块，块内读 `run:` 与 `continue-on-error:` */
interface CiStep { readonly name: string; readonly run: string; readonly blocking: boolean }
function parseCiSteps(text: string): CiStep[] {
  return text.split(/^[ \t]*- name: /m).slice(1).map((block) => ({
    name: block.split(/\r?\n/)[0]!.trim(),
    run: (block.match(/^[ \t]*run: (.+)$/m) || [])[1] || '',
    blocking: !/^[ \t]*continue-on-error:[ \t]*true/m.test(block),
  }))
}

/** 优化前行为基线锁：唯一快照，下列用例逐域复算核对 */
export const baselineBehaviorLock = deepFreeze({
  schema: 'aziya-opt-regression-baseline/v1',
  commit: '797ee0f',
  sources: [
    'CLAUDE.md:177',
    'docs/aziya-baseline-manifest.json',
    'package.json',
    'src/core-zone-balance.ts',
    'src/core-zone-balance.test.ts',
    'src/app-panel-registry.ts',
    'src/shell-package-contract.ts',
    'src/shell-contract-version.ts',
    'src/pkg-migration-scanner.ts',
    'src/pkg-migration-engine.ts',
    'src/test-env-fixtures.ts',
    'src/core-particle-schema.ts',
    'src/core-workflow-adapters.ts',
    'src/pkg-migration-map.ts',
    'scripts/verify-fleet-migration.mjs',
    '.github/workflows/ci.yml',
  ],
  v2Packages: {
    baselineCount: 34,
    /** 双环境实扫：本机样包在场 37（34 + agent + core-appearance-control + example-node），缺席 36（34 + agent + core-appearance-control） */
    scannedCountByEnv: { samplePresent: 37, sampleAbsent: 36 },
    /** S22 脚本注释口径为 36（34 基线 + example-node + agent）；core-appearance-control 由排除表吸收 */
    scriptExpectedScanned: 36,
    exclusions: ['example-node', 'agent', 'core-appearance-control'],
    exclusionDetails: [
      { id: 'example-node', reason: '.gitignore 本地端到端样包，不进仓，非基线包', evidence: '.gitignore:39 node-packages/example-node/（2026-12-18 用户裁定）', optional: true },
      { id: 'agent', reason: 'S4–S8 基线之后新增的包，不属 34 条基线计划', evidence: 'node-packages/agent 于 2026-12-29 新建；见 .soara-autocode-state.md WAL W1a' },
      { id: 'core-appearance-control', reason: 'S4–S8 基线之后新增的包，不属 34 条基线计划', evidence: 'core-appearance-control 包于 2026-12-30 新建（ae1dad5 feat(appearance): T1 归位页面级外观注册表与外观控制节点基线）' },
    ],
    breakdown: { util: 24, pureFn: 1, sub: 3, core: 3, canonical: 1, workbuddy: 1, wq: 1 },
    ids: [
      'core-data-table', 'core-file-io', 'core-script-run', 'h6-canonical-nodes',
      'pure-fn', 'sub-array-filter', 'sub-json-map', 'sub-text-clean',
      'util-array-chunk', 'util-array-flatten', 'util-array-group', 'util-array-range',
      'util-array-sort', 'util-array-uniq', 'util-base64-codec', 'util-date-add',
      'util-date-diff', 'util-hash-text', 'util-json-diff', 'util-json-flatten',
      'util-json-merge', 'util-json-sort-keys', 'util-num-clamp', 'util-num-round',
      'util-num-stats', 'util-text-case', 'util-text-pad', 'util-text-replace',
      'util-text-split', 'util-text-stats', 'util-text-trim', 'util-url-build',
      'workbuddy-workflow', 'wq-blueprint',
    ],
  },
  workbenchesAndZones: {
    workbenchCount: 6,
    workbenches: ['dsh', 'chat', 'evox', 'workbuddy', 'trae', 'orca'],
    eventKindCount: 6,
    eventKinds: ['session', 'message', 'input', 'tool', 'context', 'file'],
    zones: ['left', 'center', 'right', 'bottom'],
    balancedColumns: ['left', 'center', 'right'],
    appPlacements: ['left', 'right', 'bottom', 'top', 'center'],
    edgeRatioDefault: 0.12,
    priority: ['recorded', 'declared', 'geometry', 'balanced-pool'],
    /** 10 个中部候选在 viewportW=1000 下的真实均衡结果 */
    pool10: { balanced: 10, counts: { left: 4, center: 3, right: 3 }, maxDiff: 1 },
  },
  workflowSignatures: {
    count: 6,
    attributes: ['id', 'age', 'v', 'Cd', 'name', 'P', 'kind', 'workflow', 'step', 'ts', 'weight', 'payload'],
    requiredAttributes: ['id', 'age', 'v', 'Cd', 'name', 'P', 'kind', 'workflow', 'step', 'ts', 'weight'],
    optionalAttributes: ['payload'],
    kindAliasesCount: 35,
    probeOptions: { now: 1700000000000, step: 3 },
    byWorkflow: {
      dsh: {
        kindKeys: ['type', 'kind', 'event', 'eventType', 'event_type', 'category'],
        nameKeys: ['name', 'label', 'title', 'toolName', 'sessionId', 'id'],
        tsKeys: ['ts', 'timestamp', 'time'],
        weightKeys: ['weight', 'intensity', 'strength'],
        payloadKeys: ['payload', 'content', 'message', 'text'],
        derive: false,
        point: { id: 4020939367, age: 0, v: [0.6, 0.3, 0], Cd: [0.35, 0.85, 0.55], name: 'baseline-probe', P: [-0.75, -0.070211, 0.3], kind: 'message', workflow: 'dsh', step: 3, ts: 1700000000000, weight: 1, payload: '"probe-payload"' },
      },
      chat: {
        kindKeys: ['kind', 'type', 'event', 'eventType', 'event_type', 'category'],
        nameKeys: ['name', 'label', 'title', 'path', 'filePath', 'prompt', 'sessionId', 'id'],
        tsKeys: ['ts', 'timestamp', 'time'],
        weightKeys: ['weight', 'intensity', 'strength'],
        payloadKeys: ['payload', 'content', 'text', 'prompt', 'context'],
        derive: false,
        point: { id: 1305253711, age: 0, v: [0.6, 0.3, 0], Cd: [0.35, 0.85, 0.55], name: 'baseline-probe', P: [-0.75, -0.980943, 0.3], kind: 'message', workflow: 'chat', step: 3, ts: 1700000000000, weight: 1, payload: '"probe-payload"' },
      },
      evox: {
        kindKeys: ['event', 'type', 'kind', 'eventType', 'event_type', 'category'],
        nameKeys: ['name', 'label', 'title', 'toolName', 'filePath', 'path', 'id'],
        tsKeys: ['ts', 'timestamp', 'time'],
        weightKeys: ['weight', 'intensity', 'strength'],
        payloadKeys: ['payload', 'content', 'status', 'detail'],
        derive: false,
        point: { id: 2234283391, age: 0, v: [0.66, 0.33, 0], Cd: [0.35, 0.85, 0.55], name: 'baseline-probe', P: [-0.75, -0.359077, 0.3], kind: 'message', workflow: 'evox', step: 3, ts: 1700000000000, weight: 1, payload: '"probe-payload"' },
      },
      workbuddy: {
        kindKeys: ['eventType', 'type', 'kind', 'event', 'event_type', 'category'],
        nameKeys: ['name', 'label', 'title', 'toolName', 'activeSession', 'sessionId', 'id'],
        tsKeys: ['ts', 'timestamp', 'time'],
        weightKeys: ['weight', 'intensity', 'strength'],
        payloadKeys: ['payload', 'content', 'summary', 'contexts', 'tool_calls'],
        derive: true,
        point: { id: 3411524351, age: 0, v: [0.72, 0.36, 0], Cd: [0.35, 0.85, 0.55], name: 'baseline-probe', P: [-0.75, 0.880642, 0.3], kind: 'message', workflow: 'workbuddy', step: 3, ts: 1700000000000, weight: 1, payload: '"probe-payload"' },
      },
      trae: {
        kindKeys: ['kind', 'type', 'event', 'eventType', 'event_type', 'category'],
        nameKeys: ['name', 'label', 'title', 'activeSession', 'sessionId', 'path', 'filePath', 'prompt', 'id'],
        tsKeys: ['ts', 'timestamp', 'time'],
        weightKeys: ['weight', 'intensity', 'strength'],
        payloadKeys: ['payload', 'content', 'prompt', 'text'],
        derive: false,
        point: { id: 2201248179, age: 0, v: [0.54, 0.27, 0], Cd: [0.35, 0.85, 0.55], name: 'baseline-probe', P: [-0.75, 1.177533, 0.3], kind: 'message', workflow: 'trae', step: 3, ts: 1700000000000, weight: 1, payload: '"probe-payload"' },
      },
      orca: {
        kindKeys: ['type', 'kind', 'event', 'eventType', 'event_type', 'category'],
        nameKeys: ['name', 'label', 'title', 'path', 'filePath', 'toolCall', 'toolName', 'id'],
        tsKeys: ['ts', 'timestamp', 'time'],
        weightKeys: ['weight', 'intensity', 'strength'],
        payloadKeys: ['payload', 'text', 'content', 'memory', 'action'],
        derive: false,
        point: { id: 2530566191, age: 0, v: [0.63, 0.315, 0], Cd: [0.35, 0.85, 0.55], name: 'baseline-probe', P: [-0.75, 0.932798, 0.3], kind: 'message', workflow: 'orca', step: 3, ts: 1700000000000, weight: 1, payload: '"probe-payload"' },
      },
    },
  },
  ciGates: {
    blockingCount: 5,
    blocking: [
      { name: 'typecheck（vue-tsc 全量）', run: 'npm run typecheck' },
      { name: '判据套件 gate:aziya（含 sop 治理闸 check-sop）', run: 'node scripts/aziya-gates.mjs' },
      { name: '文档规则闸（端口白名单 / 幽灵命令 / 命令数防漂 / 栏均衡基线）', run: 'node src/dev-vitest-run.ts agent-doc-rules core-zone-balance --cache=false' },
      { name: 'PR 追溯闸（提交必须挂 Issue 号 / 发版 / 分支同步，CLAUDE.md §4.2.1）', run: 'npm run check:pr-trace' },
      { name: '全量单测', run: 'npm test' },
    ],
    nonBlocking: [{ name: 'check:package（存量 CTRL-03×300/CTRL-01×8，暂不阻塞）', run: 'npm run check:package' }],
    runner: 'windows-latest',
    nodeVersion: '22.24.0',
  },
  contractAndManifest: {
    schema: 'aziya-baseline-manifest/v1',
    manifestSummary: { nodes: 77, nodesUsable: 50, builtinExecutors: 14, packages: 37, packagesUsable: 30, packagesRegistered: 3, workflows: 80, workflowsUsable: 35, userWorkflows: 41, userWorkflowsUsable: 0, semanticCases: 14, cancelCases: 2, progressCases: 2, errorCases: 3, layoutCases: 2, wipPaths: 5 },
    packageVersion: '0.1.27',
    scriptsCount: 34,
    packageContractFile: 'PACKAGE-CONTRACT.md',
    contractVersion: '11',
  },
})

describe('优化前行为基线锁：34 个 v2 包目录', () => {
  const scan = scanLegacyV2Packages(path.join(ROOT, 'node-packages'))
  const scannedIds = new Set(scan.packages.map((p) => p.id))
  // 与 pkg-migration-engine.ts::runAutoMigration 同源的在场/缺席排除口径
  const presentExclusions = BASELINE_EXCLUSIONS.filter((e) => scannedIds.has(e.id))
  const absentExclusions = BASELINE_EXCLUSIONS.filter((e) => !scannedIds.has(e.id))
  const excluded = new Set(presentExclusions.map((e) => e.id))
  const baselineIds = scan.packages.filter((p) => !excluded.has(p.id)).map((p) => p.id).sort()

  it('34 基线包逐字等于实扫减在场排除表；本机样包在场/缺席双口径显式成立', () => {
    const hasSample = hasLocalSampleNode()
    // 复用本机可选夹具唯一判定，并与真实实扫结果互相印证
    expect(scannedIds.has('example-node')).toBe(hasSample)
    expect(scan.packageCount).toBe(hasSample
      ? baselineBehaviorLock.v2Packages.scannedCountByEnv.samplePresent
      : baselineBehaviorLock.v2Packages.scannedCountByEnv.sampleAbsent)
    expect(scan.packageCount).toBe(baselineIds.length + presentExclusions.length)
    expect(baselineIds).toEqual([...baselineBehaviorLock.v2Packages.ids].sort())
    expect(baselineIds.length).toBe(baselineBehaviorLock.v2Packages.baselineCount)
    expect(BASELINE_EXCLUSIONS.map((e) => e.id)).toEqual([...baselineBehaviorLock.v2Packages.exclusions])
    expect(BASELINE_EXCLUSIONS.map((e) => ({ ...e }))).toEqual(baselineBehaviorLock.v2Packages.exclusionDetails)
    expect(presentExclusions.map((e) => e.id).sort()).toEqual(hasSample ? ['agent', 'core-appearance-control', 'example-node'] : ['agent', 'core-appearance-control'])
    expect(absentExclusions.map((e) => e.id).sort()).toEqual(hasSample ? [] : ['example-node'])
    expect(absentExclusions.every((e) => e.optional === true)).toBe(true)
    expect(presentExclusions.every((e) => e.reason.length > 0 && e.evidence.length > 0)).toBe(true)
  })

  it('CLAUDE.md §6 分类计数与 S22 脚本 34 口径均对得上', () => {
    const counts = {
      util: baselineIds.filter((id) => id.startsWith('util-')).length,
      pureFn: baselineIds.filter((id) => id === 'pure-fn').length,
      sub: baselineIds.filter((id) => id.startsWith('sub-')).length,
      core: baselineIds.filter((id) => id.startsWith('core-')).length,
      canonical: baselineIds.filter((id) => id === 'h6-canonical-nodes').length,
      workbuddy: baselineIds.filter((id) => id === 'workbuddy-workflow').length,
      wq: baselineIds.filter((id) => id === 'wq-blueprint').length,
    }
    expect(counts).toEqual(baselineBehaviorLock.v2Packages.breakdown)
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(34)
    expect(readRel('CLAUDE.md')).toMatch(/顶层 v2 包目录 \*\*34 个\*\* = 24 个 util-\*/)
    const s22 = readRel('scripts/verify-fleet-migration.mjs')
    expect(Number(s22.match(/EXPECTED_PACKAGES = (\d+)/)?.[1])).toBe(baselineBehaviorLock.v2Packages.baselineCount)
    expect(Number(s22.match(/EXPECTED_SCANNED = (\d+)/)?.[1])).toBe(baselineBehaviorLock.v2Packages.scriptExpectedScanned)
  })
})

describe('优化前行为基线锁：6 个工作台 / 栏位口径', () => {
  it('六工作台与六类事件闭表与 S22 WORKBENCHES 逐字一致', () => {
    expect([...PARTICLE_WORKFLOWS]).toEqual(baselineBehaviorLock.workbenchesAndZones.workbenches)
    expect(PARTICLE_WORKFLOWS.length).toBe(baselineBehaviorLock.workbenchesAndZones.workbenchCount)
    expect([...PARTICLE_EVENT_KINDS]).toEqual(baselineBehaviorLock.workbenchesAndZones.eventKinds)
    expect(PARTICLE_EVENT_KINDS.length).toBe(baselineBehaviorLock.workbenchesAndZones.eventKinds.length)
    const s22 = readRel('scripts/verify-fleet-migration.mjs')
    const match = s22.match(/const WORKBENCHES = \[([^\]]+)\]/)
    expect(match).not.toBeNull()
    expect([...match![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]))
      .toEqual(baselineBehaviorLock.workbenchesAndZones.workbenches)
  })

  it('栏位口径：三栏+底栏、5 个 placement、edgeRatio 0.12 与均衡实测一致', () => {
    const z = baselineBehaviorLock.workbenchesAndZones
    expect([...APP_RAIL_ZONES]).toEqual(z.balancedColumns)
    expect([...APP_PLACEMENTS]).toEqual(z.appPlacements)
    const list: ZoneCandidate[] = Array.from({ length: 10 }, (_, i) => ({ id: `n${i}`, x: 400 + i, y: i * 10 }))
    const r = assignBalancedZones(list, { viewportW: 1000 })
    expect(r.balanced).toBe(z.pool10.balanced)
    expect(r.counts).toEqual(z.pool10.counts)
    expect(Math.max(r.counts.left, r.counts.center, r.counts.right)
      - Math.min(r.counts.left, r.counts.center, r.counts.right)).toBe(z.pool10.maxDiff)
    // edgeRatio 缺省 0.12：cx=50 落左，cx=950 落右，中部进池
    const edge = assignBalancedZones([
      { id: 'edgeL', x: 0, y: 0, w: 100 },
      { id: 'edgeR', x: 900, y: 0, w: 100 },
      { id: 'mid', x: 450, y: 0, w: 100 },
    ], { viewportW: 1000 })
    expect([...edge.zones.entries()]).toEqual([['edgeL', 'left'], ['edgeR', 'right'], ['mid', 'center']])
    expect(edge.balanced).toBe(1)
    // 优先级：recorded > declared > bottom 钉底
    const pri = assignBalancedZones([
      { id: 'a', x: 0, y: 0, recorded: 'right', declared: 'left' },
      { id: 'b', x: 500, y: 0, declared: 'bottom' },
      { id: 'c', x: 0, y: 0, recorded: 'left' },
    ], { viewportW: 1000 })
    expect([...pri.zones.entries()]).toEqual([['a', 'right'], ['b', 'bottom'], ['c', 'left']])
    expect(pri.counts).toEqual({ left: 1, center: 0, right: 1 })
    expect([...z.zones].sort()).toEqual([...new Set([...z.balancedColumns, 'bottom'])].sort())
    expect(z.priority).toEqual(['recorded', 'declared', 'geometry', 'balanced-pool'])
  })
})

describe('优化前行为基线锁：六工作流行为签名', () => {
  it('点属性闭表（12/11/1）与 pkg-migration-map 同源', () => {
    const s = baselineBehaviorLock.workflowSignatures
    expect([...POINT_ATTRIBUTE_KEYS]).toEqual(s.attributes)
    expect([...POINT_REQUIRED_ATTRIBUTES]).toEqual(s.requiredAttributes)
    expect([...POINT_OPTIONAL_ATTRIBUTES]).toEqual(s.optionalAttributes)
    expect(PARTICLE_WORKFLOWS.length).toBe(s.count)
  })

  it('六工作流适配层键序、别名数与派生标志逐字锁定', () => {
    const s = baselineBehaviorLock.workflowSignatures
    for (const w of PARTICLE_WORKFLOWS) {
      const a = WORKFLOW_EVENT_ADAPTERS[w]
      const lock = s.byWorkflow[w]
      expect({ workflow: a.workflow, kindKeys: [...a.kindKeys], nameKeys: [...a.nameKeys], tsKeys: [...a.tsKeys], weightKeys: [...a.weightKeys], payloadKeys: [...a.payloadKeys], derive: typeof a.derive === 'function', aliases: Object.keys(a.kindAliases).length })
        .toEqual({ workflow: w, kindKeys: lock.kindKeys, nameKeys: lock.nameKeys, tsKeys: lock.tsKeys, weightKeys: lock.weightKeys, payloadKeys: lock.payloadKeys, derive: lock.derive, aliases: s.kindAliasesCount })
    }
  })

  it('六工作流 map_workflow_event 行为签名逐例实测一致', () => {
    const s = baselineBehaviorLock.workflowSignatures
    for (const w of PARTICLE_WORKFLOWS) {
      const got = map_workflow_event(w, probeOf(w), s.probeOptions).attributes
      expect(got, `工作流 ${w} 行为签名漂移`).toEqual(s.byWorkflow[w].point)
    }
  })
})

describe('优化前行为基线锁：CI 四闸口径', () => {
  it('四道阻塞闸与一道挂账闸逐条等于 ci.yml 实测', () => {
    const steps = parseCiSteps(readRel('.github/workflows/ci.yml'))
    const gates = steps.filter((s) => s.run && s.name !== 'Install dependencies')
    expect(gates.filter((s) => s.blocking).map(({ name, run }) => ({ name, run })))
      .toEqual(baselineBehaviorLock.ciGates.blocking)
    expect(gates.filter((s) => s.blocking).length).toBe(baselineBehaviorLock.ciGates.blockingCount)
    expect(gates.filter((s) => !s.blocking).map(({ name, run }) => ({ name, run })))
      .toEqual(baselineBehaviorLock.ciGates.nonBlocking)
    const ci = readRel('.github/workflows/ci.yml')
    expect(ci.match(/runs-on: (.+)/)?.[1]).toBe(baselineBehaviorLock.ciGates.runner)
    expect(ci.match(/NODE_VERSION: "([^"]+)"/)?.[1]).toBe(baselineBehaviorLock.ciGates.nodeVersion)
  })

  it('CI 闸命令与引用文件在 package.json / 仓库中真实存在', () => {
    const pkg = JSON.parse(readRel('package.json')) as { version: string; scripts: Record<string, string> }
    const c = baselineBehaviorLock.contractAndManifest
    expect(pkg.version).toBe(c.packageVersion)
    expect(Object.keys(pkg.scripts).length).toBe(c.scriptsCount)
    for (const cmd of ['typecheck', 'check:package', 'test', 'gate:aziya']) {
      expect(pkg.scripts[cmd], `package.json 缺脚本 ${cmd}`).toBeTruthy()
    }
    for (const rel of ['scripts/aziya-gates.mjs', 'src/dev-vitest-run.ts', 'src/agent-doc-rules.test.ts', 'src/core-zone-balance.test.ts']) {
      expect(existsSync(path.join(ROOT, rel)), `CI 引用文件缺席：${rel}`).toBe(true)
    }
  })
})

describe('优化前行为基线锁：清单与契约口径', () => {
  it('基线清单 summary、契约版本与包契约文件名逐项一致', () => {
    const c = baselineBehaviorLock.contractAndManifest
    const manifest = JSON.parse(readRel('docs/aziya-baseline-manifest.json')) as { schema: string; summary: Record<string, number> }
    expect(manifest.schema).toBe(c.schema)
    expect(manifest.summary).toEqual(c.manifestSummary)
    expect(SHELL_PACKAGE_CONTRACT_VERSION).toBe(c.contractVersion)
    expect(PACKAGE_CONTRACT_FILE).toBe(c.packageContractFile)
    expect(readRel('node-packages/PACKAGE-CONTRACT.md')).toMatch(/契约版本：`contract-11`/)
  })
})
