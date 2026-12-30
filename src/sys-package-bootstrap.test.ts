/**
 * sys-package-bootstrap.test.ts —— S19 单票：启动扫描上的 S13 自动迁移可关闸门守门。
 *
 * ① 默认关 / dry-run：未显式开启时绝不调用 S13，零写盘；
 * ② 显式开启 + 双隔离根齐备（AZIYA_DATA_ROOT + AZIYA_PRIVATE_ROOT，禁止半隔离）才触发 S13
 *    runAutoMigration；产物与旧包路径分离、深度冻结、旧包逐字节不动；
 * ③ 幂等：同一次启动重复扫描不重复调 S13，二次启动迁移次数 0；
 * ④ 永不自动改 8201 装机实例 / 默认用户数据根 / 安装目录；不重启、不联网、不起定时；
 * ⑤ 实际 bootstrapNodePackages 最小加法接线默认关、既有行为与断言零回归。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuthorManifestInput } from './author-metadata-schema.ts'
import { runAutoMigration } from './pkg-migration-engine.ts'
import { bootstrapNodePackages } from './sys-node-package-bootstrap.ts'
import { maybeAutoMigrate } from './sys-package-bootstrap.ts'

const tempDirs: string[] = []
afterEach(() => { for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

const flow = (source: string, target: string, kind: 'message' | 'input' | 'tool' | 'session' | 'file') =>
  ({ source, target, kind })

/** 六工作流作者极简清单（与 S10/S13 同源，仅作测试夹具，不在产品里编造映射） */
const MANIFESTS: readonly AuthorManifestInput[] = [
  {
    workflow: 'dsh',
    requirements: [{ id: 'dsh.r1', text: '会话流转为粒子' }],
    dataFlow: [
      flow('type', 'kind', 'message'), flow('sessionId', 'name', 'session'),
      flow('content', 'payload', 'message'), flow('ts', 'ts', 'message'),
    ],
    appearance: 'dsh',
  },
  {
    workflow: 'chat',
    requirements: [{ id: 'chat.r1', text: '输入栏提示词归集' }],
    dataFlow: [flow('kind', 'kind', 'input'), flow('prompt', 'name', 'input'), flow('text', 'payload', 'input')],
    appearance: null,
  },
  {
    workflow: 'evox',
    requirements: [{ id: 'evox.r1', text: '工具调用与状态进轨迹' }],
    dataFlow: [
      flow('event', 'kind', 'tool'), flow('toolName', 'name', 'tool'),
      flow('status', 'payload', 'tool'), flow('ts', 'ts', 'tool'),
    ],
    appearance: 'evox',
  },
  {
    workflow: 'workbuddy',
    requirements: [{ id: 'wb.r1', text: '四板块业务数据透传' }],
    dataFlow: [
      flow('eventType', 'kind', 'tool'), flow('tool_calls[0].name', 'name', 'tool'),
      flow('tool_calls', 'payload', 'tool'), flow('ts', 'ts', 'tool'),
    ],
    appearance: 'workbuddy',
  },
  {
    workflow: 'trae',
    requirements: [{ id: 'trae.r1', text: 'IDE 面板收编进壳' }],
    dataFlow: [
      flow('kind', 'kind', 'message'), flow('activeSession', 'name', 'session'),
      flow('content', 'payload', 'message'),
    ],
    appearance: 'trae',
  },
  {
    workflow: 'orca',
    requirements: [{ id: 'orca.r1', text: '文件动作进上下文' }],
    dataFlow: [flow('type', 'kind', 'file'), flow('path', 'name', 'file'), flow('action', 'payload', 'file')],
    appearance: null,
  },
]

function snapshot(root: string): Record<string, string> {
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

/** 完全隔离的临时盘：包根 / 数据根 / 隐私根 / 产物根互不相交，不碰 8201 与默认用户数据根 */
function fixture(): {
  base: string; root: string; dataRoot: string; privateRoot: string; artifactRoot: string
  env: Record<string, string>; opts: Record<string, unknown>
} {
  const base = mkdtempSync(path.join(tmpdir(), 'sys-pkg-boot-'))
  tempDirs.push(base)
  const root = path.join(base, 'node-packages')
  const dataRoot = path.join(base, 'data')
  const privateRoot = path.join(base, 'private')
  const artifactRoot = path.join(base, '.migration-artifacts')
  for (const dir of [root, dataRoot, privateRoot]) mkdirSync(dir, { recursive: true })
  for (const id of ['alpha', 'beta']) {
    const pkg = path.join(root, id)
    mkdirSync(path.join(pkg, 'workflows'), { recursive: true })
    writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({
      specVersion: 2, id, name: id, version: '1.0.0',
      entry: 'index.mjs', types: [`${id}.run`], workflows: [`workflows/${id}.json`], permissions: [],
    }))
    writeFileSync(path.join(pkg, 'index.mjs'), `export function register(ctx) { ctx.registerNode({ type: '${id}.run', title: 'T', widgets: {} }) }\n`)
    writeFileSync(path.join(pkg, 'PACKAGE-CONTRACT.md'), '# package contract\n\n契约版本：contract-11\n')
    writeFileSync(path.join(pkg, 'workflows', `${id}.json`), JSON.stringify({
      page: `${id}-main`, nodes: [{ id: 'n1', type: `${id}.run` }], edges: [],
    }))
  }
  const env = { AZIYA_DATA_ROOT: dataRoot, AZIYA_PRIVATE_ROOT: privateRoot }
  const opts = {
    root,
    dataRoot,
    privateRoot,
    artifactRoot,
    manifests: MANIFESTS,
    exclusions: [],
  }
  return { base, root, dataRoot, privateRoot, artifactRoot, env, opts }
}

describe('S19 maybeAutoMigrate：启动扫描触发 S13 runAutoMigration（默认关 / dry-run / 幂等）', () => {
  it('1. 默认关：双隔离根与映射齐备也不触发 S13，零写盘', () => {
    const f = fixture()
    const before = snapshot(f.base)
    const report = maybeAutoMigrate({ ...f.opts, env: f.env })

    expect(report.enabled).toBe(false)
    expect(report.dryRun).toBe(true)
    expect(report.written).toBe(false)
    expect(report.ran).toBe(false)
    expect(report.migrationCount).toBe(0)
    expect(report.result).toBeNull()
    expect(report.reason).toMatch(/默认关闭|未显式开启/)
    expect(existsSync(f.artifactRoot)).toBe(false)
    expect(snapshot(f.base)).toEqual(before)
  })

  it('2. 显式开启 + 双隔离根：触发 S13 runAutoMigration，dry-run 零写盘且与直调结果一致', () => {
    const f = fixture()
    const before = snapshot(f.base)
    const report = maybeAutoMigrate({ ...f.opts, env: f.env, enabled: true })

    expect(report.enabled).toBe(true)
    expect(report.isolated).toBe(true)
    expect(report.dryRun).toBe(true)
    expect(report.written).toBe(false)
    expect(report.ran).toBe(true)
    expect(report.migrationCount).toBe(0)
    expect(report.reason).toBe('')
    expect(report.result).not.toBeNull()
    expect(Object.isFrozen(report.result)).toBe(true)
    expect(report.result!.dryRun).toBe(true)
    expect(report.result!.written).toBe(false)
    expect(report.result!.planCount).toBe(2)
    expect(report.result!.plans.map((p) => p.id)).toEqual(['alpha', 'beta'])
    expect(report.result!.plans.every((p) => p.dryRun === true && p.written === false)).toBe(true)

    const direct = runAutoMigration({ root: f.root, artifactRoot: f.artifactRoot, manifests: MANIFESTS, exclusions: [] })
    expect(report.result).toEqual(direct)
    expect(snapshot(f.base)).toEqual(before)
  })

  it('3. 半隔离 / 缺省生产根判拒：绝不自动改 8201 装机实例数据', () => {
    const f = fixture()
    const before = snapshot(f.base)
    const half = maybeAutoMigrate({
      root: f.root,
      env: { AZIYA_DATA_ROOT: f.dataRoot },
      enabled: true,
      manifests: MANIFESTS,
      exclusions: [],
    })
    expect(half.enabled).toBe(true)
    expect(half.isolated).toBe(false)
    expect(half.ran).toBe(false)
    expect(half.migrationCount).toBe(0)
    expect(half.result).toBeNull()
    expect(half.reason).toMatch(/半隔离|双隔离/)

    const production = path.resolve(process.cwd(), 'data')
    const prod = maybeAutoMigrate({
      root: f.root,
      dataRoot: production,
      privateRoot: production,
      env: { AZIYA_DATA_ROOT: production, AZIYA_PRIVATE_ROOT: production },
      enabled: true,
      manifests: MANIFESTS,
      exclusions: [],
    })
    expect(prod.isolated).toBe(false)
    expect(prod.ran).toBe(false)
    expect(prod.migrationCount).toBe(0)
    expect(snapshot(f.base)).toEqual(before)
    expect(existsSync(f.artifactRoot)).toBe(false)
  })

  it('4. 幂等与二次启动迁移次数 0：同启动重复扫描不重调 S13，新启动产物逐字节一致', async () => {
    const f = fixture()
    const before = snapshot(f.base)
    const first = maybeAutoMigrate({ ...f.opts, env: f.env, enabled: true })
    const repeat = maybeAutoMigrate({ ...f.opts, env: f.env, enabled: true })
    console.log(`FIRST_INVOCATION=${first.invocationCount}`)
    console.log(`REPEAT_RAN=${repeat.ran}`)

    expect(first.ran).toBe(true)
    expect(first.invocationCount).toBeGreaterThanOrEqual(1)
    expect(repeat.ran).toBe(false)
    expect(repeat.invocationCount).toBe(first.invocationCount)
    expect(repeat.migrationCount).toBe(0)
    expect(repeat.result).toEqual(first.result)

    // 模拟二次启动（新模块求值），迁移次数仍为 0、计划与首启逐字节一致、盘上零写入
    vi.resetModules()
    const fresh = await import('./sys-package-bootstrap.ts')
    const second = fresh.maybeAutoMigrate({ ...f.opts, env: f.env, enabled: true })
    console.log(`SECOND_STARTUP_MIGRATION_COUNT=${second.migrationCount}`)

    expect(second.dryRun).toBe(true)
    expect(second.written).toBe(false)
    expect(second.migrationCount).toBe(0)
    expect(second.result).toEqual(first.result)
    expect(snapshot(f.base)).toEqual(before)
  })

  it('5. 可关与显式非法入参判红：enabled=false 覆盖 env 开关；dryRun=false / 产物越界判红', () => {
    const f = fixture()
    const off = maybeAutoMigrate({ ...f.opts, env: { ...f.env, AZIYA_AUTO_MIGRATE: '1' }, enabled: false })
    expect(off.enabled).toBe(false)
    expect(off.ran).toBe(false)
    expect(off.migrationCount).toBe(0)

    expect(() => maybeAutoMigrate({ ...f.opts, env: f.env, enabled: true, dryRun: false })).toThrow(/dryRun|dry-run/)
    const installArtifact = maybeAutoMigrate({
      ...f.opts, env: f.env, enabled: true,
      artifactRoot: path.resolve(process.cwd(), 'node-packages', '.migration-artifacts'),
    })
    expect(installArtifact.ran).toBe(false)
    expect(installArtifact.migrationCount).toBe(0)
    expect(installArtifact.reason).toMatch(/越界|安装目录/)
  })

  it('6. bootstrapNodePackages 最小加法接线：默认关、既有行为零回归', () => {
    const f = fixture()
    const before = snapshot(f.base)
    const report = bootstrapNodePackages({
      root: f.root, workflowsRoot: path.join(f.dataRoot, 'workflows'), privateRoot: f.privateRoot,
    })
    expect(report.active.sort()).toEqual(['alpha', 'beta'])
    expect(report.blocked).toEqual([])
    expect(report.error).toBe('')
    expect(existsSync(path.join(f.root, 'registry.json'))).toBe(true)
    expect(existsSync(f.artifactRoot)).toBe(false)
    // 接线后只多了启动扫描时的默认关判定，包根/隐私根除 bootstrap 自身登记与物化外无迁移产物
    expect(readdirSync(f.base).filter((n) => n === '.migration-artifacts')).toEqual([])
    expect(snapshot(f.root)).not.toEqual({})
    expect(before['node-packages/alpha/package.json']).toBeDefined()
  })

  it('7. 求值期零写盘 / 零联网 / 零定时 / 零重启的源码守卫', () => {
    const src = readFileSync(path.resolve(process.cwd(), 'src/sys-package-bootstrap.ts'), 'utf8')
    expect(src).not.toMatch(/\b(?:writeFileSync|writeFile|appendFile|appendFileSync|mkdirSync|mkdir|rmSync|unlinkSync|renameSync|copyFileSync|createWriteStream)\s*\(/)
    expect(src).not.toMatch(/\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|Math\.random|\bsetTimeout\b|\bsetInterval\b|\bDate\.now\b|\bnew Date\b/)
    expect(src).not.toMatch(/shell_shell_restart|\bspawn\s*\(|\bexec(?:File)?Sync\s*\(/)
  })
})
