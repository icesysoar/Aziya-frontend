/**
 * kb-store.ts — 知识库共享状态唯一真相源 ()
 * ============================================================================
 * 从 KnowledgeBaseCanvas.vue 焊死态整体外置（行为保持重构）：文档列表 / 检索命中 /
 * 当前文档 / 编辑草稿 / 新建表单 + load / runSearch / select / 编辑保存 / 新建 /
 * 导入导出档案 动作全集。模式照 session-store / group-chat-store：
 * 模块级 ref 单例 + useKbStore()，非 pinia。
 *
 * 消费方 = nodes/kb-doc-list（文档列表板）与 nodes/kb-reader（阅读器板）两板块
 * Board，板块间零 props 通信（与群聊五板块走 group-chat-store 同构）。
 * ============================================================================
 */
import { computed, markRaw, ref, watch } from 'vue'
import type { ComputedRef, Ref, WritableComputedRef } from 'vue'
import type { ApiResult } from '../../net/core/net-rest.ts'
import {
  kbAgents as fetchKbAgents,
  kbAssetUrl, kbCreate, kbDelete, kbGet, kbList, kbLastListTrunc, kbLastListAssets, kbLastListOthers, type KbAssetRow, type KbOtherRow, kbRename, kbSearch, kbSharesGet, kbSharesPut, kbUpdate, kbVaultImport, type VaultImportStats,
  // 仓库（Obsidian 的 vault）：清单一条读数 + 「此刻在哪个库」这一格交给客户端那一层去换道/拦写
  kbVaults as fetchKbVaults, kbVaultSetReadonly, kbRev as fetchKbRev, type KbVaultRow, setKbVault,
  // 「按文件夹」这一档的读与写（2026-10-09）：清单一条读数 + 建夹/移动两条真写口
  kbFolders as fetchKbFolders, kbCreateFolder as createFolderApi, kbMoveDocs as moveDocsApi,
  kbCopyDocs as copyDocsApi,
  kbImportDocs as importDocsApi,
  kbRenameFolder as renameFolderApi, kbTrashFolder as trashFolderApi,
  kbLocate as locateApi, kbReveal as revealApi,
  // 任务规划链那一档的数据源（「文件列表 / 文档阅读」两块板的第二个数据源，形状与知识库同一份）
  taskDocEdit, taskDocGet, taskDocIdOf, taskDocsList, taskDocsSearch,
  // Base 视图文件（*.base）：新建那一颗要拿模板 + 落一份盘上文件
  kbBases, kbBaseSave, KB_BASE_CREATED_EVENT, markWantedBase,
} from './kb-knowledge.ts'
// 行内改名之前那一问：全应用一份确认层（不是 window.confirm，Electron 里它恒回 null）
import { askConfirm } from '../../../src/core-app-confirm.ts'
// 「连不上后端」的统一判据与文案（纯函数、零 UI：壳里那一族横幅也读同一份）——
// 复验 2026-11-09：改名那条 catch 曾把 `Failed to fetch` 原文直接摊给用户，
// 看着像"改名坏了"，其实是后端没起。这里复用同一句，技术原文只进日志。
import { describeBackendError, isConnectFailure } from '../../../src/sys-backend-offline.ts'
// Base 的命名判据（前缀跟着档走、号取盘上最大值）与 Base 板共读一处，不在这儿另写一份
import { basePrefixOf, nextBaseName } from './kb-new-name.ts'
import {
  archiveExport,
  pickAndParseArchive,
  archiveImport,
  confirmArchiveImport,
  describeImportResult,
} from '../../../src/core-data-io-client.ts'
import type { KbAgent, KbFile, KbScopeKind, KbSearchHit } from '../../../src/core-types.ts'
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
import {
  backlinkContextOf, buildBacklinkIndex, buildKbIndex, extractInlineTags, extractWikiLinks, normalizeTag, parseWikiTarget, resolveKbTarget, tagKeyOf, wikiLinkTextOf,
} from './kb-links.ts'
// 头部的读与写只有那一片叶子（服务端落盘用的也是它）⇒ 屏上那份 YAML 与盘上同一份判据
import { splitFrontmatter, stringifyFrontmatter } from './kb-frontmatter.ts'
// 「这一篇有哪些属性」也只有一份读法：阅读态那张表与就地编辑共读（两边各 filter 一遍就会一边显示一边不显示）
import { addProp, editProp, kindOf, parseKindInput, propsOf } from './kb-props.ts'
import { outlineOf, type KbOutlineItem } from './kb-outline.ts'
// 「点开一份任务文档」要惊动「任务详情」那一屏：任务书的**写口**在它那里，而这里（文件列表 /
// 文档阅读）对任务规划链只读。发的是**一条 window 事件**，不是接它的状态：两边都不把对方的
// 读数当自己的真相源（TaskDetailBoard 头注里那条「不接 kb-store」的规矩就是防这个）。
// 事件名只在那一个符号里定义，这里不另写一份字符串。
// task-blueprint 包已移除 —— 选中广播桩（no-op：任务详情屏自己填卡号）
const announceTaskPick = (_id: string, _from: string): void => {}
// 两枚内置仓库的 id（知识库 / 任务规划链）：与服务端同一份定义，别在这里另写一遍字面量
import { KB_VAULT_ID, TASK_VAULT_ID } from './kb-vault-ids.ts'
const cfg = buildConnectionConfig()

// 惰性 toast：模块顶层无 pinia 上下文，动作触发时（组件已挂载）才取
let toast: ReturnType<typeof import("../../../src/ui-toast.ts").useToastStore> | null = null
async function importToast() {
  if (toast) return toast
  const { useToastStore } = await import('../../../src/ui-toast.ts')
  toast = useToastStore()
  return toast
}

// ─── 模块级状态（与旧 KnowledgeBaseCanvas 组件态一一对应） ──────────────────
/**
 * 「这一屏在哪个文件夹」—— 起这一格是**节点参数**（存在那张图的 JSON 里，一颗节点一份），
 * 这里这枚 ref 只是「此刻哪一片摆在阅读器那一屏上」的运行时读数：
 *  · 清单那块板**按自己那颗节点的参数渲染**（见 `viewOf`），不再读这一枚 ⇒ 知识库那张图与
 *    任务规划链那张图各开各的，切一边另一边不动（用户 2026-10-09：「上面的切换下拉是共享一套
 *    数据，打开任务链那边显示的也是知识库」就是这一枚全局 ref 的形状）；
 *  · 你**动手**的那一块板会把这一枚挪到自己那一片（`claim`），于是阅读器跟着你刚点的那一条走 ——
 *    两块板零 props 通信这条老口径一个字不改。
 *
 * 为什么不再按「全局 / 助手」分（那是老的 scope 那一级）：归属是**文档自己的属性**
 * （`agent:<id>` 标签派生 owner），而"这一屏在哪个文件夹"是"我在看哪一批文件"。两码事叠在
 * 同一个下拉里，就变成「切到助手库」与「切到任务规划链」互相顶掉 —— 用户选了后者前者就没了。
 * scope 那一级的判据仍在（kbAgents / kbScope），只是**不再由这个切换器驱动**：切换器只管文件夹。 */
export type KbFolder = 'kb' | 'tasks'
const kbFolder = ref<KbFolder>('kb')
const curFolder = (): KbFolder => kbFolder.value

/* ─── lane = 一片 + 一枚仓库（用户 2026-10-16 第 1 条：两张画布的同一域节点要各挂各的库）────
 * 从前分片只有 `'kb' | 'tasks'` 两片，所以两只文件列表板一旦挂不同的库，抢的就是同一片 ——
 * 症状就是"在小说工作流里换了库，知识库工作流那只也跟着换"。
 * 键的写法刻意做成**默认两片逐字不变**（两枚内置仓库 = 裸 `f`），只有"自己挂了外部库的那只板"
 * 才产生 `kb@<vaultId>` 这种新键 ⇒ 现存四十几处按片索引的写点、两处字面初值、二十几把锁
 * 全都不必动；新键由 `ensureLane` 一次建齐十格，读点也就不必到处补 `??`
 * （靠读时兜底等于把"没建过"和"建了但是空的"混成同一格 —— 那是假话的一种）。
 * ⚠ 内置**两枚**都要折成裸片名：任务规划链既是一枚内置仓库又是另一片，`activeVaultId` 在它上面
 * 就是 `'tasks'`，而"kb 那片挂 tasks 库"这种组合根本不存在 —— 不折就会分出 `kb@tasks` 这一条
 * 永远读不到的假 lane（2026-10-16 实测：顶栏那格的篇数与名字就是这么变成空的/undefined 的）。 */
const laneKey = (f: KbFolder, vault: string): string => (
  vault === KB_VAULT_ID || vault === TASK_VAULT_ID ? f : `${f}@${vault}`
)
/** 此刻这一条 lane 的库位：只有阅读器那类"跟着一篇走"的读数会用它（各板自己的清单读 `viewOf`） */
const curVault = ref<string>(KB_VAULT_ID)
const curLane = (): string => laneKey(kbFolder.value, curVault.value)
const laneFolder = (lane: string): KbFolder => (lane.startsWith('tasks') ? 'tasks' : 'kb')
const laneVault = (lane: string): string => (lane.includes('@') ? lane.slice(lane.indexOf('@') + 1) : KB_VAULT_ID)

/** 一片一份：这六格以前是**全局一份**，两块板同时在场时后读的把先读的洗掉（本轮修的病根） */
type Shard<T> = Record<string, T>
const filesS = ref<Shard<KbFile[]>>({ kb: [], tasks: [] })
const hitsS = ref<Shard<KbSearchHit[]>>({ kb: [], tasks: [] })
/** 这一片那次检索**是不是没跑成**（2026-10-10）：以前"服务端回了零条"与"请求炸了"交回的是同一个空数组，
 *  于是 `listOf` 只能一律退回全量 ⇒ 用户敲了一个没命中的词，屏上一行都没少，看上去像"搜索框坏了"。
 *  Obsidian 那一屏是筛剩为空 + 说一句没找到；而真·失败仍该退全量（那句注释老口径不变：不阻塞浏览）。
 *  两个意思要分开，就得给"失败"单独一格，而不是再往空数组里塞第三种含义。 */
const searchFailedS = ref<Shard<boolean>>({ kb: false, tasks: false })
const queryS = ref<Shard<string>>({ kb: '', tasks: '' })
const tagFilterS = ref<Shard<string>>({ kb: '', tasks: '' })
const activeS = ref<Shard<string>>({ kb: '', tasks: '' })
/** 此刻选中那一篇**住在哪个目录**（2026-10-10，#13）：身份 = 文件名，而盘上有 18 组跨目录同名档 ⇒
 *  只存名字就认不出是哪一篇。这一格跟着"服务端报回来的那一篇"走（读到时以响应为准、点行时以那一行为准），
 *  于是保存 PUT 带的是**真正打开的那一篇**的目录，而不是清单里另一篇的。 */
const activeFolderS = ref<Shard<string>>({ kb: '', tasks: '' })
const detailS = ref<Shard<KbDetailState | null>>({ kb: null, tasks: null })
/** 这一片读过没有（没读过 ⇒ 摆出来要先去拿，不能拿"空清单"冒充"这一库没东西"） */
const loadedS = ref<Shard<boolean>>({ kb: false, tasks: false })
/** 「这一库只列了一部分」：0 = 没截断；>0 = 服务端一次扫到这个篇数就停了（外部仓库那条口的 cap）。
 *  参照物没有扫描上限，我们有 ⇒ 撞上了必须在屏上说得出口，不然"少了几篇"读起来就是"这库只有这些"。 */
const listCapS = ref<Shard<number>>({ kb: 0, tasks: 0 })
/** 此刻这一库是不是**只列了一部分**（附带上限那个数，界面要说得出"前多少篇"） */
const listTruncated = computed(() => ({ truncated: listCapS.value[curLane()] > 0, cap: listCapS.value[curLane()] }))
/**
 * 库内**真实存在的目录**（含空夹）。与 `filesS` 同片存放：任务书那一档没有目录概念 ⇒ 恒空，
 * 而不是"读失败了所以空"。空夹必须列得出来，否则用户建完夹看不见它、也没有能拖进去的目标。
 */
const foldersS = ref<Shard<string[]>>({ kb: [], tasks: [] })
/** 图片等附件（用户 2026-10-17 第 6 条）。**与 filesS 分开一片**：那一盘是文档，
 *  会被图谱、双链索引、属性表、正文检索消费；这一盘只是清单上多摆出来的那些行。 */
const assetsS = ref<Shard<KbAssetRow[]>>({ kb: [], tasks: [] })
/** 非文档、也非四型媒体的那些行（srt / json / py / zip …，用户 2026-10-25）。
 *  与 `assetsS` 同一层理由：它们只是清单上多摆出来的行，不进 `files`（那盘会被图谱/属性表消费）。
 *  三份来自**同一次**请求（见 lib/knowledge.ts 的 kbLastList*），不另开一趟读盘。 */
const othersS = ref<Shard<KbOtherRow[]>>({ kb: [], tasks: [] })
/** 此刻**在阅读器里当着那一篇摆出来**的那张图片附件（用户 2026-10-17：「附件图片应该像 Obsidian
 *  那样是在『阅读文档』那里看到的，而不是重新接」）。
 *  · 与 activeName 同一层（"跟着一篇走"那一类读数），不另开一条按节点分的影子；
 *  · 非空 = 阅读器摆的是这张图，不是任何一篇文档 —— 参照物一个叶子同一时刻只摆一个文件，
 *    所以 selectIn（点开一篇文档）与切库那两条口都把它清掉，是**替换**不是叠加；
 *  · 带目录是必需的：盘上有 18 组跨目录同名档，只存名字就认不出是哪一张（与 activeFolderS 同理）。 */
const activeAssetS = ref<Shard<string>>({ kb: '', tasks: '' })
const activeAssetFolderS = ref<Shard<string>>({ kb: '', tasks: '' })

/** 一条 lane 的十格**一次建齐**：新键（`kb@v-a` 这种）没建过就读，拿到的是 `undefined`，
 *  于是屏上"这一库没东西"与"我还没建这条 lane"成了同一格 —— 那是假话的一种。
 *  默认那两片在上面的字面初值里已经有了，所以这一句只对"自己挂外部库的板"起作用。 */
function ensureLane(lane: string): string {
  if (!(lane in filesS.value)) {
    filesS.value[lane] = []
    hitsS.value[lane] = []
    searchFailedS.value[lane] = false
    queryS.value[lane] = ''
    tagFilterS.value[lane] = ''
    activeS.value[lane] = ''
    activeFolderS.value[lane] = ''
    detailS.value[lane] = null
    loadedS.value[lane] = false
    listCapS.value[lane] = 0
    foldersS.value[lane] = []
    assetsS.value[lane] = []
    othersS.value[lane] = []
    activeAssetS.value[lane] = ''
    activeAssetFolderS.value[lane] = ''
  }
  return lane
}

/** 把一条 lane 包成"跟着此刻这一条走"的可写 computed ——
 *  下面那二十几处 `files.value = …` 之类的赋值一个字都不用改：改了才会有「一半走分片、
 *  一半走全局」那种两份读法（本仓反复数的那一类）。
 *  默认那一格（`curLane()` 退成 `'kb'` / `'tasks'`）与改造前逐字同键 ⇒ 老行为不动一个字节。 */
function pin<T>(s: { value: Shard<T> }) {
  return computed<T>({
    get: () => s.value[curLane()],
    set: (v: T) => { s.value[curLane()] = v },
  })
}
const files = pin(filesS)
// 附件（图片那一类）也按"此刻这一条 lane"给一份：白板那块板要把拖进来的文件名对回库内路径，
// 而图片**不在 `files` 里**（它们与文档并列、各一份名单，混进 files 就是把一张 png 当文档解析）
const assets = pin(assetsS)
/** 与 `assets` 并列的第三份清单（其它文件）。白板不吃它 —— 那一侧只要四型媒体 */
const others = pin(othersS)
const hits = pin(hitsS)
const query = pin(queryS)
const activeName = pin(activeS)
const activeFolder = pin(activeFolderS)
const activeAsset = pin(activeAssetS)
const activeAssetFolder = pin(activeAssetFolderS)
const loading = ref(false)
const error = ref('')
/** 一次动作的**结果说明**（与 error 分开：「保存成功但顺手删了 3 个属性」不是错误，
 *  拿 error 那条红字去显示会把一句如实的账报成一次失败，而拿 toast 一闪而过又读不完）。 */
const notice = ref('')

/**
 * 一篇打开的文档。刻意**不**把 tags/domain/modified 各存一份再存一份 raw ——
 * 那正是这次要拆掉的东西：界面上「领域/标签」两个输入框与文件头部那几行 YAML 说的是同一件事，
 * 两边都能写、只有一边会落盘，就一定会出现「我改了它没变」。所以这里只留：
 *  · `raw` = 盘上那篇的原文（Obsidian 的源码视图 = 整篇，含 `---` 头部）；
 *  · `meta` = 服务端解析出来的对象（列表/链接判定要的那些字段，含 title/domain/tags）；
 *  · 属性表从 `raw` 现解（判据在 lib/kb-frontmatter.ts，与服务端落盘同一份），键序就是文件里的序。
 */
export interface KbDetailState {
  name: string
  title: string
  body: string
  raw: string
  /** file = 真从盘上读的那份；reserialized = 旧后端没带 raw / 盘上读不到，按内存属性重排的一份 */
  rawSource: 'file' | 'reserialized'
  /** 盘上那份文字的指纹；保存时带回去问一句「还是这一版吗」。
   *  没有 = 盘上那份读不到（reserialized）或旧后端没带这一格 —— 那时这一次保存没有起点可比，
   *  服务端也就不会拦（它只拦「带了凭据而凭据对不上」）。所以这格是可选的，不是 null 冒充有。 */
  rawSha?: string | null
  /** 这一篇住在库根内的哪个目录（'' = 就在库根）。2026-10-10：库里现存 18 组**跨目录同名档**，
   *  而文档身份 = 文件名 ⇒ 保存时不带这句"我要写的到底是哪一篇"，服务端只能按名字命中第一篇，
   *  于是会把另一篇的盘上原文改掉。GET 的响应里本来就带 folder，存下来再回传给 PUT。
   *  可选：旧后端没给这一格时不发明一个（宁可不带、让服务端的"同名多篇 ⇒ 拒绝并点名"去兜）。 */
  folder?: string
  meta: Record<string, unknown>
}
const detail = pin(detailS)
const detailLoading = ref(false)
const editing = ref(false)
/** 编辑态 = 整篇源码（含头部）。保存发的是这份原文，不再是「标题 + 正文 + 两个属性框」四件套 */
const draftRaw = ref('')
/**
 * 服务端拒下来的「这篇在盘上被别人改过了」（409）。不是 error 那条红字：
 * 那不是一次失败，而是一个**必须有人选的岔口** —— 覆盖 = 洗掉 Obsidian 那一次的改动，
 * 读回 = 放弃自己这点草稿。所以草稿一个字都不动，两份文字都摆在界面上。
 */
const conflict = ref<{ message: string; diskRaw: string; diskSha: string | null } | null>(null)
const saving = ref(false)

/** GET 回来的对象里，这几个不是「文档属性」：一个是正文、一个是路径给的、三个是传输位 */
const NON_PROP_KEYS = ['body', 'filename', 'raw', 'raw_source', 'raw_sha']

/**
 * 把服务端回的对象拼成 KbDetailState。
 * 旧后端（没带 raw 的那台）也要能编辑 ⇒ 这里按内存属性重排一份头部并**如实标 reserialized**：
 * 界面会写明「这份头部是按当前属性重排的，不是盘上那份」，而不是假装看到的就是原文。
 */
function toDetail(name: string, d: Record<string, unknown>): KbDetailState {
  const body = String(d.body ?? '')
  const meta: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(d)) if (!NON_PROP_KEYS.includes(k)) meta[k] = v
  const raw = typeof d.raw === 'string' && d.raw ? d.raw : ''
  const rawSource: KbDetailState['rawSource'] = raw ? (d.raw_source === 'reserialized' ? 'reserialized' : 'file') : 'reserialized'
  const block = stringifyFrontmatter(meta)
  return {
    name,
    title: String(d.title || name),
    // GET 响应里带着就存下来（PUT 要回传它来指认是哪一篇）；没给就留 undefined，不折成空串
    folder: typeof d.folder === 'string' ? d.folder : undefined,
    body,
    raw: raw || ['---', ...(block ? [block] : []), '---', '', body].join('\n'),
    rawSource,
    // 只有「真从盘上读的那份」才有指纹；reserialized 时后端给的是 null，这里也不许造一个
    rawSha: rawSource === 'file' && typeof d.raw_sha === 'string' && d.raw_sha ? d.raw_sha : null,
    meta,
  }
}

// ─── 库归属作用域（让某一位助手名下的档在 KB 板块可见/可检索/可写） ──────────
// 唯一作用域真相源：kb-doc-list / kb-reader 两板块同走本 store，切换一处全局生效。
// 2026-10-05 起（用户裁定「统一的知识库 + 标签区分是谁的」）两种 scope 读的是**同一个目录**，
// 差别只在过滤：scope=global 只要没挂归属标签的档，scope=agent + agentId 要挂了她那枚
// `agent:<id>` 标签的档（判据在 lib/kb-owner.ts 一处）。旧注释写的「读 data/agents/<id>/knowledge/」
// 已经不成立 —— 那个目录只剩迁移未跑完的残留，写侧早已不再落它。
// 清单来自 GET /api/knowledge/agents（全局库恒在，助手库只列有文档的）。
// 缺省档 2026-10-20 从 'global' 换成 'all'：这一档是**界面唯一在用的**档（scope 早已不由切换器驱动
// —— setScope 零消费者，见上面那段注释），而 'global' 只放行"没挂归属标签的"那一批 ⇒ 私有库并进来
// 打上标签后，那几篇在屏上永久看不见、也没有口能切过去，与「统一在一个地方、用标签区分归属」正相反。
// 归属看得见的那一格 = `agent:<名>` 标签本体（标签面板 + 属性表 tags 行）；列表与属性表都没有归属列。
const kbAgents = ref<KbAgent[]>([])
const kbScope = ref<KbScopeKind>('all')
const kbAgentId = ref('')

/** 当前作用域的 lib 层请求参数（agent 且 id 为空时不带 agentId，同 lib 语义） */
function scopeOpts(): { scope: KbScopeKind; agentId?: string } {
  // 默认档 = 'all'（统一库全部，2026-10-20 用户裁定「总的知识库统一在一个地方，方便管理，
  // 我们通过标签来区分内容归属」）。这一格曾经写成"不是 agent 就发 global"，
  // 于是 state 的缺省改了、请求却还发 global —— 私有库并进来打上标签的那批在屏上永久看不见。
  // 值原样传下去：'all' / 'global' / 'agent' 都是服务端认识的档，本地不替它折。
  return kbScope.value === 'agent'
    ? { scope: 'agent', agentId: kbAgentId.value || undefined }
    : { scope: kbScope.value }
}

/** 切换器当前值（select 的 v-model 形状：统一库全部 / 助手 id） */
const kbScopeId = computed(() => (kbScope.value === 'agent' ? kbAgentId.value : kbScope.value))

async function refreshAgents(): Promise<void> {
  try {
    kbAgents.value = await fetchKbAgents(cfg)
  } catch {
    kbAgents.value = [] // 清单拉取失败不阻塞文档列表；切换器回落 global 兜底
  }
}

// ─── 跨助手「只读引用」白名单（2026-09-28 接管实测新增）──────────────────────
// 语义：共享 ≠ 让渡所有权。被引用的档物理不动、owner 不变、仍归原作者写；
// 读方助手在 kb_search / kb_read 里额外看得见它，结果标 access:'shared'（read_only）。
// 唯一真相源 = data/kb-shares.json（服务端端点 /api/knowledge/shares），这里只做镜像与编辑。
const kbShares = ref<Record<string, string[]>>({})
const sharesOpen = ref(false)
const sharesBusy = ref(false)
const sharesError = ref('')

/** 当前读方（作用域切到某助手时 = 那一她；全局库视图下没有共享可配） */
const sharesReaderId = computed(() => (kbScope.value === 'agent' && kbAgentId.value ? kbAgentId.value : ''))

/** 可选库主：除自己以外的助手库（全局库人人可读，不入白名单） */
const shareCandidates = computed(() => kbAgents.value.filter((a) => a.id !== 'global' && a.id !== sharesReaderId.value))

function isSharedWithSelf(ownerId: string): boolean {
  return (kbShares.value[sharesReaderId.value] || []).includes(ownerId)
}

async function loadShares(): Promise<void> {
  sharesBusy.value = true
  sharesError.value = ''
  try {
    const r = await kbSharesGet(cfg)
    kbShares.value = r.allow || {}
  } catch (e) {
    kbShares.value = {}
    sharesError.value = e instanceof Error ? e.message : String(e)
  } finally {
    sharesBusy.value = false
  }
}

async function toggleShare(ownerId: string): Promise<void> {
  const reader = sharesReaderId.value
  if (!reader) return
  const cur = kbShares.value[reader] || []
  const next = cur.includes(ownerId) ? cur.filter((x) => x !== ownerId) : [...cur, ownerId]
  sharesBusy.value = true
  sharesError.value = ''
  try {
    const r = await kbSharesPut(cfg, { readerId: reader, allow: next })
    if (r.ok === false) throw new Error(r.error || '保存失败')
    // 以服务端返回为准（它会过滤未知 id 并回报 ignored）——不回写乐观值，避免界面与盘上不一致
    // r.allow 是「readerId -> 允许列表」整张表，这里只取当前 reader 的那一条
    kbShares.value = { ...kbShares.value, [reader]: (r.allow && r.allow[reader]) || [] }
  } catch (e) {
    sharesError.value = e instanceof Error ? e.message : String(e)
  } finally {
    sharesBusy.value = false
  }
}

/** 切换库归属：清检索/筛选/选中文档后整列表重载（跨库 activeName 必然失效） */
async function setKbScope(id: string): Promise<void> {
  if (id === kbScopeId.value) return
  if (id === 'all' || id === 'global') {
    kbScope.value = id
    kbAgentId.value = ''
  } else {
    kbScope.value = 'agent'
    kbAgentId.value = id
  }
  query.value = ''
  hits.value = []
  tagFilter.value = ''
  activeName.value = ''
  activeFolder.value = ''
  activeAsset.value = ''
  activeAssetFolder.value = ''
  detail.value = null
  editing.value = false
  sharesOpen.value = false
  await load()
}

/* ─── 文件夹：这一屏在**哪个文件夹**里（用户 2026-10-08 裁定：切换器只留一级）────────
 * 知识库与任务规划链现在是**同一块板**（文件列表 / 文档阅读），不是两块板各读各的、也不是
 * 任务域迁就知识库的一套视图。所以「在哪个文件夹」被提成一级状态：`loadFolder` / `selectIn` /
 * `peekDoc` / `runSearchIn` 各自按**片**取数据，**别处没有第二处分叉** —— 板里的代码不认识
 * "任务书"，它只认识 KbFile（两域列举口交回同一份形状，见 `listTaskDocs`）。
 * 那一枚状态本体与每片的分片（filesS / queryS / …）在文件顶上，`viewOf(片)` 是"一块板按自己
 * 那颗节点的参数渲染"的入口（）。 */

/**
 * 任务规划链那一档：**文件结构**在这一档不动（改名 / 删除 / 新建 / 挪层），正文与属性可以改。
 *
 * 两件事分开说清，别再合成一句「只读」：
 *  · **正文写得动**。写口还是那一条 —— `/api/tasks/doc/edit`（带 `confirm:true`，整篇原文另带
 *    `raw` + `base_sha`）。判据在 `mock/task-store.ts` 的 writeTaskDoc 一处，与知识库那条 PUT
 *    同形状（起点指纹、冲突 409、人工确认才覆盖）。之所以必须在这里也写得动：用户 2026-10-10
 *    第 7 条「任务详情已经被文档阅读所替代」—— 替代要成立，那一屏就得能读**也能改**。
 *  · **文件名动不了**。卡号就是文件名（§7「身份 = 文件名」），改名等于换一张卡：要重写整本账、
 *    重写全库引用，那一口的落点在任务域（`/api/tasks/board/edit`），不在这块板里。
 *    删除与新建同理（建一张卡 = 在账上增一行，不是一个空文件）。
 * 阅读器据此把改名 / 删除 / 新建那几颗钮收起来，store 这里再守一道。 */
const kbReadOnly = computed(() => readOnlyOf(curLane()))
const TASKS_READONLY_WHY = '任务规划链这一档：正文与属性能改（写口 = /api/tasks/doc/edit），但改名 / 删除 / 新建不在这里 —— 卡号就是文件名，那一格动的是整本账，走任务域那一条口'
/** 这一片能不能写：任务那一档与**外部库**那一档都算不能，而两句原因必须分开说 ——
 *  把「这个库是挂进来读的」讲成「任务规划链不在这里改」就是界面在编理由。
 *  判据放在这一处（而不是每块板各判一遍）：所有既有的 `if (kbReadOnly.value)` 写点
 *  自动覆盖外部库，一个按钮都不会漏成"点了往主库里写"。 */
const readOnlyOf = (lane: string): boolean => laneFolder(lane) === 'tasks' || vaultReadOnlyOf(laneVault(lane))
const readonlyWhyOf = (lane: string): string =>
  (vaultReadOnlyOf(laneVault(lane)) ? VAULT_READONLY_WHY : (laneFolder(lane) === 'tasks' ? TASKS_READONLY_WHY : ''))

/**
 * 每颗阅读器**自己开过的那一篇**（键 = 那颗节点的 id，dock 那种没有节点的用 `'__dock__'`）。
 * 用户 2026-10-16 第 9 条：「包括其他节点如果独立打开，也不会影响到各自别的节点里面的参数」，
 * 而他原话里"参数被绑定"这件事，实测剩下的那一半就在阅读器：`activeName`/`detail` 是一枚
 * 全局游标（清单那侧早就按节点分了）。
 * 这一格是**记忆**，不是第二份读数：谁被点到（`focusReader`）就把它记过的那一篇交还给那一条
 * 唯一的 `select` 口去打开 —— 不另开第二条取字路径（两块板各 fetch 一遍 = 迟早两份 detail）。
 * ⚠ 还做不到"两块阅读器同屏各显示一篇"（那要 `detail` 也按节点分，另开一笔）；
 * 现在保证的是：**切回一颗阅读器时它拿回自己那一篇**，而不是停在别人最后点过的那一篇。
 */
const readerDocS = ref<Record<string, { name: string; folder: string }>>({})
const activeReader = ref('')
function focusReader(key: string): void { activeReader.value = String(key ?? '') }
function rememberReaderDoc(key: string, name: string, folder: string): void {
  const k = String(key ?? '')
  if (!k || !name) return
  const cur = readerDocS.value[k]
  if (cur && cur.name === name && (cur.folder ?? '') === (folder ?? '')) return
  readerDocS.value[k] = { name, folder: folder ?? '' }
}
function readerDocOf(key: string): { name: string; folder: string } | null {
  return readerDocS.value[String(key ?? '')] ?? null
}
/** 把「此刻这一条 lane」挪过去（阅读器跟着它）。lane = 一片 + 一枚仓库，
 *  所以两块板各挂各的库时，谁认领谁那一格，不再互相把对方的清单洗掉（用户 2026-10-16 第 1 条）。
 *  以前这条叫"切文件夹"并**清掉另一片**的所有状态 —— 那是把「知识库这边正读着的那篇」当成
 *  "必然失效"；现在每条 lane 各留一份选中与检索，切回来还是原来那一屏。 */
async function claim(lane: string): Promise<void> {
  ensureLane(lane)
  // ⚠ **无条件推**（不放在 `lane !== curLane()` 里面）：lane 没换而客户端那一格被别的路径
  // 改过的窗口真存在（`refreshVaultRows` 的回包、上一块板的认领）⇒ 只换 lane 才推，等于
  // 「同一块板上第二次写还是写到上一枚库去」。这一句幂等，多叫一次没有副作用。
  pushVaultFlagToClient(laneVault(lane))
  if (lane !== curLane()) {
    kbFolder.value = laneFolder(lane)
    curVault.value = laneVault(lane)
    // 换 lane = 换一本书：草稿不许跟着走（那是"甲库的草稿落到乙库那一篇上"的形状）
    editing.value = false
  }
  if (!loadedS.value[lane]) await loadFolder(lane)
}
/** 老名字留着（外部与锁都在用）：语义 = 切到那一屏的文件夹，现在不再洗另一片的读数 */
async function setKbFolder(next: KbFolder): Promise<void> { await claim(next) }

/* ─── 摆成"某一片"的三件读法：工厂收一个**取片子的读法**，而不是收一个值 ──────────
 * 「此刻那一片」（老 API：`list` / `shownList` / `tagIndex`）与「某固定一片」
 * （新 API：`viewOf('tasks')`）必须是**同一份判据**出来的两份读数 —— 抄第二份 merge/filter
 * 就是两份摆法，早晚一边按域筛、一边不按。取读法而不是取值：computed 里要的是依赖追踪。 */
function listOf(of: () => string): ComputedRef<KbFile[]> {
  return computed<KbFile[]>(() => {
    const f = of()
    const rows = filesS.value[f]
    const q = queryS.value[f]
    const hit = hitsS.value[f]
    if (!q.trim() || searchFailedS.value[f]) return rows
    // 身份 = **名字 + 目录**（与本仓那五条口子同一条判据）。旧形状是 `new Map(rows.map(x => [x.name, x]))` ——
    // 只按名字建索引 ⇒ 跨目录同名那两篇折成一行（后写进去的那一篇赢），于是检索后的清单上
    // 两条看着一样、点的其实是同一篇，而住在库根那一篇**在检索结果里根本开不到**
    // （2026-10-16 离盘实测：那两行点下去请求的都是 `folder=brain-docs`）。
    const keyOf = new Map<string, KbFile>()
    const uniq = new Map<string, KbFile | null>()   // null = 这名字在库里有好几篇，按名字认不出是谁
    for (const x of rows) {
      keyOf.set(`${x.name}\u0000${rowDir(x)}`, x)
      uniq.set(x.name, uniq.has(x.name) ? null : x)
    }
    return hit.map((h) => {
      const exact = typeof h.folder === 'string' ? keyOf.get(`${h.filename}\u0000${h.folder}`) : undefined
      if (exact) return exact
      const alone = uniq.get(h.filename)
      if (alone) return alone
      // 认不出又是同名多篇 ⇒ **不拿任意一篇冒充**（那就是点 A 开 B），摆命中自己那一行：
      // 名字与标题取自命中，目录只在命中真的说了的时候才写（旧后端的命中没这一格 ⇒ 留空指库根，
      // 与"没指认"分开，行为与服务端 `pickKbDocByFolder` 同一条口径）。
      return {
        name: h.filename, title: h.title, domain: h.domain, tags: [], aliases: [],
        ...(typeof h.folder === 'string' ? { folder: h.folder } : {}),
      } as KbFile
    })
  })
}

/** Obsidian 第二批（标签 / 双链 / 反链）—— 语法真相源在 lib/kb-links.ts */
const tagFilter = pin(tagFilterS)

/** 全库标签索引：frontmatter 属性标签 ∪ 服务端派生的正文内联标签；计数按「有几篇」 */
function tagIndexOf(of: () => string): ComputedRef<Array<{ tag: string; key: string; count: number }>> {
  return computed<Array<{ tag: string; key: string; count: number }>>(() => {
    const byKey = new Map<string, { tag: string; key: string; count: number }>()
    for (const doc of filesS.value[of()]) {
      const inThisDoc = new Set<string>()
      for (const raw of [...(doc.tags || []), ...(doc.inlineTags || [])]) {
        const tag = normalizeTag(raw)
        const key = tagKeyOf(tag)
        if (!key || inThisDoc.has(key)) continue
        inThisDoc.add(key)
        const got = byKey.get(key)
        if (got) got.count++
        else byKey.set(key, { tag, key, count: 1 })
      }
    }
    return [...byKey.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
  })
}

/** 展示列表再过一道标签筛（Obsidian 语义：点标签 = 一份筛过的清单） */
function shownListOf(of: () => string): ComputedRef<KbFile[]> {
  const rows = listOf(of)
  return computed<KbFile[]>(() => {
    const f = of()
    const tf = tagFilterS.value[f]
    if (!tf) return rows.value
    return rows.value.filter((x) => [...(x.tags || []), ...(x.inlineTags || [])]
      .some((t) => tagKeyOf(t) === tf))
  })
}

/** 展示列表：有检索时 = 命中合并进本地地图（与旧组件 computed 逐字等价） */
const list = listOf(curLane)
const tagIndex = tagIndexOf(curLane)
const shownList = shownListOf(curLane)

/** 同一个标签再点一次 = 取消筛选（筛的是**此刻那一条 lane**） */
function setTagFilter(tag: string, lane: string = curLane()): void {
  const key = tagKeyOf(tag)
  tagFilterS.value[lane] = tagFilterS.value[lane] === key ? '' : key
}

/* ─── 一块板一份"读法"：清单那块板从此按**自己那颗节点的参数**渲染，不看别人脸色 ─────
 * 用户 2026-10-09：「文件列表在任务规划链里面也放了，但上面那个切换下拉是共享一套数据，
 * 打开任务链那边显示的也是知识库」—— 病根就是这一份状态全局一枚。数据按片分完之后，
 * 渲染还必须有地方**指定要哪一片**，否则两块板都跟着"最后动手的那一块"走，等于没分。
 * 这一份 view 就是那个入口：`viewOf('tasks')` 交回的读数永远属于任务规划链那一片。
 * 每片一份、建一次（`views` 那格缓存）—— 每次渲染现造 computed 会漏，也会把依赖追踪打散。 */
export interface KbFolderView {
  folder: KbFolder
  files: ComputedRef<KbFile[]>
  list: ComputedRef<KbFile[]>
  shownList: ComputedRef<KbFile[]>
  tagIndex: ComputedRef<Array<{ tag: string; key: string; count: number }>>
  query: WritableComputedRef<string>
  tagFilter: WritableComputedRef<string>
  activeName: ComputedRef<string>
  /** 选中那一篇此刻所住的目录（'' = 库根）。同名档靠它认人，见 `selectIn` 那段注释 */
  activeFolder: ComputedRef<string>
  loaded: ComputedRef<boolean>
  /** 库内真目录（含空夹）。任务书那一档恒空 —— 它没有目录概念，别拿空数组冒充"读失败" */
  folders: ComputedRef<string[]>
  /** 这一片的图片附件（与 `files` 并列，不在里面）。任务书那一档恒空：那一片没有附件概念 */
  assets: ComputedRef<KbAssetRow[]>
  /** 非文档也非四型媒体的那些行（srt/json/py/zip…）。与 `assets` 并列、同样不在 `files` 里 */
  others: ComputedRef<KbOtherRow[]>
  readOnly: ComputedRef<boolean>
  /** 动手之前先认领：把"此刻那一片"挪到自己这边（阅读器跟着它），没读过就顺手读一次 */
  claim(): Promise<void>
  /** 重读**自己这一片**（不是"此刻那一片"：两块板各摆各的时，那颗刷新钮只该刷自己这份） */
  reload(): Promise<void>
  search(): Promise<void>
  select(name: string, folder?: string): Promise<void>
  setTag(tag: string): void
  /** 「这一库只列了一部分」——本 lane 的读数，见 `mkView` 里那一句 */
  truncated: ComputedRef<{ truncated: boolean; cap: number }>
  /** 这一份读数属于哪条 lane（一片 + 一枚仓库）。老代码只认 `folder`，
   *  加这一格是为了让板与锁都能说清"我读的是哪一格"，而不是靠"此刻那一片"猜。 */
  lane: string
}
const writableOf = <T,>(lane: string, s: { value: Shard<T> }) =>
  computed<T>({ get: () => s.value[lane], set: (v: T) => { s.value[lane] = v } })
/** 一条 lane 的一份读数。以前收的是"哪一片"，现在收的是"哪一片 + 哪一枚库"——
 *  两件事一起才能把"两张画布各挂各的库"分开摆（用户 2026-10-16 第 1 条）。 */
function mkView(lane: string): KbFolderView {
  const f = laneFolder(lane)
  const of = (): string => lane
  ensureLane(lane)
  return {
    folder: f,
    lane,
    files: computed(() => filesS.value[lane]),
    list: listOf(of),
    shownList: shownListOf(of),
    tagIndex: tagIndexOf(of),
    query: writableOf(lane, queryS),
    tagFilter: writableOf(lane, tagFilterS),
    activeName: computed(() => activeS.value[lane]),
    activeFolder: computed(() => activeFolderS.value[lane]),
    loaded: computed(() => loadedS.value[lane]),
    folders: computed(() => foldersS.value[lane]),
    assets: computed(() => assetsS.value[lane]),
    others: computed(() => othersS.value[lane]),
    /** 「这一库只列了一部分」跟着**这条 lane**走：两块板各挂一枚库时，甲库撞了扫描上限
     *  不许把乙库那一屏也标成"截断了"（那句红字说的是"我少看了几篇"，得说对是哪一库）。 */
    truncated: computed(() => ({ truncated: listCapS.value[lane] > 0, cap: listCapS.value[lane] })),
    readOnly: computed(() => readOnlyOf(lane)),
    claim: () => claim(lane),
    reload: () => loadFolder(lane),
    search: () => runSearchIn(lane),
    select: (name: string, folder?: string) => selectIn(lane, name, folder),
    setTag: (tag: string) => setTagFilter(tag, lane),
  }
}
const views: Record<string, KbFolderView> = {}
/** 缺省（不传 `vault`）= 此刻全局那枚库 ⇒ 键退成 `'kb'` / `'tasks'`，与改造前逐字同一格 */
export function viewOf(f: KbFolder, vault?: string): KbFolderView {
  const lane = laneKey(f, vault ?? activeVaultId.value)
  if (!views[lane]) views[lane] = mkView(lane)
  return views[lane] as KbFolderView
}

const kbIndex = computed(() => buildKbIndex(files.value))
/** 渲染环境：传给它 #标签 / [[双链]] 才变可点锚（聊天侧不传 = 一字不变） */
/** 渲染期交给渲染器的那两件事：`[[目标]]` 解析 + 库内图片取字节的 URL（参照物把库内的图直接摆出来，
 *  我们此前只认外链 ⇒ 从 Obsidian 带过来的文档里全是占位字。附件口带 `?token=`，`<img>` 带不上请求头）。 */
const mdEnv = computed(() => ({
  kb: {
    resolve: (target: string) => resolveKbTarget(target, kbIndex.value),
    assetUrl: (ref: string) => kbAssetUrl(cfg, ref, activeFolder.value),
  },
}))

/**
 * 这一屏「看得见的到底是哪份字」的**唯一答案**（P2/P3）。
 *
 * 阅读态以前永远渲染盘上那份（`detail.body` / `detail.raw`）。表格格子与属性值能就地改之后
 * 那就不再成立：改完草稿而屏幕还画旧字，用户读到的是「我点了一下而什么都没发生」，
 * 而那一下其实已经进了草稿 —— 与 §1.6 数过的「改了而界面上看不出来」同罪。
 * 所以正文、内联标签、大纲、属性表、写回用的坐标系全都跟着这一格走；两处各判一次就会出现
 * 「正文已经是新值而属性表还是旧值」这种自相矛盾的屏（本仓反复数的「两份读法」的界面版）。
 *
 * 没有 raw 的那一种（后端只给了正文字段）刻意**退回 detail.body** 而不是当成空文档 ——
 * 拿"我没拿到"写成"这篇是空的"是本仓反复数的那类假话。
 */
const shownDoc = computed(() => {
  const raw = editing.value ? draftRaw.value : (detail.value?.raw ?? '')
  const sp = splitFrontmatter(raw)
  return {
    raw,
    body: raw ? sp.body : (detail.value?.body ?? ''),
    /** 表格 / 属性写回的坐标系起点：正文从整篇第几行开始（自己数 `---` 就是第二份判据） */
    bodyStartLine: sp.bodyStartLine,
    headEndLine: sp.headEndLine,
    hasHead: raw ? sp.hadFrontmatter : false,
    /** 那一块 `---` 起了头却找不到收尾行：整篇已退回当正文，屏上必须说得出"属性表为什么是空的" */
    unclosed: raw ? sp.unclosed : false,
    props: raw ? propsOf(raw) : [],
  }
})

/** 当前文档的内联标签本地算 —— 不依赖服务端派生字段（老后端也能显示本篇标签） */
const activeInlineTags = computed<string[]>(() => extractInlineTags(shownDoc.value.body))

/**
 * 阅读态顶部那张属性表（Obsidian「笔记属性」的形状）：**从这一屏此刻那份字现解**，
 * 不读服务端那份 meta —— 表里写的必须是「这篇文件头部写了什么」，而服务端 meta 会多出
 * 它自己派生的键（related 由 rebuildKbLinks 现算、owner 由所在目录覆盖），摆在属性表里
 * 就是替用户的文件宣布几个它并没有的行。键序 = 文件里的顺序。
 */
const docProps = computed<Array<{ key: string; value: unknown }>>(() => shownDoc.value.props)

/** 头部块在不在（区分「有块但块里没写属性」与「整篇就没有 ---」两种空，它们的下一步动作相反） */
const docHasFrontmatter = computed(() => shownDoc.value.hasHead)

/** 大纲（右侧栏那一格）：判据在 lib/kb-outline.ts 一处，正文不含头部 ⇒ 那两条 --- 不会被当成一节 */
const outline = computed<KbOutlineItem[]>(() => outlineOf(shownDoc.value.body))

/**
 * 全库属性用量（Obsidian 右侧「全部属性」后面那个数：aliases 326 这种）。
 * 数的是**有几篇档的头部写了这个键**，服务端逐篇给 propKeys（值不在清单里，省一次全库拉正文）。
 * 归属键（owner/filename）不列：那是盘上目录给的，不是人往文件里写的属性。
 */
const propUsage = computed<Array<{ key: string; count: number }>>(() => {
  const byKey = new Map<string, number>()
  for (const f of files.value) {
    for (const k of f.propKeys || []) {
      if (!k || NON_PROP_KEYS.includes(k) || k === 'owner') continue
      byKey.set(k, (byKey.get(k) || 0) + 1)
    }
  }
  return [...byKey.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
})

/** 反链：谁在正文里 [[引用]] 了我。口径住在 lib/kb-links 的 buildBacklinkIndex 一处（）——
 *  服务端跑 Base 查询时也要同一份数，两处各写一遍「resolveKbTarget + filter」就会漂移：
 *  一处认别名、一处不认，那么同一个「谁指着我」在两块板上给两个答案，而没有任何一处会说它错。
 *  输出仍按 files 的顺序（不是索引的插入序）—— 面板的读数顺序是既有的，不因换了实现而变。 */
const backlinks = computed<KbFile[]>(() => {
  const self = activeName.value
  if (!self) return []
  const names = new Set(buildBacklinkIndex(
    files.value.map((f) => ({ name: f.name, title: f.title, aliases: f.aliases, links: f.links })),
  ).get(self) || [])
  return files.value.filter((f) => f.name !== self && names.has(f.name))
})

/**
 * 点正文里的 [[链接]]：解析得到才跳转。断链走的是阅读器点击委托里的「创建那篇」那条路
 * （data-kb-missing），不在这个函数里。解析不到（索引刚变、目标被删）返回 false，
 * 由调用方说一句人话 —— 静默 false 就是「按了没反应」那一类。
 *
 * 第二参 section = `[[文档#小节]]` 里那一节：这里只**记一次待跳转**（wantedJump），
 * 不在这里滚 —— 文档内容还是上一篇的 DOM，滚了会滚到错的那一节（旧 DOM 里恰好有同名
 * 标题时，那是一次"看起来跳对了其实跳错篇"的事故）。所以调用方按返回值决定什么时候取：
 *   'same' = 打开的就是当前这篇 → 内容不会重渲染，点击处自己 nextTick 取一次；
 *   'open' = 换了一篇 → 正文渲染完由阅读器的 watch 取；
 *   'missing' = 解析不到，notice 里已经说了为什么（不静默）。
 * 取走即清（一次性的：留着就变成「每次切文档都往那一节跳」，而用户已经在看别处了）。
 */
const wantedJump = ref<{ doc: string; section: string }>({ doc: '', section: '' })
function openKbTarget(raw: string, section = ''): 'open' | 'same' | 'missing' {
  const hit = resolveKbTarget(raw, kbIndex.value)
  if (!hit) {
    // 说得出为什么点不动，比「按了没反应」诚实。走到这一支的形状是：渲染那一次解析得到、
    // 点击这一次解析不到（对家刚被改名/删掉，而正文还没重渲染）—— 断链本身不会来这里，
    // 渲染器给断链打了 data-kb-missing，阅读器那条分支走的是「点击创建那篇」。
    notice.value = `这一条跳不过去：库里现在没有「${parseWikiTarget(raw).target || String(raw || '').trim()}」这篇文档（刚被改名或删除？）`
    return 'missing'
  }
  const sec = String(section || '').trim()
  wantedJump.value = { doc: sec ? hit.name : '', section: sec }
  const same = hit.name === activeName.value
  void select(hit.name)
  return same ? 'same' : 'open'
}

/** 当前挂着的那一次待跳转（不清）：阅读器拿它比对「现在这篇是不是它要跳的那篇」 */
function peekWantedJump(): { doc: string; section: string } {
  return wantedJump.value
}

/** 取走并清掉那一个待跳转小节（跳转成功后由阅读器调） */
function clearWantedJump(): void {
  wantedJump.value = { doc: '', section: '' }
}

/**
 * 「跳某一节」的请求计数。每请求一次涨一格，阅读器 watch 它。
 *
 * 为什么需要这第二格：跨文档的跳转由「渲染完之后取一次」处理（见上面 wantedJump 那条注释 ——
 * 内容还是上一篇的 DOM 时滚会滚错节），而**同一篇文档内**的跳转永远不会触发重渲染，
 * 那条路上没人会来取。大纲现在是一块独立的板（它滚不到阅读器的 DOM），
 * 于是"点了大纲而正文不动"必须有这一格才说得出为什么。
 */
const jumpTick = ref(0)

/**
 * 请求滚到某一节（大纲那一条，或任何"跳到这篇的第 N 节"的入口）。
 * 目标不是当前挂着的那篇 ⇒ 先开那篇并把小节记进待跳转（渲染完由阅读器取），
 * 同一篇 ⇒ 只涨一格通知它。返回 false 只有一种情况：**没有可跳转的落点**
 * （既没给文档名、当前也没打开任何一篇）—— 调用方据此说一句人话，不静默。
 */
function requestHeadingJump(section: string, doc?: string): boolean {
  const want = String(section || '').trim()
  if (!want) return false
  const target = String(doc || activeName.value || '')
  if (!target) return false
  if (target !== activeName.value) {
    if (openKbTarget(target, want) === 'missing') return false
    return true
  }
  wantedJump.value = { doc: target, section: want }
  jumpTick.value += 1
  return true
}

// ─── 图片显示宽度（Obsidian 式拖拽缩放的显示层记忆） ─────────────────────────
// `${docName}::${src}` → px。纯显示层会话内存态，**不回写原文**（用户 2026-09-28
// 明令：拖动不影响原文内容）；切文档/保存重渲染后由阅读器把宽度贴回 img。
const imgWidths = ref<Record<string, number>>({})

function imgWidthOf(doc: string, src: string): number | null {
  const w = imgWidths.value[`${doc}::${src}`]
  return typeof w === 'number' && w > 0 ? w : null
}

function setImgWidth(doc: string, src: string, w: number): void {
  if (!(w > 0)) return
  imgWidths.value = { ...imgWidths.value, [`${doc}::${src}`]: Math.round(w) }
}

// ─── 逐文档的阅读滚动位置（**会话层**） ───────────────────────────────────────
// durable 那一层住这颗节点的参数 `docScroll`（随图走）。但两种情形它够不着：
// ① dock 里那种**没有节点**的独立实例，② 板被重建的那一瞬（换页 / 宿主 keyed 重挂）。
// 真浏览器量到的正是这两档叠在一起的表现：切走再切回，位置停在顶上（2026-10-15 复量）。
// 上限与淘汰只由写侧算（`kb-reader/Board.vue` 的 flushPaneScroll 一处），这里不数第二遍。
const docScrolls = ref<Record<string, number>>({})

/** 会话这一份 + 节点参数那一份，**节点那份赢**（那是随图走的 durable 值；两条来源要有一条固定的优先级） */
function docScrollMapWith(nodeLayer: Record<string, number> | null): Record<string, number> {
  return { ...docScrolls.value, ...(nodeLayer ?? {}) }
}

function setDocScrolls(map: Record<string, number>): void {
  docScrolls.value = { ...map }
}

// ─── 「哪块板此刻在屏上」的登记（本应用没有路由：板被人拖到画布上才存在） ─────
// 两块板各挂一个计数（阅读器 / 侧栏）：一方要按到自己这一屏改不到的东西时（侧栏跳正文、
// 清单右键改名），得先知道落点那一屏有没有那块板 —— 没有这一格就只能猜，猜错的表现是
// 摆一颗按下去什么都不会发生的假钮，用户读成「这功能坏了」（实拍过：那类）。
//
// 工厂只写一处，两处读数共用它（同一个语义不该有两份实现）：
//  · release **幂等**且**不掉负数** —— 热更新会重放 setup，同一块板登记两次而只归还一次时，
//    计数就再也归不了零，「没落点」那句实话从此不再触发（一个失效判据被写成永真）。
function boardCounter(): { n: Ref<number>; note: () => () => void } {
  const n = ref(0)
  function note(): () => void {
    n.value += 1
    let done = false
    return () => {
      if (done) return
      done = true
      n.value = Math.max(0, n.value - 1)
    }
  }
  return { n, note }
}

/** 挂着的「文档阅读」板块数（清单右键改名/编辑、基础视图打开都靠它判落点） */
const { n: readerBoards, note: noteReaderBoard } = boardCounter()
/** 挂着的「侧栏」板块数（阅读器靠它说清大纲那一栏去哪了） */
const { n: sidePanels, note: noteSidePanel } = boardCounter()

/**
 * 「库的内容变了，图谱该重取了」的通知格 —— 与 jumpTick 同一手法（一格计数，板子 watch 它）。
 *
 * 为什么必须有它而不是让图谱自己定时拉：Obsidian 的图之所以"不用每次刷新"，是因为它挂在
 * 元数据缓存的变更事件上；我们等价的那一格就是这里 —— 所有会改到库的写路径（保存 / 新建 /
 * 断链创建 / 改名 / 删除 / 导入）**都已经** `await load()`，所以在 load() 成功那一支涨一格
 * 就是"一处覆盖全部写点"。反过来若在界面上到处补 `bumpGraph()`，漏一处就是一个新的
 * 「改了而图谱不知道」；而定时轮询会把 96 篇的整库图反复重算一遍（用户那句"特别卡"的一半来源）。
 *
 * 只在**取成功**时涨：清单没读到就通知图谱去重取，等于把一次网络失败放大成两块板同时空转。
 */
const graphTick = ref(0)

/** 这一条 lane 发请求时那份连接配置：内置两片原样交回（一字不改），
 *  挂了外部库的那条把库位与它的只读位**随请求带走**（判据在 lib/knowledge.ts，
 *  一次请求自带库位 ⇒ 两只板并发各挂各的库也不会互踩）。 */
function cfgFor(lane: string): typeof cfg {
  const vault = laneVault(lane)
  if (vault === KB_VAULT_ID) return cfg
  const known = vaultRows.value.find((v) => v.id === vault)
  return { ...cfg, kbVaultId: vault, kbVaultReadonly: known ? known.readonly : true }
}

/** 读**某一条 lane** 的清单（lane 是参数而不是"此刻那一片"：两块板各摆各的时，谁也不能把谁洗掉）。
 *  `quiet` = 后台刷另一条 lane（盘上监听叫起来那一种）：不动 `loading`/`error`，也不自动选第一篇 ——
 *  那两件事都会把**当前那一屏**弄脏（转圈转在别人板上；而 `selectIn` 会把游标连 `kbFolder`/`curVault`
 *  一起挪去另一枚库 = "我在这一边打字，另一块板把整屏换走了"）。 */
async function loadFolder(lane: string, quiet = false) {
  const f = laneFolder(lane)
  ensureLane(lane)
  if (!quiet) loading.value = true
  if (!quiet) error.value = ''
  void refreshAgents()
  void loadShares()
  try {
    // 同一块板两个数据源：任务规划链那一片读任务书（形状与知识库同一份 KbFile）
    // ⚠ `markRaw`：这一份清单在 4256 篇那一档会被 Vue **深代理**成 4256 个 Proxy ——
    // 真界面 profile 里 `patchDOMProp` 440ms + 响应式 `get` 304ms 就是这笔账（"多文件卡顿"的一半）。
    // 参照物那边行是普通对象 + `virtualize()`（obsidian.asar 的 explorer 那一处），没有代理层。
    // 这里只挡"内容被代理"，不改"赋值触发"：`filesS.value[f] = …` 这一格本身还在响应式里，
    // 所以 `pin()` 那二十几处写点一个字都不用改（改成 shallowRef 才会漏触发）。
    if (f === 'tasks') {
      listCapS.value.tasks = 0
      filesS.value.tasks = markRaw(await taskDocsList(cfg))
    } else {
      // 清单与「是不是只列了一部分」来自**同一次请求**（分两趟问就会读到两份不一致的盘）
      const files = await kbList(cfgFor(lane), scopeOpts())
      const cut = kbLastListTrunc()
      listCapS.value[lane] = cut.truncated ? cut.cap : 0
      filesS.value[lane] = markRaw(files)
      // 同一次请求的另一份读数（不分两趟 ⇒ 不会出现"文档是新的、附件是旧的"那种半张盘）
      assetsS.value[lane] = markRaw(kbLastListAssets())
      othersS.value[lane] = markRaw(kbLastListOthers())
    }
    // 库内真目录是**辅助读数**：它读失败绝不许把刚读到的清单一起抹空。
    // 实测（2026-10-10，断链那条用例）：这一格与清单同在一个 try 里，于是一份没桩到
    // `kbFolders` 的替身就让整次读取走进 catch ⇒ 屏上从「有两篇」变成「这一库没东西」——
    // 正是本文件反复点名不许出现的那句假话。清单是真读到的就照实留着，目录退化成"没列出来"，
    // 并把原因写进 error 让板上那行红字说清楚（不静默当空目录，那是在编"这库没夹"）。
    try {
      foldersS.value[lane] = f === 'tasks' ? [] : await fetchKbFolders(cfgFor(lane))
    } catch (e) {
      foldersS.value[lane] = []
      if (!quiet) error.value = `目录清单没读到：${e instanceof Error ? e.message : String(e)}`
    }
    loadedS.value[lane] = true
    graphTick.value += 1
    // 库有任何变动 ⇒ 悬停预览那一片的缓存一律作废：挂着旧字冒充"这一篇现在的内容"是假话
    clearPeek(lane)
    // 这一片自己选中的那篇不在清单里了（被改名 / 删除）⇒ 清选，别挂着别处的文档名
    if (activeS.value[lane] && !filesS.value[lane].some((x) => x.name === activeS.value[lane])) {
      activeS.value[lane] = ''
      activeFolderS.value[lane] = ''
      detailS.value[lane] = null
    }
    if (!quiet && !activeS.value[lane] && filesS.value[lane].length) {
      const first = filesS.value[lane][0]
      await selectIn(lane, first.name, String(first.folder ?? ''))
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
    filesS.value[lane] = []
    // 读失败**不算读过**：下一次摆出来还要去拿 —— 把一次网络失败冻成"这一库没东西"是假话
    loadedS.value[lane] = false
  } finally {
    loading.value = false
  }
}

/**
 * 建一个库内目录（盘上真目录，服务端撞名是**幂等回同一个**，不覆盖也不改人名）。
 * 写完立刻重读知识库那一片 —— 目录只存在于这一档，任务书那一档没有目录概念，不去动它。
 * 交回服务端的原话给界面：建出来的到底是哪个名字，只有服务端知道。
 */
export async function createKbFolder(name: string): Promise<ApiResult> {
  const r = await createFolderApi(cfg, name) as ApiResult
  if ((r as { ok?: boolean }).ok) await loadFolder('kb')
  return r
}

/**
 * 把若干篇**移到库内另一个真目录**（只换目录不换文件名 ⇒ `[[双链]]` 不动，身份仍是文件名）。
 * 逐条结果原样交回界面："8 成 2 败"只报一句"完成"就是拿成功盖住失败。
 */
export async function moveKbDocsTo(moves: Array<{ name: string, folder: string, from?: string }>): Promise<ApiResult> {
  const r = await moveDocsApi(cfg, moves) as ApiResult
  if ((r as { ok?: boolean }).ok) await loadFolder('kb')
  return r
}

/**
 * 复制若干篇到某个真目录（与移动同一条形状：逐条结果原样交回、成功后**重读那一片**）。
 * 重读这一条不是讲究：盘上多了一而清单还画着旧的，用户读到的就是"复制了没生效"。
 */
export async function copyKbDocsTo(copies: Array<{ name: string, folder: string, from?: string }>): Promise<ApiResult> {
  const r = await copyDocsApi(cfg, copies) as ApiResult
  if ((r as { ok?: boolean }).ok) await loadFolder('kb')
  return r
}

/**
 * 从操作系统拖进来的文本档入库（账 的第一格）：走**现成**的 `/api/knowledge/import`，
 * 与移动/复制同一条形状 —— 成功后**重读那一片**，否则盘上多了一篇而树还画着旧的，
 * 用户读到的就是"拖了没生效"（那正是这一格最初的报法）。
 */
export async function importKbTextDocs(docs: Array<{ filename: string, body: string, title?: string }>): Promise<ApiResult> {
  const r = await importDocsApi(cfg, docs) as ApiResult
  if ((r as { ok?: boolean }).ok) await loadFolder('kb')
  return r
}

/**
 * 目录那一层的两条真写口：整棵改名 / 整棵搬进回收档。两条成功后都要**重读那一片**——
 * 不重读的话盘上已经改了而树还画着旧名字，用户读到的是"改了没生效"。
 */
export async function renameKbLayer(from: string, to: string): Promise<ApiResult> {
  const r = await renameFolderApi(cfg, { from, to, confirm: true }) as ApiResult
  if ((r as { ok?: boolean }).ok) await loadFolder('kb')
  return r
}
export async function trashKbLayer(from: string): Promise<ApiResult> {
  const r = await trashFolderApi(cfg, { from, confirm: true }) as ApiResult
  if ((r as { ok?: boolean }).ok) await loadFolder('kb')
  return r
}

/** 「这一格在盘上的哪儿」与「在资源管理器里选中它」—— 两条都不改任何内容，所以**不重读那一片** */
export async function locateKbTarget(name: string, folder: string): Promise<ApiResult> {
  return locateApi(cfg, { name: name || undefined, folder: folder || undefined }) as Promise<ApiResult>
}
export async function revealKbTarget(name: string, folder: string): Promise<ApiResult> {
  return revealApi(cfg, { name: name || undefined, folder: folder || undefined }) as Promise<ApiResult>
}

/**
 * 老入口：读"此刻那一片"。各处写完调的都是它 —— 顺手把**另一片**标成"得重读"：
 * 一次移动 / 改名 / 新建真的会改到另一片的清单（把一篇从知识库搬进任务规划链那种），
 * 留着那份旧的就会读出"这边已经没了、那边还挂着"两张对不上的屏。
 * 代价只是下一次切过去多读一次（`claim` 走的是 `loadFolder`，不经过这里，不会来回互相标脏）。
 */
async function load() {
  const lane = curLane()
  await loadFolder(lane)
  loadedS.value[laneFolder(lane) === 'kb' ? 'tasks' : 'kb'] = false
}

async function runSearchIn(lane: string) {
  const f = laneFolder(lane)
  const q = queryS.value[lane].trim()
  if (!q) { hitsS.value[lane] = []; searchFailedS.value[lane] = false; return }
  try {
    hitsS.value[lane] = f === 'tasks'
      ? await taskDocsSearch(cfg, q)
      : await kbSearch(cfgFor(lane), { q, mode: 'literal', ...scopeOpts() })
    searchFailedS.value[lane] = false
  } catch {
    hitsS.value[lane] = []
    // 失败与"零命中"从此是两件事：这一格标上失败，摆位那一层就照旧退全量（不阻塞浏览），
    // 而零命中那一档会真的空给用户看 —— 空清单在界面上必须跟"这一库没东西"分得开（那句文案在板上）。
    searchFailedS.value[lane] = true
  }
}

async function runSearch() { await runSearchIn(curLane()) }

/**
 * 单篇读取的自愈：**行上记的目录过期了**（外部编辑器把这颗档搬去另一个夹 —— Obsidian 库里天天发生）。
 * 服务端对「指了目录、但这一篇不在那一夹」回 409 `folder_mismatch` 并把**它此刻真的在哪几格**
 * 一起交回（`body.folders`）。用户 2026-11-09 报的「外部一改就报红」就是这一格：清单行还是旧的，
 * 点开就顶一条红色「加载失败：HTTP 409 Conflict …（:8787）」，而参照物那边跟着文件走、根本不报错。
 * 三条边界：
 *  · **只有 409 folder_mismatch 会自愈**；其余失败原样抛（读不到就是读不到，自愈不许把真失败洗绿）；
 *  · 只有一格 ⇒ 按它重读；多格或没交回 ⇒ 不带目录重读（服务端「按名字首见」是同一条口径，
 *    两处都在 `pickKbDocByFolder` 的注释里点过名）；
 *  · 自愈后**把行上的目录改成读回来的那格**，下一次右键 / 删除 / 保存才不会又拿着旧地址。
 */
async function kbGetHeal(lane: string, name: string, folder: string | undefined): Promise<Record<string, unknown>> {
  const c = cfgFor(lane)
  try {
    return await kbGet(c, name, { ...scopeOpts(), folder }) as Record<string, unknown>
  } catch (e) {
    const fail = e as { status?: number; body?: { error?: string; folders?: unknown } }
    if (fail?.status !== 409 || fail?.body?.error !== 'folder_mismatch') throw e
    const folders = Array.isArray(fail.body.folders) ? fail.body.folders.map(String) : []
    const healed = folders.length === 1 ? folders[0] : undefined
    const d = await kbGet(c, name, { ...scopeOpts(), ...(healed === undefined ? {} : { folder: healed }) }) as Record<string, unknown>
    const row = filesS.value[lane]?.find((x) => String(x.name) === name)
    const actual = typeof d.folder === 'string' ? d.folder : ''
    if (row && String(row.folder ?? '') !== actual) row.folder = actual
    return d
  }
}

/** 在**某一片**里选中一篇：先把"此刻那一片"挪过去，阅读器（读的是此刻那一片）就跟着你刚点的走 ——
 *  两块板零 props 通信这条老口径一个字不改，改的只是"数据按片存"。
 *  `folder` 是可选的**寻址提示**（2026-10-10，#13）：盘上有 18 组跨目录同名档，光给名字认不出是哪一篇。
 *  给了就按「名字 + 目录」精确读；没给（正文里点 [[双链]] 那一路，Obsidian 也只按名字解析）就照旧，
 *  但**读回来之后以服务端报的目录为准**记下 —— 于是下一句保存 PUT 指的是真正打开的那一篇。 */
async function selectIn(lane: string, name: string, folder?: string) {
  if (!name) return
  const f = laneFolder(lane)
  ensureLane(lane)
  // 手里那份没写完就切走 ⇒ 先把那一发**发出去**再走，但**不等它的回包**。
  // 为什么从前要等：不写就是"切走 = 丢改动"。而等回包的代价今天量出来了 —— 点一行之后
  // 屏上读不到那一篇（真界面实测：一次点击后 1.7 秒 `detail` 还是空的），参照物那一侧点一行是瞬时的。
  // 这一发仍走同一条 `putRawToDoc`、同一份 `base_sha`，参数在发请求前就定死了；
  // 回包之后由 `runAutoSave` 里的 `stillOnScreen()` 决定能不能动屏上那一份读数（不许顶掉人此刻看着的那篇）。
  void flushAutoSave()
  // 「此刻这一条 lane」跟着这一篇走：阅读器读的是此刻那一条，所以**点开一篇 = 连它所属的库一起过去**。
  // 少了这一句就会出现"列表是 A 库、点开的是 B 库那一篇"——那是半做，比不做更坏。
  kbFolder.value = f
  curVault.value = laneVault(lane)
  const prevName = activeS.value[lane]
  // 换了一篇 ⇒ 上一篇留下的那句话（「已改名为 …」、保存结果之类）不能跟着常驻在屏上。
  // 用户 2026-11-09 报的就是这一格：改完一篇之后点哪篇都还挂着「已经改名了」那一句。
  if (prevName && prevName !== name) notice.value = ''
  // 换篇 = 附件那一屏当场下去（参照物是一个叶子一个文件，不是"图片叠在文档上"）
  activeAssetS.value[lane] = ''
  activeAssetFolderS.value[lane] = ''
  activeS.value[lane] = name
  if (folder !== undefined) activeFolderS.value[lane] = folder
  detailLoading.value = true
  editing.value = false
  conflict.value = null
  try {
    // 任务规划链那一档走 `/api/tasks/doc`：它交回的是任务书字段 + 盘上原文（raw），
    // `toDetail` 本来就吃这个形状 —— 属性表 / 大纲 / 断链全从 raw 现解，两域同一条路。
    const d = (f === 'tasks'
      ? await taskDocGet(cfg, name)
      : await kbGetHeal(lane, name, folder)) as Record<string, unknown>
    detailS.value[lane] = toDetail(name, d)
    activeFolderS.value[lane] = typeof d.folder === 'string' ? d.folder : ''
    // 读回来才算"真的到了这一篇"（按服务端报的目录记，同名跨目录那 18 组才不会记错地址）。
    // ⚠ 这里**不再清历史**（2026-11-05 用户第 2 条）：从前"换篇清空"是 2026-10-16 第 5 条那版的法律，
    // 代价是那两颗箭头操纵不了文档。现在换篇由板那一侧**记成一步**（`pushPos` 带上一篇的格子），
    // 同篇重选（保存后那次 `select` 就是）不记 —— 那条由板的 watch 自己判（名字没变就不 push）。
    if (prevName !== name) clearPosJump()
    // 任务规划链那一档：这一份是**任务书**，而图上还挂着旧「任务详情」那一屏的人要跟着换卡 ——
    // 不通知它，那一屏就停在上一张卡上，而它上面那句「在『文件列表（任务规划链）』那一屏
    // 点开一份任务文档」是一句没兑现的承诺。（任务书的正文写口现在两边都有，但**是同一条**：
    // 这一屏走 `putRawToDoc` → `/api/tasks/doc/edit`，那一屏走字段级 patch → 同一条口。）
    // 这一句写在 select 里（而不是某一块板里）是为了一处覆盖
    // 全部入口：点行 / ↑↓ / 右键菜单 / 正文里点 [[双链]] / 悬停预览那颗「打开」，
    // 缺一条就是「有的路跟得上、有的路跟不上」。
    if (f === 'tasks') announceTaskPick(taskDocIdOf(name), '文件列表（任务规划链）')
  } catch (e) {
    detailS.value[lane] = null
    // **单篇读不到 ≠ 整张清单加载失败**。从前这里写进 `error`，文件列表顶上就弹出
    // 「加载失败：HTTP 409 … 请确认已启动 mock 后端（:8787）」那条红横幅 —— 用户 2026-11-09
    // 报的「外部一改就报错」正是它（外部搬走一篇 → 监听叫醒 → 重选时目录对不上）。
    // 参照物那边根本不把"文件被别处改了"当错误：它跟着文件走、被删掉就收起那一叶。
    // 这里把失败说在**这一篇**身上（notice 一行），红横幅只留给"整张清单读不到"那一档。
    // 目录过期那一格已经由 `kbGetHeal` 自愈，走不到这里；走到这里的是真读不到（被删 / 后端抖动）。
    const status = (e as { status?: number })?.status
    const body = (e as { body?: { message?: unknown } })?.body
    const why = typeof body?.message === 'string' && body.message
      ? body.message
      : status === 404
        ? '这一篇已经不在库里了（可能在外部被改名或删掉）—— 清单下一次刷新会跟着变'
        : (isConnectFailure(e) ? describeBackendError(e).text : `读取失败（HTTP ${status ?? '—'}）`)
    notice.value = `「${name}」没读出来：${why}`
  } finally {
    detailLoading.value = false
  }
}

/** 老入口：在"此刻那一片"里选中 */
async function select(name: string, folder?: string) { await selectIn(curLane(), name, folder) }

/**
 * 打开一张**图片附件** = 让阅读器摆这张图（用户 2026-10-17 点名要在「阅读文档」那一屏看）。
 * 三条口径写在这里，不在任何一块板里重说一遍：
 *  · **它不是文档**：不走 kbGet、不进 detail、不写字、不进属性表 —— 存下来的是别人的文件；
 *  · 带着「这一片属于哪个库」一起过去（与 selectIn 同一句理由：少了这一步会出现
 *    "列表是 A 库、图上摆的是 B 库那张图"），附件那条只读口按 vaultId 分主库 / 外部库；
 *  · 清掉 activeName / detail：屏幕上「此刻开着哪一篇」与「此刻看着哪张图」只能有一个为真，
 *    两个都亮 = 下一笔保存会写到那一篇上去（那是比"看不见图"更坏的一种错）。
 */
function openAssetIn(lane: string, name: string, folder = ''): void {
  if (!name) return
  ensureLane(lane)
  kbFolder.value = laneFolder(lane)
  curVault.value = laneVault(lane)
  activeS.value[lane] = ''
  activeFolderS.value[lane] = ''
  detailS.value[lane] = null
  editing.value = false
  conflict.value = null
  activeAssetS.value[lane] = name
  activeAssetFolderS.value[lane] = folder
}

/** 老入口：在"此刻那一片"里开图 */
function openAsset(name: string, folder = ''): void { openAssetIn(curLane(), name, folder) }

/**
 * 收起那张图 = 回到"什么都没开"。参照物那边这件事是关掉那一叶（Ctrl+W），
 * 而我们这一屏的叶由 dock 管（页签那颗 ✕ 不知道这里还记着一张图 ⇒ 它关了状态会留着，
 * 下一块挂起来的阅读器会替用户把图再摆出来）。所以要给自己这一格一个出口，
 * 而不是把"怎么离开这张图"留成一条没人说过的死路。
 */
function closeAsset(lane: string = curLane()): void {
  activeAssetS.value[lane] = ''
  activeAssetFolderS.value[lane] = ''
}

/**
 * 阅读/编辑那一屏的**前进 / 后退** = 「这一屏刚才看过的那一处」。
 * 法律改过两次，两次都是用户亲口，方向相反，所以把两次的边界写全：
 *  · 2026-10-16 第 5 条：「顶部『前进』『后退』应是当前文档编辑的前进后退，不是在不同文档之间跳转」
 *    ⇒ 那一版把栈换成"这一篇里的字符位"，换篇清空；
 *  · 2026-11-05 第 2 条：「我们这边的『返回』和『后退』功能，实际是操纵不了这个文档的」
 *    ⇒ 那一版的代价是这两颗在**阅读与实时预览两档根本不动**（没有 textarea 就没有位置可记），
 *      而跳走了也回不来 —— 用户要的"回得去"没兑现。
 * 参照物那一格现读是 `LeafHistory`：栈里存的不是字符位，而是**整份视图状态**
 * （`pushState(state)` / `go(delta)`：`backHistory` 与 `forwardHistory` 互换，恢复走
 * `updateState(n)`），所以"退到上一篇"与"退到这一篇里刚才那一处"在他那边本来就是**同一件事**，
 * 一条栈两种跳法。这一处照那一格改：一格 = 「那一次看的是哪一篇、哪一档、在哪儿」。
 * 三条判据：
 *  ① 存的是**状态**（篇名 + 目录 + 那一档 + 位置），怎么放光标/滚动/换篇归板那一层（store 不碰 DOM）；
 *  ② 同一篇同一档里打字的小碎步（< 24 字）只把"当前那一格"往前挪，不堆一层 —— 否则写两行就有
 *     两百步可退，那颗箭头退的就不再是人真的跳过的那一处；
 *  ③ 换篇**记成一步**而不是清空（这正是用户第二条要点名的那一件）；同篇重选（保存后那一次 `select`
 *     就是）不记，否则实时落盘每落一次就多一步假历史。
 * ⚠ 两处与参照物**故意不同**，理由写在这儿：
 *  · 他的 `backHistory` 上限是 20（`t.length>20&&t.unshift()`）。我们这一条栈还兼着篇内的跳字步，
 *    20 格会把"昨天看过的那几篇"挤掉，所以留 200；
 *  · 他那对箭头的缺省键是 `Mod+Alt+←/→`，本仓此前已经对外承诺 `Alt+←/→`（按钮 tooltip 与
 *     帮助那一栏都这么写），不改键、只把跳的内容改对。
 */
export interface KbNavStop {
  /** 那一次看的是哪一篇（空串 = 还没开过篇，这种格子不进栈） */
  name: string,
  folder: string,
  /** 那一档：read / live / edit —— 退回去时连档一起回，不是只回文档 */
  mode: string,
  /** 位置：编辑档 = 草稿里的字符位；阅读/实时预览 = 那一格的 scrollTop。null = 不特别回位 */
  pos: number | null,
}
const TRAIL_MIN_GAP = 24
const TRAIL_MAX = 200
const posTrail = ref<KbNavStop[]>([])
const posAt = ref(-1)
/** 板收到这一格就去换篇 / 换档 / 放光标与滚动；`null` = 没有待办的跳（写完必须 `clearPosJump` 交回） */
const posJump = ref<KbNavStop | null>(null)
function resetPosTrail(): void { posTrail.value = []; posAt.value = -1; posJump.value = null }
/** 记下"此刻这一处"。`meta` 由板给（它才知道档与滚动位），篇名/目录缺省时用当前游标 */
function pushPos(p: number | null, meta?: Partial<KbNavStop>): void {
  const stop: KbNavStop = {
    name: String(meta?.name ?? activeName.value ?? ''),
    folder: String(meta?.folder ?? activeFolder.value ?? ''),
    mode: String(meta?.mode ?? 'read'),
    pos: p === null || p === undefined || !Number.isFinite(p) ? null : Math.max(0, Math.floor(p)),
  }
  if (!stop.name) return
  const cur = posTrail.value[posAt.value]
  // 碎步合并：同一篇、同一档、位置差 < 24 ⇒ 只挪当前那一格
  if (cur && cur.name === stop.name && cur.mode === stop.mode
    && cur.pos !== null && stop.pos !== null && Math.abs(cur.pos - stop.pos) < TRAIL_MIN_GAP) {
    const next = [...posTrail.value]
    next[posAt.value] = stop
    posTrail.value = next
    return
  }
  const next = [...posTrail.value.slice(0, posAt.value + 1), stop]
  while (next.length > TRAIL_MAX) next.shift()
  posTrail.value = next
  posAt.value = next.length - 1
}
const canPosBack = computed(() => posAt.value > 0)
const canPosFwd = computed(() => posAt.value >= 0 && posAt.value < posTrail.value.length - 1)
function posGo(delta: number): void {
  const at = posAt.value + delta
  if (at < 0 || at >= posTrail.value.length) return
  posAt.value = at
  posJump.value = posTrail.value[at]
}
function clearPosJump(): void { posJump.value = null }
/**
 * 把**一条 lane 的读数整格收回起点**（测试与"换页强制收尾"用）。
 * 为什么要有这一格：`kb-store` 是模块级单例而本仓 vitest 跑 `isolate: false` ⇒ 同一 worker 里
 * 前一支用例留在 lane 上的 `files` / `loaded` 会让下一支"这一片还没读过"那一档**根本不存在**，
 * 症状是单跑绿、进批次红（2026-10-16 两次实测：`canvas-board ⑬` 与 `kb-reader-links ⑫`）。
 * 只清 `files` 不够 —— 那块板问的是"这一片读过没有"，那一格在 `loadedS` 里。
 */
function resetLane(lane: string = curLane()): string {
  ensureLane(lane)
  filesS.value[lane] = []
  hitsS.value[lane] = []
  queryS.value[lane] = ''
  tagFilterS.value[lane] = ''
  activeS.value[lane] = ''
  activeFolderS.value[lane] = ''
  detailS.value[lane] = null
  loadedS.value[lane] = false
  listCapS.value[lane] = 0
  foldersS.value[lane] = []
  assetsS.value[lane] = []
  othersS.value[lane] = []
  activeAssetS.value[lane] = ''
  activeAssetFolderS.value[lane] = ''
  clearPeek(lane)
  return lane
}

/**
 * 清单那一行的**行内改名**（Obsidian 是把那一行的标题切成 contenteditable，不弹框、不换屏）。
 * 与阅读板那一条「改名」走**同一个口**（`/api/knowledge/rename`，缺省试运行）——
 * 差别只在入口：这一条不要求先摆着阅读板，也不要求那一篇是当前选中的。
 * 三条口径：
 *  ① 先试运行拿到「会重写几篇几处」，**问过人才落盘**（`dry_run:false`）—— 改名动的是别人的正文，
 *     这条不是照抄参照物（他直接改），是本仓 §1.6 那条"看不见影响就不许写"；
 *  ② 名字没动 = 一个字都不写、一句声明都不发（按 Escape 那条路）；
 *  ③ 同名跨目录要靠 `folder` 点名是哪一篇（服务端那条口今天补上了，判据共用 `pickKbDocByFolder`）。
 */
async function renameDocInline(name: string, folder: string, to: string): Promise<{ ok: boolean; message: string }> {
  const from = String(name || '')
  const target = renameTargetOf(to)
  const wanted = target.to
  if (!from || !wanted) return { ok: false, message: '文件名不能为空。' }
  if (wanted === from) return { ok: true, message: '名字没动' }
  // 改的就是**此刻打开着的那一篇** ⇒ 阅读器必须跟着换到新名字（否则列表亮了新名、
  // 阅读器还挂着旧名/空屏，用户看到的就是「名称没有对应上」，2026-11-09 用户实拍）。
  // 目录一起比：现库里有同名跨目录的档，光比名字会把另一篇认成它。
  const lane = curLane()
  const wasActive = activeS.value[lane] === from && String(activeFolderS.value[lane] ?? '') === String(folder ?? '')
  // title 跟文件名走：屏上显示的名字是 title，只改文件名 = 改完还是旧名（与阅读板同一条判据）
  const body = { from, to: wanted, title: target.title, folder: String(folder ?? '') }
  let pre: ApiResult & { rewritten?: Array<{ file: string; count: number }>; message?: string }
  try {
    pre = await kbRename(cfg, { ...body, dry_run: true }) as typeof pre
  } catch (e) {
    return { ok: false, message: isConnectFailure(e) ? describeBackendError(e).text : (e instanceof Error ? e.message : String(e)) }
  }
  if (pre?.ok === false) return { ok: false, message: String(pre.message || '改名被拒绝') }
  const rewritten = pre?.rewritten ?? []
  const hits = rewritten.reduce((n, r) => n + (r.count || 0), 0)
  // 没有任何一篇引用它 ⇒ 不需要问第二遍（问一句"要重写 0 处，继续吗"是噪音）
  if (rewritten.length) {
    const yes = await askConfirm({
      title: '重命名',
      body: `改名会把 ${rewritten.length} 篇文档正文里的 ${hits} 处引用一起改掉：${rewritten.slice(0, 3).map((r) => `${r.file}（${r.count} 处）`).join('、')}${rewritten.length > 3 ? '…' : ''}`,
      cta: '重命名',
    })
    if (!yes) return { ok: false, message: '已取消，一个字都没写' }
  }
  try {
    // 改名之后旧名就没了：手上那份没写完的草稿要先写回旧名，晚一步存会 404
    if (wasActive) await flushAutoSave()
    const done = await kbRename(cfg, { ...body, dry_run: false }) as ApiResult & { message?: string }
    if (done?.ok === false) return { ok: false, message: String(done.message || '改名没成') }
    await load()
    if (wasActive) {
      // load() 只会在"旧选中没了"时随手挑第一篇 —— 这里把阅读器**指回**改完名的那一篇
      const hit = files.value.find((x) => x.name === wanted && String(x.folder ?? '') === String(folder ?? ''))
      if (hit) await selectIn(lane, wanted, String(hit.folder ?? ''))
    }
    notice.value = `已改名为 ${wanted}${rewritten.length ? `（连带重写 ${hits} 处引用）` : ''}`
    return { ok: true, message: String(done?.message || `已改名为 ${wanted}`) }
  } catch (e) {
    return { ok: false, message: isConnectFailure(e) ? describeBackendError(e).text : (e instanceof Error ? e.message : String(e)) }
  }
}

/**
 * 悬停预览（Obsidian 的 core plugin「Page preview」）：读**另外那一篇**的头几行，
 * 不碰当前打开的那篇 —— 停一下鼠标就把用户读过的篇换掉是最 intrusive 的实现。
 * 三条口径：读只走 kbGet 那一条口（不另开第二条读取路）；按「哪一片 + 名字」缓存
 * （在同一篇上来回停不该反复打网络，而两域里同名的一篇是**两份东西**，键里必须带片）；
 * 读不到如实回 missing，不拿一张空卡冒充预览。
 */
export type KbPeek =
  | { state: 'loading' }
  | { state: 'ok'; title: string; body: string }
  | { state: 'missing'; why: string }
const peekCache = ref<Record<string, KbPeek>>({})
const peekPending = new Set<string>()
/** 悬停预览的键 = **一条 lane + 篇名**（以前只按片 ⇒ 两块板各挂一枚库时，甲库停出来的正文
 *  会被乙库的同名档读到 —— 与用户第 1 条同一类串字）。 */
const peekKey = (lane: string, n: string): string => `${lane}:${n}`
/** 只废这一条 lane 的预览缓存（别的 lane 读过的还是读过的，切回去不必重打一遍网络） */
function clearPeek(lane: string): void {
  const p = `${lane}:`
  const next: Record<string, KbPeek> = {}
  for (const [k, v] of Object.entries(peekCache.value)) if (!k.startsWith(p)) next[k] = v
  peekCache.value = next
}

function peekOf(name: string, lane: string = curLane()): KbPeek | null {
  return peekCache.value[peekKey(lane, name)] ?? null
}
async function peekDoc(name: string, lane: string = curLane()): Promise<KbPeek> {
  const n = String(name ?? '').trim()
  if (!n) return { state: 'missing', why: '没给篇名' }
  let n2 = n
  const key = peekKey(lane, n)
  const hit = peekCache.value[key]
  if (hit && hit.state !== 'loading') return hit
  if (peekPending.has(key)) return { state: 'loading' }
  const doc = resolveKbTarget(n, buildKbIndex(filesS.value[lane] || []))
  if (!doc) return { state: 'missing', why: '库里没有「' + (parseWikiTarget(n).target || n) + '」这一篇（刚被改名或删除？）' }
  n2 = doc.name
  peekPending.add(key)
  peekCache.value = { ...peekCache.value, [key]: { state: 'loading' } }
  try {
    const d = (laneFolder(lane) === 'tasks'
      ? await taskDocGet(cfg, n2)
      : await kbGet(cfgFor(lane), n2, scopeOpts())) as Record<string, unknown>
    const body = String(d.body ?? '')
    const peek: KbPeek = body || d.title
      ? { state: 'ok', title: String(d.title ?? n2), body }
      : { state: 'missing', why: `「${n2}」这篇读回来是空的 —— 没有字可预览` }
    peekCache.value = { ...peekCache.value, [key]: peek }
    return peek
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e)
    // 失败的这一次不留在缓存里装"读过了"：下一次停上去该重读（网络抖动不该变成"这篇打不开"）
    const next = { ...peekCache.value }
    delete next[key]
    peekCache.value = next
    return { state: 'missing', why: `读不到「${n}」这一篇：${why}` }
  } finally {
    peekPending.delete(key)
  }
}

function startEdit() {
  if (!detail.value) return
  draftRaw.value = detail.value.raw
  conflict.value = null
  editing.value = true
}

/** 放弃编辑这一格。⚠ 实时保存之后这条**不再是"丢改动"**：手里那份先落盘，再退出编辑态
 *  （否则"切走 = 丢掉刚打的字"就是自动保存的第一个漏洞，而界面上没有任何一句"未保存"了）。 */
async function cancelEdit(): Promise<void> {
  await flushAutoSave()
  editing.value = false
  conflict.value = null
}

/**
 * 实时保存（参照物那一屏**没有**「保存」这颗钮：字停在草稿上，停一下就直接写上盘）。
 * 三条口径，每条都有反向例在 kb-reader-autosave.test.ts：
 *  ① 落点仍然只有 `putRawToDoc` 那一条 —— 自动与 Ctrl+S 共用同一条口、同一份 `base_sha` 指纹；
 *    盘上被别处改过就是 409，自动这一路**不许**替人覆盖（`force` 永远只由人按「仍然覆盖」给）；
 *  ② 自动那一次不许退出编辑态、不许重选那一篇：那两件事会把光标从用户手底下拿走
 *    （`watch(editing)` 还会把屏弹回阅读档 —— 正在打字就被弹走，这是最不能忍的一种）；
 *  ③ 写成功后只把「盘上那一份」的读数换掉（raw / 指纹），草稿仍是用户手里那份：
 *    下一次比较是"草稿 vs 盘上"，所以改回原样不会白发一条请求。
 */
/* 参照物现读（知识库 22 章 §5）：`var i = debounce(this.save.bind(this), 2e3)` —— **2000 ms** 不是每敲一下写一次。
 * 我们此前是 1200：更快不是更 1:1，而"什么时候算存好了"这件事在两边是同一个心证（字停下 → 停一下 → 上盘），
 * 节律对齐之后再加的那一发才是他的 `saveImmediately()`（失焦 / 卸载立即写，见 Board.vue 那两处 listener）。
 * 导出来是给锁吃常数用：写死 1200 的那七处 `advanceTimersByTimeAsync(1200)` 会在每次改节律时集体变红，
 * 而红得没有道理 —— 判据该问的是"按参照物那一档等没等"，不是"是不是恰好 1200"。 */
export const AUTO_SAVE_MS = 2000
/**
 * 「这一发是我们自己写下去的」那一份字（2026-11-04 实拍撞出来的假警报的解药）。
 * 盯盘那条长轮询分不清改动来自谁：我们自己刚 PUT 完，服务端 mtime 一变就回一句 `changed`，
 * 而 `onDiskChanged` 里那句 `dirty` 比的是**草稿 vs 还没读回的旧 detail** ⇒ 刚写完就被判成
 * 「盘上这一篇被别处改过」。写之前把交出去的那份字记在这里，回调时草稿若还等于它，
 * 就是自己那一发，不许说外部改动。真外部改动（草稿 ≠ 我们写出去的那份）照旧要说。
 */
let selfWriteOf = ''
let autoTimer: ReturnType<typeof setTimeout> | null = null
const autoSavedAt = ref('')
function scheduleAutoSave(): void {
  if (autoTimer) clearTimeout(autoTimer)
  autoTimer = setTimeout(() => { autoTimer = null; void runAutoSave() }, AUTO_SAVE_MS)
}
async function flushAutoSave(): Promise<void> {
  if (autoTimer) { clearTimeout(autoTimer); autoTimer = null }
  await runAutoSave()
}
async function runAutoSave(): Promise<void> {
  // 闸只闸在**那一枚仓库挂着只读**这一档上。`kbReadOnly` 不能用：它对任务规划链也是 true，
  // 而那一片的正文写得动（`/api/tasks/doc/edit` 就是它的写口）—— 拿它当闸等于把任务书的
  // 实时保存整片关掉，而界面上那句"只读"说的明明是另一件事。
  if (!editing.value || conflict.value || vaultReadOnlyOf(laneVault(curLane()))) return
  // 上一条还没落盘时**不许把这草稿丢掉**（那是灭值）：重排一次，等那一发结束再写。
  if (saving.value) { scheduleAutoSave(); return }
  const name = String(activeName.value || '')
  if (!name) return
  const raw = String(draftRaw.value ?? '')
  if (raw === String(detail.value?.raw ?? '')) return
  const lane = curLane()
  const folder = typeof detail.value?.folder === 'string' ? detail.value.folder : null
  // ★ 2026-10-16：人是会立刻切走的，而切走**不该等这一发的回包**（参照物点一行是瞬时的）。
  // 所以这一发从这里开始就允许在后台跑完 —— 前提是回包之后**不许拿旧那一篇的读数去顶掉
  // 屏上此刻那一篇**（同名两篇更糟：顶错的是另一篇）。`f`/`name` 在发请求之前就定死了。
  const stillOnScreen = () => activeS.value[lane] === name
  saving.value = true
  try {
    const r = await putRawToDoc(name, raw, detail.value?.rawSha ?? null, false, folder) as {
      ok?: boolean; error?: string; message?: string; rejected?: string; dropped?: string[]; merged?: string
    }
    if (r && r.ok === false) {
      if (!stillOnScreen()) { notice.value = `刚才那一篇「${name}」没写进去：${r.message || r.error || '被挡下了'} —— 你手上的草稿一个字没丢`; return }
      takeConflict(r); return
    }
    if (r?.dropped?.length) notice.value = `本次保存移除了 ${r.dropped.length} 个属性：${r.dropped.join('、')}` + (r.merged ? ` · ${r.merged}` : '')
    // 参照物那一发是 `Notice(msgFileChanged)` —— 合并成功也要看得见，不是悄悄合完就当没事发生
    else if (r?.merged) notice.value = String(r.merged)
    else notice.value = ''
    if (!stillOnScreen()) { autoSavedAt.value = new Date().toTimeString().slice(0, 5); return }
    error.value = ''
    conflict.value = null
    autoSavedAt.value = new Date().toTimeString().slice(0, 5)
    // 静默读回那一篇（只为换掉"盘上那一份"的读数与指纹；草稿与光标一个字都不动）
    const d = (laneFolder(lane) === 'tasks'
      ? await taskDocGet(cfg, name)
      : await kbGet(cfgFor(lane), name, { ...scopeOpts(), folder: folder ?? undefined })) as Record<string, unknown>
    // 读回这段时间里人可能又切了一次 ⇒ 再判一遍（拿旧篇的 detail 覆盖此刻那一篇就是张冠李戴）
    if (!stillOnScreen()) return
    detailS.value[lane] = toDetail(name, d)
    void load()
  } catch (e) {
    const body = rejectedBody(e)
    if (body && body.error === 'conflict' && stillOnScreen()) { takeConflict(body); return }
    if (!stillOnScreen()) { notice.value = `刚才那一篇「${name}」没写进去：${String(body?.message ?? (e instanceof Error ? e.message : String(e)))} —— 你手上的草稿一个字没丢`; return }
    if (body && takeConflict(body)) return
    error.value = body && typeof body.message === 'string' && body.message
      ? body.message
      : (e instanceof Error ? e.message : String(e))
  } finally {
    saving.value = false
  }
}
/** 草稿是**唯一**那份要落盘的字 ⇒ 谁改它都自动接上这一条（textarea / 就地那一节 / 属性格 / 表格格子） */
watch(draftRaw, () => scheduleAutoSave())

/**
 * 「把这一整篇字落到那一篇文件」的**唯一分流点**：两域各一条写口，谁都不开第二条。
 *  · 知识库 → `PUT /api/knowledge/<文件名>`；
 *  · 任务规划链 → `POST /api/tasks/doc/edit`（卡号 = 文件名剥掉 `.md`，恒带 `confirm:true` ——
 *    那份文件是施工图，覆盖一次就没了，所以显式下笔不是可选项）。
 * 两条口的**指纹语义是同一份**：`base_sha` 声明「我编辑的起点是这一版」，盘上不是那一版就被
 * 409 挡下并交回盘上那一份；`force` 只由人明确按「仍然覆盖」才给。
 * 分叉只准出现在这一处：一处两个落点，界面上那句「已保存」才在两域说的是同一件事。
 */
async function putRawToDoc(
  name: string, raw: string, baseSha: string | null, force: boolean,
  folder?: string | null,
): Promise<Record<string, unknown>> {
  const sha = force ? null : baseSha
  // 两条写口都从这里过 ⇒ 只在这一处记「自己写出去的那一份」，盯盘那条才认得出是谁改的
  selfWriteOf = raw
  // 起点原文（参照物那一条三方合并的另一半）：服务端要拿 `base_raw` 才能算出「你改的这两行 vs 盘上那两行」。
  // 只在**手里这份原文与所交指纹对得上**时才带 —— 对不上就宁可不带（服务端据此退回今天的拒绝语义），
  // 绝不拿另一篇的字冒充"我编辑的起点"：那会把别人的改动合错到这篇上，比不合并坏得多。
  const detailRaw = detail.value && detail.value.rawSha === sha && typeof (detail.value as { raw?: unknown }).raw === 'string'
    ? (detail.value as { raw: string }).raw
    : null
  if (kbFolder.value === 'tasks') {
    return await taskDocEdit(cfg, {
      id: taskDocIdOf(name), confirm: true, raw, base_sha: sha,
      // 任务书那一发也带起点原文：条件与知识库那一发**同一把尺**（原文与所交指纹对得上才带），
      // 这样两条口对「外部改动」说的是同一句话，不会一域能合、另一域只能自己对字
      ...(detailRaw ? { base_raw: detailRaw } : {}),
      ...(force ? { force: true } : {}),
    }) as Record<string, unknown>
  }
  return await kbUpdate(cfg, name, {
    // filename 带着走一遍既有的白名单校验（路由对它是「给了就验」），值不变所以只是把
    // 「这篇是谁」在请求体里也说清楚一遍 —— 不带不会错，带了少一次「路径与体不一致」的歧义
    filename: name,
    raw,
    scope: kbScope.value,
    agentId: kbScope.value === 'agent' ? (kbAgentId.value || null) : null,
    base_sha: sha,
    ...(detailRaw ? { base_raw: detailRaw } : {}),
    // 「我要写的是哪一篇」的**第二半**：目录必须由调用方指到**它自己刚读的那一篇**，
    // 不许顺手拿"此刻阅读器里开着的那篇"的目录 —— `writeDocProperty` 常常写的是另一篇
    // （表里点一格 / 拖一张卡），拿错就是两件事：要么把另一夹那一篇判成"对不上"而假拒，
    // 要么在没带目录时让服务端按首见去猜（同名档 = 写错那一篇）。
    // ★ 2026-10-16 离盘实测：这一格原先写成 `&& folder ?`，于是**库根那一篇（'' = 明确的指认）
    //   被折成"没给"** ⇒ 服务端按 `ambiguous` 拒（屏上原话：`库里有 2 篇同名档「006_D0_documentation.md」
    //   （在：(库根)、brain-docs）… 请带上所在目录`）—— 住在根上的同名档**永远存不进去**，
    //   而那句"请带上所在目录"在界面上没有任何一格能带（用户无从照做）。
    //   判据 `pickKbDocByFolder` 早就写死了「null/undefined = 没给；'' = 明确指库根」，
    //   上面 GET/DELETE 两条口也是 `typeof === 'string'` 照发 —— 写侧这半漏了，同一句口径必须两侧一致。
    // 真的"没指认"（null/undefined）仍然不带这一参 ⇒ 走服务端"同名多篇就拒绝并点名"那一条路。
    ...(typeof folder === 'string' ? { folder } : {}),
    ...(force ? { force: true } : {}),
  }) as unknown as Record<string, unknown>
}

async function saveEdit(force = false) {
  if (!activeName.value) return
  // 显式那一次（Ctrl+S）把排在后面的自动那一发取消掉：同一版字写两遍会多出一次无谓的读回
  if (autoTimer) { clearTimeout(autoTimer); autoTimer = null }
  saving.value = true
  try {
    // 起点指纹：盘上此刻不是这一版，就说明这篇被别处改过 —— 服务端拒（409）而不是替人覆盖。
    // 没有指纹（旧后端、或盘上本来没这篇）就照旧直接写；force 只由人明确按「仍然覆盖」才给。
    const r = await putRawToDoc(activeName.value, draftRaw.value, detail.value?.rawSha ?? null, force,
      // 阅读器写的就是它自己开着那一篇 ⇒ 拿这一篇读回来时报的目录（'' = 库根，也是明确的指认）
      typeof detail.value?.folder === 'string' ? detail.value.folder : null) as {
      ok?: boolean; error?: string; message?: string; rejected?: string; dropped?: string[]; merged?: string
      disk_raw?: string; disk_sha?: string | null
    }
    // 服务端拒了不能只写进 error 就完事：编辑态必须留着，否则用户那点「保存」等于把改动丢了
    if (r && r.ok === false) {
      if (takeConflict(r)) return
      // 任务书那条口的拒因写在 `rejected`，知识库那条写在 `message`/`error` —— 三条都试一遍，
      // 谁都不折成「保存失败」那句废话（拒因里带着「该去哪一条口改」，那是用户下一步要的话）
      error.value = r.message || r.error || r.rejected || '保存失败'
      return
    }
    error.value = ''
    conflict.value = null
    if (r?.dropped?.length) {
      // 「我删了那一行，界面上它去哪了」——头部归文件，所以删掉就是删掉了，但要说出来
      notice.value = `本次保存移除了 ${r.dropped.length} 个属性：${r.dropped.join('、')}` + (r.merged ? ` · ${r.merged}` : '')
    } else {
      // 参照物那一发是 `Notice(msgFileChanged)`：外部改动被合掉了也要看得见，不能悄悄合完当没事发生
      notice.value = r.merged || ''
    }
    editing.value = false
    await select(activeName.value, activeFolder.value)
    await load()
  } catch (e) {
    // 保存被挡下走的是这一支：路由回 409，而 restFetch 把状态码与**响应体**一起挂在错误上
    //（判据在 lib/rest.ts 一处）。按 `error` 这个类名分流，不拿 `HTTP 409 …` 那行字面猜。
    const body = rejectedBody(e)
    if (body && takeConflict(body)) return
    // 后端在错误体里说的才是人话（半截头部那句拒因就是例子）；带得出来就带，带不出留原文
    error.value = body && typeof body.message === 'string' && body.message
      ? body.message
      : (e instanceof Error ? e.message : String(e))
  } finally {
    saving.value = false
  }
}

/** 非 2xx 时 restFetch 挂在错误上的那份响应体；没有（不是错误体形状）就交回 null 让调用方退回原文 */
function rejectedBody(e: unknown): Record<string, unknown> | null {
  const b = (e as { body?: unknown } | null | undefined)?.body
  return b && typeof b === 'object' ? (b as Record<string, unknown>) : null
}

/**
 * 「这篇在盘上被别人改过了」这条拒因的落地。两条来源共读这一个函数（200 带 ok:false 的老形状、
 * 与 409 的错误体），因为界面要的是同一件事。
 * 刻意不占 error 那格：这不是失败，是一个要人挑的岔口 —— 草稿留着、盘上那份也留着，
 * 两条出口摆在同一屏，谁都不替用户决定。返回 false = 不是这一类，调用方继续按失败处理。
 */
function takeConflict(src: unknown): boolean {
  const body = (src && typeof src === 'object' ? src : {}) as Record<string, unknown>
  if (body.error !== 'conflict') return false
  conflict.value = {
    message: typeof body.message === 'string' && body.message
      ? body.message
      : '这一篇在盘上已经被别处改过，保存被挡下了',
    diskRaw: typeof body.disk_raw === 'string' ? body.disk_raw : '',
    diskSha: typeof body.disk_sha === 'string' ? body.disk_sha : null,
  }
  error.value = ''
  return true
}

/** 冲突窗口的「收起」：两条出口都不点 = 什么都不写，回到继续编辑草稿的状态 */
function clearConflict(): void {
  conflict.value = null
}

/**
 * 「把这一格的字写回那一篇文章」的唯一落点 —— Base 表格里点一格走的就是这里，
 * 与阅读器改属性是同一件事，不开第二条写路径。
 *
 * 为什么接口收的是**文本**而不是值：这一格该写成数、布尔、列表还是日期，真相在**文件里那一行**，
 * 不在界面上（表里那份是服务端格式化过的展示字）。所以顺序是：
 *   ① GET 那篇的盘上原文与指纹（没有原文就改不了，不拿内存里那份旧 meta 冒充盘上那份）——
 *      口按**此刻那一片**取：知识库 `/api/knowledge/<名>`、任务书 `/api/tasks/doc`，
 *      两域交回的 `raw` / `raw_sha` 是同一份形状，所以②③这两步根本不知道自己在改哪一域；
 *   ② 从原文里读这一格现在是哪一档 → `parseKindInput` 把界面那串字认成该档的值
 *      （认不出 ⇒ 拒并给出为什么，不猜一个 0 / true 顶上）；
 *   ③ `editProp` / `addProp` 改出一整篇新文字（只动那一格那几行，注释、空行、键序原样）；
 *   ④ 带 `base_sha` 落到**那一个分流点**（`putRawToDoc`）：这一会儿别人（Obsidian / 另一个窗口）
 *      动过就被 409 挡下，绝不静默覆盖；
 *   ⑤ 写成了才刷新（正开着的那篇 + 清单 + 图谱）—— 先刷再写就是把没落盘的东西画成新值。
 * 返回值是分叉的而不是 boolean：「写进去了」/「被挡下了」/「这一格改不动，因为…」是三种不同的下一步。
 */
async function writeDocProperty(
  name: string, key: string, text: string,
  opts?: { refresh?: boolean; folder?: string | null },
): Promise<
  { ok: true; name: string; added: boolean; value: unknown } |
  { ok: false; kind: 'unreadable' | 'rejected' | 'conflict' | 'failed'; why: string }
> {
  const k = String(key ?? '').trim()
  if (!name || !k) return { ok: false, kind: 'rejected', why: '没给要改哪一篇或哪一格' }
  let raw = ''
  let sha: string | null = null
  // 这一次写的**是哪一篇**：调用方（Base 那一屏）手上有那一行的目录，就给出来；
  // 没给就按名字读（服务端首见），但**写回时一定改用它读回来时报的那格目录** ——
  // 读的是哪一篇就写哪一篇，绝不拿"此刻阅读器开着的那篇"的目录去指它。
  let readFolder: string | null = typeof opts?.folder === 'string' ? opts.folder : null
  try {
    // 读原文按**此刻那一片**取口：任务书在 `/api/tasks/doc`（它交回 raw + raw_sha，与知识库同形状）
    const d = await (kbFolder.value === 'tasks'
      ? taskDocGet(cfg, name)
      : kbGet(cfg, name, { ...scopeOpts(), folder: readFolder })) as Record<string, unknown>
    raw = typeof d.raw === 'string' ? d.raw : ''
    sha = typeof d.raw_sha === 'string' && d.raw_sha ? d.raw_sha : null
    if (typeof d.folder === 'string') readFolder = d.folder
  } catch (e) {
    return { ok: false, kind: 'unreadable', why: `读不到「${name}」这篇的原文：${e instanceof Error ? e.message : String(e)}` }
  }
  if (!raw) return { ok: false, kind: 'unreadable', why: `这一版后端没交出「${name}」的原文 —— 没有原文就改不了那一行，请先在阅读器里打开这一篇` }
  const found = propsOf(raw).find((p) => p.key === k)
  const added = !found
  // 新格没有「当前那一档」可继承 ⇒ 按文本认（要数字/日期请先在属性表里换档，那里给的就是这一档）
  const parsed = parseKindInput(added ? 'text' : kindOf(found!.value), String(text ?? ''))
  if (!parsed.ok) return { ok: false, kind: 'rejected', why: parsed.why }
  const edited = added ? addProp(raw, k, parsed.value) : editProp(raw, { key: k, value: parsed.value })
  if (!edited.ok) return { ok: false, kind: 'rejected', why: edited.why }
  try {
    // 落盘走那**一个**分流点（putRawToDoc）：改了属性表里的一格与切到「编辑」改同样的字，
    // 落的是同一条口、同一个起点指纹 —— 两条口各写一遍的话，两域里就会有一域静默少一道闸
    const r = await putRawToDoc(name, edited.raw, sha, false, readFolder) as { ok?: boolean; error?: string; message?: string; rejected?: string }
    if (r && r.ok === false) {
      if (r.error === 'conflict') return { ok: false, kind: 'conflict', why: r.message || '这一篇在盘上已被别处改过，改动没有写进去' }
      return { ok: false, kind: 'failed', why: r.message || r.error || r.rejected || '保存失败' }
    }
  } catch (e) {
    const body = rejectedBody(e)
    if (body && body.error === 'conflict') {
      return { ok: false, kind: 'conflict', why: typeof body.message === 'string' ? body.message : '这一篇在盘上已被别处改过，改动没有写进去' }
    }
    return { ok: false, kind: 'failed', why: e instanceof Error ? e.message : String(e) }
  }
  if (activeName.value === name) await select(name, activeFolder.value)
  // opts.refresh === false ⇒ 这一次不重取清单。给"一批逐格写"用的（拖一个目录 = 子树里每条一次它）：
  // 每条都重取一遍整库清单 = N 轮白跑，而调用方在批尾自己 load() 一次就够。
  // 写口还是**这一条**（带自己的起点指纹），不是为批量另开端点。
  if (opts?.refresh !== false) await load()
  return { ok: true, name, added, value: parsed.value }
}

/**
 * 标题 → 文件名。**照参照物那一条**（`obsidian.asar` 里 `b0()`：先 `replace(/[?*]/g,"")`
 * 再 `replace(/[\\/:]/g," - ")`，过不了合法性检查就退回 "Untitled"）：只去掉**盘上不合法**的字符，
 * 别的字一律原样留着。
 *
 * 旧那一份是 ASCII slug（`[^a-z0-9-]+` → `-`，没剩 ASCII 就回落 `doc-<时间戳>.md`），
 * 而服务端白名单 `safeKbName` **本来就允许中文**（`data-io.ts` 那句「中文名允许」说的是同一条）。
 * 也就是说那一刀是我们自己多砍的：用户点「新建笔记」想先起个中文名，盘上却落成 `doc-lx2f9.md`，
 * 而参照物给的是 `未命名.md`。界面里那行就地改名写的名字与盘上那个名字分家，就是「屏上的字与
 * 文件里的字不许分家」那一条。
 */
function noteFilenameFromTitle(title: string): string {
  const stem = String(title ?? '')
    .replace(/[?*]/g, '')
    .replace(/[\\/]/g, ' - ')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\.\./g, '')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
    .slice(0, 100)
  return `${stem || UNTITLED_FILE}.md`
}

/** 参照物 `labelUntitledFile()` / `labelUntitledFolder()`（新建时先落到这个名字上，再由人就地改） */
const UNTITLED_FILE = '未命名'
export const UNTITLED_FOLDER = '未命名文件夹'

/**
 * 不重名的那一个名字。判据照参照物 `vault.getAvailablePath`：
 * `for (n = 1; 存在; n++) 名字 = 基名 + " " + n` —— 分隔符是**一个空格**不是 `-2`
 * （Obsidian 里连点三次「新建笔记」得到的是 `未命名`、`未命名 1`、`未命名 2`）。
 * 查重按**同一目录里**算（`getAbstractFileByPathInsensitive` 点的是全路径）：
 * 子目录里已经有一篇 `未命名.md` 不该把库根那一篇顶成 `未命名 1.md`。
 */
/**
 * 「这一行住在哪一格」的唯一读法。优先盘上目录（`folder`，清单那棵树与改名/删除都认它），
 * 旧后端不回这一格时才退回属性里那一格（`domain`）—— 这不是第二份真相，是同一条信息的
 * 两个来源，且顺序写死：路径给的优先于文档自述的（宪法 §0「同一件事两个来源时认路径」）。
 */
function rowDir(f: { folder?: unknown, domain?: unknown }): string {
  return f.folder === undefined || f.folder === null
    ? String(f.domain ?? '')
    : String(f.folder)
}

function availableName(stem: string, folder = ''): string {
  const where = String(folder ?? '')
  const taken = new Set(files.value
    .filter((f) => rowDir(f) === where)
    .map((f) => String(f.name ?? '').toLowerCase()))
  let name = `${stem}.md`
  for (let n = 1; taken.has(name.toLowerCase()); n++) name = `${stem} ${n}.md`
  return name
}

// ─── Obsidian 第三批（）：断链一键创建 / 正向链接 / 反链引用上下文 ─────────

/** 正向链接（Obsidian Outgoing links）：当前文档正文里的 [[目标]] 逐个解析，断链如实带 missing 标记 */
const outgoingLinks = computed<Array<{ target: string; name: string; title: string; missing: boolean }>>(() => {
  const body = detail.value?.body || ''
  if (!body) return []
  return extractWikiLinks(body).map((target) => {
    const hit = resolveKbTarget(target, kbIndex.value)
    return hit
      ? { target, name: hit.name, title: hit.title, missing: false }
      : { target, name: '', title: target, missing: true }
  })
})

/** 反链的正文缓存（懒加载）：列表接口已带 body 的直接用，不带才按需 kbGet 一次并缓存 */
const backlinkBodies = ref<Record<string, string>>({})
const backlinkCtxBusy = ref(false)

/** 反链引用上下文（Obsidian Backlinks 语义）：键 = 引用方文档名，值 =「引用我的那一行」。
 *  正文来源 = 列表自带 body ∪ 懒加载缓存；两处都没有就**不给这个键**（界面如实退化成只显文件名，
 *  绝不凭文件名编造引用行）。语法真相源在 lib/kb-links.ts 的 backlinkContextOf。 */
const backlinkCtx = computed<Record<string, string>>(() => {
  const self = activeName.value
  if (!self) return {}
  const index = kbIndex.value
  const out: Record<string, string> = {}
  for (const f of backlinks.value) {
    const body = String((f as { body?: string }).body || backlinkBodies.value[f.name] || '')
    if (!body) continue
    const ctx = backlinkContextOf(body, self, index)
    if (ctx) out[f.name] = ctx
  }
  return out
})

/** 给「清单不带正文」的引用方补拉一次正文；单篇失败留空占位（面板降级只显文件名，不阻塞阅读）。
 *  口按**此刻那一片**取：任务书那一档的引用方也是任务书，打知识库那个口读不回来（表现是
 *  反链面板在任务规划链那一档只剩文件名、没有引用行，而界面不说为什么 —— 2026-10-10 接
 *  「阅读文档替代任务详情」时现出来的同一条分叉，与 select / peekDoc 那两处同一个判据）。 */
async function loadBacklinkCtx(): Promise<void> {
  const self = activeName.value
  if (!self) return
  const todo = backlinks.value.filter(
    (f) => !String((f as { body?: string }).body || '') && backlinkBodies.value[f.name] === undefined,
  )
  if (!todo.length) return
  backlinkCtxBusy.value = true
  try {
    const next = { ...backlinkBodies.value }
    for (const f of todo) {
      try {
        const d = await (kbFolder.value === 'tasks'
          ? taskDocGet(cfg, f.name)
          : kbGet(cfg, f.name, scopeOpts())) as Record<string, unknown>
        next[f.name] = String(d?.body || '')
      } catch {
        next[f.name] = ''
      }
    }
    backlinkBodies.value = next
  } finally {
    backlinkCtxBusy.value = false
  }
}

// 换文档 / 反链集合变化（含切库刷新清单）时补拉引用行；纯失败静默，不影响阅读主链路
watch([activeName, backlinks], () => { void loadBacklinkCtx() }, { immediate: true })

/** 共享创建路径：唯一入口走 availableName+kbCreate+load+select（新建笔记与断链创建共读，§0 硬规则 2） */
async function createByTitle(
  t: string,
  body: string,
  extra?: { props?: Record<string, unknown>; tags?: string[]; domain?: string },
): Promise<string | null> {
  if (kbReadOnly.value) { error.value = TASKS_READONLY_WHY; return null }
  if (!t.trim()) return null
  saving.value = true
  try {
    const domain = String(extra?.domain ?? '').trim()
    const stem = noteFilenameFromTitle(t).replace(/\.md$/, '')
    const filename = availableName(stem, domain)
    // 从 Base 表里新建时会带 props / tags 进来：tags 走这一条口合并（服务端再并一次归属标签）
    const tags = Array.from(new Set([...(extra?.tags || [])]))
    // 先把这一行摆上屏，**再**发请求。参照物的树本来就在内存里，点完立刻有这一行；
    // 上一版是 POST 之后才插，于是那一行仍要等一个网络往返（4361 篇的库上屏上实测 ~7.5 秒），
    // 这几秒里"就地改名"那一格还不存在，人立刻打的字就丢了 —— 表现又是"点了没反应"那一族。
    // 插的是**我们自己要求服务端写的那两个值**（filename / domain），不是猜出来的名字；
    // POST 真失败就把这一行原样撤回（回到"本来没有这一行"，而不是留一行点不开的假档）。
    const shard = curLane()
    const before = filesS.value[shard]
    const optimistic = {
      name: filename, title: t, category: 'note',
      ...(domain ? { domain, folder: domain } : { folder: '' }),
      tags, aliases: [], inlineTags: [], links: [],
    }
    if (!before.some((x) => x.name === filename)) filesS.value[shard] = [...before, optimistic]
    try {
      await kbCreate(cfg, {
        filename, title: t, body, category: 'note',
        ...(tags.length ? { tags } : {}),
        ...(domain ? { domain } : {}),
        ...(extra?.props && Object.keys(extra.props).length ? { props: extra.props } : {}),
        ...scopeOpts(),
      })
    } catch (e) {
      filesS.value[shard] = before
      error.value = e instanceof Error ? e.message : String(e)
      return null
    }
    await load()
    // 服务端按白名单可能改名（那一条判据在服务端 `safeKbName`）：在刷新后的清单里按名/题认人。
    // 认不出时**再读一次**：写盘与清单扫描之间有缓存/去抖（`fs.watch` 的 rev 一 bump 才丢扫描缓存），
    // 2026-10-16 离盘实测撞过 —— POST 成功、盘上真有 `未命名.md`，而这一次 `load()` 回的是旧清单。
    let created = files.value.find((f) => f.name === filename || f.title === t)
    if (!created) {
      await new Promise((r) => setTimeout(r, 350))
      await load()
      created = files.value.find((f) => f.name === filename || f.title === t)
    }
    if (!created) {
      // 还认不出：POST 已经成功（没抛），所以**盘上确实有这一篇** —— 这时候把已知的那一行摆回去并
      // 正常打开它，比"报一句错然后什么都不做"更说得通；同时如实讲清单读数还没跟上。
      if (!files.value.some((x) => x.name === filename)) files.value = [...files.value, optimistic]
      notice.value = `已建「${filename}」，清单读数还没跟上（这一库很大）—— 已按写入时那个名字打开，稍后重读会自动对上`
      created = optimistic
    }
    await select(created.name, String(created.folder ?? ''))
    // 回的是**这篇文档在知识根里的路径**（白板那侧要拿它当 file 卡的 `file` 值）
    const folder = String(created.folder ?? '')
    return folder ? `${folder}/${created.name}` : String(created.name)
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
    return null
  } finally {
    saving.value = false
  }
}

/**
 * 「新建笔记」那一条口（参照物 `fileManager.createNewMarkdownFile` + `labelUntitledFile`）：
 * **立刻建一个 `未命名.md`（重名就 `未命名 1.md`）并打开它**，正文是空的 ——
 * 不是一张要先填三格再点「保存新建」的表单。参照物建完之后紧接着做的是
 * `openFile(f, {state:{mode:"source"}, eState:{rename:"all"}})`，也就是**名字就地可选可改**；
 * 所以这一条只回那一篇的名字与目录，改名与回显交给清单那一侧（`startDocRename` + `reveal`）。
 *
 * 落点：默认库根（参照物的 `newFileLocation` 默认就是 `root`），从目录那一行进来时才给 `domain`
 * —— 那是他那侧「右键某个文件夹 → New note」的同一条，不是另一种行为。
 */
async function createUntitledNote(domain = ''): Promise<{ name: string, folder: string } | null> {
  const where = String(domain ?? '').trim()
  const name = availableName(UNTITLED_FILE, where)
  const path = await createByTitle(name.replace(/\.md$/, ''), '', where ? { domain: where } : {})
  if (!path) return null
  const at = path.lastIndexOf('/')
  return at < 0 ? { name: path, folder: '' } : { name: path.slice(at + 1), folder: path.slice(0, at) }
}

/**
 * 新建一份 Base 视图文件（`.base`）：文件列表那颗「新建 Base」= Obsidian 的 New base。
 * 名字（前缀 + 号取盘上最大值）与起手模板都走既有判据：命名 `kb-new-name.ts`、模板吃
 * `/api/knowledge/bases` 交回来的那一份，不在这儿另写一套。
 * 建完发一个窗口级信号：已经挂着的 Base 板重列并切到这一份（否则"建了但看不见"）。
 */
async function createBaseView(): Promise<{ ok: boolean; name?: string; message: string }> {
  try {
    const r = await kbBases(cfg)
    const name = nextBaseName(r.bases || [], basePrefixOf('kb'))
    const text = r.starters?.kb || r.starter || ''
    const done = await kbBaseSave(cfg, { name, text }) as ApiResult & { message?: string }
    if (done?.ok === false) return { ok: false, message: String(done.message || '新建 Base 被拒') }
    notice.value = `已建 ${name} —— 在「Base 视图」里选中它`
    // 先留提示再发信号：板可能还没挂上（事件接不到），挂载后那一趟 loadList 会认领这枚提示
    markWantedBase(name)
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(KB_BASE_CREATED_EVENT, { detail: { name } }))
    }
    return { ok: true, name, message: `已建 ${name}` }
  } catch (e) {
    return { ok: false, message: isConnectFailure(e) ? describeBackendError(e).text : (e instanceof Error ? e.message : String(e)) }
  }
}

/** 断链一键创建（）：点未创建的 [[链接]] = 以该题为名建一篇并打开；空目标不建（不造无名垃圾文档） */
async function createMissingTarget(target: string): Promise<boolean> {
  const t = String(target ?? '').trim()
  if (!t) return false
  return !!(await createByTitle(t, `# ${t}\n\n（由 [[${t}]] 断链一键创建，待补充内容。）\n`))
}

// ─── 改名牵动全库（Obsidian rename）：先看影响，再落盘 ─────────────────────
// 为什么中间必须隔一次预览：改名不是改这一篇，是**跨全库重写别人的正文**。
// 一个按钮直接落盘 = 用户按下之前不知道会影响几篇、按之后也说不清改了什么（§1.6）。
// 服务端缺省就是试运行（），这里把它做成界面上看得见的一步，而不是替它默认写盘。
interface RenamePreview { to: string; title: string; rewritten: Array<{ file: string; count: number }>; left: string[]; message: string }
const renameOpen = ref(false)
const renameTo = ref('')
const renameBusy = ref(false)
const renameError = ref('')
const renamePreview = ref<RenamePreview | null>(null)

/**
 * 改名那一格 → 真正发出去的 `{ to, title }`：补 `.md`、**标题跟着文件名走**（判据只此一处，
 * 阅读板与清单两条改名口共用）。
 * 为什么标题必须跟着动：屏上显示的名字是 frontmatter 的 `title`（头部行内标题与文件列表
 * 都读它），只改文件名 = 「改完还是原来的名字」——正是用户 2026-11-09 报的那个 bug。
 * 参照物那边笔记名就是文件名，我们这边显示名是 title，所以两条一起改才等价于「改个名」。
 */
export function renameTargetOf(raw: string): { to: string; title: string } {
  const s = String(raw ?? '').trim()
  const to = s && !/\.md$/i.test(s) ? `${s}.md` : s
  return { to, title: to.replace(/\.md$/i, '') }
}

function renameStart(): void {
  if (kbReadOnly.value) return
  if (!activeName.value) return
  renameOpen.value = true
  renameTo.value = activeName.value
  renamePreview.value = null
  renameError.value = ''
}

function renameCancel(): void {
  renameOpen.value = false
  renamePreview.value = null
  renameError.value = ''
}

async function runRename(dryRun: boolean): Promise<ApiResult & { rewritten?: Array<{ file: string; count: number }>; left?: string[]; message?: string } | null> {
  const from = activeName.value
  if (!from) return null
  const target = renameTargetOf(renameTo.value)
  if (!target.to) { renameError.value = '名字不能为空'; return null }
  renameBusy.value = true
  renameError.value = ''
  try {
    const r = (await kbRename(cfg, {
      from,
      to: target.to,
      title: target.title,
      dry_run: dryRun,
    })) as ApiResult & { rewritten?: Array<{ file: string; count: number }>; left?: string[]; message?: string }
    if (!r || r.ok === false) renameError.value = String(r?.message || r?.error || '改名被拒绝')
    return r
  } catch (e) {
    // 拒因走的是 HTTP 400/404 的抛错路（restFetch 对非 2xx 抛，并把响应体尾巴带进 message）——
    // 那句话里有服务端的 reason 与 message，原样给人看，不折成「操作失败」。
    // 只有**连接层**失败（后端没起 / 超时）才翻成「连不上本地后端 …」：`Failed to fetch` 不是人话。
    renameError.value = isConnectFailure(e)
      ? describeBackendError(e).text
      : (e instanceof Error ? e.message : String(e))
    return null
  } finally {
    renameBusy.value = false
  }
}

/** 试运行：数出「会重写几篇几处、有没有留下旧写法」，摆给人看过才允许应用 */
async function renamePreviewRun(): Promise<void> {
  const r = await runRename(true)
  if (!r || r.ok === false) { renamePreview.value = null; return }
  const target = renameTargetOf(renameTo.value)
  renamePreview.value = {
    to: target.to,
    title: target.title,
    rewritten: r.rewritten ?? [],
    left: r.left ?? [],
    message: String(r.message ?? ''),
  }
}

async function renameApply(): Promise<void> {
  const p = renamePreview.value
  if (!p) {
    renameError.value = '要先看一遍影响才能应用 —— 这一步会改到其他文档的正文'
    return
  }
  const target = renameTargetOf(renameTo.value)
  if (p.to !== target.to || p.title !== target.title) {
    renameError.value = '名字在预览之后又改了 ⇒ 那份预览说的已经不是这一件事，请重新预览'
    return
  }
  const wanted = p.to
  const lane = curLane()
  const folder = String(activeFolderS.value[lane] ?? '')
  // 落盘前先把手上那份草稿写回旧名（改名之后旧名就没了，晚一步存会 404）
  await flushAutoSave()
  const r = await runRename(false)
  if (!r || r.ok === false) return
  renameCancel()
  await load()
  // 按 name + folder 认人：同名跨目录不会把阅读器指到另一篇上去
  if (files.value.some((f) => f.name === wanted && String(f.folder ?? '') === folder)) {
    await selectIn(lane, wanted, folder)
  }
  notice.value = `已改名为 ${wanted}`
}

// ─── 清单那一行的两件事：复制双链 / 删除（Obsidian 文件浏览器的右键菜单）─────────
// 为什么放 store 而不是板块里：删与复制都是**跨库**的动作（改的是盘上那篇与全库的链接图），
// 而板块随时可能有两块（一张图上摆两个文档库）—— 判据与落点住在这一份单例里，两块板说的才是同一句话。
const deleting = ref(false)

/**
 * 复制这一篇的双链。链接文本的取法（按文件名不按标题）住 `wikiLinkTextOf` 一处 ——
 * 那里写着为什么按标题复制会在"改标题"那天当场断。
 *
 * 成功与失败**都必须说话**：`navigator.clipboard` 在非安全上下文/被拒权限时是 undefined，
 * 而 writeText 也会 reject（用户按了复制却什么都没进剪贴板，界面闭口不谈就是假成功）。
 */
/** 参数收得很宽是有意的：清单那一行给的是整份 KbFile，图上那颗点只有名字与标题 ——
 *  链接文本的判据仍是 wikiLinkTextOf 那一份，不因为来路不同就多写一遍 [[…]] 的拼法 */
async function copyWikiLink(row: { name?: string; title?: string }): Promise<void> {
  const text = wikiLinkTextOf(row)
  if (!text) {
    notice.value = '这一篇没有可复制的链接（文件名与标题都是空的）'
    return
  }
  try {
    if (!navigator.clipboard) throw new Error('这个上下文没有剪贴板')
    await navigator.clipboard.writeText(text)
    notice.value = `已复制 ${text} —— 按文件名写的：改名会跟着重写，改标题也不会断`
  } catch (e) {
    notice.value = `复制失败：${e instanceof Error ? e.message : String(e)} —— 上面那串字可以自己抄：${text}`
  }
}

/**
 * 删除这一篇（先确认，再删，再让**其余文档**指向它的 [[双链]] 当场变断链 ——
 * 服务端 DELETE 之后会 rebuildKbLinks，所以断链是真的会发生的后果，那句话要写在确认里而不是事后）。
 *
 * 确认走全应用那一份浮层（`askConfirm`）：**不用 window.confirm** —— 它在 Electron 里恒回 null，
 * 按下去"什么都没发生"正是本仓数的那一族（标了不生效），而这块板的界面就跑在壳里。
 */
async function deleteDoc(row: KbFile, skipAsk = false): Promise<void> {
  const name = String(row?.name ?? '')
  if (kbReadOnly.value) { error.value = TASKS_READONLY_WHY; return }
  if (!name || deleting.value) return
  // 目录必须跟着走：这一库里同名可以跨目录并存（现扫 18 组），而服务端对"同名多篇而没带目录"
  // 的删除一律 409 拒（`ambiguous_filename`）—— 不带的那一支表现是"同名两篇的档根本删不掉"。
  const folder = typeof row?.folder === 'string' ? row.folder : ''
  if (!skipAsk) {
    const go = await askConfirm({
      title: `删除「${row.title || name}」？`,
      body: '盘上这一篇会被移除，指向它的 [[双链]] 会变成断链（这一步不可撤销）。',
      cta: '删除',
      destructive: true,
    })
    if (!go) return
  }
  deleting.value = true
  try {
    const r = await kbDelete(cfg, name, { ...scopeOpts(), folder })
    if (!r || r.ok === false) throw new Error(r?.message || r?.error || '删除被拒绝')
    notice.value = `已删除 ${name}（引用它的链接现在会是断链）`
    await load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    deleting.value = false
  }
}

async function exportArchive() {
  try {
    const r = await archiveExport(cfg, 'knowledge', scopeOpts())
    const where = kbScope.value === 'agent'
      ? (kbAgents.value.find((a) => a.id === kbAgentId.value)?.label || kbAgentId.value)
      : kbScope.value === 'all' ? '统一库' : '全局'
    ;(await importToast()).showToast('success', `已导出 ${r.count} 篇${where}文档 → ${r.filename}`, 2800)
  } catch (e) {
    ;(await importToast()).showToast('error', `导出档案失败：${e instanceof Error ? e.message : String(e)}`, 3600)
  }
}

async function importArchive() {
  const picked = await pickAndParseArchive('knowledge')
  if (!picked.ok) {
    if (picked.error) (await importToast()).showToast('error', picked.error, 3600)
    return
  }
  if (!confirmArchiveImport('knowledge', picked.count, picked.doc)) return
  try {
    const r = await archiveImport(cfg, 'knowledge', picked.doc, scopeOpts())
    ;(await importToast()).showToast(r.ok === true ? 'success' : 'error', describeImportResult('knowledge', r), 4200)
    if (r.ok === true && (r.imported ?? 0) > 0) await load()
  } catch (e) {
    ;(await importToast()).showToast('error', `导入失败：${e instanceof Error ? e.message : String(e)}`, 3600)
  }
}

// ─── (C1) 源库(vault)导入：UI 侧只读铁律 = 本面板只有「读源目录→写精炼库」，
//     无任何源文件编辑/回写控件；预览仅计数与标题，不渲染原文编辑 ──────────────
const vaultOpen = ref(false)
const vaultPath = ref('')
const vaultBusy = ref(false)
const vaultStats = ref<VaultImportStats | null>(null)
const vaultRulesSource = ref('')

function vaultToggle() {
  vaultOpen.value = !vaultOpen.value
  vaultStats.value = null
}

async function vaultPreview() {
  const dir = vaultPath.value.trim()
  if (!dir) return
  vaultBusy.value = true
  try {
    const r = await kbVaultImport(cfg, { vault_dir: dir, dry_run: true }) as {
      ok?: boolean; error?: string; stats?: VaultImportStats; rules_source?: string
    }
    if (r.ok === false) {
      ;(await importToast()).showToast('error', `源库预览失败：${r.error || '未知错误'}`, 3600)
      vaultStats.value = null
    } else {
      vaultStats.value = r.stats || null
      vaultRulesSource.value = r.rules_source || ''
    }
  } catch (e) {
    ;(await importToast()).showToast('error', `源库预览失败：${e instanceof Error ? e.message : String(e)}`, 3600)
  } finally {
    vaultBusy.value = false
  }
}

async function vaultCommit() {
  const dir = vaultPath.value.trim()
  if (!dir) return
  vaultBusy.value = true
  try {
    const r = await kbVaultImport(cfg, { vault_dir: dir }) as {
      ok?: boolean; error?: string; imported?: number; updated?: number; stats?: VaultImportStats
    }
    if (r.ok === false) {
      ;(await importToast()).showToast('error', `源库导入失败：${r.error || '未知错误'}`, 3600)
      return
    }
    ;(await importToast()).showToast(
      'success',
      `源库导入完成：新增 ${r.imported ?? 0} 篇 / 更新 ${r.updated ?? 0} 篇（源目录零改动）`,
      4200,
    )
    vaultStats.value = r.stats || vaultStats.value
    await load()
  } catch (e) {
    ;(await importToast()).showToast('error', `源库导入失败：${e instanceof Error ? e.message : String(e)}`, 3600)
  } finally {
    vaultBusy.value = false
  }
}

/**
 * 当前在哪个仓库（Obsidian 的 vault）。落 localStorage：重启回到上次那一个。
 * ⚠ 读的时候带 typeof 守卫 —— 本文件在 node 环境的锁里也会被 import，
 *   模块顶层直接摸 localStorage 会让那一把锁整只起不来（本仓撞过"顶层读活页"那一族）。
 */
const VAULT_KEY = 'openaziya.kb.vault.v1'
const activeVaultId = ref<string>(typeof localStorage === 'undefined' ? KB_VAULT_ID : (localStorage.getItem(VAULT_KEY) || KB_VAULT_ID))
/** 仓库清单（「管理仓库」那一屏的数据，同一份判据）：store 里留一份，切库的开关与只读位都读它 */
const vaultRows = ref<KbVaultRow[]>([])
const vaultRowsBusy = ref(false)
/** 清单**自己**那句失败：不写进 `error`（那一格说的是"这一库的清单没读到"），
 *  否则一次仓库位读失败会把目录/清单那句真原因盖掉（本仓点名的"两个读数抢同一格"）。 */
const vaultRowsError = ref('')
async function refreshVaultRows(): Promise<void> {
  if (vaultRowsBusy.value) return
  vaultRowsBusy.value = true
  try {
    const rows = await fetchKbVaults(cfg)
    // `null` = 这份响应根本没带清单那一格 ⇒ **维持旧的那份**并说读不到。
    // 洗成空数组的表现是"库少了一枚、刚标的只读位也没了"，而这两件事都不会自己报错。
    if (rows) { vaultRows.value = rows; vaultRowsError.value = '' }
    else vaultRowsError.value = '仓库清单没读到（响应里没有那一格）：屏上这几枚还是上一次读到的'
    if (rows) pushVaultFlagToClient(laneVault(curLane()))
  } catch (e) {
    // 读不到清单就维持旧的那份，并让板上那句"不知道"由消费者判 —— 静默当"只有主库"是假话
    error.value = `仓库清单没读到：${e instanceof Error ? e.message : String(e)}`
  } finally {
    vaultRowsBusy.value = false
  }
}
/** 把当前那一枚仓库的只读位推给客户端（任务规划链按知识库那条口算，它自己的写口在 /api/tasks*） */
function pushVaultFlagToClient(vault: string = activeVaultId.value): void {
  const id = vault === TASK_VAULT_ID ? KB_VAULT_ID : vault
  const hit = vaultRows.value.find((v) => v.id === vault)
  setKbVault(id, { readonly: hit ? hit.readonly : id !== KB_VAULT_ID })
}

/** 此刻这一条 lane 挂的那一枚仓库在清单里的那一行（读不到 = null，界面上那句"这一库只读"
 *  因此说得出一句完整的话：哪一枚、住在哪个路径）。 */
const curVaultRow = computed<KbVaultRow | null>(
  () => vaultRows.value.find((v) => v.id === laneVault(curLane())) || null,
)

/**
 * 「把这枚库放开写」那一句确认的三个字面。两处要用同一份（「管理仓库」那一屏的 ⋮、阅读器
 *  那句「这一库只读」旁边那一枚钮），所以措辞只在这里定义一遍（§0 硬规则 2）——
 *  同一句警告写两份，迟早一份说"可能正被 Obsidian 同时编辑"、另一份不说。
 */
export function vaultUnlockConfirm(name: string, path: string): { title: string; body: string; cta: string } {
  return {
    title: '把这枚仓库标为可写',
    body: `这样文件列表与文档阅读就能改「${name}」里的文件了（${path || '路径没读到'}）。这个目录可能正被 Obsidian 那边同时编辑 —— 确认过再开。`,
    cta: '标为可写',
  }
}

/**
 * 「让这一库可写」这一件动作的唯一落点：翻清单那一格 → 重取清单 → 把新位推给客户端 →
 * 手里那份草稿接着写下去。
 * 为什么四步连成一笔（用户 2026-10-17 第 3 条「我编辑外部的文件没办法保存…这个问题必须解决」）：
 *  ① 只翻清单不推客户端 = 屏上那枚钮当场失效，还得切一次库才生效（客户端那一层按这一格
 *     决定 PUT 走主库还是 `vault/doc`，也在发请求前按它自拒）；
 *  ② 翻完不补写 = 半件事。这一枚钮存在的理由就是"我刚打的字没落盘"，闸开了却还让人
 *     再按一次 Ctrl+S，下一次切页时那份草稿已经没了（这是他报的第二半句）。
 * ⚠ `refreshVaultRows` 有一条**在途即早退**（`vaultRowsBusy`），所以推客户端这一句不能只靠它：
 *   早退那一刻屏上那一行还是旧位，推过去就把刚翻开的闸又按回去。
 */
async function setVaultWritable(vault: string): Promise<{ ok: boolean; message?: string }> {
  if (!vault || vault === KB_VAULT_ID || vault === TASK_VAULT_ID) {
    return { ok: false, message: '内置那两枚仓库跟着当下的根走，没有只读这一格' }
  }
  let r: { ok?: boolean; message?: string }
  try {
    r = await kbVaultSetReadonly(cfg, vault, false) as { ok?: boolean; message?: string }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) }
  }
  if (r.ok === false) return { ok: false, message: String(r.message || '这一格改不动') }
  await refreshVaultRows()
  pushVaultFlagToClient(vault)
  // 只在这一片确实挂着没落下的字时才补这一发（没差就不发请求，免得凭空写一次盘）
  if (editing.value && !vaultReadOnlyOf(vault)
    && String(draftRaw.value ?? '') !== String(detail.value?.raw ?? '')) await flushAutoSave()
  return { ok: true }
}

/**
 * 「实时」那一条（2026-10-15 用户报：外部改了这边不更新，要切走再切回才看到）。
 * 三条口径，各有反向例在 kb-live.test.ts：
 *  ① 用户手里有**没落盘的改动**时绝不重读正文 —— 那等于把人家正在打的字换掉；只刷清单，
 *     并把"盘上变了"这句留给界面说；
 *  ② 连不上不装成"没变化"：退避再问，并把这一格标成 stalled（界面那句"没在盯盘"由它出）；
 *  ③ 这条路由**板子挂着**才开（refcount）：没人看的时候不挂着长连接，测试里也不空转。
 */
const liveRev = ref(0)
const liveState = ref<'off' | 'watching' | 'stalled'>('off')
const diskChangedAt = ref('')
let liveRuns = 0
/** 每一轮循环一个号：只有最新那一轮可以写状态。停掉再启动时，上一轮可能还卡在 20 秒的长轮询里，
 *  让它回来把状态改写成 `off`/`stalled` 就是"屏上那句与真的行为不一致"那一族。 */
let liveSeq = 0
const sleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms))
async function onDiskChanged(): Promise<void> {
  diskChangedAt.value = new Date().toTimeString().slice(0, 5)
  // ★ 监听叫起来时**读过的每条 lane 都要刷**，不只是此刻那一条。第 1 条那批把清单按节点分之后，
  // 「另一块板挂的是另一枚库」成了常态：只刷当前 lane = 那块板一直停在旧清单，而盘上已经变了
  // —— 用户那句"它不会更新"在新架构下的新形态。服务端那侧本来就把清单里每一枚仓库的路径
  // 都挂了监听（`/api/knowledge/rev` 把 `readVaults(...).map(v => v.path)` 交给 `ensureKbWatching`），
  // 所以缺的只有这一头。后台刷走 `quiet`：不动 loading、不动 error、不自动选篇。
  for (const l of Object.keys(loadedS.value)) {
    if (l !== curLane() && loadedS.value[l]) void loadFolder(l, true)
  }
  const dirty = editing.value && String(draftRaw.value ?? '') !== String(detail.value?.raw ?? '')
  const name = String(activeName.value || '')
  if (dirty) {
    // ★ 自己那一发：草稿还等于我们刚刚交出去的那份字 ⇒ 盘上变的就是这一版，不是"别处改过"
    if (selfWriteOf && String(draftRaw.value ?? '') === selfWriteOf) { void load(); return }
    notice.value = '盘上这一篇被别处改过：你手上的改动仍在草稿里（保存时会撞见冲突，不会静默覆盖）'
    void load()
    return
  }
  await load()
  // 重选用的目录**取刚读回来的清单**，不用改动前那一格：外部把这一篇搬去别的夹时，旧目录已经作废，
  // 拿它去指认会撞 409（那一发表面上就是"外部一改就报错"）。清单是这一次重读的盘，它说的才算。
  // 清单里认不出这一篇（外部删掉/改名）才退回旧目录 —— 那条路由 `selectIn` 的 notice 说话，不假装还在。
  const fresh = name ? files.value.find((x) => String(x.name) === name) : undefined
  if (name) await select(name, fresh ? String(fresh.folder ?? '') : activeFolder.value)
}
async function runLive(id: number): Promise<void> {
  const mine = () => id === liveSeq
  if (mine()) liveState.value = 'watching'
  while (liveRuns > 0) {
    let r: Awaited<ReturnType<typeof fetchKbRev>> | null = null
    try {
      r = await fetchKbRev(cfg, liveRev.value)
    } catch {
      if (!mine()) return
      liveState.value = 'stalled'
      await sleep(5000)
      continue
    }
    if (!mine() || liveRuns <= 0) break
    if (!r || typeof r.rev !== 'number') {
      // 回得不像样 = 这一问没真问到盘（旧后端、代理吞了）。说"停着"，不说"没变化"
      liveState.value = 'stalled'
      await sleep(5000)
      continue
    }
    liveState.value = 'watching'
    const changed = r.changed === true || r.rev > liveRev.value
    liveRev.value = r.rev
    if (changed) await onDiskChanged()
    // 服务端本来该把这一问挂住 20 秒；万一后面接的是个"立刻回没变化"的旧后端，
    // 没有这一拍就会变成一秒几千问的忙轮询
    else await sleep(1000)
    if (!mine()) return
  }
  if (mine()) liveState.value = 'off'
}
function startKbLive(): void {
  liveRuns += 1
  if (liveRuns === 1) { liveSeq += 1; void runLive(liveSeq) }
}
function stopKbLive(): void { liveRuns = Math.max(0, liveRuns - 1) }

/** 此刻在不在一个**只读**的仓库上？两枚内置仓库不算外部只读库（任务规划链那条另有自己的口径与句子）；
 *  清单还没读回来时按最保守的一档算：非内置 = 只读（fail closed —— 默认"能写"就是画一颗假开关给用户，
 *  他点下去会往知识库里写一篇他没要的档）。 */
const vaultReadOnlyOf = (vault: string): boolean => {
  if (vault === KB_VAULT_ID || vault === TASK_VAULT_ID) return false
  const hit = vaultRows.value.find((v) => v.id === vault)
  return hit ? hit.readonly : true
}
const vaultReadOnly = computed(() => vaultReadOnlyOf(activeVaultId.value))
/** **此刻那条 lane** 那枚仓库的只读位（不是全局那一枚）。两块板各挂各的库时，
 *  「这一屏写不写得动」必须跟着认领了 lane 的那一块走 —— 拿全局位判，会出现
 *  「在只读库的板上点了写、请求发到可写的主库」那种假成功。 */
const curVaultReadOnly = computed(() => vaultReadOnlyOf(laneVault(curLane())))
const VAULT_READONLY_WHY = '这一枚仓库挂着**只读**那一档（是人在「管理仓库」那一屏勾的保护档，不是"外部库改不动"）：所有写点在服务端就被挡回，一个字都不会改。要放开：管理仓库 → 这一行 ⋮ → 「标为可写」（不用重启，也不用重开这一屏）'
/** 换库 = 换数据源，清单必须重取；不重取就是"名字换了、屏上还是上一个库的文件" */
/** 一枚仓库落在哪一片：内置两枚各占一片，外部仓库都是"文件形状"⇒ 与知识库同一片（数据口不同）。 */
function setActiveVault(id: string, opts: { folderAlreadyMoved?: boolean } = {}): void {
    const next = String(id || KB_VAULT_ID)
    if (next === activeVaultId.value) return
    // 订阅是**幂等**的：通道若在这之前还没摆好（纯浏览器 / 壳还没注入），这一下补上
    ensureVaultChangeSubscribed()
    applyActiveVault(next, opts)
    // 往别的窗报一声（2026-11-11）：辅助窗切了库，主窗那一格也得跟着翻。
    // ⚠ 收到别窗那一格时**不许往回发**（`applyingRemote`）—— 回发 = 两扇窗来回甩，永不停。
    if (!applyingRemote) publishVaultChange(next)
}

/**
 * 库位跨窗同步（2026-11-11 用户实拍：「在仓库那一屏切了库，回主窗还是知识库」）。
 * 病根：切库只改**本窗**的内存 + localStorage ⇒ 另一扇窗的 `activeVaultId` 不会自己动
 * （localStorage 的 `storage` 事件在 file:// 下跨窗不可靠 ⇒ 走壳内那条 IPC 广播）。
 * 三条纪律：① 来源窗自己已经翻了，不回发；② 收到的那一窗要**真的应用**（不只是改个显示）；
 * ③ 纯浏览器环境没有这条通道 ⇒ 静默跳过，不许因此把整个 store 拖下水。
 */
type VaultChangeBridge = {
  publish?: (id: string) => void
  onChanged?: (cb: (id: string) => void) => (() => void) | void
}
function vaultChangeBridge(): VaultChangeBridge | undefined {
  if (typeof window === 'undefined') return undefined
  const e = (window as unknown as { electron?: { kbVaultChanged?: VaultChangeBridge } }).electron
  return e?.kbVaultChanged
}
/** 正在应用「别的窗报来的」那一格 ⇒ 这一格不许往回发（回音环） */
let applyingRemote = false
/** 订阅只做一次（重复订阅 = 一次广播进两遍 ⇒ 切库做两遍） */
let vaultChangeSubscribed = false
function publishVaultChange(id: string): void {
  try { vaultChangeBridge()?.publish?.(id) } catch { /* 没有通道就静默（本窗那一份已经翻了） */ }
}
/** 订阅「别的窗切了库」：收到就真的应用（内存 + 客户端那一层 + 那一屏的数据源） */
function ensureVaultChangeSubscribed(): void {
  if (vaultChangeSubscribed) return
  try {
    const off = vaultChangeBridge()?.onChanged?.((id: string) => {
      const next = String(id || '')
      if (!next || next === activeVaultId.value) return
      applyingRemote = true
      try { applyActiveVault(next) } finally { applyingRemote = false }
    })
    if (off) vaultChangeSubscribed = true
  } catch { /* 没有通道就静默 */ }
}

/** 「切库」真正发生的那一步（本地应用；`setActiveVault` 与「收到别窗那一格」共用这一份） */
function applyActiveVault(next: string, opts: { folderAlreadyMoved?: boolean } = {}): void {
    activeVaultId.value = next
  // 全局这一枚库位变了 ⇒ "此刻这一条 lane"跟着变（这一句是"切库"在 lane 那一层的落点；
  // 少了它，各板自己那份 lane 的读数会跟全局位说两套话）
  curVault.value = next
  // 换库 = 换一本书：历史不许跨书接（后退到另一枚库里的一篇，跳过去只会得到"这一库没这一篇"）
  resetPosTrail()
  // 这一句才是"切库"真正发生的地方：客户端那一层按这一格换读道路径，并把写口**当场拒**（不发请求）。
  // 少了它，管理那一屏点「打开」就只是把那一行点亮 + 重读**主库** —— 界面在说假话
  // （2026-10-15 实测：`vaults/open` 记了时间、行也高亮了，而请求里一个 vaultId 都没有）。
  // 客户端那一层只需要知道「知识库那条口 还是 某枚外部库」：任务规划链的数据走它自己那批口，
  // 把 'tasks' 交下去会让知识库那片被改成 vault/doc?vaultId=tasks（服务端直接拒），于是那片读空。
  // 只读位由清单那一格决定。清单里还不认识这一枚（刚挂进来的那一刻）就先等它读回来再定，
  // 不能拿 fail-closed 的默认值去挡用户刚添加的库 —— 那正是「每加一个都要回来问一次」的形状。
  const known = vaultRows.value.find((v) => v.id === next)
  if (known) setKbVault(next === TASK_VAULT_ID ? KB_VAULT_ID : next, { readonly: known.readonly })
  else void refreshVaultRows().then(() => pushVaultFlagToClient())
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(VAULT_KEY, next) } catch { /* 存不下也要切得动 */ }
  void refreshVaultRows()
  // 一枚仓库 = 一个数据源（用户 2026-10-15：文件列表的「可选」项统一成仓库，不再区分主库）。
  // 里面仍是两片各存各的状态（filesS / detailS 按片分，切回来不重读），这一句只把
  // "选哪一枚仓库"翻成"看哪一片"；同一片时走 load()，免得 claim() 里外两次重读清单。
  const wantFolder: KbFolder = next === TASK_VAULT_ID ? 'tasks' : 'kb'
  // 顶栏那一格切内置两枚时已经走过 `setFolder`（写节点参数 + 切片的唯一落点），这里就不该再读第二遍
  // —— 多一次重读不只是浪费：那把「切过去再切回来不许重读」的锁数的就是请求条数。
  if (!opts.folderAlreadyMoved) {
    if (kbFolder.value === wantFolder) void load()
    else void claim(laneKey(wantFolder, next))
  }
}
// 开机把这一格交给客户端：界面状态与它必须同源（上次停在某个外部库，这一次就还在那个库，且只读）。
// ⚠ 这里**不发**清单请求：模块顶层起一次网络请求 = 每个 import 到这一支的 node 用例都多一个
// 没人等的 Promise（本仓为同一件事写过一次假绿）。清单在第一次 `loadFolder` 时取。
setKbVault(activeVaultId.value)
// 订阅「别的窗切了库」（壳内那条广播；纯浏览器环境没有 ⇒ 静默跳过）。
ensureVaultChangeSubscribed()

/** 知识库 store 访问入口（模块级单例） */
export function useKbStore() {
  return {
    // state
    files, assets, others, hits, query, loading, error, activeName, activeFolder, detail, detailLoading,
    editing, draftRaw, saving,
    conflict,
    // 仓库（Obsidian 的 vault）：此刻在哪个库里 + 切过去 + 清单与只读位（切库开关要读这三格）
    activeVaultId, setActiveVault, vaultRows, vaultReadOnly, curVaultReadOnly, vaultRowsError, refreshVaultRows, listTruncated,
    curVaultRow, setVaultWritable,
    list, notice, vaultOpen, vaultPath, vaultBusy, vaultStats, vaultRulesSource,
    // 库归属作用域（全局 / 助手私有库）—— 判据仍在，但**不再由文件夹切换器驱动**
    kbAgents, kbScope, kbAgentId, kbScopeId,
    // 文件夹（这一屏在哪个文件夹：知识库 / 任务规划链）+ 该档是不是只读。
    // ⚠ 这一组是**运行时读数**（此刻那一片）；一块板要按自己那颗节点的参数渲染，走 `viewOf`。
    kbFolder, kbReadOnly, readonlyWhyOf, setKbFolder, claim, viewOf, curLane, laneVault, laneKey,
    // 阅读那一屏的前进 / 后退（参照物 `.view-header-nav-buttons`）与实时保存那句状态
    canPosBack, canPosFwd, posGo, posJump, pushPos, clearPosJump, resetPosTrail, posTrail, autoSavedAt, flushAutoSave,
    resetLane, focusReader, rememberReaderDoc, readerDocOf, activeReader, onDiskChanged,
    // 「实时」那一条：长轮询的开关与它此刻的状态（界面那句"没在盯盘"读的是 liveState）
    startKbLive, stopKbLive, liveState, diskChangedAt,
    // 盘上目录的三条真写口（建夹 / 移动 / 那一层的改名与删除）—— 板块走 `useKbStore()` 拿，
    // 不再各引一份模块函数
    createKbFolder, moveKbDocsTo, copyKbDocsTo, renameKbLayer, trashKbLayer, locateKbTarget, revealKbTarget,
    // 跨助手只读引用白名单（共享 ≠ 让渡所有权；服务端 data/kb-shares.json 为真相源）
    kbShares, sharesOpen, sharesBusy, sharesError,
    sharesReaderId, shareCandidates, isSharedWithSelf,
    // Obsidian 第二批: 标签索引 / 筛选 / 双链解析 / 反链
    tagFilter, tagIndex, shownList, activeInlineTags, backlinks, mdEnv,
    // Obsidian 第三批 (): 正向链接 / 反链引用上下文 / 断链一键创建
    outgoingLinks, backlinkCtx, backlinkCtxBusy, createMissingTarget,
    // Obsidian 第四批（本轮）：头部属性表 / 大纲 / 全库属性用量 —— 全部从 raw 现解，判据各一处
    // shownDoc = 「这一屏此刻看得见的那份字」的唯一答案（草稿优先），正文/属性表/写回坐标都从它出
    docProps, docHasFrontmatter, shownDoc, outline, propUsage,
    // 图片拖拽缩放显示层记忆（不回写原文）
    imgWidthOf, setImgWidth, docScrollMapWith, setDocScrolls,
    // 挂着的板数（清单要知道改名/编辑有没有落点那一屏；阅读器要知道侧栏那块板有没有摆）
    // 同一工厂出的两个读数：板在不在屏上这件事只该有一种读法
    readerBoards, noteReaderBoard,
    sidePanels, noteSidePanel,
    // 图谱重取的通知格（GraphCanvas 靠它做到「库一变更就自己重取」；此前 ref 在文件里涨、外面拿不到 = 消费者等一格没导出的东西）
    graphTick,
    // 改名牵动全库（预览 → 应用；没看过影响不落盘）。实现全在主干（本文件 732 / 744 那两段），
    // 上一笔只导出了六格 —— 这里补齐剩下四格，消费者与 ⑧ 那组用例取的是同一份实现，不另造。
    renameOpen, renameTo, renameBusy, renameError, renamePreview,
    renameStart, renameCancel, renamePreviewRun, renameApply, renameTargetOf,
    // 清单那一行的行内改名：与上面那几条**同一个口**（试运行 → 问过 → 落盘），只是不要求先摆着阅读板
    renameDocInline,
    // 清单那一行的两件事（Obsidian 文件浏览器右键菜单的落点）：复制双链 / 删除
    deleting, copyWikiLink, deleteDoc,

    // actions
    load, runSearch, select, startEdit,
    // 悬停预览（Page preview）：读另一篇的头几行，带按名的缓存
    peekOf, peekDoc, cancelEdit, saveEdit, clearConflict, writeDocProperty, createUntitledNote, createBaseView,
    activeAsset, activeAssetFolder, openAsset, openAssetIn, closeAsset,
    assetUrlOf: (name: string, folder = '') => kbAssetUrl(cfg, name, folder),
    // 「以某个标题建一篇」那一条口（Base 表里新建记录走的就是它，不另开第二条建档路）
    createByTitle,
    setTagFilter, openKbTarget, peekWantedJump, clearWantedJump, setKbScope, taskDocIdOf,
    // 大纲/任何「跳到这篇第 N 节」的入口：跨文档走 wantedJump，同文档走 jumpTick
    jumpTick, requestHeadingJump,
    loadShares, toggleShare,
    exportArchive, importArchive, vaultToggle, vaultPreview, vaultCommit,
  }
}