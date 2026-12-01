# Houdini 参数类型 vs 我们的 Widget 类型 · 对比与差距（2026-12-01）

> 参照物：Houdini 21.0.440 真实 `.hda` 的 DialogScript（`OPlibSop.hda` / `OPlibObject.hda` / `OPlibChop.hda` 实测）
> 被审对象：`src/ui-types.ts`（widget 词表）+ `src/core-registry.ts`（`planWidgetControl` 渲染分派）+ 契约 §13
> 方法：直接从 Houdini 安装包的 `.hda` 里正则抠出全部 `type <值>`，得到真实类型集；与 `ui-types.ts` 逐项对照。

---

## 0. 一句话结论

**Houdini 的参数类型是「3D VFX 级」的完整词表（实测 ~34 种），我们的 widget 类型是「工作流/LLM 级」的精简词表（11 种）。** 我们 11 种覆盖了 Houdini 里对通用节点最重要的 8~9 种；Houdini 多出来的 ~25 种**大半是 3D 专用**（向量 / 几何 / 渐变 / 路径），我们不需要。真正该补的是少数「通用但缺」的：**expression（表达式）、color4（RGBA）、button（按钮动作）、separator（分组）、int/float 区分、hint / disablewhen 参数元数据**。

所以「差距有多大」要分两层看：
- **按类型数量算**：Houdini ~34 vs 我们 11 → 差 23 种。**但这数字夸大了真实差距**，因为多数是 3D 专用。
- **按「我们需要的类型」算**：Houdini 里对通用节点有用的 ~12 种，我们覆盖了 ~9 种 → **缺 ~3-4 种**（expression / color4 / button / separator）。

---

## 1. Houdini 参数类型（实测，来自 .hda）

从三个 `.hda` 里抠出的全部 `type <值>`（计数为出现次数）：

| 类型 | 含义 | 次数 | 备注 |
|---|---|---:|---|
| `float` | 浮点数 | 4948 | |
| `toggle` | 布尔开关 | 4237 | |
| `string` | 字符串 | 2395 | |
| `ordinal` | 有序整数（序列号） | 1607 | |
| `integer` | 整数 | 1292 | |
| `vector` | 向量（带 size） | 851 | `size 3` 等 |
| `separator` | 分组分隔线 | 628 | 无值，纯排版 |
| `button` | 按钮（触发动作） | 297 | 无固定值 |
| `oppath` | 算子路径 | 259 | Houdini 专用 |
| `color` | 颜色（RGB） | 208 | |
| `ramp_flt` | 浮点渐变 | 186 | Houdini 专用 |
| `file` | 文件选择 | 122 | |
| `image` | 图像选择 | 118 | |
| `float_minmax` | 浮点 + 上下限 | 92 | |
| `iconstrip` | 图标条选择 | 81 | |
| `vector2` | 2D 向量 | 76 | |
| `angle` | 角度 | 68 | |
| `buttonstrip` | 按钮条 | 62 | |
| `oplist` | 算子列表 | 52 | Houdini 专用 |
| `ramp_rgb` | RGB 渐变 | 49 | Houdini 专用 |
| `geometry` | 几何 | 43 | Houdini 专用 |
| `vector4` | 4D 向量 | 37 | |
| `geometrydata` | 几何数据 | 28 | Houdini 专用 |
| `direction` | 方向向量 | 26 | |
| `intvector2` | 2D 整向量 | 22 | |
| `log` | 对数（带范围） | 17 | |
| `data` | 数据 | 14 | |
| `intlog` | 整数对数 | 13 | |
| `directory` | 目录选择 | 11 | |
| `intvector` | 整数向量 | 8 | |
| `color4` | 颜色（RGBA） | 4 | |
| `int_minmax` | 整数 + 上下限 | 3 | |
| `uvw` | UVW | 3 | |
| `intvector4` | 4D 整向量 | 1 | |

**参数元数据（不是类型，是属性）**：`range`（上下限，出现 9426+ 次）、`menu`（选项列表，5016+ 次，作为 string/int/float 的子属性）、`default`、`bindhandle`（绑定到通道）、`hint`（提示）、`disablewhen`（条件禁用）、`export`、`tags`、`comment`（无值注释）、`expression`（Hou 表达式）、`size`（向量维度）、`nolabel` / `invisible`。

---

## 2. 我们的 widget 类型（`ui-types.ts`）

11 个规范类型 + 别名折叠：

| 规范型 | 别名 | 渲染 | Houdini 对应 |
|---|---|---|---|
| `text` | string / auto / text | 单行文本 | `string` |
| `textarea` | multiline / area / code | 多行文本 | `comment`（近似） |
| `number` | int / float / number / slider | 数值步进器（min/max/step） | `float` / `integer` / `angle` / `log` / `*_minmax` |
| `select` | combo / select | 下拉（options） | `menu`（子属性） |
| `toggle` | bool / boolean / toggle | 开关 | `toggle` / `bool` |
| `color` | color | 取色块 | `color` |
| `file` | file | 文件选择 | `file` |
| `model-select` | — | 模型选择（宿主专用） | — |
| `search` | — | 搜索行（宿主专用） | — |
| `vault-select` | — | 知识库选择（宿主专用） | — |

**我们支持的 widget 元数据**：`type` / `default` / `options` / `min` / `max` / `step` / `rows` / `placeholder` / `label` / `allow_custom` / `mode` / `datalist` / `multiple` / `nodeColor` / `fallback`。

---

## 3. 逐项对照（Houdini 类型 → 我们有没有）

| Houdini 类型 | 我们有 | 备注 |
|---|---|---|
| `string` | ✅ `text` | |
| `float` / `integer` / `ordinal` | ✅ `number` | 但我们**不分 int/float**，一个步进器盖住 |
| `angle` / `log` / `intlog` | ⚠ `number` | 有 min/max/step，但无「角度」「对数」专门渲染 |
| `float_minmax` / `int_minmax` | ✅ `number` | min/max 已支持 |
| `toggle` / `bool` | ✅ `toggle` | |
| `color` | ✅ `color` | |
| `color4` | ❌ | 我们没有 RGBA 颜色（只有 RGB color） |
| `file` | ✅ `file` | |
| `directory` | ❌ | 没有目录选择 |
| `string` + `menu` | ✅ `select`（options） | Houdini 用 menu 子属性，我们用 select 类型 |
| `comment` | ⚠ `textarea` | 近似，但没有「无值注释」专用型 |
| `expression` | ❌ | 没有表达式参数类型（但引擎已能求值表达式，`core-expr-eval.ts`） |
| `button` | ❌ | 没有按钮动作参数 |
| `separator` | ❌ | 没有参数分组分隔线 |
| `vector*` / `direction` / `uvw` | ❌ | **3D 专用，我们不需要** |
| `geometry` / `geometrydata` / `image` / `data` | ❌ | **Houdini 专用，我们不需要** |
| `oppath` / `oplist` / `iconstrip` / `buttonstrip` / `ramp_flt` / `ramp_rgb` | ❌ | **Houdini 专用，我们不需要** |
| `model-select` / `search` / `vault-select` | ✅（我们独有） | Houdini 没有，是我们的宿主专用扩展 |

---

## 4. 参数元数据对照（Houdini 属性 → 我们有没有）

| Houdini 属性 | 我们有 | 备注 |
|---|---|---|
| `name` | ✅（widget 键） | |
| `label` | ✅ `label` | |
| `type` | ✅ `type` | |
| `default` | ✅ `default` | |
| `range` | ✅ `min` / `max` | |
| `step` | ✅ `step` | |
| `menu`（选项） | ✅ `options` | |
| `bindhandle`（绑定通道） | ❌ | Houdini 专用（参数绑定到数据通道），我们不需要 |
| `hint`（提示） | ❌ | **通用，建议补** |
| `disablewhen`（条件禁用） | ❌ | **通用，建议补** |
| `export` | ❌ | Houdini 专用 |
| `tags` | ❌ | Houdini 专用 |
| `size`（向量维度） | ❌ | 仅向量需要 |

---

## 5. 差距结论（分层）

| 层次 | Houdini | 我们 | 差距 |
|---|---|---|---|
| 通用标量（int/float/number/angle/log） | 8 种细分 | 1 种 `number` | 少细分，但覆盖 |
| 文本（string/comment/expression） | 3 种 | 1 种 `text` + `textarea` | 缺 `expression` |
| 布尔 | toggle/bool | `toggle` | ✅ |
| 颜色 | color/color4 | `color` | 缺 RGBA |
| 文件/路径 | file/directory/oppath/geometry/image/data | `file` | 3D 专用除外，缺 directory |
| 选择 | menu/iconstrip/buttonstrip/oplist | `select` | ✅（menu 等价） |
| 动作/排版 | button/separator | — | 缺 button / separator |
| 向量/几何/渐变 | vector*/direction/uvw/geometry/ramp* | — | **3D 专用，不需要** |
| 元数据 | range/menu/bindhandle/hint/disablewhen/export/tags | min/max/options | 缺 hint/disablewhen |

### 真正该补的（对通用节点有用的）

1. **`expression`**（表达式参数）—— 引擎已能求值，加个 widget 类型即可；Houdini 的对应物是 `expression`。
2. **`color4`**（RGBA 颜色）—— 在 `color` 上加一个 RGBA 变体。
3. **`button`**（按钮动作参数）—— 用于「点击执行」型参数；Houdini 的对应物。
4. **`separator`**（参数分组分隔线）—— 长参数表单的可读性；Houdini 的对应物。
5. **`hint`** 元数据（参数提示）—— 小改动，提升体验。
6. **`disablewhen`** 元数据（条件禁用参数）—— 对复杂节点有用。

### 不需要补的（3D 专用）

向量族（`vector` / `vector2` / `vector4` / `intvector*` / `direction` / `uvw`）、几何（`geometry` / `geometrydata`）、渐变（`ramp_flt` / `ramp_rgb`）、路径（`oppath` / `oplist`）、图片（`image` / `data`）—— 这些是 Houdini 作为 3D 软件的参数，**对我们要做的节点类型没有意义**，不应盲目补齐。

---

## 6. 核验命令

```bash
cd F:/临时/Aziya_frontend

# Houdini 参数类型实测：对 .hda 正则抠 type 后面的值（§1 的计数即此结果）
# 我们的 widget 类型唯一真相源：
grep -n 'UI_TYPE_IDS' src/ui-types.ts
```

---

## 7. Houdini 怎么统一管理参数类型（机制）

这是用户真正要学的「怎么做统一规范」，不只是「有哪些类型」。Houdini 的机制是四句话：

1. **闭表（closed vocabulary）**：参数类型是一个**固定、可枚举**的集合。每个 `parm` 的 `type` 必须是核心认得的字面上的那种之一；写了一个核心不认的类型，`.hda` 就加载不出来。类型不是自由文本。
2. **类型决定控件，宿主渲染**：节点只声明 `type`，**不声明控件长什么样**。控件（int 步进器 / float 输入 / 下拉 / 色块 / 文件浏览…）全由 Houdini 核心 UI 按类型画。同一个类型在所有节点里长得一模一样。
3. **变化用属性，不用新类型**：「带范围」「带选项」「带默认值」是 `range` / `menu` / `default` 这些**属性**，不是新类型。所以 `type float range { 0 10 }` 是一个 float 参数，不是一个「float-with-range」类型。类型保持少而稳，属性保持多而灵活。
4. **中央映射表**：`type → control` 的映射只有一张，活在核心里。加一个新类型 = 加一个渲染器，不需要改节点作者的任何代码。

### 对应在我们项目里

| Houdini 机制 | 我们的对应 | 文件 |
|---|---|---|
| 闭表 | `UI_TYPE_IDS` + `UI_ALIASES`（11 型 + 别名） | `src/ui-types.ts` |
| 类型决定控件、宿主渲染 | `planWidgetControl` 按 type 分派渲染 | `src/core-registry.ts` |
| 属性而非类型 | `min`/`max`/`step`/`options`/`default`/`rows`/… | `widgets` 字段 |
| 中央映射表 | 词表 → 渲染器 只有一张 | `ui-types.ts` + `core-registry.ts` |
| 未知类型加载不出来 | **R11**：未知 type 判红 | `sys-check-shell-package.ts` |

⇒ **R11 就是把 Houdini 的「闭表 + 宿主渲染」搬进我们的闸**：节点作者只能声明词表里的类型词，控件一律由壳按类型画，未注册的类型在交付前就被拦下。这就是「统一管理」的落地。
