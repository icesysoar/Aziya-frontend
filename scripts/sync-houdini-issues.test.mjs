// T11 GitHub Issues 编排同步（后收）—— 先写失败测试，后写实现。
// 纯函数 buildIssueGraph 与 dry-run / 确认门槛的行为契约锁定。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const SCRIPT_URL = new URL('./sync-houdini-issues.mjs', import.meta.url)
const SCRIPT_PATH = fileURLToPath(SCRIPT_URL)

// 唯一真源（与工单 T1–T11 的依赖边逐字对齐）
const EXPECTED_DEPS = {
  T1: [],
  T2: [],
  T3: [],
  T4: ['T3'],
  T5: ['T4'],
  T6: ['T3'],
  T7: ['T2', 'T4'],
  T8: ['T6', 'T7'],
  T9: ['T5', 'T8'],
  T10: ['T4'],
  T11: ['T1', 'T8', 'T9', 'T10'],
}

const EXPECTED_TITLES = {
  T1: '重开时间/模拟维度裁定',
  T2: '载体消费 RED 用例',
  T3: '统一粒子属性 Schema',
  T4: '粒子生命周期步进器',
  T5: '烟雾/火焰密度场',
  T6: '六包事件适配层',
  T7: 'cook 路径接入求解器',
  T8: 'EvoX 垂直切片贯通',
  T9: '烟雾/火焰/轴体视图',
  T10: 'Rust 求解器内核 PoC',
  T11: 'GitHub Issues 编排同步',
}

// 验收命令唯一真源（编排提示词原样字符串，逐字锁定）
const EXPECTED_ACCEPTANCE = {
  T1: `cd Aziya_frontend && node -e "const s=require('fs').readFileSync('docs/ROADMAP.md','utf8');if(!s.includes('离散时间步求解器'))process.exit(1)"`,
  T2: `cd Aziya_frontend && node src/dev-vitest-run.ts core-execution-engine-carrier`,
  T3: `cd Aziya_frontend && node src/dev-vitest-run.ts core-particle-schema`,
  T4: `cd Aziya_frontend && node src/dev-vitest-run.ts core-particle-solver`,
  T5: `cd Aziya_frontend && node src/dev-vitest-run.ts core-field-solver`,
  T6: `cd Aziya_frontend && node -e "const s=require('fs').readFileSync('src/core-workflow-adapters.ts','utf8');for(const p of ['dsh','chat','evox','workbuddy','trae','orca'])if(!s.includes(p))process.exit(1)"`,
  T7: `cd Aziya_frontend && node src/dev-vitest-run.ts core-execution-engine-carrier`,
  T8: `cd EvoX && npm run check && node scripts/test-upstream-data.mjs`,
  T9: `cd Aziya_frontend && node src/dev-vitest-run.ts ui-particle-viewport`,
  T10: `cd Aziya_frontend/native/solver-core && cargo test -- --nocapture`,
  T11: `cd Aziya_frontend && node scripts/sync-houdini-issues.mjs --dry-run`,
}

function runCli(...args) {
  return spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    encoding: 'utf8',
    timeout: 30000,
  })
}

describe('T11 · sync-houdini-issues.mjs::buildIssueGraph', () => {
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

  it('输出 11 个工单草案，编号 T1..T11 顺序唯一且标题逐字对齐', async () => {
    const { buildIssueGraph } = await import(SCRIPT_URL.href)
    const graph = buildIssueGraph()
    assert.equal(graph.count, 11)
    assert.equal(graph.issues.length, 11)
    assert.deepEqual(graph.issues.map((i) => i.id), Object.keys(EXPECTED_DEPS))
    assert.deepEqual(graph.issues.map((i) => i.number), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
    for (const issue of graph.issues) {
      assert.equal(issue.title, EXPECTED_TITLES[issue.id])
    }
  })

  it('11 条验收命令与编排提示词原样字符串逐字一致（草案字段、正文与 dry-run 输出三处对账）', async () => {
    const { buildIssueGraph } = await import(SCRIPT_URL.href)
    const graph = buildIssueGraph()
    const r = runCli('--dry-run')
    assert.equal(r.status, 0, r.stderr)
    for (const [id, expected] of Object.entries(EXPECTED_ACCEPTANCE)) {
      const issue = graph.issues.find((i) => i.id === id)
      assert.ok(issue, `缺 ${id}`)
      assert.equal(issue.acceptance, expected, `${id}.acceptance`)
      assert.ok(issue.body.includes(`验收命令：\`${expected}\``), `${id}.body 验收命令`)
      assert.ok(r.stdout.includes(`${id}|`) && r.stdout.includes(`验收:${expected}`), `${id} dry-run 验收命令`)
    }
  })

  it('阻塞边与唯一真源逐条一致，边可从 blockedBy/blocks 双向对账且无环', async () => {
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
  })

  it('每张草案覆盖编号/标题/目标/阻塞边/里程碑与阶段标签/验收命令/范围外与全局禁令摘要', async () => {
    const { buildIssueGraph } = await import(SCRIPT_URL.href)
    const graph = buildIssueGraph()
    assert.equal(graph.milestone, 'milestone:houdini-solver-1')
    for (const issue of graph.issues) {
      for (const key of ['id', 'number', 'title', 'goal', 'deps', 'blockedBy', 'blocks', 'labels', 'acceptance', 'outOfScope', 'globalRules', 'body']) {
        assert.ok(issue[key] !== undefined && issue[key] !== '', `${issue.id} 缺字段 ${key}`)
      }
      assert.ok(issue.labels.includes('milestone:houdini-solver-1'), `${issue.id} 缺里程碑标签`)
      assert.ok(issue.labels.some((l) => l.startsWith('stage:')), `${issue.id} 缺阶段标签`)
      assert.ok(issue.acceptance.includes('node') || issue.acceptance.includes('cargo') || issue.acceptance.includes('grep'), `${issue.id} 验收命令不具体`)
      for (const line of [
        issue.id,
        issue.title,
        'milestone:houdini-solver-1',
        '依赖阻塞边',
        '验收命令',
        '范围外',
        '全局禁令',
      ]) {
        assert.ok(issue.body.includes(line), `${issue.id}.body 缺「${line}」`)
      }
    }
  })

  it('范围外与全局禁令摘要覆盖全部硬约束，且不越界到 GitHub 实写', async () => {
    const { buildIssueGraph } = await import(SCRIPT_URL.href)
    const graph = buildIssueGraph()
    const out = graph.outOfScope.join('\n')
    const rules = graph.globalRules.join('\n')
    for (const term of ['物理级 3D 流体', 'GPU 渲染', '私有云', 'Rust', '8201']) {
      assert.ok(out.includes(term), `范围外摘要缺「${term}」`)
    }
    for (const term of ['不弱化', 'contract-11', '8201', 'push', 'GitHub Issues', '先写失败测试']) {
      assert.ok(rules.includes(term), `全局禁令摘要缺「${term}」`)
    }
    for (const issue of graph.issues) {
      assert.ok(issue.outOfScope.length > 0 && issue.globalRules.length > 0)
    }
  })

  it('默认 --dry-run 打印 ISSUES=11 与 T1..T11 条目且 exit=0', () => {
    const r = runCli('--dry-run')
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /ISSUES=11/)
    for (const id of Object.keys(EXPECTED_DEPS)) {
      assert.match(r.stdout, new RegExp(`\\b${id}\\b`))
    }
    assert.ok(!r.stdout.includes('GITHUB_API_CALL'))
  })

  it('非 dry-run 必须显式确认门槛且默认拒绝，任何模式都不调用 GitHub API', () => {
    const applyOnly = runCli('--apply')
    assert.notEqual(applyOnly.status, 0)
    assert.match(applyOnly.stdout + applyOnly.stderr, /CONFIRMATION=REQUIRED|确认/)

    const applyConfirm = runCli('--apply', '--confirm')
    assert.notEqual(applyConfirm.status, 0)
    assert.match(applyConfirm.stdout + applyConfirm.stderr, /APPLY=DENIED|不调用 GitHub API|不实际/)
    assert.ok(!applyConfirm.stdout.includes('GITHUB_API_CALL'))
  })
})
