# Aziya × Houdini 对标与总验收（H05）

> 由主控生成；只读汇总 A01 底账、各任务证据与本地提交，不新建证据模板。H05 终轮全量单测 186 文件 / 1409 用例 RC=0；typecheck RC=0。
> **2026-12-22 交接轮（T1–T14）刷新**：`baseline-verify` PASS `nodes=77 (usable=50) executors=14 coreDefs=5 / packages=37 (registered=3, usable=30) / workflows=80 (user=41, userUsable=0, usable=35) / gaps=42 wip=5`；最新全量单测/typecheck/常驻闸读数见「验收命令」节，H05 当时历史读数保留。

## 总状态

- 已完成：A00、A01、A02、A04、F03、H02 配置互校（✅已完成）；交接轮 T1、T2、T4、T5、T6、T7、T8、T9、T10、T11、T12、T13 全部落盘并验证；T6/T8 已补隔离副本真机验证（T6 三路径 done/interrupt/budget + T8 四基线逐例迁移运行 `shell.agent`，并修真机发现的 `loopProtocol` 存取/裸数据丢失缺陷 `38de667`）；T3 已发布 v0.1.22（线上 6 产物已核对，另一台机器升级验证未验证）；T14 完成本地刷新并已发布 v0.1.23（用户在 20:08 授权；线上 7 产物与 latest*.yml 已核对）与 v0.1.24（包含 T6 真机修复 `38de667`；用户授权；线上 7 产物已核对；另一台机器升级验证未验证）。
- ✅with_gaps：A03、A05、B01–B05、C01–C05b、D01–D05、E01–E03、F01、F02、G01–G04、H01、H02 产物互校、H03、H04（历史票据登记缺口保持原样）；交接轮新增能力逐项见下方刷新后的「Houdini 对标矩阵」。
- 缺口已登记：`docs/aziya-baseline-gaps.json` 42 条（由 H01 时 44 条变化：`gap-target-packages`、`gap-g01-target-workflows`、`gap-f01-preset-workflows` 因 T12 扩量达标不再产生；按 H01 复核补记 `gap-default-loop-workflow-runtime-seed` 一条；`gap-f02-comment-node` 仍在；其中 5 条标注用户 WIP）。
- 未完成/阻塞：注释节点数据模型（`gap-f02-comment-node`）；另一台电脑真机升级验证（T3/T14，本环境不可执行）；3 个 jsdom 连线渲染测试在 Node 26 默认环境因全局 `localStorage` 不可用而红（加 `--localstorage-file` 或 Node 22 即绿，属环境性，与本轮改动无关）。本地提交已推送 origin/master（T6 `ea44757`、T7 `5bdf7c8`、T8 `60f8011`、T11 `9aec583`、T12 `669d381`、T12 fix `cf3136e`、T14 `7dbd000`、release `e46aea8`、T14 补记 `79878fe`、T6 真机修复 `38de667`、T14 补记 `131bf80`、release v0.1.24 `44c6849`），本地与远端一致（后续文档提交继续同步）。

## 证据目录（H05 时 38 个 + 交接轮新增 16 个 = 54 个，均含 EVIDENCE.md；.scratch 不入库）

| evidenceDir | 关键结果 |
|---|---|
| `001040-A01` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `001400-A02` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `001724-A03` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `002258-A04` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `002921-A05` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `003538-B01` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `003936-B02` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `004228-B03` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `004428-B04` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `005142-B05` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `005903-C01` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `010417-C02` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `010723-C03` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `011436-C04` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `011810-C05a` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `012800-D01` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `013500-D02` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `014200-D03` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `014702-E02` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `014800-D04` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `015000-D05` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `015800-E01` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `020610-E03` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `021315-C05b` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `021929-H01` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `022415-F01` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `022839-C04` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `023146-F02` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `023839-F03` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `025623-G01` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `104915-G02` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `105940-G03` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `110358-G04` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `110712-H02` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `110903-H03` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `111347-H04` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `111615-H05` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `211557-single-node-delegate` | 见目录内 `EVIDENCE.md` 与 before/after 证据文件 |
| `190223-T1` | 四条 Agent 基线只读副本 + inventory/MANIFEST（DSH/TRAE/WorkBuddy 入仓，EvoX 仅记 sha256） |
| `190223-T2` | 五列差异矩阵（节点类型/状态/权限/执行/循环结构），每条结论指向 JSON 字段 |
| `190629-T4` | 参数级表达式接生产执行路径：before 3 败 1 过 → after 4/4 过；相关 10 文件 102 过 |
| `190849-T5` | 升级链路代理透传/选中下载源落日志/网速文案：隔离副本真机日志 + 进度 0→22→41→61→80%→ready |
| `192656-T3` | v0.1.22 发布：GitHub Data API 重放推送成功 + release 工作流重跑 + 线上 6 产物校验 |
| `193629-T6` | 决策循环协议入图：判停/中断/预算/超时 7 测过；性能实测（拓扑排序 1000 节点 0.593ms 均、100 节点链 2.345ms 均） |
| `193937-T7` | R14 壳内置 def 接缝：正反样本 5 测过 + 8 份 PACKAGE-CONTRACT 副本同字节 |
| `194501-T8` | 通用 Agent 资产 shell.agent：板块目录/四基线迁移/外观令牌闸/第 5 图跑通 25 测过 |
| `194528-T9` | 09 票作者底座收口：槽位/积木/能力申请接缝既有 6 文件 38 测过 |
| `194619-T10` | 黄金路径：全新 Agent 需求只用实例化资产+选板块+连线完成并跑通（golden-record.json） |
| `194619-T11` | 常驻闸 gate:aziya：R14 违规判红 → 修复判绿；10 文件 60 测过 |
| `194851-T12` | 资产扩量：24 个 util-* 真实纯函数工具包；契约 24/24 OK、冒烟执行 24/24；baseline-verify PASS（可用包 30、可用工作流 35） |
| `195207-T13` | 真机补账（隔离副本 CDP）：取消/超时/崩溃手势、1000 节点 DOM 帧率、E03 真实 utilityProcess |
| `200011-T14` | H05 刷新 + T12 回归修复 + v0.1.23/v0.1.24 发布：全量单测/typecheck/gate:aziya 复核、外观四表/四段帮助补登、扩量后计数断言；v0.1.23 run 51057900403 全部 job success；v0.1.24（含 T6 修复 38de667）run 51065037042 全部 job success，7 产物与 latest*.yml 大小一致 |
| `203813-T6` | T6 真机闭环：隔离副本判停 done 1 轮 / 中断口 interrupt 0 轮 / 超预算 budget 2 轮；真机发现并修 `loopProtocol` 在 wf-workflow-storage 存取与 graph-plain 裸数据白名单丢失（提交 `38de667`，新增 `decision-loop-persist-t6` 4 测） |
| `203813-T8` | T8 真机四基线：WorkBuddy(4)/TRAE(10)/DSH(5)/EvoX(5) 逐例迁移为 `shell.agent` 板块，画布载入字段一致并经真实点击跑 2 轮 budget（执行完成 4/4） |

## 提交清单（39 条任务提交 + H05 之后新增 20 条）

| task-id | commit | 主题 |
|---|---|---|
| A00 | `0c12231` | feat(node-delegate): 单节点执行委托窄路径(点名合并) — 解析处包装注入+IPC(node-delegate:run/cancel)+utilityProcess受控进程+runId取消+对照开关; 单测27绿/typecheck RC0/全量151文件1171测绿/隔离副本真机e2e输出等价与取消通过 |
| A01 | `536dacf` | 全局改前底账清单与缺口（只读扫描内置执行器/包/工作流/基线图，独立复算校验 PASS） |
| A03 | `1429545` | 应用内部整图执行（受控进程跑 executeGraph + 协议/宿主/取消/超时；43 次真实 worker 对照 0 差异） |
| A02 | `0ef2a22` | 整图数据搬家裸数据转换（读穿 Proxy + 剥界面对象 + 可 structuredClone，A00 样本全过） |
| A04 | `6e2aced` | 同图两跑开关（localStorage 开关同进程路由，浏览器/委托两路径输出日志错误状态一致；runner 接入） |
| A05 | `38be001` | 调度语义兼容（7语义14用例两路径结果/日志/错误/状态一致；受控进程持久缓存+宿主温池复用；部分执行期望缺口登记） |
| B01 | `f503714` | 状态回传——固定8状态唯一判据(node-graph-status)，瓦片/运行条/自动化inspect三处同源可见 |
| B02 | `2b1ff15` | 日志与错误回传——结构化节点日志随结果回传并回放、错误保持 Error 形态且带 errorKind、page 透传 |
| B03 | `dbc5e19` | 取消链路整图化——预停止请求不再进受控进程；运行中取消2秒内AbortError且无残留runId（路由/宿主/worker/真实子进程） |
| B04 | `f19a562` | 安全隔离——整图链路死循环可杀/超时可断/崩溃不影响/并行隔离（测试 fixture 不进正式包） |
| B05 | `ab1a2c7` | 进度反馈——整图委托链路活体进度帧（value/max/source/node），停止后归零无残留时钟 |
| C01 | `e9c76d7` | 参数补齐——expression/color4/button/separator/directory 五类控件与安全表达式求值 |
| C02 | `fe466e3` | 参数元数据——hint/group/disablewhen/expression 四项，同节点判断与安全表达式求值 |
| C03 | `27210bd` | 端口规则契约——13 类可用节点端口字段与错线提示 |
| C04 | `a831c29` | 节点帮助四段结构与节点内容/属性栏/节点库三处可见 |
| C05a | `b47caec` | 壳消费四类外观映射与包外观声明 100% 拦截 |
| D01 | `a2075a5` | 包说明文件以 contract-11 为准并补齐六类声明查表 |
| D02 | `d5b01cf` | 包模板修到可过完整闸并守门模板范式 |
| D03 | `1a1f121` | 节点包安装卸载三轮临时根守门并修 Windows 系统 tar 解析 |
| D04 | `9f478fa` | 权限目录与越权拦截并让跨包冲突落成 blocked |
| D05 | `8f4740a` | 纯函数三需求只加包实现（日期格式化/字符串模板/JSON 取值） |
| E01 | `5877c22` | 三个默认子图包（文本清洗/JSON 映射/数组过滤）连续10次一致 |
| E02 | `51ec389` | 子图排错定位到内部节点端口与原因 |
| E03 | `14f81a3` | 循环批处理与三条默认循环工作流在内部路径一致 |
| C05b | `46a55d7` | 复检真实新包外观四表登记与声明拦截 |
| H01 | `699eb12` | D02/D03 后复核底账，可用节点26/工作流11达标，包6/30留缺口 |
| C04 | `6441bbd` | H01复核后帮助测试按真实包加载def，覆盖18个可用类型 |
| F01 | `dd9ef2f` | 清单驱动节点搜索与工具架快捷入口（最多20条，不足写gap） |
| F02 | `eb90d91` | 19/20 编辑动作可自动复现，注释缺口登记，100 节点场景毫秒级 |
| F03 | `c5beb58` | 视口落盘与重载回放，节点位置/折叠/缩放/面板宽度重载保持一致 |
| G01 | `47f903b` | 场景保存恢复往返，11 条可用工作流逐字段一致，注释与30条目标留缺口 |
| G02 | `b552f5c` | 0.4/1/1.5旧场景迁移到v2，33组真实样本逐字段一致且不改外观连线 |
| G03 | `c2a849c` | 新增 shell_graph_export，11条可用工作流自动化建图连线运行检查导出全过 |
| G04 | `92e104b` | 按A01模板汇总32任务证据并如实记录合规差异 |
| H02 | `ce8d40a` | 版本配置互校零漂移并如实记录latest.yml产物过期 |
| H03 | `97d2c5b` | 本地产物临时安装根升级回滚各一次，6个可用包零丢失，30包缺口如实登记 |
| H04 | `d56e0b2` | 1000节点自动生成链真实执行零错误，三轮耗时写入报告 |
| C03 | `cc2a147` | 支持contract-11字典式端口def，13个新包类型端口规则全过 |
| G04 | `b8c7a1b` | 证据审计随任务增长动态计数并修正豁免判定 |

### H05 之后新增提交（至 2026-12-22 交接轮，20 条）

| task-id | commit | 主题 |
|---|---|---|
| H05 | `8f1b8fc` | feat(H05): 最终对标文档与全量验收，185文件1405用例全绿，缺口如实列明 |
| H05 | `22ec475` | fix(H05): 同步终轮全量186文件1409用例全绿读数 |
| I01 | `c94f701` | fix(I01): 自动布局 fitView 改走真实实例，真机全链路拖线运行重载验证通过 |
| — | `1149014` | release: v0.1.21 |
| I02 | `e1dd860` | feat(I02): 下载源可配置+多源测速回退，慢网进度不再假0 |
| T1 | `e0673bc` | T1: 收 DSH/TRAE/WorkBuddy/EvoX 四条 Agent 基线清单与只读副本 |
| T2 | `150719c` | T2: 四条 Agent 基线五列差异矩阵（指向具体 JSON 字段/行号） |
| T4 | `9e6efef` | T4: 参数级表达式接入生产执行路径（applyParamExpressions 求值 + 跨节点 ch 通道） |
| T5 | `76e1e0c` | T5: 升级链路代理透传（--proxy-server）+选中下载源落日志+网速文案统一 |
| T5 | `ccf5b90` | T5: formatSourceProbeLog 参数类型对齐 PickResult（vue-tsc 修复） |
| — | `3522c95` | release: v0.1.22 |
| T6 | `ea44757` | T6: 决策循环协议入图（turn_start/stop_check/goal_check/goal_tick/interrupt + 判停/预算/中断） |
| T7 | `5bdf7c8` | T7: R14 壳内置 def 接缝——通用 Agent 资产归壳，包只能声明式引用 |
| T8 | `60f8011` | T8: 通用 Agent 资产 MVP（shell.agent 复合节点+板块选配+令牌消费+四基线迁移+第5图跑通） |
| T11 | `9aec583` | T11: 本地一键常驻闸 gate:aziya（契约/外观/端口/槽位积木判据 + 单包扫描） |
| T12 | `669d381` | T12: 资产扩量——24 个真实纯函数工具包（可用包 30、可用工作流 35、baseline-verify PASS） |
| T12 | `cf3136e` | T12 fix: 补登 24 个 util-* 与决策循环的壳外观四表/四段帮助，更新扩量后计数断言（回归清零） |
| — | `e46aea8` | release: v0.1.23（含 T14 文档刷新 `7dbd000`；标签 `v0.1.23`；release workflow run 51057900403 成功） |
| — | `79878fe` | T14: H05 文档补记 v0.1.23 发布核对与推送后提交哈希 |
| T6 | `38de667` | T6 fix: 决策循环 loopProtocol 声明随文档存取与整图委托裸数据保真（真机闭环修复；`decision-loop-persist-t6` 4 测，全量 195 文件 1448 用例绿） |
| — | `131bf80` | T14: H05 补记 T6/T8 真机闭环与 loopProtocol 修复（38de667，全量 195 文件 1448 用例） |
| — | `44c6849` | release: v0.1.24（含 38de667 修复与 131bf80 文档；标签 `v0.1.24`；release workflow run 51065037042 全部 success） |

## 精确改动文件清单（H05 时 136 个 + 交接轮至 T12 的 `git diff --name-only b8c7a1b..669d381` 144 个 + T12 回归修复 cf3136e 36 个 + 本刷新文档）

H05 时基线（136 个）：

- `docs/aziya-baseline-gaps.json`
- `docs/aziya-baseline-manifest.json`
- `docs/aziya-evidence-template.md`
- `node-packages/README.md`
- `node-packages/_template/my-node/index.mjs`
- `node-packages/aziya.package.schema.json`
- `node-packages/pure-fn/PACKAGE-CONTRACT.md`
- `node-packages/pure-fn/index.mjs`
- `node-packages/pure-fn/package.json`
- `node-packages/pure-fn/workflows/date-format.json`
- `node-packages/pure-fn/workflows/json-pick.json`
- `node-packages/pure-fn/workflows/text-template.json`
- `node-packages/sub-array-filter/PACKAGE-CONTRACT.md`
- `node-packages/sub-array-filter/index.mjs`
- `node-packages/sub-array-filter/package.json`
- `node-packages/sub-array-filter/workflows/array-filter.json`
- `node-packages/sub-json-map/PACKAGE-CONTRACT.md`
- `node-packages/sub-json-map/index.mjs`
- `node-packages/sub-json-map/package.json`
- `node-packages/sub-json-map/workflows/json-map.json`
- `node-packages/sub-text-clean/PACKAGE-CONTRACT.md`
- `node-packages/sub-text-clean/index.mjs`
- `node-packages/sub-text-clean/package.json`
- `node-packages/sub-text-clean/workflows/text-clean.json`
- `node-packages/task/core/task-run-button.ts`
- `scripts/aziya-baseline-scan.mjs`
- `scripts/aziya-baseline-verify.mjs`
- `src/appearance-c05a.test.ts`
- `src/appearance-c05b.test.ts`
- `src/baseline-h01.test.ts`
- `src/canvas-edit-actions-f02.test.ts`
- `src/canvas-edit-actions-f02.ts`
- `src/composable-use-workflow-runner.ts`
- `src/core-directory-picker.ts`
- `src/core-execution-engine.ts`
- `src/core-expr-eval.ts`
- `src/core-node-status.ts`
- `src/core-nodes.ts`
- `src/core-registry.ts`
- `src/core-tar.ts`
- `src/g04-evidence-audit.test.ts`
- `src/g04-evidence-audit.ts`
- `src/graph-delegate-cancel.test.ts`
- `src/graph-delegate-host.test.ts`
- `src/graph-delegate-host.ts`
- `src/graph-delegate-isolation.test.ts`
- `src/graph-delegate-logs-errors.test.ts`
- `src/graph-delegate-progress.test.ts`
- `src/graph-delegate-route.test.ts`
- `src/graph-delegate-route.ts`
- `src/graph-delegate-runner.ts`
- `src/graph-delegate-semantics.test.ts`
- `src/graph-delegate-worker-core.ts`
- `src/graph-delegate.test.ts`
- `src/graph-delegate.ts`
- `src/graph-plain.test.ts`
- `src/graph-plain.ts`
- `src/layout-keep-f03.test.ts`
- `src/layout-keep-f03.ts`
- `src/loop-batch-e03.test.ts`
- `src/node-alpha-editor-shell.css`
- `src/node-alpha-node-widget-skin.css`
- `src/node-appearance-contract.ts`
- `src/node-button.ts`
- `src/node-canvas-panel.ts`
- `src/node-capability.ts`
- `src/node-color4-picker.ts`
- `src/node-content.ts`
- `src/node-delegate-host.test.ts`
- `src/node-delegate-host.ts`
- `src/node-delegate-worker-core.test.ts`
- `src/node-delegate-worker-core.ts`
- `src/node-delegate.test.ts`
- `src/node-delegate.ts`
- `src/node-executors.ts`
- `src/node-expression.ts`
- `src/node-flag-family-wiring.ts`
- `src/node-graph-status.test.ts`
- `src/node-graph-status.ts`
- `src/node-help-c04.test.ts`
- `src/node-help.ts`
- `src/node-icon-catalog.ts`
- `src/node-param-plan.ts`
- `src/node-permission-contract.ts`
- `src/node-port-contract.ts`
- `src/node-separator.ts`
- `src/node-shape-map.ts`
- `src/node-shelf-f01.test.ts`
- `src/node-shelf-f01.ts`
- `src/node-subgraph-run.ts`
- `src/node-tile-view.ts`
- `src/node-type-color.ts`
- `src/node-widget-renderers.ts`
- `src/package-doc-d01.test.ts`
- `src/package-lifecycle-d03.test.ts`
- `src/package-template-d02.test.ts`
- `src/param-meta-c02.test.ts`
- `src/param-types-c01.test.ts`
- `src/permission-dependency-d04.test.ts`
- `src/port-rules-c03.test.ts`
- `src/release-parity-h02.test.ts`
- `src/scene-migration-g02.test.ts`
- `src/scene-migration-g02.ts`
- `src/scene-roundtrip-g01.test.ts`
- `src/scene-roundtrip-g01.ts`
- `src/shell-automation-contract.ts`
- `src/shell-automation-runtime.ts`
- `src/shell-package-contract.ts`
- `src/shell-package-openings.test.ts`
- `src/shell-package-runtime.ts`
- `src/shell-scenario-g03.test.ts`
- `src/shell-scenario-g03.ts`
- `src/stress-1000-h04.test.ts`
- `src/stress-1000-h04.ts`
- `src/subgraph-diagnostics-e02.test.ts`
- `src/sys-build-electron.ts`
- `src/sys-check-shell-package.ts`
- `src/sys-delegate-worker.ts`
- `src/sys-electron-main.ts`
- `src/sys-graph-delegate-worker.ts`
- `src/sys-pack-package.ts`
- `src/sys-package-import.ts`
- `src/sys-preload.ts`
- `src/sys-seed-default-loop-workflows.ts`
- `src/sys-server.ts`
- `src/sys-shell-package-server.ts`
- `src/ui-NodeEditorShell.vue`
- `src/ui-NodeLibraryPanel.vue`
- `src/ui-RightPanel.vue`
- `src/ui-runbar.css`
- `src/ui-store.ts`
- `src/ui-types.ts`
- `src/upgrade-rollback-h03.test.ts`
- `src/upgrade-rollback-h03.ts`
- `src/use-workflow-tabs.ts`
- `src/wf-workflow-storage.ts`

### H05 之后至 T12 新增/变更文件（`git diff --name-only b8c7a1b..669d381`，144 个；其后 cf3136e 另修 36 个见提交清单）

```
docs/agent-baselines/DIFF-MATRIX.md
docs/agent-baselines/MANIFEST.md
docs/agent-baselines/dsh/dsh-workflow.json
docs/agent-baselines/inventory.json
docs/agent-baselines/trae/trae-solo.json
docs/agent-baselines/workbuddy/workbuddy-user-v7.json
docs/agent-baselines/workbuddy/workbuddy.json
docs/aziya-baseline-gaps.json
docs/aziya-baseline-manifest.json
docs/aziya-houdini-parity-h05.md
node-packages/PACKAGE-CONTRACT.md
node-packages/_template/my-node/PACKAGE-CONTRACT.md
node-packages/pure-fn/PACKAGE-CONTRACT.md
node-packages/sub-array-filter/PACKAGE-CONTRACT.md
node-packages/sub-json-map/PACKAGE-CONTRACT.md
node-packages/sub-text-clean/PACKAGE-CONTRACT.md
node-packages/util-array-chunk/PACKAGE-CONTRACT.md
node-packages/util-array-chunk/index.mjs
node-packages/util-array-chunk/package.json
node-packages/util-array-chunk/workflows/default.json
node-packages/util-array-flatten/PACKAGE-CONTRACT.md
node-packages/util-array-flatten/index.mjs
node-packages/util-array-flatten/package.json
node-packages/util-array-flatten/workflows/default.json
node-packages/util-array-group/PACKAGE-CONTRACT.md
node-packages/util-array-group/index.mjs
node-packages/util-array-group/package.json
node-packages/util-array-group/workflows/default.json
node-packages/util-array-range/PACKAGE-CONTRACT.md
node-packages/util-array-range/index.mjs
node-packages/util-array-range/package.json
node-packages/util-array-range/workflows/default.json
node-packages/util-array-sort/PACKAGE-CONTRACT.md
node-packages/util-array-sort/index.mjs
node-packages/util-array-sort/package.json
node-packages/util-array-sort/workflows/default.json
node-packages/util-array-uniq/PACKAGE-CONTRACT.md
node-packages/util-array-uniq/index.mjs
node-packages/util-array-uniq/package.json
node-packages/util-array-uniq/workflows/default.json
node-packages/util-base64-codec/PACKAGE-CONTRACT.md
node-packages/util-base64-codec/index.mjs
node-packages/util-base64-codec/package.json
node-packages/util-base64-codec/workflows/default.json
node-packages/util-date-add/PACKAGE-CONTRACT.md
node-packages/util-date-add/index.mjs
node-packages/util-date-add/package.json
node-packages/util-date-add/workflows/default.json
node-packages/util-date-diff/PACKAGE-CONTRACT.md
node-packages/util-date-diff/index.mjs
node-packages/util-date-diff/package.json
node-packages/util-date-diff/workflows/default.json
node-packages/util-hash-text/PACKAGE-CONTRACT.md
node-packages/util-hash-text/index.mjs
node-packages/util-hash-text/package.json
node-packages/util-hash-text/workflows/default.json
node-packages/util-json-diff/PACKAGE-CONTRACT.md
node-packages/util-json-diff/index.mjs
node-packages/util-json-diff/package.json
node-packages/util-json-diff/workflows/default.json
node-packages/util-json-flatten/PACKAGE-CONTRACT.md
node-packages/util-json-flatten/index.mjs
node-packages/util-json-flatten/package.json
node-packages/util-json-flatten/workflows/default.json
node-packages/util-json-merge/PACKAGE-CONTRACT.md
node-packages/util-json-merge/index.mjs
node-packages/util-json-merge/package.json
node-packages/util-json-merge/workflows/default.json
node-packages/util-json-sort-keys/PACKAGE-CONTRACT.md
node-packages/util-json-sort-keys/index.mjs
node-packages/util-json-sort-keys/package.json
node-packages/util-json-sort-keys/workflows/default.json
node-packages/util-num-clamp/PACKAGE-CONTRACT.md
node-packages/util-num-clamp/index.mjs
node-packages/util-num-clamp/package.json
node-packages/util-num-clamp/workflows/default.json
node-packages/util-num-round/PACKAGE-CONTRACT.md
node-packages/util-num-round/index.mjs
node-packages/util-num-round/package.json
node-packages/util-num-round/workflows/default.json
node-packages/util-num-stats/PACKAGE-CONTRACT.md
node-packages/util-num-stats/index.mjs
node-packages/util-num-stats/package.json
node-packages/util-num-stats/workflows/default.json
node-packages/util-text-case/PACKAGE-CONTRACT.md
node-packages/util-text-case/index.mjs
node-packages/util-text-case/package.json
node-packages/util-text-case/workflows/default.json
node-packages/util-text-pad/PACKAGE-CONTRACT.md
node-packages/util-text-pad/index.mjs
node-packages/util-text-pad/package.json
node-packages/util-text-pad/workflows/default.json
node-packages/util-text-replace/PACKAGE-CONTRACT.md
node-packages/util-text-replace/index.mjs
node-packages/util-text-replace/package.json
node-packages/util-text-replace/workflows/default.json
node-packages/util-text-split/PACKAGE-CONTRACT.md
node-packages/util-text-split/index.mjs
node-packages/util-text-split/package.json
node-packages/util-text-split/workflows/default.json
node-packages/util-text-stats/PACKAGE-CONTRACT.md
node-packages/util-text-stats/index.mjs
node-packages/util-text-stats/package.json
node-packages/util-text-stats/workflows/default.json
node-packages/util-text-trim/PACKAGE-CONTRACT.md
node-packages/util-text-trim/index.mjs
node-packages/util-text-trim/package.json
node-packages/util-text-trim/workflows/default.json
node-packages/util-url-build/PACKAGE-CONTRACT.md
node-packages/util-url-build/index.mjs
node-packages/util-url-build/package.json
node-packages/util-url-build/workflows/default.json
node-packages/workbuddy-workflow/PACKAGE-CONTRACT.md
node-packages/wq-blueprint/PACKAGE-CONTRACT.md
package.json
scripts/aziya-baseline-scan.mjs
scripts/aziya-gates.mjs
src/auto-layout-fitview-i01.test.ts
src/baseline-h01.test.ts
src/core-execution-engine.ts
src/core-nodes.ts
src/decision-loop-t6.test.ts
src/h05-final-acceptance.test.ts
src/loop-protocol.ts
src/node-canvas-panel.ts
src/node-decision-loop.ts
src/node-param-expression.ts
src/node-param-plan.ts
src/param-expression-t4.test.ts
src/shell-agent-asset-t8.test.ts
src/shell-agent-asset.ts
src/shell-builtin-defs.ts
src/shell-builtin-seam-t7.test.ts
src/shell-package-contract.ts
src/sys-electron-main.ts
src/sys-updater.ts
src/update-download-i02.test.ts
src/update-download-i02.ts
src/update-proxy-t5.test.ts
src/update-proxy.ts
src/update-source-i02.test.ts
src/update-source-i02.ts
src/updater-view.test.ts
src/updater-view.ts
```

## Houdini 对标矩阵

| Houdini 概念 | Aziya 对标实现 | 状态 | 证据 |
|---|---|---|---|
| 单节点 cook / 依赖关系 | 受控执行进程跑整图 `executeGraph` + 8 状态唯一判据；T4 参数级表达式（同节点/跨节点 `ch("node/param")`）进入生产执行路径 | ✅with_gaps | A00/A02/A03、B01、T4 |
| 同图两路径对照 | `localStorage["aziya.graphDelegate.enabled"]` 同进程路由 | ✅ | A04（输出/日志/错误/状态一致） |
| 调度语义（缓存/绕过/静音/冻结/必填/报错即停/部分执行） | 7 语义 14 用例，受控进程持久缓存 | ✅with_gaps | A05（部分执行期望缺口） |
| 取消 / 超时 / 崩溃隔离 | runId + 2 秒内 AbortError + 死循环可杀；T13 隔离副本真机手势：取消 198ms 收敛「已取消」、8s 超时显示 `执行超时（8000ms）`、按精确 PID 杀委托受控进程后报异常退出且下一次运行恢复 | ✅with_gaps | B03/B04、T13（真机；测试 fixture 非生产包） |
| 活体进度 | value/max/source/node，停止归零 | ✅with_gaps | B05 |
| 参数控件与元数据 | expression/color4/button/separator/directory；hint/group/disablewhen/expression | ✅with_gaps | C01/C02（T4 已把 expression 参数求值接生产执行路径） |
| 循环协议（决策循环） | 回合/判停/中断/预算协议入图引擎 + 新「决策循环」节点（与 E03 数据批处理「循环」区分） | ✅ | T6（判停/中断/预算/超时 7 测过；性能实测见 T6 证据；隔离副本真机三路径：done 1 轮 / interrupt 0 轮 / budget 2 轮，见 `203813-T6`；T6 fix `38de667` 保证 `loopProtocol` 存取/裸数据保真） |
| 壳内置 def 接缝 | 通用 Agent 资产归壳内置 def；包只能声明式引用（R14 禁声明/覆盖壳内置类型与 `shell.` 保留命名空间） | ✅ | T7（契约正反样本 5 测过、8 份契约副本同字节、纳入 gate:aziya） |
| 通用 Agent 资产 | `shell.agent` 复合节点 + 参数接口 + 18 类板块选配 + 壳令牌消费 + 四基线迁移 + 第 5 图跑通 | ✅with_gaps | T8（25 测过；四基线 WorkBuddy/TRAE/DSH/EvoX 逐例迁移为 `shell.agent` 并在隔离副本真机载入/运行 2 轮 budget，见 `203813-T8`；未逐例 UI 像素对拍） |
| 作者底座（槽位/积木/能力申请） | 槽位表 + 积木目录 + 能力申请接缝（09 票收口） | ✅with_gaps | T9（既有 6 文件 38 测过） |
| 黄金路径 | 全新 Agent 需求只用「实例化资产 + 选板块 + 连线」完成并跑通 | ✅ | T10（golden-record.json） |
| 常驻闸 | 契约/外观/端口/槽位积木判据进本地一键 `gate:aziya`；违规判红、修复判绿 | ✅ | T11（10 文件 60 测过；R14 正反样本） |
| 节点包与清单 | contract-11 + 临时根安装卸载 3 轮 + 权限/依赖/版本；T12 可用包 6→30（24 个 util-* 纯函数工具包，逐包契约+冒烟执行） | ✅ | D01–D05、T12（`registry.json` 为用户 WIP 未改） |
| 子图包与循环批处理 | 3 默认子图包 + 3 默认循环工作流；E03 在隔离副本经真实 utilityProcess 实跑（主进程 `[graph-delegate]` 日志 + `node.mojom.NodeService` 子进程快照） | ✅ | E01–E03、T13 |
| 节点搜索 / 工具架 / 编辑动作 | 20 上限快捷入口；19/20 编辑动作（T12 后 43 个可用节点占满 20 条） | ✅with_gaps | F01/F02（注释缺口） |
| 布局保持 / 场景往返 / 迁移 | 重载保持节点位置/折叠/缩放/面板宽；35 条可用工作流往返；3 档旧版本 35×3=105 组 | ✅with_gaps | F03（真机 CDP Page.reload）/G01/G02 |
| 自动化脚本 | shell_graph_export；35 条可用工作流建图/连线/运行/检查/导出 | ✅with_gaps | G03（纯数据宿主） |
| 升级链路 | 代理透传（`--proxy-server`）+ 选中下载源落日志 + 网速 KB/s 统一；v0.1.22 已发布 | ✅with_gaps | I02、T3、T5（隔离副本真机；另一台机器升级未验证） |
| 外观收口（形状/颜色/旗标/图标） | 壳四表唯一消费，包声明越权 100% 拦截；T6/T8/T12 新类型全部显式登记进四表；外观闸纳入 gate:aziya | ✅with_gaps | C05a/C05b、T11（无像素级真机） |
| 版本互校 / 升级回滚 / 压力 | release.config ↔ workflows/Dockerfile；本地产物临时根升级回滚（30 包零丢失）；1000 节点数据层 + T13 真机 DOM 帧率（静止 60fps；交互 43.83fps 均值 / P95 50.1ms / 最大 133.4ms） | ✅with_gaps | H02/H03/H04、T13 |

## 未验证项与 blockers

1. **注释节点**：F02 20 动作中「注释」无数据模型与渲染消费者，`gap-f02-comment-node` 仍在；G01 往返不伪造注释。
2. **另一台电脑真机升级验证**：T3（v0.1.22）与 T14（v0.1.23 / v0.1.24）的「另一台电脑真机升级」在本环境不可执行，**未验证**，需用户侧另一台机器执行（建议从旧版升级到最新 v0.1.24，包含 T6 修复 38de667）。补充：本机隔离副本已对**真实线上 GitHub Release feed** 实测检查更新 → 发现 v0.1.24 → 真实点击「开始升级」发起全量下载（0%→12%，缓存实落 `temp-Aziya-0.1.24-Windows-x64.exe` 15.6MB；因下载慢未等到完成即按 PID 停副本清理，未跑安装器；见 `200011-T14/EVIDENCE.md` §6）；该补充不替代另一台机器的安装重启实测。
3. **发版与推送**：发版为对外动作，按任务书 §5.2 **每次单独授权**；本轮先后获授权并完成 T3 v0.1.22、T14 v0.1.23 与 v0.1.24。本地新增提交已用 GitHub Data API 重放方式推送到 origin/master（GitHub API 会把提交时区规范为 +0000，本地已重建等价对象对齐，`allMatch: true`）；`git push origin v0.1.23`/`v0.1.24` 标签直接成功。v0.1.23 发布：run 51057900403 全部 job success；v0.1.24 发布：run 51065037042 全部 job success（均 verify/prepare-release/build-linux/build-windows/publish-docker success，无失败重跑）。v0.1.23 标签（e46aea8）不含 T6 修复 38de667，v0.1.24（44c6849）已包含。
4. **历史 30 包缺口闭环**：`gap-target-packages` 在 H01 时登记（6/30），T12 扩量到 30 后 `baseline-gaps.json` 不再产生该条；`gap-g01-target-workflows`（11/30）与 `gap-f01-preset-workflows`（11/20）同样因可用工作流达 35 条而移除；`gap-default-loop-workflow-runtime-seed` 如实保留（E03 三条由运行时播种）。
5. **真机范围**：T13（取消/超时/崩溃/E03 utilityProcess/1000 节点 DOM 帧率）、T6（决策循环判停/中断/超预算三路径）与 T8（四基线逐例迁移运行 `shell.agent`）均在**本机隔离副本**实测（`195207-T13` / `203813-T6` / `203813-T8`）；未做 A–E 全量两条路径真机逐例对照与四基线原界面逐像素对拍。超时读数使用 `AZIYA_GRAPH_DELEGATE_TIMEOUT_MS=8000`（同代码路径，生产默认 120000ms 未等 2 分钟实测）；崩溃为按精确 PID 杀掉委托受控进程模拟，非自然段错误/OOM。
6. **四条基线**：EvoX 原件在用户目录只读（`~/.aziya/workflows/evox.json`），仅记录 sha256 未入仓；DSH 无已装包（仅用户工作流 JSON）；T8 四基线逐例真机验证为「类型→板块映射 + 生成 `shell.agent` 工作流载入字段一致 + 真实点击在受控进程跑 2 轮 budget」，未做原基线界面逐像素对照（原四条基线本无图环/不可运行）。
7. **用户 WIP**：`node-packages/registry.json`（用户 WIP）未写入 24 个 util-* 新包；未在用户 UI 真机装载新包；evox.json 未改。
8. **环境性红**：3 个 jsdom 连线渲染测试（`wire-style-render` / `merge-multi-rail-render` / `wire-normal-runtime-props`）在 Node v26 默认环境因全局 `localStorage` 不可用（`--localstorage-file` 未给）报 `Cannot read properties of undefined (reading 'getItem')`；加 `NODE_OPTIONS=--localstorage-file=…` 后全绿，与本轮改动无关（T5 全量时既有）。
9. **只读/映射盘边界**：E03 隔离副本旧包 `resources/mock-server.js` 需手工用 `build/mock-server.js` 覆盖（`sys-patch-install.ts --with-electron` 只换 asar 内 dist/dist-electron），本票只记录未改补丁脚本。
10. **证据模板合规**：A01 模板唯一且七段完整，但任务 EVIDENCE.md 为自定义紧凑格式，非逐节模板；G04 审计如实记为 warning，未伪称严格合规。
11. **发版产物**：线上 v0.1.22 的 exe/blockmap/AppImage/deb/dist tar.gz/latest.yml/latest-linux.yml 已核对（见 `192656-T3`）；本地产物（`out/`）与 H02 记录的互校差异按原状保留，未重打。

## 验收命令

- `npm run typecheck` → RC=0（`200011-T14/typecheck.log` 与 T6 修复后 `203813-T6/typecheck.log` 均 `exit=0`）
- `node src/dev-vitest-run.ts`（`ESBUILD_BINARY_PATH=$TEMP/esbuild-0.21.5.exe`）→ 历史 H05：186 文件 / 1409 用例全绿 RC=0（H05 前一轮 185 文件 / 1405 用例亦全绿）；交接轮：T12 扩量后首次全量 194 文件 24 败（7 文件为 T12 回归）→ 修复后：默认 Node v26 下 `194 文件 / 3 败 12 红`（仅 3 个 jsdom 连线渲染测试环境性 `localStorage` 不可用，`200011-T14/full-tests-2.log`），加 `NODE_OPTIONS=--localstorage-file=…` 后 194 文件 / 1444 用例全绿；T6 真机修复后复跑 **195 文件 / 1448 用例全绿 exit=0**（`203813-T6/full-tests.log`）
- `npm run gate:aziya` → 10 文件 60 用例 PASS（`200011-T14/gate-after-fix.log`；T6 修复后 `203813-T6/gate.log` 复跑 PASS）
- `node scripts/aziya-baseline-verify.mjs` → PASS `nodes=77 (usable=50) executors=14 coreDefs=5 / packages=37 (registered=3, usable=30) / workflows=80 (user=41, userUsable=0, usable=35) / cases semantic=14 cancel=2 progress=2 error=3 layout=2 / gaps=42 wip=5`（`200011-T14/baseline-verify.txt`）
- `node src/sys-release-config-check.ts` → RC=0；`node src/sys-version-parity.ts` → RC=0（3 一致 / 3 跳过；bump 后 0.1.23 基准一致 2 处、跳过 4 处待重打）
- v0.1.23 发布核对（`200011-T14/v0123-assets-check.txt`）：Release `Aziya Shell v0.1.23`（tag v0.1.23，非 draft/prerelease）7 资产齐全：`Aziya-0.1.23-Windows-x64.exe` 133,138,318B、`.exe.blockmap` 141,789B、`Aziya-0.1.23-Linux-x86_64.AppImage` 172,917,648B、`Aziya-0.1.23-Linux-amd64.deb` 135,595,456B、`aziya-dist-0.1.23.tar.gz` 1,357,203B、`latest.yml`、`latest-linux.yml`；两份 latest 的 version=0.1.23 且声明大小与资产一致（`sizecheck OK`）
- v0.1.24 发布核对（`200011-T14/v0124-assets-check.txt`）：Release `Aziya Shell v0.1.24`（tag v0.1.24，非 draft/prerelease）7 资产齐全：`Aziya-0.1.24-Windows-x64.exe` 133,138,254B、`.exe.blockmap` 141,723B、`Aziya-0.1.24-Linux-x86_64.AppImage` 172,917,612B、`Aziya-0.1.24-Linux-amd64.deb` 135,595,852B、`aziya-dist-0.1.24.tar.gz` 1,356,362B、`latest.yml` 354B、`latest-linux.yml` 521B；两份 latest 的 version=0.1.24 且声明大小与资产一致（`sizecheck OK`）；run 51065037042 全部 job success（含 T6 修复 38de667）
- T13 真机读数见 `.scratch/verify-aziya/195207-T13/EVIDENCE.md`（不作为命令，仅供核对）
