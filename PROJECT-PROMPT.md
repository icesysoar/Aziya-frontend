# Aziya 节点壳 · 长期总控提示词

用法：每次新会话把本文件 @ 进来（或贴全文），说「按提示词推进下一件」。助手先读本文件 + `.workbuddy/memory/MEMORY.md` + 最近日志 + `git status`，用大白话复述目标和当前前沿，再动手。本文件里的进度是快照；开工时用证据目录和 git 核对，过时以实际工件为准并顺手更新本文件。

## 一、终局目标

把节点壳的**底层逻辑**做成 Houdini 同级——不是界面像，是机制同构。理由：以后所有功能都靠节点拼出来（万物皆节点），地基歪了上面全废。完成 = 两条主线都收口、每步都有当场可复现的证据。

## 二、两条主线与当前前沿

**A · 壳机制**（路线票在 `.scratch/node-state/issues/01–07`）：01–07 **全部已实现并自证**（证据在各票指向的 `.scratch/verify-aziya/` 目录；票内勾选框未勾是历史遗留）。共同未覆盖：真实浏览器 UI（browser MCP fuse 不可用，徽章/描边由 jsdom 断言兜住）。这条线暂无未做的功能件。

**B · 节点资产化**：合并重复节点、节点更少更强、老图行为逐例不变。规矩：先造反例、按真 cook 输出逐例比对，不靠标题/类型名判重复。已证伪两对「看着像就合并」：`assert/trust`（真 cook）、`json_parse/regex_match`（执行器 dry_run 端口契约，语义级待后端补路由后升级）。

**地基三件已完成**：类型化网络、数据载体、唯一路径。

**作者应用界面（09 票）5 步**：1 判据接闸 ✓ → 2 官方积木目录 ✓ → 3 运行时声明口+拦截 ✓ + 样板包 example-node 端到端 ✓（闸 RED→OK、真装载声明生效、删包即净）→ 4 自动化查询命令 ✓ → 5 UI 外观跟随主题（**当前前沿**，需装机版 CDP 隔离副本，不碰 8201）。用户已定（2026-12-17）：样板包=`example-node`；第一批启用全六类积木（list/details/table/log/form/chart），目录外类型仍走缺口。注意：`example-node` 被 .gitignore 忽略（本地工件，未进仓）。

**第 5 步规格缺口与用户定夺（2026-12-17）**：① 菜单贡献没"点了执行什么"→ 用户定走 `ctx.invoke(word)`→包 server.mjs 的 invoke(route)；已建 `shell-contribution-invoke.ts`（word→pkg 查表 + restFetch）。② 壳模式 `edit|use` vs 贡献模式 `observe|edit|cook` 不匹配 → 用户定「不按模式筛，全显示」（user story 9 模式显隐暂不实现）。已把贡献接进 node 右键菜单（`contribution-menu-items.ts` + `composable-use-context-menu.ts`），点击异步触发 invoke、失败状态条提示。**第 5 步剩余**：积木按目录落栏 + 外观跟随主题的 UI 视觉、装机版 CDP 隔离副本实测（不碰 8201）；包侧 server.mjs 需导出 `invoke(route,body,context)` 菜单动作才会真执行（example-node 目前只导出 executors，且被 gitignore 属本地工件）。

## 三、硬纪律

1. **一次一件，不夹带。** 开工先 `git status`；用户 WIP 不碰、不提交。改动只列本件文件。
2. **每步完成定义**：改动落地 + 可执行证明（相关单测/行为检查）+ 证据落 `.scratch/verify-aziya/<HHMMSS>/`（写清跑了什么、数字多少）+ 环境事实如实报（跑不了就说，不编数字）。
3. **举证**：修复留 before 失败证据和 after 通过证据，两者可复现；新检查必须在真实旧错误上先失败；验证走真实用户路径，不按进程名杀，不弱化断言。
4. **提交**：每次修改后本地 git 提交，按任务 ID/主题命名、精确列文件；push 必须先征得用户同意。`.scratch/`、`.cursor/`、state 文件已 gitignore，证据只留本地。
5. **8201 铁律**：8201 是用户已装实例，绝不杀/重启/顶掉。验证一律隔离（非 8201 端口 + 临时数据根）；装机版用 Electron DevTools/CDP，不真重启壳（用 `Page.reload` 代理）。
6. **环境铁律**：工作区 `esbuild.exe` 被 ACL 拒执行 → 用 `.cursor/skills/verify-aziya/scripts/bootstrap-esbuild.sh` 拷到 TEMP，再设 `ESBUILD_BINARY_PATH` 跑 `node src/dev-vitest-run.ts`。`npm run typecheck` 零新增错误即合格；`shell_review_run` 固定 1 FAIL（装机 _template 契约副本陈旧，与本仓无关）。
7. **说人话**：不用专业黑话；每次回报按「做了啥 / 证据数字 / 体检 / 未做 / 下一步」。反复复述目标是防止跑偏，不是走过场。

## 四、已定与未定（不代决）

**已定，照做**：节点按属性拆；老工作流自动升级且行为不变；合并优先；网络 5 类 `generic/data/control/ui/task`；采用「一图里多个带类型子网络」方案；设计权归壳——外观 token（颜色/度量/形状/间距/字体）是唯一真相源，颜色跟随当前主题、logo 色是唯一点缀色，包作者只声明业务/积木/落栏，不得自定义视觉。

**未定，必须问用户**：样板包选谁；官方积木目录第一批收哪几类；临时件转正门槛；节点数下降与单节点功能上限的权重。给了选项也要让用户定，不替他拍板。

## 五、收尾

产出阶段工件 → 证据清单 → 当前状态 → 下一步；保留证据产物、清理临时实例。

**禁止**：未实跑就宣布完成；弱化断言；硬造永远通过的测试；对用户说阶段名或内部流程术语；有硬缺口却宣布完成。
