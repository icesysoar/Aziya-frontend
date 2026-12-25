# 节点壳多端响应式规范（批次 0 定稿）

- 定稿：2026-12-25（用户拍板：先做批次 0；桌面外观按建议 = **≥1024 外观 0 改动，只新增 <1024 分支**）
- 适用范围：Aziya 节点壳全部页面（主壳、停靠工作区、编排画布、设置、聊天工作台、AI 浏览器、日志页、启动屏、报错页、对话框/面板）
- 唯一来源：
  - 断点/触控/验收视口常量：`src/core-responsive.ts`
  - 窗口尺寸规划（纯函数）：`src/core-window-metrics.ts`
  - 守卫测试：`src/responsive-spec.test.ts`（本文件与常量不同步即红）
- 现状审计（批次 0 依据）：`.scratch/verify-aziya/235100-responsive-audit/REPORT.md`

## 1. 断点档位（视口 / 窗口内容宽，单位 px / DIP）

| 档位 | 宽度 | 典型设备 | 总策略 |
| --- | --- | --- | --- |
| Compact | ≤ 639（`BREAKPOINTS.compactMax = 639`） | 手机竖屏/横屏（360–639） | 单列；顶栏双行或收纳；左右栏改抽屉/全屏页签；触控目标 44px |
| Medium | 640–1023（`BREAKPOINTS.mediumMin = 640` 起，到 `wideMin - 1`） | 平板竖屏/横屏（768、820） | 保留多栏但侧栏 ≤220px、可一键收成图标轨；设置/聊天/浏览器侧栏降级 |
| Wide | ≥ 1024（`BREAKPOINTS.wideMin = 1024`） | 桌面（默认 1180×800） | **外观保持现状 0 改动** |

- 判定函数 `layoutTierOf(width)` 是唯一判据；CSS 的 `@media` 条件里不能用 `var()`，所以断点值不写成 CSS 变量，而是本表 + TS 常量。
- 页面级 `@media` 宽度断点只允许取规范边界：`639` / `640` / `1023` / `1024`（守卫测试扫描 `src` 下全部 `.css/.vue/.html`）。
- 既有遗留断点已在批次 2 收编完毕：遗留断点清零（原 `src/ui-ShellBrowserView.vue:820` → 639、`src/ui-AssistantSummary.vue:480` → 639），守卫白名单为空。新增未登记断点即红。
- 面板级容器查询（`@container`）沿用既有实测档位，新写面板断点从 `CONTAINER_BREAKPOINTS` 取值：`520 / 460 / 430 / 360`（参数板 `519.5/359.5` 为半像素边界写法，语义等同 520/360）。

## 2. 验收基准视口与底线

| 视口 | 尺寸 | 用途 |
| --- | --- | --- |
| phone | 390×844 | 手机竖屏主基线 |
| tablet | 768×1024 | 平板竖屏主基线 |
| desktop | 1180×800 | 桌面默认主窗（外观回归基线） |
| floor | 360×640 | 验收底线；小于它不保证可用 |

- 触控最小命中边长：`TOUCH_TARGET = 44`。窄屏/粗指针下图标可视觉更小，但可点热区不得小于 44px（最终在批次 4 统一落地）。
- 桌面 ≥1024 的既有视觉（尺寸、间距、配色、圆角）不做任何改动；新增样式一律写在 `<1024` 分支或面板容器查询里。

## 3. 窗口尺寸政策（批次 0 已落地）

四类窗口的期望尺寸与最小尺寸统一在 `src/core-window-metrics.ts` 的 `WINDOW_METRICS` 表，启动时按所在屏可用工作区 `planWindow(kind, workArea)` 夹取：

| 窗口 kind | 期望尺寸（桌面） | 最小尺寸 |
| --- | --- | --- |
| splash | 720×420 | 720×420 |
| normal | 1180×800 | 360×640 |
| aux | 1040×760 | 360×480 |
| browser | 1280×860 | 360×420 |

- 桌面足够大（如 1920×1040）时结果与旧常量逐像素相同：720×420 / 1180×800（最小由 900×600 下沉到 360×640）/ 1040×760 / 1280×860。
- 小屏按 `min(期望, 工作区 − 边距)` 夹取：启动屏两侧各留 16px 边距（390 宽 → 358×420）；主窗/辅助窗/浏览器窗无边距夹取（768×1024 平板 → 主窗 768×800）。
- 最小尺寸不得大于工作区（工作区比 360×640 还小时跟随工作区，不出现「最小比屏还大」）。
- 主窗启动流程不变：启动屏先起 → `boot:finish` 时按窗口所在屏的 `workArea` 重算主窗尺寸与最小尺寸，并居中。
- 涉及文件：`src/sys-electron-main.ts`（主窗 / 启动屏 / 辅助窗 / `boot:finish`）、`src/sys-shell-browser-window.ts`（浏览器窗）。

### 旧值 → 新值

| 项 | 之前 | 现在 |
| --- | --- | --- |
| 主窗最小尺寸 | 900×600（挡住 768 竖屏平板） | 360×640（且不大于工作区） |
| 启动屏尺寸 | 写死 720×420（含最小尺寸） | `min(720, 工作区宽 − 32)` × `min(420, 工作区高 − 32)` |
| 辅助窗最小尺寸 | 720×480 | 360×480 |
| 浏览器窗最小尺寸 | 640×420 | 360×420 |
| 初始尺寸来源 | 各文件写死常量 | `WINDOW_METRICS` 单表 + `workArea` 夹取 |

## 4. 后续批次的落地约束（本规范怎么用）

- 批次 1 壳骨架：顶栏、编排画布三栏、应用态停靠、启动屏、报错页、辅助窗；所有新样式只写在 `<1024` 分支内。
- 批次 2 整页：设置、聊天工作台、AI 浏览器、日志页；顺手收编遗留 820/480 两处断点。
- 批次 3 面板与弹层：节点库、节点包、市场、属性面板、队列抽屉、对话框组、Stash；面板级统一用 `@container`。
- 批次 4 触控与回归：44px 命中、长按替代右键、hover-only 降级、safe-area / `dvh`，按本文件第 2 节四个视口截图回归。
- 验收口径：三基准视口（+ 底线）下逐页走主路径，无横向溢出、无按钮/文字裁切、核心操作可点，桌面 ≥1024 与改造前截图一致。

## 5. 批次 1 落地记录（2026-12-25）

范围：壳骨架（顶栏 / 编排画布三栏 / 应用态停靠 / 启动屏 / 报错页 / 辅助窗）。全部新增样式只落在 `@media (max-width: 1023px)` 与 `@media (max-width: 639px)` 分支内，≥1024 桌面外观零改动。

| 区域 | 文件 | 落地内容 |
| --- | --- | --- |
| 主壳顶栏 | `src/ui-AppTopShell.vue` | `<1024` 改两行栅格（第一行左/右簇、第二行页签独占整行），高度自适应；`≤639` 日志胶囊收成 28px 圆钮、模式切换只留图标、隐藏活动提示 |
| 编排画布 | `src/node-canvas-panel.ts`、`src/node-cap-board-skin.css` | `<1024` 默认收起左右栏（`showLeftPanel/showRightPanel = ref(!narrowViewport)`）；展开时 `.alpha-canvas-panel-root .az-side` 改绝对定位浮层（宽 `min(360px, calc(100vw - 40px))`），`.canvas-narrow-scrim` 点空白收起；跨档用 `matchMedia('(max-width: 1023px)')` 切换 |
| 应用态停靠 | `src/AppDockLayout.vue`、`src/ui-store.ts`、`src/core-app-dock-theme.css`、`src/core-responsive.ts` | 侧栏初始/占位宽度走 `clampDockSideWidth`（中等档 ≤220、紧凑档 ≤45% 宿主宽）；`<640` 由 `ensureCompactCollapse` 自动收起两侧为单栏，用户展开侧栏时 `compactDockColumnWidths` 按「侧栏≈72%、中栏保底 120」分配列宽；分割条可抓热区在 `<1024` 或粗指针先放到 16px（`-6px` 外扩），批次 4 按 44px 命中提到 44px（`-20px` 外扩） |
| 全局报错页 + 启动屏 | `src/index.html` | `<1024` 收主区/启动信息栏内边距；`≤639` 报错顶栏隐藏圆形动作钮/镜像钮/模式文字、元信息标签列 72→56、操作钮可换行；启动信息栏改两列并隐藏小标签 |
| 辅助窗 / 全屏浮层 | `src/App.vue` | `<1024` `.azb-aux__rail` 收窄至 112px、浮层顶栏内边距收紧；`≤639` 辅助窗切纵向、侧栏改顶部横向滚动页签、关闭钮 40px；拖放卡内边距改 `clamp()` |

守卫：`src/responsive-spec.test.ts` 的「批次 1」两组用例（纯函数：`clampDockSideWidth` / `compactDockColumnWidths`；接线：上述各文件必须存在对应分支与符号）。

## 6. 批次 2 落地记录（2026-12-25）

范围：整页（设置 / 聊天工作台 / AI 浏览器 / 日志页）+ 收编遗留断点（820 / 480 两处清零）。全部新增样式只落在 `@media (max-width: 1023px)` 与 `@media (max-width: 639px)` 分支内，≥1024 桌面外观零改动。

| 页面 | 文件 | 落地内容 |
| --- | --- | --- |
| 设置页（模型 / 通用 / 快捷键 / 关于 + 外观等） | `src/node-alpha-settings.css` | `<1024` 侧栏 `min-width 168 / max-width 200`（内联拖宽值被上限夹住）、内容区内边距 32→20；`≤639` 对话框改纵向、侧栏改顶部横向滚动分类条（`width:auto !important`、隐藏标题与拖手）、内容内边距 16、设置行 `flex-wrap` 且说明占满一行、下拉 `min-width:0 / flex:1 1 160px`、快捷键表与模型编辑网格 `1fr` 单列（表头隐藏）、关于页 hero/信息行可换行、技术栈网格独占整行 |
| 聊天工作台 | `src/ui-ChatWorkbench.vue`、`src/ui-chat-workbench.css` | `<1024` 三栏改单列主区（`minmax(0,1fr)`），左右栏改 `position:absolute` 抽屉（宽 `min(320px, 86vw)`，`.is-open` 显形），顶栏新增仅窄屏可见的 `cw__drawer-btn` 两枚开关 + 遮罩 `.cw__scrim` 点击收起，气泡 `max-width:100%`，副标题隐藏；`≤639` 消息与输入区间距收紧、输入脚注可换行。桌面档开关 `display:none`、两栏原样 |
| AI 浏览器 | `src/ui-ShellBrowserView.vue` | 原 `@media (max-width: 820px)` 收编为 639 块；`<1024` `.azb-rail--open` 宽度夹到 `min(--rail-w, 72vw)`；`≤639` 顶栏隐藏低频图标钮（拾取/Agent/登录，登录仍在菜单内）、地址栏站点名限宽 84px、主页设置浮层贴边、主页目录单列 |
| 日志页 | `src/ui-LogPanel.vue` | `<1024` 工具条/表格单元/运行列表内边距收紧；`≤639` 搜索行独占整行、筛选器等分、隐藏上下文列、压缩时间/来源列宽、消息两行折行（`-webkit-line-clamp: 2`）、端口页签提示隐藏、端口原文列最小宽降到 180 |
| 助手摘要 | `src/ui-AssistantSummary.vue` | 原 `@media (max-width: 480px)` 收编为 639（`<640` 操作钮纵向） |

守卫：`src/responsive-spec.test.ts` 的「批次 2 · 整页窄屏分支（接线守卫）」6 条用例；`LEGACY_MEDIA_WIDTHS` 清空（遗留断点清零）。

未验证 / 留到后续：与批次 0/1 相同，三基准视口真机截图回归统一排在批次 4；面板与弹层（节点库/节点包/市场/属性面板/队列抽屉/对话框组/Stash）排批次 3，触控 44px / 长按 / hover 降级排批次 4。

## 7. 批次 3 落地记录（2026-12-25）

范围：面板与弹层（B1/B2/B3/B6/B8 确认框/B10/A13/A14），新增宽度断点只用 639 / 1023，≥1024 桌面外观零改动。

| 面板 / 弹层 | 文件 | 落地内容 |
| --- | --- | --- |
| 节点库侧栏 | `src/ui-NodeLibraryPanel.vue` | `<1024` `.alpha-lib` 宽上限 `min(420px, 100vw - 24px)`、头部动作可换行；`≤639` 上限 `100vw`、页签行可横滑 |
| 节点包面板 | `src/ui-NodePackagesPanel.vue` | `<1024` 工具条与远程输入行换行、计数独占一行、组读数不强制单行；`≤639` 远程输入框独占整行 |
| 市场页 | `src/node-alpha-editor-shell.css` | `<1024` 远程行与条目头换行、版本号与动作不再右侧死顶；`≤639` 远程输入框独占整行 |
| 右侧属性面板 | `src/ui-right-side-panel.css` | `<1024` 宽 `clamp(240px, 30vw, 320px)` + 上限 `min(320px, 100vw - 24px)`；`≤639` 全宽 `100vw` 抽屉 |
| 右侧导航抽屉 | `src/ui-AppRightDrawer.vue` | 基础规则补 `max-width: calc(100vw - 32px)`；`≤639` 宽 `calc(100vw - 24px)` |
| 确认弹窗 | `src/ui-AppConfirmModal.vue` | 按钮行 `flex-wrap`、弹窗 `max-height: calc(100dvh - 32px)` 可内滚；`≤639` 宽 `calc(100vw - 24px)` |
| 工作流开始列表 | `src/ui-WorkflowStartList.vue` | 头行与动作行 `flex-wrap` |
| 能力面板 | `src/ui-CapabilityPanel.vue` | `<1024` 行可换行，140px 固定控件改 `flex: 1 1 120px; max-width: 100%` |

守卫：`src/responsive-panels-guard.test.ts`（3 条：八文件接线锚点、断点白名单、桌面宽度基准零改动）。独立于 `responsive-spec.test.ts`，避免并行批次撞文件。

未做（留批次 4 或后续）：`ui-QueueDrawer.vue`（已随 ComfyUI 运行条移除）/ `ui-ColorPickerModal.vue` 全仓无 CSS 定义，属历史 WQ 遗留（队列抽屉仅调试 API 暴露）；补外观基线会改动桌面档，故不在本批静默改；触控 44px / 长按替代右键 / hover 降级 / safe-area / 四视口真机截图回归排批次 4。

## 8. 批次 4 · 触控与交互降级（2026-12-25，两段落地）

第一段做 44px 命中、长按替代右键、hover 降级；第二段做动态视口高度 / 安全区 / 四视口真机截图回归。

| 能力 | 唯一出处 | 落地内容 |
| --- | --- | --- |
| 44px 最小命中 | `--an-touch-target: 44px`（`src/node-alpha-design-tokens.css`）与 `TOUCH_TARGET = 44`（`src/core-responsive.ts`，守卫锁等） | `src/ui-responsive-touch.css` 在 `<1024` 或 `(pointer: coarse)` 下用透明 `::before` 把顶栏圆钮、窗控、浏览器图标钮、节点库收藏钮、工作流列表钮热区居中扩到 44×44，视觉尺寸不变；`src/core-app-dock-theme.css` 停靠拖手热区由 8px/16px 提到 44px（视觉细线不变） |
| 长按替代右键 | `src/core-long-press.ts`（`LONG_PRESS_MS = 500`、`LONG_PRESS_MOVE_TOLERANCE = 10`），`src/sys-main.ts` 启动时 `installLongPressContextMenu(document)` 一次安装 | 粗指针按住 500ms 且位移 ≤10px 在原触点合成 `contextmenu`，全部既有右键菜单一次覆盖（停靠/节点库/画布/顶栏等）；吞掉紧随 click，排除输入控件、`[data-no-long-press]`、滚动/滑动、桌面鼠标；原生右键到来时撤掉待触发长按 |
| hover 降级 | `src/ui-responsive-touch.css` 的 `(pointer: coarse), (hover: none)` 分支 | 节点库收藏钮、消息 footer 常显；停靠分割条细线握把常显；图标钮 hover 文字气泡停用（触屏靠 title/aria-label） |

守卫：`src/responsive-touch-guard.test.ts`（11 条：真实 DOM 事件行为 + 令牌/样式/入口接线；顶层样式零规则保证桌面 ≥1024 外观不动）。

### 第二段 · 动态视口、安全区与四视口真机回归

| 能力 | 唯一出处 | 落地内容 |
| --- | --- | --- |
| 动态视口高度 | `src/App.vue` `.app-root`、`src/core-05-app-layout.css` `.app-shell`、`src/ui-chat-workbench.css` `.cw` | 均保留 `height: 100vh` 回退并紧跟 `height: 100dvh`；桌面两者等价，外观零改动 |
| 安全区 | `src/index.html` viewport 加 `viewport-fit=cover`；`src/ui-responsive-touch.css` 第三段媒体分支 | `<1024` 或粗指针下 `.app-root` / `.app-shell` / `.cw` 补 `env(safe-area-inset-{top,right,bottom,left}, 0px)`；桌面 env=0 且无规则 |
| 四视口回归 | `src/core-responsive.ts` 的 `BASELINE_VIEWPORTS` + `MIN_VIEWPORT`（唯一出处）；`scripts/audit-responsive-viewports.mjs` 解析该表 | CDP 在真实 Electron 实例上逐视口截图并量测横向溢出、根高/视口高、视口内按钮硬裁切与中心命中；桌面 1180×800 做 before/after 像素对拍 |

守卫：`src/responsive-viewport-guard.test.ts`（5 条：视口表、viewport meta、三处 dvh 回退顺序、安全区只在媒体分支、回归脚本不另抄视口常量）。

实测（`.scratch/verify-aziya/0060-responsive-batch4-viewport/viewport-report.md`）：四视口横向溢出均 0、根高=视口高、硬裁切 0、视口内按钮中心命中全通过（phone 22/22、tablet 23/23、desktop 29/29、floor 19/19）；桌面 1180×800 像素差异 0/944000（0%）。

未覆盖：真实手机/刘海屏硬件的 `env(safe-area-inset-*)` 非零取值（CDP 模拟只验媒体分支与桌面 0 影响）；`ui-QueueDrawer.vue`（已随运行条移除）/ `ui-ColorPickerModal.vue` 当时仍无 CSS 定义。
