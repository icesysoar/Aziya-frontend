# CLAUDE.md — Aziya Shell 项目宪法

> 本文件是项目级最高约束。与全局规则冲突时以本文件为准。
> 最后更新：2027-01-02。事实来源：根目录 `package.json`、`node-packages/PACKAGE-CONTRACT.md`（contract-11，硬规则）、`node-packages/README.md`（v2 字段说明）、`node-packages/AGENTS.md`（给 Agent 的行动指令）。

## 0. 项目定位

- **这是应用壳，不是业务应用。** 业务能力由安装后的 v2 包提供（`package.json` 自述 `Aziya Shell`）。
- 发布包只装壳 + 规范：`dist-electron/electron-builder.yml` 的 `files`/`extraResources` 只带 `node-packages/PACKAGE-CONTRACT.md`、`README.md` 与 `aziya.package.schema.json`，不带任何业务包。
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
- 在 `src/` 新增具体业务节点类型的实现或硬编码判断。
- 把某个包的私有依赖（`assets/`、专属 SDK、Board 组件）搬进壳。

### 加法条款：业务前后端承接与壳级通用代码节点池（2026-12-30 落账）
- **合法边界（加法，不推翻「壳不得做」与 §2 contract-11）**：壳承接业务前后端通用运行面，并提供壳级通用模块化代码节点池与自动迁移引擎；两者均为壳设施（节点类型唯一声明见 §2）。
- **自动迁移引擎边界**：默认 `dry-run`；只在同时给出 `AZIYA_DATA_ROOT` + `AZIYA_PRIVATE_ROOT` 的隔离数据根生效（禁止半隔离）；绝不写入安装目录、默认用户数据根或 `resources/app.asar`，绝不自动重启、顶掉或改写 8201 装机实例、不触发 `shell_shell_restart`；装机实例的重启或替换仍走 §3 授权路径并经用户确认。

## 2. 两种包契约

| | v2（外置，唯一未来） | v1（内嵌，存量待迁） |
|---|---|---|
| 位置 | `<安装目录>/node-packages/<id>/` | 仓内 `node-packages/<slug>/`、`system-seed/node-packages/` |
| 清单 | `package.json`，`specVersion: 2` | `node.json` + `executor.ts` + `index.ts` + `Board.vue` |
| 入口 | `index.mjs` 导出 `register(ctx)`，可选 `server.mjs` | `apply(scope)`，编译期 glob 装载 |
| 状态 | 当前实装数见 §6 基线（数字会漂，核验命令同节；不含 `_template` 骨架与 gitignore 的本地样包 `example-node`） | 404 + 401 个文件已移出公开仓库（备份 `F:/临时/Aziya_v1_assets_backup_20261128`），本地保留仅供转换，禁止新增 |

- 新节点一律 v2；v1 素材只减不增；迁移按 §6 路线（不批量、按 import 入度叶子到枢纽，见 §4 第 1 条）。
- **v2 包必须满足 `node-packages/PACKAGE-CONTRACT.md` 的七条硬规则（contract-11）**，缺一条不装载；规则本体与编号（R1–R7）都在该文件，不在此复述。判定实现只有一份 `src/shell-package-contract.ts`（扫描接口 / 后端执行器装载 / `check:package` 三处共用，文档与代码同版本）；`check:package` 判红即不能交付，禁止绕过闸改包。
- **规则本体必须出现在安装目录**（不只是源码树）：`extraFiles` 把 4 份规范 + `_template/` 摆到 `$INSTDIR\node-packages\`；启动时 `src/sys-package-docs.ts` 再从 `resources\node-packages\` 同步一次（升级 `RMDir /r`、用户手删都能自愈）。
- v2 目录名必须等于 `manifest.id`；`manifest.types` 是节点类型的唯一声明；`register(ctx)` 实际注册的类型必须与之一致（`src/shell-package-runtime.ts` 的 `registerShellPackage()`）。
- 类型名、端口名、输出键发布后不得静默改名；改名必须升主版本并提供迁移说明。

## 3. 运行模式

- `external`（默认）：扫描安装目录 `node-packages/`，只认 `specVersion === 2`（入口见 §2）。
- `bundled`：编译期包表档，由 `src/sys-packages-mode.ts` 的 `resolvePackagesMode()` 决定（显式给 `bundled` 才走），dev 排障用，非默认交付形态；无独立 registry 源文件。
- 切换入口：`AZIYA_PACKAGES_MODE`（`sys-preload.ts` 透传），启动自检日志搜 `[启动自检]` / `packagesMode=`。
- 面板 ⟳ 钩子 `__aziyaRescanPackages` 走完整 rescan：卸载 → 扫盘 → 交表 → 装配。

### 装机后投放（应用态）

- **节点包根** = `<安装目录>/node-packages/<id>/`（exe 旁）。launcher 启动时 `mkdir` + `W_OK` 检查（`src/sys-electron-main.ts` 的 `boot()`）。同目录下 `PACKAGE-CONTRACT.md` / `README.md` / `AGENTS.md` / `aziya.package.schema.json` / `_template/` 是规范与骨架、`registry.json` 是登记表（都不是包；`.` / `_` 开头的目录不扫描）；`<安装目录>/resources/node-packages/` 是它们的只读副本兼启动播种源（§2）。
- **工作流根** = 默认 `C:\Users\<名>\.aziya\data\workflows\<page>.json`（`src/core-workspace-roots.ts` 的 `defaultWritableRoots()`）；装机态可用 `AZIYA_DATA_ROOT` + `AZIYA_PRIVATE_ROOT` 覆盖（两个必须同时给，否则半隔离）。**禁止把工作流写进安装目录** —— 那是用户数据，不在程序区。
- **包内预设工作流由壳物化**：`src/sys-node-package-bootstrap.ts` 在每次后端启动时扫描 → 校验 → 把 `workflows/*.json` 铺到工作流根（只补不覆盖，用户改过的以用户为准），并重建 `registry.json`；包删掉后它种下的图与 `package-data/<id>/` 一起清。
- 生效方式：包放入目录后重启应用或点节点包面板 ⟳；工作流走 `POST /api/workflows/import`（§4 第 2 条）或落盘后重新打开。
- 投放工具：`node src/sys-deploy-payload.ts --exe-dir=<安装目录> --pkg=<v2包目录> [--workflow=<json>] [--data-root=<dir>] [--apply] [--force]`。默认 dry-run、同名不覆盖；`--force` 才覆盖。
- **前端热替换（免重装）**：`npm run patch:install [-- --dir=<安装目录>] [--keep=3]` = `npm run build` + 解开 `<安装目录>/resources/app.asar` → 换其 `dist/` → 重打覆盖（原件备份成 `app.asar.bak-<时间戳>`，只留最近 N 份）。只动渲染层，不碰 `dist-electron/`、`package.json`、`node-packages/`；改了主进程（`sys-electron-main.ts` 等）加 `-- --with-electron` 连 `dist-electron/` 一起换（需先 `npm run build:electron`，`sys-patch-install.ts` 支持）。Electron 对 asar 按需读，**替换后必须完全退出（含托盘）再开**；应用更新/重装会覆盖掉这份热补丁。
- **CDP 调试口（默认关闭，2026-12-11 用户拍板方案 A）**：设环境变量 `AZIYA_CDP_PORT=<1-65535>` 再启动壳即开启 `http://127.0.0.1:<端口>`（`sys-electron-main.ts` 在 app ready 前 appendSwitch）。**开着时任何本机进程都能经 CDP 控制壳、读会话数据** —— 只允许调试会话临时设置、用完即关（不留常开）；启动器 `-DebugPort=<n>` 参数会写同一个用户级变量（命令行 `--remote-debugging-port` 被 Electron fuse 焊死，只能走环境变量）；要关闭就移除该变量并重启壳。

## 4. 开发规则（AI 必读）

1. **迁移禁令。** 不批量迁，按 import 入度从叶子到枢纽，迁一个 → 验一个 → 删一个 v1 目录，任一断链即回滚；迁第一个包之前先确认 `check:package` 能判红（不把校验当事后手续）。
2. **不另搭第二套写盘。** 工作流导入统一走 `src/wf-workflow-import.ts`：三种导出形状归一、同名永不覆盖、与读侧共判据。
3. **先包后图。** 节点包未装载成功前不要导入引用其类型的文档；节点会被隐形表滤掉。
4. **文档只存数据。** 工作流文档存 type 名 + widget 值 + 边 + 布局，不存实现代码；禁用/卸载只隐形、不删数据。
5. **端口/控件白名单。** 新端口类型必须先确认壳已注册；`check:package` 按 `validPorts()` 判红。
6. **权限登记即开放。** 未登记 `network.fetch` 时 `context.fetchJson` 抛错；无 OS 级沙箱——v2 包仍是用户主动安装的可信代码。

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
起 dev 前需有本壳后端在跑（`npm run mock` 或已装壳）。

## 4.2 任务流（Issue + PR 闭环，S0–S8 内联自足）

**一个任务 = 一个 Issue = 一条分支 = 一个 PR = 一次审核 = 一次合并。** 上下文不留在会话里，留在 Issue 与 PR 里——任何新会话只读这两张单子就能接手。下表 S0–S8 是这一闭环的执行阶段；不调用 soara-autocode 技能也照此跑，技能只是加强版（附带可执行的校验脚本）。

| 阶段 | 动作 | 过闸（缺一不算完成） |
|---|---|---|
| S0 复述 | 一两句话复述目标 + 卡点；需求模糊先追问（一轮只问最前沿，带 2–3 选项与代价） | 用户确认；或用已明确的原话采信 |
| S1 术语 | 把需求改写成可执行口径（术语给 8–12 个可核实链接） | 链接核实过 |
| S2 深化 / 规格 | 四问（行家多做什么、原始材料、方法工具、外部证据）；必要时七段规格（问题、方案、用户故事、实施决策不写路径与片段、测试决策、范围外、后续备注） | 四问有答案；范围外非空 |
| S3 验证 | 访谈仓库不访谈用户；先建可跑的验证手段并实跑 | 实跑通过，走真实用户路径；不只信命令名字 |
| S4 编排 · 立卡对齐 | 出 SMART 表（第 4 条）→ 切垂直切片 → 每票开/认领 Issue（`.github/ISSUE_TEMPLATE/task.md` / `bug.md`：目标、背景出处、范围、可验证验收标准、相关文件；标签 `P0/P1/P2` + 领域 + `ai-ready`；安全问题走 `SECURITY.md` 不开公开卡）→ 方案拿不准先在卡下评论对齐 → 算波次、排槽位 | 过第 5 条并行校验；截断口（第 3 条）已问；方向不对此刻就拦下 |
| S5 实施 | 从最新 `origin/master` 切分支（`feat/fix/docs/<issue>-<slug>`，同步见 §4.3）→ 六步：认领 → 失败测试先行 → TDD 迭代 → 定级验证 → 写日志与状态 → 单任务单提交 | 失败前与通过后都可复现 |
| S6 验收 · 提 PR | 推分支开 PR，正文写 `Closes #N`，按 `.github/PULL_REQUEST_TEMPLATE.md` 写改了什么、为什么、怎么自测（门禁输出）、审核重点、是否解过冲突；对照 S4 成功标准逐条核验 | 每条「过 / 不过 + 证据」；不临时另挑更窄判据；过 §5 门禁；只写「修了个 bug」的 PR 退回 |
| S7 审核 · 合并收尾 | 必须换会话／换 agent 审，只读 PR + 关联 Issue，只报三类问题（① 会让主线跑不起来的；② 偏离 Issue 既定方案的；③ 动了别人模块却没说明的），不得边审边改；三选一：关单退回 / 评论返修 / 合并（默认 squash，一票一提交保持 `master` 线性）→ 收尾见 §4.3 第 5 条 | 同会话自审无效 |
| S8 固化 · 自迭代 | 同类错误两次即立规则，新检查先在旧错误上证伪（RED→GREEN）；清代码以 git 历史为唯一 SSOT、目标工作树干净；自审（改技能自身必跑）/ 审他 / 吸收 | 每条规则绑可运行强制手段，只有文字不算；硬缺口 0 |

**十条硬规则**

1. **每轮收尾二选一**：`当前阶段 Sx → 下一步 Sy「第一个动作」` 或 `待你定：<一个具体问题>（选项 + 代价）`。禁止「需要我继续吗」式把推进权丢回用户；gate 通过就做下一步的第一个动作，不停顿。
2. **阶段过闸靠客观证据**，自述不算；不实跑不准宣布完成；修复类必须留 before 失败与 after 通过两份可复现证据。给出「某输入得某输出」必须同行或紧随给一行可跑核验命令，给不出就标「待核验」，不得当结论派发。
3. **S4 截断口**：编排提示词/票表产出后必须停下给三选一——(a) 确认执行进 S5；(b) 到此为止，只交提示词；(c) 回退修改。**未选 (a) 禁止写任何生产代码**。用户明确声明「自动编程」时才免点头自动选 (a)，并在状态文件留下裁决记录。
4. **SMART 票五要素**：S = `文件::符号 + 新增/修改/删除`；M = 可粘贴命令 + 期望数字或退出码；A = 依赖列表 + 能否独立跑；R = 指向缺口/目标编号（`G-xxx` 或 Issue 号）；T = 预估行数 + 第几天。单票 ≤2000 行、单日 ≤5 票、一周 ≤25 票；缺文件定位或写不出函数签名的票退回重拆。
5. **切票必过并行校验**（多票或并行时，以下任一条不成立就不准派单）：每票有 `files` 白名单；同波次任意两票 `files` 无交集（含通配前缀包含）；热点文件（`CLAUDE.md`、`package.json`、锁文件、登记表、生成文件）只准一票声明；波次 `wave = 1 + max(依赖 wave)` 且声明的 wave 与推出的一致；`max_parallel` 不超 8（默认 8，下限 3）。槽位表见 §4.3 第 6 条。技能在时跑 `parallel-plan.py --file <计划.json>` 退出码 0；技能不在时人工逐条对照。
6. **子 Agent 工单**：只拿本票目标 / 验收 / `files` 白名单 / 范围外 / 全局禁令，不背对话历史；只改白名单内文件，要扩权先停下回传；只在本槽 worktree 与分支提交，不 push `master`、不写状态文件；回传只三样——结果摘要、验收命令实际输出、阻塞（无则写「无阻塞」）。违规即主 Agent 拒收该槽结果。
7. **阻塞三层**：L1 同类失败两次仍无进展 → L2 换方法诊断（输出诊断结论再动手，不重写核心逻辑）；L2 仍不通或需契约/功能取舍 → L3 停下问用户，且不提交、不标记完成。
8. **`master` 随时可交付**：只接受经审核合并的结果；一个 PR 只做其 Issue 的一件事，不夹带（无关格式化、无关文件、他人在途改动）；未过 §5 门禁不得进 `master`。
9. **不可逆/对外动作授权**：建卡、推功能分支、开 PR、评论、关单默认逐次征得用户同意；给出常设授权后这五项免问——**合并到 `master`、推 `master`、删远端分支、发版、对外删除仍逐次确认**。公开仓库 Issue/PR 对外可见，禁贴凭据、内网路径、个人隐私。
10. **Issues 唯一入口**：开工先读目标 Issue 与 `git status`；只动自己认领的账行，不越权代劳、不擅自关闭他人卡。`docs/ROADMAP.md` 保留叙述与终局目标，**不再充当任务清单**；禁止另立第二套派工清单或以聊天传话替代 Issues。

### 4.2.1 自动流水线（Issue → PR，Agent 自跑 + 进度全员可见；2027-01-02 落账）

S4 立卡以后到 S6 的固定动作由仓库内配置 + 验证脚本 + 技能执行器固化。**Agent 自己把一张带 `ai-ready` 的卡从 claim 跑到 PR，不再由用户逐条敲命令**；S7 审核仍必须换会话／换 agent。执行器 = 技能 `issue-to-pr-autopilot` 的 `github_flow.py`（本机 `~/.workbuddy/skills/issue-to-pr-autopilot/scripts/github_flow.py`）；技能不在时按本节命令序手工等价执行。

**仓库固定件（已入库，任何 worktree／会话通用）**

| 文件 | 作用 |
|---|---|
| `.issue-agent.json` | 流水线唯一配置：`baseBranch=master`、`branchPrefix=agent-issue-`、标签映射 `queued=ai-ready` / `working=agent:working` / `review=agent:review` / `blocked=agent:blocked`、`skip` 含 `agent:review`（已开 PR 的卡不再被 `list-issues` 列出，防重领时 `checkout -B` 把分支重置回 master）、`pipeline.verify=["node","scripts/issue-agent-verify.mjs"]`、报告/日志落 `.tmp/issue-agent/`、`limits.maxFixRounds=3` |
| `scripts/issue-agent-verify.mjs` | `verify` 包装器（`github_flow.py verify` 只 spawn 单条 argv、不走 shell）：① `vue-tsc --noEmit` 用 `process.execPath` 直起，本票改动文件 0 新增类型错误才放行，基线存量错误在报告如实计数；② 相关 vitest 过滤器优先级 `ISSUE_VERIFY_FILTERS` 环境变量 > `.tmp/issue-agent/filters.txt`（一行一个过滤串）> 相对 `origin/master` 改动的测试文件，一个都没有判 FAIL（防跑空假绿）；③ 把 `node_modules/vite/node_modules/@esbuild/win32-x64/esbuild.exe` 拷到 TEMP 校验 0.21.5 后设 `ESBUILD_BINARY_PATH` 再跑 `src/dev-vitest-run.ts`（工作区内 ACL 拒执行）；④ 写 `.tmp/issue-agent/ci-report.json`（`stages[{stage,title,passed,duration_s}]` + `total_duration_s` + `all_passed`） |

运行件全部落 `.tmp/issue-agent/`（`.tmp/` 已 gitignore）：`filters.txt`、`ci-report.json`、`logs/`。`GITHUB_TOKEN` 放仓库根 `.env`（已 gitignore，禁入库；可 `printf 'GITHUB_TOKEN=%s\n' "$(gh auth token)" > .env` 生成），也认环境变量 `GH_TOKEN`。

**一轮命令序**（在 §4.3 槽位表的隔离 worktree 里跑：`claim` 在工作目录内原地 `checkout -B`，不能顶掉主工作区当前分支、脏树或并行会话。首次建槽：`git worktree add -b <branch> ../Aziya_frontend-w<i> origin/master`，再把 `node_modules` 用 NTFS Junction 指向主仓）

```bash
SK=~/.workbuddy/skills/issue-to-pr-autopilot/scripts/github_flow.py
python "$SK" doctor                 # 0 自检：token / 写权限探针 / 配置 / verify 命令 / git 分支
python "$SK" list-issues --limit 2  # 1 只读候选（脚本按 skip/working/assignee 过滤，不做 ai-ready 准入）
python "$SK" claim <N>              # 2 建 agent-issue-<N>-<slug>（基于 origin/master）+ 打 agent:working + 撤 ai-ready + 评论分支
# 3 实现：失败测试先行留 RED 证据 → 改代码 → GREEN；写本票过滤串到 .tmp/issue-agent/filters.txt
python "$SK" verify                 # 4 跑 scripts/issue-agent-verify.mjs；失败最多修 3 轮，仍红转 fail
python "$SK" commit <N> -m "type(scope): 描述 (#N)"   # 5 git add -A 提交；拒绝在 master 上提交
python "$SK" push <N>               # 6 校验分支名与 Issue 配对后推 origin
python "$SK" pr <N>                 # 7 开 PR（Closes #N + 流水线报告）；标签 working→review + 评论 PR 链接
python "$SK" fail <N> -m "<原因>"    # 异常出口：打 agent:blocked + 撤 agent:working + 评论原因
```

**进度与状态（所有 Agent 共读；唯一真源 = GitHub，不另立本地状态文件）**

| 状态 | Issue 标签 | 写入时机 |
|---|---|---|
| 待领取 | `ai-ready` | S4 立卡；**只有带 `ai-ready` 且无 `agent:working`、无人工 assignee 的卡才准领**（脚本 `list-issues` 只按 skip/working/assignee 过滤，没打 `ai-ready` 的卡即使出现在列表里也不得 claim） |
| 进行中 | `agent:working` | `claim`（自动撤 `ai-ready` 并评论分支与流程） |
| 待审查 | `agent:review` | `pr`（自动撤 `agent:working` 并评论 PR 链接；`skip` 命中防重领） |
| 阻塞 | `agent:blocked` | `fail`（评论失败原因；人工解阻移除 blocked 并重打 `ai-ready` 才重试） |
| 已关闭 | — | PR 合并进 `master` 后 `Closes #N` 自动关单 |

接手前先读：`gh issue list --state open --json number,title,labels`、`gh pr list --state open --json number,title,headRefName`（或 `python "$SK" current`）。

**流水线硬规则**

1. **常设授权（2027-01-02 用户指示：Agent 自跑）**：符合上表的卡，Agent 可免问执行 claim（建分支）、推功能分支、开 PR、Issue/PR 评论进度、打/撤 `agent:*` 与 `ai-ready` 标签；**合并到 `master`、推 `master`、删远端分支、force push 仍逐次人工确认**（§4.2 规则 9 不变）。
2. **只领 `ai-ready`**：未带 `ai-ready` 的 open 卡一律不 claim；`claim` 前 `git status --porcelain` 必须空；`verify` 留下的报告/日志只准在 `.tmp/`，不得夹带进提交。
3. **`verify` 红不得 push/pr**；`typecheck` 本票改动文件 0 新增错误；PR 正文按 `.github/PULL_REQUEST_TEMPLATE.md` 补齐，门禁红项如实写表（含基线存量），不得虚报。
4. **一卡一分支一 PR**：不夹带无关文件/格式化；不对已推分支 rebase（§4.3 第 2 条）；`skip` 必须保留 `agent:review`；不手改 `agent-issue-*` 分支名。
5. **永不自动合并**：流水线闭环停在 `agent:review`；S7 审核必须换会话／换 agent；`fail` 不提交、不标完成。
6. **进度只在 GitHub 留痕**：分支、RED/GREEN、门禁结果、阻塞原因都进 Issue/PR 评论与标签，禁止只用聊天传话（§4.2 规则 10）。

- **追溯闸（2027-01-02 机器收口）**：`npm run check:pr-trace`（CI 阻塞步）校验 master 与 PR 分支每个提交可追溯——挂卡号 `(#N)`、`release:` 发版、`merge:`/`Merge` 分支同步三类之外即 FAIL。历史存量以闸上线时刻 `2027-01-02T15:46:00Z` 为豁免截止。

## 4.3 Git 与分支纪律（2026-12-30 落账）

1. **分支隔离提交历史，worktree 隔离工作区文件夹。** 分支只换时间线，磁盘上仍只有一份工作区——两个 AI 挤同一目录会互相覆盖。同时开工 ≥2 个任务时必须一任务一分支一 worktree 一网络端口，`.env`／工作流数据／日志各持一份、不跨 worktree 共享；单会话串行不强制 worktree。
2. **同步主线只用 merge，不用 rebase。** 推送过的分支持禁止变基（重写历史、冲突反复、无从追溯）；`git merge origin/master` 每次只消化一小段，出问题也只坏在自己分支。
3. **勤同步。** 开工时、跨天开工时、提 PR 前各 merge 一次 `origin/master`；长分支不闷头改多天。
4. **冲突裁决边界。** 格式、引用、重命名、测试夹具类可直接定；碰别人模块的行为取舍、契约改动（`contract-N`／类型名／端口名／输出键）或功能取舍 → 停下问用户，禁止自行拍板。**解冲突的决策必须写进 PR 正文**——冲突已在分支内消化，合回主线时 Git 不会再提示。
5. **worktree 收尾三步一起做**：合回 `master` → 删 worktree 目录 → 删分支（本地 + 远端）；只做前两步等于留半成品目录与残留分支。
6. **并行槽位表（最多 8 路，互不干扰）**：第 i 槽独占「worktree 目录 + 分支 + dev 端口 + 后端端口 + 数据根」，槽间零共享；主工作区（33366 / 8201）与装机 8201 实例不得被并行槽占用。

   | 槽 | worktree 目录 | dev（vite） | 后端 | 数据根（各槽 worktree 内，给绝对路径） |
   |---|---|---|---|---|
   | 主 | 本目录 | 33366 | 8201 | 默认 `~/.aziya/data` |
   | i（1..8） | `../Aziya_frontend-w<i>` | `33400 + 10·i`（33410–33480） | `8210 + i`（8211–8218） | `.tmp/par/<i>/data`、`.tmp/par/<i>/private` |

## 5. 门禁（改动后按序跑）

共同验收线：`npm run typecheck`、`npm test`、`npm run gate:aziya` 全绿；证据落 `.scratch/verify-aziya/<HHMMSS>-<任务>/`，提交信息带 issue 号。

| 命令 | 用途 |
|---|---|
| `npm run check:package -- <pkg>` | 契约（R1–R7）+ schema + 副作用 + 端口 + types 一致性；必须输出 `PACKAGE=OK ... workflows=N 张` |
| `shell_review_run`（自动化命令） | 壳自审：契约三处同源 / 命令数同步 / 副本新鲜度 / 包状态 / 壳边界抽查；Agent 改完壳或包代码必须调用，FAIL 不交付（秒级，重门禁仍走上面两项） |
| `npm run dist:parity` | 装机产物一致性 |
| `npm run dist:guard` | 成品目录唯一性校验 + **自动清理**（`directories.output` 必须是 `out`；删仓根 `dist-*`、ad-hoc `builder-*.yml`、`out/` 非当前版本安装包） |

**成品目录固定为仓根 `out/`**，新版覆盖旧版，仓根只有一份 `electron-builder.yml`；禁止复制 `builder-v0XX.yml` 改 `output` 绕开 EBUSY。清理全自动（`dist:dir`/`dist:win` 首尾各跑 `sys-dist-guard` sweep，与 `src/sys-dist-locks.ts` 共用）：本仓进程占用 → 自动 `taskkill /T /F` 后重删；仓外进程（装机版、编辑器索引、杀毒）→ 不动、点名报出。旧包淘汰靠 git 历史。

**应用态默认摆放（2026-11-29 用户裁定：不许全堆中栏）**：
- 栏归属唯一实现 `src/core-zone-balance.ts`：记录 → 能力包声明 `usage.layout.zone` → 画布外侧边缘 → 其余进候选池，按 `(y, x, id)` 稳定排序逐个补「当前数量最少的栏」⇒ 三栏数量差 ≤ 1。
- 布局规则版本 `APP_LAYOUT_VERSION`（`core-zone-record.ts`）：版本缺失/落后的旧 `ui.appLayout` **不恢复**，按现行规则重建一次（只丢摆放，不丢暂存区）。改摆放规则必须 +1。
- 列宽一律写**像素**（`applyDefaultProportions` / `enforceSideMinWidths`）：dockview v8 的 `fromJSON` 按像素解析 `size`；写 `0.2` 这种比例会被钳成 `minimumWidth≈100px` ⇒ 侧栏 110px、中文标题逐字竖排。
- 空栏占位（`ui-RailPanel.vue`）**始终挂在树上** —— 它是列骨架与「拖入替位」的锚点，删掉会让首建退化成「无 position 的根组」乱序；使用态渲染为透明，只有编辑态画虚线提示。

八步 Agent 验收见 `node-packages/AGENTS.md`（`shell_node_catalog` → … → 数据不丢）；本文件不抄副本。

### 5.1 重复错误 → 强制手段对照表

建行规则见 §4.2 S8；只有文字没有强制手段的条目禁止留表。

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
5. **`x` 封路只能人工设、人工解**：AI 不得自行封路或解封；凭据、token、个人路径绝不进 `sop/` 任何文件。
