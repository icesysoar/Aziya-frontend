#!/usr/bin/env node
// sync-houdini-issues.mjs — T11 GitHub Issues 编排同步（后收）
//
// 把 T1–T11 转成带阻塞边与里程碑标签的 Issues 草案，供主 Agent 审核后再决定提交。
// 硬门槛：默认 dry-run 只打印草案；非 dry-run 必须 --apply --confirm 且仍然拒绝实际
// 创建/修改 GitHub Issues —— 本脚本零 import 网络模块、零 fetch、零 GitHub API 调用。
//
// 用法：
//   node scripts/sync-houdini-issues.mjs --dry-run        # 默认，exit=0，打印 11 条草案
//   node scripts/sync-houdini-issues.mjs --apply          # 拒绝：CONFIRMATION=REQUIRED，exit=2
//   node scripts/sync-houdini-issues.mjs --apply --confirm # 拒绝：APPLY=DENIED，exit=2，仅打印草案

export const MILESTONE = 'milestone:houdini-solver-1'

export const OUT_OF_SCOPE = [
  '不做物理级 3D 流体/火焰实时模拟与 GPU 渲染（T1 裁定明确排除）',
  '不接私有云',
  '不把应用壳重写为 Rust（T10 仅 std-only 求解器内核 PoC）',
  '不改 8201 已装实例',
  '不碰并发会话在途改动（.gitignore、real-chat-result.json、src/public/public/logo.svg、src/h6-v6-canonical-registration.test.ts、src/workspace-hygiene-guard.test.ts）',
  '不改 sop/trails.log；不变更契约版本号（保持 contract-11）',
]

export const GLOBAL_RULES = [
  '不弱化既有断言；不为迁就实现改测试；每票先写失败测试再写实现（RED→GREEN）',
  '不破坏老工作流逐字节行为（无 __carrier__ 的旧路径原样保留）',
  '不绕过 contract-11 契约与仓内三处版本锁',
  '不杀 8201 进程',
  '不未经用户确认 push 或创建/修改 GitHub Issues；绝不实际调用 GitHub API、绝不发网络请求',
  '本轮子 Agent 不 commit（主 Agent 复跑验收后单任务单提交）',
]

// 唯一真源：编号 / 标题 / 目标 / 依赖阻塞边 / 阶段标签 / 验收命令 / 票级范围外摘要
const TICKETS = [
  {
    id: 'T1',
    title: '重开时间/模拟维度裁定',
    goal: '裁定纳入离散时间步求解器（离散帧/步推进、确定性求值与状态累积），明确排除物理级 3D 流体/火焰实时模拟与 GPU 渲染，结论写回 docs/ROADMAP.md §2 A3。',
    deps: [],
    stage: 'stage:charter',
    acceptance: `cd Aziya_frontend && node -e "const s=require('fs').readFileSync('docs/ROADMAP.md','utf8');if(!s.includes('离散时间步求解器'))process.exit(1)"`,
    outOfScope: '不立项物理级 3D 流体/火焰实时模拟与 GPU 渲染；排除项不再纠结。',
  },
  {
    id: 'T2',
    title: '载体消费 RED 用例',
    goal: '以对话输入→point 属性→引擎消费的 RED 证据与特征化用例锁定载体消费缺口与老输出逐字节基线。',
    deps: [],
    stage: 'stage:red-evidence',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts core-execution-engine-carrier`,
    outOfScope: '只立 RED 证据与特征化用例，不改写既有引擎断言。',
  },
  {
    id: 'T3',
    title: '统一粒子属性 Schema',
    goal: '新增 normalize_event_to_point / events_to_carrier，把六工作流事件归一到 aziya.geo.v1 point 属性。',
    deps: [],
    stage: 'stage:schema',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts core-particle-schema`,
    outOfScope: '只做属性 Schema 与六工作流归一，不接入 cook 执行路径。',
  },
  {
    id: 'T4',
    title: '粒子生命周期步进器',
    goal: '新增 step_particles / step_particles_many，实现 age 递增、P += v*dt、weight 线性衰减、超寿命终止与确定性重放。',
    deps: ['T3'],
    stage: 'stage:solver-core',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts core-particle-solver`,
    outOfScope: '离散时间步确定性步进，不做连续介质物理与 GPU 渲染。',
  },
  {
    id: 'T5',
    title: '烟雾/火焰密度场',
    goal: '新增 advect_density / inject_density_sources，实现守恒型一阶迎风平流、源注入、非负性与确定性重放。',
    deps: ['T4'],
    stage: 'stage:field-solver',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts core-field-solver`,
    outOfScope: '仅离散密度场平流数据层，不做物理级 3D 流体实时模拟与 GPU 渲染。',
  },
  {
    id: 'T6',
    title: '六包事件适配层',
    goal: '新增 map_workflow_event / adapt_workflow_event，六包只读事件适配、包名分派与未知工作流显式报错。',
    deps: ['T3'],
    stage: 'stage:adapters',
    acceptance: `cd Aziya_frontend && node -e "const s=require('fs').readFileSync('src/core-workflow-adapters.ts','utf8');for(const p of ['dsh','chat','evox','workbuddy','trae','orca'])if(!s.includes(p))process.exit(1)"`,
    outOfScope: '只读适配层，不直接改包内业务事件语义，不接私有云。',
  },
  {
    id: 'T7',
    title: 'cook 路径接入求解器',
    goal: 'cook 路径单点接入 step_particles，老输出（无 __carrier__）逐字节不变。',
    deps: ['T2', 'T4'],
    stage: 'stage:cook-integration',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts core-execution-engine-carrier`,
    outOfScope: '单点接线不改 cook 七语义，不破坏老工作流逐字节行为。',
  },
  {
    id: 'T8',
    title: 'EvoX 垂直切片贯通',
    goal: '把 T6 六包只读事件适配层与 T7 cook 求解器接入串成 EvoX 垂直切片，端到端贯通事件→属性→cook 步进。',
    deps: ['T6', 'T7'],
    stage: 'stage:evox-slice',
    acceptance: `cd EvoX && npm run check && node scripts/test-upstream-data.mjs`,
    outOfScope: '仅垂直切片贯通与验证，不扩包契约、不重写壳为 Rust。',
  },
  {
    id: 'T9',
    title: '烟雾/火焰/轴体视图',
    goal: '新增 renderSmokeFlameAxes，交付烟雾/火焰密度与会话-工作区-时间三轴可渲染视图描述契约。',
    deps: ['T5', 'T8'],
    stage: 'stage:viewport',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts ui-particle-viewport`,
    outOfScope: '只交付可渲染视图描述契约，不做物理级实时 GPU 渲染。',
  },
  {
    id: 'T10',
    title: 'Rust 求解器内核 PoC',
    goal: 'native/solver-core 以 std-only 实现与 T4 逐位等价的确定性粒子步进内核与 10k 基准。',
    deps: ['T4'],
    stage: 'stage:native-poc',
    acceptance: `cd Aziya_frontend/native/solver-core && cargo test -- --nocapture`,
    outOfScope: 'PoC 离线零外部依赖，不把应用壳重写为 Rust、不接私有云。',
  },
  {
    id: 'T11',
    title: 'GitHub Issues 编排同步',
    goal: '新增 scripts/sync-houdini-issues.mjs::buildIssueGraph，把 T1–T11 转成带阻塞边与里程碑标签的 Issues 草案供主 Agent 审核；默认 dry-run 只打印，非 dry-run 显式确认门槛且绝不调用 GitHub API。',
    deps: ['T1', 'T8', 'T9', 'T10'],
    stage: 'stage:issue-orchestration',
    acceptance: `cd Aziya_frontend && node scripts/sync-houdini-issues.mjs --dry-run`,
    outOfScope: '绝不实际创建/修改 GitHub Issues、绝不 push、绝不发网络请求；不 commit、不改 sop/trails.log。',
  },
]

function buildBody(issue) {
  return [
    `## [${issue.id}] ${issue.title}`,
    '',
    `- 编号：${issue.id}（#${issue.number}）`,
    `- 标题：[${issue.id}] ${issue.title}`,
    `- 目标：${issue.goal}`,
    `- 依赖阻塞边：blockedBy=[${issue.blockedBy.join(', ')}] → blocks=[${issue.blocks.join(', ')}]`,
    `- 里程碑标签：${issue.labels.join(', ')}`,
    `- 验收命令：\`${issue.acceptance}\``,
    `- 范围外：${issue.outOfScope}`,
    `- 全局禁令摘要：${issue.globalRules}`,
  ].join('\n')
}

/**
 * buildIssueGraph — 纯函数：把 T1–T11 唯一真源构造成 Issues 编排图。
 * 每次调用返回全新对象/数组，调用方修改返回值不影响后续调用。
 * 零文件 I/O、零网络、零时间/随机依赖。
 */
export function buildIssueGraph() {
  const byId = new Map(TICKETS.map((t) => [t.id, t]))
  const edges = []
  const blocksMap = new Map(TICKETS.map((t) => [t.id, []]))

  for (const ticket of TICKETS) {
    for (const dep of ticket.deps) {
      if (!byId.has(dep)) throw new Error(`未知阻塞依赖: ${ticket.id} -> ${dep}`)
      edges.push({ from: dep, to: ticket.id, blocks: ticket.id, blockedBy: dep })
      blocksMap.get(dep).push(ticket.id)
    }
  }

  const issues = TICKETS.map((ticket, index) => {
    const labels = [MILESTONE, ticket.stage]
    const deps = [...ticket.deps]
    const blockedBy = [...ticket.deps]
    const blocks = [...blocksMap.get(ticket.id)]
    const outOfScope = `${ticket.outOfScope} ${OUT_OF_SCOPE.join('；')}`
    const globalRules = GLOBAL_RULES.join('；')
    const issue = {
      id: ticket.id,
      number: index + 1,
      title: ticket.title,
      goal: ticket.goal,
      deps,
      blockedBy,
      blocks,
      labels,
      acceptance: ticket.acceptance,
      outOfScope,
      globalRules,
      body: '',
    }
    issue.body = buildBody(issue)
    return issue
  })

  return {
    milestone: MILESTONE,
    count: issues.length,
    edges,
    issues,
    outOfScope: [...OUT_OF_SCOPE],
    globalRules: [...GLOBAL_RULES],
  }
}

function printDraft(graph) {
  console.log('[sync-houdini-issues] DRY-RUN — 仅打印草案，不调用 GitHub API')
  console.log(`MILESTONE=${graph.milestone}`)
  console.log(`ISSUES=${graph.count}`)
  console.log(`EDGES=${graph.edges.length}`)
  for (const issue of graph.issues) {
    const stage = issue.labels.find((l) => l.startsWith('stage:'))
    console.log(`${issue.id}|[${issue.id}] ${issue.title}|blockedBy=[${issue.blockedBy}]|blocks=[${issue.blocks}]|${stage}|验收:${issue.acceptance}`)
  }
  console.log('范围外: 不做物理级 3D 流体/火焰实时模拟与 GPU 渲染、不接私有云、不重写壳为 Rust、不改 8201 已装实例')
  console.log('全局禁令: 不弱化断言/先红后绿/老输出逐字节不变/不绕过 contract-11/不杀 8201/不 push 或创建修改 GitHub Issues/不 commit/零网络')
  console.log('REVIEW_ONLY=1（主 Agent 审核后再决定是否提交；本脚本不创建/修改 GitHub Issues）')
}

const ALLOWED_FLAGS = new Set(['--dry-run', '--apply', '--confirm'])
const argv = process.argv.slice(2)
const unknown = argv.filter((a) => !ALLOWED_FLAGS.has(a))

if (unknown.length > 0) {
  console.error(`USAGE=ERROR 未知参数: ${unknown.join(' ')}`)
  console.error('用法: node scripts/sync-houdini-issues.mjs [--dry-run] | [--apply --confirm（仍被策略拒绝）]')
  process.exit(2)
}

const graph = buildIssueGraph()

if (argv.includes('--apply')) {
  if (!argv.includes('--confirm')) {
    console.error('CONFIRMATION=REQUIRED 非 dry-run 模式必须显式提供 --apply --confirm；默认拒绝')
    process.exit(2)
  }
  console.error('APPLY=DENIED 本脚本按 T11 硬约束不调用 GitHub API、不创建/修改 GitHub Issues、不 push；仅输出草案供主 Agent 审核')
  printDraft(graph)
  process.exit(2)
}

printDraft(graph)
