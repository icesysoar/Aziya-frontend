# 四条 Agent 基线差异矩阵（M1 · T2）

- 证据采集：2026-12-22，commit `24be7b4`（T1 后）
- 取证来源：`docs/agent-baselines/*`、`~/.aziya/workflows/evox.json`（只读）、安装目录 `node-packages/*`
- 本文件只做比对，不做抽象、不改代码。
- 每条结论后括号为可回查字段：`文件 :: JSON 路径` 或 `文件:行号`。

## 1. 总矩阵（五列）

| 基线 | 节点类型 | 状态 | 权限 | 执行方式 | 循环结构 |
|---|---|---|---|---|---|
| **DSH** | 5 个 `dsh.*`（start/engine/chat/input/sessions），**无声明包** → 无定义/执行器（`inventory.json :: baselines.dsh.primary.nodes[].type`；`node-packages/` 与安装目录均无 `dsh-workflow`） | 全 `idle`、`progress:null`、`collapsed:false`；`uiState={mode:"edit",subState:"node"}`；`layoutRev:null`、`stashed:[]`、`version:5`（`dsh/dsh-workflow.json :: nodes[].data.*, uiState, layoutRev, version`） | **缺失**：无包可查 `permissions`（`inventory.json :: baselines.dsh.permissions = null`） | 无 `form` 字段（5 个 `nodes[].data.form` 均 undefined）；节点 `widgetValues` 带 `base`/`signing_secret` 配置；**无 execute/server**，引擎不可装载 → 图不可运行（`inventory.json :: baselines.dsh.runnable`） | 无任何循环参数；图 2 边为纯 DAG（`dsh/dsh-workflow.json :: edges[].sourceHandle/targetHandle`，`e_sess_dialog`/`e_sess_input`）；`widgetValues` 仅交互态（`tab`/`start_view`/`max_messages`/`group_by`/`sort_by`） |
| **TRAE** | 10 个 `trae.*`（tasks/explorer/git/editor/chat/context/review/engine/terminal/docs），安装包声明齐全（`trae-workflow/package.json :: types[10]`）；**仓内无源码**（`inventory.json :: baselines.trae.package.repoPresent=false, installedPresent=true`） | 全 `idle`、`progress:null`、`collapsed:false`；`uiState={mode:"use",subState:null}`；`layoutRev:null`、`stashed:[]`、`version:13`（用户保存版）／安装预设 `version:1`（`trae/trae-solo.json :: nodes[].data.*, uiState`；`inventory.json :: trae.presetDiff`） | `["network.fetch","workspace.read"]`（`trae-workflow/package.json :: permissions`；`inventory.json :: baselines.trae.permissions`） | 仅 `n_docs` 有 `data.form:"app"`，其余 9 节点 `form` 缺省（`trae/trae-solo.json :: nodes[].data.form`）；包 `server.mjs` 为 10 类型只读执行器（读包私有 store，不重复触发模型/写文件/命令；`trae-workflow/server.mjs:1-8,58-100`）；对话/工具操作为**前端面板经壳工具接口**执行（`server.mjs:3-4`）；面板内工具循环见循环列（`index.mjs:1363,1923,2052`） | **有局部循环参数**：`n_engine.widgetValues={mode:"workspace", approval:"auto", maxTurns:20, approvalRules:""}`（`trae/trae-solo.json :: nodes[id=n_engine].data.widgetValues`）；前端引擎按 `maxTurns` 判工具循环上限/续跑询问（`trae-workflow/index.mjs:1363,1923-1931,2052`）；图本身 10 边为 DAG，无回边（`trae/trae-solo.json :: edges`）；未接 `LoopProxyAction` |
| **WorkBuddy** | 4 个 `wb.*`（conversation-list/input-box/conversation-content/side-panel），仓内+安装包声明齐全（`node-packages/workbuddy-workflow/package.json :: types[4]`；`registry.json` state=active） | 全 `idle`、`progress:null`、`collapsed:false`、`form:"app"`；仓内预设 `uiState={}`、`stashed:false`、`version:1`、`layoutRev:1`（`workbuddy/workbuddy.json :: nodes[].data.*, uiState, stashed`）；用户保存版 v7 为 `uiState={mode:"edit",subState:"node"}`、`stashed:[]`（`workbuddy/workbuddy-user-v7.json :: uiState, stashed`） | `[]`（`workbuddy-workflow/package.json :: permissions`；`inventory.json :: baselines.workbuddy.permissions`） | 4 个 `execute`（读壳 store：`execute=()=>...`，`node-packages/workbuddy-workflow/index.mjs`；`index.mjs` 无 `server.mjs`、`package.json` 无 `server`）；无上游 MESSAGE 触发/工具循环 | **无循环参数**：4 节点 `widgetValues` 仅 `title/search/empty_text/placeholder/send_label`（`workbuddy/workbuddy.json :: nodes[].data.widgetValues`）；4 边 DAG（`edges[4]`）；无 `maxTurns`/`approval` |
| **EvoX** | 5 个 `evox.*`（shell/chat/work/composer/engine），安装包声明齐全（`evox-workflow/package.json :: types[5]`）；**仓内无源码**（`inventory.json :: baselines.evox.package.repoPresent=false, installedPresent=true`）；用户 WIP `evox.json` 只读不进仓 | 全 `idle`、`progress:null`、`collapsed:false`、`form:"app"`；`uiState={}`、`stashed:false`、`version:2`、`layoutRev:1`（`~/.aziya/workflows/evox.json :: nodes[].data.*, uiState, stashed, layoutRev`） | `[]`（`evox-workflow/package.json :: permissions`）；**旁证缺口**：`server.mjs` 直接 `fs.readdirSync/readFileSync/statSync/openSync` 读 `~/.evox/agent`（`evox-workflow/server.mjs:21,28,38,57,90`），未登记任何权限 | 5 个 `execute`（`evox-workflow/index.mjs`）；包带 `server.mjs`（20KB）直读 EvoX 本地数据 `~/.evox/agent/sessions`（`server.mjs:7-9,132-151`）；`package.json :: server` 存在 | 无循环参数：`ev_work_1.widgetValues={title,mode:"code"}`、`ev_composer_1={placeholder}`（`evox.json :: nodes[].data.widgetValues`）；4 边 DAG（`edges[4]`）；无 `maxTurns`/`approval`；未接 `LoopProxyAction` |

## 2. 逐列共性 / 差异要点（结论均指向字段）

1. **节点状态全部同形**：四条基线所有节点 `status="idle"`、`progress=null`、`collapsed=false`（`nodes[].data.*`），说明快照都停在未运行态；状态字段本身无差异，差异只在 `form` 与 `widgetValues` 形状。
2. **状态/板块元数据有两种代际**：
   - 新代（DSH、TRAE 用户版）：`appLayout` 为 dockview `object`（含 `grid.root`、`panels`、`__aziyaZones`、`__aziyaLayoutVersion:6`），`layoutRev:null`、`stashed:[]`、`uiState` 有 `mode/subState`、带 `savedAt`。
   - 旧代（WorkBuddy 仓内预设、EvoX）：`appLayout:"app"`（scalar）、`layoutRev:1`、`stashed:false`、`uiState:{}`、无 `savedAt`。
   - 对应字段：`*.json :: appLayout, layoutRev, stashed, uiState, savedAt`；WorkBuddy 用户保存版已升级为新代（`workbuddy-user-v7.json :: appLayout` 为 object，`version:7`）。
3. **TRAE 同一张图两版本不一致**（用户保存 v13 vs 安装预设 v1）：节点 id/边/板块一致（`presetDiff.sameNodeIds/sameEdges/sameZones = true`）；7 个节点 `widgetValues` 不同（`presetDiff.widgetDiffs`）：用户版新增端口同名键（`CWD/PATH/CONTENT/SESSION/MESSAGE/CONTEXTS/COMMAND`），`fallbackCwd/fallbackPath` 改名为 `cwd/path`。这属于「端口名混入 widgetValues」的形状差异，T8 对照前必须固定采用哪一版。
4. **权限只有 TRAE 声明了非空集**：`network.fetch` + `workspace.read`（`trae-workflow/package.json :: permissions`）；WorkBuddy/EvoX `[]`；DSH 缺失。EvoX `server.mjs` 直接 fs 访问与 `permissions:[]` 不一致（见上表旁证），属既有包现状，本票只记录不改。
5. **执行方式分三档**：
   - 前端 `execute` 读 store：WorkBuddy（4 个）、EvoX（5 个）；
   - 后端 `server.mjs` 只读补齐/直读本机数据：TRAE（10 类型只读执行器，`server.mjs:58+`）、EvoX（`server.mjs:132+` 直读会话）；
   - 无包：DSH。
   全部四条均**不是**「图执行引擎驱动 Agent 决策循环」：`src/core-execution-engine.ts` 对 `agent-loop` 的命中仅 1 行注释（`:488`），无 `LoopProxyAction` 引用；`LoopProxyAction` 定义只在聊天壳契约 `src/core-loop-proxy-contract.ts:22-46`。
6. **循环结构只有 TRAE 引擎节点有声明**：`n_engine.widgetValues.maxTurns=20`、`approval="auto"`、`approvalRules=""`、`mode="workspace"`（`trae-solo.json :: nodes[id=n_engine].data.widgetValues`）；其循环实现是面板内前端工具循环（`trae-workflow/index.mjs:1363 shouldAskContinue, 1923, 2052 达到上限抛错`），与 `LoopProxyAction`（turn_start/stop_check/goal_tick 等）无关。其余三条无任何循环参数、图也无回边（四条 `edges` 均 DAG，`probe.out` 逐图 `cycle:null`）。
7. **边/端口形状统一**：四条边均为 `{id, source, target, sourceHandle, targetHandle}`，handle 统一 `type:<NAME>:<TYPE>`（如 `type:SESSION:JSON`）；数据流均为单向 DAG。端口声明口从包 `index.mjs` 提取（`inventory.json :: baselines.*.primary.nodes[].declaredInputs/declaredOutputs`，DSH 为 `null` 缺定义）。

## 3. 未取证项（如实标注）

- **四条基线真机渲染/运行读数未采集**：本票只做静态 JSON 与包源码比对，未启动隔离副本、未接 8201。
- **DSH 节点定义/执行端口**：无包，`declaredInputs/declaredOutputs=null`，只能从已连线 handle 推断端口名（`n_sidebar` 出 `SESSIONS`，`n_dialog`/`n_input` 入 `SESSION`）。
- **TRAE/EvoX 仓内源码**：仓内不存在，执行方式结论基于安装目录 `%LOCALAPPDATA%/Programs/Aziya/node-packages/` 的 `index.mjs`/`server.mjs`（只读），非仓内版本控制内容。
- **权限实际生效面**：未核验壳对 `workspace.read`/`network.fetch` 的真实拦截（本票范围外）。
