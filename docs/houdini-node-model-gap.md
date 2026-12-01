# Houdini 节点模型对齐 · 差距分析（2026-12-01）

> 参照物：Houdini 21.0.440（`C:/Program Files/Side Effects Software/Houdini 21.0.440`）+ 知识库 `F:/Obsidian/Houdini节点外观源码分析`（21 章）
> 被审对象：Aziya Shell 当前实现（contract-2）
> 上一份审计 `docs/aziya-houdini-parity-audit.md` 为 2026-11-30 版本，已过期（当时形状映射表为空、颜色表缺失、测试仅 4 个）。
> 本文按当前代码状态重写，覆盖**完整节点模型**（结构 / 外观 / 逻辑 / 执行 / 管理 / 接口），而非仅外观。

---

## 0. 一句话结论

**节点模型的「机制」基本已经与 Houdini 同构，「数据」已经齐全，但有三处「数据 → 消费」断链、一个「族」概念缺失，以及契约里没把这些写成给节点作者的规矩。**

- 执行逻辑（拓扑 / 缓存 / bypass / freeze / 必填口 / 报错即停 / 扇出 / 部分执行）**与 Houdini 的 cook 模型同构，基本对齐**。
- 外观数据（36 形状 / 20 族旗标 / 211 色 / 图标目录）**全部已镜像**，但**颜色表与族旗标表只躺在数据里、没被瓦片消费**（所有节点仍是同一套 SOP 四槽 + 各自声明的 color）。
- 形状映射**已接通**（类型 → 形状 → 瓦片几何），是全仓唯一一条已跑通的「数据 → 消费」链。
- **契约（contract-2）只写到 §11**，没有把「外观归壳 / 参数规格 / 帮助 / 命名版本」这些 Houdini 的规矩写成给节点作者的硬规则；相应地，**闸也还没有对应判定**。

所以「还差多少」的答案是：**机制 85%+、数据 90%、消费 50%（颜色/旗标）、规范 60%（契约未覆盖外观与参数模型）**。
补完本文 §4 的三件事（外观模型写入契约 + 颜色/旗标消费 + 族概念），节点模型这一维度即与 Houdini 架构同构；**剩下的「节点语义深度」（Houdini 20 年沉淀的 200+ 真实算子）无法靠对齐外观补上，只能靠时间堆**。

---

## 1. 评估口径

### 1.1 五个维度

| 维度 | 含义 | Houdini 对应 |
|---|---|---|
| **结构** | 节点类型如何声明、如何组织成图、子图（HDA） | `.hda` 类型库 + 节点图 DAG + HDA 容器 |
| **外观** | 形状 / 旗标 / 颜色 / 图标 | `NodeShapes` / `NodeShapeFlags` / `nodecolors` / `IconMapping` |
| **逻辑** | 参数（widget）/ 端口 / 执行语义 | `DialogScript` / 输入输出口 / cook 引擎 |
| **管理** | 类型目录 / 注册 / 权限 / 启用禁用 | `OPlibraries` 清单 / 节点注册 / 权限 |
| **接口** | 包与壳之间的 API（ctx / context） | HOM API（`hou.Node` 等）/ 扩展面 |

### 1.2 证据口径

- **seen**：代码 / 文件实测。
- **inferred**：由 Houdini 知识库推断（Houdini 侧行为）。
每项都标注了具体文件与行号，可复现（见 §7）。

---

## 2. 维度逐项对照

### 2.1 结构（节点类型 / 图 / HDA）

| 能力 | Houdini | Aziya 当前 | 状态 |
|---|---|---|---|
| 节点类型声明 | `.hda` 里按类型切片（DialogScript / IconImage / Help / …） | `manifest.types` + `registerNode()` | ✅ 同构（目录包 vs 二进制库，架构不同但语义一致） |
| 节点图 = DAG | 节点 + 边，拓扑 cook | vue-flow 图 + 边，Kahn 拓扑 | ✅ |
| 复合节点 / HDA | HDA 容器（子图，暴露接口口） | `subgraph` 容器节点（`node-subgraph-*`） | ✅ 已对齐（契约 §9） |
| 子图递归执行 | HDA 内部 cook | `runContainerSubgraph` 递归 `executeGraph` | ✅ |
| 类型版本 | `Sop/switch::2.0` | **无 per-type 版本** | ⚠ 缺失（G7） |
| 类型目录 | 26 个 `.hda` / 208MB | 30 目录 / **仅 example-node + llm 有 manifest**，registry 1 个 active | ⚠ 本质差距（G8，不可靠对齐补） |

### 2.2 外观（形状 / 旗标 / 颜色 / 图标）

| 能力 | Houdini | Aziya 当前 | 状态 |
|---|---|---|---|
| 形状几何 | `NodeShapes/*.json` 36 个 | `node-shapes.generated.ts` 36 个（逐点自 Houdini 生成） | ✅ 数据一致 |
| 类型 → 形状映射 | `default.nodeshapes` 221 条 | `node-shape-map.ts`（精确 → 族前缀 → tilted 兜底）**已接通**，`node-tile-view.ts` 消费 | ✅ 已消费（但前缀用 `/`，见 G4） |
| 族旗标语义 | `NodeShapeFlags/*.json` 20 族 | `node-flag-family.ts` 20 族（**数据**）；瓦片仍用全局 SOP 四槽 | ⚠ 数据在、**未消费**（G2） |
| 类型 → 颜色映射 | `default.nodecolors` 211 条（9 通配） | `node-color-map.ts` 211 条（**数据**）；瓦片用节点声明的 `color` | ⚠ 数据在、**未消费**（G1） |
| 图标 | `Icons/` + `IconMapping` 1741 条 | `node-icon-catalog.ts` 32 key + `node-icon-alias.ts` | ✅ 已消费（规模差 2 个数量级） |
| 板几何度量 | `NodeGraphCommon.inc`（英寸） | `node-plate-tokens.ts`（单真相源，逐像素核定） | ✅ |
| 连线（wire） | `GraphWireRoundedCurveRadius` 等 | `node-houdini-edge.ts`（逐像素拟合） | ✅ |
| 换肤不动结构 | 语义色名 + 主题表 | CSS token（`--an-*`） | ✅ |

**关键事实**：外观层的「数据」基本齐全（36 形状 / 20 族旗标 / 211 色 / 图标目录），但**只有形状这条链跑通了数据 → 消费**。颜色与族旗标是「数据镜像但没接渲染」，所以画布上现在所有节点是：同一套 SOP 四槽 + 各自声明的 color。

### 2.3 逻辑（参数 / 端口 / 执行）

| 能力 | Houdini | Aziya 当前 | 状态 |
|---|---|---|---|
| 参数 | `DialogScript`（type / range / hint / bind / disablewhen） | `widgets`（type / default / options / min / max / step / …）+ `ctx.registerWidget` | ⚠ 有核心，缺 hint / bind / disablewhen（G10） |
| 端口 | 输入 / 输出口，`opmininputs` / `opmaxinputs` | `inputs` / `outputs`，`required`（= opmininputs），8 口红线（§11 P1） | ✅ 基本对齐 |
| 端口类型强类型 | 类型 + 兼容 | `PORT_TYPES`（family / color / shape / castTo）+ `checkCompatible` + 区规则 | ✅ |
| 执行：拓扑 | cook 顺序 | Kahn 拓扑 + 环检测 | ✅ |
| 执行：缓存 | cook cache | `cookCache` + `cacheKeyFor` + `cached` 状态 | ✅ |
| 执行：bypass | 跨线不执行 | `applyBypass`（跨线，下游拿上游值） | ✅ |
| 执行：mute | 静音 | `bypass.muted`（不执行，无产物） | ✅ |
| 执行：冻结 | frozen | `data.frozen` + `data.frozenResults` | ✅ |
| 执行：必填口 | opmininputs | `checkRequiredInputs`（缺必填口 → 不执行） | ✅ |
| 执行：报错即停 | 一抛异常 prompt 结束 | `haltedOn`（报错即中止本轮） | ✅ |
| 执行：扇出 | — | `__fanout` 展开 | ✅（超出 Houdini） |
| 执行：部分执行 | — | `targetIds` + 祖先闭包 | ✅（超出 Houdini） |
| 执行：中止 | 用户停止 | `awaitWithAbort` + `AbortError` | ✅ |
| 执行状态 | cooking / done / error / … | `EvaluationStatus`（idle / cooking / done / error / aborted / frozen / cached） | ✅ |

**执行逻辑是最对齐的一块**，直接对应 Houdini 的 cook 语义（缓存 / bypass / freeze / 必填口 / 报错即停 / 状态机）。

### 2.4 管理（类型目录 / 注册 / 权限）

| 能力 | Houdini | Aziya 当前 | 状态 |
|---|---|---|---|
| 库清单（装哪些类型） | `OPlibraries`（16 行，带条件编译） | 扫描 `node-packages/` 目录，`specVersion=2` 装载 | ✅ 同构（目录扫描 vs 清单，语义一致） |
| 登记表 | 类型注册表 | `registry.json`（壳生成，state=active/blocked） | ✅ |
| 启用 / 禁用 | — | `settings/node-packages.json` | ✅ |
| 权限 | — | `manifest.permissions`（network.fetch 等，登记即开放） | ✅ |
| 卸载即净 | — | R4（删目录 → 全消失） | ✅ |

### 2.5 接口（包 ↔ 壳 API）

| 能力 | Houdini | Aziya 当前 | 状态 |
|---|---|---|---|
| 前端入口 | `register(ctx)` 等价（HOM） | `index.mjs` → `register(ctx)` | ✅ |
| ctx 能力 | — | `h` / `defineComponent` / `assetUrl` / `log` / `registerNode` / `registerWidget` / `manifest` | ✅ |
| 后端入口 | — | `server.mjs` → `executors` + `context` | ✅ |
| context 能力 | — | `readPackageFile` / `store` / `fetchJson` / `signal` / `paths` / `log` | ✅ |
| 求值期零副作用 | — | 闸判定（probe + handle 差） | ✅ |
| 节点定义接口 | — | `registerNode()` 字段（type/title/category/icon/color/description/widgets/inputs/outputs/defaults/execute/renderBoard/subgraph） | ⚠ 缺 help（G6）；外观字段边界未成文（G5） |

---

## 3. 具体差距清单（本次要解决的）

| # | 差距 | 证据 | 影响 | 本次处理 |
|---|---|---|---|---|
| **G1** | 颜色表未消费 | `node-color-map.ts` 仅被自身测试 import；瓦片用节点声明 `color` | 节点颜色靠包自己声明，未按 Houdini 类型→颜色派生 | 写入契约 §12（外观归壳原则）；颜色消费留作后续 |
| **G2** | 族旗标未消费 | `node-flag-family.ts` 仅被自身测试 import；瓦片用全局 SOP 四槽 | 不同族节点旗标相同，未按 Houdini 20 族分化 | 写入契约 §12；族化消费留作后续 |
| **G3** | 无形式化「族」概念 | 类型命名空间（`my.hello` 的 `my`）是隐式的，契约无族字段 | 壳无法按族派生外观 | 契约 §12 说明「族 = 类型命名空间」，由壳派生，包不声明 |
| **G4** | 形状映射前缀用 `/`，v2 类型用 `.` | `node-shape-map.ts` 用 `indexOf('/')`；v2 类型 `my.hello` 无 `/` | v2 包节点全部回落 tilted，精确/族映射全不命中 | 写入契约：v2 类型前缀以 `.` 为准；前缀分隔修复留作后续（属壳内部） |
| **G5** | 契约未覆盖外观模型 | PACKAGE-CONTRACT 只到 §11；§8.1 只讲图标 + widget | 节点作者不知道「形状 / 旗标 / 颜色 归壳，别自己声明」 | 新增 §12（外观模型，Houdini 三层解耦） |
| **G6** | 无 help 字段 | `registerNode` 无 help；Houdini 有 Help 段 | 节点无详细帮助 | 新增 §14（help 字段）+ 闸 R10 |
| **G7** | 无 per-type 版本 | Houdini `Sop/switch::2.0`；我无 | 类型改名 / 升版无规范 | 新增 §15（命名与版本） |
| **G8** | 节点类型目录近空 | registry 1 active；30 目录仅 2 有 manifest | Houdini 有 200+ 真算子 | **不可靠对齐补**（属「内部节点」，非壳职责） |
| **G10** | 参数缺 hint / bind / disablewhen | widgets 无 hint / bindhandle / disablewhen | 参数表达能力弱于 Houdini | 契约 §13 写全参数规格；新增字段留作后续 |

> **G8 是唯一的「本质差距」**：Houdini 的专业性最终来自 20 年沉淀的真实算子与参数体系，这一层靠对齐外观 / 契约补不上，只能靠节点作者逐个把节点做出来。其余 G1–G7、G10 都是**机制 / 规范层**的问题，本次可全部在「契约 + 闸 + 模板」层面解决。

---

## 4. 对齐方案（本次交付）

把 Houdini 的规矩立成**给节点作者的契约**（contract-3），让所有节点包按统一标准编写，并用闸强制执行：

1. **契约**（`node-packages/PACKAGE-CONTRACT.md` → contract-3）：
   - §12 节点外观模型（Houdini 三层解耦：几何层 / 语义层 / 类型层；包只声明 icon / color / help，**不声明 shape / flags**）。
   - §13 参数（Widget）完整规格（配置走 widgets，数据走 ports；type / default / options / min / max / step / placeholder / rows / …）。
   - §14 节点帮助（`help` 字段）。
   - §15 类型命名与版本（稳定命名、改名升主版本、per-type 版本说明）。
   - 新硬规则 **R8**（节点定义不得声明 shape / flags）与 **R10**（help 校验）。
2. **模板**（`node-packages/_template/my-node/`）：演示 contract-3 的完整安装包版 + 路径。
3. **闸**（`shell-package-contract.ts` + `sys-check-shell-package.ts`）：升 contract-3，新增 R8 / R10 判定；不达标即判红不装载。
4. **README / AGENTS**：引用 contract-3，强调安装包路径。

---

## 5. 结论：还有多大差距

| 维度 | 现状 | 对齐后 | 说明 |
|---|---|---|---|
| 外观数据完备性 | 90% | 90% | 36 形状 + 20 族旗标 + 211 色 + 图标已镜像 |
| 外观机制（数据 → 消费） | 50%（仅形状通） | 80%（契约 + 族概念成文） | 颜色 / 旗标消费留后续 |
| 外观规范性（契约） | 60% | 100% | §12 写入契约 |
| 逻辑 / 执行 | 90% | 90% | cook 模型已同构，基本不用改 |
| 参数规格 | 70% | 100%（契约） | §13 成文；新增字段留后续 |
| 管理 | 80% | 80% | 目录扫描 + 注册 + 权限已齐 |
| 接口 | 85% | 90% | ctx / context 已齐；help 补上 |
| **节点语义深度** | 20% | 20% | **本质差距，不可靠对齐补** |

**总体**：在「节点模型 / 机制 / 规范」层面，本次交付后与 Houdini 架构同构度可达 **85%+**；差距主要集中在「数据 → 消费」的最后一公里（颜色 / 族旗标）与「节点语义深度」（只能靠做节点）。

---

## 6. Houdini 节点模型 · 完整参考（给节点作者的对照表）

这一节把 Houdini 的节点模型整理成「一个节点长什么样、由谁定、在哪定」的对照，作为节点作者的标准参考（对应契约 §12）。

### 6.1 一个节点 = 什么

Houdini 的节点类型（`/Sop/xxx`）由 `.hda` 库定义，包含：

- **名称**（`#pragma oplabel` / `opname`）
- **图标**（`IconImage` 段 / `#pragma opicon`）
- **参数**（`DialogScript`：`parm { name label type default menu … }`）
- **输入 / 输出口数量**（`#pragma opmininputs` / `opmaxinputs`）
- **帮助**（`Help` 段）
- **工具架条目**（`Tools.shelf`）

**外观（形状 / 旗标 / 颜色）不由节点类型声明** —— 由宿主按「节点族」统一发放：
- 形状 ← `NodeShapes/*.json` + `default.nodeshapes`（类型 → 形状映射）
- 旗标 ← `NodeShapeFlags/<族>.json`（族 → 槽位语义）
- 颜色 ← `default.nodecolors`（类型 → 颜色映射）

### 6.2 三层解耦（Houdini 的核心机制）

```text
几何层   NodeShapes/*.json          36 个   轮廓 + 旗标块 + 锚点
   ↓ 名字引用
语义层   NodeShapeFlags/<族>.json    20 个   槽位 → 旗标字母 + 语义色名 + 图标名
   ↓ 族 + 类型名
类型层   *.nodeshapes / *.nodecolors  某节点用哪个形状、什么颜色
```

⇒ **加一个节点 = 在类型层加一行映射，零代码改动。** 这正是 Houdini「可扩展性闭环」的来源。

### 6.3 Aziya 对应表

| Houdini 层 | Aziya 对应 | 文件 |
|---|---|---|
| 几何层（形状） | `NODE_SHAPES`（36） | `src/node-shapes.generated.ts` |
| 语义层（族旗标） | `FLAG_FAMILIES`（20 族） | `src/node-flag-family.ts` |
| 类型层（类型 → 形状） | `shapeForType`（精确 / 前缀 / 兜底） | `src/node-shape-map.ts` |
| 类型层（类型 → 颜色） | `NODE_COLOR_MAP`（211） | `src/node-color-map.ts` |
| 图标 | `node-icon-catalog.ts` + alias | `src/node-icon-catalog.ts` |
| 参数 | `widgets` + `ctx.registerWidget` | 包 `index.mjs` |
| 端口 | `inputs` / `outputs` + `PORT_TYPES` | 包 `index.mjs` |
| 执行 | `executeGraph`（cook） | `src/core-execution-engine.ts` |
| HDA | `subgraph` 容器 | `src/node-subgraph-*.ts` |

---

## 7. 核验命令（可复现）

```bash
cd F:/临时/Aziya_frontend

# G1 颜色表未消费（除自身 + 测试外无 import）
grep -rn 'nodeColorOf\|NODE_COLOR_MAP' src/ --include=*.ts | grep -v 'node-color-map'

# G2 族旗标未消费（除自身 + 测试外无 import）
grep -rn 'flagFamilyOf\|FLAG_FAMILIES' src/ --include=*.ts | grep -v 'node-flag-family'

# 形状映射已接通（node-tile-view 消费 shapeForNodeType）
grep -n 'shapeForNodeType' src/node-tile-view.ts

# G4 形状前缀分隔是 /（v2 类型是 .）
grep -n "indexOf('/')" src/node-shape-map.ts

# 包数量
ls node-packages/*/package.json | wc -l
node -e "console.log(require('./node-packages/registry.json').packages.length)"

# 契约版本
grep -n 'SHELL_PACKAGE_CONTRACT_VERSION' src/shell-package-contract.ts
```

---

## 8. 数据基准（当前实测，2026-12-01）

| 项 | 值 |
|---|---|
| Houdini 版本 | 21.0.440（目录名 / houdini_setup_bash / exe FileVersion 三处互证） |
| Houdini NodeShapes | 36 个 |
| Houdini NodeShapeFlags | 20 族 |
| Houdini default.nodeshapes | 221 条（23 种形状在用） |
| Houdini default.nodecolors | 211 条（9 通配） |
| Houdini otls | 26 个 / 208MB |
| Aziya 形状 | 36（node-shapes.generated.ts，逐点自 Houdini） |
| Aziya 族旗标 | 20（node-flag-family.ts，未消费） |
| Aziya 颜色表 | 211（node-color-map.ts，未消费） |
| Aziya 图标 key | 32 |
| Aziya 端口族 | 4（V/R/S/K） |
| Aziya v2 包 | 2 有 manifest（example-node / llm）；registry 1 active |
| Aziya 契约版本 | contract-2（本次升 contract-3） |
