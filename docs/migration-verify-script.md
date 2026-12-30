# 迁移验证脚本说明（S23）

> 本文件由 `scripts/render-author-docs.mjs::renderAuthorDocs` 从仓库真实实现渲染，并经 `scripts/check-author-artifacts.mjs` 逐节校验；只记录已落账脚本与边界，不虚构未实现的参数或路径。

仓库内真实迁移验证入口：`scripts/run-verify-smoke.mjs`（S3 隔离后端冒烟）、`scripts/verify-auto-migration.mjs`（S20 单包自动迁移，`--package dsh`）、`scripts/compare-original-skins.mjs`（S21 四档原版比对，`--all` / `--profile <id>`）、`scripts/verify-fleet-migration.mjs`（S22 34 基线包 + 6 工作台舰队验证，仅 `--dry-run`）。

## M1-六段硬流程

按 verify-aziya 六段硬流程固定顺序执行：Precheck → Launch → Doctor → Drive → Evidence → Cleanup；`run-verify-smoke.mjs`、`verify-auto-migration.mjs`、`verify-fleet-migration.mjs` 共用同一顺序，每段独立落证，任一段断言失败即中止并判红。

- Precheck：只读探活 8201，挑选隔离端口并探测不可达，登记隔离环境变量与实扫基线（S22 实扫 36 个 v2 包 = 34 基线 + 显式排除 `example-node` / `agent`）。
- Launch：以隔离环境变量 spawn `process.execPath` 执行 `src/sys-server.ts`，轮询 `/api/health?token=mock` 直到 `app=aziya-shell` 且自报 PID 为正整数、且不等于 8201 实例 PID。
- Doctor：调用 `.cursor/skills/verify-aziya/scripts/doctor.sh <port> <pid>`，核对 `exit=0`、四项 `[PASS]`、`/api/automation/tools` 条数等于 `SHELL_AUTOMATION_TOOLS.length`、`/api/env` 的 `dataRoot` / `privateRoot` 与 `rootsMeta.paired === true`。
- Drive：经 `POST /api/automation/execute` 执行只读功能（如 `auto.json_parse`），或经同源隔离辅助进程实跑 `maybeAutoMigrate` / `runAutoMigration` / oracle vs 载体比对；S20/S22 另用 `executeGraph` 比对迁移前后拓扑序、错误、逐节点输出与载体流检出。
- Evidence：按段写入编号证据文件（`00-precheck.json`、`01-launch.json`、`02-doctor.txt/json`、`03-drive-*.json`、`04-evidence.json`）与 `VERDICT.txt`。
- Cleanup：仅按 `/api/health` 自报 PID 二次确认后精确停止（Windows `taskkill /PID <pid> /T /F`，其他平台 `SIGTERM`），等待隔离端口关闭，并复探 8201 确认 `app` / `pid` 前后未变；不满足即判 FAIL。

## M2-双根隔离

必须同时给出 `AZIYA_DATA_ROOT` 与 `AZIYA_PRIVATE_ROOT`，禁止半隔离：两个只给其一即成半隔离，后端 `rootsMeta.paired` 不为 true。验证脚本把隔离根建在 `.scratch/verify-aziya/<HHMMSS>-<ticket>/iso` 下：`AZIYA_PRIVATE_ROOT` 指向隔离根 `iso`，`AZIYA_DATA_ROOT` 指向 `iso/data`，另配临时 `AZIYA_USER_DATA_DIR`、`AZIYA_NODE_PACKAGES_ROOT`（S20/S22 另给独立迁移产物根）；真实用户数据根与仓内 `node-packages` 全程只读不动。

Doctor/Drive 用 `GET /api/env?token=mock` 实测 `dataRoot` / `privateRoot` 等于本次隔离根路径，并断言 `rootsMeta.paired === true`，以此证明双根成对隔离而非半隔离；S22 Precheck 还断言隔离双根不指向生产 `data` 根。

## M3-8201 与端口边界

8201 是装机实例端口（`aziya-shell`），验证脚本对它只做只读探活：`GET http://127.0.0.1:8201/api/health?token=mock`，记录 `app` / `pid` / `reachable`；不启动、不重启、不顶掉 8201 实例，也绝不按进程名杀进程。

验证实例使用 127.0.0.1 上的隔离端口：禁用段 `8201 / 8100 / 8101 / 33366 / 8787`，候选段 8299、8291–8298、8391–8399，逐个以 `net.createServer().listen(p, '127.0.0.1')` 探空且 health 不可达才选用。Launch 断言隔离实例 health 自报 PID ≠ 8201 实例 PID；Doctor 与 Cleanup 前后复探 8201 要求 `app` / `pid` 未漂移，漂移即判红。

## M4-dry-run 与写盘边界

自动迁移引擎 `src/pkg-migration-engine.ts::runAutoMigration` 默认 `dry-run`（`dryRun` 缺省视为 true），本票只支持 dry-run：显式传 `dryRun: false` 直接抛错判红（仅支持 dry-run=true，不写盘；实际落盘须另立写盘票）。返回结果恒为 `dryRun: true`、`written: false`，每个 `MigrationPlan` 同样 `dryRun: true` / `written: false`。

写盘边界：求值期不写旧包目录、不写真实 `node-packages`、不写安装目录与 `resources/app.asar`，也不改真实用户数据根；迁移产物路径与旧包路径分离（默认 `<root>/../.migration-artifacts/<id>/aziya.geo.v1.json`），回滚策略 `remove-migration-artifacts-only` 只需删除产物目录；旧包与迁移产物路径重合时显式抛错。`verify-fleet-migration.mjs` 仅接受 `--dry-run`（其他参数 `exit=2`），逐字节快照核验真实 `node-packages` 与 6 工作台 workflow 文档零改动；`verify-auto-migration.mjs` 的迁移落盘只发生在隔离根内，且旧包逐字节不变。

## M5-证据与判红出口

每个验证脚本把逐段证据写入 `RUN` 目录（`.scratch/verify-aziya/<HHMMSS>-<ticket>/`）：`00-precheck.json`、`01-launch.json`、`02-doctor.txt/json`、`03-drive-*.json`、`04-evidence.json`、`05-cleanup.json`，并落 `VERDICT.txt`。`VERDICT.txt` 至少含 `VERDICT=PASS|FAIL`、`MODE=`、`RUN=`、`PORT=`、`8201_BEFORE=` / `8201_AFTER=`、`STEPS=`、`ASSERTIONS=n/m PASS`；`verify-auto-migration.mjs` 另打印 `EVIDENCE_DIR=`，`verify-fleet-migration.mjs` 打印 `ASSERTIONS=`、`VERDICT=`、`EVIDENCE_DIR=`。

判红出口：任一断言失败、进程异常、隔离端口未关闭、停止前二次确认失败（health 自报 PID ≠ 记录 PID，拒绝停止任何进程）或 8201 前后漂移，脚本写 `VERDICT=FAIL` 并设 `process.exitCode = 1`，命令行 `exit` 非 0 即判红。文档三件套校验走 `node scripts/check-author-artifacts.mjs`，输出 `CRITERIA=n/m PASS` 与 `VERDICT=PASS|FAIL`，缺文档时报 `MISSING_DOCS` 并 `exit=1`；`--self-test` 用正/负例证伪判据本身。

## M6-门禁验收线

共同验收线四条命令全绿：`npm run check:package`、`npm run typecheck`、`npm test`、`npm run gate:aziya`。迁移与文档类票另跑本票验收命令：

- `node scripts/check-author-artifacts.mjs`（三份作者产物文档校验，期望 exit=0）
- `node scripts/check-author-artifacts.mjs --self-test`（判据正/负例自证，期望 exit=0）
- `node scripts/run-verify-smoke.mjs`（S3 隔离后端冒烟）
- `node scripts/verify-auto-migration.mjs --package dsh`（S20 单包自动迁移全链路）
- `node scripts/compare-original-skins.mjs --all`（S21 四档原版比对，逐档独立证据文件）
- `node scripts/verify-fleet-migration.mjs --dry-run`（S22 34 基线包 + 6 工作台舰队验证）

任一段断言失败或 8201 漂移即不得交付；不得弱化既有断言或绕开契约闸。
