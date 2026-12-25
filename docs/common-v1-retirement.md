# `node-packages/common`（v1 共享板组件）退役处置口径

> 本文件为 T12 交付物，单列说明 `common` 为什么不随 T06–T10 收编，以及何时、如何退役。
> 对应基线：`tasks/2026-12-24/EvoX-2d2d4065/ui-debt-baseline.md`（T01 欠债卡）；冻结指纹：`scripts/fixtures/ui-debt-baseline.json`。

## 现状（T01 实测，冻结不追债）

| 指标 | 计数 | 来源 |
|---|---:|---|
| `cssFiles` / `cssLines` / `fontSizePx` / `radiusPx` | 0 / 0 / 0 / 0 | 无自带 CSS，无裸字号圆角 |
| `bareHex` | 12 | `BoardPill.vue`、`canvas-tokens.ts`、`color-wheel.ts`、`index.ts`、`replica-display-only.ts` |
| `anyPx` | 3 | 同上文件的布局度量 |

合计 15 命中 = T10 收口后棘轮闸 `2070 → 15` 的全部余量。**不再清零，不新造豁免项**。

## 定位与豁免理由

- `common` 是 **v1 共享板组件**，不是新节点包；它没有独立的 `package.json`，不参与 `checkPackageContract` 的包装载链。
- 按 `.scratch/soara-ui-收编方案-20261223.md` 的范围外条款：v1 共享板组件随 v1 退役节奏处理，**不属于本轮六包收编对象**。
- 豁免口径：**冻结登记、只许减不许增**。T04 棘轮基线已按指纹锁定这 15 条；`npm run check:appearance` 全仓扫描只过滤带 `package.json` 的正式包，故不会把 `common` 误算进欠债考核；显式 `--pkg=node-packages/common` 时输出 `(豁免-随v1退役)` 标记。

## 退役触发条件（满足任一即启动）

1. v1 共享板组件的所有实际消费方均已迁至壳级工作台组件（`src/workbench-*.css` / `src/node-cap-board-skin.css` 一族）或新节点包，且 `node-packages` 内对 `common` 的 import/引用 grep 为 0；
2. 明确的一次 v1 兼容层下线版本（以 CHANGELOG 中移除 v1 板组件条目为准），且无外部装机工作流依赖 `common` 的导出。

## 退役动作

1. 删除 `node-packages/common/` 整目录；
2. 从 `scripts/fixtures/ui-debt-baseline.json` 删除 `common` 条目，重跑 `node scripts/audit-app-controls.ts --gate`：基线命中合计 15 → 0，永久零起点；
3. 从本文件移除豁免登记，并在 `ui-debt-baseline.md` 标注已退役。

## 严禁

- 不得向 `common` 新增裸色值、裸 px、自带 CSS 或新的 v1 组件；棘轮基线保证新增即红。
- 不得把 `common` 的豁免口径套用到其他包；其他包一律按 `npm run check:appearance` 零起点验收。
