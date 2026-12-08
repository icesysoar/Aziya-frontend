# AGENTS.md — 给操作这个目录的 Agent / 程序员

你正站在 **Aziya 应用壳的二次开发入口**。这个目录里的每个子目录都是一只**节点包**。
壳每次启动会扫描这里、校验每个包、装载通过的包。**不符合规则的包不会被装载，也不会给任何提示之外的例外。**

## 自动化调起与驱动（别的 Agent 在这里开始）

壳自带 **20 条 `shell_*` 自动化命令**（建图 / 改参 / 连线 / 校验 / 运行 / 存盘 / 启停节点 / 摆应用布局），HTTP 与 MCP 双协议同源。
其他 Agent **不需要人点界面**，三步把壳变成你的测试台架：

```text
1. 调起 + 等就绪（未在跑才拉起，已在跑直接返回状态）：
   powershell -ExecutionPolicy Bypass -File <安装根>\node-packages\aziya-agent-launch.ps1 start
   → 就绪 JSON：{ "ok": true, "ready": true, "automationReady": true, "base": "http://127.0.0.1:8201", ... }

2. 驱动（POST /api/automation/invoke，头 Authorization: Bearer mock，body 见下）：
   curl -X POST http://127.0.0.1:8201/api/automation/invoke ^
        -H "Authorization: Bearer mock" -H "Content-Type: application/json" ^
        -d "{\"command\":\"shell_capabilities\",\"args\":{}}"
   也可走 MCP Streamable HTTP：POST http://127.0.0.1:8201/mcp（JSON-RPC：initialize / tools/list / tools/call）
   或直接用启动器：powershell -File aziya-agent-launch.ps1 invoke -Command shell_workflow_list

3. 跑一次验收（八步，全部走 shell_* 命令，不许人手点）：
   shell_node_catalog → shell_workflow_open → shell_node_add → shell_node_update
   → shell_edge_connect → shell_verify → shell_run → shell_save
   （改动型命令只落在用户当前打开的那页图上；测试请先 shell_workflow_list 选一张测试图，或新建后操作）
```

| 命令 | 作用 |
|---|---|
| `shell_capabilities` | 探自动化版本 / 可用命令 / 当前图 |
| `shell_snapshot` | 读当前图全量（节点 / 参数 / 位置 / 边） |
| `shell_workflow_list` / `shell_workflow_open` | 列出 / 打开一张工作流 |
| `shell_node_catalog` | 列节点类型（含端口与 widget schema），`query` 过滤 |
| `shell_node_add` / `shell_node_update` / `shell_node_remove` | 加点 / 改参数与位置 / 删点 |
| `shell_node_enable` | 启用 / 禁用节点（禁用 = bypass：入边短路到出边，数据与边都不删，重新启用即恢复） |
| `shell_edge_connect` / `shell_edge_disconnect` | 连线（多端口必须给 handle）/ 拆线 |
| `shell_run` | 跑当前图或指定节点及其祖先 |
| `shell_save` / `shell_undo` / `shell_redo` | 存盘 / 撤销 / 重做 |
| `shell_verify` | 只校验不执行（悬空口 / 重复边 / 环） |
| `shell_batch` | 按序批量执行多条命令（默认首错即停） |
| `shell_app_block_move` | 应用态：把某块板块挪到 left / right / main / bottom 栏 |
| `shell_app_column_resize` | 应用态：调左 / 右 / 中栏宽度（像素，其余列按比例分摊余宽） |
| `shell_app_layout_reset` | 应用态：恢复出厂默认三栏布局（暂存区回到未初始化） |

注意：
- **壳没有网页预览**——它是原生 GUI（独立窗口，任务栏 Aziya 图标）+ 本机 automation API。不要把壳的地址 / CHANGELOG 打进你的内嵌浏览器「预览」，那只会得到白屏；验证一律看启动器与 `/api/automation/invoke` 返回的 JSON
- 端口 8201 只绑**本机回环**，令牌固定 `mock`（本机自动化专用，不是远程面）
- 装载后才有节点：先 `shell_node_catalog` 查得到 type，再 `shell_node_add`（先包后图铁律）
- `shell_app_*` 三条只作用于**应用态工作区**（节点壳的应用视图）；宿主未挂载会返回「应用工作区自动化宿主未挂载」错误，属正常现象不是故障
- 壳没开（`status` 返回 `ready:false`）就先 `start`；start 会等 automation 桥接上才返回 ok
- `start` 返回 ok 后窗口还要几秒完成首次绘制——此刻截图可能抓到纯白画面，**那不是故障**；判断壳是否真就绪永远以 `status` / `invoke` 返回的 JSON 为准，别拿「截图白屏」当依据

## 读的顺序（不许跳）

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
