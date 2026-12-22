# Agent 基线清单（M1 · T1）

生成时间：2026-12-22T11:03:32.155Z · commit `53ba1a5`

只读约定：本目录内 JSON 为采集副本，任何人改基线须先改来源文件并重新采集；`evox` 按任务书 §5.3 不进仓。

| 基线 | 原件来源 | 仓内副本 | 节点数 | 边数 | 板块/layout | 权限（声明包 manifest.permissions） | 可装载/可运行 |
|---|---|---|---|---|---|---|---|
| DSH | C:/Users/Soara/.aziya/workflows/dsh-workflow.json → docs/agent-baselines/dsh/dsh-workflow.json | 5 | 2 | object（5 面板，zones={"panel:n_sidebar":"left","panel:n_engine":"left","panel:n_dialog":"center","panel:n_start":"right","panel:n_input":"center"}） | 缺失（无声明包） | false：仓内与安装目录均无 dsh-workflow 包（5 个 dsh.* 类型无定义/执行器），节点被隐形表滤掉，整图不可装载运行。 |
| TRAE | C:/Users/Soara/.aziya/workflows/trae-solo.json → docs/agent-baselines/trae/trae-solo.json | 10 | 10 | object（10 面板，zones={"panel:n_engine":"right","panel:n_context":"right","panel:n_chat":"right","panel:n_git":"left","panel:n_editor":"center","panel:n_explorer":"left","panel:n_tasks":"left","panel:n_review":"right","panel:n_terminal":"right","panel:n_docs":"right"}） | ["network.fetch","workspace.read"] | installed-only：装机器 registry state=active、10 类型有定义（index.mjs/server.mjs 含 server 执行）；但仓内无 trae-workflow 目录（仅安装态存在），源码未入仓，且非接入图执行引擎的决策循环。 |
| WORKBUDDY | E:/WorkBuddy/Aziya_node/Aziya_frontend/node-packages/workbuddy-workflow/workflows/workbuddy.json → docs/agent-baselines/workbuddy/workbuddy.json<br>C:/Users/Soara/.aziya/workflows/workbuddy.json → docs/agent-baselines/workbuddy/workbuddy-user-v7.json | 4 | 4 | scalar "app" | [] | partial：装机器 registry state=active、4 类型均有定义与 execute（wb.* 读壳 store 数据）；但无决策循环/未接图执行 Agent 循环，属界面复刻。仓内 registry 亦 active（被 docs/aziya-baseline-manifest.json 标为用户 WIP 不取样）。 |
| EVOX | C:/Users/Soara/.aziya/workflows/evox.json（不进仓，仅 sha256） | 5 | 4 | scalar "app" | [] | installed-only：装机器 registry state=active、5 类型有定义且带 server.mjs；仓内无 evox-workflow 目录，用户 WIP 原件不进仓，非决策循环。 |

## 缺项

- **dsh**：package dsh-workflow（5 个 dsh.* 节点定义/执行器/权限清单）（核验：node-packages/ 与安装目录 node-packages/ 均不存在）
- **trae**：package trae-workflow 源码入仓（仓内缺，仅安装目录存在）（核验：node-packages/trae-workflow 不存在）
- **evox**：package evox-workflow 源码入仓（仓内缺，仅安装目录存在；用户 WIP 原件只读不进仓）（核验：node-packages/evox-workflow 不存在）

## 文件校验（sha256）

- dsh / user-saved-redacted：`C:/Users/Soara/.aziya/workflows/dsh-workflow.json` 原件 6258B sha256=ff0e257fb1e72eb0430ecb1558ee084ebb0454d1036e45fdd57677cfbed34d64；仓内副本 `docs/agent-baselines/dsh/dsh-workflow.json` sha256=14c6cb5b039d115f2b132b528516f33d7581af14829c266ee540a9e1c285bfaf；脱敏字段：nodes[0].data.widgetValues.signing_secret, nodes[1].data.widgetValues.signing_secret, nodes[2].data.widgetValues.signing_secret, nodes[3].data.widgetValues.signing_secret, nodes[4].data.widgetValues.signing_secret
- trae / user-saved：`C:/Users/Soara/.aziya/workflows/trae-solo.json` 原件 9257B sha256=c55b514ba917035973496de8181b19c2931493e9846ecaa58c72a533bf8be637；仓内副本 `docs/agent-baselines/trae/trae-solo.json` sha256=c55b514ba917035973496de8181b19c2931493e9846ecaa58c72a533bf8be637
- workbuddy / package-preset：`E:/WorkBuddy/Aziya_node/Aziya_frontend/node-packages/workbuddy-workflow/workflows/workbuddy.json` 原件 2317B sha256=50351e9eadced9822589ec0c91d7faeb91032f35d00863fdccf7104da1a2684a；仓内副本 `docs/agent-baselines/workbuddy/workbuddy.json` sha256=50351e9eadced9822589ec0c91d7faeb91032f35d00863fdccf7104da1a2684a
- workbuddy / user-saved：`C:/Users/Soara/.aziya/workflows/workbuddy.json` 原件 5674B sha256=3c19394e69a0e0c0201e5ffd65b56401348092320714d86a9f97837975db2b60；仓内副本 `docs/agent-baselines/workbuddy/workbuddy-user-v7.json` sha256=3c19394e69a0e0c0201e5ffd65b56401348092320714d86a9f97837975db2b60
- evox / user-wip-reference-only：`C:/Users/Soara/.aziya/workflows/evox.json` 原件 2517B sha256=ec5f7daf41c4439d0796001f30dfcbf055f38084be78fd138b9fa087deb9997d

## 节点明细（每项均可指回 workflow JSON 字段）

### DSH · DSH 工作流（page=dsh-workflow, version=5, appLayout=object, layoutRev=null）

| node id | type | 标题 | 节点定义 inputs（声明口） | 节点定义 outputs（声明口） | 已连线 handles | widgets |
|---|---|---|---|---|---|---|
| n_start | dsh.start | DSH 开始页 | 缺定义 | 缺定义 | — | tab, base, signing_secret |
| n_engine | dsh.engine | DSH 引擎 | 缺定义 | 缺定义 | — | base, signing_secret |
| n_dialog | dsh.chat | DSH 对话面板 | 缺定义 | 缺定义 | in:type:SESSION:STRING | start_view, max_messages, base, signing_secret |
| n_input | dsh.input | DSH 输入区 | 缺定义 | 缺定义 | in:type:SESSION:STRING | placeholder, base, signing_secret |
| n_sidebar | dsh.sessions | DSH 会话导航 | 缺定义 | 缺定义 | out:type:SESSIONS:JSON ; out:type:SESSIONS:JSON | group_by, sort_by, base, signing_secret |

权限：缺失（无声明包） · 可运行：false — 仓内与安装目录均无 dsh-workflow 包（5 个 dsh.* 类型无定义/执行器），节点被隐形表滤掉，整图不可装载运行。

### TRAE · Trae 工作台（page=trae-solo, version=13, appLayout=object, layoutRev=null）

| node id | type | 标题 | 节点定义 inputs（声明口） | 节点定义 outputs（声明口） | 已连线 handles | widgets |
|---|---|---|---|---|---|---|
| n_tasks | trae.tasks | Trae 任务 | — | SESSION, CWD | out:type:SESSION:JSON ; out:type:SESSION:JSON ; out:type:SESSION:JSON ; out:type:CWD:STRING | panel_title |
| n_explorer | trae.explorer | 资源管理器 | CWD | FILES, SELECTED, CWD | out:type:SELECTED:STRING ; out:type:CWD:STRING ; out:type:CWD:STRING ; out:type:CWD:STRING ; in:type:CWD:STRING | panel_title, cwd, filter, CWD |
| n_git | trae.git | 源代码管理 | CWD | STATUS, BRANCH, LOG, CWD | in:type:CWD:STRING | panel_title, cwd, mode, CWD |
| n_editor | trae.editor | 代码编辑器 | PATH, CONTENT, CWD | FILE, CONTENT | in:type:PATH:STRING ; in:type:CWD:STRING | panel_title, cwd, path, readOnly, PATH, CONTENT, CWD |
| n_chat | trae.chat | TRAE 对话 | SESSION | MESSAGES | in:type:SESSION:JSON | panel_title, SESSION |
| n_context | trae.context | Trae 上下文 | — | CONTEXTS | out:type:CONTEXTS:JSON | panel_title |
| n_review | trae.review | 执行与改动 | SESSION | CHANGES | in:type:SESSION:JSON | panel_title, SESSION |
| n_engine | trae.engine | Trae Agent 引擎 | MESSAGE, SESSION, CONTEXTS | RESPONSE, MESSAGES | out:type:RESPONSE:STRING ; in:type:SESSION:JSON ; in:type:CONTEXTS:JSON | panel_title, mode, approval, maxTurns, MESSAGE, SESSION, CONTEXTS, approvalRules |
| n_terminal | trae.terminal | 终端 | COMMAND, CWD | OUTPUT, CWD | in:type:CWD:STRING | panel_title, cwd, mode, COMMAND, CWD |
| n_docs | trae.docs | Trae 文档 | DOC | DOC, PATH | in:type:DOC:STRING | panel_title, docsDir |

权限：["network.fetch","workspace.read"] · 可运行：installed-only — 装机器 registry state=active、10 类型有定义（index.mjs/server.mjs 含 server 执行）；但仓内无 trae-workflow 目录（仅安装态存在），源码未入仓，且非接入图执行引擎的决策循环。
安装包预设对照：`C:/Users/Soara/AppData/Local/Programs/Aziya/node-packages/trae-workflow/workflows/trae-solo.json`（与用户保存版一致=false）
预设差异：user v13 vs installed v1，同节点=true，同边=true，同板块=true；widget 差异节点 7 个（n_explorer[仅用户:cwd/CWD 仅预设:fallbackCwd]，n_git[仅用户:cwd/mode/CWD 仅预设:fallbackCwd]，n_editor[仅用户:cwd/path/PATH/CONTENT/CWD 仅预设:fallbackCwd/fallbackPath]，n_chat[仅用户:SESSION 仅预设:]，n_review[仅用户:SESSION 仅预设:]，n_engine[仅用户:MESSAGE/SESSION/CONTEXTS/approvalRules 仅预设:]，n_terminal[仅用户:cwd/COMMAND/CWD 仅预设:fallbackCwd]）

### WORKBUDDY · WorkBuddy 四板块（page=workbuddy, version=1, appLayout=scalar, layoutRev=1）

| node id | type | 标题 | 节点定义 inputs（声明口） | 节点定义 outputs（声明口） | 已连线 handles | widgets |
|---|---|---|---|---|---|---|
| wb_list_1 | wb.conversation-list | 对话列表 | — | activeSession, STREAM | out:type:activeSession:JSON | title, search |
| wb_input_1 | wb.input-box | 输入框 | — | MESSAGE | out:type:MESSAGE:STRING | — |
| wb_content_1 | wb.conversation-content | 对话内容 | SESSION(required), MESSAGE(required) | SESSION, STREAM | out:type:SESSION:JSON ; out:type:STREAM:DATA ; in:type:SESSION:JSON ; in:type:MESSAGE:STRING | empty_text, placeholder, send_label |
| wb_side_1 | wb.side-panel | 右侧栏 | SESSION(required), STREAM(required) | SUMMARY | in:type:SESSION:JSON ; in:type:STREAM:DATA | title |

权限：[] · 可运行：partial — 装机器 registry state=active、4 类型均有定义与 execute（wb.* 读壳 store 数据）；但无决策循环/未接图执行 Agent 循环，属界面复刻。仓内 registry 亦 active（被 docs/aziya-baseline-manifest.json 标为用户 WIP 不取样）。
安装包预设对照：与仓内 `node-packages/workbuddy-workflow/workflows/workbuddy.json` 及 `data/workflows/workbuddy.json` 字节一致（cmp SAME）。

### EVOX · EvoX 应用壳（page=evox, version=2, appLayout=scalar, layoutRev=1）

| node id | type | 标题 | 节点定义 inputs（声明口） | 节点定义 outputs（声明口） | 已连线 handles | widgets |
|---|---|---|---|---|---|---|
| ev_shell_1 | evox.shell | 板块壳 | — | ACTIVE, MODAL | out:type:ACTIVE:STRING ; out:type:MODAL:STRING ; out:type:ACTIVE:STRING | title |
| ev_chat_1 | evox.chat | 会话 | — | SESSION, MESSAGES, SESSIONS | in:type:ACTIVE:STRING ; in:type:MESSAGE:STRING | title, session |
| ev_work_1 | evox.work | 工作区 | MODAL, ACTIVE | ROWS, MODE | in:type:MODAL:STRING ; in:type:ACTIVE:STRING | title, mode |
| ev_composer_1 | evox.composer | 输入区 | activeSession | MESSAGE | out:type:MESSAGE:STRING | placeholder |
| ev_engine_1 | evox.engine | 引擎 | — | FACTS | — | — |

权限：[] · 可运行：installed-only — 装机器 registry state=active、5 类型有定义且带 server.mjs；仓内无 evox-workflow 目录，用户 WIP 原件不进仓，非决策循环。
安装包预设对照：`C:/Users/Soara/AppData/Local/Programs/Aziya/node-packages/evox-workflow/workflows/evox.json`（与用户 WIP 一致=true）

## 注意事项

- evox.json 按任务书 §5.3 只读不进仓，仅记录路径与 sha256；dsh 原件中的 signing_secret 已脱敏（redactedFields 明列字段路径）。
- 四条基线均无接入图执行引擎的 Agent 决策循环（LoopProxyAction/agent-loop 只服务聊天壳），因此都不属于「可运行 Agent」。
- TRAE 用户保存版与安装包预设存在版本差（见 inventory.trae.presetDiff）：用户版新版 widgetValues 含端口同名键、fallbackCwd/fallbackPath 改名 cwd/path；节点/边/板块一致。
