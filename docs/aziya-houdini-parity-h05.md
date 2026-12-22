# Aziya × Houdini 对标与总验收（H05）

> 由主控生成；只读汇总 A01 底账、各任务证据与本地提交，不新建证据模板。终轮全量单测 186 文件 / 1409 用例 RC=0；typecheck RC=0。

## 总状态

- 已完成：A00、A01、A02、A04、F03、H02 配置互校（✅已完成）。
- ✅with_gaps：A03、A05、B01–B05、C01–C05b、D01–D05、E01–E03、F01、F02、G01–G04、H01、H02 产物互校、H03、H04。
- 缺口已登记：`docs/aziya-baseline-gaps.json` 44 条（含 `gap-target-packages` 6/30、`gap-g01-target-workflows` 11/30、`gap-f01-preset-workflows` 11/20、`gap-f02-comment-node`）。
- 未完成/阻塞：30 真实可用包目标（6/30）；注释节点数据模型；Electron 隔离真机全链路 e2e 与全量 5/5 发版产物互校。

## 证据目录（38 个，均含 EVIDENCE.md；.scratch 不入库）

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

## 提交清单（39 条任务提交）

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

## 精确改动文件清单（136 个）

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

## Houdini 对标矩阵

| Houdini 概念 | Aziya 对标实现 | 状态 | 证据 |
|---|---|---|---|
| 单节点 cook / 依赖关系 | 受控执行进程跑整图 `executeGraph` + 8 状态唯一判据 | ✅with_gaps | A00/A02/A03、B01 |
| 同图两路径对照 | `localStorage["aziya.graphDelegate.enabled"]` 同进程路由 | ✅ | A04（输出/日志/错误/状态一致） |
| 调度语义（缓存/绕过/静音/冻结/必填/报错即停/部分执行） | 7 语义 14 用例，受控进程持久缓存 | ✅with_gaps | A05（部分执行期望缺口） |
| 取消 / 超时 / 崩溃隔离 | runId + 2 秒内 AbortError + 死循环可杀 | ✅with_gaps | B03/B04（测试 fixture，非生产包） |
| 活体进度 | value/max/source/node，停止归零 | ✅with_gaps | B05 |
| 参数控件与元数据 | expression/color4/button/separator/directory；hint/group/disablewhen/expression | ✅with_gaps | C01/C02（expression 未自动接引擎求值） |
| 端口规则与错线提示 | name/type/required/max + 类型兼容/必填/最大连接数 | ✅with_gaps | C03（13 新包类型字典 def 已纳入） |
| 节点帮助（用途/参数/输入输出/例子） | 三处可见，18 个可用类型 | ✅with_gaps | C04 + fix(C04) |
| 外观收口（形状/颜色/旗标/图标） | 壳四表唯一消费，包声明越权 100% 拦截 | ✅with_gaps | C05a/C05b（无像素级真机） |
| 节点包与清单 | contract-11 + 临时根安装卸载 3 轮 + 权限/依赖/版本 | ✅with_gaps | D01–D05（6/30 包） |
| 子图包与循环批处理 | 3 默认子图包 + 3 默认循环工作流 | ✅with_gaps | E01–E03（E03 未起真实 utilityProcess） |
| 节点搜索 / 工具架 / 编辑动作 | 20 上限快捷入口；19/20 编辑动作 | ✅with_gaps | F01/F02（注释缺口） |
| 布局保持 / 场景往返 / 迁移 | 重载保持节点位置/折叠/缩放/面板宽；11 工作流往返；3 档旧版本 33 组 | ✅with_gaps | F03（真机 CDP Page.reload）/G01/G02 |
| 自动化脚本 | shell_graph_export；11 条可用工作流建图/连线/运行/检查/导出 | ✅with_gaps | G03（纯数据宿主） |
| 版本互校 / 升级回滚 / 压力 | release.config ↔ workflows/Dockerfile；本地产物临时根升级回滚；1000 节点 | ✅with_gaps | H02/H03/H04 |

## 未验证项与 blockers

1. **30 个真实可用包**：当前 6/30，未造空包；`gap-target-packages` 记入清单。H01 第 10 周终复核仍需补齐。
2. **注释节点**：F02 20 动作中「注释」无数据模型与渲染消费者，`gap-f02-comment-node`；G01 往返不伪造注释。
3. **Electron 隔离副本全链路 e2e**：仅 F03 做过四步隔离副本 CDP `Page.reload` 真机验证；A–E 两路径对照、停止/超时/崩溃三类用例主要在纯数据与受控进程层验证。8201 用户实例全程未碰（未调用 shell_shell_restart，未按进程名杀进程）。
4. **1000 节点真机 DOM 帧率**：H04 验证数据层 + 真实执行引擎（115.86–136.06ms），未起 Electron 渲染 1000 瓦片。
5. **发版产物 5/5 互校**：`out/latest.yml` 与 exe 仍为 0.1.14，package.json 为 0.1.20，`sys-version-parity.ts` 诚实跳过 3 处；未重打线上包。
6. **其他已登记未接入口**：C01 expression 未自动接引擎求值；C03 规则表未接拖线入口；C04 帮助预览限高 190px；D01 主契约 §13.3 未收 5 种新参数词；D03 未走 HTTP 路由；D04 workspace.read 仅目录登记；D05/E01 未真机装载；F01/F02/F03 部分真机手势未验证；E03 未起真实 utilityProcess。
7. **证据模板合规**：A01 模板唯一且七段完整，但任务 EVIDENCE.md 为自定义紧凑格式，非逐节模板；G04 审计如实记为 warning，未伪称严格合规。

## 验收命令

- `npm run typecheck` → RC=0
- `node src/dev-vitest-run.ts`（`ESBUILD_BINARY_PATH=$TEMP/esbuild-0.21.5.exe`）→ 186 文件 / 1409 用例全绿 RC=0（H05 前一轮 185 文件 / 1405 用例亦全绿）
- `node src/sys-release-config-check.ts` → RC=0；`node src/sys-version-parity.ts` → RC=0（3 一致 / 3 跳过）
- `node scripts/aziya-baseline-verify.mjs` → PASS
