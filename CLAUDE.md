# CLAUDE.md — Aziya Shell 项目宪法

> 本文件是项目级最高约束。与全局规则冲突时以本文件为准。
> 最后更新：2026-11-28。事实来源：根目录 `package.json`、`node-packages/README.md`（v2）、`system-seed/node-packages/README.md`（v1）。

## 0. 项目定位

- **这是应用壳，不是业务应用。** `package.json` 自述 `Aziya Shell`：「业务能力由安装后 node-packages 目录提供」。
- 发布包只装壳 + 规范：`dist-electron/electron-builder.yml` 的 `files`/`extraResources` 只带 `node-packages/README.md` 与 `aziya.package.schema.json`，不带任何业务包。
- 装机态默认 `external`（`src/sys-packages-mode.ts:8-11`）；开发态默认 `bundled`（编译期包表），仅作排障口子。
- 判断「改动是否越界」的唯一标准：**它是否让壳依赖了某个具体业务节点？** 是 → 拒绝。

## 1. 边界（硬约束）

### 壳负责
- Electron 窗口、托盘、设置、用户数据根、安装包构建。
- 外置节点包扫描、装载、启用/禁用、卸载；节点画布、端口、控件、Board 渲染与执行引擎。
- Agent / MCP 自动化接口（`shell_*` 工具）。

### 包负责
- 节点定义、参数控件、端口、应用态 Board、业务逻辑、后端执行器、包内静态资源、版本与权限声明。

### 包不得做
- 修改 `resources/app.asar`、壳源码或构建产物。
- 依赖 `src/**`、`node-packages/**` 的仓内路径，或 `host-map.generated.ts`。
- 假设安装目录/用户目录/数据根固定。
- 在模块求值期启动定时器、联网、写文件、弹 UI（`check:package` 打桩比对活跃 handle，命中即 RED）。
- 打包 Vue（`ctx.h` / `ctx.defineComponent` 由壳提供）。

### 壳不得做
- 在 `src/` 新增具体业务节点类型的实现或硬编码判断。类型的真相源是包内声明。
- 把某个包的私有依赖（`assets/`、专属 SDK、Board 组件）搬进壳。

## 2. 两种包契约

| | v2（外置，唯一未来） | v1（内嵌，存量待迁） |
|---|---|---|
| 位置 | `<安装目录>/node-packages/<id>/` | 仓内 `node-packages/<slug>/`、`system-seed/node-packages/` |
| 清单 | `package.json`，`specVersion: 2` | `node.json` + `executor.ts` + `index.ts` + `Board.vue` |
| 入口 | `index.mjs` 导出 `register(ctx)`，可选 `server.mjs` | `apply(scope)`，编译期 glob 装载 |
| 状态 | 当前实装 **0 个** | 404 + 401 个文件已移出公开仓库（备份 `F:/临时/Aziya_v1_assets_backup_20261128`），本地保留仅供转换，禁止新增 |

- 新节点一律 v2。v1 素材只减不增；迁移顺序：最小 v2 包 → 装载/注册/执行/卸载验收 → 逐块搬业务 → 删旧 `apply`/`executor.ts`/`host-map`。
- v2 目录名必须等于 `manifest.id`；`manifest.types` 是节点类型的唯一声明；`register(ctx)` 实际注册的类型必须与之一致（`src/shell-package-runtime.ts:88-133`）。
- 类型名、端口名、输出键发布后不得静默改名；改名必须升主版本并提供迁移说明。

## 3. 运行模式

- `external`：扫描安装目录 `node-packages/`，`specVersion !== 2` 的旧包被忽略；v2 包 import `index.mjs` 并注册。
- `bundled`：`src/node-packages/bundled-registry.ts` 编译期包表，dev 排障用，非默认交付形态。
- 切换入口：`AZIYA_PACKAGES_MODE`（`sys-preload.ts` 透传），启动自检日志搜 `[启动自检]` / `packagesMode=`。
- 面板 ⟳ 钩子 `__aziyaRescanPackages` 走完整 rescan：卸载 → 扫盘 → 交表 → 装配。

### 装机后投放（应用态）

- **节点包根** = `<安装目录>/node-packages/<id>/`（exe 旁）。launcher 启动时 `mkdir` + `W_OK` 检查（`sys-electron-main.ts:569-577`）；只装载 `specVersion=2`，旧包忽略。`<安装目录>/resources/node-packages/` 只有 README + schema，是只读规范，不是包根。
- **工作流根** = 默认 `C:\Users\<名>\.aziya\data\workflows\<page>.json`（`core-workspace-roots.ts:18-23`）；装机态可用 `AZIYA_DATA_ROOT` + `AZIYA_PRIVATE_ROOT` 覆盖（两个必须同时给，否则半隔离）。**禁止把工作流写进安装目录** —— 那是用户数据，不在程序区。
- 生效方式：包放入目录后重启应用或点节点包面板 ⟳；工作流走 `POST /api/workflows/import`（归一 + 同名不覆盖）或落盘后重新打开。
- 顺序铁律：先包装载成功 → `shell_node_catalog` 能查到 type → 再导入引用该 type 的工作流，否则节点被隐形表滤掉。
- 投放工具：`node src/sys-deploy-payload.ts --exe-dir=<安装目录> --pkg=<v2包目录> [--workflow=<json>] [--data-root=<dir>] [--apply] [--force]`。默认 dry-run、同名不覆盖；`--force` 才覆盖。

## 4. 开发规则（AI 必读）

1. **不批量迁移。** 按 import 入度从叶子到枢纽，迁一个 → 验一个 → 删一个 v1 目录；任一断链即回滚。
2. **先立闸后迁移。** 在迁第一个包之前确认 `check:package` 能判红，禁止把校验当事后补的手续。
3. **不另搭第二套写盘。** 工作流导入统一走 `src/wf-workflow-import.ts`：三种导出形状归一、同名永不覆盖、与读侧共判据。
4. **先包后图。** 节点包未装载成功前不要导入引用其类型的文档；节点会被隐形表滤掉。
5. **文档只存数据。** 工作流文档存 type 名 + widget 值 + 边 + 布局，不存实现代码；禁用/卸载只隐形、不删数据。
6. **端口/控件白名单。** 新端口类型必须先确认壳已注册；`check:package` 按 `validPorts()` 判红。
7. **求值期零副作用。** `index.mjs`/`server.mjs` 顶层不得启动定时器、联网、写文件或弹 UI。
8. **权限只公示。** `permissions` 当前不代表 OS 沙箱隔离；v2 包是用户主动安装的可信代码。

## 5. 门禁（改动后按序跑）

| 命令 | 用途 |
|---|---|
| `npm run check:package -- <pkg>` | 单包 schema/副作用/体积/端口/types 一致性；必须输出 `PACKAGE=OK` |
| `npm run diff:node` | 与旧树定义对账（drift/orphan 非零退出） |
| `npm run typecheck` | 全量类型检查 |
| `npm test` | 单测 |
| `npm run dist:parity` | 装机产物一致性 |

八步 Agent 验收（每个新包必做）：`shell_node_catalog` → `shell_node_add` → `shell_node_update` → `shell_edge_connect` → `shell_verify` → `shell_run` → 禁用/启用 → 数据不丢。

## 6. 仓库纯化路线（当前状态）

| 阶段 | 动作 | 核验命令 |
|---|---|---|
| 0 冻结立闸 | v1 素材不再新增；bundled 标 dev-only | `grep -n 'return p.packaged' src/sys-packages-mode.ts` |
| 1 模板 | 建最小 v2 包 | `npm run check:package -- <pkg>` |
| 2 迁移 | 叶子→枢纽逐包迁 | `grep -rl '"specVersion": 2' node-packages --include=package.json \| wc -l` |
| 3 切耦合 | 清 src 静态引用、副本、死依赖 | `grep -rl 'node-packages/' src --include='*.ts' --include='*.vue' \| wc -l` |

当前基线：v2 包 **0**；src 引用业务路径 **85 个文件**（本地开发仍依赖仓外素材，装机 external 态不依赖）；死依赖 `@codemirror/*`(6)、`echarts`（src 零 import）；业务 SDK `@larksuiteoapi/node-sdk`、`qrcode` 只服务 bridge 包。业务素材从 git 移除但物理保留：`node-packages/*`（除 README + schema）、`system-seed/` 已加入 `.gitignore`。

## 7. 已知陷阱

- `bundled` 档的动态 import 必须用**字面量 specifier**（`sys-main.ts:253-260`）；改成运行时拼 URL 会被 Vite 当静态资源内联成 `data:video/mp2t`，CSP 直接拒。
- 端口是真 Dre：顶部输入 / 底部输出，左右不提供接口；widget 型口双写 `widgets` + `ports.input`，纯数据口只进 `ports.input`。
- 设计 token 单一落点：同名变量跨文件同档不同值会触发 R13/R16 预算门（只许减）。
- `vite.config.ts:380` 注释称 markdown-it/katex 已卸载，与 `package.json` 事实矛盾；实际仍在用，勿据注释删依赖。
- `dist-new/`、`dist-pkg/` 为本地构建快照，已加入 gitignore，不进公开仓库。

## 8. 变更记录

- 2026-11-28：初版。基于 v2 包规范、装机态 external 判定、多专家共识（100%）确立「发布态纯壳、源码态待纯化」路线。
- 2026-11-28：公开仓库纯化。注释层清理净减约 1638 行；v1 业务素材（404 + 401 文件）移出 git 跟踪并加忽略规则，备份在仓库外；README / CHANGELOG 同步为纯壳口径；多专家二轮共识 100%。
