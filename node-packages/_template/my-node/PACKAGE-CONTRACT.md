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
| 临时参数控件 | `ctx.registerWidget(word, component, meta)` | —— |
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

节点图标（瓦片、节点库、页签、暂存区、属性栏芯片共用同一枚）由壳的图标目录
`src/node-icon-catalog.ts` 提供。包在 `registerNode({ icon: '<key>' })` /
能力包 `canvas.icon: '<key>'` 里**只能填目录里已有的 key**：

```text
blueprint box calendar chart chat check code cpu data database edit filter gauge
globe graph image imageSave layout list log param puzzle python refresh send
sparkles swap table text user wallet warn
```

- **兜底统一**（2026-11-29 用户令「图标必须统一」）：key 认不出时，**所有屏面
  （瓦片/节点库/全部节点/页签/暂存区/页壳页眉）画同一枚兜底 `data` + 启动日志
  点名** —— 不再出现「库面一枚、画布另一枚/不画」的两副面孔。
- 页壳页眉（浮窗/应用面板）也挂同一枚图标：一颗节点在任何屏面都是同一个样子。

- 不填 → 壳按类型名推断（关键词启发式 + 显式映射），大多数情况不用填。
- 填了目录里没有的 key → **不画** + 启动日志点名（`图标未登记，不画：<key>`），
  不会伪装成别的图标。
- 想要新字形：向壳的目录提（改 `node-icon-catalog.ts` 一处，全屏五处消费点一起变），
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
- **contract-2 边界不变**：包仍不得打包 Vue、引用壳源码/`resources/app.asar`/包外文件；组件只能使用 `ctx.h` / `ctx.defineComponent` 与包内代码。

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

---

## 10. 后端连接标准（防止“做完连不上”）

后端执行器（`server.mjs` 的 `executors`）只负责“拿到输入、算完、返回输出”。它不是服务器，不是进程，也不是常驻服务。所有外部通信都必须走 `context.fetchJson`，并满足下面六条：

| # | 规则 | 违反后果 |
|---|---|---|
| B1 | 只用 `context.fetchJson(url, options)`；禁全局 `fetch` / `http` / `https` / `axios` / `node-fetch` | 执行器加载失败或运行期不可控 |
| B2 | `url` 必须是绝对 `http://` 或 `https://` 地址；禁相对路径、`file://`、内网裸 IP 假设 | `fetchJson` 抛错，节点“连不上” |
| B3 | 服务端必须返回 JSON；`fetchJson` 只解析 JSON 体，不返回文本/二进制 | 非 JSON 响应抛错 |
| B4 | 需要联网时，`manifest.permissions` 必须含 `network.fetch` | `fetchJson` 抛“未登记 network.fetch” |
| B5 | 执行器必须捕获连接错误并返回可解释的 fallback 或抛出明确错误；不许吞掉、不许挂起 | 节点状态不清，整图卡死 |
| B6 | 长请求要传 `context.signal`；用户停止时请求必须取消 | 停止无效，资源泄漏 |

**执行器返回值**：必须是一个对象，键名与节点声明的 `outputs` 一一对应。缺了某个输出键，引擎按“该端口未产生”处理，不会自动补空。

**禁止常驻**：`server.mjs` 的模块求值期和执行器内都不得启动服务器、WebSocket、定时器、长连接。执行器是“一次调用一次返回”，不是服务进程。

**为什么**：很多“节点连不上”其实不是网络问题，而是包自己开了一个壳没有的通道（全局 fetch、相对 URL、没登记权限、服务端不是 JSON）。把这六条钉死，节点包作者就不会在交付前踩到这些坑。

---

## 11. 端口设计原则（Houdini 口径）

Houdini 的节点接口很少：普通节点的输入口通常是 0–3 个（`.hda` 里 `#pragma opmininputs` / `opmaxinputs` 实测值集中在 0–3），配置走参数（parameter），复杂流水线走 HDA/子图。节点作者不是“把能想的口都接到外面”，而是“把必要的口留出来，把配置收进参数，把复杂收进子图”。

### 11.1 判断一张口该不该存在

| 情况 | 应该是什么 | 不应该是什么 |
|---|---|---|
| 控制节点行为的开关/路径/选项/数值 | widget（参数） | 端口 |
| 真实数据流（上游结果 → 本节点 → 下游） | 端口 | widget |
| 一组同质数据（比如 10 张图） | 同族端口 / 复合节点 / 端口组 | 10 个不同名字端口 |
| 一条流水线（A→B→C） | 复合节点（`subgraph`） | 一颗超级大节点带十几口 |

### 11.2 数量红线

| # | 规则 | 说明 |
|---|---|---|
| P1 | 单节点 `inputs` + `outputs` 总数不应超过 8 | 超过 8 基本是“配置冒充端口”或“流水线冒充节点”，拆 |
| P2 | 超过 4 个同族端口时，考虑复合节点或端口组 | 同族在画布上已经折叠成一格，但数据模型里十几口仍会拖慢连线与调试 |
| P3 | 复合节点的接口只算 `subgraph.inputs` / `subgraph.outputs` | 内部节点各自的端口不向外暴露 |

`check:package` 对超过 P1 的节点报 **WARN**（不拦装载），但启动日志与交付自检都会点名；如果你确实需要一个节点带很多口，在 `package.json` 的 `description` 里写明原因，并在节点定义上保留注释。

**为什么**：Houdini 用 `opmininputs` / `opmaxinputs` 把接口数量控制在小范围内；我们这里用契约 + 自检把“做包的判断”前置到交付之前，避免节点上屏后才发现接口太多、连线混乱、参数和端口混在一起。
