# HDA 插槽规范（四套原版档）

> 本文件由 `scripts/render-author-docs.mjs::renderAuthorDocs` 从 `src/hda-appearance-registry.ts` / `src/hda-slot-registry.ts` 等真实实现渲染；校验入口 `scripts/check-author-artifacts.mjs`。

## H1-规范四槽

HDA 规范四槽（`HDA_CANONICAL_SLOTS`）：sessionList、conversation、composer、context，四套原版工作流共同对应同一份通用 HDA 定义。事实来源：`src/h6-canonical-alias.ts::H6_CANONICAL_TYPES` 与 `node-packages/h6-canonical-nodes/parts.mjs::SLOTS`。

S9 插槽登记（`src/hda-slot-registry.ts`）把作者声明解析成四类闭表插槽 `HDA_SLOT_KINDS = ['panel', 'port', 'appearance', 'behavior']`：

- 面板槽 panel：`HDA_ALLOWED_PANEL_VARIANTS`（规范四槽 ∪ 官方面板九型）；
- 端口槽 port：`AUTHOR_DATA_FLOW_TARGETS`（T3 通用事件字段 ∪ aziya.geo.v1 point 属性名）；
- 外观槽 appearance：`HDA_SEMANTIC_TOKEN_ROLES`（以 `semantic:` 前缀）与 `HDA_METRIC_WHITELIST.keys`（以 `metric:` 前缀）；
- 行为槽 behavior：`AUTHOR_WORKFLOWS`（六个工作流闭表，附事件类型与需求 id）。

`isAllowedHdaSlot(kind, id)` 要求槽类与槽 id 同时命中白名单；`resolveHdaSlots` 先经 S4 清单校验归一化，再按闭表逐类解析，输出深度冻结，越权或歧义（如端口槽目标重复）一律抛错判红；`validateHdaSlots` 返回错误数组（空数组 = 合规）。

## H2-四套原版外观档闭表

四套原版外观档闭表 `HDA_APPEARANCE_PROFILE_IDS`：dsh、workbuddy、evox、trae；唯一真相源 `src/hda-appearance-registry.ts`，档外名称返回 null / 判红，不猜。旧 preset `deepseek` 对应 dsh，`fifth` 不在闭表内。

四档登记（`HDA_APPEARANCE_PROFILES`，由 `registerHdaAppearanceProfile` 从 `HDA_APPEARANCE_PROFILE_SOURCES` 生成并深度冻结）：

- dsh（DSH 工作流）：来源 `DSH/workflows/dsh.json`，page=dsh-workflow，sourcePanels=dsh.start、dsh.chat、dsh.input、dsh.sessions、dsh.engine、dsh.carrier.frame
- workbuddy（WorkBuddy 四板块）：来源 `WorkBuddy/workflows/workbuddy.json`，page=workbuddy，sourcePanels=wb.conversation-list、wb.input-box、wb.conversation-content、wb.side-panel
- evox（EvoX 工作流）：来源 `EvoX/workflows/evox.json`，page=evox，sourcePanels=evox.sidebar、evox.chat、evox.files
- trae（Trae 工作台）：来源 `Trae/workflows/trae-solo.json`，page=trae-solo，sourcePanels=trae.tasks、trae.explorer、trae.git、trae.editor、trae.chat、trae.context、trae.review、trae.engine、trae.terminal、trae.docs

`validateHdaAppearanceProfile` 返回全部错误（空数组 = 合规），`registerHdaAppearanceProfile` 有错抛「HDA 外观档登记判红」；`loadHdaProfile(id)` 对 dsh 走 H2 原版档、其余三档走 H8 迁入档，档外返回 null。

## H3-官方面板九型与变体白名单

官方面板九型（`HDA_PANEL_VARIANT_IDS`，与 `src/workbench-panel-types.ts::WORKBENCH_PANELS` / `src/workbench-panels.ts::shellWorkbenchPanels` 一一对应）：workbench.sourceControl、workbench.editor、workbench.agentChat、workbench.explorer、workbench.terminal、workbench.taskList、workbench.context、workbench.review、workbench.engine。

允许登记的面板变体白名单 `HDA_ALLOWED_PANEL_VARIANTS` = 规范四槽（sessionList、conversation、composer、context） ∪ 官方面板九型；共 13 项，`isAllowedHdaPanelVariant(raw)` 只认该闭表，表外返回 false。各档默认面板变体（`HDA_APPEARANCE_PROFILES[id].panelVariants`）：

- dsh：sessionList、conversation、composer、context
- workbuddy：sessionList、conversation、composer、context、workbench.taskList、workbench.agentChat、workbench.context
- evox：sessionList、conversation、composer、context
- trae：sessionList、conversation、composer、context、workbench.sourceControl、workbench.editor、workbench.agentChat、workbench.explorer、workbench.terminal、workbench.taskList、workbench.context、workbench.review、workbench.engine

## H4-度量白名单

度量白名单 `HDA_METRIC_WHITELIST` 分三张闭表：键 keys、枚举 enums、壳度量 token tokens；校验入口 `isAllowedHdaMetric(key, value)`：键不在闭表或值非字符串返回 false；有枚举的键只认对应枚举；尺寸键只认 `var(--an-*)` 且 token 名必须落在 tokens 白名单；禁裸像素、禁私有 CSS 变量。

- keys（13 个）：density、radius、skin、head、welcome、composer、actions、empty、gap、padding、maxWidth、width、height
- enums：density=compact|normal|spacious；radius=none|sm|md|lg|xl|pill；skin=compact|standard|spacious；head=default|title|tabs|menu|none；welcome=hero|compact|ide|none；composer=card|flat|ide|pill；actions=inline|vertical|cards|progress；empty=center|left|hidden
- sizeKeys：gap、padding、maxWidth、width、height
- tokens（HDA_METRIC_TOKENS，33 个）：--an-space-0、--an-space-1、--an-space-2、--an-space-3、--an-space-4、--an-space-5、--an-space-15、--an-space-25、--an-space-6、--an-space-8、--an-radius-2xs、--an-radius-xs、--an-radius-sm、--an-radius-ms、--an-radius-m、--an-radius-mm、--an-radius-md、--an-radius-s、--an-radius-lg、--an-radius-xl、--an-radius-pill、--an-text-xs、--an-text-sm、--an-text-base、--an-text-base2、--an-text-lg、--an-text-xl、--an-text-2xl、--an-text-3xl、--an-widget-h-sm、--an-widget-h-md、--an-widget-h、--an-widget-h-lg

## H5-壳语义 token 与强调色

共享语义角色表 `HDA_SHARED_SEMANTIC_TOKENS` 把语义角色映射到壳语义 token（全部 `var(--an-*)`），完整语义角色白名单 `HDA_SEMANTIC_TOKEN_ROLES` = 共享角色 + accent（共 29 项）；`resolveHdaSemanticToken(profileId, role)` 返回壳语义 token、未知档名或角色返回 null 不猜，`resolveHdaSemanticTokenName` 返回不含 `var()` 包裹的 token 名。语义角色清单：

- surface → var(--an-wb-surface)
- surfaceSoft → var(--an-wb-surface-soft)
- card → var(--an-wb-card)
- border → var(--an-wb-border)
- borderStrong → var(--an-wb-border-strong)
- text → var(--an-wb-text)
- textMuted → var(--an-wb-text-muted)
- textSubtle → var(--an-wb-text-subtle)
- hover → var(--an-wb-hover)
- selected → var(--an-wb-selected)
- inputBg → var(--an-wb-input-bg)
- inputBorder → var(--an-wb-input-border)
- inputPlaceholder → var(--an-wb-input-placeholder)
- commitBg → var(--an-wb-commit-bg)
- commitFg → var(--an-wb-commit-fg)
- accentFg → var(--an-wb-accent-fg)
- success → var(--an-wb-success)
- warning → var(--an-wb-warning)
- danger → var(--an-wb-danger)
- emptyText → var(--an-wb-empty-text)
- tabbarBg → var(--an-wb-tabbar-bg)
- codeBg → var(--an-wb-code-bg)
- divider → var(--an-divider)
- primary → var(--an-primary)
- foreground → var(--an-foreground)
- background → var(--an-background)
- mutedForeground → var(--an-muted-foreground)
- cardForeground → var(--an-card-foreground)

四档强调色（`HDA_PROFILE_ACCENT_TOKENS`）：

- dsh → var(--an-el-deepseek-accent)
- workbuddy → var(--an-el-workbuddy-accent)
- evox → var(--an-el-evox-accent)
- trae → var(--an-el-trae-accent)

颜色纪律：只准引用壳语义 token（`var(--an-*)`）与上述四档强调色；禁硬编码色值，禁私有 CSS 变量写在档外。H5 闸（`src/hda-appearance-gate.ts`）与 `validateHdaAppearanceProfile` 对档外裸色值、私有变量、跨档强调色一律判红；语义角色不在闭表内同样判红。

## H6-壳边界与判红

外观全归壳：档名闭表、面板变体白名单、度量白名单与语义 token 角色白名单均归壳唯一真相源 `src/hda-appearance-registry.ts`；壳按 HDA 实例 id 注入作用域样式，包不得自造私有 token 或档外硬编码色值，也不下放样式 DIY 权限。作者清单只能在白名单四格（panelVariants / metrics / semanticRoles / accentToken）内 DIY，并由 S14 `src/hda-appearance-generator.ts` 沿 S9 插槽解析与壳原版基线合成外观档，不产出 CSS 声明。

判红依据：`node-packages/PACKAGE-CONTRACT.md` §9.4.1（壳托管外观档）——未登记档名、档外硬编码色值、档外私有 CSS 变量、越权度量 / 面板变体 / 原生控件例外一律判红，不弱化既有断言、不绕开契约闸。比对取证：`scripts/compare-original-skins.mjs`（S21）对 dsh / workbuddy / evox / trae 四档独立比对，原版无对应样式元素处如实标 N/A，不伪造 1:1；`scripts/check-author-artifacts.mjs` 对本文档逐节校验，缺项或语义越权即判红。
