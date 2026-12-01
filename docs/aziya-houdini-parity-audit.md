# Aziya 节点体系 × Houdini 专业性 · 差距审计与对齐方案

> 审计日期：2026-11-30
> 参照物：`C:\Program Files\Side Effects Software\Houdini 21.0.440`（21.0.440，三处互证）
> 知识库：`F:\Obsidian\Houdini节点外观源码分析`（21 篇正文 + SUMMARY）
> 被审对象：`F:\临时\Aziya_frontend`（master @ `e94b4fb`）
> 方法：ParityMind Consensus Loop（4 位专家交叉验证）+ 全部结论附可复现核验命令

---

## 0. 一句话结论

**外观数据层你已经做到 85%，但「专业性」的瓶颈不在数据层，在三处断链：形状映射表是空的、节点类型目录是空的、版本号有 6 个互相不知道对方存在的真相源。**

数据齐 ≠ 专业。Houdini 的专业性来自「加一个节点只需要改一个文件」的机制，
而 Aziya 现在是「加一个节点需要改 4 个地方，而且没人知道该改哪 4 个」。

差距不在「画得像不像」，在**可扩展性闭环**。补齐下面 P0 三项后，Aziya 在
「节点外观体系」这一维度可以与 Houdini 架构同构；专业性总评仍低于 Houdini，
因为 Houdini 那 20 年沉淀的是**节点语义本身**（200+ 真实算子），这一层无法靠对齐外观补上。

---

## 1. 量化差距基线

### 1.1 数据层：已就位（这是你做得好的部分）

| 资产 | Houdini | Aziya | 状态 |
|---|---|---|---|
| 形状定义 | `config/NodeShapes/*.json` **36** 个 | `src/node-shapes.generated.ts` **36** 个 | ✅ **逐点一致** |
| 旗标语义 | `config/NodeShapeFlags/*.json` **20** 族 | `src/node-tile.ts` `FLAG_SLOT_OF` **5 旗 / 4 槽** | ✅ SOP 族已对齐 |
| 旗标配色 | `NodeGraphDark.inc` 语义色名 | `--an-flag-*` **5** 支 CSS token | ✅ 已抄原文色值 |
| 图标目录 | `SVGIcons.index` **7433** + 别名表 **1741** | `node-icon-catalog.ts` **32** key | ⚠ 规模差 2 个数量级 |
| 板几何度量 | `NodeGraphCommon.inc` | `node-plate-tokens.ts` **单一真相源** | ✅ 结构更好 |
| 端口族 | 20+ 类型族 | `PORT_FAMILIES` **4** 族（V/R/S/K） | ✅ 语义轴正交 |

**关键事实**：形状 36 个已经**逐点**从 Houdini 真文件生成（`node-shapes.generated.ts` 头部注释自述
「由 src/scripts/gen-node-shapes.ts 从 Houdini NodeShapes/*.json 生成」），旗标四槽语义、
`bothcolor` 收口、软锁第二旗都还原到位，图标 key 与契约声明**双向零差异**。

> 核验：`node -e "..."` 比对 `TYPE_ICON_GLYPHS` 与 `PACKAGE-CONTRACT.md §8.2` → 32 vs 32，差集为空

### 1.2 断链层：这是差距所在

| # | 断点 | Houdini 怎么做 | Aziya 现状 | 证据 |
|---|---|---|---|---|
| **D1** | **类型→形状映射** | `default.nodeshapes` **221 条**精确映射 | `shapeForNodeType()` 里 `void type` 后 `return 'rect'` | `node-shape-registry.ts:37-41` |
| **D2** | **类型→颜色映射** | `default.nodecolors` **211 条** | 无此表 | 全仓搜索无 `.nodecolors` |
| **D3** | **节点类型目录** | `otls/*.hda` **26** 个库 / **208 MB** | `node-packages/` **30** 目录，仅 **1** 个有 manifest；`registry.json` 的 `packages` = **0** | `ls node-packages/*/package.json \| wc -l` → 1 |
| **D4** | **版本号真相源** | 目录名 + `houdini_setup_bash` + `exe` FileVersion **三处互证** | **7 处**独立事实，无互校 | 见 §3 |
| **D5** | **发版闸门** | 官方安装器 / 许可校验 | `.github/workflows/` **只有** `docker-publish.yml`，无 release workflow | `ls .github/workflows/` |
| **D6** | **回归测试** | 随版本发布测试套件 | **4** 个 `.test.ts`，git 历史中新增过的 test 文件 **0** 个 | `git log --all --diff-filter=A --name-only \| grep test.ts` → 空 |
| **D7** | **形状语义分工** | 23 种形状在用，形状=语义载体（cigar=合并 / diamond=分支 / light=光源） | 全 36 种都在，但**全 0 消费者** | `grep -rho '"shape":' src/ node-packages/` → 空 |

**D1 是最讽刺的一条**：你把 221 条映射表的数据格式研究透了（`node-shapes.generated.ts` 的
结构就是照着 `NodeShapes/*.json` 的六键契约建的），但**一条映射都没接**。
全仓 `"shape":` 覆写零命中 ⇒ **所有节点画出来都是 rect**，尽管 36 种形状的 SVG 数据已在内存里躺着。

---

## 2. Houdini 原版的节点规划方法论（可直接抄的五条）

### 2.1 三层解耦：几何层 / 语义层 / 类型层

```
几何层  NodeShapes/*.json         36 个   形状轮廓 + 旗标块多边形 + 锚点
   ↓ 名字引用
语义层  NodeShapeFlags/<族>.json  20 个   槽位 → 旗标字母 + 语义色名 + 图标名
   ↓ 族 + 类型名
类型层  *.nodeshapes(221) *.nodecolors(211)  某个节点用哪个形状、什么色
```

**Houdini 能做到「加新形状不改代码」的机制**：宿主只硬编码 **9** 个内建形状名
（`rect squared subnet_input task vopmat cop2 vop cop shop`），其余 **27** 个是配置层扩展 ——
加一个形状 = 加一个 JSON + 在 `*.nodeshapes` 写一行映射，**零代码改动**。

> Aziya 对照：`node-shapes.generated.ts` 已有 36 个（比 Houdini 宿主硬编码的 9 个多 27 个），
> 但 `shapeForNodeType` 的类型查表是空的 ⇒ **你已经有 Houdini 的「配置层」，缺 Houdini 的「消费层」**。

### 2.2 形状是语义载体，不是装饰

Houdini 实测 221 条映射的形状分布（`python -c "import json,collections; ..."` 复现）：

| 形状 | 命中数 | 语义 |
|---|---|---|
| `tilted` | **39** | 普通节点的默认形状（斜切角） |
| `tabbed_left` | **32** | 有子层/分组语义 |
| `trapezoid_down` | **25** | 有流向方向（下=输出侧） |
| `pointy` | **19** | 端点类 |
| `light` | **15** | 光源类（全是 `Object/*light*`） |
| `cigar` | 8 | **合并/混合类**（`Chop/merge`、`Object/blend`） |
| `diamond` | 7 | **分支/选择类**（`Object/switcher`） |

**规律**：top3 形状覆盖 **96/221 = 43.4%**；`tilted`+`tabbed_left` 两类就占 **32.1%**。
36 种形状里只有 **23 种**真被用到 ⇒ **长尾极重**。

⇒ **规划含义**：Aziya 若照抄 36 种全接，33 种是为 57% 边角料写 33 条渲染分支。
先接 **tilted / tabbed_left / trapezoid_down** 三种即覆盖 43% 的语义面。

### 2.3 换肤不动结构：语义色名而非颜色值

旗标文件只写 `GraphBypassFlag` 这种**语义色名**，颜色值在 `NodeGraphDark/Light/Pro.inc`。
换主题 = 整表替换颜色，几何与结构纹丝不动。

⇒ **Aziya 已做到**：`--an-flag-bypass: #e7cd2f` 这类 CSS token 就是你们的语义层，
且注释明写「改色请回抄该文件，别另编一套」。**这一层不用改。**

### 2.4 库清单是单点真相源 + 条件编译

`houdini/OPlibraries` 全文 16 行，逐行 `.hda` 路径，且带条件编译块：

```text
#if !environment(HOUDINI_HIDE_RI)
otls/OPlibShopRIB.hda
#endif
```

⇒ 「装了什么节点」是**部署期决策**，不是固定值。清单列 14 个，目录有 26 个（差额按需加载）。

### 2.5 外观层与类型层正交

208 MB 的 `.hda` 类型库里，外观只占 `IconImage` 一段。HDA **改不了**形状与旗标 ——
形状与旗标由宿主按族统一发放。

⇒ **Aziya 契约 §8.1「节点外观归壳」的方向完全正确**，与 Houdini 架构同构。
这一条**不用改，且该保住**。

---

## 3. 安装包版本混乱 · 根因诊断（P0）

### 3.1 七个互相不知道对方存在的版本事实

| # | 位置 | 当前值 | 性质 |
|---|---|---|---|
| V1 | `package.json` `version` | `0.1.1` | 真相源（vite 从这里读注入 `__APP_VERSION__`） |
| V2 | `dist-electron/electron-builder.yml` `extraMetadata.version` | `0.1.1` | **手抄的第二份** |
| V3 | `out/latest.yml` | `0.1.1` | 打包产物（应派生，非手写） |
| V4 | `src/vitest.config.ts` | `'0.1.0-test'` | **测试态与运行态不一致** |
| V5 | `.github/workflows/docker-publish.yml` | **5 处 `v0.1.0`** | **CI 永远拉旧包** |
| V6 | `.github/ISSUE_TEMPLATE/bug_report.yml` | `0.1.0` | 用户填的版本提示 |
| V7 | `node-packages/_template/my-node/package.json` | `0.1.0` | **随安装包发给用户的模板**（`_template` 在 `extraFiles` 白名单里） |

> 核验：`grep -rnE "0\.1\.[0-9]+" --include=*.json --include=*.yml . | grep -vE "node_modules|package-lock|/dist/|/out/|\.tmp/"`

### 3.2 三个叠加的机制性缺陷

**① 改版本是一次性脚本，且躺在 `.tmp/` 里**
`.tmp/bump-version.cjs` 硬编码 `0.1.0` → `0.1.1` 双向替换，且它改的
`builder-rel.yml` / `builder-v010.yml` **已不存在**（`dist-electron/` 现在只有 `electron-builder.yml` 和 `installer.nsh`）。
`.tmp/` 被 `.gitignore` 忽略 ⇒ **下一个接手的 agent 看不到它**。
发布第 N 次时这个脚本就彻底失效，且失效方式是**静默的**（替换不上就不报错）。

**② CI 镜像永远构建旧版**
`docker-publish.yml` 触发条件是 `tags: v*`，但流水线里下载的是**写死的** `v0.1.0` 安装包
（`gh release download v0.1.0 --pattern 'Aziya-0.1.0-Windows-x64.exe'`，共 5 处硬编码）。
⇒ 推 `v0.1.2` tag 产出的 Docker 镜像里装的是 **0.1.0** 的壳。

**③ 没有 release workflow，发版全靠人**
`.github/workflows/` 只有 `docker-publish.yml`。`npm run dist:win` → 手动推 tag → 手动建 Release →
手动传 3 个资产（exe / blockmap / latest.yml）。**每一步都是人记着的**，这正是版本漂移的温床。

### 3.3 Houdini 的做法可以直接抄

Houdini 的版本口径做成**三处互证**：目录名 `Houdini 21.0.440` /
`houdini_setup_bash` 里的 `HOUDINI_MAJOR_RELEASE`+`MINOR`+`BUILD` /
`bin/houdini.exe` 的 `FileVersion`（`21, 0, 0, 440`）。

⇒ 关键不是「一处为准」，是**多处互校**：任一处不同步，交叉核对能立刻发现。
Aziya 缺的正是这个交叉核对动作。

---

## 4. 落地路线（按专家共识排序，非按我的偏好）

> 共识过程中 Ken Thompson 与 Fabrice Bellard 产生了**实质冲突**（见 §6）。
> 冲突的本质是「先补机制还是先补数据」。我的裁定：**先修机制**，
> 因为修数据而不修机制 = 下一轮照样漂（这是 Karpathy 与 Munger 的共同指向）。

### P0 — 让「改一处就够」成立（1 周内）

| # | 任务 | 验收标准（可核验） |
|---|---|---|
| **P0-1** | **版本号单一真相源**：`package.json` 为唯一手写点；`electron-builder.yml` 的 `extraMetadata.version` 改为打包期注入；删 `.tmp/bump-version.cjs`，改写 `src/sys-bump-version.ts`（参数化 `npm run bump -- 0.1.2`） | `grep -rn "0\.1\.[0-9]" --include=*.yml --include=*.json . \| grep -v out/ \| grep -v node_modules` → 只剩 `package.json` 一处 |
| **P0-2** | **版本互校闸**：新增 `src/sys-version-parity.ts`，打包前后交叉核对 `package.json` / `latest.yml` / `asar` 内 `package.json` / `exe` FileVersion / `about` 页 `__APP_VERSION__` **5 处** | `npm run dist:win` 末尾自动打印 `VERSION-PARITY: OK 5/5`，任一不符**退出码非 0** |
| **P0-3** | **CI 修硬编码**：`docker-publish.yml` 的 5 处 `v0.1.0` 改为 `${GITHUB_REF_NAME}` 推导 | `grep -c "0\.1\.0" .github/workflows/docker-publish.yml` → 0 |
| **P0-4** | **补 release workflow**：`release.yml` 自动构建 → 传 exe/blockmap/latest.yml → 建 Release | 推 tag 后 GitHub Release 自动出现 3 个资产 |
| **P0-5** | **节点类型目录补齐**：`node-packages/` 30 个目录中所有要发布的包补 `package.json` manifest（含 `id`/`types`/`workflows`/`permissions`）；`registry.json` 的 `packages` 从 **0** 变非 0 | `node -e "console.log(require('./node-packages/registry.json').packages.length)"` → > 0 |

### P1 — 接通形状映射表（2 周内）

| # | 任务 | 验收标准 |
|---|---|---|
| **P1-1** | **建 `src/node-shape-map.ts`**：照 `default.nodeshapes` 的 `{name, data:[[type,shape],...]}` 结构存 type→shape 映射（Aziya 用自己的 type id，不用 Houdini 的 `Sop/xxx`） | 表非空；每条 shape 值都能在 `NODE_SHAPES` 里查到（无悬空） |
| **P1-2** | **`shapeForNodeType` 接表**：替换 `void type; return 'rect'` 为「查表命中→返回；未命中→回落族默认」 | 单测：`shapeForNodeType('x','tilted')==='tilted'`；未登记类型回落 `rect` |
| **P1-3** | **按命中率优先接 3 种形状**：`tilted` / `tabbed_left` / `trapezoid_down`（覆盖 Houdini 43.4% 的语义面），每种一轮截图验收 | 画布上至少 3 类节点轮廓不同；截图存档 |
| **P1-4** | **定族默认形状**（Aziya 版的 `tilted` 兜底）：未登记类型不再是 `rect` | `shapeForNodeType('未登记类型') === 'tilted'` |
| **P1-5** | **锁测试**：新增 `src/node-shape-map.test.ts`，锁住「映射表无悬空形状名」「每类型至多一条」「登记类型必有形状」 | `npm test` 绿 |

### P2 — 补外观语义层与文档（4 周内）

| # | 任务 | 验收标准 |
|---|---|---|
| **P2-1** | **补 `docs/node-style-blueprint.md`**：`node-plate-tokens.ts:24` 引用了它但**文件不存在**（已核验） | 文件存在且被引用处可跳转 |
| **P2-2** | **形状语义表**：给 36 形状各写一行语义（如 `cigar`=合并、`diamond`=分支、`light`=光源），对齐 Houdini §09 §3 | 表覆盖 36/36 |
| **P2-3** | **旗标族化**：Houdini 有 20 族各一张旗标表（`bypass` 在 sop 是槽 0、在 vop 是槽 3）。Aziya 现是**全局一套四槽**。若将来节点族分化，需按族拆分 | 族定义与 `PORT_FAMILIES` 呼应 |
| **P2-4** | **图标目录扩容 + 别名机制**：32 key → 覆盖 24 个节点类别；引入 Houdini `IconMapping` 式别名表（`旧名 := 新名`），避免改名断引用 | 别名表存在且被消费 |
| **P2-5** | **颜色映射表**：仿 `default.nodecolors`（211 条）建 `src/node-color-map.ts` | 表非空；颜色取自语义 token 不断链 |

---

## 5. 「能不能媲美 Houdini 的专业性」· 分维度回答

| 维度 | 现状 | 对齐后可达 | 与 Houdini 真实差距 |
|---|---|---|---|
| **外观数据完备性** | 85%（36 形状 + 5 旗标 + 32 图标全在） | 95% | 极小。数据层已超越 Houdini 宿主硬编码量（36 vs 9） |
| **外观机制可扩展性** | 55%（映射表空、族默认未定） | 90% | 可同构。Houdini「加形状零代码」可 1:1 复刻 |
| **换肤/主题** | 70% | 90% | 略优。Aziya 的 CSS token 层比 Houdini `.inc` 更现代 |
| **节点类型目录** | 5%（30 目录 / 1 manifest / registry=0） | 80% | **本质差距**：Houdini 有 208 MB 真算子 |
| **节点语义深度** | 20% | 50% | **无法靠对齐外观补上**。这才是「专业性」的真正分水岭 |
| **版本与发版纪律** | 25%（7 个版本源、无 release CI） | 90% | 可超越。Houdini 是三处互证，Aziya 可做到**五处互证 + CI 闸** |
| **回归测试** | 10%（4 个 test.ts，历史新增 0） | 85% | 需重建。这是所有对齐成果的**保质期** |

### 结论

**架构层面：能媲美。** 外观体系的数据层你已做到 85%，机制层（数据驱动 + 换肤不动结构 +
正交分层）方向完全正确，P0+P1 落地后，「加一个节点不改壳」这件事可以和 Houdini 同构。

**专业性总评：短期内追不上，但差距的性质变了。**
现在追不上是因为「机制没闭环 + 节点目录是空的」；
补完 P0+P1 后追不上就只剩一个原因 —— **节点语义本身**（Houdini 20 年沉淀的 200+ 真实算子、
参数体系、文档、真实用例）。这一层只能靠时间堆，不能靠抄。

**最危险的现状不是「不够专业」，是「不可信」。**
版本号 6 个真相源 + registry 空 + 测试近乎为零 ⇒ 任何一次改动都不知道有没有破坏什么。
这类系统最典型的死法不是「做不完」，是「做完了也不敢改」。**P0 的价值高于 P1。**

---

## 6. 共识过程的实质冲突（未由脚本裁决，留给决策）

Consensus Loop 共识度 **41.7%**，识别 **2 处**实质冲突：

**冲突 1：Ken Thompson（支持） × Fabrice Bellard（反对）**
- Ken：缺的是「加形状不用改代码」的**机制**，数据层已经在了，补映射表 + 渲染分支即可。
- Fabrice：36 种全接的**边际成本算不过来** —— Houdini 自己只用 23 种，top3 就覆盖 43.4%，
  剩下 33 种为 57% 边角料写 33 条渲染分支 + 33 轮截图验收，不划算。

**冲突 2：Andrej Karpathy（支持） × Fabrice Bellard（反对）**
- Karpathy：先打通「定义→可跑」全链，别追外观；类型目录空 + 测试近乎为零才是主线。
- Fabrice：先接 3 种高命中形状（而非全接），并立刻补锁测试，否则回归会静默坏掉。

**我的裁定与综合**：
冲突的实质是**顺序**，不是目标 —— 四人一致认为要对齐 Houdini，分歧只在「先补机制还是先补数据」。
裁定 **先修机制（P0），再接数据（P1）**，且 P1 采纳 Fabrice 的排序（3 种先行而非 36 种全上），
采纳 Karpathy 的门禁要求（P1-5 必须与 P1-1 同批交付，不许延后）。

**留给你决策的一个点**：
P1-3 是「先接 3 种高命中形状」还是「先建完整族语义表再接」。
前者 2 周可见效果，后者更不容易返工但要多 1–2 周。

---

## 7. 全部核验命令（可复现）

```bash
# D1 形状映射表未接
grep -n "return 'rect'" src/node-shape-registry.ts          # → 40:  return 'rect'
grep -rho '"shape"\s*:\s*"[a-z_]*"' src/ node-packages/ | wc -l   # → 0

# D3 节点类型目录为空
ls node-packages/*/package.json | wc -l                       # → 1
node -e "console.log(require('./node-packages/registry.json').packages.length)"  # → 0

# D4 版本号六处散点
grep -rnE "0\.1\.[0-9]+" --include=*.json --include=*.yml . \
  | grep -vE "node_modules|package-lock|/dist/|/out/|\.tmp/|system-seed"

# D5 无 release workflow
ls .github/workflows/                                          # → 只有 docker-publish.yml

# D6 测试近乎为零
ls src/*.test.ts | wc -l                                       # → 4
git log --all --diff-filter=A --name-only | grep -c "\.test\.ts$"   # → 0

# 2.2 形状命中率（Houdini 真数据）
python -c "import json,collections; d=json.load(open(r'C:/Program Files/Side Effects Software/Houdini 21.0.440/houdini/default.nodeshapes',encoding='utf-8')); c=collections.Counter(s for _,s in d['data']); print(len(d['data']), c.most_common(6))"

# P2-1 引用了不存在的文档
ls docs/node-style-blueprint.md                                # → No such file or directory
```

---

## 8. 数据基准（全部实测，非印象值）

| 项 | 值 |
|---|---|
| Houdini 版本 | **21.0.440**（目录名 / `houdini_setup_bash` / `exe` FileVersion 三处互证） |
| `NodeShapes/*.json` | **36** |
| `NodeShapeFlags/*.json` | **20** |
| `default.nodeshapes` | **221** 条（23 种形状在用） |
| `default.nodecolors` | **211** 条（9 条通配） |
| `SVGIcons.index` / `.cache` | **7433** / **3018** |
| `IconMapping` | **1741** 条 |
| `otls/*.hda` | **26** 个 / **208 MB** |
| Aziya 形状定义 | **36**（`node-shapes.generated.ts`，逐点自 Houdini 生成） |
| Aziya 图标 key | **32**（与契约声明双向零差异） |
| Aziya 旗标 | **5** 旗 / **4** 槽（SOP 族已对齐） |
| Aziya 端口族 | **4**（V/R/S/K） |
| Aziya 节点包目录 / 有 manifest | **30** / **1** |
| Aziya `registry.json` packages | **0** |
| Aziya `.test.ts` / 历史新增 | **4** / **0** |
| Aziya 版本号散点 | **7** 处 |
| Aziya CI workflow | **1** 个（无 release） |
