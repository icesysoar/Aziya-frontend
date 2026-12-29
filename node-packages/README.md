# Aziya 二次开发与节点包规范 v2.0

> 目标：安装后的二次开发只往 `<安装目录>\node-packages\` 放包，不修改应用壳源码，不重新构建 Aziya。
>
> 当前仓库里的旧 `node-packages/<slug>/` 是待转换素材，不是 v2 包；它们不会随安装包发布，也不会被新壳注册。

> ⚠ **先读同目录的 `PACKAGE-CONTRACT.md`**。那是硬规则（R1–R13、§17 BE 系列，当前 contract-11），本文件只是字段说明与声明查表。
> 只想快速知道"外观哪些归壳、哪些归我"：直接看 `PACKAGE-CONTRACT.md` §12（外观全归壳，包只交内容；颜色只走壳 token）。
> 不合规的包**不会被装载**：节点不出现在目录、预设工作流不出现在列表、后端执行器不注册 —— 不是警告后照跑。
>
> 给 Agent / 接手的人：先读同目录 `AGENTS.md`（三分钟版行动指令）。
> 想直接开工：复制 `_template/my-node/` 改名，那就是一只合规包的完整骨架（下划线开头不参与扫描）。

## 1. 边界

### 应用壳负责

- Electron 窗口、托盘、设置与用户数据根
- 外置节点包扫描、装载、启用、禁用与卸载
- 节点画布、端口、控件、Board 渲染与执行引擎
- Agent/MCP 自动化接口
- 安装包构建

### 节点包负责

- 节点定义、端口与应用态 Board
- 参数控件**只声明类型词**（控件本体由壳的官方目录渲染，见 PACKAGE-CONTRACT §8.4）；
  官方目录没有的样式才走临时注册 `ctx.registerWidget`（§8.5，够数后审核升级）
- 节点自己的业务逻辑
- 后端执行器与包内静态资源
- 包版本、权限声明和迁移说明

### 节点包不得做

- 修改 `resources/app.asar`
- 修改应用壳源码或构建产物
- 依赖 `src/**`、`node-packages/**` 的仓内路径
- 依赖 `host-map.generated.ts`
- 假设安装目录、用户目录或数据根固定
- 在模块求值期启动定时器、联网、写文件或弹 UI（`check:package` 会打桩 API 并比对活跃 handle，命中即 RED）

## 2. 推荐源码结构

源码目录可以放在任意独立项目中；最终只把构建产物放进 Aziya 外置目录。

```text
my-node/
  package.json
  src/
    index.ts
    server.ts
    board.ts
  assets/
    icon.svg
  scripts/
    build.mjs
```

推荐输出：

```text
<安装目录>\node-packages\
  PACKAGE-CONTRACT.md      # 硬规则，先读这份
  README.md                # 本文件
  AGENTS.md                # 给 Agent / 接手的人的行动指令
  aziya.package.schema.json
  registry.json            # 壳生成（登记表），勿手改
  _template\               # 合规骨架，复制改名即可（下划线开头 = 不扫描）
  my-node\
    package.json
    PACKAGE-CONTRACT.md    # R7：规则副本必须随包走
    index.mjs
    server.mjs        # 可选
    workflows\
      my-page.json    # 必填：至少一张预设工作流
    assets\
      icon.svg
```

- 一个目录就是一个包；`.` / `_` 开头的目录不参与扫描。
- 目录名必须等于 `package.json.id`。
- `PACKAGE-CONTRACT.md` 是包的一部分（R7）：包被单独拷走时，接手的人仍能看到规则。
- `index.mjs`、`server.mjs` 必须是可直接加载的 ESM。
- 包内第三方依赖可以提前打包，但 **不得打包 Vue**；Vue 由 `ctx.h` / `ctx.defineComponent` 提供。
- 依赖必须落在包内（`lib/`、`node_modules/`）；引包外的东西会被契约闸判红。

## 3. `package.json`

```json
{
  "specVersion": 2,
  "id": "my-node",
  "name": "我的节点",
  "version": "1.0.0",
  "description": "一句话说明这个包做什么",
  "category": "通用",
  "author": "作者或团队",
  "license": "MIT",
  "entry": "index.mjs",
  "server": "server.mjs",
  "types": ["acme.my-node"],
  "workflows": ["workflows/my-page.json"],
  "permissions": ["workspace.read", "network.fetch"]
}
```

| 字段 | 要求 |
|---|---|
| `specVersion` | 必须为 `2` |
| `id` | 必填；小写字母、数字、连字符；不超过 64 字符；与目录名一致 |
| `name` | 必填；显示名；不超过 120 字符 |
| `version` | 必填；SemVer |
| `description` | 可选；建议写明用途、输入、输出和副作用 |
| `category` | 可选；节点包面板分组名 |
| `author` / `license` | 可选；发布信息 |
| `entry` | 必填；固定 `index.mjs` |
| `server` | 可选；固定 `server.mjs` |
| `types` | 必填；本包注册的节点类型名；全局唯一 |
| `workflows` | **必填**；包内预设工作流路径（`workflows/*.json`），至少一张；图里的节点必须全部来自本包 `types` |
| `dependencies` | 可选；引用其他包节点时必须声明 `{"id","version"}`（版本精确匹配）；未声明引用判红 |
| `exports` | 可选；收窄对外共享面（缺省全公开）；被依赖方未导出的节点被引用判红 |
| `deprecated` | 可选；弃用标记，装载照常但面板/日志告警；卸载被依赖的包会被拦（`force` 可越过） |
| `blueprints` | 可选；随包分发的蓝图定义路径（`blueprints/*.json`，R16）；归属不得占 `shell.` / `user.`，内部依赖须声明，导入按语义版本处理撞版本 |
| `permissions` | 可选；小写点分权限名；用于公示与能力开放（当前开口：`network.fetch` 联网、`files.read` 读用户文件、`settings.read` 读用户设置；未登记调用即抛错） |

内置布局（可选，锁定版）：`workflows/*.json` 文档加 `appLayout` 字段（先在壳里摆好应用态并保存，把文档里的 `appLayout` 值拷进来），并在 `appLayout` 顶层加 `"presetLocked": true` 和 `"__aziyaLayoutVersion": 6`——播种后该工作流带 `systemDefault` 旗标：加载即 1:1 还原布局、用户不可删；预设锁定，用户拖拽不写回文档，切走切回自动回预设；改坏经 `POST /api/workflows/reset-package`（body `{page}`）恢复到包内原版。

`package.json` 是唯一 manifest 来源。`index.mjs` 不需要也不应重复导出一份 manifest。

机器校验：`aziya.package.schema.json`。

### 3.1 六类声明总表（contract-11 已能全部表达，不升 contract-12）

| 声明 | 写在哪 | 格式要点 | 判据 / 闸 |
|---|---|---|---|
| 类型 | `package.json` → `types` + `index.mjs` `registerNode({ type })` | 非空、不重复、全局唯一、≤200 字符；`register` 实际注册集合必须等于 `types` | R1 / R5，`check:package` 比对注册集合 |
| 参数 | `registerNode({ widgets, defaults })` | `widgets.<名>.type` 取官方词表（§4.3 / 主契约 §13.3）或本包临时词 `<id>.<名>`；`defaults` 键必须在 `widgets` 内；元数据 `hint` / `group` / `disablewhen` / `expression` 只作行字段不进 `props` | R11 / A1 / A2，`check:package` 判红 |
| 端口 | `registerNode({ inputs, outputs })` | 每个输入口显式写 `required: true` 或 `required: false`；每口有 `type`（已注册端口类型）；同族多输入并成一个口并声明 `max_inputs`（或 `port_cardinality`），控件不当端口 | P4 / P5 / P6 / P7 / P8，`check:package` 与引擎拒绝执行 |
| 版本 | `package.json` → `version`（SemVer）；`PACKAGE-CONTRACT.md` 首屏契约版本 | `major.minor.patch`；节点类型/端口名/输出键一旦发布不得静默改，改名升主版本并提供迁移说明 | `checkShellPackageManifest` 与 R7 契约副本校验 |
| 权限 | `package.json` → `permissions` | 小写点分名（`network.fetch` / `files.read` / `settings.read` / `workspace.read`）；用到的能力必须登记，未登记 100% 被拦（后端 `fetchJson` / 前端 `ctx.readFileText` / `context.settings.read` 抛错，静态闸 CN-01/CN-02 判红） | 登记表汇总 + 装载前能力备齐 |
| 依赖 | `package.json` → `dependencies` + `exports` | `[{ "id", "version" }]`，版本与被依赖包 `version` 精确匹配；跨包引用必须声明，未声明判红；`exports` 可收窄共享面 | R1（包 ∪ 已声明依赖）/ 类型撞名 / 循环依赖 / 依赖缺失均判红 |

## 4. 前端入口 `index.mjs`

```js
export function register(ctx) {
  ctx.registerNode({
    type: 'acme.my-node',
    title: '我的节点',
    category: '通用',
    icon: 'text',
    description: '读取输入，输出处理后的文本。',
    widgets: {
      prefix: { type: 'text', default: '' }
    },
    inputs: {
      IN: { type: 'STRING', required: false }
    },
    outputs: {
      OUT: { type: 'STRING' }
    },
    defaults: { prefix: '' },
    execute(inputs, widgets, context) {
      return { OUT: String(widgets.prefix || '') + String(inputs.IN || '') }
    },
    renderBoard(props) {
      return ctx.h('div', { class: 'my-node-board' }, String(props.value ?? ''))
    }
  })
}
```

### 4.1 `ctx`

| API | 说明 |
|---|---|
| `ctx.h` | Vue `h`，创建 VNode |
| `ctx.defineComponent` | Vue `defineComponent` |
| `ctx.manifest` | 当前包的 `package.json` |
| `ctx.log.info/warn/error` | 日志输出 |
| `ctx.assetUrl(relativePath)` | 把包内相对资源路径转成 `aziya-package://` 地址 |
| `ctx.registerNode(definition)` | 注册一个节点 |
| `ctx.registerWidget(word, component, meta?)` | 注册包内临时参数控件；返回可重复调用的注销函数，正式契约见 `PACKAGE-CONTRACT.md` §8.5 |

### 4.2 节点定义

- `type`：稳定类型名，建议 `命名空间.节点名`，例如 `acme.http.fetch`。
- `title`：画布和面板显示名。
- `category`：节点库分类。
- `icon`：壳内已登记的图标键；不确定时先用 `text`，不要手写 SVG 图标。
- `color`：**建议省略**（不声明时壳按类型派生图标色）；确需声明只填壳语义 token（`var(--an-*)`），不得写 `#RRGGBB` / `rgb()` 等色值（DS-01 判红）、不得定义私有 CSS 变量（DS-03 判红）、不得自带 `.css`（DS-02 判红）。
- `help`：详细帮助（字符串），可选（契约 R10）。
- **形状 / 旗标 / 端口位置与出线角度 / 连线样式 / 尺寸度量 / 主题与无障碍配色：都不要声明**（契约 R8）—— 全由壳按类型与族统一发放；包只声明 `icon` / `category` / `description` / `help`、参数、端口名与类型、IO 数量、业务逻辑。详见 `PACKAGE-CONTRACT.md` §12。
- `widgets`：参数控件。
- `inputs` / `outputs`：端口。
- `defaults`：只允许填写 `widgets` 中存在的键。
- `execute`：浏览器执行器，可选。
- `renderBoard`：应用态 Board，可选。

#### 4.2.1 Board 背景归壳

节点页、浮窗、Dock 面板和属性栏的背景由壳主题统一控制。Board 根节点不要写死白底/黑底；使用 `transparent` 或壳变量：

- 新包：`var(--an-card)`、`var(--an-input)`、`var(--an-card-foreground)`、`var(--an-border)`。
- 兼容变量：`--panel`、`--field`、`--fg`、`--muted`、`--border`，由 `NodeContent` 自动桥接到当前主题。

完整规则见 `PACKAGE-CONTRACT.md` §8.6。

#### 4.2.2 板块外观描述符 `data.blockAppearance`

规范节点包可让应用态 4 块板块（会话列表 / 主对话 / 输入栏 / 上下文侧栏）支持完全 DIY：在节点 `data.blockAppearance`（也兼容 `data.widgetValues.blockAppearance` 的 JSON 字符串）挂一份**外观描述符**。描述符不存在或为 `null` 时，与默认预设逐字节一致。壳的右栏「外观预览」区、模块预览与 HDA 内部预览读同一份描述符，改完经既有 `update-node-meta` 写回节点 `data.blockAppearance`，不清 `h6PresetId` / `h6Mix`。

白名单字段（未知字段丢弃、数组整体替换、`null` 删除该键、`undefined` 保留原值）：

| 键 | 作用 |
|---|---|
| `controls` | 控件覆盖：`{ [id]: { visible?, label?, icon?, title?, shortcut?, order? } }` |
| `order` | 输入栏控件显示顺序（id 数组，最多 24 项） |
| `text` | 文案覆盖（`placeholder`、`sendLabel`、`modelLabel`、`title`、`emptyText` 等） |
| `content` | 只读兼容：`labels` / `icons` 旧文档保留（归一化仍保留这两键），编辑器不再写入 |
| `parts` / `menus` / `items` | 结构零件档位、菜单项替换、列表条目覆盖 |
| `skin` | 皮肤档位（归一化兜底）：档位选择器已撤，旧文档 `skin` 值经 `skinTierOf` 归一化保留 |
| `layout` / `geometry` | 对齐、间距、内边距、最大宽、圆角、密度、高度；数据面仍可存 `gap` / `padding` / `maxWidth` / `width` / `height`，编辑器输入已撤、渲染无消费 |
| `style` | `{ vars?: { '--x': '值' }, css?: string }`；`vars` 只收 `--*` 键且值禁含 `;{}<>`，`css` ≤ 8000 字并剔除 `</style` / `<script` / `@import` |

实现与归一化口径见 `node-packages/h6-canonical-nodes/block-appearance.mjs`（`normalizeBlockAppearance` / `mergeBlockAppearance` / `blockAppearanceOf`）。

### 4.3 控件类型

官方词表以 `PACKAGE-CONTRACT.md` §13.3 为主表，常用稳定类型：

- `text`（别名 `string` / `auto`）、`textarea`（别名 `multiline` / `area` / `code`）
- `number`（别名 `int`、`float`、`slider`）
- `select`（别名 `combo`）、`multi-select`（别名 `multiselect` / `tags`）
- `toggle`（别名 `bool`、`boolean`）
- `color`、`color4`（别名 `rgba`，值 `#RRGGBBAA`）、`file`、`directory`
- `expression`（别名 `expr`，表达式串，求值走壳的受限求值器，禁访问 `window` / `document` / `process`）
- `button`（纯动作参数，点击发事件不存值）、`separator`（分组分隔线，纯排版）

> `expression` / `color4` / `button` / `separator` / `directory` 五种已登记在壳的官方控件表（`check:package` 直接通过），主契约 §13.3 表格尚未收录字样，以本表与《contract-11 参数补齐》为准。

`model-select`、`struct-list`、`search`、`vault-select` 属于宿主专用控件，新包默认不要使用。

#### 4.3.1 临时参数控件 `ctx.registerWidget`

官方目录没有所需样式时，包可注册自己的临时组件。正式签名与完整规则以 `PACKAGE-CONTRACT.md` §8.5 为准：

```js
const dispose = ctx.registerWidget('acme.select', ctx.defineComponent({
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
}), { title: '通用下拉' })
```

- `word` 必须为 `<manifest.id>.<名字>`；官方词优先。
- 组件必须声明 `modelValue` 并 emit `update:modelValue`；壳固定传 `disabled`。
- widget 声明可透传 `options`、`min`、`max`、`step`、`rows`、`datalist`、`mode`、`placeholder`、`searchPlaceholder`、`multiple`、`label`、`nodeColor`、`fallback`；组件必须在 `props` 中声明才会收到。
- 同一个词可家族化复用，例如多个不同 `options` 的下拉参数共用 `acme.select`。
- 节点页/画布内容区与右侧属性栏共用同一契约；包禁用、卸载、重载时壳会调用注销函数并清空旧注册。
- 不得打包 Vue，不得引用壳源码、`resources/app.asar` 或包外文件。

### 4.4 端口规则

- 输入端口统一顶部，输出端口统一底部。
- 端口名建议使用大写蛇形：`INPUT`、`OUTPUT`、`OPTIONS`。
- 常用稳定类型：`STRING`、`NUMBER`、`BOOLEAN`、`JSON`、`DATA`、`IMAGE`、`MASK`、`AUDIO`、`VIDEO`。
- 每个输入口必须显式写 `required: true` 或 `required: false`（契约 §11 **P6**，`check:package` 漏写判红）；`required: true` 未接线时引擎按 `required-input-unwired` 拒绝执行。
- 参数控件不得当端口（契约 §11 **P4**）：可调项放 `widgets`，要由上游驱动参数走 `widget:<名>` slot 连线。
- 同族多输入并成一个可多接的口（契约 §11 **P5**）：声明 `max_inputs`（如合并口 `max_inputs: 9999`）或 `port_cardinality: 'multiple'`；同口多源由引擎成数组，不再摊成一排端口。
- 每口最小字段：`type`（必填，已注册端口类型）、`required`（输入口必填）、`max`（多接口上限）；输出口声明 `type`，输出键即数据出口名。端口字段只写这些与说明文案，不写坐标/角度/形状（R8，外观全归壳）。
- `check:package` 会按壳的 `validPorts()` + Comfy 运行期端口表校验，未注册类型即 RED。
- 节点类型名、端口名和输出键一旦发布，不要静默改名；改名必须升主版本并提供迁移说明。

### 4.5 浏览器执行上下文

`execute(inputs, widgets, context)` 的 `context` 当前由执行引擎提供，稳定子集包括：

- `log` / `warn`
- `signal`
- `backendUrl`
- `page`
- `getVar` / `setVar`
- `onDelta` / `onToolProgress`

其中 `signal` 用于响应“停止”。节点自己的网络请求应把 `signal` 传给 `fetch`。

### 4.6 应用态布局与响应式样式规范

**一、布局声明（`registerNode` 的 `layout` 字段，可选）**

节点进入应用态（dockview 工作区）时，壳按三栏均衡规则摆放。包可以用 `layout` 参与摆放决策：

```js
ctx.registerNode({
  type: 'acme.chat',
  // …
  layout: { zone: 'left', height: 220 }   // zone: 'left' | 'right' | 'bottom' | 'center'
})
```

| 字段 | 说明 |
|---|---|
| `zone` | 栏归属语义：`left` / `right` / `bottom`（中栏底部）有业务含义，会被均衡算法尊重；`center` 或缺省 = 进入候选池按「当前数量最少的栏」分配（三栏数量差 ≤ 1） |
| `height` | 纵向堆叠时这一块的最小像素高（如输入栏类钉底板块） |
| `width` | 首建侧栏时建议列宽（像素） |
| `standalone` | 是否可独立渲染（缺省 `true`） |

用户手动拖过的布局以用户为准（侧车记录冻结，声明只在「无记录」时生效）。

**二、参数区响应式样式（壳自动，包不需要写断点）**

参数控件行的排布以**内容区自身宽度**为准，随面板拖动连续适配（像打字一样自动换行重排）：

| 内容区宽度 | 档位 | 行为 |
|---|---|---|
| ≥ 520px | 宽敞 | 默认：标签左 78px，控件右 |
| 360 – 519px | 标准 | 标签缩到 64px，控件加宽 |
| < 360px | 紧凑 | 标签上、控件下（整行堆叠）；内边距 8px、行距收紧 |

- 断点实现 = CSS 容器查询（`.node-content` 宽度），节点画布、应用态面板、属性栏三处共用同一套。
- 包自绘 Board 时**不要**再写自己的宽度断点或硬编码列宽；控件一律走 `ctx.controls`（契约 §8.4），即可免费获得上述适配。
- 高度另有独立规则：面板高 ≤ 420px 时参数区自动让位给结果区（放高/最大化后恢复）。

**三、Agent 调整面板宽高的接口（壳自动化命令）**

应用态面板的宽高可被 Agent 通过 `shell_app_panel_resize`（按面板标题/id，像素）与 `shell_app_column_resize`（外栏）调整，`shell_app_block_move` 挪栏、`shell_app_layout_reset` 还原。语义以**分栏**为单位：width = 最近一级左右分栏的列界（同列 / 同 tab 组面板一起变宽），height = 最近一级上下分栏的行界；分配基数是分栏自身实际总额，嵌套布局下像素精确生效。完整口径（含边界报错与实测包围盒断言方式）见本目录 `AGENTS.md` 的「应用态宽高调整口径」节。

给包作者的提示：**不要假设面板只有一个固定宽度** —— 你的 Board 会在 240px 窄列到整个应用区之间被连续调整，务必走第二节（容器查询断点 + `ctx.controls`），不要写死像素。

## 5. 后端入口 `server.mjs`

```js
export const executors = {
  'acme.my-node': async (inputs, context) => {
    const config = context.readPackageFile('assets/config.json')
    context.log.info(`读取包内配置 ${config.length} 字节`)
    return { OUT: String(inputs.IN || '') }
  }
}
```

### 5.1 后端上下文

| API | 说明 |
|---|---|
| `context.log` | 日志输出 |
| `context.paths` | `dataRoot`、`privateRoot`、当前包目录 |
| `context.readPackageFile(relativePath)` | 读取当前包内文件，返回 `Buffer` |
| `context.readWorkspace(relativePath)` | 读取当前工作区文件，返回字符串 |
| `context.writeWorkspace(relativePath, content)` | 写入当前工作区文件 |
| `context.fetchJson(url, options)` | 宿主 fetch 便捷口 |
| `context.signal` | 执行取消信号；宿主未提供时不会自动取消 |

`server.mjs` 可以使用 Node 内置模块，但不许导入应用壳内部文件。需要文件、网络、进程、模型等能力时，必须在 `permissions` 中声明。

**安全边界：v2 外部包是用户主动安装的可信代码，不是 OS 沙箱。** `permissions` 当前主要用于公示、审计和后续策略扩展，不代表已经被强制隔离。

## 6. 静态资源

- 资源放在包内 `assets/`。
- 前端通过 `ctx.assetUrl('assets/icon.svg')` 使用。
- 后端通过 `context.readPackageFile('assets/config.json')` 使用。
- 只允许相对路径，禁止 `..`、绝对路径和符号链接。
- 支持 `.js/.mjs/.json/.css`、常见图片、字体、音视频、`.pdf`、`.wasm`。
- 不支持 `.exe`、`.dll`、`.bat`、`.cmd` 等可执行文件作为静态资源。
- 单包硬上限 50 MB（`check:package` 会统计整包字节数，超限即 RED）；大模型、Python 环境等运行时由独立能力包管理，不塞进节点包。

## 7. 安装、启用与卸载

### 安装

将包目录复制到：

```text
<安装目录>\node-packages\<id>\
```

新 v2 包第一次被发现时默认启用。刷新节点包面板或重启 Aziya 后生效。

### 登记表 `registry.json` 的口径

- `registry.json` 在**每次后端启动 / 节点包面板 ⟳ 重扫**时由 `src/sys-node-package-bootstrap.ts` 重建，列出扫到的全部规范包（`state: active | blocked`，`blockedBy` 写判红理由）；文件头 `generatedAt` 是上次重扫时间。
- 只有 `package.json` 里 `specVersion: 2` 的目录才进登记。`node-packages/llm` 是内部库（`@ninfer/llm`，无 `specVersion`，不是节点包）；`.` / `_` 开头的目录（如 `_template`）不扫描。
- 2026-12-23 实测口径：仓内有 31 个规范包（24 个 util-* + pure-fn + 3 个 sub-* + example-node + workbuddy-workflow + wq-blueprint；仓内跟踪 30，本地样包 `example-node` 不进仓），而 `node-packages/registry.json` 仍是 2026-12-21 的 3 包快照（example-node / workbuddy-workflow / wq-blueprint）——差的是 12-22 扩量后还没重启重扫；重启壳或点 ⟳ 后应重建为当前全量。

### 启用 / 禁用

- 状态保存在用户工作区的 `settings/node-packages.json`。
- 禁用只停止装载，不删除包文件。
- 禁用后节点从节点库和画布隐藏，但已保存工作流里的节点数据保留。
- 重新启用后节点恢复，原工作流数据不变。

### 卸载

当前“卸载”表示从运行时禁用并摘除注册，不删除磁盘目录。要彻底移除，需先卸载，再手动删除 `<安装目录>\node-packages\<id>\`。

### 远程目录

远程索引拉取与本地包管理在同一个“节点包”面板中。v2 当前标准交付形态是**目录包**；远程 ZIP 自动解压安装尚未纳入 v2.0，不要用旧 `inline` 包格式冒充 v2 安装。

## 8. 校验

每个包发布前必须执行：

```bash
npm run check:package -- path/to/my-node
```

校验内容：

- `package.json` 是否符合 schema
- 目录名与 `id` 是否一致
- `index.mjs` / `server.mjs` 是否存在
- 前端是否导出 `register(ctx)`
- 前后端模块求值期是否零副作用（打桩 + 活跃 handle 差）
- 单包体积是否 ≤ 50 MB
- 节点端口类型是否都在壳的已注册端口表内
- `register(ctx)` 实际注册的类型是否与 `manifest.types` 一致
- 后端执行器是否都在 `manifest.types` 中
- `assets` 是否包含不支持的类型或符号链接

只有输出 `PACKAGE=OK` 才算通过。

## 9. Agent 自动化验收

安装版启动后，Agent 先读取免鉴权的 `GET /api/health`，从 `automation` 字段取得 MCP 地址与本地 token。

- MCP：`POST /mcp`
- 工具清单：`GET /api/automation/tools`
- 直接调用：`POST /api/automation/invoke`
- 渲染层直控：`window.__aziyaAutomation.invoke(command, args)`

每个新包至少完成以下验收：

1. `shell_node_catalog` 能看到新节点和端口。
2. `shell_node_def` 能查到这一型的完整定义（widgets/ports/defaults/layout 声明）。
3. `shell_node_add` 能添加节点。
4. `shell_node_update` 能改参数。
5. `shell_edge_connect` 能连接输入/输出。
6. `shell_verify` 无结构错误。
7. `shell_run` 能执行并返回声明端口。
8. 禁用后节点消失，启用后恢复。
9. 已保存工作流在禁用/启用前后数据不丢失。

## 10. 版本与迁移

- `specVersion` 由壳维护，节点包不能自行升级。
- 壳升级保持 v2 兼容；破坏性变更必须升 `specVersion`。
- 包版本遵循 SemVer：
  - 补丁：修 bug，不改契约
  - 次版本：新增可选能力，向后兼容
  - 主版本：改类型名、端口、manifest 或运行语义
- 旧包转换顺序：
  1. 先建立 v2 最小包
  2. 完成装载、注册、执行、卸载验收
  3. 再逐块搬业务实现
  4. 最后删除旧 `apply(scope)`、`executor.ts`、`host-map` 和旧播种依赖

## 11. 发布前检查清单

- [ ] `package.json.id` 与目录名一致
- [ ] `types` 全局唯一
- [ ] `index.mjs` 无裸模块导入、无 Vue 副本
- [ ] 模块求值期无副作用
- [ ] 端口类型已注册
- [ ] 输出键与声明一致
- [ ] 资源全部走 `ctx.assetUrl` / `readPackageFile`
- [ ] 权限声明完整
- [ ] `npm run check:package` 通过
- [ ] Agent 八步验收通过
- [ ] 禁用/启用不丢工作流数据
