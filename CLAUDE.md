# CLAUDE.md — Aziya Shell 项目宪法

> 本文件是项目级最高约束。与全局规则冲突时以本文件为准。
> 最后更新：2026-12-29。事实来源：根目录 `package.json`、`node-packages/PACKAGE-CONTRACT.md`（contract-11，硬规则）、`node-packages/README.md`（v2 字段说明）、`node-packages/AGENTS.md`（给 Agent 的行动指令）。

## 0. 项目定位

- **这是应用壳，不是业务应用。** `package.json` 自述 `Aziya Shell`：「业务能力由安装后 node-packages 目录提供」。
- 发布包只装壳 + 规范：`dist-electron/electron-builder.yml` 的 `files`/`extraResources` 只带 `node-packages/PACKAGE-CONTRACT.md`、`README.md` 与 `aziya.package.schema.json`，不带任何业务包。
- 装机态默认 `external`（`src/sys-packages-mode.ts` 的 `resolvePackagesMode()`）；开发态默认 `bundled`（编译期包表），仅作排障口子。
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

### 加法条款：业务前后端承接与壳级通用代码节点池（2026-12-30 落账）
- **合法边界（加法，不推翻上文「壳不得做」与 §2 contract-11）**：壳承接业务前后端的通用运行面（节点画布/控件/Board 渲染、外置包装载、后端执行器与 `shell_*` 自动化接口），并提供壳级**通用模块化代码节点池**与自动迁移引擎；两者均属壳设施，不含具体业务节点类型硬编码，不搬入任何包的私有代码或依赖，保持「壳设施 / 通用代码节点池 / 具体业务包」三层解耦。具体业务节点类型、业务逻辑与私有资产仍以包内声明为唯一真相源，受 contract-11 与原「壳不得做」约束。
- **自动迁移引擎的运行边界**：默认 `dry-run`（只出计划、不写盘）；仅在同时给出 `AZIYA_DATA_ROOT` + `AZIYA_PRIVATE_ROOT` 的隔离数据根内生效（禁止半隔离，见 §3），绝不写入安装目录、默认用户数据根或 `resources/app.asar`。
- **与 8201 铁律的关系（§4.1）**：8201 只绑本机回环，是 8201 装机实例的自动化面；自动迁移引擎绝不自动重启、顶掉或改写 8201 装机实例，也不得触发 `shell_shell_restart` 或单实例锁的「启动即顶掉旧实例」语义。涉及装机实例的重启、替换或改写仍只走 §3 中显式授权的投放/热替换路径并经用户确认。

## 2. 两种包契约

| | v2（外置，唯一未来） | v1（内嵌，存量待迁） |
|---|---|---|
| 位置 | `<安装目录>/node-packages/<id>/` | 仓内 `node-packages/<slug>/`、`system-seed/node-packages/` |
| 清单 | `package.json`，`specVersion: 2` | `node.json` + `executor.ts` + `index.ts` + `Board.vue` |
| 入口 | `index.mjs` 导出 `register(ctx)`，可选 `server.mjs` | `apply(scope)`，编译期 glob 装载 |
| 状态 | 当前实装 **34 个**顶层 v2 包目录（不含 `_template` 骨架与 gitignore 的本地样包 `example-node`；数字会漂，核验命令见 §6） | 404 + 401 个文件已移出公开仓库（备份 `F:/临时/Aziya_v1_assets_backup_20261128`），本地保留仅供转换，禁止新增 |

- 新节点一律 v2。v1 素材只减不增；迁移顺序：最小 v2 包 → 装载/注册/执行/卸载验收 → 逐块搬业务 → 删旧 `apply`/`executor.ts`/`host-map`。
- **v2 包必须满足 `node-packages/PACKAGE-CONTRACT.md` 的七条硬规则（contract-11）**，缺一条就不装载：
  ① 必带预设工作流（`workflows/*.json`，图里节点全部来自本包 types）；
  ② 依赖/引擎/代码全在包目录内（禁裸包名、绝对路径、远程导入）；
  ③ 绑定设置走壳开放接口（`ctx.*` / `context.store`），落点 `<隐私根>/package-data/<id>/`；
  ④ 删包即净（节点、工作流、私有数据一起消失）；
  ⑤ 内容只在本包目录；
  ⑥ 唯一例外是壳生成的登记表 `node-packages/registry.json`（登记动作写在包内 `package.json`）；
  ⑦ 包内必须自带 `PACKAGE-CONTRACT.md` 副本且版本不落后（规则随包走，包被拷走也能自解释）。
- **规则本体必须出现在安装目录**（不只是源码树）：`extraFiles` 把 4 份规范 + `_template/` 摆到 `$INSTDIR\node-packages\`；启动时 `src/sys-package-docs.ts` 再从 `resources\node-packages\` 同步一次（升级 `RMDir /r`、用户手删都能自愈）。
- 判定实现只有一份：`src/shell-package-contract.ts`，三处调用者（扫描接口 / 后端执行器装载 / `check:package`）共用，文档与代码同版本（`contract-N`）。
- v2 目录名必须等于 `manifest.id`；`manifest.types` 是节点类型的唯一声明；`register(ctx)` 实际注册的类型必须与之一致（`src/shell-package-runtime.ts` 的 `registerShellPackage()`）。
- 类型名、端口名、输出键发布后不得静默改名；改名必须升主版本并提供迁移说明。

## 3. 运行模式

- `external`：扫描安装目录 `node-packages/`，`specVersion !== 2` 的旧包被忽略；v2 包 import `index.mjs` 并注册。
- `bundled`：编译期包表档，由 `src/sys-packages-mode.ts` 的 `resolvePackagesMode()` 决定（显式给 `bundled` 才走），dev 排障用，非默认交付形态；无独立 registry 源文件。
- 切换入口：`AZIYA_PACKAGES_MODE`（`sys-preload.ts` 透传），启动自检日志搜 `[启动自检]` / `packagesMode=`。
- 面板 ⟳ 钩子 `__aziyaRescanPackages` 走完整 rescan：卸载 → 扫盘 → 交表 → 装配。

### 装机后投放（应用态）

- **节点包根** = `<安装目录>/node-packages/<id>/`（exe 旁）。launcher 启动时 `mkdir` + `W_OK` 检查（`src/sys-electron-main.ts` 的 `boot()`）；只装载 `specVersion=2`，旧包忽略。同目录下 `PACKAGE-CONTRACT.md` / `README.md` / `AGENTS.md` / `aziya.package.schema.json` / `_template/` 是规范与骨架、`registry.json` 是登记表（都不是包；`.` / `_` 开头的目录不扫描）。`<安装目录>/resources/node-packages/` 是同一批规范的只读副本，同时充当启动播种的源头。
- **工作流根** = 默认 `C:\Users\<名>\.aziya\data\workflows\<page>.json`（`src/core-workspace-roots.ts` 的 `defaultWritableRoots()`）；装机态可用 `AZIYA_DATA_ROOT` + `AZIYA_PRIVATE_ROOT` 覆盖（两个必须同时给，否则半隔离）。**禁止把工作流写进安装目录** —— 那是用户数据，不在程序区。
- **包内预设工作流由壳物化**：`src/sys-node-package-bootstrap.ts` 在每次后端启动时扫描 → 校验 → 把 `workflows/*.json` 铺到工作流根（只补不覆盖，用户改过的以用户为准），并重建 `registry.json`；包删掉后它种下的图与 `package-data/<id>/` 一起清。
- 生效方式：包放入目录后重启应用或点节点包面板 ⟳；工作流走 `POST /api/workflows/import`（归一 + 同名不覆盖）或落盘后重新打开。
- 顺序铁律：先包装载成功 → `shell_node_catalog` 能查到 type → 再导入引用该 type 的工作流，否则节点被隐形表滤掉。
- 投放工具：`node src/sys-deploy-payload.ts --exe-dir=<安装目录> --pkg=<v2包目录> [--workflow=<json>] [--data-root=<dir>] [--apply] [--force]`。默认 dry-run、同名不覆盖；`--force` 才覆盖。
- **前端热替换（免重装）**：`npm run patch:install [-- --dir=<安装目录>] [--keep=3]` = `npm run build` + 解开 `<安装目录>/resources/app.asar` → 换其 `dist/` → 重打覆盖（原件备份成 `app.asar.bak-<时间戳>`，只留最近 N 份）。只动渲染层，不碰 `dist-electron/`、`package.json`、`node-packages/`；改了主进程（`sys-electron-main.ts` 等）加 `-- --with-electron` 连 `dist-electron/` 一起换（需先 `npm run build:electron`，`sys-patch-install.ts` 支持）。Electron 对 asar 按需读，**替换后必须完全退出（含托盘）再开**；应用更新/重装会覆盖掉这份热补丁。
- **CDP 调试口（默认关闭，2026-12-11 用户拍板方案 A）**：设环境变量 `AZIYA_CDP_PORT=<1-65535>` 再启动壳即开启 `http://127.0.0.1:<端口>`（`sys-electron-main.ts` 在 app ready 前 appendSwitch）。**开着时任何本机进程都能经 CDP 控制壳、读会话数据** —— 只允许调试会话临时设置、用完即关（不留常开）；启动器 `-DebugPort=<n>` 参数会写同一个用户级变量（命令行 `--remote-debugging-port` 被 Electron fuse 焊死，只能走环境变量）；要关闭就移除该变量并重启壳。

## 4. 开发规则（AI 必读）

1. **不批量迁移。** 按 import 入度从叶子到枢纽，迁一个 → 验一个 → 删一个 v1 目录；任一断链即回滚。
2. **先立闸后迁移。** 在迁第一个包之前确认 `check:package` 能判红，禁止把校验当事后补的手续。
3. **不另搭第二套写盘。** 工作流导入统一走 `src/wf-workflow-import.ts`：三种导出形状归一、同名永不覆盖、与读侧共判据。
4. **先包后图。** 节点包未装载成功前不要导入引用其类型的文档；节点会被隐形表滤掉。
5. **文档只存数据。** 工作流文档存 type 名 + widget 值 + 边 + 布局，不存实现代码；禁用/卸载只隐形、不删数据。
6. **端口/控件白名单。** 新端口类型必须先确认壳已注册；`check:package` 按 `validPorts()` 判红。
7. **求值期零副作用。** `index.mjs`/`server.mjs` 顶层不得启动定时器、联网、写文件或弹 UI。
8. **权限登记即开放。** `permissions` 不只是公示：未登记 `network.fetch` 时 `context.fetchJson` 直接抛错；包私有持久化只在 `context.store`（落 `package-data/<id>/`）。没有 OS 级沙箱，v2 包仍是用户主动安装的可信代码。
9. **契约是硬闸。** 写包前读 `node-packages/PACKAGE-CONTRACT.md`；`npm run check:package` 判红就是不能交付，禁止绕过闸改包。装机器上不合规的包**不装载**（节点、预设工作流、后端执行器全不出现），不是警告后照跑。

## 4.1 端口段（2026-11-29 用户裁定：dev 端口改 33366）

本规则由 `src/agent-doc-rules.test.ts` 机器强制（33366 白名单 + 全 src 禁 8100/8101）。

| 端口 | 归属 | 说明 |
|---|---|---|
| **33366** | **本仓 vite dev**（`npm run dev`） | `vite.config.ts` 的 `server.port`，`strictPort: true`；`src/dev-url.ts` 缺省同号 |
| **8201** | 本壳后端 aziya-shell | `sys-server.ts` / `sys-backend-config.ts` 缺省；vite `proxy` 的 `/api`、`/ws` 目标 |
| 8095 | 主入口 router | 托管 dist，反代到内部 mock |
| 8100 / 8101 | ❌ **不是我们的** | `D:\NInfer`（openaziya）的 vite / mock。dev 曾钉在 8100，浏览器那个页面其实是别人的项目 |

**判身份不看端口号，看 `/api/health` 的 `app`**：`aziya-shell` = 本壳，`openaziya-mock` = 母项目。
**禁止**再把任何前端/后端地址指回 8100/8101，也禁止在别处另抄一份缺省端口（唯一真源 `server.port` + `DEV_WEB_ORIGIN`）。
验证 UI 前先确认 `http://127.0.0.1:33366/api/health` 回的是 `aziya-shell`；起 dev 前需有本壳后端在跑（`npm run mock` 或已装壳）。

## 4.2 任务流（GitHub Issues 唯一入口，2026-12-29 用户裁定）

- **后续所有任务以 GitHub Issues 为唯一入口与唯一真相源。** 各 agent 直接读票认领、在卡下留言、贴验收证据后关单，不靠人来回传话；口径与 `CONTRIBUTING.md` §Issues 同源。
- 建卡用 `.github/ISSUE_TEMPLATE/task.md` / `bug.md`：目标、背景出处、范围（做/不做）、可验证验收标准、相关文件；标签 `P0/P1/P2` + 领域 + `ai-ready`。安全问题走 `SECURITY.md`，不开公开卡。
- 共同验收线：`npm run typecheck`、`npm test`、`npm run gate:aziya` 全绿；提交信息带 issue 号便于回溯。
- `docs/ROADMAP.md` 保留叙述与终局目标，**不再充当任务清单**；其未完成项已建卡（#1–#9）。禁止在仓内另立第二套派工清单，或以聊天传话替代 Issues。
- Agent 开工先读目标 Issue 与 `git status`；只动自己认领的账行，不越权代劳、不擅自关闭他人卡。

## 5. 门禁（改动后按序跑）

| 命令 | 用途 |
|---|---|
| `npm run check:package -- <pkg>` | 契约（R1–R7）+ schema + 副作用 + 端口 + types 一致性；必须输出 `PACKAGE=OK ... workflows=N 张` |
| `npm run typecheck` | 全量类型检查 |
| `npm test` | 单测 |
| `shell_review_run`（自动化命令） | 壳自审：契约三处同源 / 命令数同步 / 副本新鲜度 / 包状态 / 壳边界抽查；Agent 改完壳或包代码必须调用，FAIL 不交付（秒级，重门禁仍走上面两项） |
| `npm run dist:parity` | 装机产物一致性 |
| `npm run dist:guard` | 成品目录唯一性校验 + **自动清理**：`directories.output` 必须是 `out`；删仓根 `dist-*` 旧产物、ad-hoc `builder-*.yml`、`out/` 里非当前版本的安装包 |

**成品目录固定为仓根 `out/`**：新版直接覆盖旧版，仓根永远只有一个成品目录、一份 `electron-builder.yml`。
**禁止**为发版复制 `builder-v0XX.yml` 改 `output` 绕开 EBUSY（那是 `dist-v010/v011/v012` 越堆越多的成因）。
**清理全自动**，不需要人再敲命令（2026-11-29 用户裁定）：`dist:dir` / `dist:win` 开头与结尾各跑一次
`sys-dist-guard`（sweep），删旧产物目录、旧版本安装包、ad-hoc 配置；`sys-dist-clean` 与 guard 共用
`src/sys-dist-locks.ts`：占用者是**本仓内**进程（`out/win-unpacked/Aziya.exe` 等）→ 自动 `taskkill /T /F`
后重删，占用者是**仓外**进程（装机版 Aziya、编辑器索引、杀毒）→ 不动，点名报出来。旧包淘汰靠 git 历史，不靠本地留档。

**应用态默认摆放（2026-11-29 用户裁定：不许全堆中栏）**：
- 栏归属唯一实现 `src/core-zone-balance.ts`：记录 → 能力包声明 `usage.layout.zone` → 画布外侧边缘 → 其余进候选池，按 `(y, x, id)` 稳定排序逐个补「当前数量最少的栏」⇒ 三栏数量差 ≤ 1。
- 布局规则版本 `APP_LAYOUT_VERSION`（`core-zone-record.ts`）：版本缺失/落后的旧 `ui.appLayout` **不恢复**，按现行规则重建一次（只丢摆放，不丢暂存区）。改摆放规则必须 +1。
- 列宽一律写**像素**（`applyDefaultProportions` / `enforceSideMinWidths`）：dockview v8 的 `fromJSON` 按像素解析 `size`；写 `0.2` 这种比例会被钳成 `minimumWidth≈100px` ⇒ 侧栏 110px、中文标题逐字竖排。
- 空栏占位（`ui-RailPanel.vue`）**始终挂在树上** —— 它是列骨架与「拖入替位」的锚点，删掉会让首建退化成「无 position 的根组」乱序；使用态渲染为透明，只有编辑态画虚线提示。

八步 Agent 验收（每个新包必做）：`shell_node_catalog` → `shell_node_add` → `shell_node_update` → `shell_edge_connect` → `shell_verify` → `shell_run` → 禁用/启用 → 数据不丢。

### 5.1 重复错误 → 强制手段对照表

同类错误出现两次即建行；新检查必须在真实旧错误上证伪（RED→GREEN）才收编。只有文字没有强制手段的条目禁止留表。

| 规则 | 强制手段（代码） | 证伪记录 |
|---|---|---|
| 契约版本只认 `PACKAGE-CONTRACT.md` 首屏「契约版本：contract-N」声明行，正文 `contract-N` 一律不参与判定 | `checkRuleCopy` + 自审 `declaredContractVersion`（`src/shell-review-checks.ts`）；`src/contract-version-parse.test.ts` | `.scratch/verify-aziya/145945/`：改前 RED 2 失败（正文 contract-99 掩盖落后 contract-6 / 无声明行靠正文蒙混），改后 GREEN 4 通过，全量 45→46 文件 295→303 用例绿 |
| `shell_review_run` 的「AGENTS 命令数=真表」不得自比较：服务端读 AGENTS.md 声明数与真表长度比，忽略前端传参 | `commandCountCheck` + `declaredCommandCount`（`src/shell-review-checks.ts`）；路由 `node-packages/routes/core/routes-agent-state.ts`；`src/shell-review-checks.test.ts` | `.scratch/verify-aziya/145945/`：改前 RED（前端两端都填真表长度、永远相等），改后隔离后端实证——AGENTS 改 99 条→`failed:1`「声明 99 vs 真表 36」，复原 36→`failed:0`；单测 8 用例绿 |
| `vendor/` 不是判据盲区，违规塞进去照常判红；只有 `node_modules/` 豁免 | `src/shell-package-contract.ts` 移除 6 处 vendor 豁免；`src/vendor-gate.test.ts` | `.scratch/verify-aziya/144058/`：RED 6 失败 → GREEN 8 通过，全量 44 文件 291 用例绿 |
| 外观 token 只有壳能定义，包不得在 CSS 字符串里自造 `--xxx`（换主题不跟随）；BEM 类名 `--mod:` 不算 | `checkPrivateTokens` DS-03（`src/shell-package-contract.ts`）+ `src/board-token-contract.test.ts`；标准见 `PACKAGE-CONTRACT.md` §8.6 | `.scratch/verify-aziya/160320/`：RED 2 失败（私有 token 未判红 / BEM 误伤）→ 修正 GREEN 6 通过；真实装机 wq-blueprint 命中 21 个私有 token、wq-stage1 命中 0；全量 47 文件 309 用例绿 |

## 6. 仓库纯化路线（当前状态）

| 阶段 | 动作 | 核验命令 |
|---|---|---|
| 0 冻结立闸 | v1 素材不再新增；bundled 标 dev-only | `grep -n 'return p.packaged' src/sys-packages-mode.ts` |
| 1 模板 | 建最小 v2 包 | `npm run check:package -- <pkg>` |
| 2 迁移 | 叶子→枢纽逐包迁 | `grep -rl '"specVersion": 2' node-packages --include=package.json \| wc -l` |
| 3 切耦合 | 清 src 静态引用、副本、死依赖 | `grep -rl 'node-packages/' src --include='*.ts' --include='*.vue' \| wc -l` |

当前基线（2026-12-29 实测；两个数都会漂，以本表核验命令为准）：顶层 v2 包目录 **34 个** = 24 个 util-* + pure-fn + 3 个 sub-*（array-filter/json-map/text-clean）+ core-data-table + core-file-io + core-script-run + h6-canonical-nodes + workbuddy-workflow + wq-blueprint（`_template/my-node` 骨架与 gitignore 的本地样包 example-node 不算，故 `git ls-files 'node-packages/*/package.json'` 命中 35 含 1 个模板骨架）；src 引用 `node-packages/` 的文件 **211 个**（其中测试 103、非测试 108）；死依赖 `@codemirror/*`(6)、`echarts`（src 零 import）已移除；业务 SDK `@larksuiteoapi/node-sdk`、`qrcode` 只服务 bridge 包。业务素材自 2026-12-20 重新纳入版本管理（前端构建直接从 `node-packages/**` import，CI 干净检出不能缺）；`system-seed/`、`node-packages/example-node/` 仍忽略。

## 7. 已知陷阱

- `bundled` 档的动态 import 必须用**字面量 specifier**（`src/sys-main.ts` 里那句 `await import('../node-packages/bundled-registry.ts')`）；改成运行时拼 URL 会被 Vite 当静态资源内联成 `data:video/mp2t`，CSP 直接拒。
- 端口是真 Dre：顶部输入 / 底部输出，左右不提供接口；widget 型口双写 `widgets` + `ports.input`，纯数据口只进 `ports.input`。
- 设计 token 单一落点：同名变量跨文件同档不同值会触发 R13/R16 预算门（只许减）。
- markdown-it / katex 仍在 `package.json` 依赖里，且被 `src/ui-markdown.ts` 实际 import 使用；`vite.config.ts` 里只有一处「vendor-markdown 移出首屏预载」的分包说明，没有任何「已卸载」的注释 —— 勿据旧记忆删依赖。
- `dist-new/`、`dist-pkg/` 为本地构建快照，已加入 gitignore，不进公开仓库。

## 7.5 文件治理：黏菌规则（`sop/`，2026-12-24 起生效）

本项目采用黏菌逻辑管理文件访问，开机引导见 `sop/README.md`。物理目录不变，逻辑地图与足迹账在 `sop/`。以下规则为硬约束：

1. **先看图再干活**：动文件前先读 `sop/sop-workspace.yaml` 挂载图，按任务命中 1-2 个域；禁止对 `src/`、`node-packages/` 全量扫描。
2. **禁扫区**：`.scratch/`、`.tmp/`、`out/`、`dist*`、`build/`、`node_modules/` 不属于任何挂载域，任务未明确指向一律不读不写。
3. **查足迹再选路**：动手前读 `sop/trails.log`（或 `python -m sop_md smell`，工具在 `sop/tools/`）；带 `x` 的目标绝对绕行，`~` 冷却中的跳过。
4. **收工回填**：任务结束向 `sop/trails.log` 追加一行足迹（`YYYY-MM-DD | 符号 | 目标 | 理由`），新坑写进 `sop/notes/` 对应域文件；静态规则文件不改。
5. **不可逆动作一律人工签核**：发版、push、删除、对外发布，停下等用户明确确认（对齐既有"push 须征得同意"纪律）。
6. **`x` 封路只能人工设、人工解**：AI 不得自行封路或解封；凭据、token、个人路径绝不进 `sop/` 任何文件。

## 8. 变更记录

- 2026-11-28：初版。基于 v2 包规范、装机态 external 判定、多专家共识（100%）确立「发布态纯壳、源码态待纯化」路线。
- 2026-11-28：公开仓库纯化。注释层清理净减约 1638 行；v1 业务素材（404 + 401 文件）移出 git 跟踪并加忽略规则，备份在仓库外；README / CHANGELOG 同步为纯壳口径；多专家二轮共识 100%。
- 2026-12-24：新增 §7.5 黏菌规则（文件治理），落地物在 `sop/`（地图 + 足迹账 + 实战笔记 + 校验工具）。
