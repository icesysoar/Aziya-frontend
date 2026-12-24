# Aziya 节点外观蓝图（node-style-blueprint）

> 本文件是 `src/node-plate-tokens.ts` 引用的设计真相源。它回答「一块节点瓦片为什么是这个比例、这个角、这个图标区、这个端口间距、这条边怎么弯」的问题。
>
> 参照物：Houdini 21.0.440 的 `config/NodeShapes/rect.json`、`config/NodeShapeFlags/sop.json`、`config/NodeGraphCommon.inc`、`config/NodeGraphDark.inc`。
>
> 纪律：改值必须同时改 `src/node-plate-tokens.ts` 与 `src/node-alpha-node-layout-fix.css` 的同名 `--an-*` 变量；`node-plate-tokens.test.ts` 绿才算完（该文件确实存在，交叉断言 JS × CSS 默认档）。

---

## 1. 板（Plate）

Houdini 的板高是板宽的 **0.3** 倍。Aziya 的收起态瓦片**已按 0.3 对齐**：CSS `--an-tile-w:110px` / `--an-tile-h:33px`（110×33 = 0.300），圆角由 `node-tile.ts` 的 `tileRadiusPx(33)` 算出。`src/node-tile.test.ts` 对三者交叉断言，任一方漂移即红。

`PLATE.defaultW/H = 260/150` **不是板尺寸**：它是无声明尺寸节点在 auto-layout / node-size 里的**布局兜底占位**，只进层间距计算。旧版把它标成 `aspectRatioCurrent = 150/260 ≈ 0.577`「现渲染实际值」是误标，已删除；改这两个数不会改变渲染板形，也不是高宽比来源。

| 字段 | 值 | 说明 |
|---|---:|---|
| 板高 / 板宽（`--an-tile-h/w`） | 33/110 = 0.300 | Houdini rect.json 唯一「牌胖瘦」定义；`node-tile.test.ts` 锁 |
| `cornerFactor` | 0.133 | 角半径 = 板高 × 0.133（`tileRadiusPx` 从轮廓现算） |
| `iconZone.wFrac` | 0.24 | 图标区占板宽比例 |
| `iconZone.hFrac` | 0.80 | 图标区占板高比例 |
| `defaultW` / `defaultH`（布局兜底） | 260 / 150 | ⚠ 非板尺寸，仅占位估算，与 0.3 无关 |

Houdini `rect.json` 的图标区原值：

```json
"icon": [[0.38, 0.03], [0.62, 0.27]]
```

归一到板高 0.3 后：

- 横向：0.38 → 0.62，宽 0.24，水平居中；
- 纵向：0.03 → 0.27，跨板高 0.80，竖直居中。

因此 `iconZoneOf(w, h)` 的公式：

```ts
x = (w * (1 - 0.24)) / 2
y = (h * (1 - 0.80)) / 2
w' = w * 0.24
h' = h * 0.80
```

## 2. 端口（Port）

端口是板边上的小圆点。Houdini 实测值已逐像素核出，`PORT` 是唯一真相源。

| 字段 | 值 | 含义 |
|---|---:|---|
| `size` | 9.9 | 端口圆点直径（px）= 2 × GraphConnectorRadius 0.045 × 牌宽 110 |
| `pickSize` | 33 | 端口命中直径（px）= 2 × GraphConnectorPickRadius 0.15 × 牌宽 110 |
| `gap` | 13.5 | 同侧端口间距上限（px） |
| `offset` | 5.4 | 端口推出板体间隙（px） |
| `dim` | 0.62 | 未连线透明度（默认档） |
| `slotW` | 88 | 二级扇形槽宽（px） |

应用形态下未连线透明度由 CSS 另设 0.72，JS 里的 `dim` 是默认档。

## 3. 边（Edge）

边的圆弧与直导引段来自 Houdini 的 `GraphWireRoundedCurveRadius` 与 `GraphWireStubLength`。

| 字段 | 值 | 来源 / 说明 |
|---|---:|---|
| `R_BASE` | 20.5 | `GraphWireRoundedCurveRadius` 0.3 逐像素圆弧拟合 |
| `R_SIZE_RATIO` | 0.3 | 节点展开联动：半径 = 节点高 × 0.3 |
| `R_MAX` | 64 | 半径上限，防超大展开节点弧过度夸张 |
| `STUB` | 16 | `GraphWireStubLength` 0.20 取 16px |
| `STRAIGHT_COS` | cos(60°) | 共线判定：同向夹角 ≤ 60° 视为近直 |

## 4. 布局（Layout）

一键自动排版（`core-auto-layout.ts`）的默认值：

| 字段 | 值 | 含义 |
|---|---:|---|
| `dir` | `'TB'` | Top to Bottom |
| `gapX` | 80 | 层内水平间距 |
| `gapY` | 120 | 层间垂直间距 |
| `marginX` | 40 | 外边距（水平） |
| `marginY` | 40 | 外边距（垂直） |
| `barycenterPasses` | 4 | 重心轮数 |

## 5. 旗标（Flag Slots）

Houdini 的旗标是「槽位 + 语义色名 + 图标名」三件套。Aziya 当前按 SOP 族对齐：四槽、五旗。

| 槽 | 主旗 | 第二旗 | 语义 |
|---:|---|---|---|
| 0 | bypass | — | 忽略（执行时跳过） |
| 1 | lock | softlock | 运行锁 / 冻结（软锁） |
| 2 | template | — | 静音（不参与计算） |
| 3 | display | render | 输出节点 / 渲染输出 |

旗标颜色由 CSS token 承载（`--an-flag-*`），与 Houdini 的 `NodeGraphDark.inc` 语义色名对齐。换主题只换颜色，不改结构。

Houdini 实际上有 20 个节点族，每族自己的旗标槽位不同（例如 VOP 的 bypass 在槽 3，COP 的 slot 1 是可选模板）。Aziya 当前节点族尚未分化，因此瓦片渲染仍走全局 SOP 四槽（`node-tile.ts`）；但 20 个族的原始表已经镜像到 `src/node-flag-family.ts`，后续按族拆分时直接消费那张表，不需要再回 Houdini 读文件。

## 6. 形状（Shape）

Houdini 的形状是语义载体，不是装饰。Aziya 的 36 种形状数据来自 `node-shapes.generated.ts`（由 Houdini `NodeShapes/*.json` 生成），类型到形状的映射在 `node-shape-map.ts`。

| 形状 | 语义 |
|---|---|
| `tilted` | 普通节点的默认形状（Houdini 最高频，39/221） |
| `tabbed_left` | 有子层/分组语义（文件、缓存、IO，32/221） |
| `trapezoid_down` | 有流向方向，下=输出侧（convert 类，25/221） |
| `pointy` | 端点类（unpack / capture，19/221） |
| `light` | 光源类（Object/*light*，15/221） |
| `cigar` | 合并/混合类（merge / blend，8/221） |
| `diamond` | 分支/选择类（switch / switcher，7/221） |
| `trapezoid_up` | 有流向方向，上=输入侧（7/221） |
| `wave` | 波浪/变形类（attribwrangle / deformationwrangle，7/221） |
| `clipped_left` | 输出/导出类（rop_image / rop_*, 11/221） |
| `bulge_down` | 下鼓包，肌肉/绑定类（10/221） |
| `bulge` | 鼓包类（Houdini 低频/长尾，无高频映射） |
| `chevron_down` | 下箭头，块开始/入口类（5/221） |
| `null` | 空/占位类（5/221） |
| `chevron_up` | 上箭头，块结束/出口类（4/221） |
| `ensign` | 旗帜形，pack / capture 类（4/221） |
| `star` | 星形，约束导出类（2/221） |
| `camera` | 相机类（Object/cam, 3/221） |
| `bone` | 骨骼/绑定类（1/221） |
| `burst` | 低频/长尾（无高频 Houdini 映射） |
| `circle` | 圆形，通用节点（无高频 Houdini 映射） |
| `clipped_right` | 右切角，输入/导入类（无高频 Houdini 映射） |
| `cloud` | 云/体积类（Sop/vdb，1/221） |
| `cop` | COP 族形状（无高频 Houdini 映射） |
| `cop2` | COP2 族形状（无高频 Houdini 映射） |
| `gurgle` | 低频/长尾（无高频 Houdini 映射） |
| `oval` | 椭圆，通用节点（无高频 Houdini 映射） |
| `peanut` | 低频/长尾（无高频 Houdini 映射） |
| `rect` | 矩形，未规划/兜底（6/221） |
| `shop` | SHOP 族形状（无高频 Houdini 映射） |
| `slash` | 斜杠形，低频/长尾（无高频 Houdini 映射） |
| `squared` | 方形，通用节点（无高频 Houdini 映射） |
| `subnet_input` | 子网输入类（无高频 Houdini 映射） |
| `tabbed_right` | 右侧子层/分组（无高频 Houdini 映射） |
| `task` | 任务类（无高频 Houdini 映射） |
| `vop` | VOP 族形状（无高频 Houdini 映射） |

未登记类型回落 `tilted`（Houdini 最高频形状），而不是 `rect`。

## 7. 改值纪律

1. **JS 与 CSS 同轮改**：`node-plate-tokens.ts` 与 `node-alpha-node-layout-fix.css` 的同名 `--an-*` 必须一起动。
2. **测试锁**：见 `src/node-plate-tokens.test.ts`（代码即规则，本文件不复述断言内容）。
3. **不硬编码**：组件/测试里不得再抄一份几何值；消费侧只从 `node-plate-tokens.ts` 或同值的 CSS 变量取。
4. **Houdini 原文为准**：数值改动前回抄 Houdini 的 `NodeGraphCommon.inc` / `NodeShapes/*.json`，不凭截图估计。
