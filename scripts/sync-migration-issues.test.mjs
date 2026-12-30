// S24：迁移 S1–S24 的 GitHub Issues 编排同步（dry-run，零网络）—— 先写失败测试，再写实现。
// 纯函数 buildIssueGraph、24 条工单 / 依赖边 / 里程碑标签、dry-run 行为与契约 r38 加法修订锁定。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const SCRIPT_URL = new URL('./sync-migration-issues.mjs', import.meta.url)
const SCRIPT_PATH = fileURLToPath(SCRIPT_URL)
const ROOT = fileURLToPath(new URL('..', import.meta.url))

// 唯一真源（与 S1–S24 工单的依赖边逐字对齐）
const EXPECTED_DEPS = {
  S1: [],
  S2: [],
  S3: ['S2'],
  S4: [],
  S5: [],
  S6: [],
  S7: [],
  S8: [],
  S9: ['S4'],
  S10: ['S4'],
  S11: ['S4', 'S10'],
  S12: ['S1'],
  S13: ['S5', 'S7', 'S10', 'S11'],
  S14: ['S4', 'S9'],
  S15: ['S14'],
  S16: ['S5', 'S13'],
  S17: ['S7'],
  S18: ['S7', 'S12'],
  S19: ['S13'],
  S20: ['S3', 'S13', 'S18', 'S19'],
  S21: ['S14', 'S15', 'S20'],
  S22: ['S5', 'S13', 'S16', 'S17', 'S18', 'S19', 'S20'],
  S23: ['S3', 'S4', 'S6', 'S9', 'S13', 'S14', 'S20', 'S21', 'S22'],
  S24: ['S1', 'S23'],
}

const EXPECTED_TITLES = {
  S1: '通用代码节点池与自动迁移边界（§1 加法条款）',
  S2: '项目内验证 Skill 六段硬流程',
  S3: '验证 Skill 校验器与五步隔离冒烟',
  S4: '作者极简元数据 Schema',
  S5: 'v2 包只读扫描器',
  S6: '三份可校验文档判据器',
  S7: '离散 DOP 步进器',
  S8: '密度场加法扩展',
  S9: 'HDA 四类插槽注册表',
  S10: '六工作流数据流转映射表',
  S11: '旧输出转 aziya.geo.v1 粒子载体',
  S12: '壳级通用代码节点池与编码类型闭表',
  S13: '一键迁移编排器（默认 dry-run）',
  S14: '元数据驱动四套原版外观档生成',
  S15: '作用域注入与明/暗/高对比主题跟随',
  S16: '删包即净与回滚守卫',
  S17: 'Rust step_dop_rs 与 S7 等价确定性步进',
  S18: 'cook 链单点接入 DOP 与通用代码节点池',
  S19: '启动自动扫描钩子 maybeAutoMigrate',
  S20: '隔离实例 DSH 单包迁移冒烟与逐例比对',
  S21: '四套原版外观档逐屏比对',
  S22: '全量迁移实机验证 verifyFleet',
  S23: '三份可校验文档定稿',
  S24: 'GitHub Issues 编排同步（S1–S24）',
}

const EXPECTED_ACCEPTANCE = {
  S1: `cd Aziya_frontend && node -e "const s=require('fs').readFileSync('CLAUDE.md','utf8');for(const k of ['通用模块化代码节点池','AZIYA_DATA_ROOT','AZIYA_PRIVATE_ROOT'])if(!s.includes(k))process.exit(1)"`,
  S2: `cd Aziya_frontend && node -e "const s=require('fs').readFileSync('.workbuddy/skills/verify-aziya/SKILL.md','utf8');for(const k of ['Precheck','Launch','Doctor','Drive','Evidence','Cleanup'])if(!s.includes(k))process.exit(1)"`,
  S3: `cd Aziya_frontend && node scripts/check-verify-skill.mjs && node scripts/run-verify-smoke.mjs`,
  S4: `cd Aziya_frontend && node src/dev-vitest-run.ts author-metadata-schema`,
  S5: `cd Aziya_frontend && node src/dev-vitest-run.ts pkg-migration-scanner`,
  S6: `cd Aziya_frontend && node scripts/check-author-artifacts.mjs --self-test`,
  S7: `cd Aziya_frontend && node src/dev-vitest-run.ts core-dop-solver`,
  S8: `cd Aziya_frontend && node src/dev-vitest-run.ts core-field-solver-density-alias`,
  S9: `cd Aziya_frontend && node src/dev-vitest-run.ts hda-slot-registry`,
  S10: `cd Aziya_frontend && node src/dev-vitest-run.ts pkg-migration-map`,
  S11: `cd Aziya_frontend && node src/dev-vitest-run.ts pkg-migration-carrier`,
  S12: `cd Aziya_frontend && node src/dev-vitest-run.ts core-code-node-pool`,
  S13: `cd Aziya_frontend && node src/dev-vitest-run.ts pkg-migration-engine`,
  S14: `cd Aziya_frontend && node src/dev-vitest-run.ts hda-appearance-generator`,
  S15: `cd Aziya_frontend && node src/dev-vitest-run.ts ui-hda-appearance-injector-theme`,
  S16: `cd Aziya_frontend && node src/dev-vitest-run.ts pkg-migration-cleanup`,
  S17: `cd Aziya_frontend/native/solver-core && cargo test -- --nocapture`,
  S18: `cd Aziya_frontend && node src/dev-vitest-run.ts core-execution-engine-dop`,
  S19: `cd Aziya_frontend && node src/dev-vitest-run.ts sys-package-bootstrap`,
  S20: `cd Aziya_frontend && node scripts/verify-auto-migration.mjs --package dsh`,
  S21: `cd Aziya_frontend && node scripts/compare-original-skins.mjs --all`,
  S22: `cd Aziya_frontend && node scripts/verify-fleet-migration.mjs --dry-run`,
  S23: `cd Aziya_frontend && node scripts/check-author-artifacts.mjs`,
  S24: `cd Aziya_frontend && node scripts/sync-migration-issues.mjs --dry-run`,
}

const EXPECTED_STAGES = {
  S1: 'stage:charter',
  S2: 'stage:verify-skill',
  S3: 'stage:verify-smoke',
  S4: 'stage:author-schema',
  S5: 'stage:package-scan',
  S6: 'stage:doc-criteria',
  S7: 'stage:dop-solver',
  S8: 'stage:field-solver',
  S9: 'stage:hda-slots',
  S10: 'stage:field-map',
  S11: 'stage:carrier',
  S12: 'stage:code-pool',
  S13: 'stage:migration-engine',
  S14: 'stage:appearance-gen',
  S15: 'stage:theme-inject',
  S16: 'stage:cleanup',
  S17: 'stage:native-poc',
  S18: 'stage:cook-integration',
  S19: 'stage:bootstrap-gate',
  S20: 'stage:isolation-verify',
  S21: 'stage:skin-parity',
  S22: 'stage:fleet-verify',
  S23: 'stage:author-artifacts',
  S24: 'stage:issue-orchestration',
}

const EXPECTED_EDGE_COUNT = 44

function runCli(...args) {
  return spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
  })
}

describe('S24 · sync-migration-issues.mjs::buildIssueGraph', () => {
  it('导出 ESM 纯函数 buildIssueGraph，调用两次结果深等且不共享可变引用', async () => {
    const mod = await import(SCRIPT_URL.href)
    assert.equal(typeof mod.buildIssueGraph, 'function')

    const a = mod.buildIssueGraph()
    const b = mod.buildIssueGraph()
    assert.deepEqual(a, b)
    assert.notEqual(a, b)
    assert.notEqual(a.issues, b.issues)
    assert.notEqual(a.issues[0], b.issues[0])
    a.issues[0].title = 'MUTATED'
    a.issues[0].labels.push('MUTATED')
    assert.deepEqual(mod.buildIssueGraph(), b)
  })

  it('输出 24 个工单草案，编号 S1..S24 顺序唯一且标题逐字对齐', async () => {
    const { buildIssueGraph } = await import(SCRIPT_URL.href)
    const graph = buildIssueGraph()
    assert.equal(graph.count, 24)
    assert.equal(graph.issues.length, 24)
    assert.deepEqual(graph.issues.map((i) => i.id), Object.keys(EXPECTED_DEPS))
    assert.deepEqual(
      graph.issues.map((i) => i.number),
      Array.from({ length: 24 }, (_, i) => i + 1),
    )
    for (const issue of graph.issues) {
      assert.equal(issue.title, EXPECTED_TITLES[issue.id])
    }
  })

  it('24 条验收命令逐字一致（草案字段、正文与 dry-run 输出三处对账）', async () => {
    const { buildIssueGraph } = await import(SCRIPT_URL.href)
    const graph = buildIssueGraph()
    const r = runCli('--dry-run')
    assert.equal(r.status, 0, r.stderr)
    for (const [id, expected] of Object.entries(EXPECTED_ACCEPTANCE)) {
      const issue = graph.issues.find((i) => i.id === id)
      assert.ok(issue, `缺 ${id}`)
      assert.equal(issue.acceptance, expected, `${id}.acceptance`)
      assert.ok(issue.body.includes(`验收命令：\`${expected}\``), `${id}.body 验收命令`)
      assert.ok(
        r.stdout.includes(`${id}|`) && r.stdout.includes(`验收:${expected}`),
        `${id} dry-run 验收命令`,
      )
    }
  })

  it('依赖边与唯一真源逐条一致，边可从 blockedBy/blocks 双向对账且无环', async () => {
    const { buildIssueGraph } = await import(SCRIPT_URL.href)
    const graph = buildIssueGraph()
    const byId = new Map(graph.issues.map((i) => [i.id, i]))
    const expectedEdges = []
    for (const [id, deps] of Object.entries(EXPECTED_DEPS)) {
      assert.deepEqual(byId.get(id).deps, deps, `${id}.deps`)
      assert.deepEqual(byId.get(id).blockedBy, deps, `${id}.blockedBy`)
      for (const dep of deps) {
        assert.ok(byId.has(dep), `${id} 依赖的 ${dep} 必须存在`)
        expectedEdges.push(`${dep}->${id}`)
      }
    }
    assert.deepEqual(
      graph.edges.map((e) => `${e.from}->${e.to}`),
      expectedEdges,
    )
    assert.equal(graph.edges.length, EXPECTED_EDGE_COUNT)
    assert.equal(graph.edges.length, Object.values(EXPECTED_DEPS).reduce((n, d) => n + d.length, 0))
    for (const issue of graph.issues) {
      const downstream = graph.issues
        .filter((candidate) => candidate.deps.includes(issue.id))
        .map((candidate) => candidate.id)
      assert.deepEqual(issue.blocks, downstream, `${issue.id}.blocks`)
    }
    // 拓扑序：每条边的上游下标必须小于下游下标
    const order = new Map(graph.issues.map((i, idx) => [i.id, idx]))
    for (const edge of graph.edges) {
      assert.ok(order.get(edge.from) < order.get(edge.to), `${edge.from}->${edge.to} 违反拓扑序`)
    }
    // S24 依赖 S1、S23（与工单依赖声明一致）
    assert.deepEqual(byId.get('S24').deps, ['S1', 'S23'])
  })

  it('每张草案覆盖编号/标题/目标/阻塞边/里程碑与阶段标签/验收命令/范围外与全局禁令摘要', async () => {
    const { buildIssueGraph } = await import(SCRIPT_URL.href)
    const graph = buildIssueGraph()
    assert.equal(graph.milestone, 'milestone:migration-1')
    for (const issue of graph.issues) {
      for (const key of ['id', 'number', 'title', 'goal', 'deps', 'blockedBy', 'blocks', 'labels', 'acceptance', 'outOfScope', 'globalRules', 'body']) {
        assert.ok(issue[key] !== undefined && issue[key] !== '', `${issue.id} 缺字段 ${key}`)
      }
      assert.ok(issue.labels.includes('milestone:migration-1'), `${issue.id} 缺里程碑标签`)
      assert.ok(issue.labels.includes(EXPECTED_STAGES[issue.id]), `${issue.id} 阶段标签不符`)
      assert.ok(issue.acceptance.includes('node') || issue.acceptance.includes('cargo'), `${issue.id} 验收命令不具体`)
      for (const line of [
        issue.id,
        issue.title,
        'milestone:migration-1',
        '依赖阻塞边',
        '验收命令',
        '范围外',
        '全局禁令',
      ]) {
        assert.ok(issue.body.includes(line), `${issue.id}.body 缺「${line}」`)
      }
    }
  })

  it('范围外与全局禁令摘要覆盖全部硬约束：dry-run/双隔离根/8201/GitHub 零网络', async () => {
    const { buildIssueGraph } = await import(SCRIPT_URL.href)
    const graph = buildIssueGraph()
    const out = graph.outOfScope.join('\n')
    const rules = graph.globalRules.join('\n')
    for (const term of ['8201', 'dry-run', '双隔离根', 'GitHub Issues', 'push', 'sop/trails.log', 'contract-11']) {
      assert.ok(out.includes(term), `范围外摘要缺「${term}」`)
    }
    for (const term of ['不弱化', '先写失败测试', 'dry-run', 'AZIYA_DATA_ROOT', 'AZIYA_PRIVATE_ROOT', '8201', 'GitHub API', '零网络', 'contract-11']) {
      assert.ok(rules.includes(term), `全局禁令摘要缺「${term}」`)
    }
    for (const issue of graph.issues) {
      assert.ok(issue.outOfScope.length > 0 && issue.globalRules.length > 0)
    }
  })

  it('默认 --dry-run 打印 ISSUES=24 / EDGES=44 与 S1..S24 条目且 exit=0', () => {
    const r = runCli('--dry-run')
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /ISSUES=24/)
    assert.match(r.stdout, /EDGES=44/)
    for (const id of Object.keys(EXPECTED_DEPS)) {
      assert.match(r.stdout, new RegExp(`\\b${id}\\b`))
    }
    assert.ok(!r.stdout.includes('GITHUB_API_CALL'))
    // 不带参数默认也是 dry-run
    const bare = runCli()
    assert.equal(bare.status, 0, bare.stderr)
    assert.match(bare.stdout, /ISSUES=24/)
  })

  it('非 dry-run 必须显式确认门槛且默认拒绝，任何模式都不调用 GitHub API、脚本零网络依赖', () => {
    const applyOnly = runCli('--apply')
    assert.notEqual(applyOnly.status, 0)
    assert.match(applyOnly.stdout + applyOnly.stderr, /CONFIRMATION=REQUIRED|确认/)

    const applyConfirm = runCli('--apply', '--confirm')
    assert.notEqual(applyConfirm.status, 0)
    assert.match(applyConfirm.stdout + applyConfirm.stderr, /APPLY=DENIED|不调用 GitHub API|不实际/)
    assert.ok(!applyConfirm.stdout.includes('GITHUB_API_CALL'))

    const unknown = runCli('--bogus')
    assert.notEqual(unknown.status, 0)

    const src = fs.readFileSync(SCRIPT_PATH, 'utf8')
    for (const forbidden of ['api.github.com', 'octokit', 'node:http', 'node:https', "from 'http'", "from 'https'", 'node:net', 'XMLHttpRequest']) {
      assert.ok(!src.includes(forbidden), `脚本不得包含网络实写符号：${forbidden}`)
    }
    assert.ok(!/\bfetch\s*\(/.test(src), '脚本不得调用 fetch')
  })
})

describe('S24 · PACKAGE-CONTRACT §9.4 r38 加法修订与副本同步', () => {
  const MASTER = path.join(ROOT, 'node-packages', 'PACKAGE-CONTRACT.md')

  it('首屏仍为 contract-11，r38 严格追加在 r37 之后且写明迁移/插槽/外观档规则', () => {
    const text = fs.readFileSync(MASTER, 'utf8')
    assert.match(text, /^> 契约版本：`contract-11`/m)
    assert.match(text, /> r37 · 2026-12-30 ·[\s\S]*\n> r38 · 2026-12-30 ·/)
    const r38 = text.match(/^> r38 · .*$/m)?.[0] ?? ''
    for (const key of ['纯加法', '默认 dry-run', '双隔离根', '8201', 'HDA 四类插槽', '四档闭表', '白名单', '作用域注入', '档外判红', '§9.4']) {
      assert.ok(r38.includes(key), `r38 台账缺：${key}`)
    }
    // 不删不重排既有 r37
    const r37 = text.match(/^> r37 · .*$/m)?.[0] ?? ''
    for (const key of ['纯加法', '一份通用 HDA', '四档', '档名闭表', '白名单', '作用域注入', '档外判红']) {
      assert.ok(r37.includes(key), `r37 台账被改动，缺：${key}`)
    }
  })

  it('§9.4 写明自动迁移引擎、HDA 四类插槽与四档外观档规则', () => {
    const text = fs.readFileSync(MASTER, 'utf8')
    const start = text.indexOf('### 9.4 HDA 资产模型')
    const end = text.indexOf('## 10. 后端连接标准')
    assert.ok(start > 0 && end > start)
    const sec = text.slice(start, end)
    for (const key of [
      '自动迁移引擎',
      '默认 dry-run',
      '双隔离根',
      'AZIYA_DATA_ROOT',
      'AZIYA_PRIVATE_ROOT',
      '不碰 8201',
      'HDA 四类插槽',
      'panel',
      'port',
      'appearance',
      'behavior',
      '四档闭表',
      '白名单',
      '作用域注入',
      '档外判红',
    ]) {
      assert.ok(sec.includes(key), `§9.4 缺：${key}`)
    }
  })

  it('仓内所有包内契约副本与主件逐字一致（r38 已同步，不含安装目录）', () => {
    const master = fs.readFileSync(MASTER, 'utf8')
    assert.ok(master.includes('\n> r38 · 2026-12-30 ·'))
    const pkgRoot = path.join(ROOT, 'node-packages')
    const copies = []
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.name === 'PACKAGE-CONTRACT.md' && full !== MASTER) copies.push(full)
      }
    }
    walk(pkgRoot)
    assert.ok(copies.length >= 36, `副本数量异常：${copies.length}`)
    for (const file of copies) {
      assert.equal(fs.readFileSync(file, 'utf8'), master, `陈旧副本：${path.relative(ROOT, file)}`)
    }
  })
})
