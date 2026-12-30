# Aziya 节点包契约（PACKAGE-CONTRACT）

> 这份文件是**规则本体**，不是建议。壳在每次启动时按它判定每一个包；不合规的包不会装载、节点不会出现在目录、工作流不会出现、后端执行器不会注册。
>
> 现场只有两件事可做：① 把包做成本文件描述的形状；② 把它放进 `<安装目录>\node-packages\<id>\`。除此之外不需要改壳的任何东西。
> **一句话结论：外观全归壳** —— 节点的形状、旗标、颜色、端口位置与出线角度、连线样式、主题与无障碍配色，全部由壳按类型统一发放；包只交业务数据、参数、端口与逻辑（详见 §12）。
> 契约版本：`contract-11`（`specVersion` 仍为 `2`，本文件是 v2 之上追加的硬约束）
>
> **contract-11 修订台账（2026-12-23 立，依据 2026-12-22 不升号裁决 M3-b：纯加法修订不升版本号；逐次修订按时间编号，本清单是唯一台账，此后每次修订追加一行、不重排不删除）**：
> r1 · 2026-12-18 · 官方面板从五型扩到九型，收回包内自绘债（§8.7）——见下「官方面板…」条
> r2 · 2026-12-19 · §11 端口设计按 hython 实测钉死：P4 控件不得当端口 / P5 同族多输入并成一个
> r3 · 2026-12-19 · 新增 `ctx.Vue` 开口（Vue 运行时命名空间）
> r4 · 2026-12-19 · 补三个壳开口（`ctx.controls.menu` / `ctx.readFileText` / `ctx.dialog.promptMultiline`）——原题头误写「contract-12 修订」，按不升号裁决归回本台账
> r5 · 2026-12-19 · §11 端口必连与连线规矩落闸（P6 / P7 / P8）
> r6 · 2026-12-22 · R14 壳内置 def 接缝（通用 Agent 资产归壳）
> r7 · 2026-12-22 · R15 类型版本后缀与资产版本（Houdini 式）
> r8 · 2026-12-23 · R16 蓝图随 .azpkg 分发
> r9 · 2026-12-23 · §16 属性数据流上的通用原语（统一 (carrier, params) → carrier；写入只走 writeAttribute；参数不改端口拓扑；串联失败即停并报原语序号）
> r10 · 2026-12-24 · 图片附件读取开口 `ctx.readFileDataUrl`（纯加法；须登记 `files.read`，默认 5MB/图片白名单/明确错误）
> r11 · 2026-12-24 · 面板交互开口（纯加法）：`review.prompt.items/onSelect` 审查任务菜单直选；`agentChat.composer.suggestions/onSuggestionSelect` 输入建议；`editor` 代码文档 `onSelection`、`terminal` 输出区 `onSelection`、composer context chip `title`；`bash` 工具 `persistent/reset` 常驻会话开关
> r12 · 2026-12-24 · 壳侧剩余缺口收口（纯加法）：Auto 选模档、`ctx.navigate`、`ctx.preview`、`ctx.integrations.lark`、`context.workspace` 只读、SCM/任务行内交互、工具幂等/超时/取消、插件工具发现与执行（详见 R3 接口表与 r12 正文）
> r13 · 2026-12-25 · HDA 资产模型（蓝图 1:1 Houdini；§9.4 增补，纯加法，不升版本号）
> r14 · 2026-12-26 · 后端流式网络口 `context.fetchStream`（纯加法；新权限 `network.stream`，与 `network.fetch` 独立；见 §10 B1/B3/B4/B7）
> r15 · 2026-12-26 · 后端→前端事件通道 `context.emit` / `ctx.events`（纯加法；经壳 WS `package_event` 帧 + 包级 256 条缓冲补漏，替代包内轮询；见 §8.4）
> r16 · 2026-12-26 · 原生系统通知与全局快捷键 `ctx.notify` / `ctx.shortcuts.register`（纯加法；通知经主进程 `notify:show` 点击聚焦窗口，快捷键由壳统一持有 window keydown，返回退订函数；见 §8.4）
> r17 · 2026-12-26 · 原版 `~/.evox` 受控只读查询 `context.evoxData`（纯加法；真实路径闸门由壳持有，白名单文件/SQLite + 单条 SELECT/WITH + 20MB/500 行上限；禁读凭据，写路径不开放；见 §8.4）
> r18 · 2026-12-26 · 工作区文件变更观测 `context.fileWatch`（纯加法；监听包显式传入目录，经 r15 `context.emit` 推 `evox.file.changed`，`unwatch` 退订；见 §8.4）
> r19 · 2026-12-26 · 受管子进程与 git worktree `context.process` / `context.worktree`（纯加法；cwd 真实路径闸门、凭据环境变量过滤、输出上限、超时/显式 kill、输出经 r15 emit 推 `evox.process.*`；PTY 未接入时如实降级不伪造；见 §8.4）
> r20 · 2026-12-26 · 壳统一审批队列 `context.approvalPolicy`（纯加法；并发队列计数、到期自动过期、下一条前移、原审批重放；见 §8.4）
> r21 · 2026-12-26 · 原版受管内核代理框架 `context.hostAgent`（纯加法；按 go-api-methods-exact.txt 白名单转发，凭据由壳持有且不回传，内核未接入如实返回 `kernel_unavailable` 不伪造；见 §8.4）
> r22 · 2026-12-26 · Hub / EvoMap / 议会受控网络代理 `context.hub`（纯加法；端点与主机白名单、壳注入鉴权、敏感字段剥离，无凭据如实 401 不伪造；见 §8.4）
> r23 · 2026-12-26 · 富交互控件与表单弹层 `ctx.controls.splitButton/railTabs/collapsible` / `ctx.dialog.form`（纯加法；DOM/皮肤/浮层归壳，包只传业务数据与回调；见 §8.4）
> r24 · 2026-12-26 · 四区布局与原生拖放收编 `ctx.panels.evoxShell` / `ctx.controls.dropZone`（纯加法；壳管分屏/缩放/收起/拖放与 `--an-*` token，包只传四区 vnode 或路径回调；见 §8.4）
> r25 · 2026-12-26 · 三节点整体迁入壳四区面板 `contentComponent: 'evox-shell-panel'`（纯加法；壳以 `renderEvoxShell` + `NodePagePanel(embedded)` 承载三节点，包内四区框架 CSS 删除后布局仍不坏；见 §8.4）
> r26 · 2026-12-26 · 原版受管内核网关自动发现 + HTTP 路由直连 + 原生 PTY（纯加法；`~/.evox/agent/gateway.endpoint.json`/`gateway.token` 仅 loopback 或 `EVOX_KERNEL_TRUST_HOSTS` 信任主机；`hostAgent.request` 只放行实测登记路由、壳注入令牌不回包；`hostAgent.call` 仅转发有真实 HTTP 路由映射的方法，其余如实 `kernel_unavailable`；`context.hub` 借内核已登录凭据；`context.process` 经 node-pty 接通原生 PTY，`capabilities().pty=true`；见 §8.4）
> r28 · 2026-12-26 · 原版全局事件流订阅 `context.hostAgent.subscribeEvents`（纯加法；SSE `/api/agent/events`，帧经 r15 emit 推 `evox.kernel.event`（`{event,data}`）、状态推 `evox.kernel.state`（`{active,connected,reconnects,lastEvent,lastError,streamId,generation,helloCount,frames}`）；`stream_hello` 只更新状态、`: keep-alive` 注释不推；断线按 SSE `retry`（默认 3s）重连，`stop()` 后静默；令牌仅壳持有不回包；见 §8.4）
> r29 · 2026-12-26 · 原版会话读路径与 join 流 `context.hostAgent.sessionSnapshot/sessionEvents/sessionHistory/sessionProjectionStatus/subscribeSessionEvents`（纯加法；只读 GET `/api/agent/sessions/{id}/snapshot|events|history|projection/status`（会话 id 仅 `[A-Za-z0-9_-]{1,80}`，游标 `epoch:seq` 严格校验，查询串仅这四条允许）；`subscribeSessionEvents({sessionId, epoch, seq, retryMs?})` 连 SSE `/join`，帧推 `evox.kernel.session.event`（`{sessionId, event, data}`）、状态推 `evox.kernel.session.state`（`{active, connected, reconnects, sessionId, epoch, seq, lastEvent, lastError, lastStatus, lastCode, frames}`）；409 `chat.epoch_changed` 等不可重试错误置 `active:false` 停止重连；令牌仅壳持有不回包；见 §8.4）

> r34 · 2026-12-26 · 原版命令面与会话懒创建 `context.hostAgent.sessionCommand/sessionCommandStatus/sessionCreate`（纯加法；POST `/api/agent/sessions/{id}/commands` 信封由壳生成（`schema_version:1`+`command_id`+`request_id`+`session_id`+`frame`），帧白名单 `prompt(text≤256KiB)/abort/set_mode/set_plan_mode(execute|plan)/set_approval_mode(default|risk-gated|accept-edits|plan|auto|bypass|custom)/set_swarm_mode(off|auto|force)/set_model`；POST `/api/agent/sessions` 懒创建（`surface: chat|code|cowork`，非 chat 须绝对 `workspace`）；GET `/api/agent/sessions/{id}/commands/{commandId}` 回执查询；非法帧/非法 id 壳侧拒绝不发请求，令牌只注入不回传；见 §8.4）
> r35 · 2026-12-27 · 后端入口 `server.mjs` 可声明 `codeSpecs`（纯加法；`export const codeSpecs = { '<类型>': <NodeCodeSpec> }` 声明本包类型由壳原子内核执行 —— 定义随包持有、渲染与执行归壳；键必须全在 `manifest.types` 内且通过壳 `validateNodeCodeSpec`；后端装载时接入执行器表，预检与机器面同认，与 `executors` 同类型冲突判红；见 §4.2）
> r36 · 2026-12-28 · 受控文件读写口 `ctx.files.readText` / `ctx.files.writeText`（纯加法；写口须登记新权限 `files.write`，静态闸 CN-03；主进程四道闸：绝对路径/字符串/≤20MB/父目录存在且目标是普通文件；节点 execute 经同源按 manifest 绑权的 `files` 注入；见 §8.4）
> r37 · 2026-12-30 · 壳托管外观档（纯加法；一份通用 HDA 通过变体切四档，档名闭表/白名单/作用域注入/档外判红，样式归壳、包不 DIY；见 §9.4）
> r38 · 2026-12-30 · 自动迁移引擎与 HDA 四类插槽（纯加法；自动迁移默认 dry-run、双隔离根、不碰 8201；HDA 四类插槽 panel/port/appearance/behavior 闭表规范；外观档四档闭表/白名单/作用域注入/档外判红沿用 §9.4.1；见 §9.4.2）
>
> **contract-11 修订（2026-12-19，§11 端口设计按 Houdini 实测统一）**：hython 跑 Houdini 21.0.440 全量 1663 个 SOP —— ≤4 输入口的占 97.4%，>4 的 43 个里 19 个是 9999 多接口（merge/switch）；398 个算子参数 >10 个（最多 90）。据此写死 **P4 控件不得当端口**（widget 只进 widgets；要驱动参数走 `widget:<名>` slot 连线）、**P5 同族多输入并成一个可多接口**（同口多源 → 引擎成数组）。复刻族同样适用，不再逐包开特例、不再改 8 口红线。§11 内为完整数据。
> **contract-11 修订（2026-12-19，不升版本号）：新增 `ctx.Vue` 开口（Vue 运行时命名空间）**：壳在 `register(ctx)` 的 ctx 上暴露渲染层同一份 Vue 命名空间（`ctx.Vue`）；以 Vue 编译 SFC 的包（如 dsh-workflow）用它桥接壳同一份 vendor Vue（响应式/渲染器/currentInstance 互通），**代替自行打包 Vue**（仍禁止包内打包 Vue）。dsh-workflow 的 register 靠它才能跑通。
>
> **contract-11 修订（2026-12-18，不升版本号，避免存量包 R7 判红）官方面板从五型扩到九型，清除包内自绘债**：新增 `workbench.taskList` / `workbench.context` / `workbench.review` / `workbench.engine` 四型，与既有 `ctx.panels.sourceControl` / `ctx.panels.editor` / `ctx.panels.agentChat` / `ctx.panels.explorer` / `ctx.panels.terminal` 同为 `ctx.panels.*` 同名开口；把 trae-workflow 此前自绘的任务侧栏/上下文/执行与改动/引擎四块收编进壳（**外观全归壳**：DOM/CSS/图标/主题全归壳，包只传业务数据+回调）。同步要求：包不再自带图标字体（`codicon.ttf`）、不再内嵌图标表（`ORIG_ICON_SVG`/`CODICON_POINTS`）、不再用 `innerHTML` 拼 SVG、不再写面板自绘 CSS；§8.7 对这些的书面豁免至此收回。保留例外：contract-6 正规注册的临时 widget（如 `trae-workflow.inspect-row`）仍可自带最小样式，待壳收编该控件后清除。
>
> **contract-11 修订（2026-12-19，不升版本号，避免存量包 R7 判红）补三个壳开口、清包内自绘债**：新增 `ctx.controls.menu(...)` 下拉浮层容器（包只给内容与定位，容器皮肤/关闭/role 归壳，禁再自造 `class:'xxx-menu'`，CP-01）、`ctx.readFileText(path)` 读本地文件文本（配 `ctx.pickFiles`，主进程绝对路径/普通文件/≤20MB 三闸，禁 `createElement('input')`+`file.text()`）、`ctx.dialog.promptMultiline(...)` 多行输入弹框（Ctrl/Cmd+Enter 提交，禁 `createElement('textarea')` 手搓弹层）。三者都是纯加法接口，旧包不调用不受影响；R13 的执行口径不变（禁自绘裸控件），这三个口是"要走的正路"而非豁免。
>
> **contract-11 修订（2026-12-22，不升版本号）R14 壳内置 def 接缝（通用 Agent 资产归壳）**：内置节点与通用 Agent 资产以**壳内置 def** 存在，登记在 `src/shell-builtin-defs.ts`（当前内置类型：`合并`/`几何源`/`分裂`/`循环`/`决策循环`；壳保留命名空间 `shell.*` 供通用 Agent 资产使用）。包**只能在工作流里声明式引用**已登记的壳内置类型；不得在 `manifest.types` 里声明/覆盖内置类型、不得占用 `shell.*` 命名空间、不得引用未登记的 `shell.*` 类型 —— 越权由 `checkPackageContract` 判红（`R14`）。
>
> **contract-11 修订（2026-12-22，不升版本号）R15 类型版本后缀与资产版本（Houdini 式）**：类型名可带 `::版本` 后缀（如 `my.hello::1.2.0`）—— 版本是**类型身份的一部分**（与 Houdini `Sop/switch::2.0` 同构，不是包清单里的一个字段）。**版本段形态非法判红**（`R15`）；**版本不改变归属**（`shell.agent::1.0.0`、`合并::2.0` 仍归壳，R14 按干名判）；**版本不参与外观判定**（形状/旗标族/配色按干名回落，同族同版本外观一致）；**带版本的类型名在 `manifest.types` 与工作流里必须逐字一致**；**壳内置资产的版本记在节点 `data.assetVersion`**（通用 Agent 资产 `shell.agent` = 1.0.0），类型名不带版本后缀。详见 §14.4 与 §1 的 R15。
>
> **contract-11 修订（2026-12-23，不升版本号）R16 蓝图随 .azpkg 分发**：`package.json` 可加纯加法字段 `blueprints`（`blueprints/*.json`），把用户蓝图按 HDA 资产随包导出/导入。蓝图归属命名空间保留 `shell.`（壳）与 `user.`（本机用户），分包只能用自己的命名空间；蓝图内部用到的非壳内置包类型必须在 `params.__hda.dependencies` 声明且由本包 `types` 或 `manifest.dependencies` 覆盖，缺依赖当场判红不静默悬空；导入撞版本按语义版本给出新增/相同跳过/升级入史/降级或同版冲突须显式 force 的明确处理。详见 §2.1 与 §1 的 R16。
>
> **§11 修订（2026-12-19，不升版本号）端口必连与连线规矩落闸**：新增 **P6 输入口必须显式声明 `required: true|false`**（Houdini `opmininputs` 口径）；**P4 同名控件+端口** 与 **P6 未声明 required** 由 `check:package` 判红（实现 `src/sys-check-port-rules.ts`，不再静默去重吞口）。`required: true` 的端口未接线 → 执行引擎按 `required-input-unwired` 拒绝执行 + 画布红点 + 载入体检播报（`checkRequiredInputs` / `requiredPortMissing` / `wireAudit` 同一套判据）。新增 **P7 连了必须被消费（无死线）**、**P8 类型与语义双约束** 为工作流图级审查项。
>
> **从 contract-3 起，每个包必须自带本文件的一份副本**（见 R7）—— 包离开壳也能自解释，接手的人不必去猜规则在哪。
> **contract-4 新增 R12**：数值步进器的参数名必须内嵌进胶囊（见 R12）。
> **contract-5 新增 R13**：板内参数控件（开关/文本/选择/数字）一律走 `ctx.controls.*` 工厂，禁自绘禁复刻（见 R13）；工厂同步新增 `toggle` 开口。
> **contract-6 新增跨包引用与归属（T 系列）**：manifest 加 `dependencies` / `exports` / `deprecated`；R1 放宽为"本包 ∪ 已声明依赖包"，未声明引用判红并列出缺谁；R2 的代码隔离不变，数据层按 `包/类型` 经壳解析引用合法；类型撞名、循环依赖、依赖缺失/版本不符一律判红；卸载被依赖包被拦；归属铁律与三路径见 §15；参数化范式见 §16。
> **节点包 `ctx.pickFiles()`**：节点包可经 `ctx.pickFiles({title, filters, multi})` 调原生多文件选择，一次返回 `Array<{path,name,size?}> | null`（path 为绝对路径；取消/无桌面壳恒 null；禁 `window.electron`；每次经 `ctx.logCenter` 留审计）；底层走独立 `dialog:pick-files` 通道，不动单数 `pickFile`。纯加法接口，旧包不调用不受影响。
> **contract-10（2026-12-17）官方面板扩到五型，SCM 对齐原版提交区**：`ctx.panels.agentChat/explorer/terminal` 入官方面板目录，对话/资源管理器/终端的骨架、图标、消息操作条、工具卡、文件树、命令行与样式全部归壳，包只传业务数据与回调；`sourceControl` 新增 `commit.mode: 'commit' | 'publish'`、`publishLabel`、`toolbarStyle: 'icons' | 'more'`：无上游是整宽「发布 Branch」主按钮（云上传字形），有上游是「提交」+ `Ctrl+Enter` 键帽，标题行只留一枚「…」。占位符仍由壳按分支拼「提交变更内容(Ctrl+Enter 在“main”提交)」。
> **contract-9（2026-12-17）补齐原版 SCM 图形交互**：顶层 `changes.collapsed/onToggle` 折叠提交框+分组；`graph.toolbar` 补齐 refs/reveal/filter/view/sync/refresh/more 七个功能按钮（label/icon/active 由壳画）；条目 `expanded`/`files`/`hover`（作者/时间/正文/统计/引用/hash）实现点提交展开改动文件、悬停展示提交内容，`onToggleEntry`/`onHoverEntry`/`onSelectFile` 回传 id。对话浮窗从输入区布局移出（包 CSS 绝对定位）。
> **contract-8（2026-12-17）删除原版没有的面板参数**：对齐原版 Trae CN SCM 结构，`sourceControl` 删去头 `meta`/`select`、`branchBar`、`filter`、提交框 `actions`/`onAction`/`output`、分组 `stat`、文件行 `stat`、`review.hint`、`summary.title`/`summary.stat`、图形 `autoLabel`/`autoActive`/`onAuto`、条目 `meta`/`hash`（发布动作移到标题行工具条图标；组行高对齐原版 22px）。**contract-7 新增后端规范（BE 系列）与外观判据归口**：前端外形全部归壳（DS-01/02、R8/R13、§8.2 图标、R11 widget 词表统一归属 BE-03，判据不变只归口）；后端代码必须全在包目录内（BE-01，复用 R2 import 闭包）；后端以源码为产物、`.azpkg` 由壳工具打包（BE-02）；目录/命名统一且违规判红（BE-04 新增静态判据）；能力登记/executors 结构归 BE-05（判据不变只归口）。唯一 color-accent = `#2d9089`（logo 色）。详见 §17。
> **外观全归壳（2026-12-16 更新，给写包的人）**：形状 / 旗标 / 颜色 / 端口位置与出线角度 / 连线样式 / 尺寸度量与高分屏描边 / 主题与无障碍配色，全部由壳按类型与族查表发放；包只交图标 key、名称、分类、参数、端口名与类型、IO 数量、业务逻辑。**颜色只走壳 token**：不写死色值（DS-01 判红）、不定义私有 CSS 变量（DS-03 判红）、不自带样式文件（DS-02 判红），换主题自动跟随；唯一强调色是壳的 logo 色 `#2d9089`。详见 §12。

---

## 0. 一句话

**一个节点包 = 一个目录 = 一组节点 + 至少一张预设工作流 + 它自己的全部代码与依赖 + 一份规则副本。目录删掉，壳里不留任何东西。**

---

## 1. 硬规则（核心 R1–R7；contract-3 新增 R8、R10、R11；contract-4 新增 R12；contract-5 新增 R13；contract-11 新增 R14、R15、R16；外观细则见 §12，参数与命名准则见 §13/§14）

### R1 必带预设工作流，且工作流里的节点全部来自本包

每个包必须交付至少一张可直接打开的工作流，工作流里用到的每一个 `type` 都必须在本包 `manifest.types` 内声明。

- 位置固定：`workflows/*.json`
- 必须在 `manifest.workflows` 里逐个列出，不能靠"壳自己去找"
- 工作流文档里的 `nodes[].type` ⊆ 本包 `manifest.types` ∪ **已声明依赖包**的节点（contract-6 放宽）：跨包引用按 `包/类型` 或 `包.命名空间` 全名书写、并在 manifest.dependencies 里声明 `{"id":"<包id>","version":"<该包版本>"}`；**未声明引用 = 判红并提示缺谁**；引用的类型在任何包里都不存在也判红
- 每张工作流的 `page` 全局唯一；撞名时后装载者判红

**反例**：交了 9 个节点、0 张图 → 用户打开应用看不到任何东西，不知道节点该怎么接。判红。

### R2 依赖、引擎、代码文件全部在包目录内

包内代码只允许引用三类东西：

| 允许 | 写法 |
|---|---|
| Node 内置模块 | `import fs from 'node:fs'` / `'fs'` |
| 包内相对文件 | `import { x } from './lib/x.mjs'` |
| 包内私有第三方 | `import lodash from 'lodash'` **且** 包内有 `node_modules/lodash/` |

**禁止**：裸包名（包内没有对应 `node_modules`）、绝对路径（`C:\...`、`/opt/...`）、`file://` 外部路径、`http(s)://` 远程导入、`../../` 越出包根。

**禁止**：引用壳源码、`resources/app.asar`、其他包的目录、仓库里的 `src/**`。壳升级不该让你的包报错，你的包也不该让壳报错。
**contract-6 例外（数据层引用）**：R2 管的是**代码** import；工作流/面板里按 `包/类型` 全名**引用**其他包的节点合法（壳做中间人解析，包与包互不见文件），前提是 manifest.dependencies 已声明。直接读其他包目录文件仍然判红。

**反例**：`import { registerNode } from '../../src/core-registry.ts'` —— 壳一升版就断。判红。

### R3 绑定设置与引用走壳开放的接口，落点在壳分给你的私有区

包要存状态、读配置、拿资源，只能走下面这套接口。**不允许自己拼路径、自己找 `~/.aziya`、自己读写 `settings/`。**

| 用途 | 前端（`ctx`） | 后端（`context`） |
|---|---|---|
| 包内静态文件 | `ctx.assetUrl('assets/x.svg')` | `context.readPackageFile('assets/x.json')` |
| 包私有持久化 | —— | `context.store.read(key)` / `.write(key, value)` |
| 节点定义 | `ctx.registerNode(def)` | —— |
| 临时参数控件 | `ctx.registerWidget(word, component, meta)` | —— |
| 渲染原语 | `ctx.h` / `ctx.defineComponent` | —— |
| Vue 运行时 | `ctx.Vue`（壳渲染层同一份 Vue 命名空间；以 Vue 编译 SFC 的包桥接用，仍禁包内打包 Vue）（2026-12-19 加） | —— |
| 参数控件 | `ctx.controls.select/toggle/number/text/textarea/search({value, options?, min?, max?, step?, rows?, placeholder?, disabled, onChange/onInput, class?, style?, title?})`（2026-12-08 追加：壳官方控件的统一开口，本体与画布/属性栏同一注册表 —— 板内参数禁再自绘裸原生 `<select>`/`<input>`；2026-12-10 contract-5 追加 `toggle` 开口并升格为硬规则 R13：板内参数控件禁自绘、禁复刻壳类名、禁自造开关样式；`class/style/title` 经 attrs 落控件根） | —— |
| 下拉浮层容器（contract-12 加） | `ctx.controls.menu({children, open?, role?, ariaLabel?, class?, style?, onClose?, onKeydown?, onMousedown?, onClick?, onContextmenu?, title?})`：包只给内容 vnode 与定位/关闭语义，容器皮肤类（`alpha-select-pop an-menu-pop`）、点击外部/Esc 关闭、role/aria 全归壳 —— 板内下拉/右键菜单禁再自造 `class:'xxx-menu'`（CP-01）；`open:false` 时不渲染。 | —— |
| 日志 | `ctx.log.info/warn/error`（注册期）；统一日志写入口 `ctx.logCenter.append(entry)`（2026-12-04 追加：条目进全壳日志窗与文件，工作流字段由壳权威补戳，勿直摸 `window.electron`） | `context.log.*` |
| 网络（需登记 `network.fetch`） | —— | `context.fetchJson(url)` |
| 流式网络（需登记 `network.stream`，r14 加） | —— | `context.fetchStream(url, options?)` → `Promise<FetchTextStream>`：按 UTF-8 文本段边收边交，不解析协议；与 `network.fetch` 独立（B7） |
| 板→本包 server | `ctx.invoke(route, body)`（2026-12-06 追加：进程内转交 server.mjs 的 `invoke(route, body, context)`，不经 TCP，禁再自监听 127.0.0.1 端口） | —— |
| 板←本包事件（r15 加） | `ctx.events.on(event, handler)` / `.once` / `.off` / `.drain(since?)`（收壳 WS `package_event` 帧；`on` 返回退订函数，`'*'` 通配；`drain` 经 `GET /api/node-packages/<id>/events?since=` 补断线漏帧） | `context.emit(event, payload?)`（invoke 执行期间可多次推送；事件名 ≤128、payload JSON ≤64KB；壳写包级 256 条环形缓冲并广播；无 WS 时缓冲仍可 drain） |
| 原生通知与全局快捷键（r16 加） | `ctx.notify({title, body?, onClick?, silent?})` → `Promise<boolean>`（桌面壳经主进程 `notify:show` 只弹一条、点击聚焦窗口；无桌面壳回落 Web Notification）；`ctx.shortcuts.register(combo, handler)` → `() => void`（`Mod` 同时匹配 Ctrl/Cmd，壳统一持有 keydown） | —— |
| 原版 `~/.evox` 只读查询（r17 加） | —— | `context.evoxData.read(rel, {maxBytes?})` / `.querySql(dbRel, sql, params?)` / `.settings(name)` / `.list(relDir?)`：壳持有 `EVOX_HOME` 或 `~/.evox` 真实路径，白名单 JSON/JSONL/SQLite，`realpath` 防逃逸；SQL 仅单条 `SELECT`/`WITH`（禁 `;` 与写语句），≤500 行；`auth*`/`*token*`/`device-id` 等凭据一律拒读；**不提供写路径**（R3/R4 仍禁包内 `homedir()` 拼路径） |
| 工作区文件观测（r18 加） | `ctx.events.on('evox.file.changed', handler)`（见 r15） | `context.fileWatch.watch(slug, paths, {debounceMs?})` / `.unwatch(slug)` / `.watched(slug)`：最多 8 目录，经 `realpath` 校验，变更经 r15 `emit` 推 `evox.file.changed`（含 slug/dir/name），退订关闭全部 watcher |
| 受管子进程与工作树（r19 加） | `ctx.events.on('evox.process.started/output/finished', handler)`（见 r15） | `context.process.spawn({slug, cmd, args?, cwd, pty?, timeoutMs?, maxOutputBytes?, env?})` → `{id, pid, cwd, pty, kill, done}`；`.kill(id)` / `.get(id)` / `.list(slug?)` / `.capabilities()`；cwd 经 `realpath` 限定在允许根内，凭据类环境变量不继承，stdout/stderr 经 r15 emit 流式推送，超限截断、超时强杀（code 124）；PTY 未接入时 `capabilities().pty=false` 如实降级不伪造。`context.worktree.status(cwd)` / `.diff(cwd, opts?)` / `.create({cwd, branch, base?})` / `.list(cwd)` / `.remove({cwd, target, force?})`：仅 git `status/diff/worktree/rev-parse` 白名单子命令，cwd `realpath` 闸门 |
| 审批并发队列（r20 加） | `ctx.events.on('evox.approval.requested/queued/promoted/resolved/expired/rerequested', handler)`（见 r15） | `context.approvalPolicy.request({slug, sessionId, callId, name, args?, summary?, timeoutMs?})` → `{id, queueCount, queueMore, position, expiresAt}`；`.decide({slug, id?, callId?, verdict, grant?})` / `.expire({slug, id?, callId?})` / `.rerequest({slug, id?, callId?})`（仅重放已超时的原审批，原 callId/name/args 不变）/ `.pending({slug?, sessionId?})` / `.wait({slug, id})` / `.cancel({slug, id?, callId?})`：壳统一持有队列与到期定时器，队首批准后自动前移并广播剩余计数 |
| 原版受管内核代理（r21 加） | `ctx.events.on('evox.hostAgent.called', handler)`（见 r15） | `context.hostAgent.call({apiClass, method, params?, timeoutMs?})` → `Promise<{ok, value?, category?, reason?, callId}>`；`.capabilities()` → `{connected, endpoint, classes, methodCount}`；方法白名单按 `go-api-methods-exact.txt` 一手证据登记，仅允许 loopback 或显式信任的内核端点；`EVOX_KERNEL_ENDPOINT` 未配置或不可达时如实 `kernel_unavailable`，凭据由壳注入且不回传包内 |
| 内核 HTTP 路由直连与原生 PTY（r26 加） | `ctx.events.on('evox.hostAgent.called', handler)`（见 r15） | `context.hostAgent.request({method, path, body?, timeoutMs?})` → `Promise<{ok, value?, status?, category?, reason?, callId}>`：只放行 `KERNEL_ROUTES` 实测登记路由（43 条：41 条只读 GET + 2 条演化命令 POST；`/api/local-token` 等吐令牌/带副作用路由故意不入册），壳注入 Bearer 令牌、响应剥离敏感字段；`.capabilities()` 增 `kernelVersion/tokenAuthorized/routes/classes/methodCount`；`context.process.spawn({pty:true})` 原生 PTY 已接通 |
| 原版全局事件流订阅（r28 加） | `ctx.events.on('evox.kernel.event', handler)` / `ctx.events.on('evox.kernel.state', handler)`（见 r15） | `context.hostAgent.subscribeEvents({retryMs?})` → `{stop(), status()}`；`status()` → `{active, connected, reconnects, lastEvent, lastError, streamId, generation, helloCount, frames}`；帧解析 event/data/retry/注释，业务帧原样透传（data 尝试 JSON 解析），`stream_hello` 只更新 streamId/generation 状态，断线/流关闭/HTTP 错误后按 SSE `retry`（默认 3s、夹 500ms–60s）重连，无网关如实 `lastError='kernel_unavailable'`，`stop()` 后停止重连且状态置 `active:false`；令牌仅壳持有不回包 |
| 原版会话读路径与 join 流（r29 加） | `ctx.events.on('evox.kernel.session.event', handler)` / `ctx.events.on('evox.kernel.session.state', handler)`（见 r15） | `context.hostAgent.sessionSnapshot(sessionId, {turns?, tail?, maxEvents?})` / `.sessionEvents(sessionId, {after, limit?, untilSeq?})` / `.sessionHistory(sessionId, {before, limit?, untilSeq?, pageMode?, includeTerminal?})` / `.sessionProjectionStatus(sessionId)` → `Promise<{ok, value?, status?, category?, reason?, callId}>`；`.subscribeSessionEvents({sessionId, epoch, seq, retryMs?})` → `{stop(), status()}`；会话只读子路由四条仅 GET 放行，`/join` 只经订阅内部连接；非 5xx/429（400/403/404/409）不重连并置 `active:false`，`lastStatus/lastCode` 如实记录；`capabilities().sessionRoutes` 列出四条只读模板 |
| 原版命令面与懒创建（r34 加） | `ctx.events.on('evox.hostAgent.called', handler)`（见 r15） | `context.hostAgent.sessionCommand(sessionId, frame, {timeoutMs?})` → `Promise<{ok, value?, status?, category?, reason?, callId}>`（受理 202/回执 200）；`.sessionCommandStatus(sessionId, commandId)`；`.sessionCreate({surface, workspace?, initial?, humanActionCards?, timeoutMs?})` → `{ok, value?.session_id, ...}`；`capabilities().sessionCommandRoutes` 列出三条写/回执模板；路由闸仅放行 `POST /api/agent/sessions`、`POST /api/agent/sessions/{id}/commands`、`GET /api/agent/sessions/{id}/commands/{commandId}` |
| Hub 受控网络代理（r22 加） | `ctx.events.on('evox.hub.request', handler)`（见 r15） | `context.hub.request({endpoint, method?, body?, timeoutMs?})` → `Promise<{ok, status, value?, category?, reason?, requestId}>`；`.capabilities()` → `{endpoints, hosts, authorized}`；端点白名单 `/api/evolution/commands/execute`、`/api/evolution/commands/validate`、`/api/evolution/events`、`/api/hub/a2a`、`/a2a/committee/run`，主机白名单 `https://evomap.ai` / `https://staging.evomap.work`（本地代理须 `EVOX_HUB_TRUST_ORIGIN` 显式信任）；`EVOX_HUB_TOKEN` 由壳注入，响应/请求中 `node_secret`/`apiKey`/`token` 一律剥离，无凭据如实 401 |
| 富交互控件与表单弹层（r23 加） | `ctx.controls.splitButton({primary?,items?,open?,onToggle?,onSelect?,onClose?,moreHint?,disabled?})`（主操作 + 更多下拉，菜单容器复用 `ctx.controls.menu`）；`ctx.controls.railTabs({items,value?,selectionMode?,onChange?})`；`ctx.controls.collapsible({title,open,onToggle,children})`；`ctx.dialog.form({title,message?,confirmText?,fields})` → `Promise<Record<string,string\|boolean>\|null>`（壳统一皮肤与必填校验，取消/Esc 回 null） | —— |
| 四区布局与原生拖放（r24 加） | `ctx.panels.evoxShell({sidebar,chat,composer,files,layout?,onLayoutChange?,onResizePane?,onTogglePane?,onDropFiles?,onDropRejected?})`：壳管四区 DOM/皮肤/分屏/缩放/收起/原生拖放，只用 `--an-*` token；`ctx.controls.dropZone({children,onDropFiles?,onDropRejected?})`：壳取绝对路径并管拖拽态，包只收 `{path,name,size?}[]` | —— |
| 壳四区面板承载多节点（r25 加） | 工作流 `appLayout.panels` 可声明 `contentComponent: 'evox-shell-panel'`、`params.nodeIds: {sidebar,chat,files}`；壳以 `renderEvoxShell` + `NodePagePanel(embedded)` 在同一面板内渲染三节点，四区几何/底色/分栏/缩放/收起/原生拖放全归壳，拖放经 `window` 事件 `evox:drop-files` 交 `{sessionId,files:[{path,name,size?}]}`；包内四区框架 CSS 可完全移除 | —— |
| 板级持久化 | `ctx.storage.get/set(key)`（2026-12-06 追加：落 `package-data/<id>/`，删包即净，R4；禁 localStorage） | `context.store.read/write(key)` |
| 跨板总线 | `ctx.shared.get/set/on(key)`（2026-12-06 追加：按工作流页分作用域，换页即销毁；on 返回退订函数；禁 `window.__*__` 全局） | —— |
| 系统目录选择 | `ctx.pickDirectory({title})`（2026-12-06 追加：取消返回 null；无桌面壳恒 null；禁 `window.electron`） | —— |
| 文件选择 | `ctx.pickFiles({title?, filters?, multi?})` → `Array<{path,name,size?}> \| null`，一次返回全量文件清单（path 为绝对路径）；取消/无桌面壳恒 null；每次调用经 `ctx.logCenter` 留审计；禁 `window.electron`（filters 形如 `[{name, extensions:[]}]`，multi 决定能否多选） | —— |
| 读文件文本（contract-12 加） | `ctx.readFileText(abs)` → `string \| null`：入参是 `ctx.pickFiles` 回的绝对路径，主进程做绝对路径/普通文件/≤20MB 三道闸；失败或无桌面壳回 null。包禁再 `document.createElement('input')`+`file.text()` 读本地文件（R13）。 | —— |
| 读图片 data URL（2026-12-24 加法） | `ctx.readFileDataUrl(abs, opts?)` → `{path,name,mime,dataUrl,bytes} \| null`：主进程校验绝对路径 + `png/jpg/jpeg/gif/webp/bmp` 白名单 + 默认 5MB 上限（可传 `maxBytes`，最高 20MB）；超限/非法格式/读失败抛明确错误，无桌面壳回 null。须登记 `files.read`（同 CN-02）。 | —— |
| 写结果文件（r36 加） | `ctx.files.readText(abs)` 同 `ctx.readFileText`（须登记 `files.read`）；`ctx.files.writeText(abs, text)` → `{ok:true,path,bytes}`：主进程校验绝对路径 + 内容为字符串且 UTF-8 ≤20MB + 父目录存在 + 目标为普通文件（或新建），UTF-8 落盘；失败抛可读中文错误（缺 `files.write` 权限直接拦，静态闸 CN-03 判红）。节点 `execute` 的 `ctx.files` 由壳按本包 `manifest.permissions` 同源注入，包不得绕 `node:fs` 直写。 | —— |
| 弹层 | `ctx.dialog.confirm/prompt({title, message, ...})`（2026-12-06 追加：壳统一皮肤；confirm 回 boolean、prompt 回文字/取消 null；禁 `window.prompt/confirm`）；contract-12 追加 `ctx.dialog.promptMultiline({title, message?, placeholder?, default?, rows?, confirmText?})` → `string \| null`（多行输入，Ctrl/Cmd+Enter 提交、Esc 取消；包禁再 `createElement('textarea')` 手搓弹层，R13） | —— |
| 用户设置只读 | —— | `context.settings.read(name)`（2026-12-06 追加：读 `<隐私根>/settings/<name>.json`，须登记 `settings.read`；禁 homedir() 拼路径） |
| 壳内导航（r12 加） | `ctx.navigate({view:'settings'|'logs'|'vaults'|'browser'|'workbench'|'agent', section?, category?, agentId?, sessionId?, url?}) → Promise<{ok, view, category?, reason?}>`：settings 分节映射 providers→modelService、agents→agent、mcp→general、skills→skills；无独立 Agent 页时 `agent` 如实回 `ok:false` + reason。 | —— |
| Web 预览送对话（r12 加） | `ctx.preview.open({url?|path?|html?}) → {ok, url?, target?:'shell-browser'|'window', reason?}`；`close()`；`onElementPick(fn)` / `onConsole(fn)` 订阅（返回退订；取消/无 selector 忽略；无桌面壳 noop）。 | —— |
| 飞书连接（r12 加） | `ctx.integrations.lark.status()/authorize(scope)/listDocs({query?,limit?})/listContacts({query?,limit?})/fetchDoc(id)`：凭据与 token 只在壳主进程（env `LARK_APP_ID/LARK_APP_SECRET/LARK_USER_ACCESS_TOKEN` 或 `<隐私根>/settings/lark.json`）；未配置如实 `configured:false` + reason，查询抛明确错误。 | —— |
| 工作区与引擎（r12 加） | —— | `context.workspace.listFiles(cwd,{filter?,limit?})` / `readFile(cwd, relPath,{maxBytes?})` / `gitStatus(cwd,{limit?})` 须登记 `workspace.read`；`cwd` 必须绝对目录、`relPath` 禁越界；`runCommand(cwd, command,{timeoutMs?,maxBytes?,env?})` 须单独登记高风险 `workspace.exec`（powershell 非交互、超时 1-120s/输出上限 1KB-1MB/可取消，返回 `{code,stdout,stderr,timedOut,truncated}`）；`context.engine.capabilities()/state(page)` 须登记 `engine.read`、`run(page,opts?)` 须登记高风险 `engine.run`（页名 `[A-Za-z0-9._-]`，宿主未接入如实抛错）；`gitStatus` 返回 `{status,branch,ahead,behind,log}`。 |
| Auto 选模档（r12 加） | —— | `GET /api/providers/summary` providers 置顶合成 `auto`（models 含 `Auto`）；`POST /api/agent/llm` 与 `/api/agent/llm/stream` 传 `model:'Auto'` 时由壳路由到当前可用模型，响应体/SSE 首帧带实际 `model` + `requested_model:'Auto'` + `auto:true`，SSE 响应头 `X-Aziya-Model`（URI 编码）。 |
| 插件与 MCP 工具（r12 加） | `GET /api/plugins/tools` / `GET /api/agent/tools` 发现插件 HTTP 工具与 MCP stdio 工具（`mcp__<serverId>__<rawName>`，source.type='mcp'）；`POST /api/agent/tool` 按名执行（沿用审批/联网/身份/超时/取消闸，MCP 非 readOnlyHint 默认 dangerous）；`POST /api/plugins/install` 可带 `tools` 或 `path` 指向 JSON 清单；`GET /api/mcp` / `/api/mcp/servers` / `/api/mcp/tools` 按 `memory-state/mcp.json` 懒连接握手返回真实 `connected/error/disabled/unsupported` 与 tools（http 传输如实 unsupported）；`POST /api/mcp/refresh` 重读配置重连。 | —— |

- `context.store` 的物理落点是 `<隐私根>/package-data/<id>/`，**一个包一格，互不可见**
- 包被删除时，壳连这一格一起删 —— 这就是 R4 的"干净"
- 需要壳目前没开放的能力：**不要自己绕**，在 `manifest.permissions` 里登记（见 R6），由壳补接口

### R4 完全独立：离开这个文件夹，功能随之消失，不留残留

- 包目录是唯一实体。删掉目录 → 节点消失、工作流消失、私有数据消失、登记表条目消失
- 壳不会把包的任何内容抄进 `resources/`、`src/`、`settings/`
- 壳允许包写的地方**只有** `package-data/<id>/`，且由壳代为删除
- 包也不许在别处留东西：不放启动项、不改注册表、不写用户主目录、不装全局依赖

**判定方式**：`<安装目录>\node-packages\<id>` 整个删掉 → 重启应用 → 该包的节点、工作流、面板条目、私有数据全部不出现。做不到就是不合规。

### R5 所有内容只存在于这一个包文件夹内

节点定义、Board 渲染、后端执行器、静态资源、第三方依赖、工作流文档、图标、迁移脚本 —— 全部在 `<id>/` 里。

壳对外只开两扇门：`index.mjs` 的 `register(ctx)`（前端），`server.mjs` 的 `executors`（后端）。**包不需要、也不允许往壳里注入其他东西。**

### R6 唯一例外：登记表

壳在 `<安装目录>\node-packages\registry.json` 维护一份登记表，每次启动重建，供界面与 Agent 读取。

- **你不需要手写它**：你的登记动作写在自己包的 `package.json` 里（`types` / `workflows` / `permissions` / `server`）
- 壳扫描 → 校验 → 汇总成 `registry.json`
- 手改会被下次启动覆盖；它是**只读视图**，不是第二份配置
- 登记表当前字段见第 5 节，后续会在这里扩（新字段一律"包内声明 → 壳汇总"，不引入包外手写配置）

**为什么要登记**：壳要知道"这个包需要什么能力"，才能在装载前把接口备好、把越权的包拦下来。没有登记 = 没有能力 = 用不了。

### R7 包内必须自带本契约副本

包根必须有 `PACKAGE-CONTRACT.md`，且首屏那行版本号不低于壳当前契约（现在是 `contract-11`）。

- 位置固定：`<包目录>/PACKAGE-CONTRACT.md`
- 内容：本文件的完整副本，不许删节、不许只留链接
- 来源：从 `<安装目录>\node-packages\PACKAGE-CONTRACT.md` 复制；`npm run deploy` 与模板包都会自动带上
- 版本落后（`contract-4` 的副本放进 `contract-5` 的壳）⇒ 判红 —— 说明这只包是按旧规则写的，先对齐再装载

**为什么**：包可能被单独拷走、被另一个团队接手、被 Agent 读。规则跟着包走，接手的人第一眼就能看见约束，
而不是"先跑一次、被闸拦下、再回来问规则在哪"。

### R8 外观归壳：节点定义不得声明 shape / flags（contract-3 新增）

节点的**外观**（轮廓形状、旗标集合、端口摆位与出线方向、连线样式、颜色、主题与无障碍配色）由壳按节点类型统一发放，**包不得自行声明**。这是 Houdini「三层解耦」的核心（详见 §12）。

- `registerNode()` 不得传 `shape` / `flags` / 端口坐标或角度字段；传了即判红（闸会检查）。
- 想改某节点的形状 / 端口 / 颜色 / 连线：**不要写在包里**（写了也判红）。这些由壳维护者在壳的对应表里登记——壳改一处，使用该形状/类型的节点全部自动跟上，这就是「加节点不改渲染、改外观不改包」。
- 包只声明 `icon` / `help` / `category` / `description`，以及参数、端口名与类型、IO 数量、业务逻辑（见 §12 外观模型表）。颜色默认**不声明**（壳按类型派生）；确需声明时只能填壳语义 token（`var(--an-*)`），不得写色值。

**为什么**：Houdini 的 HDA 改不了形状与旗标 —— 宿主按族统一发放。若包能声明 shape，「节点样式不统一」就会回来（§8.1 的根源）。

### R10 节点帮助 help（contract-3 新增）

节点可声明 `help`（字符串）：该节点的**详细帮助**，显示在节点信息卡 / 悬浮提示中。

- 声明了必须是**非空字符串**（≤2000 字符）；空串或类型不对判红。
- 不声明也可以（回落 `description`）。
- `help` 与 `description` 不同：`description` 是一句话（节点库里展示），`help` 是详述（选中节点时展示）。

**为什么**：Houdini 每个节点类型都有独立 `Help` 段。我们一直只有 `description` 一句话，长帮助没地方放。R10 给它一个位置并纳入标准。

### R11 widget 类型必须是词表里的词（contract-3 新增）

节点的参数控件（`widgets`）的 `type` **必须是壳词表里已注册的词**。类型决定控件，壳统一渲染，包只声明类型词 —— 这是 Houdini 参数类型「闭表 + 宿主渲染」的对应物。

- 官方词表见 §13.3（11 个规范型 + 别名）。`type` 必须是这些词之一（或它的别名，如 `string` / `int` / `combo`）。
- 官方没有的样式，用 `ctx.registerWidget('<id>.<名>', ...)` 注册临时控件，`type` 写 `<id>.<名>`（必须带本包前缀）。
- `type` 不是词表里的、也不是本包前缀的临时词 ⇒ 判红（闸会检查）。

**为什么**：Houdini 的参数类型是一个**闭表**——每个 `parm` 的 `type` 必须是 Houdini 核心认得的那种之一，控件由宿主按类型画，节点作者不指定控件。我们没有词表就把 `type` 当成自由文本，就会出现「同一参数在不同包里长得不同」，统一性垮掉。R11 把词表变成硬约束。

### R12 数值步进器：参数名内嵌进胶囊，外部不得重复（contract-4 新增）

Board / 自绘面板里的**数值步进器**（壳控件工厂 `ctx.controls.number(...)` 产出的那颗 `− 值 +` 胶囊），参数名必须画在**胶囊内部左端**，数值右对齐——整条控件一行收口。

- 调 `controls.number(...)` 时**必须传 `label`**（参数名，`f.label || f.name` 这一类）；不传会兜出误导性占位文字，判红（闸会检查）。
- 胶囊外部**不得再画一行重复的参数名**——label 已经在胶囊里，外面那行是重复信息，挤占面板高度。
- 走壳 widget 声明路径的参数（`widget_type: 'number'`，由壳统一渲染的）天然合规，无需任何改动。
- 自绘仿壳胶囊（复用 `.an-number-step` 类名的）同此规范：参数名用 `.an-number-step__label` 画进胶囊，事件归 swipe 层。

**为什么**：2026-12-09 用户令。此前各包两种写法并存（外部标签行 + 「− 值 +」条），既浪费一行高度，又出现「胶囊里有名字、外面还有一行」的重复与「胶囊里没有名字、只靠外面一行」的错位。统一收进胶囊后每格参数一行，面板紧凑且三包观感一致。闸的实现是静态检查：`controls.number(` 调用的参数窗口里没有 `label:` 即判红。

### R13 板内参数控件禁自绘，一律走 ctx.controls.*（contract-5 新增）

Board / 自绘面板里的**参数控件**（开关、文本框、下拉、数字步进器、搜索框）一律通过壳官方开口 `ctx.controls.toggle/select/number/text/textarea/search(...)` 创建，不得自绘。三种判红模式（静态检查）：

1. **复刻壳类名**——包源码里出现 `'an-toggle'` / `'an-number-step'` / `'an-select'` 等壳皮肤类名直造 DOM。工厂本体与画布、属性栏同源，复刻只会做出一个「长得像但行为不同、升级后不同步」的赝品。
2. **裸原生控件**——`h('input'` / `h('select'` / `h('textarea'` / `createElement('input')` 直造。规范 §参数控件（2026-12-08）早已禁止，contract-5 起升格为判红。
3. **自造开关样式**——`__switch` / `switch-knob` 类名自造一套开关。同一壳里开关有 N 种长相即源于此，统一 `ctx.controls.toggle`。

工厂的 `toggle` 开口（contract-5 新增）：`ctx.controls.toggle({ value, disabled, onChange, class?, style?, title? })`，值为布尔，`onChange(v: boolean)`。

**键盘/焦点回调（2026-12-11）**：各工厂 opts 可带 `onKeydown` / `onFocus` / `onBlur`（可空）。用途边界：给包监听**用户**键盘/焦点（如编辑器 Ctrl+S 保存）用；`search` 的内置回车先调包的 `onKeydown`，未被 `preventDefault` 才触发内置搜索。Agent 自动化继续走 `shell_ui_click` / `shell_ui_read`，与此开口不冲突。R13 不变：包仍禁自绘 `input`/`textarea`/`select`。

**为什么**：2026-12-10 用户令。审计发现开关被重复造了 5 套（壳 AnToggle + wq-stage1 复刻 + kb-workflow 复刻 ×2 + chat-workflow 自造 ×3），文本框有裸 `input` 直造。控件观感与行为的一致性是壳的底线：工厂产的控件跟着壳升级（皮肤、交互、可访问性一起变），自绘的永远不会。

### R15 类型版本后缀与资产版本（contract-11 新增，2026-12-22）

Houdini 把版本写进**类型身份**：`Sop/switch::2.0` —— 版本不是包清单里的一个字段，而是类型名的一部分。Aziya 从本节起支持同一形态。

- **类型名可带版本后缀**：`命名空间.节点名::版本`，如 `my.hello::1.2.0`。不写后缀 = 该类型的当前版本。
- **版本段形态**：`主.次.修`（最多三段数字），可带预发布后缀（`1.0.0-beta.1`）。**形态非法判红**（`R15`）。
- **命名空间仍取第一段**（`.` 前）：`my.hello::1.0.0` 的命名空间是 `my` —— 版本**不参与**命名空间判定。
- **版本不改变归属**：R14 的归属判定按**干名**（`::` 之前那段）做 —— `shell.agent::1.0.0`、`合并::2.0` 仍归壳，包不得声明。
- **版本不参与外观判定**：形状 / 旗标族 / 类型色按干名回落 —— 同一算子的不同版本外观一致（Houdini 同构）。
- **逐字一致**：带版本的类型名在 `manifest.types` 与工作流节点 `type` 里必须**逐字相同**（`my.hello::1.2.0` ≠ `my.hello`）。写错判红，并点名本包声明的是什么。
- **旧版本不删**：类型升版后旧版本号保留为**别名**指向当前版本，已存盘的工作流照常打开（装载期别名表，M3-a 落地）。
- **壳内置资产的版本记在 `data.assetVersion`**：通用 Agent 资产 `shell.agent` 当前版本 `1.0.0`；类型名**不带**版本后缀（壳内置类型与壳资产的版本由壳持有）。

**为什么**：改资产语义时无法表达"这是新版"、也无法让旧引用继续解析，是 Houdini 化里最缺的一环。

### R16 蓝图随 .azpkg 分发（contract-11 新增，2026-12-23）

用户蓝图按 HDA 资产身份随 `.azpkg` 导出/导入，声明放在 `package.json` 的可选字段 `blueprints`（`blueprints/*.json`）；缺省即无分发蓝图，存量包不受影响。

- **归属保留前缀**：蓝图元数据封在 `params.__hda`（后端 `/api/subgraph/*` 白名单保留 `params` 整袋）。`namespace` 不得用 `shell.`（壳保留，R14）或 `user.`（本机用户蓝图保留）；分包只能用自己包的命名空间。违反判红（`R16`）。
- **资产版本**：沿用 R15 的 `主.次.修` 形态与 `src/shell-asset-version.ts` 比较；历史版本表 `history` 与变体 `variants` 随定义一起走，旧版本不可改。
- **依赖声明**：蓝图内部引用的非壳内置包类型必须写进 `params.__hda.dependencies`，且该类型必须由本包 `manifest.types` 声明、或其前缀包已在 `manifest.dependencies` 声明。缺声明或导入时缺依赖节点类型均判红（`R16`），明确点名缺哪个类型，不许静默悬空。
- **导入撞版本**：按 `归属/名字` 匹配已有蓝图，再按资产版本判定 —— 新身份新增；同版本同内容跳过；更高版本更新并把旧版内容追加进 `history`；更低版本或同版不同内容必须显式 `force` 才覆盖，否则报明确撞版本错误，绝不静默改写本机蓝图。
- **写盘唯一通道**：导入落点仍是 `/api/subgraph/*` 使用的 `settings/subgraphs.json`，不另起第二套蓝图文件。
---

## 2. 目录形状

```text
<安装目录>\node-packages\
  PACKAGE-CONTRACT.md          ← 本文件（规则，只读参考）
  README.md                    ← 字段表与装载链路说明
  AGENTS.md                    ← 给 Agent / 接手的人的行动指令
  aziya.package.schema.json    ← manifest 的机器校验
  registry.json                ← 壳生成，勿手改
  _template\                   ← 合规骨架，复制改名即可开工（下划线开头 = 不扫描）

  my-node\                     ← 一个包，目录名 = manifest.id
    package.json               ← 唯一 manifest
    PACKAGE-CONTRACT.md        ← R7 要求，本文件的完整副本
    index.mjs                  ← 前端入口，必须导出 register(ctx)
    server.mjs                 ← 后端入口，可选，必须导出 executors
    workflows\
      my-page.json             ← R1 要求，至少一张
    assets\                    ← 图标、快照、模板
      icon.svg
    lib\                       ← 包内私有代码，随便分
    node_modules\              ← 包内私有第三方依赖（可选）
```

硬约束：

- 目录名必须等于 `manifest.id`
- 以 `.` / `_` 开头的目录不参与包扫描（`_template` 靠这一条留在原地当参考）
- `entry` 固定 `index.mjs`，`server` 固定 `server.mjs`（写了就必须存在）
- 包内不得出现 `.bak` / `.orig` / `.tmp` / `~` 结尾的开发残留（安装版不是工作区）
- `assets/` 里的文件必须至少被引用一次（`assetUrl` / `readPackageFile`），否则视为死资源

---

## 2.1 分发（.azpkg，2026-12-07 新增）

- **格式**：`.azpkg` = ZIP 容器，包内容在压缩包**根层**（package.json 在根，不套目录）；文件名 `<id>-<version>.azpkg`
- **打包**：`npm run pack:package -- <包目录> [--out=<目录>] [--force]` —— 打包前强制过 R1–R7 闸，不合规拒绝产包；`--force` 只允许覆盖同名输出文件
- **导入**：应用内「节点包面板 → 导入 .azpkg」选文件（后端解压 → 同一套契约闸 → 落 `<包根>/<manifest.id>/` → 物化预设工作流 + 重建登记表）；同 id 已存在会提示覆盖（升级/降级都写明）
- **兜底**：把 .azpkg 当 zip 解压出的根层文件放进 `node-packages/<id>/`，重启或点 ⟳（与手动放置同一套闸）
- **卸载**：面板包详情里的「删除」= 物理删除目录 + 私有数据（R4）；「禁用/卸载」= 只隐形不删数据
- 打包排除：`.git/`、`.tmp/`、`*.log`、`.DS_Store`、`Thumbs.db`
- **蓝图随包（R16）**：`package.json` 可声明 `blueprints`（`blueprints/*.json`）；导入时先过 R16 归属/依赖/撞版本判据，通过后才落盘，并把蓝图按 `/api/subgraph/*` 同一写通道合并进 `settings/subgraphs.json`；导出可用 `npm run pack:package -- <包目录>`，也可 `npm run pack:blueprint -- <定义文件> --namespace=<包命名空间>` 把单份用户蓝图包成合规 `.azpkg` 分发

---

## 3. `package.json`

```json
{
  "specVersion": 2,
  "id": "my-node",
  "name": "我的节点包",
  "version": "1.0.0",
  "description": "一句话说明用途、输入、输出与副作用",
  "category": "通用",
  "author": "作者或团队",
  "license": "MIT",
  "entry": "index.mjs",
  "server": "server.mjs",
  "types": ["acme.plan", "acme.report"],
  "workflows": ["workflows/my-page.json"],
  "permissions": ["workspace.read", "network.fetch"],
  "blueprints": ["blueprints/my-flow.json"]
}
```

| 字段 | 必填 | 规则 |
|---|---|---|
| `specVersion` | 是 | 固定 `2` |
| `id` | 是 | 小写字母/数字/连字符，≤64；等于目录名 |
| `name` | 是 | 显示名，≤120 |
| `version` | 是 | SemVer |
| `entry` | 是 | 固定 `index.mjs` |
| `server` | 否 | 固定 `server.mjs`；声明了就必须有文件 |
| `types` | 是 | 非空、不重复、全局唯一；每项 ≤200 字符 |
| `workflows` | **是** | 至少 1 项；相对包根的 `workflows/*.json` 路径 |
| `permissions` | 否 | 小写点分；用于公示与能力开放 |
| `description` / `category` / `author` / `license` | 否 | 说明性字段 |

**内置布局（可选，2026-12-11 锁定版）**：`workflows/*.json` 文档加 `appLayout` 字段即可内置应用态摆放——做法：先在壳里把应用态摆好并保存，把文档里的 `appLayout` 值拷进包内 workflow.json，并在 `appLayout` 顶层加 `"presetLocked": true` 与 `"__aziyaLayoutVersion": 6`。播种后该工作流带 `systemDefault` 旗标：加载即按此布局 1:1 还原、用户**不可删**；**预设锁定**——用户拖拽只改屏上样子（存 localStorage），**不写回文档**，切走切回自动回到你的预设；用户拖坏后"恢复出厂布局"回默认三栏，切走切回又回预设；版本号漏填也会被壳补上恢复（但填了旧版本号会被丢弃重建）。用户改坏文档可经 `POST /api/workflows/reset-package`（body `{page}`）恢复到包内原版。不开 `ctx.layout.*` 之类的新权限——写入权本来就通。

`package.json` 是唯一 manifest 来源。`index.mjs` 不要重复导出一份。

---

## 4. 两个入口

### 4.1 前端 `index.mjs`

```js
export function register(ctx) {
  ctx.registerNode({
    type: 'acme.plan',
    title: '计划',
    category: '通用',
    icon: 'calendar',
    color: '#4F8CFF',
    description: '读上游 STORE，输出计划条目',
    widgets: { domain: { type: 'select', default: 'all', options: [{ label: '全部', value: 'all' }] } },
    inputs: { SRC: { type: 'JSON', label: '数据源' } },
    outputs: { OUT: { type: 'JSON', label: '计划' } },
    async execute(inputs, widgets) { /* 纯前端执行 */ },
    renderBoard(view) { /* 返回 ctx.h(...) vnode；也可走 page 级 Board */ },
  })
  ctx.log.info('acme: 已注册 1 个节点')
}
```

- **求值期零副作用**：模块顶层不许起定时器、联网、写文件、弹 UI。注册只在 `register` 里做
- `widgets` 里的枚举用 `select` 并给 `options`；`defaults` 的键必须来自 `widgets`
- 默认值不许写死具体日期/年份，用运行时算
- 端口类型只用壳声明的合法类型（`STRING/NUMBER/BOOLEAN/JSON/DATA/IMAGE/...`）
- Vue 由 `ctx.h` 提供，**不要打包 Vue**

### 4.2 后端 `server.mjs`

```js
export const executors = {
  'acme.plan': async (inputs, context) => {
    const seed = JSON.parse(context.readPackageFile('assets/seed.json').toString('utf8'))
    const saved = context.store.read('last-run')
    return { items: seed.items, prev: saved }
  },
}
```

- `executors` 的键必须全部在 `manifest.types` 内
- 同一个 `type` 不允许两个包都提供执行器
- 只能用第 1 节 R3 表格里的 `context.*`，不许自己拼路径
- `codeSpecs`（可选，纯加法）：`export const codeSpecs = { '<节点类型>': <NodeCodeSpec> }` 声明本包类型由壳的 NodeCodeSpec 原子内核执行（定义随包、渲染与执行归壳）；键必须全在 `manifest.types` 内且通过壳 `validateNodeCodeSpec`；后端装载时接入执行器表，预检与机器面同认这些类型；与任一 `executors` 同类型冲突判红

---

## 5. 登记表 `registry.json`

壳生成，形如：

```json
{
  "contract": "2",
  "generatedAt": "2026-11-29T03:40:00.000Z",
  "root": "C:\\Users\\<user>\\AppData\\Local\\Programs\\Aziya\\node-packages",
  "packages": [
    {
      "id": "my-node",
      "name": "我的节点包",
      "version": "1.0.0",
      "types": ["acme.plan", "acme.report"],
      "workflows": [{ "file": "workflows/my-page.json", "page": "my-page", "nodes": 3, "edges": 2 }],
      "permissions": ["workspace.read"],
      "server": true,
      "state": "active",
      "blockedBy": []
    }
  ]
}
```

- `state = "blocked"` 时 `blockedBy` 列出每一条不满足的规则（就是第 1 节那六条）
- 后续要扩的登记项（**等壳开放后再用，现在写了也不生效**）：需要的 UI 槽位、定时调度、外部凭据键名、跨包共享数据

---

## 6. 闸：不合规会怎样

壳在**装载前**跑一次判定（与 `npm run check:package` 同一份实现，不会两套口径）：

| 结果 | 前端 | 后端 | 工作流 | 登记表 |
|---|---|---|---|---|
| 通过 | 节点出现在目录、可拖到画布 | `server.mjs` 执行器注册 | 物化到工作流列表 | `state: active` |
| 不通过 | **不注册，节点不出现** | **不加载** | **不物化** | `state: blocked` + 原因 |

判定在三个位置同时生效（同一份规则）：扫描接口、后端执行器装载、渲染层装载。**任何一处没过，这个包就是死的** —— 不是"警告后照跑"。

启动日志会列出被拦下的包与原因：

```text
[shell-packages] 阻断 1 只：my-node —— R1 缺预设工作流：manifest.workflows 为空
```

壳启动时会先做一件事：把**本文件、README、schema、AGENTS.md、`_template/`** 同步进
`<安装目录>\node-packages\`。同步是单向的 —— 壳的版本覆盖旧的，但绝不碰你放进来的包。
所以这个目录里永远有一份与闸口径一致的规则；删了它，下次启动会补回来。

---

## 7. 交付前自检

```bash
npm run check:package -- <包目录>
```

必须看到：

```text
PACKAGE=OK id=my-node version=1.0.0 types=2 型 workflows=1 张
```

红的话逐条修，不要绕过。判定项就是第 1 节的硬规则（R1–R8、R10、R11）加第 2、3 节的形状约束，第 9 节复合节点规则，第 10 节后端连接规则。

缺 `PACKAGE-CONTRACT.md` 副本时，把包根的这份文件复制进去即可（`npm run deploy` 会自动做）。

最后一步永远是**删目录验证**：把包目录移到别处 → 重启 → 节点、工作流、面板条目全消失；移回来 → 全恢复。做不到就别交付。
---

## 8. 统一模板与图标（2026-11-29 用户令：所有节点按壳的统一标准执行）

### 8.1 节点外观归壳，包只交内容

节点长什么样**不由包决定**，壳的统一模板说了算：

| 层 | 归属 | 包要做的 |
|---|---|---|
| 画布瓦片（Houdini 形切板 + 四旗） | 壳模板 | 什么都不用做 |
| 节点页/浮窗/应用面板/属性栏（同一页壳） | 壳模板（`NodePagePanel` + `NodeContent`） | 什么都不用做 |
| 参数控件（文本/下拉/数值/开关…） | 壳控件注册表 | 在 `widgets` 里**声明**类型与默认值 |
| 运行结果展示（Board） | 壳容器 + 包内容 | 包可提供 `renderBoard` / usage.block，但壳负责摆位与标题 |

包**不许**自带节点外壳样式、自带参数表单皮肤、自带浮窗 —— 那是第二套模板，
是「节点样式不统一」的根源。包的一切自定义都发生在**壳划出的内容区**里。

### 8.2 图标：只准从壳目录选 key

节点图标（瓦片、节点库、页签、暂存区、属性栏芯片共用同一枚）由壳的图标目录提供（下表就是全量清单，无需查看壳源码）。包在 `registerNode({ icon: '<key>' })` /
能力包 `canvas.icon: '<key>'` 里**只能填目录里已有的 key**：

```text
blueprint box calendar chart chat check code cpu data database edit filter gauge globe graph
image imageSave layout list lock log param puzzle python refresh search send sparkles swap table
text user vault wallet warn wrench zap pyramid
```

- **禁止包内二次降级**（2026-12-19）：包声明的语义 key 必须**原样**交给壳目录解析，
  不得在包内维护「旧 key → 通用 key」的降级映射表（如 `lock→param` / `zap→python` /
  `search→data`）。这类表会让大量节点长成同一个图标（用户读作「图标乱画」），
  且违反「外观归壳」——**是壳目录该补齐字形，不是包该降级语义**。目录缺 key 就补壳目录，
  别在包里凑。兜底统一由壳的 `catalogGlyph` 负责，包不自行决定。
- **兜底统一**（2026-11-29 用户令「图标必须统一」）：key 认不出时，**所有屏面
  （瓦片/节点库/全部节点/页签/暂存区/页壳页眉）画同一枚兜底 `data` + 启动日志
  点名** —— 不再出现「库面一枚、画布另一枚/不画」的两副面孔。
- 页壳页眉（浮窗/应用面板）也挂同一枚图标：一颗节点在任何屏面都是同一个样子。

- 不填 → 壳按类型名推断（关键词启发式 + 显式映射），大多数情况不用填。
- 填了目录里没有的 key → **不画** + 启动日志点名（`图标未登记，不画：<key>`），
  不会伪装成别的图标。
- 想要新字形：向壳维护者提（壳在图标目录里加一枚，全屏五处消费点一起变），
  **不要**在包里自带 svg 当节点图标。`assets/icon.svg` 只作包内素材/快照用途，
  不再是节点图标的来源。

### 8.3 为什么这样定

一个节点要在五处屏面出现（瓦片/库/页签/暂存/芯片）。样式归壳后：
壳改一次模板，所有节点（现有 + 未来的）全部跟随；包作者要做的只剩
「声明参数、写执行器、画内容板」—— 这就是统一标准。

### 8.4 参数控件：官方目录（壳提供，包只准选用）

参数控件（滑块、浮点数、下拉、文本、开关、搜索框…）也由壳统一提供 —— 节点作者
**不画控件**，只在 `widgets` 里声明类型词，壳按官方目录渲染成统一样式：

| widget_type 词 | 渲染型 | 说明 |
|---|---|---|
| `string` / `text` / `auto` | 单行文本 | 候选数组 + `allow_custom` = 可输入带提示 |
| `multiline` / `area` / `code` | 多行文本 | `rows` 控行数 |
| `int` / `float` / `number` / `slider` | 数值步进器 | `min`/`max`/`step`；滑块已并入步进器（统一令） |
| `combo` / `select` | 下拉（只选不填） | 选项来自 widget 声明的候选数组 |
| `bool` / `boolean` / `toggle` | 开关 | 值是串 `'true'/'false'` |
| `color` | 取色块 | |
| `file` | 文件选择 | |
| 搜索框 | 搜索行 | 面板搜索条统一件（`AnSearch`），面板自行挂载 |
| 模型选择 | ProviderModelSelect | `data_source:'providers'` 走模型清单 |
| 仓库选择 | VaultSelect | `data_source:'kb-vaults'` 走知识库清单 |

分派只此一处（`core-registry.planWidgetControl`）：画布、属性栏、浮窗、应用面板
读同一张表 —— 同一个参数在四处长得一模一样。

### 8.5 临时控件：第三方临时注册（够数后审核升级）

官方目录不可能一开始覆盖所有样式。遇到**官方没有**的属性样式时，包可用 `ctx.registerWidget` 登记临时组件：

```js
// index.mjs 的 register(ctx) 里；组件必须由 ctx.defineComponent 创建，不许打包 Vue
const FamilySelect = ctx.defineComponent({
  name: 'AcmeFamilySelect',
  props: {
    modelValue: { type: [String, Number], default: '' },
    disabled: Boolean,
    placeholder: String,
    options: { type: Array, default: () => [] },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => ctx.h('select', {
      value: props.modelValue,
      disabled: props.disabled,
      onChange: (event) => emit('update:modelValue', event.target.value),
    }, props.options.map((option) => ctx.h('option', { value: option.value }, option.label)))
  },
})

const dispose = ctx.registerWidget('acme.select', FamilySelect, { title: '通用下拉' })

// 同一个控件词可服务多个参数；差异全部来自 widgets 元数据
widgets: {
  render_mode: {
    type: 'acme.select',
    default: 'markdown',
    options: [
      { label: '文本', value: 'text' },
      { label: 'Markdown', value: 'markdown' },
    ],
  },
}
```

正式签名：

```ts
ctx.registerWidget(
  word: `<manifest.id>.<名字>`,
  component: Component,
  meta?: { title?: string },
): () => void
```

规则：

- **词必须带包前缀** `<manifest.id>.<名字>`；不带前缀或前缀与当前包不一致会被拒绝。
- **官方词优先**；临时件只补官方目录的空白。
- **值契约固定**：组件声明 `modelValue` prop，并 emit `update:modelValue`；值走同一份 `widgetValues`。
- **禁用与占位**：壳固定传入 `disabled: boolean`；`placeholder` 来自 widget 声明。
- **元数据透传**：壳会把 widget 声明中的 `options`、`min`、`max`、`step`、`rows`、`datalist`、`mode`、`placeholder`、`searchPlaceholder`、`multiple`、`label`、`nodeColor`、`fallback` 传给组件；组件必须在 `props` 中声明才会收到，未声明的字段不会作为 attr 泄漏。
- **家族复用**：一个控件词可服务多个参数；`options` 支持原始值或 `{ label, value, group? }`，数值字段会归一为 number。
- **两条渲染链共用**：节点页/画布内容区与右侧属性栏使用同一分派与传参契约；组件不要自行读取壳源码或包外文件。
- **清理**：返回值是可重复调用的注销函数；包禁用、卸载、重载时壳会调用它。旧注销函数不会误删同包重载后的新组件。
- **注销后不伪装**：带包前缀的词在注册表清理后不再降级成官方输入框；残留引用按只读值展示。
- **临时件仅供暂时使用**：它会进入 `listTempWidgets()` 审核清单；值得加入官方版本的样式由壳方审核后在下一版并入官方目录。
- **转正流程（contract-6 明确）**：壳方经 `shell_widget_temp_list` 审核清单筛出值得共用的型 → 并入官方词表（core-registry UI_TYPES）并升契约版本 → 包作者下一版把 `type` 改用官方词、删掉自己的临时注册——从此全壳共用一份实现；**转正前各包的临时件互不复用**（带包前缀隔离），这正是要尽快审核收编的原因。
- **contract-3 边界不变**：包仍不得打包 Vue、引用壳源码/`resources/app.asar`/包外文件；组件只能使用 `ctx.h` / `ctx.defineComponent` 与包内代码。

### 8.6 Board 背景与主题变量

节点页、浮窗、Dock 面板、属性栏的**背景与主体文字颜色归壳控制**。包只在壳划出的内容区里画结果，不得用硬编码白底/黑底把节点页涂成另一套主题。

壳在 `NodeContent` 根节点提供以下兼容变量，Board 可直接使用：

| 变量 | 壳主题来源 | 用途 |
|---|---|---|
| `--panel` | `--an-card` | Board 主体/卡片背景 |
| `--field` | `--an-input` | 参数分区/输入框背景 |
| `--fg` | `--an-card-foreground` | 主体文字 |
| `--muted` | `--an-muted-foreground` | 次要文字 |
| `--border` | `--an-border` | 分隔线与边框 |

规则：

- 新包优先直接使用壳 token：`var(--an-card)`、`var(--an-input)`、`var(--an-card-foreground)`。
- 旧包可继续使用 `--panel` / `--field` / `--fg` / `--muted` / `--border`，壳会桥接到当前主题。
- Board 根节点不要写死 `background:#fff` / `color:#fff`；根背景应为 `transparent` 或 `var(--panel)`。
- 壳会对 Board 根节点的 `background-color` 与 `color` 做最终覆盖；包只在内部内容元素使用语义色。
- 包可以给图表、状态点、图片等**内容元素**使用语义色，但不能覆盖节点页、参数区、Dock 面板的壳背景。

#### DS-03 外观 token 只有壳能定义（Board 外观标准）
包可以在 CSS 字符串里写样式规则，但**不得自定义 CSS 变量**（`:root{--xxx:值}`）。外观 token 只有壳能定义，包一律消费 `var(--an-*)`。自造 token（如 `--azb-gap`、`--flair-background`）换主题时不跟随壳，等于另起一套样式系统，`check:package` 判 RED。
- 判据：扫包内 `.mjs/.js/.css/.vue/.ts` 源码里的 `--name:` 声明位；前缀非 `--an-*` 即判红（含 vendor/ 子目录）。BEM 类名后缀（`.btn--primary:hover`）不算声明，不误伤。
- 悬空消费（消费了壳和包都没定义的 token，如 `--an-text`）本期不拦，交 R16 主题审计。
- 附带：DS-01 管硬编码色值、DS-02 管 `.css` 文件、DS-03 管 CSS 字符串里的私有 token 定义，三道互补。

### 8.7 工作台面板渲染函数 `ctx.panels`（官方参数类型，contract-7 增补）

Agent 工作台这类「IDE 面板」不再由包自绘 DOM + 自写 CSS：壳提供**官方面板渲染函数**，包继续在自己 `renderBoard` 里调它并返回结果，骨架/类名/颜色/度量/状态全归壳。

```js
// 包内 renderBoard（包继续自己调渲染函数；回调里改完状态再重渲染）
renderBoard(view) {
  return ctx.panels.sourceControl({
    title: '源代码管理',
    branch: { name: 'main', state: 'changes' },
    toolbar: [{ id: 'more', icon: 'ellipsis', title: '更多操作' }], onToolbarAction,
    commit: {
      value, onInput, onSubmit,
      onGenerate, generateTitle: 'AI 生成提交信息', onMore, moreTitle: '更多提交选项',
      // 原版两态：mode:'commit' =「提交」+ Ctrl+Enter；mode:'publish' = 整宽「发布 Branch」按钮
      // placeholder 缺省按分支拼「提交变更内容(Ctrl+Enter 在“main”提交)」；题头只留 more 菜单
    },
    changes: { collapsed: false, onToggle }, // 顶层「更改」区：提交框+文件分组整段折叠
    groups: [{ id: 'changes', label: '更改', count: 1, expanded: true,
      actions: [{ id: 'stage-all', icon: 'plus', title: '全部暂存' }],
      items: [{ id: 'a', path: 'src/a.ts', name: 'src/a.ts', status: 'M' }] }],
    onSelectItem, onToggleGroup, onGroupAction,
    review: {
      label: '智能体审查', collapsed: true, onToggle,
      // 原版结构：分支对比条 → 分裂主按钮（主段 onTrigger / ▾ 段展开菜单；items+onSelect 直选，无 items 时保留 onMenu 兼容）→ 状态说明行 → 总结块
      prompt: { label: '总结并审查', onTrigger, items: [{ id: 'summary-review', label: '总结并审查' }, { id: 'review', label: '审查' }, { id: 'summary', label: '总结' }], onSelect, onMenu },
      description: '已把「总结并审查」请求填入聊天输入区',
      summary: { text: 'M × 1（暂存 0 · 未暂存 1）', files: [{ id: 'src/a.ts', label: 'src/a.ts' }], onFile },
    },
    graph: { title: '图形', onToolbarAction,
      // 原版行为：区头折叠；七个工具按钮；条目展开文件、悬停内容卡片
      collapsed: false, onToggle,
      toolbar: [{ id: 'refs', icon: 'branch', label: '自动' }, { id: 'reveal', icon: 'target' },
        { id: 'filter', icon: 'filter' }, { id: 'view', icon: 'split' }, { id: 'sync', icon: 'cloud' },
        { id: 'refresh', icon: 'refresh' }, { id: 'more', icon: 'ellipsis' }],
      entries: [{ id: 'c1', subject: '…', head: true, active: true, expanded: false,
        files: [{ id: 'src/a.ts', path: 'src/a.ts', status: 'M' }],
        hover: { author: 'Soara', date: '6 分钟前', body: ['正文'], files: '已更改 1 个文件', refs: ['main'], hash: 'ea35149' },
        refs: [{ id: 'main', label: 'main', kind: 'branch' }] }],
      onSelectEntry, onToggleEntry, onHoverEntry, onSelectFile },
  })
}
renderBoard(view) {
  return ctx.panels.editor({
    tabs: [{ id: 'f', title: 'README.md', active: true, dirty: false, icon: 'markdown' }],
    activeTab: 'f', onSelectTab, onCloseTab,
    toolbar: [{ id: 'preview', label: '预览', active: true }], onToolbarAction,
    document: { kind: 'markdown', source } // 或 {kind:'code',language,lines,startLine,readOnly} / {kind:'diff',file,lines}
    // 原版空态：{ state: 'empty', empty: { actions: [
    //   { id:'chat', label:'与 AI 对话', shortcut:'Ctrl+U' },
    //   { id:'edit', label:'Editor 内 AI 编码', shortcut:'Ctrl+I' } ] }, onEmptyAction }
  })
}
renderBoard(view) {
  return ctx.panels.agentChat({
    title: '新任务', subtitle: cwd,
    headerActions: [{ id: 'new', icon: 'plus', title: '新建对话' }],
    headerMenu: [{ id: 'settings', icon: 'gear', label: '聊天设置' }], onHeaderAction,
    messages: [{ id: 'm1', role: 'assistant', markdown: true, content: '…',
      tools: [{ id: 't1', name: '读取文件', status: 'success', args, output }], toolsOpen: false }],
    welcome: { title: '让想法，成为作品', suggestions: [{ id: 's1', title: '分析项目结构' }] },
    composer: { value, onInput, onAttach, onMore,
      autoApprove: { label: '自动审批', onToggle }, agent: { label: 'SOLO AGENT', onSelect },
      model: { label: 'sensenova-6.8-flash-lite', onSelect }, send: { onSend } },
    onMessageAction, onToolToggle, onSuggestion,
  })
}
renderBoard(view) {
  return ctx.panels.explorer({
    title: '资源管理器', toolbar: [{ id: 'new', icon: 'newFile', title: '新建文件' }], onToolbarAction,
    pathInput: { value: cwd, onInput }, filter: { value, onInput },
    nodes: [{ id: 'src', path: 'src', kind: 'folder', expanded: true,
      children: [{ id: 'src/a.ts', path: 'src/a.ts', kind: 'file' }] }],
    onSelect, onToggle, onNodeAction,
  })
}
renderBoard(view) {
  return ctx.panels.terminal({
    title: '终端', toolbar: [{ id: 'clear', icon: 'trash', title: '清空' }], onToolbarAction,
    lines: [{ id: 'l1', kind: 'echo', text: '$ npm test' }],
    command: { value, placeholder: '输入命令并执行', onInput, onSubmit },
  })
}
```

- 当前官方面板型（九型）：`workbench.sourceControl` / `workbench.editor` / `workbench.agentChat` / `workbench.explorer` / `workbench.terminal` / `workbench.taskList` / `workbench.context` / `workbench.review` / `workbench.engine`，目录在壳 `workbench-panel-types.ts`、渲染实现在 `workbench-panels.ts`；包侧开口是对应的 `ctx.panels.*`（同名）。
- **本修订新增四型的参数面**（都是纯数据+回调，无外观键）：`taskList` 收 `view`/`projects`（每组 `sessions` 带 `active`/`running`/`onSelect`/`onRename`/`onRemove`）/`blueprint`（`goal`/`steps`/`outputs`/`tools`/`collapsed`）/`search`/`toolbar`/`workspace`/`agent`；`context` 收 `add`/`clear`/`files`（带 `onRemove`）/`tools`/`runningCount`/`failedCount`/`empty`；`review` 收 `view`/`changes`（带 `diff.files.hunks.lines`、`onToggleDiff`/`onRestore`）/`failures`/`turnChanges`/`timeline`+回放回调；`engine` 收 `running`/`identity`/`action`/`facts`/`note`/`onRefresh`。
- **contract-10 SCM 两态参数**：`commit.mode?: 'commit' | 'publish'`（有上游=提交 + `Ctrl+Enter`，无上游=整宽「发布 Branch」主按钮 + 云上传字形）、`commit.publishLabel?` / `submitLabel?` / `submitHint?`；标题行用 `toolbarStyle?: 'icons' | 'more'`，原版 SCM 取 `more`（只显一枚「…」，真动作进弹出菜单，发布不再占标题行图标）。提交框右侧 sparkle 与下拉箭头由壳画，包不给回调就不显示。
- 扩展参数（包正式接入用）：`sourceControl` 支持 `notice`、分组 `actions` 与回调 `onGroupAction`、行 `kind:'file'|'dir'|'plain'`/`depth`/`expanded`/`count`/`actions` 与 `onToggleItem`/`onItemAction`、提交框 `multiline`/`submitDisabled`、`review.prompt`（`onTrigger`/`items`+`onSelect` 菜单直选/`onMenu` 旧循环兼容；item 支持 `id/label/title/active/disabled`）/`compare`/`description`/`summary`（`text`/`files`）、顶层 `changes.collapsed/onToggle`、图形区头折叠 `graph.collapsed`/`onToggle`、七按钮工具条、图形条目 `tone`/`expanded`/`files`/`hover` 与 `onSelectEntry`/`onToggleEntry`/`onHoverEntry`/`onSelectFile`（原版行为：点 commit 条目打开该提交的多文件差异）；`editor` 支持 `meta`/`crumbs`/`pathInput`/`statusbar`/`onSaveShortcut`/`notice`、可编辑代码文档（`editable`/`currentLine`/`onInput`/`onCaret`/`onSelection` 回传起止行列与原文）、多文件 `diff.files`；`agentChat` 支持 `headerActions`/`headerMenu`/`messages`（含 `contexts`/`thinking`/`progress`/`tools`/`toolsOpen`/`toolsSummary`/`actions`）/welcome/followups/queue/rules/composer 与三个回调，composer 另支持 `suggestions`（`id/label/description/kind/active`）与 `onSuggestionSelect` 内联建议、context chip 透传 `title`；`explorer` 支持 `toolbar`/`pathInput`/`filter`/`nodes`（`kind`/`depth`/`expanded`/`children`/`actions`）/三个回调；`terminal` 支持 `toolbar`/`pathInput`/`lines`/`output`/`command`/`onSelection`（输出区选区纯文本）。仍全部是业务数据/语义枚举/回调，不含外观键。
- **contract-8 多余块防线（对齐原版 SCM，别再传这些）**：原版 SCM 主视图只有 提交框+提交键、更改/暂存的更改 两组、智能体审查区、图形 pane——头 `meta`/`select`、`branchBar`、`filter`、提交框附加按钮/输出块、分组与文件行统计、`最近提交/标记/分支/远程/stash` 组、图形第二行元信息/哈希胶囊/「自动」钮**都传不了**（类型已删，渲染层不认）；提交历史只走 `graph`，发布动作进提交框主按钮，标题行只留 `more` 菜单。
- 双「更改」防线：`heading`/`headingCollapsed`/`onToggleHeading`/`headingActions`/`onHeadingAction` 已从官方面板删除——「更改」标题只由分组头渲染一处（对齐原版 SCM：提交框之后直接是更改分组），折叠/全部暂存等动作挂分组头 `actions`（图标 `plus`/`minus` 由壳提供）。
- 样例接入：`trae-workflow` 九块面板全部调用 `ctx.panels.*`（包内对应 CSS 已删，DS 三层闸 PACKAGE=OK）。本修订起任务/上下文/审查/引擎也已收编，包内不再有：自带字体 `codicon.ttf`、内嵌图标表、`innerHTML` 拼 SVG、面板自绘 CSS；仅保留 contract-6 临时控件 `inspect-row` 的最小样式例外。
- 1:1 原版 Trae CN IDE 口径：浅色档颜色/尺寸逐点量自实机（白底 / `#edeff2` 输入 / `#31353a` 深灰提交键 / `#0063d3` 蓝图形线与胶囊 / `#0cc973` 星标 / 圆标计数 / 键帽），全在壳 `workbench-tokens.css`（`--an-wb-*`，暗色档另有一份）与 `workbench-panels.css`；图标由壳的 codicon 字形表与字体提供（`workbench-icons.ts` / `workbench-panels.css` 的码点映射，取自原版 Trae CN），包不再自画图标或自带图标字体。
- 参数只收业务数据、语义枚举、回调；**任何一层**（含视图页签/工具按钮/分组条目/文件标签/文档/空态动作）都不得传 `class` / `style` / 颜色 / 尺寸 / HTML 插槽——传了不生效（渲染器只读白名单字段），测试/闸用 `auditWorkbenchParams`（`workbench-panel-types.ts`）点名违规路径。状态统一 `loading / ready / empty / error`，未知值回落 `ready`；文件状态只认 `M/A/D/R/?/C/U`，其余不出徽标。键帽提示（`shortcut`）也由壳画成 `<kbd>`，包不写 HTML。
- 颜色 / 字号 / 间距 / 圆角 / 明暗主题全部来自壳的 `--an-wb-*`（以及 `--an-*`）与壳自己的面板样式文件；包内仍不得自带 CSS / 私有变量 / 硬编码色值（DS-01/02/03 仍生效）。
- 面板需要的官方表单控件由壳内部用同一份控件注册表渲染，包不用也不该自己画。

---

## 9. 复合节点（Houdini HDA 对应物）

一个节点包里的节点不只能是“一个执行器”，还可以是**一整棵子图**——Houdini 里的 HDA（Houdini Digital Asset）就是这种“大节点由基础节点合并而成”的东西。它让节点可以复用：写一次基础节点，之后很多大节点都是把它们接起来、暴露几个接口口。

### 9.1 声明方式

`index.mjs` 的 `registerNode` 里，声明 `subgraph` 的节点就是复合节点。它**不能**同时声明 `widgets` / `inputs` / `outputs` / `execute`——复合节点的接口就是子图的 `inputs` / `outputs`，执行就是递归跑子图里的节点。

```js
ctx.registerNode({
  type: 'my-node.composite',
  title: '我的复合节点',
  category: '模板',
  icon: 'blueprint',
  subgraph: {
    name: '我的复合节点',
    inputs: [
      { id: 'in_text', name: '文本', type: 'STRING', from: { nodeId: 'n1', handle: 'type:SRC:STRING' } },
    ],
    outputs: [
      { id: 'out_text', name: '结果', type: 'STRING', from: { nodeId: 'n2', handle: 'type:OUT:STRING' } },
    ],
    nodes: [
      { id: 'n1', type: 'my-node.hello', position: { x: 0, y: 0 }, data: { label: '示例节点' } },
      { id: 'n2', type: 'my-node.other', position: { x: 0, y: 150 }, data: { label: '另一个节点' } },
    ],
    links: [
      { id: 'l1', source: 'n1', target: 'n2', sourceHandle: 'type:OUT:STRING', targetHandle: 'type:SRC:STRING' },
    ],
  },
})
```

### 9.2 规则

| # | 规则 | 说明 |
|---|---|---|
| C1 | `subgraph.nodes` 非空 | 空子图交不出东西，判红 |
| C2 | `subgraph.inputs` / `outputs` 都是数组 | 可为空数组，但必须是数组 |
| C3 | 内部节点类型必须属于本包 | 只能用本包 `manifest.types` 里的类型；不依赖其他包的节点（R4：删包要能删干净） |
| C4 | 复合节点不能声明 `execute` | 执行由引擎递归跑子图；自带执行器会覆盖递归，把子图当成普通节点 |
| C5 | 复合节点不能声明普通 `widgets` / `inputs` / `outputs` | 它的接口是 `subgraph.inputs` / `subgraph.outputs`，再声明普通端口就是第二套接口 |
| C6 | 内部连线用 `sourceHandle` / `targetHandle` | 三段格式（`type:名:类型`）或裸名；与画布连线同一份口径 |

### 9.3 为什么这样做

- **可复用**：基础节点写一次，多个复合节点可以复用同一批基础节点，避免每个大节点都重写一遍逻辑。
- **可嵌套**：复合节点本身也是节点，可以放进更大的子图；Houdini 的 HDA 也可以套 HDA。
- **接口显式**：复合节点对外只有 `subgraph.inputs` / `subgraph.outputs`，用户接线时看到的是接口，不是内部细节。
- **执行统一**：引擎已有容器递归执行器（`subgraph-run.ts`），复合节点复用同一套语义，不需要为包再写一份。

### 9.4 HDA 资产模型（contract-11 r13 增补，2026-12-25，纯加法）

壳把蓝图（用户库定义）与节点包复合节点统一按 Houdini HDA 资产模型管理；本节只增补规则，不改变 §9.1–§9.3 与 R1–R16 的既有判定。

- **定义形状**：蓝图定义仍由唯一形状判据收口（固定白名单）。新增字段必须进白名单，保存/同步往返不丢：
  - `params.__hda`：`namespace`（缺省 `user`；`shell.` / `user.` 保留）、`typeVersion`（正整数，缺省 1）、`upgradeVersion`（承接原 `version` 的兼容升级链路）、`assetVersion`（语义版本 x.y.z）、`icon`（壳图标目录 key）、`source`（`user` 用户库 / `workflow` 工作流带入，本期只留字段）、`history`、`variants`；槽内未知附加字段（如 `dependencies`，见 R16）原样保留。
  - 顶层：`paramInterface`、`promotedParams`（旧形态只读）、`minInputs` / `maxInputs`（正整数，可缺省）。
- **内部名**：`[namespace::]name[::typeVersion]`；无归属旧名回落 `user`，无版本段视为最低版；解析按「干名 + 最高 `typeVersion`」；R15 包类型名 `命名空间.节点名::版本` 的语法与判定不变。
- **锁 / 写回三态**：`locked`（默认）只读内部内容；`Allow Editing of Contents` 进入 `unlocked`，改动只写会话内存定义并即时同步同 `blueprintId` 引用，脏了标未保存；退出子图层不写库、不清脏；`Save Node Type` 是唯一落库入口（`Apply` / `Accept` 等价并保持 `unlocked`）；`Match Current Definition` 丢弃未保存改动并回 `locked`；类型属性窗口 `Apply` / `Accept` 同样落库。
- **双版本分工**：`typeVersion` 破坏性改版 +1，写进内部名并生成新定义 id（旧定义保留）；`upgradeVersion` 驱动载图升级/回退链路；库保存/同步不自动把版本 +1，版本只由显式升级动作改变。
- **参数接口拆轴**：参数接口是定义顶层 `paramInterface[]`（每条 `key`、控件规格、`label`、`group`、`hiddenWhen`、`disabledWhen`、`help`、提升来源 `importedFrom`）；提升参数不占端口、不进连线；旧 `inputs[].promotedFrom` 只读兼容，写回时产出新形态；端口列表只描述连线口。
- **发现与库**：蓝图库清单列内部名、Label、版本、来源（`user` 用户库 / `workflow` 工作流带入）、当前定义；多版本或多来源时才提供「跳转到当前定义」「使用这个定义」；Tab 菜单收录蓝图（按 `category` 分组、默认同干名最高 `typeVersion`、可切显示全部版本、搜索匹配内部名与 Label）；导入工作流按形状对回库内同一份定义，不另落副本。
- **自动迁移与四类插槽（r38 增补）**：自动迁移引擎默认 dry-run、双隔离根、不碰 8201；HDA 四类插槽规范与外观档规则（四档闭表 / 白名单 / 作用域注入 / 档外判红）见 §9.4.2 与 §9.4.1。

### 9.4.1 壳托管外观档（contract-11 r37 增补，2026-12-30，纯加法）

- **一份通用 HDA 切四档**：同一份通用 HDA 定义通过变体 `appearanceProfile` 绑定四档（`dsh` / `workbuddy` / `evox` / `trae` 档名闭表）；切档只换外观绑定，不改子图拓扑与执行语义，不为四套档 fork 四份 HDA 定义。四档原版样式/token/度量只读参考后迁入壳目录，由壳按档统一发放。
- **闭表与白名单**：档名闭表、面板变体白名单、度量白名单（键 / 枚举 / 壳 `--an-*` 度量 token）与语义 token 角色白名单归壳唯一真相源；颜色只准引用壳语义 token 名，不写硬编码色值、不把私有 CSS 变量写到档外。
- **作用域注入**：壳按 HDA 实例 id 加 `[data-hda-instance-id="<id>"]` 前缀注入本档样式，同 id 幂等、实例间互不串扰；样式归壳、包不 DIY，不下放样式 DIY 权限，不改变老工作流逐字节行为。
- **档外判红**：未登记档名、档外硬编码色值、档外私有 CSS 变量、越权度量/面板变体/原生控件例外一律判红，不弱化既有断言、不绕开契约闸。

### 9.4.2 自动迁移引擎与 HDA 四类插槽（contract-11 r38 增补，2026-12-30，纯加法）

- **自动迁移引擎（默认 dry-run）**：`runAutoMigration` 默认 dry-run（`dryRun` 缺省视为 true），本契约只承认 dry-run：显式 `dryRun: false` 判红；返回结果恒 `dryRun: true` / `written: false`，不写旧包目录、不写真实 `node-packages`、不写安装目录与 `resources/app.asar`、不改真实用户数据根；迁移产物落点与旧包路径分离（`<root>/../.migration-artifacts/<id>/aziya.geo.v1.json`），回滚只删迁移产物目录。
- **双隔离根**：自动迁移只在同时给出 `AZIYA_DATA_ROOT` 与 `AZIYA_PRIVATE_ROOT` 的隔离根生效（禁止半隔离，`rootsMeta.paired === true`）；缺一即判红拒绝运行。
- **不碰 8201**：自动迁移与验证只读探活 8201，绝不写入、重启、顶掉或改写 8201 装机实例，不触发 `shell_shell_restart`、不按进程名杀进程；隔离实例走非 8201 端口并在启动/清理前后核对 8201 PID 未漂移。
- **HDA 四类插槽规范**：插槽登记唯一真源 `src/hda-slot-registry.ts`，四类闭表白名单 `HDA_SLOT_KINDS = ['panel', 'port', 'appearance', 'behavior']`：面板槽 panel 取 `HDA_ALLOWED_PANEL_VARIANTS`（规范四槽 sessionList/conversation/composer/context ∪ 官方面板九型）；端口槽 port 取 `AUTHOR_DATA_FLOW_TARGETS`（通用事件字段 ∪ aziya.geo.v1 point 属性名）；外观槽 appearance 取 `HDA_SEMANTIC_TOKEN_ROLES`（`semantic:` 前缀）与 `HDA_METRIC_WHITELIST.keys`（`metric:` 前缀）；行为槽 behavior 取 `AUTHOR_WORKFLOWS`（六个工作流闭表）。槽类与槽 id 必须同时命中白名单，越权、未知槽类或歧义（如端口槽目标重复）一律判红。
- **外观档规则（四档闭表/白名单/作用域注入/档外判红）**：档名闭表 `dsh` / `workbuddy` / `evox` / `trae`（旧 preset 仅作映射，档外名称不猜并判红）；面板变体白名单、度量白名单（键 / 枚举 / 壳 `--an-*` token）、语义 token 角色白名单与四档强调色归壳唯一真相源 `src/hda-appearance-registry.ts`；壳按 HDA 实例 id 加 `[data-hda-instance-id="<id>"]` 前缀注入作用域样式（同 id 幂等、实例间互不串扰、不下放样式 DIY）；未登记档名、档外硬编码色值、档外私有 CSS 变量、越权度量 / 面板变体 / 原生控件例外一律判红，不弱化既有断言、不绕开契约闸。详见 §9.4.1。

---

## 10. 后端连接标准（防止“做完连不上”）

后端执行器（`server.mjs` 的 `executors`）只负责“拿到输入、算完、返回输出”。它不是服务器，不是进程，也不是常驻服务。所有外部通信都必须走 `context.fetchJson`（流式响应走 `context.fetchStream`），并满足下面七条：

| # | 规则 | 违反后果 |
|---|---|---|
| B1 | 只用 `context.fetchJson(url, options)`；流式请求同样只用 `context.fetchStream(url, options)`；禁全局 `fetch` / `http` / `https` / `axios` / `node-fetch` | 执行器加载失败或运行期不可控；静态闸 CN-01 判红 |
| B2 | `url` 必须是绝对 `http://` 或 `https://` 地址；禁相对路径、`file://`、内网裸 IP 假设 | `fetchJson` 抛错，节点“连不上” |
| B3 | 除 `fetchStream` 外，服务端必须返回 JSON；`fetchJson` 只解析 JSON 体，不返回文本/二进制 | 非 JSON 响应抛错 |
| B4 | 需要联网时，`manifest.permissions` 必须含 `network.fetch`；使用 `fetchStream` 必须含 `network.stream`（两者独立，互不替代） | `fetchJson` 抛“未登记 network.fetch”，`fetchStream` 抛“未登记 network.stream” |
| B5 | 执行器必须捕获连接错误并返回可解释的 fallback 或抛出明确错误；不许吞掉、不许挂起 | 节点状态不清，整图卡死 |
| B6 | 长请求要传 `context.signal`；用户停止时请求必须取消 | 停止无效，资源泄漏 |
| B7 | 流式请求只用 `context.fetchStream`，只消费文本段（不识别 SSE / `[DONE]`）；权限单独登记 `network.stream` | 见下方 B7 细则 |

**执行器返回值**：必须是一个对象，键名与节点声明的 `outputs` 一一对应。缺了某个输出键，引擎按“该端口未产生”处理，不会自动补空。

**禁止常驻**：`server.mjs` 的模块求值期和执行器内都不得启动服务器、WebSocket、定时器、长连接。执行器是“一次调用一次返回”，不是服务进程。

### B7 流式网络口 `context.fetchStream`（r14，2026-12-26，纯加法）

```ts
fetchStream(url: string, options?: {
  signal?: AbortSignal          // 与句柄 abort() 等价，先触发者生效
  idleTimeoutMs?: number        // 空闲超时，默认 60000；0 关闭
  // 其余字段同请求 init：method / headers / body 等
}): Promise<FetchTextStream>

interface FetchTextStream extends AsyncIterable<string> {
  readonly status: number       // HTTP 状态码；只有 2xx 才拿得到句柄
  abort(reason?: string): void  // 立即断开连接（幂等）
}
```

- **只做传输，不解析协议**：壳只把网络字节按 UTF-8 文本段（`TextDecoder` 流式解码，跨块多字节字符安全，不产生 `\uFFFD`）在到达时立刻交出；不识别 `data:`、不识别 `[DONE]`、不解析 SSE、不重试、不缓存。协议解析留在包里。
- **真流式**：禁止先读完整个响应再切段；每收到一段就产出一段。
- **取消**：`options.signal` 与 `abort()` 都会真正断开连接并让迭代器抛错（`STREAM_ABORTED`），之后每次 `next()` 仍拒绝。
- **空闲超时**：发起→响应头、以及相邻两段之间都计时，每收到一段重置；超时抛 `STREAM_IDLE_TIMEOUT`，message 形如 `stream idle timeout after <n>ms`。
- **非 2xx**：在 `await fetchStream()` 阶段直接抛错（不是等到迭代），错误含 `status` 与响应体前 2KB 摘录。
- **错误可读**：`error.code` 取值 `STREAM_PERMISSION` / `STREAM_INVALID_URL` / `STREAM_ABORTED` / `STREAM_IDLE_TIMEOUT` / `STREAM_HTTP_ERROR` / `STREAM_NETWORK_ERROR`；message 含 URL（query/hash 打码为 `<redacted>`）、status 与原因。
- **权限独立**：`manifest.permissions` 必须含 `network.stream`；未登记时抛 `未登记 network.stream：请在 manifest.permissions 中声明`，且不发起任何请求。登记 `network.fetch` 不等于可用 `fetchStream`；静态闸 CN-01 与 `sys-check-shell-package.ts` 对“用了 `fetchStream` 未登记 `network.stream`”判红。
- **不得常驻**：流结束后不得残留定时器、socket、监听器；无全局单例连接缓存；同一进程内多个流互不干扰。

**为什么**：很多大模型网关是流式的（`text/event-stream`），只有整包 JSON 的接口时节点包只能等整段返回再一次性显示。`fetchStream` 把“边收边拿”补上，同时保持 `fetchJson` 的既有签名与语义不变。

**为什么**：很多“节点连不上”其实不是网络问题，而是包自己开了一个壳没有的通道（全局 fetch、相对 URL、没登记权限、服务端不是 JSON）。把这六条钉死，节点包作者就不会在交付前踩到这些坑。

---

## 11. 端口设计原则（Houdini 口径 · 2026-12-19 按 hython 全量实测钉死）

Houdini 的节点接口很少，参数很多——这不是「建议」，是它整套算子的实际形状。hython 对 Houdini 21.0.440 全部 **1663 个 SOP 算子**实测（`multi-input` 实测见 `.scratch/verify-aziya/144000-houdini-port-parm/`）：
- **端口**：最大输入 1 个的 **778 个**、2 个的 415 个、3 个的 193 个、4 个的 99 个、0 个的 135 个 → **≤4 的占 97.4%**；超过 4 的只有 43 个（2.6%），其中 19 个是「一个口可接任意多条线」的 fan-in 口（`maxNumInputs=9999`：merge / switch / blend 等）。
- **参数**：**398 个**算子参数超过 10 个，最多 **90 个**（feathernoise）。例：scatter 1 个输入口 + 22 个参数；subdivide 2 口 + 22 参数；attribwrangle 0–4 口 + 2 参数。

**所以规矩只有一条**：**端口只承载数据流（少而固定）；一切可调项都是参数（widget），有多少放多少；一组同质数据只占一个可多接的参数口，绝不摊成一排端口。** 节点作者不是“把能想的口都接到外面”，而是“把必要的口留出来，把配置收进参数，把复杂收进子图”。

### 11.1 判断一张口该不该存在

| 情况 | 应该是什么 | 不应该是什么 |
|---|---|---|
| 控制节点行为的开关/路径/选项/数值（含 ComfyUI 复刻里那堆 widget 输入） | **widget（参数）** | 端口 |
| 真实数据流（上游结果 → 本节点 → 下游） | 端口 | widget |
| 一组同质数据（比如 10 张图 / 8 个图片口） | **并成 1 个可多接的口**（多源进同一口，执行引擎 `collectInputs` 自动合成数组，等价 Houdini merge 的 9999 口）或复合节点 | 10 个不同名字端口 |
| 一条流水线（A→B→C） | 复合节点（`subgraph`） | 一颗超级大节点带十几口 |

### 11.2 数量红线

| # | 规则 | 说明 |
|---|---|---|
| P1 | 单节点 `inputs` + `outputs` 总数不得超过 8 | 超过 8 基本是“配置冒充端口”或“流水线冒充节点”；`check:package` 判红 |
| P2 | 超过 4 个同族端口时，考虑复合节点或端口组 | 同族在画布上已经折叠成一格，但数据模型里十几口仍会拖慢连线与调试 |
| P3 | 复合节点的接口只算 `subgraph.inputs` / `subgraph.outputs` | 内部节点各自的端口不向外暴露 |
| P4 | **控件不得当端口**：widget 只进 `widgets`（参数），不许再把同名项塞进 `inputs` | 复刻族（ComfyUI 等）同样适用。要让「参数被上游驱动」走壳的 widget slot 连线（`widget:<名>`），不占端口 |
| P5 | **同族多输入并成一个口**：多个同质输入（图片2…图片8）合成一个口，靠「同口多源 → 数组」收多条 | 不许保留 `图片2..图片8` 这类并排同族口 |
| P6 | **每个输入口必须显式声明必连/可选**：`inputs.<口>` 写 `required: true`（必连）或 `required: false`（可选）；不写或非布尔 `check:package` 判红 | Houdini `opmininputs` 口径：`required: true` 未接线 → 执行引擎拒绝执行（`required-input-unwired`）+ 画布红点 + 载入体检播报；`widgets` 参数有默认值，不吃这套。`P6` 让每个口必须表态，杜绝"默认可选、摆上去就能跑" |
| P7 | **连了就必须被消费（无死线）**：连到输入口的线，执行器必须真的读该口（`inputs.<口>`）；连了不读 = 死线，整改时删线或补读取 | 图级审查项（工作流连线核对）：打包产物的执行器变量会压缩，包检查器静态判不了，按工作流审计/整改清单逐线核对 |
| P8 | **类型与语义双约束**：线两端类型须通过 `checkCompatible`（类型不匹配不得连）；端口名/标签须反映真实数据语义，不许把人格当会话、把文本当平台 ID 这类乱连 | 类型闸已由 `checkConnectionRules` 执行；语义为图级审查项，逐线核对改名/改接 |

`check:package` 对超过 P1、**P4 同名控件+端口**、**P6 未声明 `required`** 的节点**判红**（不装载；P4/P6 判据在 `src/sys-check-port-rules.ts`，单测直测同一份）。确实需要多口时，走 P4/P5 的统一做法（或复合节点），**不再逐包开特例、不再动壳的 8 口红线**——规矩一视同仁。

**连线规矩落地位置**：P6 的必连在壳执行链三处同口径生效——`capabilityToNodeDef` 把 `required: true` 的端口落成 `meta.must_wire: true`；`checkRequiredInputs`（执行闸）、`requiredPortMissing`（画布红点）、`wireAudit`（载入体检）都由 `node-port-types.ts` 的同一份 `mustWireCandidates` 遍历 required + optional 里 `must_wire` 的口。P7/P8 是**工作流图层**的规矩（包自身看不出线怎么连），当前由连线审计/整改清单核对，不冒充 `check:package` 硬闸。

**为什么**：Houdini 用 `opmininputs` / `opmaxinputs` 把接口数量控制在小范围内，把成百的可调项收进参数面板；我们照同一套底层逻辑，用契约 + 自检把“做包的判断”前置到交付之前，避免节点上屏后才发现接口太多、连线混乱、参数和端口混在一起。

---

## 12. 节点外观模型（外观全归壳 · Houdini 三层解耦）

> **写包的人看这一节就够**：节点长什么样，全部由壳的表统一发放；**你看不到壳源码、也不需要看**。你在包里只交内容：图标 key、名称、分类、描述、参数、端口名与类型、IO 数量、业务逻辑。想在包里另写外观（自带样式、写死颜色、自定义尺寸/形状）一律判红，且改不了壳的外观。

### 12.1 三层解耦（三层数据都在壳里，包内无需访问）

```text
几何层    形状（36 种，含端口锚点：位置 + 数量逐形状配 + 出线角度）     壳统一发放
  ↓ 名字引用
语义层    旗标（20 族，按族切槽；同槽双旗自动合并色）                   壳统一发放
  ↓ 族 + 类型名
类型层    类型 → 形状 / 颜色 / 连线样式                               壳统一发放
```

优先链固定：**精确类型 → 族前缀通配 → 内建默认**。三层表由壳维护，不在包内、也不随包分发。

### 12.2 包声明什么、壳发放什么

| 项 | 归属 | 包如何声明 | 说明 |
|---|---|---|---|
| 轮廓形状 | 壳 | **不声明**（R8） | 壳按类型查表发放（精确 → 族前缀 → 默认） |
| 旗标集合 | 壳 | **不声明**（R8） | 壳按节点族切槽发放；显示与点击读同一张表 |
| 端口位置 / 数量 / 出线角度 | 壳 | **不声明**（R8） | 端口名与类型由包声明；摆在牌的哪儿、几个口、朝哪个方向出线，由形状锚点自动决定（数量逐形状配） |
| 端口可点范围 | 壳 | **不声明** | 视觉点大小与命中范围分离，壳统一保证好点 |
| 连线样式 / 颜色 | 壳 | **不声明** | 壳的连线样式表统一管；颜色随主题自动换 |
| 节点颜色 / 板体底色 | 壳 | 默认不声明；确需只填壳语义 token | 不写死色值（DS-01 判红）；省略则壳按类型派生，用户选色优先 |
| 尺寸度量 / 高分屏描边 | 壳 | **不声明** | 壳按英寸×缩放派生；高分屏描边自动单独加粗 |
| 主题 / 高对比 / 色盲配色 | 壳 | **不声明** | 包只消费壳语义色 `var(--an-*)`；壳换主题/配色方案，包零改动自动跟随 |
| 图标 | 包 | `icon: '<key>'` | 必须是壳图标目录里的 key（见 §8.2） |
| 名称 / 分类 | 包 | 标题 / `category: '…'` | 节点名、节点库分组 |
| 描述 / 帮助 | 包 | `description` / `help` | 摘要与详细帮助（R10） |
| 参数控件 | 包声明类型，壳渲染 | `widgets` 类型词 | 控件本体归壳（§8.4/§13） |

### 12.3 颜色铁律（硬约束，闸会判红）

1. **包内不得出现任何硬编码色值**（`#hex` / `rgb()` / `rgba()` / `hsl()` / `hsla()`）—— DS-01 判红。
2. **包内不得定义私有 CSS 变量**（`:root{--xxx:值}` 或字符串里的 `--xxx:`）—— 外观 token 只有壳能定义，DS-03 判红；包只准消费 `var(--an-*)`。
3. **包内不得自带 `.css` 样式文件** —— 外观 / 排版 / 主题由壳统一提供，DS-02 判红。
4. **统一跟随当前主题**：明调 / 暗调 / 高对比由壳切换，包用语义 token 自动跟随，不得把节点页、参数区、面板涂成另一套底/字色（§8.6）。
5. **唯一强调色（accent）是壳的 logo 色 `#2d9089`**，不另造强调色；内容元素（图表、状态点、图片）可用壳语义色，不得覆盖壳背景。

### 12.4 设计权归属（三层修正，一句话版）

- **外观标准（颜色 / 度量 / 形状 / 排版 / 间距 / 字体）归壳**，唯一真相源在壳里。
- **积木语义归规范目录**，样式仍由壳 token 决定。
- **包只声明类型、标题、参数、端口名与类型、IO 数量与业务**——把业务想法实现成壳要求的功能，不决定视觉。

### 12.5 节点族（family）

「族」= 类型名的命名空间前缀（`my.hello` 的 `my`）；**包不声明族字段**。同一包内类型前缀建议保持一致（通常等于包 `id` 或固定命名空间），壳按前缀派生默认形状与外观。想让一批节点换外观：保持同族前缀，**由壳维护者在壳表里登记**，不要在包里写。

### 12.6 常见问题

| 你想要的 | 正确做法 | 不要做 |
|---|---|---|
| 换节点形状 / 改端口位置与出线方向 | 找壳维护者在壳的形状表登记（壳改一处，相关节点全跟上） | 在 `registerNode` 里写 shape / 坐标 / 角度（R8 判红） |
| 换节点颜色 | 省略颜色让壳按类型派生，或用壳的 `var(--an-*)` 语义色 | 写死 `#RRGGBB`（DS-01 判红）、自定义 `--xxx`（DS-03 判红） |
| 改节点板样式 / 加自定义皮肤 | 找壳（外观归壳设计系统） | 包里自带 `.css` / 复刻壳类名（DS-02/R13 判红） |
| 高对比 / 色盲 / 高分屏适配 | 什么都不用做，壳自动处理 | 包里做第二套样式 |

---

## 13. 参数（Widget）完整规格

节点有两类接口：**端口**（数据流）与 **widgets**（参数 / 配置）。Houdini 的原则：配置走参数、数据走端口。这一节是 widget 的完整规格。

### 13.1 原则（配置与数据分离）

| 情况 | 应该是什么 | 不应该是什么 |
|---|---|---|
| 控制节点行为的开关 / 路径 / 选项 / 数值 | widget（参数） | 端口 |
| 真实数据流（上游结果 → 本节点 → 下游） | 端口 | widget |
| 一组同质数据（比如 10 张图） | 同族端口 / 复合节点 / 端口组 | 10 个不同名字端口 |
| 一条流水线（A→B→C） | 复合节点（subgraph） | 一颗超级大节点带十几口 |

### 13.2 widget 字段

```js
widgets: {
  name: {
    type: 'text',            // 类型词（见 §13.3）
    default: '',             // 默认值
    options: [...],          // select 用
    min: 0, max: 100, step: 1, // number 用
    rows: 3,                 // multiline 用
    placeholder: '...',      // 占位
    label: '...',            // 显示标签（可选）
    hint: '...',             // Houdini hint：参数提示（无 help 时落到悬浮说明）
    disablewhen: [{ key: 'mode', equals: 'B' }], // Houdini disablewhen：条件禁用（仍显示）
    bind: 'node.tx',         // Houdini bind/bindhandle：绑定目标，透传执行层
  }
}
```

**Houdini 参数元数据（三个原生词，与既有词并存）**：

| Houdini 词 | 本仓行为 | 与既有词的关系 |
|---|---|---|
| `hint` | 悬浮提示文字 | 无 `help` 时落到 `help`；**`help` 优先，不覆盖** |
| `disablewhen` | 条件禁用（`props.disabled=true`），参数**仍显示** | 与 `showWhen`（条件**隐藏**）语义不同：一个禁一个藏；与 wiredKeys 叠加，任一命中即禁用 |
| `bind` | 绑定目标，落到行的 `bind` 字段透传执行层 | 不进控件 props（与 label/help/showWhen 同一纪律） |

三者规则形状均为 `{key, equals}` 或数组（AND），等值用严格相等（`Object.is`，`'0'` 不命中 `0`），与 `showWhen` 同口径。

### 13.3 官方 widget 类型（**闭表**，壳提供，包只选用）

| type 词 | 渲染型 | 说明 |
|---|---|---|
| `string` / `text` / `auto` | 单行文本 | 候选数组 + `allow_custom` = 可输入带提示 |
| `multiline` / `area` / `code` | 多行文本 | `rows` 控行数 |
| `int` / `float` / `number` / `slider` | 数值步进器 | `min` / `max` / `step` |
| `combo` / `select` | 下拉（只选不填） | 选项来自 widget 声明的 `options` |
| `bool` / `boolean` / `toggle` | 开关 | 值是串 `'true'/'false'` |
| `color` | 取色块 | |
| `file` | 文件选择 | |
| `model-select` / `search` / `vault-select` | 宿主专用 | 模型 / 搜索 / 知识库选择（壳内置控件，包可直接声明）|

官方目录没有的样式，走 `ctx.registerWidget` 临时注册（§8.5）。

### 13.4 规则

| # | 规则 | 说明 |
|---|---|---|
| A1 | `defaults` 的键必须在 `widgets` 里 | 写错键 ⇒ 默认值静默失效（闸判红） |
| A2 | `type` 必须是词表里的词（或本包前缀 `<id>.<名>` 临时词） | 未注册的类型判红（R11）：类型决定控件、壳统一渲染，包只声明词 |
| A3 | 默认值不许写死具体日期 / 年份 | 用运行时算（跨年不失效） |
| A4 | select 的 options 给 `{ label, value }` | 别只用裸值（简单字符串列表除外） |
| A5 | 配置不要放进端口 | 口太多就把配置挪到 widgets（见 §11 P1） |

---

## 14. 类型命名与版本

### 14.1 命名

- 类型名用 `命名空间.节点名` 形式（如 `my.hello`）。
- `命名空间` 是类型名第一段（`.` 前），即节点族（见 §12.4）。
- **名稳定**：发布后不要静默改类型名、端口名、输出键；改名必须升主版本并提供迁移说明（与 README §10 的 SemVer 一致）。
- 同一包内类型不重复；跨包类型全局唯一。

### 14.2 版本

- 包的 `version` 遵循 SemVer（补丁 / 次版 / 主版）。
- Houdini 用 `Sop/switch::2.0` 给节点类型加版本。Aziya 支持同一形态（见 §14.4 与 R15）：
  - 改了节点的输入 / 输出端口或执行语义 → **主版本** + 迁移说明；
  - 新增可选 widget 或新增输出 → **次版本**；
  - 修 bug → **补丁版**；
- 端口 / 输出键改名与类型改名同一条规则：不许静默改。

### 14.3 为什么

Houdini 的 `::2.0` 让同一节点可以有多个版本并存。**把命名与版本规则立成标准**，节点作者才知道什么时候该升版本、怎么通知下游。

### 14.4 类型版本后缀与资产版本（contract-11 修订，2026-12-22）

Houdini 把版本写进类型身份：`Sop/switch::2.0`。Aziya 从本节起支持同一形态（规则本体在 §1 的 R15）。

- **类型名可带版本后缀**：`命名空间.节点名::版本`，如 `my.hello::1.2.0`。不写后缀 = 该类型的当前版本。
- **版本号形态**：`主.次.修`（最多三段数字），可带预发布后缀（`1.0.0-beta.1`）。非法形态判红（R15）。
- **命名空间仍取第一段**（`.` 前）：`my.hello::1.0.0` 的命名空间是 `my` —— 版本**不参与**命名空间判定。
- **版本不改变归属**：R14 按干名判 —— `shell.agent::1.0.0` 仍归壳，包不得声明。
- **版本不参与外观判定**：形状 / 旗标族 / 类型色按干名回落 —— 同族同版本外观一致。
- **旧版本不删，保留为别名**：类型升版后，旧版本号仍能解析到当前版本，已存盘的工作流照常打开；壳在装载时登记「类型 → 当前版本 + 旧版本别名」（别名表落地见 M3-a，本节只立规则）。
- **资产版本同理**：壳内置通用 Agent 资产（`shell.agent`）的版本记在节点的 `data.assetVersion` 里 —— 资产语义不兼容改动时 +1；当前 `1.0.0`。壳内置类型名**不带**版本后缀（版本由壳持有）。
- **包不得占用壳资产命名空间**：R14 已禁止包声明 `shell.*`；版本后缀不改变这一点（`shell.agent::1.0.0` 同样归壳）。

---

## 15. 归属与维护规则（contract-6 新增：单一真源）

**目标**：一个节点定义，全壳只注册一次；N 个工作流引用它，而不是复制它 N 份。

### 15.1 铁律：谁定义谁拥有，归属跟注册它的包走

- 节点归属的唯一真源 = **注册它的包**（registry.json 的 types 全名 → 包 id），不是 type 名里的前缀 —— 前缀（`krea2r/`、`kb.`、裸名）是注册者的**命名空间**，历史与包 id 不强制一致；同一命名空间只能由一个包注册（撞名判红保证）。
- 依赖方只**引用**（type 全名字符串），不复制定义、不把别人的节点抄进自己 manifest.types。
- 消费方无权直接改共享节点：提需求给提供方，或显式分叉成新名字（归分叉者）。

### 15.2 依赖声明与卸载闸

- 引用其他包节点必须 `dependencies: [{"id": "<包id>", "version": "<精确版本>"}]`；版本精确匹配，缺包/版本不符/循环依赖/类型撞名一律判红（不装载）。
- 装载按依赖拓扑序：被依赖包先装，单例注册一次，全员引用同一份。
- 卸载被依赖的包被拦下（报"被 X 依赖"）；包下线走弃用流程：manifest 标 `"deprecated": true`（装载照常 + 面板/日志告警）→ 迁移期 → 再下架。

### 15.3 三路径判据（功能差异怎么处置）

| 路径 | 判据 | 动作 |
|---|---|---|
| 参数化 | 差异能用 widget/参数表达 | 原作者上游升级，消费方填不同参数值，**不分叉** |
| 提升公共件 | 多个包都要用、与业务解耦的基础节点 | 提升为壳公共资产（如 `aziya/chat`），壳维护，进公共命名空间 |
| 分叉 | 谈不拢，或差异伤筋动骨（端口/语义不同） | 显式分叉成新类型名，归分叉者维护，与原节点并存 |

### 15.4 向后兼容（硬要求）

- 共享节点升级后，所有既有工作流的参数与表现必须照常：新增可选 widget / 新增输出 = 次版本；修 bug = 补丁版。
- 改端口 / 输出键 / 执行语义 = **主版本 + 迁移期**，禁止就地改坏老工作流；依赖方按精确版本锁定，升级由依赖方主动跟进。

---

## 16. 参数化范式（contract-6：先参数化，后分叉）

**能用参数表达的差异，禁止复制节点。** 一个节点靠 widgets 覆盖尽可能多的场景：

- 样式 / 行为差异 → 声明成 widget（`ctx.controls.select/toggle/number/...`，见 R13 与 §13），工作流里同一 type 的每颗节点填自己的值 —— 机制已存在，无需新开口。
- 节点 `defaults` 给合理默认；widget 命名见 §13；参数不得隐式改端口拓扑（端口变化 = 新节点）。
- 自查句：**"这个差异，用户能不能在该节点属性栏里改出来？"** 能 → 加 widget；不能 → 走 §15.3 三路径。

### 16.1 属性数据流上的通用原语（contract-11 r9）

**通用原语 = 属性数据流上的原子操作**，统一签名 `(carrier, params) → carrier`；`carrier` 为 `aziya.geo.v1`（四层属性载体：vertex / point / primitive / detail）。

- **写入单点**：原语对属性的写入只走壳的 `writeAttribute`，「细盖粗」覆盖链（vertex > point > primitive > detail）由载体单点负责，原语不得各自重写覆盖链或直写 `levels`。
- **端口拓扑不变**：参数不得隐式改端口拓扑（沿用本节既有条款：端口变化 = 新节点）；参数只表达原语配置与属性值。
- **串联执行**：单节点可串多条原语，逐条传递 carrier（上一条返回的 carrier 即下一条入参）；任一条失败即停，并报出失败原语的原语序号（在序列中的位置，从 1 起）。
- **形态声明**：原语链以有序参数列表表达（每项 = 原语名 + 该原语 params），具体业务节点类型由包自行声明，壳不内置具体业务原语类型。

---

## 附录：规则 → 拦截点对照表（contract-6）

每条规则的机器拦截点一目了然；"机制保证" = 不需要检查，实现本身让违规不可能发生；"对比测试" = 视觉/交互语义，由壳侧测试守门。

| 规则 | 拦截点 | 时机 |
|---|---|---|
| R1 工作流来源（本包∪已声明依赖） | 静态闸 `checkPackageContract` + 跨包复核 | 装载/交付自检 |
| R2 代码全在包内 | 静态闸 import 闭包扫描 | 装载/交付自检 |
| R3 私有区落点 | 机制保证（`context.store` 强制 `package-data/<id>/`） | 运行期 |
| R4 删包即净 | 静态闸残留文件 + bootstrap 清理机制 | 装载/卸载 |
| R5 目录名=manifest.id | 静态闸 | 装载/交付自检 |
| R6 登记表唯一例外 | 机制保证（壳生成 registry.json） | 启动 |
| R7 契约副本不落后 | 静态闸 + `shell_review_run` 副本新鲜度 | 装载/自审 |
| R8 外观归壳 | 运行闸（register 打桩判 shape/flags） | check:package |
| R10 help 规格 | 运行闸 | check:package |
| R11 widget 词表 | 运行闸（官方词表 + registerWidget 前缀） | check:package |
| R12 步进器 label | 静态闸（调用窗口扫 label:） | 装载/交付自检 |
| R13 禁自绘控件 | 静态闸三模式 + 判红文案指路注册 | 装载/交付自检 |
| §8.2 图标 key | 运行闸（catalogGlyph known） | check:package |
| §8.5 临时控件 | 机制（前缀强制/自动注销）+ `shell_widget_temp_list` 审核清单 | 运行期 |
| §8.6 Board 背景主题 | 静态闸警告（硬编码白底/白字） | 交付自检 |
| §9 复合节点 C3/C4/C5 | 运行闸 | check:package |
| §10 后端连接 B4/B7/executors/types | 运行闸；连接实操运行期报错 | check:package/执行 |
| §11 P1 八口红线 + zone 派生 | 运行闸 + 机制保证（zone 强制 top/bottom，见壳侧对比测试） | check:package/装载 |
| §12 外观三层解耦 | R8 同源 + 壳侧 shape 派生对比测试 | check:package |
| §13 参数规格 | R10/R11/defaults 键越界（运行闸）+ 壳侧缺省值链对比测试 | check:package |
| §14 命名与版本 | schema SemVer 静态闸；改名对账走 git 历史审查 | 交付 |
| §15 归属与依赖 | 跨包复核（撞名/环/版本/exports）+ 卸载拦截 + block 前缀对比测试 | 装载/卸载 |
| §16 参数化范式 | 设计指南（无机器判据，靠交付评审） | 人工 |
| 契约版本三处同源 / 命令数同步 | `shell_review_run`（Agent 改完必审） | 自审 |

---

## 17. 后端规范 BE 系列（contract-7 新增）

**分工铁律**：前端全部由壳控制——节点本体、端口、板、参数控件、图标、颜色、排版都由壳提供，包只声明业务积木类型/端口词/参数值。后端由包作者实现、放在自己包内、经壳前端连接；后端规范由壳制定，不按规范直接判红不放行。**兼容各种功能与技术栈**：判据只看文件「在哪、叫什么、入口对不对」，不解析后端业务内容，作者用 Node/Python/任意经 spawn 的语言都可。

### BE-01 后端代码必须全在包目录内
- 后端全部可执行代码（`.mjs/.js/.cjs/.py` 及数据文件）必须在 `<包>/` 内，壳不跨包寻找。
- `server.mjs` 的 import 闭包只许：Node 内置 / 包内相对文件 / 包内 `node_modules` / 已声明依赖包。越出包根、绝对路径、包外地址一律判红。复用 R2 口径（`shell-package-contract.ts:checkImports`），不另开第二份。
- Python 等由 `server.mjs` 经 `spawn/execFile` 调用的脚本须落在包内；引用包外路径判红。

### BE-02 编译后格式明确
- 分发物是 `.azpkg`（ZIP 容器），由壳的 `npm run pack:package -- <包>` 产出，作者不自定义格式。
- 包根至少含：`package.json`、`index.mjs`、`server.mjs`（声明 server 时）、`PACKAGE-CONTRACT.md`（R7）。
- **后端以源码为产物**：壳运行期 `import()` 直接加载 `server.mjs`；不要求预编译 bundle（兼容多技术栈）。自带 `dist/` 的声明入口字段留待后续契约版本定义。

### BE-03 用壳工具实现前端外形（归口，判据不变）
- 现有 DS-01（禁硬编码色）、DS-02（禁自带 CSS）、R8（禁 shape/flags）、R13（禁自绘控件）、R11（widget 词表）、§8.2（图标 key）统一归属 BE-03。判据实现不动，只是口径归口。
- 壳的编译工具：`src/sys-build-node-packages.ts`、`sys-pack-package.ts`；包不自带前端构建链。
- **唯一 color-accent = `#2d9089`**（logo 色；`--an-primary`/`--accent` 同值）。

### BE-04 目录形状与命名统一（本版新增判据）
- 推荐目录（现有包已符合，不强迫改）：
  ```
  <pkg>/{package.json,index.mjs,server.mjs,PACKAGE-CONTRACT.md,workflows/*.json,
         nodes/<slug>/{register.js,execute.js} | nodes/<slug>.js,
         lib/, server/, shared/, brain/, assets/}
  ```
- 命名：文件名/目录名只许 `[A-Za-z0-9._-]`，禁空格/大写/中文/备份后缀（后者 R4 已判红）。
- **判红**：① 文件名含非法字符；② `nodes/<slug>/` 有目录却既无 `register.js`/`execute.js` 又无单文件实现 `<slug>.js`。
- **兼容**：单文件节点（`nodes/<slug>.js`）、Python 目录（`brain/`）、后端辅助目录（`server/`）均合法。

### BE-05 能力登记与执行器结构（归口，判据不变）
- `server.mjs` 用 `fetchJson` 未登记 `network.fetch` → 判红（§10 B4）。
- `server.mjs` 用 `fetchStream` 未登记 `network.stream` → 判红（§10 B7，CN-01 与 `sys-check-shell-package.ts` 同口径）。
- 未导出 `executors` 对象、键未在 `manifest.types` 声明、值非函数 → 判红（§10）。
- 现有 `sys-check-shell-package.ts` 实现不动，归口 BE-05。

### 规则 → 拦截点（追加）
| BE | 拦截点 | 层 |
|---|---|---|
| BE-01 | `checkPackageContract` → checkImports（复用 R2） | 装载/自检 |
| BE-02 | schema + `sys-pack-package.ts` | 打包/自检 |
| BE-03 | DS/R 既有静态判据 | 装载/自检 |
| BE-04 | `checkPackageContract` → checkBackendShape（新增） | 装载/自检 |
| BE-05 | `sys-check-shell-package.ts` 既有运行闸 | 交付自检 |
