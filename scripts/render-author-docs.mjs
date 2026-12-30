#!/usr/bin/env node
/**
 * S23：作者产物文档渲染器 —— renderAuthorDocs 产出三份文档并（可选）落盘。
 *
 * 事实来源（全部来自已落账实现的唯一真相源，不复制闭表、不编造）：
 *   · S4  src/author-metadata-schema.ts            —— 作者极简清单四字段 / 白名单 / 校验与归一化
 *   · S3  scripts/run-verify-smoke.mjs             —— 隔离后端冒烟六段流程
 *   · S9  src/hda-slot-registry.ts                 —— 四类 HDA 插槽闭表解析
 *   · S13 src/pkg-migration-engine.ts               —— 自动迁移 dry-run 编排
 *   · S14 src/hda-appearance-generator.ts           —— 作者清单 → HDA 外观档生成
 *   · S20 scripts/verify-auto-migration.mjs         —— 隔离实例自动迁移全链路
 *   · S21 scripts/compare-original-skins.mjs        —— 四套原版外观档独立比对
 *   · S22 scripts/verify-fleet-migration.mjs        —— 34 基线包 + 6 工作台舰队验证
 *   · H1/H8 src/hda-appearance-registry.ts          —— 四档闭表 / 变体 / 度量 / 语义 token 白名单
 *   · S6  scripts/check-author-artifacts.mjs        —— 三份文档的逐节判据
 *
 * 纪律：renderAuthorDocs 为纯函数，求值期零写盘 / 零联网 / 零定时，入参只读不改；
 * 落盘只经显式 write:true 或 CLI main；不写硬编码色值、不定义私有 CSS 变量。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AUTHOR_APPEARANCE_PROFILES,
  AUTHOR_DATA_FLOW_TARGETS,
  AUTHOR_WHITELIST_OVERRIDE_KEYS,
  validateAuthorManifest,
} from '../src/author-metadata-schema.ts'
import {
  HDA_ALLOWED_PANEL_VARIANTS,
  HDA_APPEARANCE_PROFILES,
  HDA_APPEARANCE_PROFILE_IDS,
  HDA_CANONICAL_SLOTS,
  HDA_METRIC_WHITELIST,
  HDA_PANEL_VARIANT_IDS,
  HDA_PROFILE_ACCENT_TOKENS,
  HDA_SHARED_SEMANTIC_TOKENS,
  HDA_SEMANTIC_TOKEN_ROLES,
} from '../src/hda-appearance-registry.ts'
import { HDA_SLOT_KINDS } from '../src/hda-slot-registry.ts'
import { PARTICLE_EVENT_KINDS, PARTICLE_WORKFLOWS } from '../src/core-particle-schema.ts'
import { verifyDocs } from './check-author-artifacts.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 三份作者产物文档（与 S6 DOC_PATHS 同源；此处显式列出以免依赖校验器内部常量顺序） */
export const AUTHOR_DOC_PATHS = Object.freeze([
  'docs/migration-verify-script.md',
  'docs/author-metadata-template.md',
  'docs/hda-slot-spec.md',
])

const list = (items) => items.join('、')

/** 合法作者极简清单示例（与 S4/S20/S22 真实清单同口径；渲染前用 validateAuthorManifest 自证） */
const MANIFEST_EXAMPLE = Object.freeze({
  workflow: 'dsh',
  requirements: [
    { id: 'dsh.r1', text: '会话流转为粒子' },
    { id: 'dsh.r2', text: '流式消息进对话区' },
  ],
  dataFlow: [
    { source: 'type', target: 'kind', kind: 'message' },
    { source: 'sessionId', target: 'name', kind: 'session' },
    { source: 'content', target: 'payload', kind: 'message' },
    { source: 'ts', target: 'ts', kind: 'message' },
  ],
  appearance: 'dsh',
  whitelistOverrides: {
    panelVariants: ['sessionList', 'conversation'],
    metrics: { density: 'compact' },
    semanticRoles: ['accent'],
    accentToken: 'var(--an-el-deepseek-accent)',
  },
})

function renderMigrationVerifyScriptDoc() {
  return [
    '# 迁移验证脚本说明（S23）',
    '',
    '> 本文件由 `scripts/render-author-docs.mjs::renderAuthorDocs` 从仓库真实实现渲染，并经 `scripts/check-author-artifacts.mjs` 逐节校验；只记录已落账脚本与边界，不虚构未实现的参数或路径。',
    '',
    '仓库内真实迁移验证入口：`scripts/run-verify-smoke.mjs`（S3 隔离后端冒烟）、`scripts/verify-auto-migration.mjs`（S20 单包自动迁移，`--package dsh`）、`scripts/compare-original-skins.mjs`（S21 四档原版比对，`--all` / `--profile <id>`）、`scripts/verify-fleet-migration.mjs`（S22 34 基线包 + 6 工作台舰队验证，仅 `--dry-run`）。',
    '',
    '## M1-六段硬流程',
    '',
    '按 verify-aziya 六段硬流程固定顺序执行：Precheck → Launch → Doctor → Drive → Evidence → Cleanup；`run-verify-smoke.mjs`、`verify-auto-migration.mjs`、`verify-fleet-migration.mjs` 共用同一顺序，每段独立落证，任一段断言失败即中止并判红。',
    '',
    '- Precheck：只读探活 8201，挑选隔离端口并探测不可达，登记隔离环境变量与实扫基线（S22 实扫 36 个 v2 包 = 34 基线 + 显式排除 `example-node` / `agent`）。',
    "- Launch：以隔离环境变量 spawn `process.execPath` 执行 `src/sys-server.ts`，轮询 `/api/health?token=mock` 直到 `app=aziya-shell` 且自报 PID 为正整数、且不等于 8201 实例 PID。",
    '- Doctor：调用 `.cursor/skills/verify-aziya/scripts/doctor.sh <port> <pid>`，核对 `exit=0`、四项 `[PASS]`、`/api/automation/tools` 条数等于 `SHELL_AUTOMATION_TOOLS.length`、`/api/env` 的 `dataRoot` / `privateRoot` 与 `rootsMeta.paired === true`。',
    "- Drive：经 `POST /api/automation/execute` 执行只读功能（如 `auto.json_parse`），或经同源隔离辅助进程实跑 `maybeAutoMigrate` / `runAutoMigration` / oracle vs 载体比对；S20/S22 另用 `executeGraph` 比对迁移前后拓扑序、错误、逐节点输出与载体流检出。",
    '- Evidence：按段写入编号证据文件（`00-precheck.json`、`01-launch.json`、`02-doctor.txt/json`、`03-drive-*.json`、`04-evidence.json`）与 `VERDICT.txt`。',
    '- Cleanup：仅按 `/api/health` 自报 PID 二次确认后精确停止（Windows `taskkill /PID <pid> /T /F`，其他平台 `SIGTERM`），等待隔离端口关闭，并复探 8201 确认 `app` / `pid` 前后未变；不满足即判 FAIL。',
    '',
    '## M2-双根隔离',
    '',
    '必须同时给出 `AZIYA_DATA_ROOT` 与 `AZIYA_PRIVATE_ROOT`，禁止半隔离：两个只给其一即成半隔离，后端 `rootsMeta.paired` 不为 true。验证脚本把隔离根建在 `.scratch/verify-aziya/<HHMMSS>-<ticket>/iso` 下：`AZIYA_PRIVATE_ROOT` 指向隔离根 `iso`，`AZIYA_DATA_ROOT` 指向 `iso/data`，另配临时 `AZIYA_USER_DATA_DIR`、`AZIYA_NODE_PACKAGES_ROOT`（S20/S22 另给独立迁移产物根）；真实用户数据根与仓内 `node-packages` 全程只读不动。',
    '',
    'Doctor/Drive 用 `GET /api/env?token=mock` 实测 `dataRoot` / `privateRoot` 等于本次隔离根路径，并断言 `rootsMeta.paired === true`，以此证明双根成对隔离而非半隔离；S22 Precheck 还断言隔离双根不指向生产 `data` 根。',
    '',
    '## M3-8201 与端口边界',
    '',
    '8201 是装机实例端口（`aziya-shell`），验证脚本对它只做只读探活：`GET http://127.0.0.1:8201/api/health?token=mock`，记录 `app` / `pid` / `reachable`；不启动、不重启、不顶掉 8201 实例，也绝不按进程名杀进程。',
    '',
    '验证实例使用 127.0.0.1 上的隔离端口：禁用段 `8201 / 8100 / 8101 / 33366 / 8787`，候选段 8299、8291–8298、8391–8399，逐个以 `net.createServer().listen(p, \'127.0.0.1\')` 探空且 health 不可达才选用。Launch 断言隔离实例 health 自报 PID ≠ 8201 实例 PID；Doctor 与 Cleanup 前后复探 8201 要求 `app` / `pid` 未漂移，漂移即判红。',
    '',
    '## M4-dry-run 与写盘边界',
    '',
    '自动迁移引擎 `src/pkg-migration-engine.ts::runAutoMigration` 默认 `dry-run`（`dryRun` 缺省视为 true），本票只支持 dry-run：显式传 `dryRun: false` 直接抛错判红（仅支持 dry-run=true，不写盘；实际落盘须另立写盘票）。返回结果恒为 `dryRun: true`、`written: false`，每个 `MigrationPlan` 同样 `dryRun: true` / `written: false`。',
    '',
    '写盘边界：求值期不写旧包目录、不写真实 `node-packages`、不写安装目录与 `resources/app.asar`，也不改真实用户数据根；迁移产物路径与旧包路径分离（默认 `<root>/../.migration-artifacts/<id>/aziya.geo.v1.json`），回滚策略 `remove-migration-artifacts-only` 只需删除产物目录；旧包与迁移产物路径重合时显式抛错。`verify-fleet-migration.mjs` 仅接受 `--dry-run`（其他参数 `exit=2`），逐字节快照核验真实 `node-packages` 与 6 工作台 workflow 文档零改动；`verify-auto-migration.mjs` 的迁移落盘只发生在隔离根内，且旧包逐字节不变。',
    '',
    '## M5-证据与判红出口',
    '',
    '每个验证脚本把逐段证据写入 `RUN` 目录（`.scratch/verify-aziya/<HHMMSS>-<ticket>/`）：`00-precheck.json`、`01-launch.json`、`02-doctor.txt/json`、`03-drive-*.json`、`04-evidence.json`、`05-cleanup.json`，并落 `VERDICT.txt`。`VERDICT.txt` 至少含 `VERDICT=PASS|FAIL`、`MODE=`、`RUN=`、`PORT=`、`8201_BEFORE=` / `8201_AFTER=`、`STEPS=`、`ASSERTIONS=n/m PASS`；`verify-auto-migration.mjs` 另打印 `EVIDENCE_DIR=`，`verify-fleet-migration.mjs` 打印 `ASSERTIONS=`、`VERDICT=`、`EVIDENCE_DIR=`。',
    '',
    '判红出口：任一断言失败、进程异常、隔离端口未关闭、停止前二次确认失败（health 自报 PID ≠ 记录 PID，拒绝停止任何进程）或 8201 前后漂移，脚本写 `VERDICT=FAIL` 并设 `process.exitCode = 1`，命令行 `exit` 非 0 即判红。文档三件套校验走 `node scripts/check-author-artifacts.mjs`，输出 `CRITERIA=n/m PASS` 与 `VERDICT=PASS|FAIL`，缺文档时报 `MISSING_DOCS` 并 `exit=1`；`--self-test` 用正/负例证伪判据本身。',
    '',
    '## M6-门禁验收线',
    '',
    '共同验收线四条命令全绿：`npm run check:package`、`npm run typecheck`、`npm test`、`npm run gate:aziya`。迁移与文档类票另跑本票验收命令：',
    '',
    '- `node scripts/check-author-artifacts.mjs`（三份作者产物文档校验，期望 exit=0）',
    '- `node scripts/check-author-artifacts.mjs --self-test`（判据正/负例自证，期望 exit=0）',
    '- `node scripts/run-verify-smoke.mjs`（S3 隔离后端冒烟）',
    '- `node scripts/verify-auto-migration.mjs --package dsh`（S20 单包自动迁移全链路）',
    '- `node scripts/compare-original-skins.mjs --all`（S21 四档原版比对，逐档独立证据文件）',
    '- `node scripts/verify-fleet-migration.mjs --dry-run`（S22 34 基线包 + 6 工作台舰队验证）',
    '',
    '任一段断言失败或 8201 漂移即不得交付；不得弱化既有断言或绕开契约闸。',
  ].join('\n') + '\n'
}

function renderAuthorMetadataTemplateDoc() {
  const exampleJson = JSON.stringify(MANIFEST_EXAMPLE, null, 2)
  return [
    '# 作者元数据模板（极简清单）',
    '',
    '> 本文件由 `scripts/render-author-docs.mjs::renderAuthorDocs` 从 `src/author-metadata-schema.ts` 与 `src/hda-appearance-registry.ts` 真实实现渲染；校验入口 `scripts/check-author-artifacts.mjs`。',
    '',
    '## A1-四字段必填',
    '',
    '一份作者极简清单只声明四件事，四字段全部必填：`workflow`（六个工作流闭表之一）、`requirements`（非空需求列表）、`dataFlow`（非空数据流转映射列表）、`appearance`（四套原版外观档之一或 `null`）。`appearance` 是显式必填字段：校验器用 `hasOwnProperty` 检查字段是否存在，缺字段报「缺 appearance（外观档选择必填，无档须显式 null）」；无外观档的工作流必须显式写 `null`，不得省略、不得猜测默认值。',
    '',
    '`whitelistOverrides` 为可选对象；未声明时 `parseAuthorManifest` 归一化为四格齐全的空覆盖（`panelVariants: []`、`metrics: {}`、`semanticRoles: []`、`accentToken` 取本档默认强调色或 `null`）。`validateAuthorManifest(raw)` 返回全部错误数组（空数组 = 合规），`parseAuthorManifest(raw)` 先校验、有错即抛「作者极简清单判红：…」，通过后返回深度冻结的归一化清单；二者均为纯函数、入参只读、不写全局状态。',
    '',
    '## A2-闭表事实来源',
    '',
    '闭表不另立副本，唯一真相源如下：',
    '',
    '- 六个工作流闭表 `PARTICLE_WORKFLOWS`（值：' + list(PARTICLE_WORKFLOWS) + '）与六类事件闭表 `PARTICLE_EVENT_KINDS`（值：' + list(PARTICLE_EVENT_KINDS) + '）来自 `src/core-particle-schema.ts`；`AUTHOR_WORKFLOWS` 直接复用 `PARTICLE_WORKFLOWS`，不另抄副本。',
    '- 六个工作流字段分派口径（旧事件字段 → aziya.geo.v1 point 属性）见 `src/core-workflow-adapters.ts`；作者清单的 `dataFlow[].kind` 必须落六类事件闭表。',
    '- 四套原版 HDA 外观档闭表、面板变体白名单、度量白名单与语义 token 角色白名单来自 `src/hda-appearance-registry.ts`。',
    '- 外观全归壳、档外硬编码色值与私有 CSS 变量判红见 `node-packages/PACKAGE-CONTRACT.md` §9.4.1。',
    '',
    '闭表外的一律判红，不静默降级、不自动改写。',
    '',
    '## A3-需求与映射结构',
    '',
    '- `requirements` 必须是非空数组；每项含 `requirements[].id`（正则 `^[a-z][a-z0-9._-]*$`，清单内唯一）与 `requirements[].text`（非空一句话描述，必填）。',
    '- `dataFlow` 必须是非空数组；每项含 `dataFlow[].source`、`dataFlow[].target`、`dataFlow[].kind`。',
    '- `dataFlow[].source` 是工作流原始事件字段路径，只允许点分或数组下标形式（正则 `^[a-z][a-z0-9_]*(?:\\.[a-z][a-z0-9_]*|\\[\\d+\\])*$`，不区分大小写），同一清单内 source 不得重复。',
    '- `dataFlow[].target` 必须命中白名单 `AUTHOR_DATA_FLOW_TARGETS`（T3 通用事件字段 ∪ aziya.geo.v1 point 属性名）：' + list(AUTHOR_DATA_FLOW_TARGETS) + '；白名单外一律判红（target 不在白名单）。',
    '- `dataFlow[].kind` 必须命中六类事件闭表 `PARTICLE_EVENT_KINDS`（' + list(PARTICLE_EVENT_KINDS) + '），闭表外判红。',
    '',
    '受控映射在 S10/S11 落地：`buildFieldMap` 由作者清单编译 `aziya.geo.v1` 映射表，`migrateToParticleCarrier` 依映射把旧工作流事件迁成载体；作者清单不直接写 CSS、不写硬编码色值、不定义私有 CSS 变量。',
    '',
    '## A4-外观档与无档规则',
    '',
    '四套原版外观档闭表 `AUTHOR_APPEARANCE_PROFILES`（与 `HDA_APPEARANCE_PROFILE_IDS` 同源）：' + list(AUTHOR_APPEARANCE_PROFILES) + '。有档工作流的 `appearance` 必须等于 `workflow` 本身（dsh→dsh、workbuddy→workbuddy、evox→evox、trae→trae），不一致报「appearance 与 workflow 不一致」。',
    '',
    'chat / orca 属于六个工作流但没有 HDA 外观档，`appearance` 必须显式写 `null`；若给非 null 档名报「workflow chat 无 HDA 外观档，appearance 必须为 null」。未知档名报「未知外观档」；有档工作流若写 `appearance: null` 报「workflow <id> 必须选择对应外观档 appearance」。外观档选择只认闭表与 null，禁止猜测、禁止省略。',
    '',
    '## A5-白名单覆盖四格',
    '',
    '`whitelistOverrides` 只允许四个键（`AUTHOR_WHITELIST_OVERRIDE_KEYS`）：' + list(AUTHOR_WHITELIST_OVERRIDE_KEYS) + '；多一格即报「未知覆盖键」判红。规则来自 `src/author-metadata-schema.ts::validateAuthorManifest`：',
    '',
    '- `panelVariants`：非空数组且不重复，每项必须过 `isAllowedHdaPanelVariant`（白名单 = 规范四槽 ∪ 官方面板九型）。',
    '- `metrics`：非空对象，每个键必须落在 `HDA_METRIC_WHITELIST.keys` 且值过 `isAllowedHdaMetric`（对应枚举值或白名单壳度量 token）。',
    '- `semanticRoles`：非空数组且不重复，每项须在 `HDA_SEMANTIC_TOKEN_ROLES` 内且本档可经 `resolveHdaSemanticToken` 解析出壳语义 token。',
    '- `accentToken`：必须是本档壳语义 token，恰等于 `resolveHdaSemanticToken(profile, \'accent\')`，不得跨档。',
    '',
    '无档时禁覆盖：`appearance 为 null 时不允许白名单覆盖`（四格任一键出现即判红）。S14 外观档生成器 `src/hda-appearance-generator.ts` 只在白名单四格内允许 DIY，沿 S9 四类插槽解析与壳原版基线合成外观档，不产出 CSS 声明、不写硬编码色值、不定义私有 CSS 变量；四格之外越权一律判红不静默降级。',
    '',
    '## A6-合法清单示例',
    '',
    '以下 JSON 示例通过 `validateAuthorManifest` 校验（返回空错误数组），可直接交给 `parseAuthorManifest` 得到深度冻结的归一化清单；S14 外观档生成器会再沿 S9 四类插槽解析与壳原版基线合成外观档：',
    '',
    '```json',
    exampleJson,
    '```',
    '',
    '校验口径：`validateAuthorManifest(raw)` 返回全部错误（空数组 = 合规），`parseAuthorManifest(raw)` 有错即抛、通过后深度冻结；以上示例的四格覆盖只使用壳白名单与 `--an-*` 语义 token，无硬编码色值、无私有 CSS 变量。',
  ].join('\n') + '\n'
}

function renderHdaSlotSpecDoc() {
  const profileLines = HDA_APPEARANCE_PROFILE_IDS.map((id) => {
    const p = HDA_APPEARANCE_PROFILES[id]
    return '- ' + id + '（' + p.label + '）：来源 `' + p.workflow + '`，page=' + p.page + '，sourcePanels=' + list(p.sourcePanels)
  })
  const variantLines = HDA_APPEARANCE_PROFILE_IDS.map((id) => '- ' + id + '：' + list(HDA_APPEARANCE_PROFILES[id].panelVariants))
  const semanticLines = Object.entries(HDA_SHARED_SEMANTIC_TOKENS).map(([role, token]) => '- ' + role + ' → ' + token)
  const accentLines = Object.entries(HDA_PROFILE_ACCENT_TOKENS).map(([id, token]) => '- ' + id + ' → ' + token)
  const enumsText = Object.entries(HDA_METRIC_WHITELIST.enums)
    .map(([key, values]) => key + '=' + values.join('|'))
    .join('；')
  return [
    '# HDA 插槽规范（四套原版档）',
    '',
    '> 本文件由 `scripts/render-author-docs.mjs::renderAuthorDocs` 从 `src/hda-appearance-registry.ts` / `src/hda-slot-registry.ts` 等真实实现渲染；校验入口 `scripts/check-author-artifacts.mjs`。',
    '',
    '## H1-规范四槽',
    '',
    'HDA 规范四槽（`HDA_CANONICAL_SLOTS`）：' + list(HDA_CANONICAL_SLOTS) + '，四套原版工作流共同对应同一份通用 HDA 定义。事实来源：`src/h6-canonical-alias.ts::H6_CANONICAL_TYPES` 与 `node-packages/h6-canonical-nodes/parts.mjs::SLOTS`。',
    '',
    'S9 插槽登记（`src/hda-slot-registry.ts`）把作者声明解析成四类闭表插槽 `HDA_SLOT_KINDS = [' + HDA_SLOT_KINDS.map((k) => "'" + k + "'").join(', ') + ']`：',
    '',
    '- 面板槽 panel：`HDA_ALLOWED_PANEL_VARIANTS`（规范四槽 ∪ 官方面板九型）；',
    '- 端口槽 port：`AUTHOR_DATA_FLOW_TARGETS`（T3 通用事件字段 ∪ aziya.geo.v1 point 属性名）；',
    '- 外观槽 appearance：`HDA_SEMANTIC_TOKEN_ROLES`（以 `semantic:` 前缀）与 `HDA_METRIC_WHITELIST.keys`（以 `metric:` 前缀）；',
    '- 行为槽 behavior：`AUTHOR_WORKFLOWS`（六个工作流闭表，附事件类型与需求 id）。',
    '',
    '`isAllowedHdaSlot(kind, id)` 要求槽类与槽 id 同时命中白名单；`resolveHdaSlots` 先经 S4 清单校验归一化，再按闭表逐类解析，输出深度冻结，越权或歧义（如端口槽目标重复）一律抛错判红；`validateHdaSlots` 返回错误数组（空数组 = 合规）。',
    '',
    '## H2-四套原版外观档闭表',
    '',
    '四套原版外观档闭表 `HDA_APPEARANCE_PROFILE_IDS`：' + list(HDA_APPEARANCE_PROFILE_IDS) + '；唯一真相源 `src/hda-appearance-registry.ts`，档外名称返回 null / 判红，不猜。旧 preset `deepseek` 对应 dsh，`fifth` 不在闭表内。',
    '',
    '四档登记（`HDA_APPEARANCE_PROFILES`，由 `registerHdaAppearanceProfile` 从 `HDA_APPEARANCE_PROFILE_SOURCES` 生成并深度冻结）：',
    '',
    ...profileLines,
    '',
    '`validateHdaAppearanceProfile` 返回全部错误（空数组 = 合规），`registerHdaAppearanceProfile` 有错抛「HDA 外观档登记判红」；`loadHdaProfile(id)` 对 dsh 走 H2 原版档、其余三档走 H8 迁入档，档外返回 null。',
    '',
    '## H3-官方面板九型与变体白名单',
    '',
    '官方面板九型（`HDA_PANEL_VARIANT_IDS`，与 `src/workbench-panel-types.ts::WORKBENCH_PANELS` / `src/workbench-panels.ts::shellWorkbenchPanels` 一一对应）：' + list(HDA_PANEL_VARIANT_IDS) + '。',
    '',
    '允许登记的面板变体白名单 `HDA_ALLOWED_PANEL_VARIANTS` = 规范四槽（' + list(HDA_CANONICAL_SLOTS) + '） ∪ 官方面板九型；共 ' + HDA_ALLOWED_PANEL_VARIANTS.length + ' 项，`isAllowedHdaPanelVariant(raw)` 只认该闭表，表外返回 false。各档默认面板变体（`HDA_APPEARANCE_PROFILES[id].panelVariants`）：',
    '',
    ...variantLines,
    '',
    '## H4-度量白名单',
    '',
    '度量白名单 `HDA_METRIC_WHITELIST` 分三张闭表：键 keys、枚举 enums、壳度量 token tokens；校验入口 `isAllowedHdaMetric(key, value)`：键不在闭表或值非字符串返回 false；有枚举的键只认对应枚举；尺寸键只认 `var(--an-*)` 且 token 名必须落在 tokens 白名单；禁裸像素、禁私有 CSS 变量。',
    '',
    '- keys（' + HDA_METRIC_WHITELIST.keys.length + ' 个）：' + list(HDA_METRIC_WHITELIST.keys),
    '- enums：' + enumsText,
    '- sizeKeys：' + list(HDA_METRIC_WHITELIST.sizeKeys),
    '- tokens（HDA_METRIC_TOKENS，' + HDA_METRIC_WHITELIST.tokens.length + ' 个）：' + list(HDA_METRIC_WHITELIST.tokens),
    '',
    '## H5-壳语义 token 与强调色',
    '',
    '共享语义角色表 `HDA_SHARED_SEMANTIC_TOKENS` 把语义角色映射到壳语义 token（全部 `var(--an-*)`），完整语义角色白名单 `HDA_SEMANTIC_TOKEN_ROLES` = 共享角色 + accent（共 ' + HDA_SEMANTIC_TOKEN_ROLES.length + ' 项）；`resolveHdaSemanticToken(profileId, role)` 返回壳语义 token、未知档名或角色返回 null 不猜，`resolveHdaSemanticTokenName` 返回不含 `var()` 包裹的 token 名。语义角色清单：',
    '',
    ...semanticLines,
    '',
    '四档强调色（`HDA_PROFILE_ACCENT_TOKENS`）：',
    '',
    ...accentLines,
    '',
    '颜色纪律：只准引用壳语义 token（`var(--an-*)`）与上述四档强调色；禁硬编码色值，禁私有 CSS 变量写在档外。H5 闸（`src/hda-appearance-gate.ts`）与 `validateHdaAppearanceProfile` 对档外裸色值、私有变量、跨档强调色一律判红；语义角色不在闭表内同样判红。',
    '',
    '## H6-壳边界与判红',
    '',
    '外观全归壳：档名闭表、面板变体白名单、度量白名单与语义 token 角色白名单均归壳唯一真相源 `src/hda-appearance-registry.ts`；壳按 HDA 实例 id 注入作用域样式，包不得自造私有 token 或档外硬编码色值，也不下放样式 DIY 权限。作者清单只能在白名单四格（panelVariants / metrics / semanticRoles / accentToken）内 DIY，并由 S14 `src/hda-appearance-generator.ts` 沿 S9 插槽解析与壳原版基线合成外观档，不产出 CSS 声明。',
    '',
    '判红依据：`node-packages/PACKAGE-CONTRACT.md` §9.4.1（壳托管外观档）——未登记档名、档外硬编码色值、档外私有 CSS 变量、越权度量 / 面板变体 / 原生控件例外一律判红，不弱化既有断言、不绕开契约闸。比对取证：`scripts/compare-original-skins.mjs`（S21）对 dsh / workbuddy / evox / trae 四档独立比对，原版无对应样式元素处如实标 N/A，不伪造 1:1；`scripts/check-author-artifacts.mjs` 对本文档逐节校验，缺项或语义越权即判红。',
  ].join('\n') + '\n'
}

/**
 * 纯函数渲染三份作者产物文档：默认零写盘，只有显式 write:true 才把三份文档落到 root 下。
 * 渲染结果先经 S6 verifyDocs 校验，不通过直接抛错，绝不冒充通过。
 */
export function renderAuthorDocs(options = {}) {
  const write = options?.write === true
  const root = options?.root ? path.resolve(String(options.root)) : ROOT
  const exampleErrors = validateAuthorManifest(MANIFEST_EXAMPLE)
  if (exampleErrors.length) {
    throw new Error('renderAuthorDocs: 内置清单示例未通过 validateAuthorManifest：' + exampleErrors.join('；'))
  }
  const docs = Object.freeze({
    'docs/migration-verify-script.md': renderMigrationVerifyScriptDoc(),
    'docs/author-metadata-template.md': renderAuthorMetadataTemplateDoc(),
    'docs/hda-slot-spec.md': renderHdaSlotSpecDoc(),
  })
  const report = verifyDocs(docs)
  if (!report.ok) {
    const detail = report.failedCriteria.map((f) => f.doc + '::' + f.id + ' — ' + f.detail).join('；')
    throw new Error('renderAuthorDocs: 渲染结果未通过 S6 校验：' + detail)
  }
  if (write) {
    for (const rel of AUTHOR_DOC_PATHS) {
      const abs = path.join(root, rel)
      fs.mkdirSync(path.dirname(abs), { recursive: true })
      fs.writeFileSync(abs, docs[rel], 'utf8')
    }
  }
  return docs
}

function reportLines(report) {
  const out = []
  for (const d of report.docs) {
    if (!d.present) {
      out.push('[PENDING] ' + d.path + ' — 缺文档')
      continue
    }
    for (const c of d.criteria) {
      out.push((c.pass ? '[PASS] ' : '[FAIL] ') + d.path + '::' + c.id + ' — ' + (c.pass ? c.label : c.detail))
    }
  }
  out.push('CRITERIA=' + report.passedCriteria + '/' + report.totalCriteria + ' PASS')
  out.push('VERDICT=' + report.verdict + ' (' + report.status + ')')
  return out
}

function main(argv) {
  const args = argv.slice(2)
  const allowed = new Set(['--dry-run', '--check'])
  const unknown = args.filter((a) => !allowed.has(a))
  if (unknown.length) {
    console.error('未知参数：' + unknown.join(' ') + '（仅支持 --dry-run / --check）')
    return 2
  }
  if (args.includes('--check')) {
    const onDisk = {}
    for (const rel of AUTHOR_DOC_PATHS) {
      const abs = path.join(ROOT, rel)
      onDisk[rel] = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null
    }
    const report = verifyDocs(onDisk)
    for (const line of reportLines(report)) console.log(line)
    return report.ok ? 0 : 1
  }
  const dryRun = args.includes('--dry-run')
  const docs = renderAuthorDocs({ write: !dryRun, root: ROOT })
  for (const rel of AUTHOR_DOC_PATHS) {
    console.log((dryRun ? '[DRY-RUN] ' : '[WRITE] ') + rel + ' — ' + docs[rel].length + ' chars')
  }
  const report = verifyDocs(docs)
  for (const line of reportLines(report)) console.log(line)
  return report.ok ? 0 : 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv)
}
