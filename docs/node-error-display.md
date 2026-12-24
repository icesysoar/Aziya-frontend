# 节点报错显示标准（壳统一）

适用范围：所有节点（普通能力包节点、未注册类型、节点包加载失败的缺节点）。报错是节点的一种**状态**，不改节点原本的牌面、形状、图标和按钮；任何模式下只看同一份报错模型。

## 一处报错在三处怎么显示

| 位置 | 显示内容 | 交互 | 造型约束 |
| --- | --- | --- | --- |
| 节点牌（节点模式 / 应用模式共用同一颗瓦片） | 牌左后方的红色圆角三角感叹号徽标（`.alpha-node__tile-error`，`z-index:-1`，左半露出牌外） | 点击徽标 / 鼠标中键 = 打开该节点的应用面板；双击瓦片 = 打开节点页 | 牌面、形状、中间图标、左右旗标按钮保持普通节点原样；旗标切分线由旗标多边形内边界现算（`plateGeo.cuts`），不额外画装饰线 |
| 扇形菜单（悬停 / 选中节点） | 270° 信息格：红底（`--an-error-badge`）+ 三角感叹号图标；正常节点仍为白 `i` | 点击 = 打开节点应用面板 | 其余四旗（显示/模板/锁定/忽略）不变 |
| 应用面板 / 节点页 | 一张统一错误视图（`.an-node-error`） | 只读，无按钮、无折叠条、无关闭钮 | 整张视图只出现**一枚** 28px 三角图标；不用 Houdini Node Info 的大/小双三角、统计列、注释区、假按钮 |

节点牌在节点模式与应用模式同一份数据、同一份造型；应用面板在编辑中、使用中与节点页显示同一个 `.an-node-error`。

## 错误视图结构（`.an-node-error`）

```
[三角图标 28px]  一级标题（错误类别）
                 节点名  节点类型
┌────────────────────────────────────────────┐
│ 报错信息                                    │
│ 完整报错原文（保留换行，不截断）             │
│ ────────────────────────────────────────── │
│ 处理建议（仅缺节点类有）                     │
│ 安装/启用/重载指引                          │
└────────────────────────────────────────────┘
```

- 颜色全部走壳令牌：图标 `--an-error-badge`，标题 `--an-danger-fg`，正文 `--an-card-foreground`，容器 `--an-danger-bg` + `--an-border` + 左缘 3px `--an-error-badge`，次要文字 `--an-muted-foreground`。
- 不显示 Cook 耗时/次数、路径面包屑、`User Data`、`Node Comment` 占位，也不放「关闭/暂停/跳过/设置」这类在面板里不起作用的按钮。
- `data-kind` 标记类别：`missing` / `runtime` / `failed`。

## 每次报错具体怎么显示

| 错误类别 (`kind`) | 触发条件 | 一级标题 | 节点身份 | 报错信息 | 处理建议 | 日志 |
| --- | --- | --- | --- | --- | --- | --- |
| `missing` 节点加载失败 | 节点类型未注册 / 节点包未安装、未启用或加载失败 / 数据带 `unknown` 或 `errorReason` | 节点加载失败 | 真实类型名（如 `demo.missing/node`） | 缺失原因（找不到定义，或包返回的 `errorReason`） | 装好对应节点包，或在「节点包」里确认已启用；修好后重载工作流即可恢复 | `addExecutionLog` type=`节点包` level=`error`，Agent 用 `shell_logs_recent(level=error)` 读 |
| `runtime` 节点执行失败 | 节点运行态 `status=error` 且有错误文本（`nodeErrorText`） | 节点执行失败 | 节点显示名 + 类型 id（如 `file1 · common/seed`） | 完整报错原文（多行保留，不截断） | 不显示 | 执行管线 `noteNodeOutcome` 写 `节点` error 日志 |
| `failed` 节点运行失败 | 节点运行态 `status=error` 但没有任何错误文本 | 节点运行失败 | 节点显示名 + 类型 id | 执行失败，但没有记录到更详细的错误原因。 | 不显示 | 同执行管线日志 |

## 不变式（测试守卫）

- 任意节点的错误视图里 `.an-error-tri` 恰好 1 枚；不出现 `.an-node-info` / `.an-node-info__close` / `.an-node-info__toolbar` / 假 `User Data`，不出现可点按钮。
- 普通节点带 `data.nodeType` 身份字段不得被误判为缺节点；只有宿主定义表查不到的类型、`unknown`/`errorReason` 才进 `missing`。
- 牌面切分线是按钮切分线：每颗瓦片 `.alpha-node__plate-cut` 的段数 = `plateGeometry(shape).cuts.length`；不再有 `.alpha-node__plate-stripes` 手画竖线。
- 缺节点瓦片的旗标按钮同样可点：四个旗标槽都带 `alpha-node__plate-flag--clickable`，点击派发 `alpha-node-flag-toggle`，与普通节点共用 `dispatchNodeFlagToggle`。
- 节点模式 / 应用模式（编辑中、使用中）对同一颗错误节点显示同一份 `.an-node-error` 内容。
