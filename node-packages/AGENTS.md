# AGENTS.md — 给操作这个目录的 Agent / 程序员

你正站在 **Aziya 应用壳的二次开发入口**。这个目录里的每个子目录都是一只**节点包**。
壳每次启动会扫描这里、校验每个包、装载通过的包。**不符合规则的包不会被装载，也不会给任何提示之外的例外。**

## 自动化调起与驱动（别的 Agent 在这里开始）

> **⚠ 调起壳只有一条路（2026-12-10 血泪条款）**：`aziya-agent-launch.cmd start`。> **以下三种姿势全部会失败**，别再试（已各自踩过坑）：
>
> | 错误姿势 | 死法 |
> |---|---|
> | `Start-Process Aziya.exe` / python / cmd 直接起 | AI 工具派生的 shell 进程在 Job Object 里，命令一结束壳被**连带杀掉**——表现为「启动 10 秒后自己退出」 |
> | `Start-Process`（ job 逃逸失败变体） | 壳进程活着但窗口全白——**「白屏」的另一根源** |
> | 残留实例没清就反复启动 | 壳的单实例保护（`sys-electron-main.ts` requestSingleInstanceLock）会让新实例**主动退出**——这不是崩溃，是设计 |
>
> 启动器走 **explorer.exe 代理**（等同用户双击：脱离 job object + 完整桌面环境），已内置就绪等待与状态 JSON。
> 「壳起不来」先看三条：① 用的是不是启动器；② 任务管理器里有没有残留 `Aziya.exe`（有就先杀）；③ `status` 返回什么 JSON。
> **2026-12-14 新增兜底（已实测）**：本仓 exe 路径含非 ASCII 字符（如 `F:\临时\…`）时，explorer 代理拉起**无声失败**（无进程无端口，等满 60s 超时）——这是包作者「start 三分钟起不来」的根因。启动器现已自动处理：检测到非 ASCII 路径直接改拉**装机版**（`%LOCALAPPDATA%\Programs\Aziya\Aziya.exe`，纯英文路径，~10s 就绪，返回 JSON 带 `fallback:"installed-nonascii"`）；纯 ASCII 路径仍优先本仓形态，失败且环境干净时二次兜底。**冷启动实测：80s（旧逻辑白等）→ 10s（快判直达）**。

壳自带 **40 条 `shell_*` 自动化命令**（建图 / 改参 / 连线断线与串联 / 端口查询 / 校验 / 运行 / 存盘 / 启停节点 / 摆应用布局与调面板宽高与标签条 / 重启壳 / 读点界面 / 点界面 / 截主窗 / 查单颗节点 / 只读 Git / 临时控件审核清单 / 壳自审 / 读事件日志 / 作者底座槽位表 / 能力缺口 / 积木目录），HTTP 与 MCP 双协议同源。
其他 Agent **不需要人点界面**，三步把壳变成你的测试台架：

重启节点壳：`POST /api/automation/invoke` 调 `shell_shell_restart`；或命令行执行 `aziya-agent-launch.cmd start`（已运行时 = 顶掉旧实例并重启，会等新实例 `automationReady` 才返回）。Agent 验证节点包时**禁止要求人工重启**。

```text
1. 调起 + 等就绪（未运行则拉起；已运行由单实例裁定顶掉旧实例，`start` 会等新实例 `automationReady` 才返回）：
   <安装根>\node-packages\aziya-agent-launch.cmd start
   （cmd / 双击 / 任何 shell 直接执行都行；别对 .ps1 直接跑——文件关联会把它当文档用记事本打开）
   PowerShell 等价：powershell -ExecutionPolicy Bypass -File <安装根>\node-packages\aziya-agent-launch.ps1 start
   → 就绪 JSON：{ "ok": true, "ready": true, "automationReady": true, "base": "http://127.0.0.1:8201", ... }

2. 驱动（POST /api/automation/invoke，头 Authorization: Bearer mock，body 见下）：
   curl -X POST http://127.0.0.1:8201/api/automation/invoke ^
        -H "Authorization: Bearer mock" -H "Content-Type: application/json" ^
        -d "{\"command\":\"shell_capabilities\",\"args\":{}}"
   也可走 MCP Streamable HTTP：POST http://127.0.0.1:8201/mcp（JSON-RPC：initialize / tools/list / tools/call）
   或直接用启动器：aziya-agent-launch.cmd invoke -Command shell_workflow_list
   带参数：PowerShell 里直接调 .ps1 传 JSON（-Args '{"limit":3}'）；跨 shell / cmd 用 base64（-ArgsB64 eyJsaW1pdCI6Mn0=）
   （⚠ 直接对 .cmd 传 JSON 会被 powershell -File 剥引号 → 解析失败退回空参；base64 通道无损）

3. 跑一次验收（八步，全部走 shell_* 命令，不许人手点）：
   shell_node_catalog → shell_workflow_open → shell_node_add → shell_node_update
   → shell_edge_connect → shell_verify → shell_run → shell_save
   （改动型命令只落在用户当前打开的那页图上；测试请先 shell_workflow_list 选一张测试图，或新建后操作）
```

| 命令 | 作用 |
|---|---|
| `shell_capabilities` | 探自动化版本 / 可用命令 / 当前图；返回里 `shellVersion` = 壳版本，`contractVersion` = 规范契约版本（写包前先核对包内 PACKAGE-CONTRACT.md 副本不落后） |
| `shell_snapshot` | 读当前图全量（节点 / 参数 / 位置 / 边） |
| `shell_workflow_list` / `shell_workflow_open` | 列出 / 打开一张工作流 |
| `shell_node_catalog` | 列节点类型（含端口与 widget schema），`query` 过滤 |
| `shell_node_def` | 查单个节点类型的完整定义（widgets / ports / defaults / layout 声明），写参数与摆应用态之前先查这个 |
| `shell_pkg_info` | 查包与类型清单（每型的 pkg / zone / standalone / deprecated），装机态核对装载结果 |
| `shell_node_add` / `shell_node_update` / `shell_node_remove` | 加点 / 改参数与位置 / 删点 |
| `shell_node_enable` | 启用 / 禁用节点（禁用 = bypass：入边短路到出边，数据与边都不删，重新启用即恢复） |
| `shell_edge_connect` / `shell_edge_disconnect` | 连线（handle 支持完整 `type:名:类型` 或**裸端口名**，多端口必须给）/ 拆线（给 edgeId） |
| `shell_node_ports` | **连线前先查这个**：按 nodeId 或 type 列出每个端口的名称 / 类型 / required / 确切 handle —— 照抄进 shell_edge_connect |
| `shell_edge_chain` | 串联：nodeIds=[A,B,C] 按序 A→B→C 自动连线；端口不唯一时停下并列出两端的全部可用 handle |
| `shell_run` | 跑当前图或指定节点及其祖先 |
| `shell_save` / `shell_undo` / `shell_redo` | 存盘 / 撤销 / 重做 |
| `shell_verify` | 只校验不执行（悬空口 / 重复边 / 环） |
| `shell_batch` | 按序批量执行多条命令（默认首错即停） |
| `shell_app_block_move` | 应用态：把某块板块挪到 left / right / main / bottom 栏 |
| `shell_app_column_resize` | 应用态：调左 / 右 / 中栏宽度（像素，其余列按原比例分摊余宽） |
| `shell_app_panel_resize` | 应用态：**按面板标题（或 id）调面板宽 / 高**（像素；返回实测包围盒 rect；标题模糊命中多个会报错列清单）；语义见下方「应用态宽高调整口径」 |
| `shell_app_layout_reset` | 应用态：恢复出厂默认布局（zone 均衡重建，暂存节点保留），调乱了就用它还原 |
| `shell_app_status_strip` | 应用态：把面板顶部标签条（tab strip）设为 top / bottom / left / right / hidden；给 `panel` 返回单项 `{panel, placement, visible, rect}`，省略 = 全部面板并返回 `results` 数组；hidden 时 `visible:false`、`rect:null`；竖向只留图标不显示文字 |
| `shell_shell_restart` | 重启节点壳：返回 ack 后异步重启，装机档拉启动器顶掉旧实例并等新实例 `automationReady`，源码档 relaunch 自身；入参 `reason?` |
| `shell_git_status` | 只读 Git 状态（`status --porcelain=v1 -b`）：作用域 = `sessionId` 对话绑定的文件夹，返回 `{ cwd, branch, changes:[{path,status}] }`；`cwd` 只准该文件夹内相对子目录，越界 403，未绑定报"当前对话未绑定工作文件夹" |
| `shell_git_log` | 只读 Git 日志：同上会话围栏；返回 `{ cwd, commits:[{hash,subject}] }`；`limit` 缺省 10、上限 50 |
| `shell_widget_temp_list` | 只读：临时控件审核清单（`ctx.registerWidget` 攒下的转正候选）；返回 `{ count, results:[{word,pkg,title,registeredAt}] }`，壳方筛完收编进官方词表 |
| `shell_review_run` | 壳自审：契约版本三处同源 / AGENTS 命令数=真表 / 副本新鲜度 / 包状态总览 / 壳边界抽查；**Agent 改完壳或包代码后必须调用，`ok:false` 禁止交付**；重门禁（typecheck/test）仍走 npm run |
| `shell_logs_recent` | 只读：最近事件日志（`{limit?=50, level?}`）——节点运行错（type:节点）与包契约阻断/装载失败（type:包）**默认自动落这里，无开关**；Agent 查"我的包/节点为什么失败"第一站，不用开 DevTools |
| `shell_ui_screenshot` | 只读：截主窗整屏（PNG dataURL，`{ok,w,h,dataUrl}`）——布局/视觉问题 Agent 自己看，不再找用户要截图 |
| `shell_node_inspect` | 只读：单颗节点调试口（`{nodeId}`）→ `{exists,node{type,widgets,title},status,error,outputs}` —— 右侧属性面板那格报错的 Agent 同源版；配合 `shell_node_add` 返回的 nodeId 用 |
| `shell_slot_slots` | 只读：官方菜单槽位表 + 各包已登记贡献 → `{official,contributions}`；验作者在固定槽位里的声明，不翻源码 |
| `shell_capability_gaps` | 只读：全局能力缺口（带 pkg/状态/申请入口）+ 审核清单 → `{gaps,reviews}`；与契约闸共读同一判据 |
| `shell_block_catalog` | 只读：官方积木目录契约（类型/字段/渲染/落栏）+ 已启用集合 → `{defs,enabled}`；第一批未定时 enabled 为空 |
| `shell_ui_read` | 读壳窗口可见界面：全文 + 可点按钮清单；给 `selector` 则读指定元素（tag/文本/坐标） |
| `shell_ui_click` | 点壳窗口里的可见元素：按 `selector` 或可见 `text` 定位，`index` 选第几个命中；text **精确命中优先**、无精确才子串（2026-12-09 修：避免「节点」误命中「…视图节点」标签） |

### 应用态宽高调整口径（2026-12-09 实测定稿）

调面板宽高的语义以「分栏」为单位，不是以单块面板为单位：

- **width**：把面板所在的**最近一级左右分栏**那一列调到指定像素——同列 / 同 tab 组的面板一起变宽（它们共享列宽，这是 dock 工作区的固有语义，不是 bug）。
- **height**：把面板所在的**最近一级上下分栏**那一行调到指定像素——同行段的其余行按原比例分摊余高。
- 分配基数 = 该分栏自身实际总额（子项尺寸之和），**不是**窗口宽高 ⇒ 嵌套分栏里请求多少就生效多少，不会被按比例缩水。
- 边界报错（按返回的 error 文案处理，不要盲试）：
  - `没有可单独调整的列宽` = 面板独占整行，宽度即整个应用区；此时想改的是整体列宽请用 `shell_app_column_resize`。
  - `外栏占位…请用 shell_app_column_resize` = 目标是左右占位栏，不是内容面板。
  - `高度不可单独调` = 面板独占当前列的整段高度，没有更细的行界。
- 返回值里的 `rect`（x/y/w/h）是**实测包围盒**，断言「调没生效」以它为准，不要以请求参数为准；极窄列（< ~270px）可能被 dockview 的内容最小宽顶回一点，属正常归一化。
- 面板若还收在暂存区，panel_resize 会自动按标题搬回原属栏再调（最多等 10 秒）；调乱布局用 `shell_app_layout_reset` 一键还原。

注意：
- **壳没有网页预览**——它是原生 GUI（独立窗口，任务栏 Aziya 图标）+ 本机 automation API。不要把壳的地址 / CHANGELOG 打进你的内嵌浏览器「预览」，那只会得到白屏；验证一律看启动器与 `/api/automation/invoke` 返回的 JSON
- 端口 8201 只绑**本机回环**，令牌固定 `mock`（本机自动化专用，不是远程面）
- 装载后才有节点：先 `shell_node_catalog` 查得到 type，再 `shell_node_add`（先包后图铁律）
- `shell_app_*` 三条只作用于**应用态工作区**（节点壳的应用视图）；宿主未挂载会返回「应用工作区自动化宿主未挂载」错误，属正常现象不是故障
- `shell_ui_*` 两条直接操作壳窗口的可见元素（与 `shell_app_*` 一样要求壳已起）；先用 `shell_ui_read` 看界面上有什么，再 `shell_ui_click`；点按钮的真实效果以 `shell_ui_read` 复读为凭
- 壳没开（`status` 返回 `ready:false`）就先 `start`；start 会等 automation 桥接上才返回 ok
- 双开裁定（2026-12-09）：**未运行则拉起；已运行时由单实例锁裁定顶掉旧实例** —— 再启动一次 Aziya 会把前一个整退（含 8201 后端），不会并存白屏；`start` 会等新实例 `automationReady` 才返回
- `start` 返回 ok 后窗口还要几秒完成首次绘制——此刻截图可能抓到纯白画面，**那不是故障**；判断壳是否真就绪永远以 `status` / `invoke` 返回的 JSON 为准，别拿「截图白屏」当依据

## 读的顺序（不许跳）

0. 动手前先 `shell_capabilities` 确认命令表；需要重启时直接调 `shell_shell_restart`，禁止要求人工重启。
0.5. **改完壳或包代码必须调 `shell_review_run` 自审**，`ok:false` 逐条修复后复跑直到通过；这是自动审核闸，不许跳过。
1. `PACKAGE-CONTRACT.md` —— 规则本体，硬规则 R1–R10（contract-3）+ 目录形状 + 接口表。判红原因就是它的编号。
2. `README.md` —— 字段表、装载链路、当前能力边界。
3. `aziya.package.schema.json` —— `package.json` 的机器校验（写包时对照）。
4. `registry.json` —— 壳生成的登记表（只读）。`state: "blocked"` 的包看 `blockedBy` 里的原因。

## 一句话规则

**一个包 = 一个目录 = 一组节点 + 至少一张预设工作流 + 全部代码与依赖。目录删掉，壳里什么都不剩。**

## 建包的最快路径

```text
1. 复制 _template/ → 改成你的包名（目录名必须等于 package.json 的 id）
2. 改 package.json：id / name / version / types / workflows
3. 改 index.mjs：register(ctx) 里 ctx.registerNode(...)
4. 改 workflows/example.json：节点全用你自己的 types，page 改成全局唯一的名字
5. 自检：npm run check:package -- <你的包目录>（源码仓库里）；装机态看 registry.json
6. 重启 Aziya → 节点出现在目录、工作流出现在列表
```

`_template/` 不会被当成包扫描（下划线开头），可以留着当参考。

## 分发（把包给别人，2026-12-07 起）

```text
1. npm run pack:package -- <你的包目录>            → 产出 <id>-<version>.azpkg（一个文件）
   （打包前强制过 R1–R7 闸，不合规拒绝产包；排除 .git/.tmp/*.log 等残留）
2. 把 .azpkg 发给对方（任意方式）
3. 对方：节点包面板 →「导入 .azpkg」→ 选文件 → 自动校验落盘 → 面板点启用
   兜底：把 .azpkg 当 zip 解压出的根层文件放进 node-packages\<id>\，重启或点 ⟳
4. 升级：改 version 重打包再导入（面板会提示覆盖，写明升级/降级）；类型名/端口名改动必须升主版本
```

格式细则见本目录 `PACKAGE-CONTRACT.md` §2.1（分发节）。

## 绝对禁止

| 禁止 | 为什么 |
|---|---|
| `import` 包外文件（`../../src/...`、绝对路径、`https://`） | 换台机器就断，壳升级也断 |
| 裸包名但包内没有 `node_modules/<name>` | 壳不会替你装依赖 |
| 自己拼 `~/.aziya` 路径、自己读写 `settings/` | 那是壳的地盘，包只能写 `package-data/<id>/` |
| 一个包只交节点、不交工作流 | 用户打开看不到任何东西，直接判红 |
| 工作流里用别的包的节点 | 删包后那张图会留悬空节点，判红 |
| 把 `.bak` / `.tmp` / `~` 残留留在包里 | 安装版不是工作区，判红 |
| 改壳源码、往 `resources/` 或 `src/` 抄东西 | 包必须完全独立，删包要能删干净 |

## 后端连接（六条，少一条就“连不上”）

- 只用 `context.fetchJson`，禁全局 `fetch` / `http` / `https` / `axios` / `node-fetch`
- URL 必须绝对 `http://` 或 `https://`
- 服务端必须返回 JSON
- 联网必须在 `manifest.permissions` 登记 `network.fetch`
- 执行器要捕获连接错误，不许吞掉、不许挂起
- 长请求要传 `context.signal`

完整规则与后果见 `PACKAGE-CONTRACT.md` §10。

## 端口设计（Houdini 口径）

- 端口只装数据流，配置走 `widgets`
- 普通节点 `inputs + outputs` 不要超过 8 个；超过就在 `check:package` 里判红
- 同族端口很多时，考虑复合节点（`subgraph`）或端口组
- 复杂流水线不要塞进一颗大节点，拆成复合节点

完整规则见 `PACKAGE-CONTRACT.md` §11。

## 闸在哪（别指望绕过）

同一份判定跑在四处：启动扫描、后端执行器装载、渲染层装载、`npm run check:package`。
任何一处不过 ⇒ 节点不注册、执行器不加载、工作流不物化、登记表记 `blocked`。
判定实现只有一份（`src/shell-package-contract.ts`），文档与代码同一个 `contract-N` 版本号。

## 需要壳目前没给的能力

不要自己绕。在 `package.json` 的 `permissions` 里登记你需要的（例如 `workspace.read`、`network.fetch`），
并在交付说明里写清用途 —— 由壳补接口，而不是包自己开洞。
