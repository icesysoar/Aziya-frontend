# AGENTS.md — 给操作这个目录的 Agent / 程序员

你正站在 **Aziya 应用壳的二次开发入口**。这个目录里的每个子目录都是一只**节点包**。
壳每次启动会扫描这里、校验每个包、装载通过的包。**不符合规则的包不会被装载，也不会给任何提示之外的例外。**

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
