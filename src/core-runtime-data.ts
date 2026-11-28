// @ts-nocheck
/**
 * runtime-data.ts — 运行期数据根布局的唯一真相源（宪法 §0 铁律 2）。用户数据与助手资产的落盘位置
 * 只在本文件定义，其他模块一律 import：**禁写 `join(process.cwd(), 'data', ...)`**，**禁再拼
 * `join(DATA_ROOT, 'sessions', ...)`**。2026-10-20（）起两根缺省都在个人工作区：
 * `PRIVATE_ROOT` = `~\.aziya`（整根不入库）、`DATA_ROOT` = `~\.aziya\data`（运行数据，可再生成）；
 * `PROJECT_ROOT` 仍由本文件位置锚定，只作仓库侧只读资源的锚点。仓库内的 `data/` **不是运行根**。
 * **「这个进程实际读哪里」只认 `GET /api/env`**（）：文档与人都不再手写路径，读数由本模块交出去。
 * `~\.aziya` 那串的拼法在 `user-layout.ts:homeWorkspace()` 一处，壳与后端共 import。
 * 越权一律走 `resolveUnder()`（`path.relative` 判定，不用 `startsWith`），单段名字过 `safeSegment()`。
 * 不消费本模块的例外（CLAUDE.md §4）：`src/scripts` 按 `__dirname` 锚定；本模块自身不依赖 cwd。
 */
import fs from 'node:fs'
import { contentTypeByExt } from '../node-packages/net/core/net-content-type.ts'
import nodePath from 'node:path'
import crypto from 'node:crypto'
import nodeOs from 'node:os' // 保留：部分派生常量（如用户目录回退）仍可能引用；当前副本缺省根已改指 PROJECT_ROOT
// 个人工作区根 + 「根上只留文件夹」布局表：目录名与拼法只在那一处定义，壳侧与后端侧共读
import { SETTINGS_DIR, settingsFile } from './core-user-layout.ts'
/**
 * 这份常量表是**两侧共读**的：`src/lib/*` 与 `src/node-packages/*` 里有十一个前端文件按设计 import 它
 * （文件头那条「现在两侧同一锚法」就是这个意思）。而 vite 把 `node:*` 换成「浏览器兼容」替身 ——
 * **导入本身不抛，取属性才抛**。2026-10-12 实测到的形状：
 *   `Error: Module "node:url" has been externalized for browser compatibility.
 *    Cannot access "node:url.fileURLToPath" in client code`
 * 抛在模块求值期（第 99 行那句 `pathMod.resolve(pathMod.dirname(fileURLToPath(...)))`），
 * 后果不是少一格读数而是**整块界面起不来**：dev 白屏 + `npm run build` 红。
 *
 * 修法刻意只做一件事：Node 侧一切照旧（同一个模块、同一个算法、逐字节同一个值），
 * 非 Node 侧换一份**只做字符串拼接**的窄替身，并且绝不读 node 模块的属性。
 * 浏览器拿这些常量只当键名与展示用（LS 键、路径文案），不会去碰 fs —— 真要读盘的一律在后端。
 */
/** Node 侧与浏览器侧的分档判据（唯一定义处；下面那份窄替身就是按它切的，别的模块别再自己写一份） */
export const isNode = typeof process !== 'undefined' && !!((process as unknown as { versions?: { node?: string } })?.versions?.node)
const pathMod = (isNode ? nodePath : {
  join: (...p: string[]) => p.filter(Boolean).join('/'),
  resolve: (p: string) => String(p || ''),
  dirname: (p: string) => String(p).split('/').slice(0, -1).join('/') || '/',
}) as typeof nodePath
/** 环境变量的唯一读法（浏览器侧恒空串，绝不去碰 process）：需要按 env 分档的模块用它，别再各写一份 */
export const envOf = (k: string): string => (isNode ? String(((process as unknown as { env?: Record<string, string | undefined> }).env || {})[k] || '') : '')

/** 节点白名单原文的唯一读法：后端读 env，渲染层读 preload 递过来的那一格（两侧同一个值）。 */
function nodeAllowlistRaw(): string {
  if (isNode) return envOf('AZIYA_NODE_ALLOWLIST')
  return String(((globalThis as unknown as { __ICESY_CONFIG__?: { nodeAllowlist?: string } }).__ICESY_CONFIG__ || {}).nodeAllowlist || '')
}

/** 节点白名单的**唯一判据**：null = 不设闸（今天的默认，全量注册）；空数组 = 一个都不给（纯壳档，
 *  用户 2026-10-19 要的那个「节点包清零」）；`none` 是显式写法，别拿空串当它 —— 空串仍是「不设闸」。 */
export function nodeAllowlist(): string[] | null {
  const raw = nodeAllowlistRaw().trim()
  if (!raw) return null
  if (raw.toLowerCase() === 'none') return []
  return raw.split(',').map((s) => s.trim()).filter(Boolean)
}

/**
 * 仓库根 —— 由本文件位置锚定，**不看 `process.cwd()`**。
 *
 * 为什么改：`<cwd>/data` 的口径要求每个启动方都从仓库根起进程，而 Electron 壳恰恰做不到
 * （§4 例外 1 当年就是为它开的：「壳启动时 cwd 不可靠」）。也就是说 cwd 锚点是那个例外的
 * 反面 —— 主进程用 `__filename` 上溯，后端却用 cwd，两份「同一个 data 目录」可以指到两处。
 * 现在两侧同一锚法，例外面收窄到「Electron 主进程不能 import 本模块」这一条技术限制。
 */
/**
 * 仓库根：从 `import.meta.url` 上溯一级，**不碰 `node:url`**。
 *
 * 为什么不用 `fileURLToPath`：这份常量表被前端按设计 import（见上面那段），而 vite 对
 * 浏览器外替身做**静态**具名解析 —— 连 `import * as url` 之后取 `url.fileURLToPath` 都照样红
 * （实测两条：`"fileURLToPath" is not exported by "__vite-browser-external"`，换成命名空间访问
 * 只是把报错的行号往前挪了一格）。手工剥 `file:///` 前缀在两侧都是同一串字符，Windows 的
 * `C:/…` 形状 `path.dirname/resolve` 本来也吃；Node 侧算出来的值与改之前逐字节相同（锁钉这条）。
 */
const moduleUrlPath = decodeURIComponent(String(import.meta?.url || '').replace(/^file:\/\/\/?/, '').split('?')[0])
export const PROJECT_ROOT = isNode ? pathMod.resolve(pathMod.dirname(moduleUrlPath), '..') : ''
/**
 * 数据根：`<仓库根>/data`；`AZIYA_DATA_ROOT` 可把整条数据根改指别处（AGENTS.md 的③）。
 *
 * 为什么要这个口：「一份 data/ 只能一个后端」此前只是口头纪律，因为**验证用另一份盘**
 * 物理上做不到 —— 于是实测只能打在用户那台活实例上，的越界事故就是这么发生的。
 * 有了覆盖口，探针可以自带盘，生产目录连被打开的机会都没有。
 *
 * 两条刻意约束：① 缺省**一字不变**（不设 env = 今天逐字节一样的行为），不拿"更安全"当名字
 * 偷偷改默认；② 设了就开机点名 —— 静默换盘比不换盘更危险（人会以为还在生产盘上跑）。
 */
const DATA_ROOT_OVERRIDE = envOf('AZIYA_DATA_ROOT') ? pathMod.resolve(envOf('AZIYA_DATA_ROOT')) : ''
/**
 * LocalEngine 副本（2026-11-20）：默认工作区改为**仓库内**两兄弟目录 ——
 *   数据根 = `<仓库根>/data`、隐私根 = `<仓库根>/.aziya`。
 * 原版缺省是 `C:\Users\<名>\.aziya`（homeWorkspace(os.homedir())），那是原版个人工作区；
 * 本副本是独立再开发实例，**永不读写原版个人工作区**，故缺省即仓库内，
 * env 覆盖口（AZIYA_DATA_ROOT / AZIYA_PRIVATE_ROOT）保持不变，开机点名逻辑保持不变。
 * 应用壳（2026-11-27 用户裁定）：**两根合一** —— 用户已把 .aziya 的全部内容并入 data/，
 * 隐私根自此 = 数据根 = `<仓库根>/data`；`.aziya` 目录不再生成。
 */
const HOME_WORKSPACE = isNode ? pathMod.join(PROJECT_ROOT, 'data') : ''
export const DATA_ROOT = DATA_ROOT_OVERRIDE || (isNode ? pathMod.join(PROJECT_ROOT, 'data') : '')
if (DATA_ROOT_OVERRIDE) {
  console.warn(`[runtime-data] AZIYA_DATA_ROOT 已生效：数据根 = ${DATA_ROOT}（不是默认的个人工作区 ~\\.aziya\\data）`)
}
/** 最近一次整图运行的按页快照（）：`<数据根>/run-last/<page>.json` */
export const RUN_LAST_ROOT = pathMod.join(DATA_ROOT, 'run-last')
/** 人工委托单（）：`<数据根>/order-slip/<日期>.md` —— 出单脚本与界面读同一格 */
export const ORDER_SLIP_ROOT = pathMod.join(DATA_ROOT, 'order-slip')
/**
 * 隐私根：缺省 = 个人工作区 `~\.aziya`（`homeWorkspace()`）；`AZIYA_PRIVATE_ROOT` 可改指别处。
 *
 * 为什么拆两根（用户 2026-10-04 裁定，承接 10-03 夜的隐私线盘点）：
 * 此前 `data/` 一根既装要入库的工作数据（workflows/tasks/knowledge/skills），又装永不入库的
 * 个人隐私（画像 / 记忆 / 供应商密钥 / 会话 / 频道），隐私线只能靠 `.gitignore` 里十几条
 * `data/...` 排除行逐条吊着 —— **新增一个同层目录就得记得补一行，漏一次就上云**。现在隐私
 * 整块有自己的根，且 起整根在用户主目录，根本不进仓库。
 *
 * 两条刻意约束（照抄 DATA_ROOT 的口径，不另立标准）：① 缺省与装机态同一格，不搞特殊；
 * ② 设了就开机点名 —— 静默换盘比不换盘更危险；只设一根 = 半隔离，另有横幅点名。
 */
const PRIVATE_ROOT_OVERRIDE = envOf('AZIYA_PRIVATE_ROOT') ? pathMod.resolve(envOf('AZIYA_PRIVATE_ROOT')) : ''
export const PRIVATE_ROOT = PRIVATE_ROOT_OVERRIDE || HOME_WORKSPACE
if (PRIVATE_ROOT_OVERRIDE) {
  console.warn(`[runtime-data] AZIYA_PRIVATE_ROOT 已生效：隐私根 = ${PRIVATE_ROOT}（不是默认的个人工作区 ~\\.aziya）`)
}
/**
 * ⚠ 只换了一根 = 隐私那半还写在生产盘上 —— 必须出声。
 *
 * 为什么单独立一条：`AZIYA_DATA_ROOT` 这个名字读起来像「换了整份盘」，而 2026-10-04 两根制
 * 之后它只管**共享根**那几条（GLOBAL_SKILL_ROOT / ASSETS_ROOT / STOCK_PIPELINE_ROOT…），
 * 隐私根下的那一整块（助手家、媒体、知识库、任务账、工作流、memory-state 流水、用户设置与密钥）
 * 一律不跟着走。实测代价是真的：拿「只设 AZIYA_DATA_ROOT 的临时盘」跑落盘型测试，
 * 190 行夹具残骸进了用户本人的 `.aziya/memory-state/`，而测试自己报「隔离在临时盘」。
 *
 * 刻意**不改默认行为**（两根制那一次是用户裁定的，改回来不是这一笔的权限），也不替人合并两根：
 * 只把「你以为离盘了、其实没有」这件事在开机时说出来 —— 与本文件上面那两条横幅同一条口径：
 * 静默换盘比不换盘更危险，静默**没换**盘也是。
 */
if (DATA_ROOT_OVERRIDE && !PRIVATE_ROOT_OVERRIDE) {
  console.warn(`[runtime-data] ⚠ 半隔离：只设了 AZIYA_DATA_ROOT（=${DATA_ROOT}），AZIYA_PRIVATE_ROOT 未设 ⇒ 隐私根仍是 ${PRIVATE_ROOT}（生产盘）。要整份离盘请**两个 env 一起设**；只想换共享根则可忽略本条。`)
}

/**
 * ：两根是否配套、来源为何 —— 由 `/api/env` 交出去，供判据与人核对「这个进程到底读哪里」。
 * 抽成纯函数是为了能喂三种组合（含「只给一根」这份必报反例）而不必真改进程 env。
 */
export function rootsPairState(dataOverride: string, privateOverride: string): {
  source: 'default' | 'env' | 'partial', paired: boolean, dataOverridden: boolean, privateOverridden: boolean
} {
  const d = Boolean(dataOverride), p = Boolean(privateOverride)
  return {
    source: d && p ? 'env' : (d || p) ? 'partial' : 'default',
    paired: d === p,
    dataOverridden: d,
    privateOverridden: p,
  }
}

/** 本进程的两根来源（`GET /api/env` 唯一读数口的值，不在别处再算一遍）。 */
export const ROOTS_META = rootsPairState(DATA_ROOT_OVERRIDE, PRIVATE_ROOT_OVERRIDE)
/**
 * 设置那一格：`<隐私根>/settings/`（—— 用户工作区根上只留文件夹，13 枚配置都归这里）。
 * 名单与拼法在 `src/electron/shared/user-layout.ts`，本文件只把它接成常量。
 */
export const SETTINGS_ROOT = pathMod.join(PRIVATE_ROOT, SETTINGS_DIR)
/** 拼法转发：消费方一律 import 本模块，别各自再去拼 `settings/`（§4「落点只有一处」） */
export { settingsFile } from './core-user-layout.ts'
/**
 * 媒体根。⚠ 2026-10-04 两根制把它一起挪进了隐私根 ⇒ **不入库**（这行注释以前写
 * 「走共享根（入库）：`data/media/`」，那是迁移前的形状，留着就是假话：下一个人会以为
 * ComfyUI 的产出与上传件跟着仓库走，而实际它们在 `.aziya/`，clone 出来是空的）。
 * 方向是安全的那一侧：隐私根里的东西不会被意外提交，反过来才会。
 */
export const MEDIA_ROOT = pathMod.join(PRIVATE_ROOT, 'media')
/**
 * 隐私侧媒体根（真人头像）：`.aziya/media/`；`mediaDir('user')` 落这里。
 * 注意它与上面的 MEDIA_ROOT **同值** —— 两根制之前它们真的是两个目录（data/media 与
 * .aziya/media），迁移后合并成了一个。两个名字先留着：调用方按语义读（'user' 那支的
 * 落点意图），要并成一个得逐处核对 mediaKindOf/物理根分派那几条判据，属另一笔重构。
 */
export const PRIVATE_MEDIA_ROOT = pathMod.join(PRIVATE_ROOT, 'media')
/** 助手主目录根：`.aziya/agents/<id>/`（2026-10-04 两根制后随隐私根走 ⇒ 不入库，那句「清单层，入库」是迁移前的形状） */
export const AGENT_HOME_ROOT = pathMod.join(PRIVATE_ROOT, 'agents')
/**
 * 助手隐私侧主目录根：`.aziya/agents/<id>/` —— 只放 `sessions/` 与 `memory/`（对话原文与记忆，
 * 宪法 §2.13 隐私线点名的两件）。`agent.json` / `config.json` / `knowledge/` / `skills/` /
 * `experience/` 仍在共享根，跨机同步不受影响。
 *
 * 判据：助手家是**混合**的（清单要同步、对话要保密），所以不能整体搬 —— 按子目录分派，
 * 分派表见 `PRIVATE_AGENT_SUBDIRS`，唯一实现在 `agentSub()`。
 */
export const PRIVATE_AGENT_HOME_ROOT = pathMod.join(PRIVATE_ROOT, 'agents')
/**
 * 「我」那一格 = 与助手同构（收 profile 与头像，收记忆与经验基因）。
 * 名册扫 `agents/` 时按「没有 `agent.json` 也没有 `config.json` 就跳过」认目录 ⇒ 这一格不会长出一枚假助手。
 * 判据只在这一处；`USER_PROFILE_FILE` 与那几件 jsonl 都从这两个目录派生。
 */
export const USER_HOME_SLUG = 'me'
export const USER_HOME = pathMod.join(AGENT_HOME_ROOT, USER_HOME_SLUG)
export const USER_MEMORY_DIR = pathMod.join(USER_HOME, 'memory')
export const USER_EXPERIENCE_DIR = pathMod.join(USER_HOME, 'experience')
/** 全局知识库根：`.aziya/knowledge/*`（`.base` 视图定义也在这份根里） */
export const GLOBAL_KB_ROOT = pathMod.join(PRIVATE_ROOT, 'knowledge')
/**
 * 全局技能根：`<隐私根>/skills/<name>/SKILL.md`（：去掉中间那层 data，技能与它服务的
 * 工作流/节点包并排住在同一格里）。.gitignore 里那条 `!.aziya/skills/` 早就为这一格留着了。
 */
export const GLOBAL_SKILL_ROOT = pathMod.join(PRIVATE_ROOT, 'skills')
/**
 * **入库技能语料根** = `<仓库根>/data/skills`（跟着 git 走的那一份，421 个跟踪文件：
 * 各技能的 `SKILL.md` + 包内 `scripts/` + `references/` + 随包文档与冻结账）。
 *
 * 它与上面 `GLOBAL_SKILL_ROOT` 是**两个概念**，不是同一件事的两半：应用导入技能只吃单份
 * `SKILL.md`，包内 `scripts/` 与随包文档从不跟着过来（AGENTS.md 里 `skills:refs` 那条记的就是这个）。
 * 所以「锁要读语料本体」必须走这一格 —— 挂到运行时那一格的结果不是报错更难查，而是**整把锁空转**
 * （`skill-doc-refs` 与 `wq-run-task-contract` 都这么红过一轮）。
 * 浏览器侧 `PROJECT_ROOT` 是空串，本常量随之退化成相对名 —— 只有 node 侧的锁与脚本读它。
 */
export const REPO_SKILL_CORPUS_ROOT = pathMod.join(PROJECT_ROOT, 'data', 'skills')
/**
 * 全局基因库（append-only JSONL）：`agents/me/experience/genes.jsonl`（起与「我的」同格）。
 *
 * 2026-10-04 随 `.agent/` 并入 `.aziya/wiki/`，2026-10-19 再收进 `agents/me/`。
 * **它仍是隐私根里唯一入库的那一件** —— 基因是可复用的经验（不是个人隐私），跨机同步靠它；
 * `.gitignore` 为此从 `!.aziya/wiki/` 换成一条 agents/me 的阶梯（只放行这一件文件，
 * profile / memory / 头像 一律留在隐私侧），四条 check-ignore 断言由锁 `gene-bank-tracked.test.ts` 钉。
 */
export const GLOBAL_GENES_FILE = pathMod.join(USER_EXPERIENCE_DIR, 'genes.jsonl')
/**
 * 任务书根：`.aziya/tasks/`（2026-10-04 两根制后从 `data/tasks/` 迁来，2026-10-05 又把那张
 * 186 行的任务账表从根目录 `AGENTS.md` 里接回来，任务域自此在隐私根里是一个完整闭环）。
 * 分工三句话（用户 2026-10-02 裁定「搬进结构化存储，AGENTS.md 变导出」之后逐步长成）：
 *  - `board.json`（同目录，见 `TASK_BOARD_FILE`）= **任务清单的权威源**；
 *  - `board.md`（同目录，见 `TASK_LEDGER_FILE`）= **它的人类可读导出视图**，
 *    由 `src/mock/task-board-store.ts` 写出（那 186 行一度挂在仓库根任务账，
 *    占了那份文档 96% 的体积 —— 2026-10-05 用户裁定「根目录只做任务工作流说明」而搬回来）；
 *  - `<T-xx>.md` = **施工图正文**（验收判据、做法引用这些塞不进四列表格的东西）。
 * 表里一行任务对应这里最多一份 md；没有文件不是错误（图上 `task/brief` 会如实说「还没人写」）。
 */
export const TASKS_ROOT = pathMod.join(PRIVATE_ROOT, 'tasks')
/**
 *任务账导出视图：`.aziya/tasks/board.md`（四列表，`board.json` 的人类可读那一面）。
 *
 * 2026-10-05 之前它是仓库根任务账—— 一份 1.1MB 的文档里 96% 是这张表。
 * 用户当日裁定「根目录只做任务工作流说明，账本回到数据目录」把它搬到这里，与 `board.json` 同目录。
 *
 * 移项带来的两条连带，如实写在这里：
 *  1. **它现在跟随隐私根**（`AZIYA_PRIVATE_ROOT` 一改就跟着走）。以前它恒在仓库根，那时
 *     「换了数据根盘的验证实例读的仍是同一份真账」恰好成立；**这条性质不再成立**，离盘实例
 *     现在读到的是自己那份账。取舍：任务清单是个人工作数据，本来就该随数据根走，不能为了
 *     验证方便把它钉在仓库里。
 *  2. **它是隐私根里第三条例外入库的那一档**（`.gitignore` 的 `!.aziya/tasks/board.md`，理由写在
 *     那条注释里）：任务是协作对象不是隐私，且它是整本账唯一人类可读的副本 —— 真丢了也好补，
 *     照它跑 `src/scripts/tasks-transfer.ts` 能把任务书重建回来。
 *
 * 只读消费口是 `src/mock/task-store.ts` 的 `readLedgerDoc()`；图上没有任何写账的口
 * （AGENTS.md §5「写回口径」：节点只产文本，改账必须人显式下笔）。
 */
export const TASK_LEDGER_FILE = pathMod.join(TASKS_ROOT, 'board.md')
/**
 * 任务清单权威源：`.aziya/tasks/board.json`（一文档一清单，读写与导出都在
 * `src/mock/task-board-store.ts` 一处）。
 *
 * 为什么不是 sqlite：本仓所有真相源都是「人可以直接打开看、git 可以 diff、坏了能手工修」的
 * 文档（`data/*.json` / `*.jsonl`），换引擎要先有一条「为什么这份非要不可读」的理由，
 * 而 149 张卡的清单没有。判据与形状都在 `src/lib/task-board.ts`（纯函数、浏览器安全），
 * 界面与后端共读同一份，不为了存储换一套模型。
 */
export const TASK_BOARD_FILE = pathMod.join(TASKS_ROOT, 'board.json')
/** ⚠️ 历史扁平记忆目录（迁移后仅作兼容读来源） */
export const LEGACY_MEMORY_ROOT = pathMod.join(DATA_ROOT, 'memory')

// ── 工作流域（画布工作流 + 配套元数据 + 子图蓝图）────────────────────────────
/** 画布工作流根：`.aziya/workflows/<page>.json`（一工作流一文档，隐私根 ⇒ 不入库） */
export const WORKFLOWS_ROOT = pathMod.join(PRIVATE_ROOT, 'workflows')
/**
 * 工作流归档目录：`<workflows>/<page>/` 与 `<page>.json` 同名并排（2026-10-29 用户令）。
 * 用途 = 跑工作流的**产物归档**：机器面每跑一轮，把运行记录落进自己同名文件夹
 * （run-surface.ts 是唯一写者）。浏览器侧拿不到 fs ⇒ 返回空串，调用方自行跳过。
 */
export function workflowArchiveDir(page) {
  if (!isNode || !WORKFLOWS_ROOT) return ''
  return pathMod.join(WORKFLOWS_ROOT, safeSegment(String(page || '')))
}
/** ⚠️ 历史单包 `data/workflows.json`（首载迁移后改名 *.migrated，不再写入） */
export const LEGACY_WORKFLOWS_FILE = pathMod.join(DATA_ROOT, 'workflows.json')
/** 工作流 tab 清单 + 激活页（单文档，App.vue 唯一写者） */
export const WF_TABS_FILE = settingsFile(PRIVATE_ROOT, 'wf-tabs.json')
/**
 * 节点包根（翻档）：**住在安装目录旁边**，不住用户盘 —— 用户要的是"和软件在一起、
 * 打开安装目录就能放包"。装机态由壳把 `<安装目录>\node-packages` 经 `AZIYA_NODE_PACKAGES_ROOT`
 * 递进来（安装位置现在是用户级 `AppData\Local\Programs\Aziya`，实测可写 ⇒ 丢包不要提权）；
 * 开发态 = 仓库根同名那一格，两档同一形状（与 「根目录不搞特殊」同口径）。
 * ⚠ 装到 Program Files（安装向导里手改路径）时这一格写不进：壳建目录那一步会当场出声。
 * 装载器、后端读面（`routes-node-packages.ts`）与导出脚本共读它；启停状态**不在这里**，
 * 在 `settings/node-packages.json`（包目录只读得出，状态要能落盘）。
 */
export const NODE_PACKAGES_ROOT = envOf('AZIYA_NODE_PACKAGES_ROOT')
  ? pathMod.resolve(envOf('AZIYA_NODE_PACKAGES_ROOT'))
  : pathMod.join(PROJECT_ROOT, 'node-packages')
/**
 * 节点包的**开启状态**（）：`settings/node-packages.json`。
 * 为什么不写在包目录里 —— 那一格在装机态是程序目录（可能只读），而且「哪些开着」是用户状态，
 * 不是包的内容。形状：`{ opened: slug[], seen: slug[] }`；`seen` 用来区分"出厂就有的"与
 * "用户刚丢进来的"：后者默认**关**（他要自己在面板上开启），前者播种时一并写进 `opened`。
 */
export const NODE_PACKAGES_STATE_FILE = settingsFile(PRIVATE_ROOT, 'node-packages.json')
/** 工作流版本快照（整表 PUT） */
export const WF_VERSIONS_FILE = settingsFile(PRIVATE_ROOT, 'workflow-versions.json')
/** 自定义模板（按 id POST/DELETE） */
export const CUSTOM_TEMPLATES_FILE = settingsFile(PRIVATE_ROOT, 'custom-templates.json')
/** 子图蓝图（节点库「蓝图」Tab） */
export const SUBGRAPHS_FILE = settingsFile(PRIVATE_ROOT, 'subgraphs.json')

// ── 应用状态域（每域一个文档/目录；盘上=真相源，LS=离线兜底）──────────────────
/** 界面杂项白名单镜像（键清单见 src/lib/ui-state.ts） */
export const UI_STATE_FILE = settingsFile(PRIVATE_ROOT, 'ui-state.json')
/** 用户设置键镜像（键清单见 src/lib/user-settings.ts） */
export const USER_SETTINGS_FILE = settingsFile(PRIVATE_ROOT, 'user-settings.json')
/**
 * 用户画像（设置·我的）—— 住在自己那一格里：`<隐私根>/agents/me/profile.json`。
 * 2026-10-04 由 `data/` 迁入隐私根（含真名与自我介绍，永不入库）；
 * 2026-10-19 再迁进 `agents/me/` 与助手同构，老的那一份由 `migrate-user-home.ts` **只补不搬**地复制过来。
 */
export const USER_PROFILE_FILE = pathMod.join(USER_HOME, 'profile.json')
/** 用户记忆管理（设置·记忆 · 自动归档）—— 与助手同构：`agents/me/memory/user-memory.json`（） */
export const USER_MEMORY_FILE = pathMod.join(USER_MEMORY_DIR, 'user-memory.json')
/**
 * 行为规则（Trae 吸收第一刀，2026-11-01）—— 用户/项目级 AI 行为约束，两个 markdown：
 * `<隐私根>/agents/me/rules/project_rules.md`（项目约定）+ `user_rules.md`（个人偏好）。
 * 真相源判定与画像一致：含个人工作习惯，住隐私根不入库；无文件 = 无规则（不自动创建）。
 * 读侧唯一出口 = GET /api/ai-rules（routes-agents.ts），渲染唯一实现 = llm-call/rules-loader.ts。
 */
const AI_RULES_DIR = pathMod.join(USER_HOME, 'rules')
export const AI_RULES_PROJECT_FILE = pathMod.join(AI_RULES_DIR, 'project_rules.md')
export const AI_RULES_USER_FILE = pathMod.join(AI_RULES_DIR, 'user_rules.md')
/**
 * AI 写盘检查点（Trae 吸收第二刀，2026-11-02）—— agent 每次 write/edit 落盘前的原文件快照。
 * 索引 = `<隐私根>/checkpoints/index.jsonl`（只追加），副本 = `<隐私根>/checkpoints/<yyyyMMdd>/`。
 * 语义唯一实现 = runtime/executors/fs-checkpoint.ts；覆盖面 = write/edit 两条工具路径
 * （shell 命令改的文件不进，诚实边界写在判据头注）；只追加不自动清理（回收走人工/后续刀）。
 */
export const AGENT_CHECKPOINT_ROOT = pathMod.join(PRIVATE_ROOT, 'checkpoints')
/** 模型服务供应商配置（含 api key，勿入库）—— `settings/providers.json` */
export const PROVIDERS_FILE = settingsFile(PRIVATE_ROOT, 'providers.json')
/** 模型偏好那份文件：`roles` = 五角色分工（在读）；`provider`/`model` = 已撤销的「全局默认模型」，
 *  存量留着不删（人的数据），没有任何读者了 —— 第十一步 */
export const DEFAULT_MODEL_FILE = settingsFile(PRIVATE_ROOT, 'default-model.json')
/** 技能启停 / 已删除名单 */
export const SKILL_STATE_FILE = settingsFile(PRIVATE_ROOT, 'skills-state.json')
/** 外部 Hook 配置（Claude Code / Codex 方言）—— `settings/hooks.json`（2026-11-13） */
export const HOOKS_FILE = settingsFile(PRIVATE_ROOT, 'hooks.json')
/** 五域内存态根（隐私根）：`.aziya/memory-state/<domain>.json` */
export const MEMORY_STATE_ROOT = pathMod.join(PRIVATE_ROOT, 'memory-state')
/** 记忆召回流水（M5 记忆治理与召回读数，）：`.aziya/memory-state/memory-recall.jsonl`（append-only 事件行；读口按 agentId 折叠成 hit/inject 计数） */
export const MEMORY_RECALL_FILE = pathMod.join(MEMORY_STATE_ROOT, 'memory-recall.jsonl')
/** 记忆存档（T-记忆存档）：每日按 `YYYYMMDD/<agentId>/` 落一份快照（append-only 快照目录，不覆盖、不删）；
 * `long-term.json` / `deep.jsonl` / `forgotten.json` + `manifest.json`。restore 可把某 agent 某日回滚。
 * 保留策略：live 账 rolled>180d / deep(distilled&gone)>30d（pruneDeepLedger）/ recall>90d 可清；
 * 快照自身按 MEMORY_BACKUP_RETENTION_DAYS 清老快照（默认 365d）。 */export const MEMORY_BACKUP_ROOT = pathMod.join(PRIVATE_ROOT, 'memory-backup')
export const MEMORY_BACKUP_RETENTION_DAYS = 365
/** kb-embedder 冷却状态（⑦ 冷却落盘）：`.aziya/memory-state/kb-embedder-cooldown.json`（downUntil/downReason，跨重启不清零） */
export const KB_EMBEDDER_COOLDOWN_FILE = pathMod.join(MEMORY_STATE_ROOT, 'kb-embedder-cooldown.json')
/** 经验库流水（自进化环入账，JSONL 追加；）：`.aziya/memory-state/experience-bank.jsonl` */
export const EXPERIENCE_BANK_FILE = pathMod.join(USER_EXPERIENCE_DIR, 'experience-bank.jsonl')
/** 候选基因（consolidate 提炼出的待验证基因，JSONL 追加；）：`.aziya/memory-state/gene-candidates.jsonl` */
export const GENE_CANDIDATES_FILE = pathMod.join(USER_EXPERIENCE_DIR, 'gene-candidates.jsonl')
/** 基因 EMA 计量样本（）：`.aziya/memory-state/gene-stats.jsonl`（读口按 key 折叠成 EvoX 同形现状行） */
export const GENE_STATS_FILE = pathMod.join(USER_EXPERIENCE_DIR, 'gene-stats.jsonl')
/** 进化胶囊（采纳凭证包，）：`.aziya/memory-state/capsules.jsonl` */
export const CAPSULES_FILE = pathMod.join(USER_EXPERIENCE_DIR, 'capsules.jsonl')
/** 胶囊 routing 复用事件（）：`.aziya/memory-state/capsule-routing.jsonl`（读口按 capsuleId 折叠计数） */
export const CAPSULE_ROUTING_FILE = pathMod.join(USER_EXPERIENCE_DIR, 'capsule-routing.jsonl')
/** 进化事件流水（，B-5 feedback_envelope）：`.aziya/memory-state/evolution-events.jsonl`（consolidate/adopt/routed 三类，append-only） */
export const EVOLUTION_EVENTS_FILE = pathMod.join(USER_EXPERIENCE_DIR, 'evolution-events.jsonl')
/** 侧车登记账（，EvoX A1）：`.aziya/memory-state/sidecars.json`（spawn 即记账、exit 清账；重启后残账 = 孤儿回收名单） */
export const SIDECARS_FILE = pathMod.join(MEMORY_STATE_ROOT, 'sidecars.json')
/**
 * 任务活动流水（立项时叫 `task-claims.jsonl`，起改名并**加宽**）：
 * `.aziya/memory-state/task-moves.jsonl`，append-only。
 *
 * 一行 = 一次「卡的归属/列位发生变化」的动作，三种来源同一份流水：
 *  - `claim` —— 图上 `task/claim` 节点的一次领取（带 TTL，进程会死所以要到期）；
 *  - `drag`  —— 人从看板拖进某一列（用户 2026-10-02 的口径：拖进「进行中」= 指派，拖出 = 交还）；
 *  - `undo`  —— 撤销上一次拖动（**追加一条反向记录**，不改写也不删那一条 —— 流水的价值就在
 *    「发生过的事不会被后来的动作抹掉」，的 append-only 同一条判据）。
 *
 * 为什么不叫 claims：现在它记的不再只是领取。**读侧只有一份**（`task-store.readMoves`），
 * 「谁在做」「这张卡什么时候被谁挪到哪一列」「哪一条还能撤」全从它现算 —— 不在 board.json 里
 * 另存一份"当前列"，那会变成第二个真相（改了状态忘了改列）。
 *
 * 唯一写者 = `src/mock/task-store.ts`；改名当日生产盘上没有旧档（实测 `data/memory-state/` 里
 * 既无 `task-moves.jsonl` 也无 `task-moves.jsonl`），所以**不写双读兜底** —— 双读会在旧档出现时
 * 把「谁在做」读成两份真相，而那种档案 TTL 45 分钟，过期后本来就该没人认领。
 */
export const TASK_MOVES_FILE = pathMod.join(MEMORY_STATE_ROOT, 'task-moves.jsonl')
/**
 * 任务结项流水（）：`.aziya/memory-state/task-runs.jsonl`，append-only。
 * 带验证裁决与 steps —— 这是「成功的那一轮到底做了什么」唯一可复盘的地方（的 steps 同源）。
 */
export const TASK_RUNS_FILE = pathMod.join(MEMORY_STATE_ROOT, 'task-runs.jsonl')
/**
 * 共享团队任务板（G9，对 DSH `team_task_*`）：`.aziya/memory-state/team-tasks.json`。
 * 多智能体共用的「可认领、带依赖、可指定写域」卡：认领、依赖、写域（只建议）。
 * 与用户自己的项目任务台账（TASKS_ROOT/board.json）是**两件事**（一为多 agent 分工、一为个人待办），不混。
 * 唯一写者 = `src/mock/shared-team-store.ts`；读侧经 `team_task_*` 工具面。
 */
export const TEAM_TASKS_FILE = pathMod.join(MEMORY_STATE_ROOT, 'team-tasks.json')
/**
 * G12（对 DSH `schedule_*`）：用户/助手登记的定时代跑清单（RRULE 子集）：
 * `.aziya/memory-state/schedules.json`。每行一条（id / title / prompt / rrule / target /
 * 下一次触发 scheduledAt / createdAt / updatedAt / active）。
 * 唯一写者 = `src/mock/schedule-store.ts`；读/写经 `schedule_*` 工具面 + 服务端 tick。
 * 与「工作流 cron」（automation auto.schedule，另一套）两件事，不混账。
 */
export const SCHEDULES_FILE = pathMod.join(MEMORY_STATE_ROOT, 'schedules.json')
/** 频道根（含 messages[].body 对话原文）—— **隐私根**：`.aziya/channels/<id>.json` */
export const CHANNELS_ROOT = pathMod.join(PRIVATE_ROOT, 'channels')
/** 单聊会话根（对话原文）—— **隐私根**：`.aziya/sessions/<id>.json` + `_meta.json` */
export const SESSIONS_ROOT = pathMod.join(PRIVATE_ROOT, 'sessions')
/** 生成产物根（经 `/api/assets/<file>` 读字节） */
export const ASSETS_ROOT = pathMod.join(DATA_ROOT, 'assets')
/** 验证审计根：`.aziya/verify/audit.jsonl` */
export const VERIFY_ROOT = pathMod.join(PRIVATE_ROOT, 'verify')
/** 小说域根（MS-12）：一书一家 + 全局文风库 */
export const NOVELS_ROOT = pathMod.join(PRIVATE_ROOT, 'novels')
/** 每书一家：`.aziya/novels/books/<id>/{book.json,state.json,pipeline.json,bible/*.md,chapters/ch-N/*}` */
export const NOVEL_BOOKS_ROOT = pathMod.join(NOVELS_ROOT, 'books')
/** 文风模板库（Markdown + frontmatter，与 kb/bible 卡同格式）：`.aziya/novels/styles/<id>.md` */
export const NOVEL_STYLES_ROOT = pathMod.join(NOVELS_ROOT, 'styles')

// ── WQ BRAIN 外部运行域（Python 侧读写，TS 侧只读消费）───────────────────────
/** WQ 真机回测工作区根：`.aziya/wq-brain/`（主库 alphas.db 留根；运行态平铺件归子目录 ——
 *   jobs/ 跑批结果(job_*.json/out + ind_* 与 probe_* 系列)、state/ 缓存与台账(sims_cache/discoveries/quota/
 *   pace/inventory/daily_run/gate_cells/seeds/field_region_matrix/pyramid_matrix/backtest_log/pull_history)、
 *   vault/ 发射队列与产出(vault_queue_* / vault_status / vault/out*)、logs/ 日志；凭据在 .aziya/wq-brain） */
export const WQ_BRAIN_ROOT = pathMod.join(PRIVATE_ROOT, 'wq-brain')
/**
 * BRAIN 凭据（永不入库；env WQ_USERNAME/WQ_PASSWORD 优先）。
 *
 * 2026-10-04 本轮**已迁入隐私根** `.aziya/wq-brain/credentials.json`（与 MX 凭据同口径）：
 * 此前 `data/skills/**\/scripts/*.py` 里约 13 处硬编码 `os.path.join(ROOT,"data","wq-brain","credentials.json")`
 * 已同轮改为 `.aziya`（brain_client.find_credentials / auto_digger / wq-platform-verify 全系 /
 * 三个 wq-*quota 脚本）；`readCreds()` 与 `find_credentials()` 均先查 `.aziya`、查不到再回退
 * `data/wq-brain/credentials.json` 旧位，故半迁移状态也不会断。隐私线由 `.gitignore` 的
 * `.aziya/*` 整根挡住，无损。
 */
export const WQ_BRAIN_CREDENTIALS_FILE = pathMod.join(PRIVATE_ROOT, 'wq-brain', 'credentials.json')
/**
 * 妙想（MX）凭据 —— 2026-10-04 **迁入隐私根** `.aziya/mx-brain/credentials.json`。
 *
 * 为什么这侧能搬而 WQ 那侧不搬：MX 凭据的唯一消费者是 `stock-market-runtime.ts`（TS 侧，
 * 走本常量），没有 Python 硬编码拖累；WQ 那侧有 13 处 `os.path.join(ROOT,"data",...)`。
 * 搬走后 `data/mx-brain/` 整目录清空，隐私根少一个例外。env MX_APIKEY 仍优先于文件。
 */
export const MX_BRAIN_CREDENTIALS_FILE = pathMod.join(PRIVATE_ROOT, 'mx-brain', 'credentials.json')
/** 妙想 API 逐日计量表（{version, days:{'YYYY-MM-DD':{endpoint:n}}}）—— 额度可见化：
 *  每次 postJson 尝试都计数（成功失败都算，配额按请求计），界面「妙想功能与额度」板读它 */
export const MX_QUOTA_FILE = pathMod.join(DATA_ROOT, 'mx-quota.json')
/** Alpha 库 SQLite 存储（15 万级历史迁移后 JSON 整载整写不可用；node:sqlite 22.18+ 无需 flag）。
 *  旧 JSON 版 alphas_db.json 已于 2026-09-29 归档为 alphas_db.migrated-20260929.json（7935 条
 *  100% 迁入 SQLite；读侧 platformVerifyLocalAlphas 同轮改读 SQLite）。 */
export const WQ_BRAIN_ALPHAS_SQLITE_FILE = pathMod.join(WQ_BRAIN_ROOT, 'alphas.db')
/** 每日回测计数 [{date, tested, passed, failed}]：同上，两侧共写 */
export const WQ_BRAIN_BACKTEST_LOG_FILE = pathMod.join(WQ_BRAIN_ROOT, 'state', 'backtest_log.json')
/** 平台配额快照 {limit, remaining, updatedAt}：同上，两侧共写 */
export const WQ_BRAIN_QUOTA_FILE = pathMod.join(WQ_BRAIN_ROOT, 'state', 'quota.json')
/** 明日候选清单（主会话每日 Alpha 工作流「今天算、明天先跑」的产物）：技能侧写、候选复核端点读 */
export const WQ_BRAIN_NEXT_RUN_CANDIDATES_FILE = pathMod.join(WQ_BRAIN_ROOT, 'state', 'next_run_candidates.json')

/**
 * 表达式储存器的**共享队列文件**（2026-10-07 操作员要求：「那个队列应该是一个文件，
 * 每个人都会读取到那一个文件」）。
 *
 * 为什么必须搬到盘上：原先队列在**每个浏览器自己的 localStorage** ⇒
 * 每人一个私池 —— A 填的表达式 B 看不到、也发射不了，「多人往一个池子里填」是假的。
 * 落到共享文件后，同机所有浏览器 / 所有操作员读写的都是**同一份**。
 *
 * 跨机仍是另一件事（隐私根不入库，跨机要靠 `sync/export|import` 那条既有通道）。
 * 落点与 quota.json 同级 —— 都是「一份真相 + 盘上可查」，不另造目录。
 */
export const WQ_LAUNCH_QUEUE_FILE = pathMod.join(WQ_BRAIN_ROOT, 'state', 'launch-queue.json')
// wq_vault.py CLI 储存器的队列与守护状态（2026-10-08：面板要能读到操作员 CLI 填的那份，
// 否则面板看 launch-queue、操作员写 vault_queue —— 两套队列互不相见，就是「内容不更新」）
export const WQ_BRAIN_VAULT_QUEUE_FILE = pathMod.join(WQ_BRAIN_ROOT, 'vault', 'vault_queue.json')
export const WQ_BRAIN_VAULT_AUTOPILOT_FILE = pathMod.join(WQ_BRAIN_ROOT, 'vault', 'autopilot.json')
export const WQ_BRAIN_VAULT_LEDGER_FILE = pathMod.join(WQ_BRAIN_ROOT, 'vault_ledger.json')
/** 点亮矩阵（Pyramid alpha distribution）缓存快照：routes-wq.ts 的 pyramid 模式写、平台不可达时读回落 */
export const WQ_BRAIN_PYRAMID_FILE = pathMod.join(WQ_BRAIN_ROOT, 'state', 'pyramid_matrix.json')
/** 离线数据源目录（catalog/）：datasets_catalog.json 是平台目录的本地快照，
 *  catalog_index.json 是旧根 data/skills/wq-strategy-matrix/scripts/wq_catalog.py `load` 摊平的索引（引用仓内路径）。
 *  **单点真相是这份索引文件**：routes-wq.ts 的 catalog 模式只做取数（region/delay/universe
 *  精确匹配），阈值层（有则过滤、无则让路并计数）在 wq/data-source 节点侧，两处不各写一套评分。 */
const WQ_BRAIN_CATALOG_DIR = pathMod.join(WQ_BRAIN_ROOT, 'catalog')
export const WQ_BRAIN_CATALOG_INDEX_FILE = pathMod.join(WQ_BRAIN_CATALOG_DIR, 'catalog_index.json')
/** 统计-数据源配置（2026-10-11 复刻旧项目左侧菜单）：wq_blind_sweep.py --stats 写、
 *  catalog 模式与前端数据源节点读。按区整体替换（重扫后与平台实况全对齐），
 *  每集 {fields, delays:{d:n}, groups, universe, delay, alphaCount, scanned_at}。 */
export const WQ_BRAIN_DS_STATS_FILE = pathMod.join(WQ_BRAIN_CATALOG_DIR, 'ds_stats.json')
/** 账号同步任务历史（自 BRAIN 平台拉取账号 Alpha 的每次任务记录，尾 50 条） */
export const WQ_BRAIN_PULL_HISTORY_FILE = pathMod.join(WQ_BRAIN_ROOT, 'state', 'pull_history.json')
/** 回测子进程的临时输入/输出文件（`wq-brain-in/out-<ts>.json`，即用即删）。
 *  **刻意不用 os.tmpdir()**（，2026-10-01 接管实测）：生产壳（Electron）拉起的后端
 *  整棵进程树运行在 LOW 完整性级别（实测 token IL=S-1-16-4096），Low IL 对 %TEMP%
 *  （Medium IL 目录）连建子目录都被拒 ⇒ 写临时文件恒 EPERM、digging 通道整阻；
 *  数据根所在仓库目录 ACL 无 IL 标签，Low IL 可写（探针实证）。落这里同时天然受
 *  AZIYA_DATA_ROOT 管辖——离盘验证实例的临时文件跟着换盘，不碰生产盘。 */
export const WQ_BRAIN_TMP_DIR = pathMod.join(WQ_BRAIN_ROOT, 'tmp')
/**
 * Blender 无头合成工作区（2026-10-03 ）：`data/blender/tmp/`。
 * 判据与 WQ_BRAIN_TMP_DIR 同一条（实测）：Low IL 进程树写不进 %TEMP%，临时脚本/渲染产物
 * 必须落数据根；spawn 侧还把 TEMP/TMP/TMPDIR 一并指到这里（bpy 内部 tempfile 也吃这个）。
 */
export const BLENDER_TMP_DIR = pathMod.join(DATA_ROOT, 'blender', 'tmp')

/**
 * WQ Board 结果快照根（数据固化，用户 2026-10-05 裁定「禁止内存/localStorage，必须落本地盘」）：
 * `.aziya/wq-brain/board-snapshots/<nodeId>.json`，一节点一份，前端经
 * POST /api/board-snapshots 读写（HTTP 口 2026-10-05 迁 routes-settings.ts 的 UI 状态域，
 * §2.7 端点冻结只许减；判等不重写）。
 * 放隐私根 wq-brain 域的理由：快照是运行结果数据（个人工作数据，不随仓库走），
 * 与 catalog/state 同域；整目录可直接拷走搬运 —— 这正是用户要的「数据搬得出来」。
 */
export const WQ_BRAIN_BOARD_SNAPSHOTS_DIR = pathMod.join(WQ_BRAIN_ROOT, 'board-snapshots')

// ── 炒股流水线（，2026-10-04）：五阶段子图容器运行留痕 + real K 线沉淀 ─────────
/** sqlite 落点目录 `data/stock-pipeline/`。整目录被 `.gitignore` 的 `data/*` 罩住
 *  （刻意**不**加白名单：db/-wal/-shm 是二进制大文件，照 wq-brain alphas.db 的先例不入库）。 */
export const STOCK_PIPELINE_ROOT = pathMod.join(DATA_ROOT, 'stock-pipeline')
/** 流水线 sqlite 库（pipeline_runs / pipeline_stages / daily_kline 三表，见 stock-pipeline-db.ts） */
export const STOCK_PIPELINE_SQLITE_FILE = pathMod.join(STOCK_PIPELINE_ROOT, 'pipeline.db')

// ── ComfyUI 生命周期（跨进程：壳侧 cleanup 读同两文档，两侧共走 user-layout 那一处拼法）──
/** 运行日志那一格（后端日志与 ComfyUI 启动日志合在这一处，） */
export const LOGS_ROOT = pathMod.join(DATA_ROOT, 'logs')
/** 外部 Hook 审计流水（每次调用一行 JSON；2026-11-13） */
export const HOOKS_LOG_FILE = pathMod.join(LOGS_ROOT, 'external-hooks.jsonl')
/** ComfyUI 安装路径 + keepRunning 设置 */
export const COMFY_SETTINGS_FILE = settingsFile(PRIVATE_ROOT, 'comfy-settings.json')
/** 拉起 pid 记录（归属铁律：只杀自己拉起的） */
export const COMFY_RUNTIME_FILE = settingsFile(PRIVATE_ROOT, 'comfy-runtime.json')
/** 启动日志（环形缓冲回显 + 落此） */
export const COMFY_LAUNCH_LOG = pathMod.join(LOGS_ROOT, 'comfy-launch.log')

/** 助手主目录的标准子目录（建目录时一次到位，避免各处零散 mkdir） */
export const AGENT_SUBDIRS = ['knowledge', 'skills', 'memory', 'experience', 'sessions']
/**
 * 其中落在**隐私根**的子目录（其余在共享根）：对话原文与记忆属宪法 §2.13 隐私线。
 * 分派唯一实现在 `agentSub()` —— 别处不许再拼 `.aziya/agents/<id>/sessions`。
 */
export const PRIVATE_AGENT_SUBDIRS = ['memory', 'sessions']

/** 对外媒体 URL 前缀（存进配置的是这个前缀的相对路径，不是绝对 URL —— 端口可变） */
export const MEDIA_URL_PREFIX = '/media/'

/** 媒体归属：助手头像 / 用户头像 */
const MEDIA_KINDS = ['agents', 'user']

// 「扩展名 → Content-Type」只有一份，在 net-content-type.ts（2026-11-21 合并：这里原先是一张 22 键的
// MIME_BY_EXT，与 media-token.ts 的 EXT_TYPES、sys-server.ts 里 /itab 那格局部表三份并存，同键零冲突、
// 只有覆盖不同）。视频那几键的来由照旧：mp4 无正确 MIME 时 <video> 拖进度条/Range 行为退化。

const TEXT_EXT_BY_MIME = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
}

/**
 * 单段路径安全化：挡路径分隔符 / 控制符 / Windows 保留字符 / 任何 `..` 子串。
 * 保留中文与常规符号（技能名、助手名可能是中文，不能像旧 safeMemoryKey 那样全换下划线）。
 */
export function safeSegment(raw) {
  const s = String(raw == null ? '' : raw).normalize('NFC').trim()
  const cleaned = s
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\.\./g, '__')
    .replace(/^\./, '_')
    .slice(0, 80)
  return cleaned || 'default'
}

/** 递归建目录（已存在则静默） */
export function ensureDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true })
  } catch (e) {
    console.error('[runtime-data] mkdir 失败:', dir, String(e))
  }
  return dir
}

/** 助手主目录：`.aziya/agents/<id>/` */
export function agentHome(id) {
  return pathMod.join(AGENT_HOME_ROOT, safeSegment(id))
}

/**
 * 助手子目录：隐私子目录 → `.aziya/agents/<id>/<sub>/`，其余 → 同一个隐私根下的助手家（`AGENT_HOME_ROOT` 与 `PRIVATE_AGENT_HOME_ROOT` 自 2026-10-04 两根制起**同值**，这张分派表是迁移留下的形状）
 * （sub 不在 AGENT_SUBDIRS 内则回落 memory）。**这是助手家混合根的唯一分派点。**
 */
function agentSub(id, sub) {
  const s = AGENT_SUBDIRS.includes(String(sub)) ? String(sub) : 'memory'
  const base = PRIVATE_AGENT_SUBDIRS.includes(s) ? PRIVATE_AGENT_HOME_ROOT : AGENT_HOME_ROOT
  return pathMod.join(base, safeSegment(id), s)
}

/** 建齐某助手的全部子目录（两侧根都建），返回共享根主目录 */
export function ensureAgentHome(id) {
  ensureDir(agentHome(id))
  ensureDir(pathMod.join(PRIVATE_AGENT_HOME_ROOT, safeSegment(id)))
  for (const s of AGENT_SUBDIRS) ensureDir(agentSub(id, s))
  return agentHome(id)
}

/**
 * 助手头像目录（隐私侧）：`.aziya/agents/<id>/`
 *
 * 为什么搬（2026-10-04）：头像是**助手的人设资产**，此前在 `data/media/agents/<id>/` 与
 * ComfyUI 上传/产出（当时同在 `data/media/{inputs,outputs}/`）同根，被当时那行 `!data/media/` 白名单
 * 连带入库。用户裁定「全部移植到 `.aziya/agents/<助手名>/`」后，`MEDIA_ROOT` 也在同一天跟着整根进隐私根
 * ⇒ 今天 `data/media/` 只剩迁移残件（实测还有 8 个文件躺着），机器产物同样不入库。
 * ⚠️ 代价：头像**不再入库**，跨机不再随 git 同步（导入/导出整包通道仍带字节，见 agent-store）。
 */
export function agentAvatarDir(id) {
  return pathMod.join(PRIVATE_AGENT_HOME_ROOT, safeSegment(id || 'default'))
}

/** 媒体目录：`.aziya/agents/<id>/`（助手头像）或 `.aziya/media/user/`（真人头像） */
export function mediaDir(kind, id) {
  const k = MEDIA_KINDS.includes(String(kind)) ? String(kind) : USER_HOME_SLUG
  // 「我的」不再另设一套落点：真人那一格就是 `agents/me/`，与助手同一个形状、同一条清理逻辑。
  // 传进来的 kind 若是老的 'user'，也归到这一格（对外 URL 由调用方按 agents/me 生成）。
  return k === 'agents' ? agentAvatarDir(id || USER_HOME_SLUG) : USER_HOME
}

/**
 * 媒体 URL 相对路径 → 物理根（**三个物理根的唯一分派点**）。
 *
 *   /media/user/<file>          → .aziya/media/   + rel（真人头像）
 *   /media/agents/<id>/<file>   → .aziya/         + rel（助手头像）
 *   /media/<其它>               → .aziya/media/   + rel（ComfyUI 上传/产出；2026-10-04 起媒体整体随隐私根走）
 *
 * ⚠️ 第二条根是 `.aziya/`（**不是** `.aziya/agents/`）：rel 的首段 `agents/` 本身就是目录名，
 * 把 `agents` 再拼进根就得到 `.aziya/agents/agents/<id>/…` —— 这个错法不报错、只 404
 * （迁移当晚实测：头像全 404，而接口照 200、界面静默退回 emoji）。第一条同理是
 * `.aziya/media/` 而不是 `.aziya/`。两者都由 `agent-avatar-root` 那条锁钉住。
 *
 * URL 形状与配置里存的值**逐字节不变**（mediaUrlPath 未改），只是物理根不同 ——
 * 前端 resolveAvatarSrc 与已落库的 `/media/...` 路径因此零迁移。
 */
export function mediaPhysicalRoot(rel) {
  const s = String(rel ?? '')
  if (s.startsWith('user/')) return PRIVATE_MEDIA_ROOT
  if (s.startsWith('agents/')) return PRIVATE_ROOT // rel 首段 `agents/` 即目录名，根不许再拼一层
  return MEDIA_ROOT
}

/** `rel` → 绝对路径；越权（含 `..`、绝对路径）→ null（走 resolveUnder） */
export function mediaAbsOf(rel) {
  return resolveUnder(mediaPhysicalRoot(rel), rel)
}

/** 存进配置的媒体相对路径：`/media/agents/<id>/<file>` */
export function mediaUrlPath(kind, id, file) {
  const k = MEDIA_KINDS.includes(String(kind)) ? String(kind) : 'user'
  const seg = safeSegment(file)
  return k === 'agents'
    ? `${MEDIA_URL_PREFIX}agents/${safeSegment(id || 'default')}/${seg}`
    : `${MEDIA_URL_PREFIX}user/${seg}`
}

/** 是否为本应用媒体路径（前端 `resolveAvatarSrc` 判定用；后端也可用于校验回传值） */
export function isMediaUrlPath(v) {
  return typeof v === 'string' && v.startsWith(MEDIA_URL_PREFIX)
}

/**
 * 越权安全解析：把 `rel` 解析到 `root` 之下。
 * 用 `path.relative` 判定（`startsWith` 在 Windows 上不可靠，且会被同名前缀目录绕过：
 * `media` vs `media-evil`）。绝对路径 / 驱动器号 / 含 `..` 段 / 空值 → 一律 null。
 */
export function resolveUnder(root, rel) {
  const raw = String(rel == null ? '' : rel).replace(/\\/g, '/')
  if (!raw || raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) return null
  if (raw.split('/').some((seg) => seg === '..')) return null
  const abs = pathMod.resolve(root, raw)
  const r = pathMod.relative(root, abs)
  if (!r || r.startsWith('..') || pathMod.isAbsolute(r)) return null
  return abs
}

/** 由扩展名推 Content-Type（未知 → application/octet-stream） */
export function contentTypeFor(file) {
  return contentTypeByExt(pathMod.extname(String(file)).toLowerCase())
}

/** 由 Content-Type 推扩展名（未知 / 非白名单 → .jpg，头像场景合理兜底） */
export function extForContentType(ct) {
  const key = String(ct || '').split(';')[0].trim().toLowerCase()
  return TEXT_EXT_BY_MIME[key] || '.jpg'
}

/** 内容 hash 前 8 位（用于文件名，天然免缓存失效）；空内容 → 'empty' */
export function hash8(buf) {
  if (!buf || !buf.length) return 'empty'
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8)
}

/**
 * 记忆 key → 落盘路径（唯一映射，读端写端共用）。
 *   `agent:<id>`  → `.aziya/agents/<id>/memory/long-term.json`   （助手长期记忆归入助手家）
 *   其他 key      → data/memory/<safe>.json                  （保持原位，非助手级记忆）
 * 同时返回 `legacy`（历史扁平路径）供读端兜底：迁移期两级都查，命中老的即搬新。
 */
export function memoryKeyToPath(key) {
  const k = String(key == null ? '' : key)
  const legacy = pathMod.join(LEGACY_MEMORY_ROOT, `${safeSegment(k.replace(/[^A-Za-z0-9_.@:-]/g, '_'))}.json`)
  const m = k.match(/^agent:(.+)$/)
  if (m && m[1].trim()) {
    return { primary: pathMod.join(agentSub(m[1].trim(), 'memory'), 'long-term.json'), legacy, owner: m[1].trim() }
  }
  return { primary: legacy, legacy, owner: null }
}
