#!/usr/bin/env node
// sync-migration-issues.mjs — S24 GitHub Issues 编排同步（后收）
//
// 把 S1–S24 转成带依赖阻塞边与里程碑标签的 Issues 草案，供主 Agent 审核后再决定提交。
// 硬门槛：默认 dry-run 只打印草案；非 dry-run 必须 --apply --confirm 且仍然拒绝实际
// 创建/修改 GitHub Issues —— 本脚本零 import 网络模块、零 fetch、零 GitHub API 调用。
//
// 用法：
//   node scripts/sync-migration-issues.mjs --dry-run        # 默认，exit=0，打印 24 条草案
//   node scripts/sync-migration-issues.mjs --apply          # 拒绝：CONFIRMATION=REQUIRED，exit=2
//   node scripts/sync-migration-issues.mjs --apply --confirm # 拒绝：APPLY=DENIED，exit=2，仅打印草案
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const MILESTONE = 'milestone:migration-1'

export const OUT_OF_SCOPE = [
  '不创建/修改真实 GitHub Issues、不 push、不发任何网络请求（纯草案）',
  '不改 8201 已装实例：不启动、不重启、不顶掉、不按进程名杀 8201 装机实例',
  '自动迁移引擎只支持 dry-run：不写旧包目录、不写真实 node-packages、不写安装目录与 resources/app.asar、不改真实用户数据根',
  '不半隔离：隔离根必须同时给出 AZIYA_DATA_ROOT 与 AZIYA_PRIVATE_ROOT（双隔离根）',
  '不碰并发在途 3 文件（.gitignore、src/h6-v6-canonical-registration.test.ts、src/workspace-hygiene-guard.test.ts）与误删待恢复文件',
  '不改 sop/trails.log；不变更契约版本号（保持 contract-11）；不改生产逻辑',
]

export const GLOBAL_RULES = [
  '不弱化既有断言；不为迁就实现改测试；每票先写失败测试再写实现（RED→GREEN）',
  '不破坏老工作流逐字节行为；不绕过 contract-11 契约与仓内版本锁',
  '自动迁移默认 dry-run；只在同时给出 AZIYA_DATA_ROOT 与 AZIYA_PRIVATE_ROOT 的双隔离根生效，缺一判红',
  '不碰 8201、不写安装目录、不触发 shell_shell_restart；求值期零写盘/联网/定时',
  '绝不实际调用 GitHub API、零网络、不创建或修改 GitHub Issues；不未经用户确认 push',
  '本轮子 Agent 不 commit（主 Agent 复跑验收后单任务单提交）',
]

// 唯一真源：编号 / 标题 / 目标 / 依赖阻塞边 / 阶段标签 / 验收命令 / 票级范围外摘要
const TICKETS = [
  {
    id: 'S1',
    title: '通用代码节点池与自动迁移边界（§1 加法条款）',
    goal: 'CLAUDE.md §1 写入加法条款：壳承接业务前后端通用运行面与壳级通用模块化代码节点池、自动迁移引擎；自动迁移默认 dry-run、双隔离根、不写安装目录/真实数据根、不碰 8201 装机实例。',
    deps: [],
    stage: 'stage:charter',
    acceptance: `cd Aziya_frontend && node -e "const s=require('fs').readFileSync('CLAUDE.md','utf8');for(const k of ['通用模块化代码节点池','AZIYA_DATA_ROOT','AZIYA_PRIVATE_ROOT'])if(!s.includes(k))process.exit(1)"`,
    outOfScope: '只写边界条款，不改任何生产实现。',
  },
  {
    id: 'S2',
    title: '项目内验证 Skill 六段硬流程',
    goal: '项目内 verify-aziya Skill 固定 Precheck → Launch → Doctor → Drive → Evidence → Cleanup 六段硬流程，并明确隔离根与 8201 只读探活边界。',
    deps: [],
    stage: 'stage:verify-skill',
    acceptance: `cd Aziya_frontend && node -e "const s=require('fs').readFileSync('.workbuddy/skills/verify-aziya/SKILL.md','utf8');for(const k of ['Precheck','Launch','Doctor','Drive','Evidence','Cleanup'])if(!s.includes(k))process.exit(1)"`,
    outOfScope: '该目录被 .gitignore 忽略，仅本地留证；不冒充已入仓。',
  },
  {
    id: 'S3',
    title: '验证 Skill 校验器与五步隔离冒烟',
    goal: '新增 scripts/check-verify-skill.mjs 校验 SKILL.md 六段齐全有序，新增 scripts/run-verify-smoke.mjs 在隔离端口 + 双数据根 + 临时用户数据根上实跑五步冒烟并精确清理。',
    deps: ['S2'],
    stage: 'stage:verify-smoke',
    acceptance: `cd Aziya_frontend && node scripts/check-verify-skill.mjs && node scripts/run-verify-smoke.mjs`,
    outOfScope: '只做隔离后端冒烟，真 Electron UI 未实测并如实标注；不触碰 8201。',
  },
  {
    id: 'S4',
    title: '作者极简元数据 Schema',
    goal: '新增 src/author-metadata-schema.ts::parseAuthorManifest，解析作者极简清单四件事（需求、数据流转映射、外观档选择、白名单覆盖），越权或未知项显式判红。',
    deps: [],
    stage: 'stage:author-schema',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts author-metadata-schema`,
    outOfScope: '只做纯函数 Schema 与归一化，不读盘、不写盘、不联网。',
  },
  {
    id: 'S5',
    title: 'v2 包只读扫描器',
    goal: '新增 src/pkg-migration-scanner.ts::scanLegacyV2Packages，只读静态推导每个 v2 包的节点类型、端口、工作流与私有数据路径，不 import 包代码、不改包。',
    deps: [],
    stage: 'stage:package-scan',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts pkg-migration-scanner`,
    outOfScope: '只读扫描，不装载/求值/改动任何业务包，实扫数量按目录实数如实输出。',
  },
  {
    id: 'S6',
    title: '三份可校验文档判据器',
    goal: '新增 scripts/check-author-artifacts.mjs::verifyDocs 判据器与缺项负例自检（--self-test），文档未落地时明确 MISSING_DOCS 判 FAIL 不冒充通过。',
    deps: [],
    stage: 'stage:doc-criteria',
    acceptance: `cd Aziya_frontend && node scripts/check-author-artifacts.mjs --self-test`,
    outOfScope: '只做判据器与自检；三份文档正文由 S23 定稿。',
  },
  {
    id: 'S7',
    title: '离散 DOP 步进器',
    goal: '新增 src/core-dop-solver.ts::stepDop / stepDopFrames，复用 point 生命周期在 aziya.geo.v1 载体上做确定性离散节拍记账（dop.step / dop.time / dop.version / count）。',
    deps: [],
    stage: 'stage:dop-solver',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts core-dop-solver`,
    outOfScope: '纯函数确定性步进，不读时钟、不用随机数、不做物理级 3D 实时模拟。',
  },
  {
    id: 'S8',
    title: '密度场加法扩展',
    goal: '在 core-field-solver 上纯加法扩展 advectDensity 别名口径，保持既有平流/注入断言与老输出不变。',
    deps: [],
    stage: 'stage:field-solver',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts core-field-solver-density-alias`,
    outOfScope: '只做加法扩展与别名对齐，不重写既有场求解语义。',
  },
  {
    id: 'S9',
    title: 'HDA 四类插槽注册表',
    goal: '新增 src/hda-slot-registry.ts::resolveHdaSlots，按四类闭表插槽 panel/port/appearance/behavior 解析作者声明，槽类与槽 id 同时命中白名单，越权/歧义判红且输出深度冻结。',
    deps: ['S4'],
    stage: 'stage:hda-slots',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts hda-slot-registry`,
    outOfScope: '只做插槽登记与闭表解析，不另立白名单副本、不产出 CSS 声明。',
  },
  {
    id: 'S10',
    title: '六工作流数据流转映射表',
    goal: '新增 src/pkg-migration-map.ts::buildFieldMap，把作者数据流转声明编译为六个工作流各自的旧字段 → aziya.geo.v1 point 属性有序映射表。',
    deps: ['S4'],
    stage: 'stage:field-map',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts pkg-migration-map`,
    outOfScope: '只编译映射表，不改旧工作流包输出，缺项/重复/未知项显式判红。',
  },
  {
    id: 'S11',
    title: '旧输出转 aziya.geo.v1 粒子载体',
    goal: '新增 src/pkg-migration-carrier.ts::migrateToParticleCarrier，按 S10 映射表把旧工作流事件迁成并存的新载体，不改任何旧包输出。',
    deps: ['S4', 'S10'],
    stage: 'stage:carrier',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts pkg-migration-carrier`,
    outOfScope: '只产出并存载体，不做静默降级、不写盘。',
  },
  {
    id: 'S12',
    title: '壳级通用代码节点池与编码类型闭表',
    goal: '新增 src/core-code-node-pool.ts，定义六类编码类型闭表（json/text/array/math/date/codec）与 shell.code.<encoding>.<op> 登记类型，前后端同构、越权判红。',
    deps: ['S1'],
    stage: 'stage:code-pool',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts core-code-node-pool`,
    outOfScope: '只做壳设施层通用代码算子池，不新增具体业务节点类型、不导入包内代码。',
  },
  {
    id: 'S13',
    title: '一键迁移编排器（默认 dry-run）',
    goal: '新增 src/pkg-migration-engine.ts::runAutoMigration，串联扫描、映射、载体与 DOP 步进；默认 dry-run、显式 dryRun:false 判红、恒 written:false、迁移产物路径与旧包路径分离。',
    deps: ['S5', 'S7', 'S10', 'S11'],
    stage: 'stage:migration-engine',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts pkg-migration-engine`,
    outOfScope: '本票只支持 dry-run，不落盘、不改旧包、不写真实 node-packages 或真实用户数据根。',
  },
  {
    id: 'S14',
    title: '元数据驱动四套原版外观档生成',
    goal: '新增 src/hda-appearance-generator.ts，沿作者清单（S4）→ 四类插槽解析（S9）→ 壳内置四套原版外观基线，在白名单四格内合成外观档且不产出 CSS 声明。',
    deps: ['S4', 'S9'],
    stage: 'stage:appearance-gen',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts hda-appearance-generator`,
    outOfScope: '只在白名单内合成，不写硬编码色值、不定义私有 CSS 变量、不下放样式 DIY。',
  },
  {
    id: 'S15',
    title: '作用域注入与明/暗/高对比主题跟随',
    goal: '扩展 src/ui-hda-appearance-injector.ts，壳按 HDA 实例 id 前缀注入作用域样式（同 id 幂等、实例间互不串扰），颜色只走壳语义 token 并跟随明/暗/高对比主题。',
    deps: ['S14'],
    stage: 'stage:theme-inject',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts ui-hda-appearance-injector-theme`,
    outOfScope: '只做作用域注入与主题跟随，不写裸色值/私有变量、不改老工作流逐字节行为。',
  },
  {
    id: 'S16',
    title: '删包即净与回滚守卫',
    goal: '新增 src/pkg-migration-cleanup.ts::purgeMigratedPackage，纯函数计算删包清理（包目录/节点/工作流/私有数据/迁移产物）与 rollback（只删迁移产物），残留 0 且不真实删盘。',
    deps: ['S5', 'S13'],
    stage: 'stage:cleanup',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts pkg-migration-cleanup`,
    outOfScope: '只做状态迁移计算，不读/写/删真实磁盘，用户改过的图保留。',
  },
  {
    id: 'S17',
    title: 'Rust step_dop_rs 与 S7 等价确定性步进',
    goal: '在 native/solver-core 以 std-only 实现 step_dop_rs / step_dop_frames_rs，与 S7 stepDop 规范位串逐位等价并附黄金值测试。',
    deps: ['S7'],
    stage: 'stage:native-poc',
    acceptance: `cd Aziya_frontend/native/solver-core && cargo test -- --nocapture`,
    outOfScope: '仅离线确定性求解内核 PoC，不把壳重写为 Rust、不接私有云。',
  },
  {
    id: 'S18',
    title: 'cook 链单点接入 DOP 与通用代码节点池',
    goal: '在 core-execution-engine cook 链单点接入 stepDop 与壳级通用代码节点池执行，老输出逐字节不变。',
    deps: ['S7', 'S12'],
    stage: 'stage:cook-integration',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts core-execution-engine-dop`,
    outOfScope: '单点接线不改 cook 既有语义，不破坏老工作流逐字节行为。',
  },
  {
    id: 'S19',
    title: '启动自动扫描钩子 maybeAutoMigrate',
    goal: '新增 sys-package-bootstrap.ts::maybeAutoMigrate 并在启动链最小加法接线：默认关闭、幂等、仅显式开启且双隔离根齐备时触发 S13 dry-run。',
    deps: ['S13'],
    stage: 'stage:bootstrap-gate',
    acceptance: `cd Aziya_frontend && node src/dev-vitest-run.ts sys-package-bootstrap`,
    outOfScope: '默认关、不落盘、不改 8201、不触发 shell_shell_restart。',
  },
  {
    id: 'S20',
    title: '隔离实例 DSH 单包迁移冒烟与逐例比对',
    goal: '新增 scripts/verify-auto-migration.mjs，按六段硬流程在隔离实例（非 8201、双隔离根、临时用户数据根）实跑 DSH 单包自动迁移、逐例 oracle vs 载体比对与精确清理。',
    deps: ['S3', 'S13', 'S18', 'S19'],
    stage: 'stage:isolation-verify',
    acceptance: `cd Aziya_frontend && node scripts/verify-auto-migration.mjs --package dsh`,
    outOfScope: '不启动/顶掉 8201、不写安装目录与真实数据根、不按进程名杀进程；真 Electron 逐屏另由 S20-RT 留证。',
  },
  {
    id: 'S21',
    title: '四套原版外观档逐屏比对',
    goal: '新增 scripts/compare-original-skins.mjs，对 dsh / workbuddy / evox / trae 四档逐档独立比对与像素/样式取证，原版无对应元素如实标 N/A 不伪造 1:1。',
    deps: ['S14', 'S15', 'S20'],
    stage: 'stage:skin-parity',
    acceptance: `cd Aziya_frontend && node scripts/compare-original-skins.mjs --all`,
    outOfScope: '只读比对，不新起实例、不联网、不改原版仓与 8201。',
  },
  {
    id: 'S22',
    title: '全量迁移实机验证 verifyFleet',
    goal: '新增 scripts/verify-fleet-migration.mjs，在隔离实例实跑 34 基线包 + 6 工作台迁移舰队：逐例行为不变、删包即净、二次启动幂等、Rust 内核替换后迁移链仍通。',
    deps: ['S5', 'S13', 'S16', 'S17', 'S18', 'S19', 'S20'],
    stage: 'stage:fleet-verify',
    acceptance: `cd Aziya_frontend && node scripts/verify-fleet-migration.mjs --dry-run`,
    outOfScope: '仅接受 --dry-run（其他参数 exit=2）；真实 node-packages 与工作流文档逐字节零改动、不碰 8201。',
  },
  {
    id: 'S23',
    title: '三份可校验文档定稿',
    goal: '新增 scripts/render-author-docs.mjs::renderAuthorDocs（默认不写盘），定稿迁移验证脚本说明、作者元数据模板、HDA 插槽规范三份文档并经 check-author-artifacts 逐节校验通过。',
    deps: ['S3', 'S4', 'S6', 'S9', 'S13', 'S14', 'S20', 'S21', 'S22'],
    stage: 'stage:author-artifacts',
    acceptance: `cd Aziya_frontend && node scripts/check-author-artifacts.mjs`,
    outOfScope: '只渲染与校验已落账实现，不虚构未实现参数或路径。',
  },
  {
    id: 'S24',
    title: 'GitHub Issues 编排同步（S1–S24）',
    goal: '新增 scripts/sync-migration-issues.mjs::buildIssueGraph，把 S1–S24 转成带依赖阻塞边与里程碑标签的 Issues 草案供主 Agent 审核；默认 dry-run 只打印 24 条工单与依赖边数，非 dry-run 显式确认门槛且绝不调用 GitHub API。',
    deps: ['S1', 'S23'],
    stage: 'stage:issue-orchestration',
    acceptance: `cd Aziya_frontend && node scripts/sync-migration-issues.mjs --dry-run`,
    outOfScope: '绝不实际创建/修改 GitHub Issues、绝不 push、绝不发网络请求；不 commit、不改 sop/trails.log、不碰 8201。',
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
 * buildIssueGraph — 纯函数：把 S1–S24 唯一真源构造成 Issues 编排图。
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
  console.log('[sync-migration-issues] DRY-RUN — 仅打印草案，不调用 GitHub API')
  console.log(`MILESTONE=${graph.milestone}`)
  console.log(`ISSUES=${graph.count}`)
  console.log(`EDGES=${graph.edges.length}`)
  for (const issue of graph.issues) {
    const stage = issue.labels.find((l) => l.startsWith('stage:'))
    console.log(`${issue.id}|[${issue.id}] ${issue.title}|blockedBy=[${issue.blockedBy}]|blocks=[${issue.blocks}]|${stage}|验收:${issue.acceptance}`)
  }
  console.log('范围外: 不创建/修改真实 GitHub Issues、不 push、不改 8201、自动迁移仅 dry-run、双隔离根缺一判红、不改 sop/trails.log、保持 contract-11')
  console.log('全局禁令: 不弱化断言/先写失败测试/dry-run/AZIYA_DATA_ROOT+AZIYA_PRIVATE_ROOT/不碰 8201/不调用 GitHub API/零网络/不 commit')
  console.log('REVIEW_ONLY=1（主 Agent 审核后再决定是否提交；本脚本不创建/修改 GitHub Issues）')
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()

if (isMain) {
  const ALLOWED_FLAGS = new Set(['--dry-run', '--apply', '--confirm'])
  const argv = process.argv.slice(2)
  const unknown = argv.filter((a) => !ALLOWED_FLAGS.has(a))

  if (unknown.length > 0) {
    console.error(`USAGE=ERROR 未知参数: ${unknown.join(' ')}`)
    console.error('用法: node scripts/sync-migration-issues.mjs [--dry-run] | [--apply --confirm（仍被策略拒绝）]')
    process.exit(2)
  }

  const graph = buildIssueGraph()

  if (argv.includes('--apply')) {
    if (!argv.includes('--confirm')) {
      console.error('CONFIRMATION=REQUIRED 非 dry-run 模式必须显式提供 --apply --confirm；默认拒绝')
      process.exit(2)
    }
    console.error('APPLY=DENIED 本脚本按 S24 硬约束不调用 GitHub API、不创建/修改 GitHub Issues、不 push；仅输出草案供主 Agent 审核')
    printDraft(graph)
    process.exit(2)
  }

  printDraft(graph)
}
