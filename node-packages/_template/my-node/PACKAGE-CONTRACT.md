# Aziya 节点包契约（PACKAGE-CONTRACT）

> 这份文件是**规则本体**，不是建议。壳在每次启动时按它判定每一个包；不合规的包不会装载、节点不会出现在目录、工作流不会出现、后端执行器不会注册。
>
> 现场只有两件事可做：① 把包做成本文件描述的形状；② 把它放进 `<安装目录>\node-packages\<id>\`。除此之外不需要改壳的任何东西。
> 契约版本：`contract-2`（`specVersion` 仍为 `2`，本文件是 v2 之上追加的硬约束）
>
> **从 contract-2 起，每个包必须自带本文件的一份副本**（见 R7）—— 包离开壳也能自解释，接手的人不必去猜规则在哪。

---

## 0. 一句话

**一个节点包 = 一个目录 = 一组节点 + 至少一张预设工作流 + 它自己的全部代码与依赖 + 一份规则副本。目录删掉，壳里不留任何东西。**

---

## 1. 七条硬规则

### R1 必带预设工作流，且工作流里的节点全部来自本包

每个包必须交付至少一张可直接打开的工作流，工作流里用到的每一个 `type` 都必须在本包 `manifest.types` 内声明。

- 位置固定：`workflows/*.json`
- 必须在 `manifest.workflows` 里逐个列出，不能靠"壳自己去找"
- 工作流文档里的 `nodes[].type` ⊆ `manifest.types`；引用了别的包的节点 = 不合规（那会让这个包不能独立删除）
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

**反例**：`import { registerNode } from '../../src/core-registry.ts'` —— 壳一升版就断。判红。

### R3 绑定设置与引用走壳开放的接口，落点在壳分给你的私有区

包要存状态、读配置、拿资源，只能走下面这套接口。**不允许自己拼路径、自己找 `~/.aziya`、自己读写 `settings/`。**

| 用途 | 前端（`ctx`） | 后端（`context`） |
|---|---|---|
| 包内静态文件 | `ctx.assetUrl('assets/x.svg')` | `context.readPackageFile('assets/x.json')` |
| 包私有持久化 | —— | `context.store.read(key)` / `.write(key, value)` |
| 节点定义 | `ctx.registerNode(def)` | —— |
| 渲染原语 | `ctx.h` / `ctx.defineComponent` | —— |
| 日志 | `ctx.log.info/warn/error` | `context.log.*` |
| 网络（需登记 `network.fetch`） | —— | `context.fetchJson(url)` |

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

包根必须有 `PACKAGE-CONTRACT.md`，且首屏那行版本号与壳当前契约一致（现在是 `contract-2`）。

- 位置固定：`<包目录>/PACKAGE-CONTRACT.md`
- 内容：本文件的完整副本，不许删节、不许只留链接
- 来源：从 `<安装目录>\node-packages\PACKAGE-CONTRACT.md` 复制；`npm run deploy` 与模板包都会自动带上
- 版本落后（`contract-1` 的副本放进 `contract-2` 的壳）⇒ 判红 —— 说明这只包是按旧规则写的，先对齐再装载

**为什么**：包可能被单独拷走、被另一个团队接手、被 Agent 读。规则跟着包走，接手的人第一眼就能看见约束，
而不是"先跑一次、被闸拦下、再回来问规则在哪"。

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
  "permissions": ["workspace.read", "network.fetch"]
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

红的话逐条修，不要绕过。判定项就是第 1 节的 R1–R7 加第 2、3 节的形状约束。

缺 `PACKAGE-CONTRACT.md` 副本时，把包根的这份文件复制进去即可（`npm run deploy` 会自动做）。

最后一步永远是**删目录验证**：把包目录移到别处 → 重启 → 节点、工作流、面板条目全消失；移回来 → 全恢复。做不到就别交付。
