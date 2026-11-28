# node-packages/ — 节点契约 v1（一节点 = 编辑态 + 应用态 + 后端）

> **包根路径固化且唯一**：全仓所有节点包只认仓根 `node-packages/` 这一个目录（2026-11-21 用户裁定：以盘上真落点为准）。
> 机器闸门：`npm run verify:nodes`（= `node src/rules-verify-node-integrity.ts`）+ `validateBoardCapability`（schema fail-fast）。
> 骨架生成器：`npm run new:node -- <slug>`（落点即本目录，写完即自检 R1–R7，不过则回滚删目录）。

## 0. 为什么只有一个目录

历史上包根有两个（`src/workflow-engine/nodes/` 板块 + `src/primitives/` 原语），代价是「两本账 + 一个跨根装载顺序坑」：
`registerAllBoards()` 必须先 `ensurePrimitivesLoaded()`，否则板块的 `inject: ['primitives:x']` 在首装时判为未登记。

现在合成一根，**原语与板块只是 id 命名空间之差**（`primitives:<slug>` = 原语，其余 = 板块/容器），
一张池、一次 define+load；顺序由 `defineAndLoadAll` 的不动点重试兜住，不再需要「先装原语」这一格。
`src/workflow-engine/nodes/` 只剩未包化的历史前端组件（`PythonNode.ts` 等），不再是包根。

包根挂在仓根（`node-packages/<slug>/`）；§0 旧口径「只能挂 src 一级」已作废。

## 1. 一节点 = 一文件夹

```
src/node-packages/<slug>/
  node.json      后端契约（必需※）: name/display_name/category/端口/api_endpoint/exec_func
  executor.ts    后端执行（必需※）: 必须导出 runtime / requires / default(node,inputs,ctx)
  index.ts       能力包（前端态节点必需）: canvas + app + usage + data + apply(scope)
  Board.vue      应用态 UI（有 usage.block 者必需）
```

※ 纯后端执行器包（无前端态）只需 `node.json + executor.ts`；纯前端板块包（执行由后端承担）可无 executor。

## 2. 能力包四段（index.ts，一次注册三处消费）

| 段 | 消费方 | 内容 |
|---|---|---|
| `canvas` | node-registry（编辑态） | `title/icon/category/color/description/widgets/ports` |
| `app` | PageLayoutEditor（应用态） | `panel.fields`（键必须 ⊆ canvas.widgets 键，单一真相源） |
| `usage` | page-renderer（使用态） | `block`（Board.vue 注册键）+ `layout` + `events`（交互绑定） |
| `data` | 默认值 | `defaults`（widget 默认值唯一来源） |
| `chat` | page-renderer（对话聚合） | `role/echoPort/replyProduced/hasResult/bubble` —— 见下 |
| 顶层 | node-def-schema | `executor`（前端执行语义）、`availability`、`sinkGeneric` |

### 2a. 节点说明：一颗问号 + 一份 Markdown（2026-10-01 用户改判）

规范正文住 CLAUDE.md §2.1「节点说明只有一颗问号，正文写 Markdown」；这里只给**做包的人要知道的两件事**：

1. **不要在自己的 `Board.vue` 里挂问号，也不要写 `__hint` 段落。** 问号由宿主（节点标题栏 +
   配置表单头）统一挂，取的是 `helpTextOf(def)`；你只需要把话写进契约的 `description`
   （或 `canvas.description`）。字段级问号在界面上是**多余的**（实测一个节点长出 5 颗，
   用户判「太杂乱」并要求全部合并）。
2. **`description` 就是一篇小文档**，按 `src/lib/md-lite.ts` 的子集写（`## 分节` / `- 列表` /
   `1. 列表` / `**粗体**` / `` `代码` `` / 空行分段）。典型形状：

   ```
   一句话讲这个节点干什么。
   ## 参数
   - `length` 帧数 — 按 **17k+5** 网格取值
   ## 端口接线
   1. 参考视频 → `ref_videos`（≤3）
   ```

   渲染走 **VNode**（不 `innerHTML`、不引 markdown-it）：本件在 mock 后端的静态 import 可达图上，
   拼 HTML 会开 XSS 面、拖第三方包等于把 2026-10-01 那次「后端开机即崩」换个入口再来一次。
   读屏拿的是同一串的纯文本形态（`mdToPlain`），所以格式化不会把星号念出来。
   闸：`src/tests/unit/help-tip.test.ts`（②-b 渲染、⑤ 内联说明递减账、⑤-b 字段级问号绝迹）。

### 2b. 节点专属判断不得留在宿主（自包含化）

宿主（`page-renderer.ts` / `use-workflow-runner.ts` / `node-registry.ts` / `node-widget-renderers.ts`
/ `port-types.ts` / `node-executors.ts` / `App.vue`）**不得再出现已入包节点的类型名字面量**。
已迁的三个对话节点按此收口：

| 宿主旧特例 | 现在的包内声明 |
|---|---|
| `resolveSendTarget` 认 `t === '用户输入'` | `chat.role: 'input'`（输入栏只连这个角色才真能发送） |
| `collectBoardMessages` 白名单三种类型 + 逐类型出气泡 | 谁有 `chat.bubble` 谁参与；`user-input`/`llm-call`/`chat-output` 各写各的 `bubble/hasResult` |
| 「LLM 已回复则聊天输出不重复」+ 孤儿兜底门禁 | `chat.replyProduced`（只由 `llm-call` 声明）→ 宿主把结果作为 `hasReply` 传回各 `bubble` |
| 画布运行后按 `type === '聊天输出'` 回显 `lastResult` | `chat.echoPort: 'OUTPUT'` |
| `BUILTIN_AVAILABILITY['LLM调用']` | `availability: { check, reason }` → 合成进 `def.availability` |
| `SINK_GENERIC_REGISTRY['LLM调用'…]` | `sinkGeneric: [...]` → 合成进 `def.sink_generic`（**入包节点不得再往该表加名字**） |
| `NODE_EXECUTORS` 里的 `用户输入/聊天输出/LLM调用` 条目 | `capability.executor`（注册即写进 NODE_EXECUTORS，卸载即摘除）；LLM 的实现体在同包 `call-llm.ts`，**不叫 executor.ts**（那个文件名归后端冷路径） |
| `NODE_TO_BLOCK` / `EXIT_TYPES` / `NODE_TYPE_ICON_MAP` 的类型名行 | 已删：`usage.block`、`chat.role==='terminal'`、`canvas.icon` 本来就是唯一真相源 |
| `App.vue` 用 `executors` 覆盖「用户输入」输出 | 已删：包内 executor 自读 `ctx.userMessage`（覆盖式注入会跳过节点包注册表） |

**为什么**：`@ts-nocheck` 覆盖不到这些分支（`node-registry.ts`、`node-executors.ts` 整个文件都不做
类型检查），靠肉眼维持"哪个类型名归谁管"必然漂移；收进包后包卸载即语义消失，不用回宿主找漏网。

**回归锁**：`src/tests/unit/chat-message-aggregation.test.ts`（聚合口径 + 执行器/可用性接线）。
新迁入一个节点时，若它在宿主留下过任何判断，按上表口径一并搬进它的 `chat` / 顶层声明段。


**契约 v1 硬性要求**：
- `canvas.icon` **必填**（非空字符串）——节点收起态图标条的唯一来源（schema fail-fast）。
- `canvas.color` 必须 `#RRGGBB`，禁止 `var(--token)`。
- 端口 zone：**顶部输入 / 底部输出，左右两侧不提供接口**。合法 `top/bottom/main`（main=输入贴顶输出贴底）；`left/right/overlay` 违规 → fail-fast 拒注册（ui-56）。
- **端口镜像规则（2026-09-27 固化，把「接口错位/无接口/连线没接到接口上」整类修复合规化）**：
  ① `canvas.ports.input` 键序 ≡ `node.json` 端口序（required→optional），`ports.output` ≡ `output_name` 序；
  ② **widget 型口双写** `widgets` + `ports.input`（控件行照常长把手 ⇒ zones 留痕）；**纯数据口**（`widget_type:'none'`）**只进** `ports.input`（误放 widgets ⇒ 既无控件也无把手 = 死行）；
  ③ 把手 id **三面同源**：编排形态 widget 行 / 应用形态壳 / 收起条一律 `type:名:类型`（类型段 = `input_port_types`，与 `collectNodeHandleIds`、边数据同源）；两形态不得各发各的 id（同端口两 id ⇒ 混合形态画布必有一态接不上）；
  ④ `node.json` 是契约、`canvas` 是画布把手唯一真相源；改契约必须同轮改镜像，改镜像必须逐包浏览器实测（端点吸附到把手 ≤6px 为准）。
  机器锁 = `verify-canvas-mirror.test.ts`（债台账锁 0，全包全量断言）+ `handle-id-parity.test.ts`（同源口径）+ R15 边契约（`workflow-edge-contract.test.ts`，硬错配/无法核验双计数锁 0）。
- 端口**视觉呈现契约**（2026-09-26 补章）：端口圆点恒悬于节点板体外（间隙 `--an-port-offset`、直径 `--an-node-port-size`、同侧间距 `--an-port-gap`、未连线透明度 `--an-port-dim`、端口名悬停才显名）——真相源 = `src/node-editor/alpha-node-layout-fix.css`（ui-57 三次修正对 Houdini 参考图逐像素定稿）。应用形态壳（`alpha-node--app-form`，高卡片/满宽字段）内端口必须可辨认（提亮档 0.85）。结构由门禁 **R12** 锁定：只许调参，不许删结构。
- 接口标准 **R21**（2026-11-17，Houdini 节点外观蓝图）：
  - ① R21a：每型至少 1 口（`input.required + input.optional` 键数 + `output_name` 长度）。零端口型只允许显式声明 `standalone:true`（Houdini cop/shop/vop 0/0 网络容器为豁免先例；对应 §2.1 孤儿节点规则）。存量 4 型已清（minimax-h3/{i2v,ref2v,sage-patch} 合件 / qwen21r/Label 标注）。
  - ② R21b：每型端口数 ≤ 22（Houdini rect 标准 11 入 + 11 出）。>22 型仅允许进 `verify-node-integrity.ts` 的 `HEAVY_NODE_BUDGET` 递减命名清单（只许减：新超 cap 未入清单=红；清单项不超 cap/不存在=红，逼摘清）。现重型 4 型。
  - 机器锁 = `verify-node-integrity.ts`（R21a/R21b + 预算卫生）+ `npm run verify:nodes`；9 个重型型原子化目标与 HDA 页面对标见 `docs/node-style-blueprint.md`。
- 标准包唯一出口 `apply(scope)`：`scope.effect(registerNodeCapability(cap))` + `scope.effect(registerUsageRenderer(cap.usage.block, Board))`；附 `id/inject/manifest/invariant` 四导出。
  - ⚠️ **`invariant()` 里禁止写死「族表应有 N 型」**（CLAUDE.md §2.1 v1.6 硬规则）：型数是族表自己的派生事实，抄进 invariant 后「正常加一型」= 整包 fail-fast 拒装 = 该族节点在画布上整套隐形（浏览器里静默死，类型检查与 `verify:nodes` 都不报）。共用 `familyTableErrors(id, caps)`（`workflow-engine/node-package.ts`）锁结构（型名唯一 / 族表非空），包自己再补真不变量（如 wq 的「每个出端口有 `WQ_OUTPUT_MAP` 映射 + 每型有执行器」）。闸在 `src/tests/unit/package-load.test.ts`。

**widget_type 词表（ui-59 属性栏控件映射标准）**：

| widget_type | 属性栏控件 | 说明 |
|---|---|---|
| `text`（或缺省） | 单行输入 | |
| `textarea` / `multiline` | 多行文本 | |
| `number` / `int` / `float` | 数字输入 | meta 的 `min/max/step` 生效（int 默认 step=1） |
| `toggle` / `bool` / 类型名 `BOOLEAN` | 开关 | 布尔一律 toggle，禁止手打 true/false |
| 选项数组 `[a,b,…]` | 下拉 combo | `allow_custom` 支持自由输入 |
| `color` | 原生取色器 | 值 `#RRGGBB` |
| `none` | 不渲染控件 | 仅端口 |

字段顺序标准：能力包节点 = `app.panel.fields` 声明顺序；非能力包节点 = `node.json.input_order`（required 先、optional 后）。两者即唯一真相源，属性栏不做二次排序。

### 2c. 接线标准（2026-11-21 goal 用户立规，Houdini opmininputs 语义）

**必连输入没接线 ⇒ 节点不执行并报错**——「摆上去就能用」的偷懒工作流从标准上封死。判据一处住
`src/node-port-types.ts` 的 `checkRequiredInputs`（执行闸，跑之前逐颗判）与
`requiredPortMissing`（画布红环，连之前就亮），两边消费同一套三层判据，不许各写一份：

| 必填口形态 | 判据 | 行为 |
|---|---|---|
| 纯数据口 | `widget_type:'none'` | **必须连线** |
| 端口型（IMAGE/DATA/JSON/Verify*/Kb*/… 即 PORT_TYPES 注册的非 widget 类型） | `isWidgetableInputType` 判 false | **必须连线** |
| 参数口（INT/FLOAT/STRING/BOOLEAN 及显式 widget_type） | `isWidgetableInputType` 判 true | 可吃 widget 默认值，不强制 |
| 显式改判 | `meta.must_wire: true / false` | true=参数口也强制连线；false=端口型显式豁免（迁移期出口） |

做包的人要做的三件事：
1. **数据口一律裸类型声明**（`data: ['DATA']`）——它们自动进「必须连线」档，不用写任何开关；
2. **参数口保持 widget 声明**（`widget_type: 'text'` 等）——自动豁免；
3. 特殊口用 `must_wire` 改判：参数口但业务上必须由上游供值 ⇒ `must_wire: true`；
   端口型但允许空跑 ⇒ `must_wire: false`（并说明为什么）。

运行时表现：缺线的节点报 `缺少必填输入端口: <端口名>（…opmininputs 标准）`（reason=`required-input-unwired`），
画布上那颗的端口点亮红环（`.alpha-node__handle--missing`），悬停提示「必连输入未接线（运行将报错）」。

## 3. 双装载链路（零手工注册，同一根目录）

- **后端（冷路径）**：`src/node-packages/executor-loader.ts` fs 扫描本目录下的 `<slug>/` →
  `node.json`→`ALPHA_NODES`（`/object_info` 数据源）、`executor.ts`→`EXECUTOR_MAP`；
  缺 runtime/requires/default、类型重复 → **抛错拒启**。改这里要重启 mock，不走热装卸。
- **前端（编译期清单）**：`node-packages/bundled-registry.ts` 现在有**两条** glob，对应盘上两种形状
  （2026-11-21 补第二条：以前只写工作流那一条 ⇒ 51 枚扁平包在 dev 这一路进不了表，装机那一路扫
  `<slug>/index.mjs` 才认它们 —— 同一件事两条口给了不同答案）：
  `./<pkg>/nodes/<node>/index.ts`（工作流形状，现量 13 枚节点）与 `./*/index.ts`（扁平形状，现量 51 枚）。
  原语与板块同表 → 启动期 `registerAllPackages()` 先 `define` 全部再逐个 `load`（manifest→inject→invariant→apply）。
- **一张账**：全部包共用 `node-graph.ts` 的 `createInjectGraph()` 单例（含 slug↔id 名字表），
  所以 `inject` 可解析、引用计数与级联卸载只有一本账。
  glob 是编译期展开：新建 `<slug>/` 需 Vite 重扫（dev 存盘一次即触发）才进表；不落盘的包用 `loadNodeModuleInline(id, mod)`。

## 4. 加节点 SOP（三选一，落点全在本目录）

1. **纯逻辑节点**：新建 `<slug>/` + `node.json` + `executor.ts` → 重启 mock 即可见（零注册代码）。
2. **UI 板块/面板节点**：再加 `index.ts`（四段 + apply）+ `Board.vue` → 新建文件夹即自注册。
3. **UI 原语**（容器内零件）：同样建 `src/node-packages/<id>/`，包 id 取 `primitives:<id>`；容器用 `inject: ['primitives:<id>']` 引用。

```bash
npm run new:node -- <slug> --title 便签 --category 面板 \
  --widget 'text:正文:textarea' --widget 'pinned:钉住:toggle' --in in --out out
# 常用开关: --prim(原语命名空间, 不出 node.json/executor) --executor(附 executor.ts) --inject primitives:button --id 包id --force
```

`node.json` 由 `widgetSpec` 与 `capabilityToNodeDef` 同源生成（widget→`input.required`、端口→`input.optional` 且 `widget_type:'none'`），前后端定义不漂移。

## 4b. 运行时热装卸（单节点可反复装拆验证零残留）

模块 API（`src/node-packages/index.ts`）与控制台 `window.__alphaNodeApi` 同名同参，`idOrSlug` 两种写法都收：

| 入口 | 语义 |
|---|---|
| `load(idOrSlug, {config})` | 热装。已装载 → 拒绝（不双注册）；依赖缺失 → 拒绝并列出缺项；成功后自动重载依赖它的挂起包。**装载成功即撤销该包的禁用标记**（不留「已装载 + 在禁用集」矛盾态） |
| `unload(idOrSlug)` | **级联**热卸（nodes-60）：依赖方一并撤并挂起，返回 `unloaded/suspended`。**只动内存池，整页刷新即由 glob 清单重装** |
| `disable(idOrSlug)` | **持久化卸载**：记入禁用集 + 当场级联卸 ⇒ 刷新后不再装载（见下节） |
| `enable(idOrSlug)` / `disabled()` | 清禁用集 + 即时装载 / 禁用集（包 id 列表） |
| `unloadProtected(id)` | **受保护**卸载（nodes-20）：被任何已装载包依赖即拒绝（`disposeBoardScope` / `disposePrimitive`）；同为会话级 |
| `reload(idOrSlug)` | 级联卸 + 再装，依赖方自动回归 |
| `list()` / `loadable()` | 全池清单（含 `resident`/`disabled`/`version`/`runId` 与 Fiber 态）/ 已登记未装载的 slug |
| `fibers()` | Fiber 快照含 `runId`（M1 审计: 每次进入 LOADING 分配一个**全局单调递增**轮次号，卸载不清零、`clearFibers` 不归零）与 `version`；六态只答「现在什么状态」，runId 才答「第几次装上来变的」 |
| `hiddenTypes()` | 隐形节点类型名集（未装载包贡献的名字，含 id/slug 与点↔杠变体）——库剪枝与画布可见性的共同真相 |
| `refCounts()` / `fibers()` | 跨包引用计数 / 包根 Fiber 快照（状态真相在 `node-fiber.ts` 全局表） |
| `verifyZeroResidue()` | 零残留判据：卸掉的包不得留池、其 scope 必须已 dispose |

`apply(scope)` 里每条注册都必须经 `scope.effect(disposer)`，否则卸载有残留（旧式 `register()` 兼容通道即因无 scope 而不参与热卸载）。

### 「卸载后刷新又装回来了」= 语义分工，不是漏清

包清单由 `import.meta.glob` 在**编译期**写进产物（盘上有 `<slug>/` ⇒ bundle 里就有这个模块），刷新必然重跑 `registerAllPackages()`，所以 `unload` 天生只管得住当前会话。要跨刷新保持卸下就走 `disable`：

- 真相源 = 禁用集 `src/workflow-engine/package-enablement.ts`（键 `alpha_node_packages_disabled`，包 id 数组），经 `ui-state` 白名单镜像到盘上 `data/ui-state.json`，LS 仅离线兜底。该模块**不在 import 期缓存**、每次现读：`main.ts` 的 `await hydrateUiState()` 发生在 import 求值之后，import 期读一次会拿到水合前的旧值。
- 装载器对禁用者**只 `define` 不 `load`**（`defineAndLoadAll` 的 `opts.isDisabled`）。跳过 `define` 会让 `inject` 判为「未登记」、slug 反查失效、包从面板清单上彻底消失——那等于删盘，且再也装不回来。
- 连带效应：禁用被依赖的包后，依赖方装载失败并留在未装载组，失败原因点明「依赖已禁用: <id>」而非笼统的「依赖未装载」；面板二次确认文案已含此后果。

### 卸载即隐形：界面上不再出现该包的节点

「真的卸掉了」的判据是界面看不见了，而不只是池里少了个 scope。这一格由**派生态隐形表**兜住（`syncHiddenNodeTypes()` 唯一写者，`package-enablement` 只负责存放）：

- **口径是「已登记的包但未装载」**，不是「在禁用集里」，所以三种情形一次覆盖：被禁用（跨刷新卸）、本会话被级联撤销/挂起、因依赖被禁用而装不上（**依赖方连带隐形**）。
- 名字表里从未出现过的类型（插件节点 / UI 区块 / 蓝图 UUID）不受影响 ⇒ `PB4` 之类占位节点照常渲染。
- 一个包贡献的类型名可能是包 id（`probe.dbase`）、目录 slug（`probe-dbase`）或 node.json 的 `name`，故 id/slug 与点↔杠两种写法全部入表，界面名字才对得上。
- 两处消费者读同一张表：
  · 节点库 —— `node-registry.ts` 的 `pruneHiddenNodePackages()` 在 `loadNodeDefs()` 三条出口（缓存命中 / `/object_info` / 兜底 JSON）都过一遍，把隐形类型从 `_nodesDef` 里删掉并清 `_componentCache`，所以库里不列、组件表也不留；
  · 画布 —— `canvas-panel.ts` 的 `applyPackageVisibility()` 按 `type` 或 `data.nodeType` 命中即置 vue-flow `hidden`，边随端点自动隐藏。
- **隐形只作用于呈现层**：`serializeNodes` 从不持久化 `hidden`，所以文档数据一个不删，重新启用即原样回来（节点位置、连线、字段值全在）。这也是为什么不用「删节点」实现卸载。

同一套 API 也有 UI 面：节点库表头右侧（计数旁）的「节点包」图标 → 左栏 `packages` 模式（`src/node-editor/NodePackagesPanel.vue`）。它直调 `window.__alphaNodeApi`，一行三个动作：**卸载**=`disable`（跨刷新 + 立即隐形）、**本会话**=`unload`/`unloadProtected`（调试用，同样立即隐形但刷新即复原）、**重载**=卸装一轮。被依赖的包在禁用前二次确认（列依赖方 + 说明级联与刷新后仍装不上）；禁用中的包落在「未装载」组，带 `已禁用` 虚线标与**启用**按钮；表尾实时显示「已禁用 N 个 · 界面隐形 M 个节点类型」。装卸成功后经 `window.__canvasReloadNodeDefs` 重建 `_nodesDef`，让节点库即时跟进池状态。返回：面板表头「←」= 回节点库（左栏保持展开），「×」= 关闭并把左栏模式归位 `nodes`（子面板的入口都在节点库里，收起时不归位就会把用户关在里面）。

## 4c. 从旧树迁节点（空库 → 一个一个搬）

既定路线是本树保持空库、节点逐个从旧树 `<workspace>\openaziya` 迁入。这个量级下最容易坏的不是"跑不起来"，
而是**字段静默错位**：少一个 widget、端口换了 zone、required/optional 顺序变了 —— 画布照样渲染，
属性栏与执行已经对不上，而且没有任何一栏会红。所以先有对账口再迁：

```bash
# 一次性: 从旧树导出基准并冻结 (旧树 mock 在 mock/server.ts，不是 src/mock/；用独立端口起它，:8787 归本树)
npm run export:object-info -- --base=http://127.0.0.1:8790 --token=mock
# 日常: 全量对账；单节点加类型名。drift/orphan 非零退出，pending(待迁) 只列不红
npm run diff:node
npm run diff:node -- auto.fs_read
```

类型名以**基准里的名字**为准：示例插件当年贡献的「文件读取」「时间戳」不在基准 81 项内（它们来自
`src/plugins/builtin/*` 的硬编码清单，不是 `node.json` 类型，通道已随 9c60fa7 断开）。真读文件的动作
叫 `auto.fs_read`（显示名「读取文件」），执行链 = 包 `capability.executor` → `POST /api/automation/execute`
→ `mock/routes-automation.ts` 的 `automationSafePath` 沙箱。

- 比对三维：widget 键与形态（`type` / `widget_type` / `default` / `options`）、端口名与类型与 `zones` 归属、`input_order` 顺序。
- 基准侧整字段缺失（旧树老口径没有 `zones`）时该维度**只记跳过不判红**，否则第三次跑就没人看它了。
- 导基准时按 def 形状滤掉非定义条目（旧树清单里混着插件/UI 区块贡献的名字，它们没有 `node.json` 对应物）。
- 单节点迁移步骤（已按此连迁 3 个节点：chat-output / chat-dialog / chat-input）：

| 步 | 动作 | 判据 / 为什么 |
|---|---|---|
| 0 | **先量依赖再搬**：列出 `index.ts` + `Board.vue` 的直接 import，逐个映射到本树路径查存在性 | 板块的 Board 依赖面比逻辑节点宽得多（chat-input 只缺 `data-io`，chat-dialog 缺 5 个）；先量再搬，不要边跑边补 |
| 1 | **Node 侧导入链预检**：Board 直接依赖的每个本树模块，都不得在**模块求值期**碰 `document` / `localStorage` / `window` | 板块被 `import.meta.glob(…, {eager:true})` 静态拉进节点包装载链 ⇒ 浏览器专属模块会炸了 `vitest(environment:node)` 与纯 Node 链。chat-dialog 一次踩三处（alpha-icons 顶层注样式、session-store `ref(loadActiveId())`）；chat-input 预检后零命中 |
| 2 | 抄旧定义 → `npm run new:node` 生成骨架（或照抄后改 import 路径） | 落点必须 `src/node-packages/<slug>/` |
| 3 | `manifest.types` 声明本包贡献的**节点类型名** | 类型名可以完全 ≠ 包 id（`chat-output` 注册的是 `聊天输出`）；不声明则禁用后界面留幽灵。通用锁见 `node-package-single-root.test.ts` |
| 4 | `npm run verify:nodes`（R1–R7）+ `npm run diff:node` | **两者职责不同**：对账只保证「与旧树一致」、不保证合法；但**红先怀疑工具与假设，别急着改节点包**。本根实例：`LLM调用` 对账报 model 选项 5≠40，实为旧 mock 服务时按 providers 注入的动态候选（基准取的是服务后形状，非源文件形状）；chat-output 曾被 K1 报「输入端口 render_mode 类型非法」，真因是 `capabilityToNodeDef` 把 combo 的选项数组抄进 `input_port_types`，已修合成处（**不是**改节点包写法，见下条） |
| 5 | 有 `node.json`/`executor.ts` 的要**重启 mock**（冷路径） | mock 自 2026-10-01 起不带 watch（`npm run mock` 同），后端任何改动都要手动重启。前端侧不用重启：Vite 自动收 glob 新条目 |
| 6 | `__alphaNodeApi` 装卸一轮 + 使用态实渲染一次 | 无 `node.json` 的纯前端板块（chat-input/chat-dialog）diff 无从比对，运行期可见性只能靠这一步与浏览器控制台零报错 |

- **combo 控件的选项数组必须放在 widget 元组首元**（`[['text','markdown',…], { widget_type: 'combo' }]`）。
  这是渲染契约（`node-widget-renderers.ts:418` 起：首元为数组才走下拉 / `data_source:'providers'` 走模型选择器 /
  `allow_custom` 走 datalist；首元为字符串 + `widget_type:'combo'` 会落到 565 行降级成纯文本框）。
  端口类型表由 `capabilityToNodeDef` 只收字符串，别再往节点包上找这事的解。
- markdown 未接入：旧树 `src/lib/markdown.ts` 依赖 markdown-it + task-lists + katex + highlight.js，本树均未装。
  `chat-output` / `chat-dialog` 现走各自 Board 里**先转义再喂 `v-html`** 的降级路径（不是把裸文本塞进 `v-html`），
  依赖决策落地后换回 `renderMarkdown` 即可。

## 5. 门禁

| 门禁 | 内容 |
|---|---|
| `src/scripts/verify-node-integrity.ts` | 包根固化为 `PACKAGE_ROOTS = [src/node-packages]`；R1 空目录残留 / R3 executor 契约 / R4 node.json name / R5 类型唯一 / R6 apply 包四导出 / R7 inject 可解析 / **R8 依赖收拢（删夹即净）** / R9 清单卫生 + 动态 import 字面量禁令 / R10 端口类型表↔CSS token 双向对账 / R11 @ts-nocheck 预算门 / **R12 端口视觉呈现契约（板外悬点数学 + app-form 可读性档，锁结构不锁数值）** / **R13 设计 token 单一落点（同名变量跨文件同档不同值 → 预算 49 只许减；见 CLAUDE.md §2.8）** / **R14 仓库根布局（顶层禁 scripts/ 与散落 .py；见 CLAUDE.md §2.6）** / **R16 设计 token 全量对账（悬空消费 / fallback 漂移 / 死定义三类盲区，预算 958 只许减，预算内静默；见 CLAUDE.md §2.8b）** |
| `src/tests/unit/workflow-edge-contract.test.ts` | **R15 图内边契约**（纯函数在 `src/workflow-engine/graph-contract.ts`）：每条边的 `sourceHandle`/`targetHandle` 必须存在于两端节点端口表（真相源按序 = 各包 `node.json` 的 `input`/`output_name` → 无 node.json 类型的**已注册能力包 `canvas.ports`**，含家族族表与纯前端板块）；两处都查不到 ⇒ 记"无法核验"单独挂账，不算通过。**2026-09-27 全清**：硬错配 0 / 无法核验 0（两个计数锁 0，涨破即红；见 CLAUDE.md §2.1、§2.11） |
| `validateBoardCapability` | 四段必填 + title/icon/ports 校验（icon 违规直接抛错） |
| `src/tests/unit/node-executors.test.ts` | node.json 定义 ↔ executor 全覆盖配对 |
| `src/tests/unit/node-hot-load.test.ts` | 热装卸语义：装载即注册、卸载即零残留、两套卸载语义、manifest/inject/invariant fail-fast、**禁用集过滤启动路径**、**卸载即隐形（包级禁用集 → 节点类型级界面真相）** |
| `src/tests/unit/node-package-single-root.test.ts` | 落盘包根 ↔ 运行池一致性：磁盘有几个包就装载几个，逐个真卸真装，**真包禁用后重跑装配不装载**，禁用即隐形 |
| `src/tests/unit/diff-node-def.test.ts` + `npm run diff:node` | 迁移对账（M0）：三类坏点各自变红、还原变绿（红绿可逆），空基准/空包根不得凭空造红，pending 与 orphan 分级正确 |
| `src/tests/unit/sandbox-scope.test.ts` | 触达收窄（M3）：静态包源码零 `scope.dispose`、`__alphaNodeApi` 读方法不外泄 scope/registry 本体、收窄后级联撤销与零残留照旧；`PackageApply` 被放宽时 tsc 以 `TS2578` 失败（类型锁本身可验证，实测过放宽→报错→还原） |
| `PackageSpec.code` | fail-closed：动态代码执行路径未开通，安装期收到非空 `code` 即拒；开通那期的三层套（realm → 触达 façade → QA4 能力 → V4 授权）已在 `sandbox-scope.ts` 头注里钉好顺序 |

### R8 依赖收拢（「删夹即净」，2026-09-24）

用户口径：**删掉某个节点包文件夹，它所有的东西（含残留）都应一并消失**。R8 把这句话做成机器判定 ——
脚本静态构建整棵 `src` 的 import 图（相对与 `@/` 两种写法都解析，解析不到的跳过不猜），
沿「谁 import 我」反向收集每个模块的**包归属集合**与**包外消费者**：

- 归属集合 size === 1 且包外消费者 === 0 ⇒ 该模块只服务那一个包 ⇒ **必须住在 `src/node-packages/<slug>/` 内**，否则报 R8。
- 被 ≥2 个包共用（如 `components/GenesPanel.vue`：chat-dialog + group-genes）或有包外消费者（宿主 App / mock / 其它域）
  ⇒ 属真共享，允许留在包外。
- 消费者口径**排除** `src/tests/**` 与 `src/scripts/**`：测试直接引内视图不代表它是共享基础设施。
- 包根直属文件（`node-packages/index.ts` 装载器、`executor-loader.ts`）算宿主设施而非「包内文件」，
  否则 `workflow-engine/node-graph.ts` 会被误判成装载器的残留。

本轮据此收拢进来的 15 个模块（回归锁见 `src/tests/unit/node-dependency-containment.test.ts`）：
`group-*` 五板块的 `Group*View.vue` + `ChatComposer.vue` + `ChannelSettingsPanel.vue`、
`sidebar-right` 的 `Rail{Assistant,Tasks}Panel.vue`、`chat-dialog` 的 `AgentSwitchChip.vue` + `ToolCallCard.vue` + `workspaces.ts`、
`llm-call` 的 `gene-loader.ts` + `gene-retrieval.ts` + `ask-user-tool.ts` + `subagent-tool.ts` + `remote.ts`。
迁完 R8 全绿 ⇒ 「`src/components/` 与 `src/runtime/` 里再也没有只属于某一个节点的代码」。

仍未收拢且**不该**收拢的两类，写清在此以免下轮误判：
1. `src/workflow-engine/node-executors.ts` 里 24 个内置执行器 + `workflow-engine/nodes/{Python,Parameter}Node.ts`
   —— 它们对应的节点类型在 aziya 无定义、无包、`data/` 里也无实例（唯一 `/object_info` 类型只有 4 个，全有包），
   属旧树兜底（导入了带这些节点的旧文档时才用得上）。它们不属于任何包，故 R8 不判红；要清掉它们得先由用户拍板「不再兼容旧文档」。
2. `runtime/executors/` 其余工具与 `runtime/agent/*` —— 被后端 `/api/agent/tool` 等包外路径消费，属真共享。

---

## 6. 板块外观与交互标准（`Board.vue`，2026-10-05 ）

这一节只管一件事：**同一个动作在十块板里必须长成同一个样子**。数值一律不抄在这里 ——
尺寸/字号/圆角的真值只有两处（`src/node-editor/cap-board-skin.css` 的 `--azb-*` 与
`src/styles/typography.css` 的字阶），CLAUDE.md §2.8 / §2.8b 管落点分工；写在这里就是
第三份真相源（§0 硬规则 2），而这份文档下面每一条都对应一把能判红的锁。

| 规矩 | 唯一落点 | 哪把锁在管 |
|---|---|---|
| 板块外壳（头栏 / 标题 / 胶囊 / 文字钮 / 主命令钮 / 数据行 / 空态 / 脚栏）只按 `.azb*` 类名命中，**不带宿主作用域前缀** | `src/node-editor/cap-board-skin.css` | `kb-board-skin` ① ② ⑥ |
| 外壳用共用件：`common/BoardShell.vue`（三段壳 + 就地运行钮）、`BoardPill.vue`（六档语义胶囊）、`BoardGuide.vue`（引导式空态：结论 + 为什么 + 一颗 CTA） | `src/node-packages/common/` | `kb-board-skin` ②（只 import 不调用即红） |
| 本板可以有**自己的一档**（分段器、筛选芯片、画布定位覆盖），但必须走令牌取值；给外壳写死一档不在令牌上的数 = 第二实现 | 各板 `<style scoped>` | `kb-board-skin` ⑥（`CHROME_GEOMETRY` 抓几何字面量，且带 `__title-wrap` 这类真差异件的反向对照） |
| 板块吐出的每个类名都得有规则 —— 「有 DOM 没皮肤」= 那一格在页面上是裸的，用户读成「功能没做」 | 皮肤 + 本板样式 | `kb-board-skin` ②、`widget-skin` ① ⑤、`port-shape` ③ |
| 新写的行**不写颜色兜底**（`var(--x, #…)` 是 R16 漂移账的形状；兜底必与某一档真值不等） | 令牌表 `src/styles/alpha-design-tokens.css` | `design-token-audit`（R16 预算只许减） |
| 板块里**不写字号**（连 `font: 12px/18px …` 这种"计算值刚好等于某一档"的写法也不算）：界面文本走 `--an-text-*` / 打包的 `--an-font-*`（六档跟着用户「设置 → 字号」动，写死就不动），而 **v-html 那一大篇文档正文**只加一个类名 `cap-md-doc` —— 文档阶的数值与它的唯一消费处各只有一个 | `src/styles/typography.css` §2（UI 阶）§3（文档阶）+ `src/styles/chat-markdown.css` 的 `.cap-md-doc` | `kb-board-skin` ⑦（§3 每条令牌都被读 / 标题阶必须是比值不许 px / `.cap-md-doc` 必须排在气泡那一阶之后 / 板块 style 段零字号字面量 / 全包不许再长出第二套 h 阶） |
| 节点说明只有一颗问号、正文写 Markdown，且 `canvas.description` 与 `node.json` 的 `description` 逐字相同 | `components/help-tip.ts` + 各包两处声明 | `kb-board-skin` ④（存量 38 格只许减的冻结账）、`help-tip` |
| 「就地运行本节点」只有一个口（自动补跑全部上游 = 引擎的 `targetIds` 语义），板块不自拼第二份运行逻辑 | `common/board-run.ts` | `kb-port-priority` ⑥、`task-chain-*` 各自的行为例 |
| 一份执行器的**浏览器侧与后端侧必须共读同一判据**：参数「听端口还是听面板」尤其如此（两侧各写一遍 `??` 的顺序，就是画布跑 50 篇而机器面跑 5 篇） | `src/workflow-engine/port-priority.ts` | `kb-port-priority` ① ② ③ ⑤ |
| 节点跑出来的结果得有 UI 落点：读 `ui.executionResults.get(nodeId)` 时**说清是哪一轮的**，与「现读 REST」并存时不许混进同一张列表 | 各板 + `ui-store` | `kb-port-priority` ⑥（含「没跑过那一行不许出现」的反向例） |
| 动作菜单与「选一个值」的浮层是两种物体，不并入同一套皮肤（分隔线 / 图标 / 危险项是菜单的语言）。**动作菜单全仓也只有一套**：`menu-render.ts` 的项结构 + `menu-schema.ts` 的形状 + `menu-position.ts` 的夹紧判据 + `menu-style.ts` 注入的 `.alpha-context-menu`（顶栏、画布三类菜单、kb 清单那一行的右键都吃它）—— 再画一块浮层就是第二种间距与第二种 hover，而没人会说「这两处的菜单不是一个东西」。板块要挂菜单的现成形状见 `kb-doc-list/DocRowMenu.ts`（含**为什么是 `.ts` 而不是模板**、以及**为什么必须 `Teleport` 到 body**：挂在 dock 面板的 `overflow:hidden` 或带 `transform` 的画布节点里，`position:fixed` 的基准会算错，表现不是"偏一点"而是用户读成「点了没反应」，同一课） | `node-editor/menu-render.ts` + `menu-style.ts` | CLAUDE.md §2.8 规则 5、`widget-skin` ⑤、`kb-doc-menu-wiring` ④ |
| 红色在这个应用里只表示错误：状态色走语义档（`--an-warning` / `--an-success`），「这条是解释」一类不许用危险红 | `BoardPill` 的 `tone` | `kb-board-skin` ③、`takeover` 那组分色锁 |

**加一块新板块的最小清单**：`import BoardShell from '../common/BoardShell.vue'` → 只写本板独有
的 DOM 与 `.cap-<pkg>__*` 局部类 → 数值全部取 `--azb-*` / `--an-text-*` / `--an-font-*` →
渲染 Markdown 正文的那一格加 `cap-md-doc`（不要在本板 style 里排 h1..h6）→
`npx vitest run src/tests/unit/kb-board-skin.test.ts src/tests/unit/widget-skin.test.ts`
两把锁绿，再跑 `npm run verify:nodes`（R16 不许涨）。
