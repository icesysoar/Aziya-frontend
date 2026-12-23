# Aziya × Houdini 化改进里程碑总表

> 这份表回答一个问题：**Houdini 化现在到底做到什么程度了。**
> 之前的三份文档各管一段、且写的都是当时的快照，看不出全局次序：
>   · `docs/aziya-houdini-parity-audit.md`（2026-11-30，**已过期**：当时形状表还是空的、颜色表缺失、测试仅 4 个）
>   · `docs/houdini-node-model-gap.md`（2026-12-01，节点模型五维差距 G1–G10）
>   · `docs/houdini-param-types-gap.md`（2026-12-01，参数类型逐项对照）
>   · `docs/aziya-houdini-parity-h05.md`（**总验收**，逐任务证据台账 —— 台账，不是路线图）
> 本文是**路线图**：把散在各处的差距项按「机制 → 数据 → 消费 → 规范 → 语义」重排成有先后的里程碑，
> 每项标注当前完成度与验收命令。
>
> 读数口径：**全部来自当前代码实测**（证据见 `.scratch/verify-aziya/224500-T15/status-readings.txt`），
> 不引用旧文档里的历史结论。Houdini 侧基准为 Houdini 21.0.440 实测值。

---

## 0. 一句话结论

**机制层与 Houdini 已同构，数据层已镜像，消费链已接完；剩下的是运行时版本别名接线 + 一层本质差距。**

| 层次 | Houdini | Aziya 现状 | 同构度 |
|---|---|---|---|
| 执行机制（cook 模型） | 拓扑/缓存/bypass/冻结/必填口/报错即停 | 全部已对齐（`src/core-execution-engine.ts`） | **~95%** |
| 外观数据 | 36 形状 / 20 族旗标 / 211 类型色 | 已逐点镜像三张表 | **90%** |
| 外观消费 | 形状/旗标/颜色三链都通到瓦片；参数 hint/group/disablewhen 接上控件 | 形状通、旗标通、颜色通（`node-flag-family-wiring.ts` / `node-type-color.ts`）；**版本后缀按干名回落**；**M2-c 接通** | **~95%** |
| 规范（契约） | DialogScript + Help + 命名版本 | contract-11；外观/参数/help 已成文；**每类型版本规则已写进 R15**（装载期别名表未接线） | ~75% |
| 节点语义深度 | 200+ 真实算子、20 年沉淀 | 30 个可用包（24 个 util 纯函数） | **20%（本质差距）** |

**结论**：架构层面已可与 Houdini 同构，且差距的性质变了 —— 剩下的**不是"画得像不像"，是"消费链有没有接完"和"节点本身够不够真"**。
后者只能靠一个个做节点补，前者靠下面 M2/M3 两个里程碑补完。

> **本轮（2026-12-22/23）推进**：M4-a 资产版本化完成（版本核心 + R15 闸 + `shell.agent` 版本 + 落盘往返 + 外观按干名回落）；M3-b 契约版本号有了裁决（不升号，守仓内惯例）；**M2-c 消费断链接通**（hint/disablewhen/group 落到生产渲染器）。下一棒是 M3-a 装载期别名表接线 + 旧版资产提示。

---

## 1. 里程碑总览（依赖顺序，不可跳级）

```
M1 机制对齐      ✅ 已完成（A00–A05 / B01–B05 / C01–C05b）
      ↓
M2 消费链接通    ✅ 三项全通（本轮接通 M2-c）
   ├─ M2-a 颜色表接瓦片      ✅ 已通
   ├─ M2-b 族旗标接瓦片      ✅ 已通
   └─ M2-c 参数元数据接渲染层  ✅ 本轮接通
      ↓
M3 规范补齐      🟡 部分完成
   ├─ M3-a 每类型版本（G7）   ✅ 规则 / 闸 / 运行时别名表与体检已落（包侧实景用例待有）
   └─ M3-b 契约版本号        ✅ 已有裁决：不升号（见下）
      ↓
M4 资产层深化    🔄 进行中
   ├─ M4-a 资产版本化与命名空间  ✅ 已完成（本轮）
   ├─ M4-b 变体模板库            ✅ 本轮完成（shell.agent 三变体 + 属性栏选择器）
   ├─ M4-c 性能与交互打磨        🔄 SVG 减量已落地（DOM −21.6%），交互帧率仍未达 60fps
   └─ M4-d 蓝图 HDA 化            ✅ 三片全部落地（身份/历史/变体/统一资产定义/.azpkg 分发）
      ↓
M5 节点语义深度  🔒 长期（不可靠对齐补，只能靠做节点）
```

> **契约版本号裁决（2026-12-22，M3-b 关闭）**：仓内惯例是**纯加法规则不升版本号，避免存量包 R7 判红**
> —— 逐提交核对，最近 8 个提交（连 commit 名写 "contract-12" 的那次）首屏声明都是 `contract-11`，
> 正文写「contract-12 修订（不升版本号）」；R14 那次修订（2026-12-22 同一天）也是「contract-11 修订（不升版本号）」。
> ⇒ **M3-b 不是"升到 12"，而是"把新规则按修订条目写进 contract-11 的正文"**。
> 本轮 R15 就是这么落的：首屏保持 `contract-11`，正文新增 `### R15` 小节 + 首屏修订条目，
> 32 份包内副本逐字同步（md5 全同）。⚠️ 若日后真要升号，必须同时改 `src/shell-contract-version.ts`
> 与三处锁（`package-doc-d01` / `contract-11-registry` / `contract-template-packaging`）+ 壳自审「契约版本=代码」。

---

## M1 · 机制对齐（✅ 已完成）

**目标**：Houdini 的 cook 模型在 Aziya 落地。**验收：受控进程跑整图 + 两路径输出一致。**

| 能力 | Houdini 对应 | Aziya 实现 | 状态 |
|---|---|---|---|
| 单节点 cook / 依赖关系 | cook 顺序 + 依赖 | 受控进程跑 `executeGraph` + 8 状态唯一判据 | ✅ |
| 同图两路径对照 | — | `localStorage` 开关同进程路由 | ✅ |
| 调度语义（缓存/绕过/静音/冻结/必填/报错即停/部分执行） | 7 语义 | 7 语义 14 用例两路径一致 | ✅with_gaps |
| 取消 / 超时 / 崩溃隔离 | — | runId + 2s 内 AbortError + 死循环可杀 | ✅ |
| 活体进度 | — | value/max/source/node，停止归零 | ✅ |
| 参数控件 | DialogScript | expression/color4/button/separator 等 | ✅ |
| 节点帮助 | Help 段 | 四段结构（用途/参数/输入输出/例子），三处可见 | ✅ |

**证据**：A00–A05、B01–B05、C01–C05b（`.scratch/verify-aziya/001040-A01` 起各目录）。

---

## M2 · 消费链接通（🟡 三项通、**一项断**）

> Houdini 的核心机制是「三层解耦」：几何层（形状数据）→ 语义层（族旗标）→ 类型层（类型→形状/颜色映射）。
> **数据在内存里躺着不算做到 —— 必须有消费者接上画布。**
> Aziya 三张表全部已镜像（Houdini 侧实测 36/20/211），但历史上曾长期零消费者；现已补上两条半。

### M2-a 颜色表接瓦片（✅ 已通）

- **差距来源**：`docs/houdini-node-model-gap.md` G1（当时「仅被自身测试 import」）。
- **现状**：`src/node-type-color.ts` 提供 `resolveNodeColor`（用户选色 > 包声明色 > Houdini 类型色 > null），
  `src/node-registry.ts:697` 已消费，落到节点 `--node-color`。
- **边界（用户 v25 裁定，硬约束）**：类型色**只供图标/端口点色**（`--node-color`），
  **绝不碰板体底色**（`--node-bg`）；板体素板，唯一染色源是双层菜单第二排 `data.bgColor`。
- **验收**：`npm run gate:aziya` → `appearance-c05a` / `appearance-c05b` 判绿。

### M2-b 族旗标接瓦片（✅ 已通）

- **差距来源**：同上 G2（当时族表零消费者）。
- **现状**：`src/node-flag-family-wiring.ts` 接线层，让**显示与点击读同一张族表**；
  `src/node-tile-view.ts:92-93` 消费显示，`src/node-registry.ts:616` 消费点击。
- **纪律**：族里出现本仓没实现的旗（debug/material/render）时返回 `null` 并**点名理由**，不静默回落。
- **验收**：同上。

### M2-c 参数元数据接渲染层（✅ 本轮接通）

- **差距来源**：G10 + `docs/houdini-param-types-gap.md` §4。
- **现状（实测校正）**：解析层 `src/node-param-plan.ts`（`planParamRows`）早就消费了
  `hint`/`group`/`disablewhen`/`bind`/`expression`，但**只有单测在调，零生产消费者**；
  真正给画布与属性栏渲染控件的 `src/node-widget-renderers.ts` `createWidget` 只读
  `disabled = connected`，契约 §13.2 写的 `hint`/`disablewhen`/`bind` 全部被忽略。
  ⇒ 包作者写了这些字段，**画布和属性栏上看不到任何区别**。
- **本轮接通（2026-12-23）**：
  1. `createWidget` 消费 `hint`（无 `help` 时落 `title` 悬浮提示，**`help` 优先不覆盖**；`directory`/`separator` 不劫持 `title`）；
  2. `createWidget` 消费 `disablewhen`（`isParamDisabled` 同源判据：同节点 widget 严格相等、多条件 AND、与连线/锁态叠加任一命中即禁用，**仍显示不隐藏**）；
  3. `group` → `data-group` 落控件根，属性栏 `node-content.ts` 每个新分组插一条分组头（`.node-content__group`，只借既有 token）；
  4. `bind` 不进控件 props（契约口径，仍随 def 透传执行层）；`hint`/`disablewhen`/`group`/`bind` 均不污染控件 props。
- **验收**：新增 `src/m2c-widget-meta-render.test.ts`（11 个渲染层用例），`src/param-meta-c02.test.ts`（10 个解析层用例）全绿；`npm run gate:aziya` 纳入该文件。

---

## M3 · 规范补齐（🟡 部分完成）

### M3-a 每类型版本（G7）—— ✅ 规则 / 闸 / 运行时别名与提示已落

- **Houdini 怎么做**：`Sop/switch::2.0` —— **版本写在类型名里**，改名/升版是类型身份的一部分。
- **Aziya 现状（2026-12-23 更新）**：
  - 规则面：`src/shell-asset-version.ts` + 契约 **R15**（形态、归属按干名、逐字一致）+ 外观三表按干名回落；
  - 闸面：`src/shell-package-contract.ts` 判非法版本后缀与归属越权；
  - 运行时：`src/shell-asset-version-runtime.ts` 在载图时从已登记定义同步版本表（最高版为当前、旧版收成别名），
    `auditAssetVersions` 经 `composable-use-workflow-loader.ts` 在载入后播报「文档用的是旧版资产 / 旧版类型引用」，
    **如实播报、不静默改写文档**（超过 3 处折叠计数，不刷屏）。
- **仍待实景验证**：仓内现有 0 个包使用 `::` 版本后缀，因此「同一包声明多个版本类型 → 旧引用解析」的
  真实包端到端尚未在装机态跑过；包侧要真正用起来，需在 `manifest.types` 同时声明新旧版本并注册同名类型。
- **按设计不做**：壳内置类型的版本别名引用（如 `shell.agent::1.0.0`）仍判红 —— 壳内置资产的版本记在
  `data.assetVersion`，运行时没注册带后缀的壳内置类型名，放开会出现「闸过但节点隐形」。
- **验收**：`src/m3a-asset-version-audit.test.ts`（10 例）+ `src/shell-asset-version.test.ts`（20 例）
  + `src/contract-r15-asset-version.test.ts`（10 例）全绿；`npm run gate:aziya` 纳入三组。

### M3-b 契约版本号 —— ✅ 已有裁决（不升号）

- **现状**：contract-11（`src/shell-contract-version.ts` 实测），规则 R1–R16（R15 已补）。
- **裁决**：**不升号**。仓内惯例是纯加法规则不升版本号（逐提交核对 + R14 先例，见 §1 方框）。
  本轮 R15 以「contract-11 修订（2026-12-22，不升版本号）」的形态写进正文，32 份包内副本逐字同步。
- **纪律**：契约版本只认首屏「契约版本：contract-N」声明行（R7 + `declaredContractVersion`）。

---

## M4 · 资产层深化（🔄 进行中 —— M4-a 本轮完成）

> M1–M3 是「让节点系统本身专业」。M4 是「让资产（通用 Agent 数字资产）本身专业」——
> 对应 Houdini 的 **HDA 资产层**：HDAs 有独立命名空间、独立版本、可变体（variant）、可被打包分发。

### M4-a 资产版本化与命名空间（✅ 本轮完成）

- **Houdini 怎么做**：HDA 资产有**自己的命名空间**（`Sop/xxx::2.0` 式的类型身份）与**独立版本**，
  资产可并存多版本；节点库清单（`OPlibraries`）决定装了什么。
- **Aziya 现状（实测）**：`shell.agent` 已有壳保留命名空间（`shell.` 前缀，R14 强制包不得占用），
  但**没有资产版本字段**（`assetVersion` 零命中）→ 资产改版时无法表达"这是 v2 的资产"。
- **本轮交付（2026-12-22）**：
  ① `src/shell-asset-version.ts`（新）：版本解析 / 命名空间 / 干名 / 版本比较 / `AssetVersionRegistry`（旧版本收成别名、`resolve` 如实报未登记）；
  ② `shell.agent` 登记版本 `1.0.0`（def + 实例 `data.assetVersion`）；
  ③ `assetVersion` 落盘往返（`wf-workflow-storage` 读写两份白名单 + `graph-plain` 的 `PLAIN_NODE_DATA_KEYS`）；
  ④ 契约 **R15**（形态非法判红、归属按干名判、声明与引用逐字一致）+ §14.2/§14.3/§14.4 改写；
  ⑤ 外观三表（形状 / 族旗标 / 类型色）按**干名**回落 —— 版本不参与外观判定；
  ⑥ 32 份包内契约副本逐字同步（md5 全同）。
- **未落地（属 M3-a）**：装载期别名表接线、旧版资产提示、壳内置类型的版本别名引用（现按设计判红）。
- **证据**：`.scratch/verify-aziya/225800-M4a/EVIDENCE.md`。

### M4-b 变体模板库（✅ 本轮完成）

- 同一资产的不同配置预设（如"研究型 Agent"/"写作型 Agent"/"代码型 Agent"）作为**模板**沉淀，
  选板块 + 配参数一键切换，而不是每次手搭。
- **本轮交付（2026-12-23，`.scratch/verify-aziya/004500-M4b/EVIDENCE.md`）**：
  ① `src/shell-asset-variants.ts`：通用 `AssetVariant` / `validateAssetVariant` / `AssetVariantRegistry`（按干名索引、版本过滤、重复 id 判红）与纯函数 `applyAssetVariant`（只改 `widgetValues`/`variantId`/`assetVersion`，不碰身份）；
  ② `shell.agent@1.0.0` 三种内置变体（`agent.research` / `agent.writing` / `agent.coding`），板块全取自 `AGENT_BOARD_CATALOG`、参数全取自 `shellAgentDef`；
  ③ 节点模式右栏（`ui-RightPanel.vue`）与应用态配置表单（`node-content.ts`）均接出变体下拉，走 `onApplyAssetVariant` → `patchNodeData` 唯一写通道，一次原子落盘并标脏；
  ④ 新增 `src/m4b-asset-variants.test.ts`（14 例）纳入 `scripts/aziya-gates.mjs`；隔离 Electron 副本真机点击「代码型 Agent」后经 `shell_snapshot` 核实 `variantId`/`assetVersion`/参数全部落到图数据。
- **未扩契约**：外置 v2 包声明自定义变体需另起一票（契约 + schema + 32 份副本），本票不越界。

### M4-c 性能与交互打磨（🔄 结构性减量已落地，交互帧率仍未达 60fps）

- T13 真机读数：1000 节点 静止 60fps / 交互 43.83fps 均值（P95 50.1ms，最大 133.4ms）。
  交互态未达 60fps，帧时间 P95 50ms 偏高 —— 这是可量化的打磨目标。
- **2026-12-23 A/B 实测（`.scratch/verify-aziya/002100-M4c/EVIDENCE.md`）**：
  - VueFlow `onlyRenderVisibleElements: true` 把 DOM 从 41602 压到 3478，但静止 60→44.52fps、交互 P95 66.6→99.8ms、zoom=0.2 静止 53.06→23.36fps；
    根因是 `getNodes` computed 每帧 O(N) 重算 + 挂载/测量抖动。**已 revert，不留代码改动**。
  - CSS `contain: layout style paint` / `content-visibility: auto` 能把交互推到 ~53fps，但**裁掉端口轨与节点标题**（视觉不可交付）；
    `will-change: transform` 与 `contain: layout style` 三轮 paired A/B 增益落在噪声内。
  - CPU Profile：54.3% 原生布局/绘制、约 15% Vue 响应式；单节点约 38 个 SVG/DOM 元素，1000 节点 ≈ 3.86 万元素。
  - **结构性改造第一步已落地（`.scratch/verify-aziya/012424-M4cStructural/EVIDENCE.md`，commit `543c9f6`）**：
    单节点切线 4 条 `<line>` 合成 1 条 `<path>` + 四槽旗标事件委托与单枚 `<title>`；1000 节点整页 DOM 41602→32612（−21.6%），zoom=0.2 静止 53.06→59.5fps，视觉和四槽交互真机核验通过；
    但连续交互 3 轮均值 36.55fps（基线 40.97fps，噪声内无可靠增益），**仍未达 60fps**。
  - **后续要达 60fps 仍需更深结构改造**：自研保留尺寸缓存的视口裁剪 / 隔离 `flowViewport` 的父级重渲染域。

### M4-d 蓝图 HDA 化（✅ 三片已落地）

- **第一片（不动包契约，`.scratch/verify-aziya/020032-M4d1/EVIDENCE.md`）**：
  ① 蓝图资产身份与历史版本表：归属前缀（shell. 保留）、语义化版本（复用 R15 形态）、整数版本↔资产版本一一对应、旧版不可改可回退任意历史版本；存量蓝图无 __hda 照常水合升级回退；同名不同归属必须写全名，裸名歧义不再猜。
  ② 蓝图变体：属性栏「变体模板」复用 AnSelect，切换走 patchNodeData 唯一写通道并标脏，参数键换算成壳端口 id，不动身份与共享定义。
  ③ 参数元信息：测试锁定 collectBlueprintParams 完整继承 hint / disablewhen / group 且 planParamRows 生效。
  ④ 后端边界实测：/api/subgraph/save|sync 白名单会剥掉未知顶层字段，元数据封在 params.__hda 保留格随唯一写通道走；待后端源码纳入本仓后可提升为一等字段。
  ⑤ 右键菜单已从 bpHistory 生成任意历史语义版本的只读回退项（去重掉与旧版快照/当前版本重叠的项，升级提示清掉后依然可用），老蓝图仍走原单份 bpPinned 回退；回退/升级同步 bpAssetVersion；`src/m4d-history-menu.test.ts` 锁定菜单行为，隔离真机点击已验证 v4→1.1.0 回退（见第二片证据 §4）。
- **第二片（已落地，`.scratch/verify-aziya/021811-M4d2/EVIDENCE.md`）**：`src/blueprint-asset-unify.ts` 把用户蓝图与包内复合节点 subgraph 归一成同一资产定义形状，共用版本别名表与变体注册表；属性栏同一「变体模板」行服务两种来源，真机验证通过；§9 C1–C5 与 subgraph-run 执行语义不变。
- **边界**：两处存量存储格式未改，后端白名单仍剥未知顶层字段；待后端源码纳入本仓后可把 `params.__hda` 提升为一等字段。
- **第三片（用户已授权，已落地，`.scratch/verify-aziya/074516-M4d3/EVIDENCE.md`）**：R16 纯加法契约（首屏仍 `contract-11`，33 份副本逐字同步）；`npm run pack:blueprint` 可把单份蓝图包成合规 `.azpkg`；导入校验 `shell.` / `user.` 保留归属、内部依赖声明与缺依赖判红（不静默悬空）、语义版本撞版本（新增/跳过/升级入史/降级与同版冲突须 force）；蓝图按 `/api/subgraph/*` 同一写通道合并；真机导入后上屏与变体点击已验证。

---

## M5 · 节点语义深度（🔒 长期，本质差距）

**Houdini 20 年沉淀的 200+ 真实算子、成熟参数体系、真实用例 —— 这一层可靠对齐补，只能靠一个个做节点。**
当前 30 个可用包里 24 个是 util 纯函数（text/json/array/num/date/url/hash），
覆盖的是"通用数据处理"，不是"领域算子"。这是**唯一**无法靠机制与规范补齐的差距。

---

## 2. 当前缺口登记表（42 条，指向下一步）

`docs/aziya-baseline-gaps.json` 共 42 条。要点：

| 类别 | 条数 | 处置 |
|---|---|---|
| 注释节点数据模型（`gap-f02-comment-node`） | 1 | 真缺口，需建模 + 渲染消费者 + 往返不伪造 |
| 用户 WIP（`node-packages/registry.json` 等） | 5 | 用户侧，Agent 不动 |
| 其余机制/数据缺口 | 36 | 多数因 T12 扩量达标已消除登记条件，剩余随 M2/M3/M4 逐项收口 |

**新登记（本轮）**：
- `gap-m2c-param-meta-not-consumed` —— 契约写了 hint/group/disablewhen，渲染层不消费。
- `gap-m3a-per-type-version` —— 无每类型版本机制。
- `gap-m4a-asset-version` —— `shell.agent` 无资产版本字段。

---

## 3. 验收命令（Houdini 化各里程碑共用）

```bash
npm run gate:aziya                 # 契约/外观/端口/槽位积木判据（10 文件 60 测）
node src/dev-vitest-run.ts         # 全量单测
npm run typecheck                  # 全量类型检查
node scripts/aziya-baseline-verify.mjs   # 底账复算（nodes/packages/workflows/gaps 读数）
```

---

## 4. 与旧文档的关系

| 文档 | 定位 | 处置 |
|---|---|---|
| `docs/aziya-houdini-parity-h05.md` | **总验收台账**（逐任务证据） | 继续维护，本次补记 T15 升级安装修复 |
| `docs/aziya-houdini-parity-audit.md` | 2026-11-30 快照 | **已过期**，本文取代其路线图职能（其 D1–D7 结论已被后续修复推翻） |
| `docs/houdini-node-model-gap.md` | G1–G10 差距清单 | 作为本文 M2/M3 的**来源**，状态以本文为准 |
| `docs/houdini-param-types-gap.md` | 参数类型逐项对照 | 作为本文 M2-c 的**来源**；其结论（expression/color4/button/separator 已补）仍然成立 |
