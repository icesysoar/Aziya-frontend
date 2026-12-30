# Aziya 改进总路线（唯一真相源）

> **本文件是仓内唯一的改进/过程文档**（2026-12-23 整合确立）。原先散落的改进/过程文档已全部吸收进本文件并删除，原件都在 git 历史里（`git log --diff-filter=D --name-only -- docs/ PROJECT-PROMPT.md` 可查）：
> `docs/aziya-houdini-parity-audit.md`（11-30 快照，已被判过期）· `docs/houdini-node-model-gap.md`（12-01 快照）· `docs/houdini-param-types-gap.md`（12-01 快照）· `docs/aziya-houdini-parity-h05.md`（总验收台账，完成项已沉淀入 §1/§4）· `docs/node-package-distribution-azpkg.md`（设计已实现）· `docs/aziya-houdini-roadmap.md`（由本文件取代）· 根目录 `PROJECT-PROMPT.md`（终局目标/硬纪律/已定拍板并入 §0/§5/§6）· `2026-12-23/EvoX-b997985c/aziya-架构问题与迭代建议.md`（未跟踪草稿，P0/P1/P2 债务并入 §2-B 与 §3）。
>
> **纪律：新改进项只写进本文件 §2/§3，不开新文档；完成即从 §2 划掉、教训进 §4；过程证据进 `.scratch/`（不入库），长期记忆只有 git 历史 + 本文件。**

---

## 0. 终局目标与一句话现状

**终局目标**（承自原 PROJECT-PROMPT.md）：把节点壳的**底层逻辑**做成 Houdini 同级——不是界面像，是机制同构。以后所有功能都靠节点拼出来（万物皆节点），地基歪了上面全废。

**一句话现状（2026-12-23 实测）**：机制层与 Houdini 已同构（cook 拓扑/缓存/脏标记/子图递归全落地），外观数据与消费链已接通，资产层（版本化/变体/HDA 化/.azpkg 分发）成形；剩下的是**属性载体建而未接线、契约修订正式判定通道与边界棘轮、节点语义深度的本质差距**三件事。Agent 自动化面是超出 Houdini 的领先项，保持。时间/模拟维度裁定为纳入离散时间步求解器、排除物理级 3D 流体仿真（见 §2 A3）。

| 层次 | Houdini | Aziya 现状 | 同构度 |
|---|---|---|---|
| 执行机制（cook 模型） | 拓扑/缓存/bypass/冻结/必填口/报错即停 | 全部已对齐（`src/core-execution-engine.ts`） | ~95% |
| 外观数据 + 消费 | 36 形状 / 20 族旗标 / 211 类型色，三链到瓦片 | 三表已镜像且全部接通 | ~95% |
| 资产层（HDA） | 命名空间/版本/变体/打包分发 | 版本化+变体+蓝图 HDA 化+.azpkg 分发已落地 | ~85%（估） |
| 属性数据流 | point/vertex/primitive/detail 四层属性 | **载体已建（`src/core-data-carrier.ts`）但全仓零消费方** | ~10%（建而未接） |
| 规范（契约） | DialogScript + Help + 命名版本 | contract-11 + R15 每类型版本；修订台账 r1–r8 已立（`a129166`），正式修订级判定通道仍开放（§2 B2） | ~75% |
| 节点语义深度 | 200+ 真实算子、20 年沉淀 | 30 个可用包，24 个 util 纯函数 | **20%（本质差距）** |
| Agent 自动化 | 仅 Python/hbatch | 40 条 shell_* 自动化命令 + /api/run/* 受控运行面 + 写审计 | **反超（领先项）** |

> 读数口径：2026-12-23 代码实测；「估」字样的两行是本次整合的主观评级，其余沿用原路线图实测口径。

---

## 1. 已完成（结论清单；过程与证据在 git 历史与测试里）

| 里程碑 | 结论 | 耐久锚点 |
|---|---|---|
| M1 机制对齐 | cook 7 语义 14 用例两路径一致；取消/超时/崩溃隔离；活体进度；参数控件；帮助四段 | `src/core-execution-engine.ts` + 同名 test |
| M2 消费链 | 颜色表/族旗标/参数元数据（hint/disablewhen/group）全部接到瓦片与属性栏 | `src/node-type-color.ts`、`src/node-flag-family-wiring.ts`、`src/m2c-widget-meta-render.test.ts` |
| M3 规范 | R15 每类型版本（规则/闸/运行时别名与播报）；契约版本号裁决=不升号（见 §6） | `src/shell-asset-version.ts`、`src/shell-asset-version-runtime.ts`、`src/contract-r15-asset-version.test.ts` |
| M4-a/b 资产层 | 资产版本化+命名空间；变体模板库（shell.agent 三变体，唯一写通道原子落盘） | `src/shell-asset-variants.ts`、`src/m4b-asset-variants.test.ts` |
| M4-d 蓝图 HDA 化 | 身份/历史/变体/统一资产定义/.azpkg 分发三片全部落地 | `src/blueprint-hda.ts`、`src/blueprint-azpkg.ts`、`src/m4d3-blueprint-azpkg.test.ts` |
| .azpkg 分发 | 打包 CLI + 导入校验（保留归属/缺依赖判红/版本冲突须 force）已实现 | `src/sys-pack-package.ts`、`npm run pack:package` |
| M4-c 性能（部分） | 单节点 SVG 减量：整页 DOM −21.6%，zoom=0.2 静止 59.5fps；交互仍未达 60fps（→ §2 C2） | commit `543c9f6` |
| 壳机制票 01–07 | 全部实现并自证（真实浏览器 UI 未覆盖，由 jsdom 断言兜底） | `.scratch/node-state/issues/`（本地票） |
| 节点资产化 B 线 | 用户图合并候选 7 对验证、0 可合并（三对「看着像」被真 cook 证伪），当前版收口 | 原 PROJECT-PROMPT §二（已并入本行） |
| Agent 自动化面 | 40 条 shell_* 自动化命令 + 受控运行面（只读/运行/受控调参，写图端点禁止）+ 写审计 | `node-packages/routes/core/routes-run.ts` |
| 地图校准（原任务 1.1） | CLAUDE.md 对齐 2026-12-23 事实：contract-11 / 31 规范包 / 144 引用 / CDP 默认关闭 | commit `91e9dc5` |
| 文档-事实漂移门禁（原任务 1.2） | CLAUDE/契约首屏/代码三处版本一致性，已收录 gate:aziya | `src/doc-contract-version-consistency.test.ts`、commit `04ec219` |
| 死依赖清理（原任务 1.3） | 移除 @codemirror/* ×6 与 echarts（src 零 import） | commit `1ba860e` |
| registry 口径成文（原任务 1.4） | registry.json 由 bootstrap 在启动/⟳ 重扫时重建；3 包文件是 12-21 旧快照，非缺陷 | node-packages/README.md「登记表 registry.json 的口径」节、commit `bafd01c` |
| 契约修订台账 | r1–r8 逐次修订追加一行、不重排不删除；32 份包内副本逐字同步 | node-packages/PACKAGE-CONTRACT.md 首屏台账、commit `a129166` |
| C3 注释对象 | 画布注释 = 与分组并列的自由文本卡片：数据模型 + 渲染消费者（CommentLayer）+ 保存/读回全链 + 右键「添加注释」入口；F02 20/20、G01/G02 往返不伪造；`gap-f02-comment-node` 收口（gaps 42→41） | `src/node-comments.ts`、`src/node-comment-layer.ts`、`src/node-alpha-comment-layer.css`、`src/canvas-edit-actions-f02.ts` |

---

## 2. 未完成（三条线；这就是「哪些没完成」的完整清单）

### A · 引擎能力线
- **A1 属性载体零接线（头号缺口）**：四层属性载体 aziya.geo.v1（vertex/point/primitive/detail，7 类型，P/N/v/id/name/uv/Cd 约定）已建好，但 grep 全仓只有自身文件引用它——建而未接线。Houdini 的数据流全靠属性流转；不接线，「数据层同构」就是纸面同构。
- A2 表达式深度（可选、暂缓）：现有 ch('节点/参数') 通道引用 + 受限四则（递归下降、无 eval）。**安全收口不得回退**；仅当真实需求出现才评估最小扩展（不引入时间变量）。
- A3 时间/模拟维度：**新裁定（1 项，2026-12-30）**：「离散时间步求解器」**纳入范围**（离散帧/步推进、确定性求值与状态累积，服务业务工作流壳的时序计算）；**明确排除物理级 3D 流体/火焰实时模拟与 GPU 渲染**（不做连续介质物理与实时渲染，不是 3D DCC），排除项不立项、不再纠结。

### B · 架构健康线（2026-12-23 专家诊断；B1/B5/B6 已当日收口，见 §1）
- **B2【P0→P1】契约修订正式判定通道**：修订台账 r1–r8 已立（`a129166`，登记面解决），但加法修订的**正式判定**（修订级 contract-11.rN 判定，或升 contract-12 + 存量宽限窗）仍缺——包作者还是无法机器可查地声明兼容目标 → 对应 §3 任务 2.1。
- B3【P1】边界渗漏无棘轮：src→node-packages 引用 144 处（CLAUDE.md 已校准口径），未逐项分类（合法契约测试 vs 真渗漏）→ 对应任务 2.2。
- B4【P1】巨型文件：`src/ui-ShellBrowserView.vue` 5522 行、`src/sys-server.ts` 3524 行、`src/App.vue` 2797 行；713 文件平铺靠文件名前缀分层。随功能顺带拆，不 big-bang → 对应任务 4.3。
- 待核验：`node-llama-cpp` / `sherpa-onnx-node` 是否懒加载（读 `src/sys-stage-llm-runtime.ts`）。
- B7【P2】基线台账漂移（2026-12-23 整合期间新发现）：`docs/aziya-baseline-manifest.json` 快照（80 条工作流）落后于实况（83 条）——`~/.aziya/workflows` 新增 3 个 `loop-default-*.json`（快照生成于 12-22），`src/baseline-h01.test.ts` 因此红。修法：重跑 `node scripts/aziya-baseline-scan.mjs` 重建台账与 gaps（重建后 §2 C5 的「41 条」计数与本行同步更新）。属用户本地数据漂移，非代码缺陷。
- ✅ 已收口：B1 CLAUDE.md 校准（`91e9dc5` + 漂移门禁 `04ec219`）· B5 死依赖移除（`1ba860e`；SettingsModal 的 echarts 标签串是纯文本，不受影响）· B6 registry 口径成文（`bafd01c`）。

### C · Houdini 对齐尾巴
- C1 M3-a 实景：仓内 0 个包用 `::` 版本后缀，「旧引用→别名解析→auditAssetVersions 播报」端到端未在真包上跑过。
- C2 M4-c 60fps：1000 节点交互 ~40fps（基线 40.97），需自研保留尺寸缓存的视口裁剪，或隔离 flowViewport 父级重渲染域。
- C4 M5 节点语义深度（长期）：30 个可用包里 24 个是 util 纯函数，缺领域算子——只能一个个做，无法靠机制补齐。
- C5 缺口登记表：`docs/aziya-baseline-gaps.json` 41 条（其中 5 条用户 WIP，Agent 不动）。
- C6 作者应用界面 09 票第 5 步收尾（积木按目录落栏 + 外观跟随主题 + 装机版 CDP 隔离副本实测）：原 PROJECT-PROMPT 标为「当前前沿」，后续路线图未再提及，**状态待核**。

---

## 3. 4–6 个月 SMART 计划（每项可由「程序员 + 子 Agent」独立认领）

> **共同纪律**：开工先读本文件 + CLAUDE.md；`git status` 确认不在他人/用户的在途文件上动手；单任务单提交；交付前 `npm run gate:aziya` + `npm run typecheck` + `npm test` 全绿；证据落 `.scratch/verify-aziya/<HHMMSS>-<任务>/`。
> **子 Agent 认领方式**：本表即工单——只做「入口/禁区」列出的文件，验收命令不通过不算完成；每项时间盒 ≤2 周，做不完就拆小再认领。

### 第 1 月 · 地图校准与止血（B1/B5/B6）—— ✅ 已提前完成（2026-12-23 11:56）

原四票全部落地并归档于 §1（commits `91e9dc5` / `04ec219` / `1ba860e` / `bafd01c`）；漂移门禁 `src/doc-contract-version-consistency.test.ts` 已收录 gate:aziya。本月无余票，可提前认领第 2 月任务。

### 第 2 月 · 契约与边界纪律（B2/B3/C1）

| # | 任务 | 验收 | 入口 / 禁区 | 盒 |
|---|---|---|---|---|
| 2.1 | 契约加法修订正式通道：台账已立，补修订级 contract-11.rN 判定或升 contract-12+存量宽限窗；判定实现支持修订级 | 全部存量包 `npm run check:package -- <pkg>` dry-run 零判红；修订级判定单测绿；构造违规证伪判红 | 入口：src/shell-package-contract.ts、src/shell-review-checks.ts、node-packages/PACKAGE-CONTRACT.md（+32 份包内副本逐字同步）；禁区：首屏声明行改动必须同步三处锁 | 1 周 |
| 2.2 | 边界棘轮：144 处 src→node-packages 引用逐项分类（合法契约测试/真渗漏）→ 白名单 → gate 锁计数「只减不增」 | gate 输出基线计数；演示新增一处渗漏判红 | 入口：scripts/aziya-gates.mjs | 1 周 |
| 2.3 | M3-a 实景收口（C1）：造一个带 `::` 双版本类型的试验包，端到端验旧引用→别名解析→播报 | 新增测试 + `npm run gate:aziya` 绿 | 入口：src/shell-asset-version-runtime.ts、node-packages/_template | 3 天 |

### 第 3 月 · 引擎能力：属性载体接线（A1，头号优先）

| # | 任务 | 验收 | 入口 / 禁区 | 盒 |
|---|---|---|---|---|
| 3.1 | 载体一期：≥2 个真实节点产出/消费 aziya.geo.v1；readAttribute 覆盖链单点接入引擎执行路径；老输出（无 `__carrier__`）行为逐例不变 | **先写消费测试（当前零消费=RED）→ 实现 → GREEN**；src/graph-plain.test.ts 往返不变；全量绿 | 入口：src/core-data-carrier.ts、src/core-execution-engine.ts；禁区：不破坏老工作流行为逐例不变 | 2 周 |
| 3.2 | 载体二期：子图执行与 port_attributes/input_attributes 打通载体粒度；属性粒度下推到端口声明 | 扩展测试 + 隔离副本真机冒烟 | 入口：src/node-subgraph-run.ts、src/node-port-attributes.ts | 1 周 |
| 3.3 | 性能二期（C2）：自研保留尺寸缓存的视口裁剪，或隔离 flowViewport 父级重渲染域 | 1000 节点真机交互 ≥55fps（基线 40.97）、P95 帧时间下降；端口轨/标题不被裁（视觉回归） | 入口：src/node-canvas-panel.ts、src/node-canvas-core.ts | 2 周 |

### 第 4 月 · 语义与资产（C3/C4/B4）

| # | 任务 | 验收 | 入口 / 禁区 | 盒 |
|---|---|---|---|---|
| 4.1 ✅ | 注释节点（C3）：数据模型 + 渲染消费者 + 往返不伪造；gaps.json 移除 gap-f02 条目（已完成，见 §1「C3 注释对象」） | f02 测试绿 | 入口：src/canvas-edit-actions-f02.ts | 1 周 |
| 4.2 | 领域算子 ×3（C4 启动）：3 个真实业务算子（非 util），各带真实用例 + 反例合并判定 | `npm run check:package -- <pkg>` 绿 + 八步 Agent 验收 | 入口：node-packages/_template；禁区：先造反例再合并 | 2 周 |
| 4.3 | 巨型文件第一刀（B4）：`src/sys-server.ts` 按路由域切出第一片（随功能顺带，不 big-bang） | typecheck+test 绿；该文件行数下降；新代码不进巨型文件 | 入口：src/sys-server.ts | 1 周 |

### 第 5–6 月 · 收口与复审（C5 / A2 可选）

| # | 任务 | 验收 | 盒 |
|---|---|---|---|
| 5.1 | 缺口登记表收口（C5）：41 → ≤10（5 条用户 WIP 单列不计） | `node scripts/aziya-baseline-verify.mjs` 读数下降 | 持续 |
| 5.2 | 表达式深度评估（A2，**暂缓/可选**）：仅当真实需求出现才立项；决策写回本文件 §2 A2 | 决策记录落本文件 | 按需 |
| 5.3 | 全面复审：重跑 §0 现状表逐行对照；更新本文件；教训补 §4 | 第三方复核通过 | 1 周 |
| 长期 | M5 语义深度：每两周 1–2 个领域算子，直到 util 包占比 <50% | gate + 八步 Agent 验收 | 长期滚动 |
| 长期 | 测试结构盘点：测试文件按契约门禁/行为回归/快照三类归位，与 gate:aziya 条件组划清分工，找重复投入 | 结论一行进 §4，明细表落 .scratch（不入库） | 随容量 |

---

## 4. 已沉淀经验（完成项的教训，防复发）

1. **快照文档必过期**：11-30 的 parity-audit 22 天后就被继任者宣布过期。改进文档只留本文件一份；其余「票开完即焚」，git 历史就是台账。
2. **数据 ≠ 消费**：三张外观表曾长期零消费者（M2 的教训）；属性载体正在重蹈（A1）——接线时**先写消费者测试（RED）再写实现**。
3. **「不升版本号」累积修订会让契约变移动靶**（B2 的由来）：加法修订需要正式通道，别靠口头纪律；修闸先问激励结构，判红是功能不是障碍。台账（r1–r8）只解决登记，不解决判定。
4. **两路径一致是引擎验证金标准**：cook 语义用「同图 localStorage 开关两路输出一致」验，不是单测自说自话。
5. **合并节点前先造反例真 cook 比对**：三对「看着像」的节点（assert/trust、json_parse/regex_match、dedupe/top_rows）全被证伪，端口数相同也不代表可合并。
6. **别踩别人的施工现场**：开工前 `git status`；在途文件与用户 WIP（registry.json 等）一律避让。本次整合期间就发现并行会话已落地第 1 月票——先核对 git log 再写「未完成」，否则整合文档一写成即过期。
7. **证据不入库**：`.scratch/` 只作本地证据；长期记忆 = git log + 本文件 §4，不在仓内堆过程文档。
8. **删文档前先查代码引用**：测试会把文档当夹具（h05 验收测试曾读台账、g04 审计读模板路径、doc-claims 读蓝图）——先 git grep 再删；删了就把引用它的测试改成只保留与文档无关的守卫。

---

## 5. 协作硬纪律（承自原 PROJECT-PROMPT.md）

1. **一次一件，不夹带。** 开工先 `git status`；用户 WIP 不碰、不提交；改动只列本件文件。
2. **每步完成定义**：改动落地 + 可执行证明（相关单测/行为检查）+ 证据落 `.scratch/verify-aziya/<HHMMSS>/` + 环境事实如实报（跑不了就说，不编数字）。
3. **举证**：修复留 before 失败证据和 after 通过证据，两者可复现；新检查必须在真实旧错误上先失败；验证走真实用户路径，不按进程名杀，不弱化断言。
4. **提交**：每次修改后本地 git 提交，按任务 ID/主题命名、精确列文件；push 必须先征得用户同意。`.scratch/`、`.cursor/`、state 文件已 gitignore，证据只留本地。
5. **8201 铁律**：8201 是用户已装实例，绝不杀/重启/顶掉。验证一律隔离（非 8201 端口 + 临时数据根）；装机版用 Electron DevTools/CDP，不真重启壳。
6. **环境铁律**：esbuild 被 ACL 拒执行时用 `.cursor/skills/verify-aziya/scripts/bootstrap-esbuild.sh` 拷到 TEMP 再设 `ESBUILD_BINARY_PATH` 跑 `node src/dev-vitest-run.ts`；`npm run typecheck` 零新增错误即合格；`shell_review_run` 固定 1 FAIL（装机 `_template` 契约副本陈旧，与本仓无关）。
7. **说人话**：不用专业黑话；回报按「做了啥 / 证据数字 / 体检 / 未做 / 下一步」。

---

## 6. 已定拍板（用户已裁定，不再复议）

- 样板包 = `example-node`，本地工件不进仓（2026-12-17）。
- 官方积木目录第一批 = 全六类 `list/details/table/log/form/chart`，目录外走缺口（2026-12-17）。
- 节点数下降 vs 单节点功能上限：**先降节点数**，允许单节点功能更宽、老图行为逐例不变（2026-12-18）。
- 临时件转正门槛：**双包复用才审**（同一 `(kind,key)` 被 ≥2 个不同包声明才进转正审核；单包私有需求不污染官方目录）（2026-12-18）。
- 节点按属性拆；老工作流自动升级且行为不变；合并优先；网络 5 类 `generic/data/control/ui/task`；采用「一图里多个带类型子网络」方案。
- 设计权归壳：外观 token（颜色/度量/形状/间距/字体）是唯一真相源，颜色跟随主题；包作者只声明业务/积木/落栏，不得自定义视觉。
- 壳模式不按模式筛贡献，全显示（模式显隐暂不实现）。
- CDP 默认关闭，`AZIYA_CDP_PORT` 显式开启（2026-12-11 方案 A）。
- 契约版本「不升号」：纯加法规则写进 contract-11 正文修订（2026-12-22 裁决）；修订台账 r1–r8 已按此落地（`a129166`：逐次追加一行、不重排不删除）。**若 §3 任务 2.1 建立正式修订级判定，此条届时重裁。**

---

## 7. 文档治理纪律（防再散）

- 新改进想法 → 只写进本文件 §2/§3，**不开新 md**。
- 事项完成 → 从 §2 划掉，教训一行进 §4，过程细节靠 git log 与 `.scratch/`（不入库）。
- 被代码引用的设计真相源留原地、不并入本文件：`docs/node-style-blueprint.md`（外观 token 蓝图）。
- 本文件已登记进 `src/doc-claims.test.ts`——文中反引号点名的 `src/` 路径与 `*.test.ts` 必须真实存在，文档撒谎会判红。

---

## 8. 保留文档与理由（本轮不清理的）

| 文档 | 理由 |
|---|---|
| `docs/node-style-blueprint.md` | 被 `src/node-plate-tokens.ts` 引用的设计真相源，`src/doc-claims.test.ts` 锁定 |
| `docs/aziya-evidence-template.md` | 被 `src/g04-evidence-audit.ts` 引用（EVIDENCE_TEMPLATE 常量） |
| `docs/aziya-baseline-gaps.json` / `docs/aziya-baseline-manifest.json` | 测试数据源（10+ 测试文件读取）与机器可读缺口登记；生成器为 scripts/aziya-baseline-scan.mjs |
| `docs/agent-baselines/` | 外部工作流采集副本（`src/shell-agent-asset-t8.test.ts` 引用；MANIFEST 记来源与 sha256，只读约定） |
| CLAUDE.md / README / CONTRIBUTING / SECURITY / CHANGELOG | 项目宪法与日志（CLAUDE.md 已于 `91e9dc5` 校准） |
| `node-packages/PACKAGE-CONTRACT.md`（正本 + 32 份包内副本） | 契约第⑦条要求包内副本，逐字同步 |
| `node-packages/AGENTS.md` / `README.md` / `_template/HOW-TO.md` | 包作者规范 |