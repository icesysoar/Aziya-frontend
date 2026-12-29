# 板块外观自定义系统 · 规格（草案）

- 起草：2026-12-29（**已拍板**，四条决定见第 10 节）
- 适用范围：壳工作台四类规范板块（会话列表 / 主对话 / 输入栏 / 上下文侧栏）的外观自定义
- 唯一来源（改值必须同步这些文件，否则本文件失真）：
  - 数据形状与清洗：`node-packages/h6-canonical-nodes/block-appearance.mjs`
  - 预设与元素签名：`node-packages/h6-canonical-nodes/preset-styles.mjs`
  - 渲染消费：`src/workbench-panels.ts`
  - 编辑器 UI：`src/ui-BlockAppearanceEditor.vue`
  - 用户自建内容的现成先例：`src/core-custom-theme.ts`、`src/core-user-settings.ts`
- **现状快照日期 2026-12-29**：写本文件时 `boards.mjs` 与 `src/h6-block-appearance-render.test.ts` 尚有未提交改动（槽位布局接线收尾）。第 1、5 节的「现状」描述以快照日为准，实施前须重新核对行号。

---

## 0. 一句话

现在的外观编辑器有八个分区，但**同一件事能在三四个地方改**。本规格做两件事：

1. 把「一件事只有一个地方能改」定成规矩（第 2 节四层模型 + 第 5 节迁移映射）；
2. 把顶排那五个预设收敛成一个中性底子（第 3 节），并给用户一个能存自己模板的库（第 4 节）。

---

## 1. 现状：八个分区各管什么

| # | 分区（编辑器锚点） | 数据键 | 管什么 |
|---|---|---|---|
| 1 | 基底预设 `data-bae-section="base"` | `descriptor.base` | 选哪套预设当底子 |
| 2 | 积木 / 零件 `="parts"` | `descriptor.parts` | 板块用哪些零件 |
| 3 | 控件 `="controls"` | `descriptor.controls` | 控件显隐 + 上下顺序 |
| 4 | 输入栏槽位布局 `="composer-layout"` | `descriptor.layout.slots` | 六个控件落哪个格子 |
| 5 | 菜单顺序与显隐 `="composer-menus"` | `descriptor.menus` | 菜单项顺序 / 显隐 / 文字 |
| 6 | 元素级混搭 `="elements"` | `descriptor.elements` | 单个元素跨预设取形 + 位置 + 文字 + 样式 |
| 7 | 几何与布局 `="geometry"` | `descriptor.geometry` | 对齐 / 间距 / 内边距 / 高度 / 圆角 |
| 8 | 样式 `="style"` | `descriptor.style` | CSS 变量 + 裸 CSS |

**重叠在哪**（这是用户说「蛮乱的」的具体所指）：

| 一件事 | 现在能在几处改 | 分别是 |
|---|---|---|
| 位置 / 顺序 | **4 处** | 控件上下箭头、槽位格子、几何层的「对齐」、元素级 `position` |
| 外观 | **3 处** | 几何层（尺寸/圆角）、样式层（变量+裸 CSS）、元素级 `geometry`/`style` |
| 显隐 | **2 处** | 控件层、菜单层 |
| 文字 | **2 处** | 菜单项 `label`、元素级 `text` |
| 「用哪套预设」 | **2 处** | 基底预设下拉、元素级「来源」下拉 |

---

## 2. 四层模型：一件事只有一个家

把八区按「用户在心里问的问题」归成四层。**每层一个入口，跨层不重复。**

| 层 | 用户问的问题 | 收拢进来的东西 | 数据键 |
|---|---|---|---|
| **结构** | 它在哪、谁先谁后、要不要出现 | 槽位格子、控件顺序、显隐开关、菜单顺序 | `layout` / `order` / `hidden` |
| **形态** | 多大、多圆、多密、什么色 | 整块对齐；geometry 五输入（gap/padding/height/radius/radius-custom）删除（无消费方）；skin-tier 选择器删除，密度只保留结构区 density 单控件 | `geometry` |
| **内容** | 显示什么字、什么图标 | 文案写入被消费的 `text.<key>`（与 parts.mjs resolveBoardStyle 的 put() 映射对齐）；图标子行删除 | `text`（写）/ `content`（只读兼容） |
| **行为** | 鼠标上去怎样、点了怎样 | 悬停反馈、点击态 | `behavior`（新增，当前为空占位） |

**接线口径（已拍板）**：编辑器不再写 `content.labels` / `content.icons`，标签改写入被消费的 `text.<key>`（与 parts.mjs resolveBoardStyle 的 put() 映射一一对应），图标子行删除——旧文档已存的 `content.*` 键仍然可读（block-appearance.mjs 归一化保留 `labels` / `icons` 两类映射键），标注为**只读兼容**。形态层删除 geometry 五输入（gap/padding/height/radius/radius-custom，无消费方）与 skin-tier 选择器，密度只保留结构区 density 单控件——旧文档的 `skin` 值由既有归一化（skinTierOf）兜底，无需迁移。

**样式层（CSS 变量 + 裸 CSS）不进四层**，它是形态层的逃生舱，单独放，并在界面上标注：「用了裸 CSS，就别再指望形态层的滑杆能盖住它」。

**归属裁决规则**（新增属性时按此判，避免又长出一个第五处）：

- 能表达成「放进哪个格子 / 排第几 / 出不出现」→ 结构
- 能表达成数字或长度（px、比例、色值）→ 形态
- 能表达成字符串或图标 id → 内容
- 表达的是「对输入的反应」→ 行为
- 以上都套不进去 → 样式层逃生舱，且必须在界面标注

---

## 3. 预设收敛：五套删到一个中性底子

### 现状（实测，非推测）

- `descriptor.base` **是被消费的**，但只在你没单独调过的元素上生效——它是个兜底源，不是模式开关（`block-appearance.mjs` 的元素解析段：`from = entry.from || base`）。
- 切换预设**不会覆盖**你已做的改动：编辑器切预设只写 `descriptor.base` 一个字段，别的不动。

也就是说：用户担心的「切预设会冲掉我的调整」这件事**本来就不存在**。但界面把它摆成顶部第一个下拉，还是在传达「这是个模式」。

### 改成（2026-12-29 用户拍板：五套全删，只留一个中性底子）

1. **撤掉顶排「基底预设」下拉**（编辑器第 1 区）。
2. **不再提供「选起点」这一步**。五套预设的取值收敛进一个中性底子，新建板块直接从它开始。
3. **存量板块要迁移**：描述符里已有的 `base` 字段展开成显式的元素取值，迁移必须幂等（跑两次结果一样）。迁移完 `base` 字段删除。
4. 之后改任何一处都只影响这个板块。

**代价（须认）**：新建板块没有五个现成样子可选了，每个都从空白调。想要某个产品的样子，靠第 4 节的模板库存下来复用。

**元素级「来源预设」下拉一并撤掉**：收敛之后每个元素自带取值，不需要再指来源。

**实施约束**：`preset-styles.mjs` 这个**文件不能删**。`src/h6-v19-hda-invariant.test.ts` 与 `src/h6-v13-boards.test.ts` 都断言它存在，删了直接红。只能收敛它的内容。另外 `src/h6-v13-boards.test.ts` 里有断言具体预设标签名的行，要跟着改。

---

## 4. 模板库：存成自己的，跨板块套

### 不另起炉灶，照仓里现成的两个先例做

| 先例 | 它解决了什么 | 我们抄哪一段 |
|---|---|---|
| `src/core-custom-theme.ts` | 用户自建皮肤：存在 user-settings 文档里、带清洗、带导出/导入 | 数据形状 + `sanitizeCustomThemes` 的清洗写法 + `buildThemeFile`/`parseThemeFile` |
| `src/core-template-store.ts` | 用户自建图模板：localStorage 镜像 + 服务端 upsert-by-id | 「同 id 覆盖」的写口语义 |
| `src/core-user-settings.ts` | 落盘管道：登记一个键即得磁盘持久化 + 600ms 防抖上行 | 把新键登记进 `USER_SYNC_KEYS` |

### 数据形状（2026-12-29 用户拍板：不限板块类型）

```
AppearanceTemplate {
  id: string          // 同 id 覆盖
  name: string        // 用户起的名
  descriptor: { ... } // 收敛后的描述符，不含 base
}
```

**没有 `scope` 字段**：任何模板可以套到任何板块。代价是套用时必须逐项校验，见下。

### 落盘与清洗

- **落盘**：新键登记进 `USER_SYNC_KEYS`（`src/core-user-settings.ts`），走既有管道，不自己写 localStorage。
- **清洗**：仓里**没有通用校验库**，各模块手写（`sanitizeCustomThemes`、`validateAppPanelRegistry`、`cleanStatusValue` 都是各写各的）。本模块照 `sanitizeCustomThemes` 的写法手写一个，**不要引入新依赖**。坏数据返回空，不抛。

### 跨板块套用的坑（必须处理）

输入栏的槽位白名单（`COMPOSER_SLOT_IDS`）跟其他板块不一样。模板套到目标板块时：

- 槽位 id 不属于目标板块白名单 → **丢掉并提示**，不能静默套坏；
- 控件 id 不在目标板块控件表里 → 同上；
- 提示文案要点名是哪几项被丢了，不能只说「部分不适用」。

### 导出 / 导入

照 `buildThemeFile` / `parseThemeFile` 的形状做，文件走 `src/doc-io-standard.ts` 盖版本章（`stampDocFormat` / `checkDocFormatVersion`），这样将来格式升级有统一的拒绝口。

---

## 5. 迁移映射表

「现状」列以 2026-12-29 快照为准。

| 现状位置 | 现状键 | 归到哪层 | 迁移后键 | 备注 |
|---|---|---|---|---|
| 基底预设下拉 | `base` | — | **删除** | 存量 `base` 拍平成显式元素值后删除（第 3 节） |
| 积木 / 零件 | `parts` | 结构 | `parts` | 不动 |
| 控件·显隐 | `controls[].hidden` | 结构 | `hidden` | 从控件层抽出，集中到结构层 |
| 控件·上下箭头 | `controls[].order` | 结构 | `order` | 与槽位格子合并成「结构」一个入口 |
| 槽位格子 | `layout.slots` | 结构 | `layout.slots` | 不动（已是结构层） |
| 菜单·顺序/显隐/文字 | `menus[]` | 结构 + 内容 | `menus[].order/hidden` + `menus[].label` | 顺序显隐归结构，文字归内容 |
| 元素级·来源下拉 | `elements[].from` | — | **删除** | 拍平后不需要 |
| 元素级·位置 | `elements[].position` | 结构 | 并入 `layout` | 见第 6 节「位置四合一」 |
| 元素级·几何 | `elements[].geometry` | 形态 | `geometry` | 每元素合并为一张卡（形状/高度/宽度/转义口径同卡） |
| 元素级·样式 | `elements[].style` | 样式 | `style` | 逃生舱 |
| 元素级·文字 | `elements[].text` | 内容 | `text.<key>` | 与 parts.mjs resolveBoardStyle 的 put() 映射对齐；旧 `content.*` 键只读兼容（归一化保留） |
| 几何与布局 | `geometry` | 形态 | `geometry` | 编辑器五输入（gap/padding/height/radius/radius-custom）删除（无消费方）；skin-tier 选择器删除，密度只保留结构区单控件；旧 `skin` 值由既有归一化兜底 |
| 样式 | `style` | 样式 | `style` | 不动 |

---

## 6. 位置四合一（最乱的一处，单独说）

现在「把那个框挪个地方」有四条互不相通的路：

| 路 | 粒度 | 实际效果 |
|---|---|---|
| 控件上下箭头 | 整行 | 真的换顺序，渲染时消费 `order` |
| 槽位格子 | 单个控件 | 真的落格，拖拽交换 |
| 几何层「对齐」 | 整块 | `align-self`，只是把整块推左/推右/居中 |
| 元素级 `position` | 单个元素 | **只是轻微推一下**：`align-self` + `margin-inline-start:auto`，不是真摆放 |

第四条是用户抱怨「没办法调整位置」的直接原因——它叫 position，但做不到 position 的事。

**裁决**：元素级 `position` 撤掉，它的职责并进槽位格子（结构层）。整块的对齐留在形态层，改名叫「整块对齐」以免和单个元素的位置混淆。

---

## 7. 删除清单

每条撤掉的东西都必须给出替代路径，不允许「撤了就是撤了」。

| 撤掉 | 为什么 | 用户怎么达到同样效果 |
|---|---|---|
| 顶排「基底预设」下拉 | 数据源伪装成属性维度 | 存量板块已拍平进描述符；新板块从中性底子开始 |
| 元素级「来源预设」下拉 | 同上 | 拍平后不需要；想借别的板块的形状走模板库 |
| 元素级 `position` | 做不到它承诺的事（见第 6 节） | 用槽位格子拖 |
| 「皮肤」自由文本框 | 它是活的（映射成 `data-wb-skin`，三处消费），但没有任何校验，填 `asdf` 也照收 | **已拍板**：并进形态层，改成具名档位（`compact` / `standard` / `spacious`）。旧值先照收不报错，给一个版本的过渡期。接线定稿：档位选择器已从形态层删除，密度只保留结构区单控件；旧 `skin` 值由既有归一化（skinTierOf）兜底 |

---

## 8. 三条实测结论（写进规格以防重蹈）

这三条都是本次梳理中**实测推翻了我自己的先验判断**得出的，记下来避免后来人重复踩：

1. **切预设不覆盖用户改动。** 编辑器的切预设处理只写 `descriptor.base` 一个字段，别的不动。
2. **`descriptor.base` 是被消费的，不是死字段。** 它只作为「没单独调过的元素」的兜底源参与解析。所以撤下拉 ≠ 撤字段——字段的语义要改，不是删。
3. **「皮肤」文本框是活的。** 它被映射成 `data-wb-skin` 属性，有三处消费点。但清洗只做了长度截断，没有取值校验。

> 教训（写给后来人）：这三条我一开始全判错了，原因是**只读了编辑器那一侧，没追到渲染侧**。判断一个字段死没死，必须两头都查：定义处、清洗处、消费处、界面入口，四条通道全查完才能下结论。

---

## 9. 范围外

| 项 | 为什么不在本规格内 |
|---|---|
| 下拉控件形态统一 | 仓里至少四处独立实现，是另一条线（缺口编号 G-DROPDOWN-4X） |
| Orca 工作流兼容 | 仓内零命中，缺参照物，无从对齐（缺口编号 G-ORCA-REF） |
| codicon 字体图标池 | 用户限定图标只取「手绘池 + 原版池」两池 |
| 模板导出成文件 / 从文件导入 | 本轮只做存进设置、跨板块套；导出导入留到下一轮 |

---

## 10. 已拍板（2026-12-29）

四条决定，以及每条带来的实施约束：

| # | 问题 | 决定 | 实施约束 |
|---|---|---|---|
| 1 | 「皮肤」自由文本框怎么处理 | **已定：皮肤并入形态层做具名档位**（`compact` / `standard` / `spacious`） | 撤掉自由文本框，三处消费点认的是 `data-wb-skin` 的值，改档位名要同步；旧值给一个版本的过渡期，别一刀切 |
| 2 | 模板能不能跨板块套 | **已定：模板不限板块类型，任意模板可套任意板块** | 没有 `scope` 字段。套用时必须逐项校验目标板块认得的键，丢弃项点名列出键名，不许静默吞 |
| 3 | 五套预设还维护吗 | **已定：五套预设全删，只留一个中性底子**（`PRESET_IDS=['neutral']`，`PRESET_LAYOUTS` 保留五套槽位兼容数据） | 存量板块的 `base` 要拍平迁移（幂等）；`preset-styles.mjs` 文件本身不能删，两处不变量守卫断言它存在；历史五套名字仅作兼容槽位布局键留在 `PRESET_LAYOUTS` |
| 4 | 行为层做不做 | **已定：做，加悬停与点击态**（`behavior.hover` / `behavior.active`，走 `--an-*` 变量） | 这是新增渲染面，不是改现有控件；色值不许写死，走既有 `--an-*` 变量；没有 `behavior` 层时输出必须为空串，保证现有外观不变 |

第 2、3、4 条都比我原本推荐的做法更激进。第 3 条代价最大：新建板块没有现成样子可选，每个都从空白调，想要某个产品的样子只能靠模板库存。

---

## 11. 验收标准

1. 编辑器里**任何一件事只有一处能改**：用第 5 节迁移表逐行核对，每行在新界面上有且只有一个入口。
2. 顶排不再有「基底预设」下拉；存量板块描述符里不含 `base`（已拍平成显式元素值）；新板块从中性底子开始。
3. 元素级不再有「来源」下拉和 `position`；位置调整统一走槽位格子。
4. 用户能把当前板块的外观存成命名模板，套到**任意板块**上，且**刷新后还在**。
5. 模板套到不匹配的板块时，点名列出哪几项被丢弃，不静默。
6. 悬停态与点击态（`behavior.hover` / `behavior.active`，走 `--an-*` 变量）可配置，且在真实板块上看得见效果；没有 `behavior` 层时外观与改动前一致。
7. 第 7 节删除清单里每一条，界面上都找不到原控件，且替代路径可用。

> 模板的导出成文件与从文件导入**不在本轮验收内**，已移入第 9 节范围外（属范围外项，不再作为本轮验收标准）。

---

## 12. 实施切票（已定稿，与编排提示词一致）

按「能独立验收」切，不按文件切。同一波内写的文件互不重叠，这是并行的前提：

| 波 | 票 | 内容 | 独占写的文件 | 依赖 |
|---|---|---|---|---|
| 1 | T1 | 描述符扩层：加 `content` / `behavior` 两层清洗，`skin` 改具名档位，`position` 标废弃。**只做加法**，现有键照读照写 | `block-appearance.mjs` | 无 |
| 2 | T2 | 预设收敛与存量拍平：五套取值并进中性底子，`base` 展开成显式元素值（幂等），改标签名断言 | `preset-styles.mjs`、`boards.mjs`、新增迁移模块、`h6-v13-boards.test.ts` | T1 |
| 2 | T3 | 外观模板库：存 / 列 / 删 / 套四个动作，不限板块类型，套不上的键列出后丢弃 | 新增 `core-appearance-template-store.ts` 及测试、`core-user-settings.ts` | T1 |
| 2 | T4 | 行为层渲染：读 `behavior` 落悬停与点击态，无该层时输出空串 | `workbench-panels.ts` 及渲染测试 | T1 |
| 3 | T5 | 编辑器四层重排：八区收成结构 / 形态 / 内容 / 行为四入口，撤三个旧控件，加模板存取按钮 | `ui-BlockAppearanceEditor.vue` 及测试 | T1、T3 |
| 4 | T6 | 收口：删 `cleanElementPosition`、`base` 清洗分支、`skin` 旧自由文本路径 | `block-appearance.mjs` | T2、T4、T5 |
| 4 | T7 | 验收对账与文档回写：逐票终态记录落进本文件 | 本文件 | T6 |

第 2 波三张票可同时派出，其余各波串行。每票只跑自己那条验收命令，不跑全树扫描。

---

## 13. 验收记录（T1–T7 终态）

证据源：`.scratch/verify-aziya/20261229-four-layer/T1.log` ~ `T7.log`（逐条读实录，数字均取自日志）；T7 的复验与工作区对账另见 `.scratch/verify-aziya/20261229-four-layer/S6-ACCEPTANCE.md`。

### T1 · 描述符扩层（终态）

- 验收命令：`node src/dev-vitest-run.ts block-appearance`
- 退出码：T1.log 未显式落 `EXIT=` 行；本票 S6 复验该命令 `exit=0`
- 输出摘要：8 个测试文件全过，99 passed / failed=0（14:01:38，13.96s）；含 `block-appearance-layout` 17、`block-appearance` 13、`block-appearance-layers` 8、`block-appearance-elements` 8、`h6-block-appearance-render` 17、`block-appearance-editor` 17、`hda-block-appearance-acceptance` 7、`hda-block-appearance-entry` 12

### T2 · 预设收敛与存量拍平（终态）

- 验收命令：`node src/dev-vitest-run.ts preset-layouts && node src/dev-vitest-run.ts h6-v13-boards`
- 退出码：`exit=0`（两条命令均 `exit=0`）
- 输出摘要：`preset-layouts` 1 文件 7 passed（14:09:43，1.39s）；`h6-v13-boards` 1 文件 8 passed（14:09:46，4.50s）；均 failed=0

### T3 · 外观模板库（终态）

- 验收命令：`node src/dev-vitest-run.ts core-appearance-template-store`
- 退出码：T3.log 未显式落 `EXIT=` 行；本票 S6 复验该命令 `exit=0`
- 输出摘要：`core-appearance-template-store.test.ts` 1 文件 6 passed / failed=0（14:05:24，4.37s）

### T4 · 行为层渲染（终态）

- 验收命令：`node src/dev-vitest-run.ts h6-block-appearance-render`
- 退出码：T4.log 未显式落 `EXIT=` 行；本票 S6 复验该命令 `exit=0`
- 输出摘要：`h6-block-appearance-render.test.ts` 1 文件 21 passed / failed=0（14:07:58，5.17s）

### T5 · 编辑器四层重排（终态）

- 验收命令：`node src/dev-vitest-run.ts block-appearance-editor`
- 退出码：`EXIT=0`
- 输出摘要：`block-appearance-editor.test.ts` 1 文件 26 passed / failed=0（14:15:49，7.17s）；含「按第 5 节迁移表逐行核对：每一项有且只有一个入口且落在正确层」「4 种板块各渲染自己的控件表与显隐，不串台」

### T6 · 收口：删旧键与死代码（终态）

- 验收命令：`node src/dev-vitest-run.ts block-appearance && node src/dev-vitest-run.ts h6-v26-appearance-align && node src/dev-vitest-run.ts preset-layouts && node src/dev-vitest-run.ts h6-v13-boards && node src/dev-vitest-run.ts block-appearance-editor && node src/dev-vitest-run.ts core-appearance-template-store && node src/dev-vitest-run.ts h6-element-mix-render`（外加逐符号死代码 grep 检查）
- 退出码：7 条命令全部 `EXIT=0`
- 输出摘要：112 passed（8 文件）+ 5 passed + 7 passed + 8 passed + 26 passed + 6 passed + 17 passed，failed=0；`cleanElementPosition`、`POSITION_SIDES`、`POSITION_ALIGNS`、`cleanSkin`、`legacySkin` 均 ZERO；保留活引用 `skinTierOf`、`cleanLayers`、`behaviorStyleOf`

### T7 · 验收对账与文档回写（终态：通过）

- 验收命令：`node src/dev-vitest-run.ts appearance`；相关回归：`node src/dev-vitest-run.ts h6-block-appearance-render && node src/dev-vitest-run.ts preset-layouts && node src/dev-vitest-run.ts h6-v13-boards`（完整输出见 `T7.log`）
- 退出码：`EXIT=0`（验收与三条相关回归均 `exit=0`，failed=0）
- 输出摘要：19 个测试文件全过、182 passed / failed=0（14:37:37，14.86s）；回归 21 passed + 7 passed + 8 passed，均 failed=0
- 阻塞解除：主 Agent 增量授权后修 `parts.mjs` 使 `PRESET_IDS=['neutral']` 下 `resolveBoardStyle` 回退中性底子（不再回退 `'fifth'` 导致 `PART_PRESETS[baseId]` undefined），保留 `mixOf` 与 parts 覆盖能力；两处遗留用例的旧五套预设断言对齐到中性底子，未删用例、未弱化覆盖
- 工作区：`git status --porcelain` 非空（8 条非本批未跟踪临时/演示文件，均未改动；本批改动文件无意外残留）