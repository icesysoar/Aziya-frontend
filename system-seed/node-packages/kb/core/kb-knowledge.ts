import type { ConnectionConfig, KbAgent, KbFile, KbSearchHit, KbScopeKind } from '../../../src/core-types.ts'
import type { BaseProblem, BaseRunResult } from './kb-base.ts'
// 操作符那份名单只有一个来源：求值器那一侧（lib/kb-base）。界面照着摆下拉，不自己抄一份 ——
// 抄的那一份哪天跟 compileExpr 认的不是同一批时，红的是用户存盘的定义。
export { FILTER_OPS, FILTER_FUNCS, filterOpsForKind, filterMenuForKind, filterFuncOf, filterLabelOf, type FilterOpChoice } from './kb-base.ts'
import { restFetch, type ApiResult } from '../../net/core/net-rest.ts'
// 写前置闸那一格住在单独的叶子里（不要在 rest.ts 上开新导出：那个模块被十来把锁整份 mock，
// 多一个名字就有一批用例链不上 ⇒ 0 test。叶子注的就是这件事）
import { restWriteGuard } from '../../net/core/net-rest-write-guard.ts'
import { KB_VAULT_ID, TASK_VAULT_ID, isBuiltInVaultId } from './kb-vault-ids.ts'
/**
 * 「当前在哪个库」这一格住在**这一层**，不住界面：清单里那条路径是服务端解析的（清单即 allowlist），
 * 前端只带 id。默认 `kb`（内置那枚知识库）⇒ 下面每一条路径都还是原来那条，行为逐字不变。
 *
 * 读口把路径换成 `/api/knowledge/vault/*`；写口只有接了的那几条跟着改道（保存 / 新建 / 删除 / 移动 / 建夹），
 * 打到主库那条写口就等于「在另一个库里点保存，结果往主库新写了一篇」，
 * 那是最坏的一类假成功（屏幕上看着对，盘上多了一篇没人在要的档）。
 */
let activeVaultId = KB_VAULT_ID
/** 这一枚仓库**能不能写**：只有清单知道（`readonly` 那一格），所以由 store 把读数交进来。
 *  默认 true（fail closed）：清单还没读回来时按最保守的一档算，宁可拒一句"先标为可写"，
 *  也不能悄悄把别人库里的文件改了或往知识库里写一篇没人在要的。 */
let activeVaultReadonly = true
export function setKbVault(id: unknown, opts: { readonly?: boolean } = {}): void {
  const next = String(id || KB_VAULT_ID)
  if (next !== activeVaultId) activeVaultReadonly = true
  activeVaultId = next
  if (typeof opts.readonly === 'boolean') activeVaultReadonly = opts.readonly
}
export function kbVaultReadonly(): boolean { return activeVaultReadonly }
export function kbVaultId(): string { return activeVaultId }
/** 是不是「知识库」那枚内置仓库（= 走原来那些口的唯一一档）；内置的另一枚是任务规划链 */
/** 这一次请求落在哪一枚仓库：`cfg.kbVaultId` 给了就用它，没给才用模块级那一枚（默认 ⇒ 行为逐字不变）。
 *  为什么由 cfg 带着走而不是先扭全局位再发请求：两张画布的同一域节点要能各挂各的库，
 *  而「改一枚全局位 + 异步发请求」在两只板并发时必然互相踩（用户 2026-10-16 第 1 条的根子就在这）。 */
function reqVaultId(cfg?: ConnectionConfig): string { return String(cfg?.kbVaultId || activeVaultId) }
function isKbVault(cfg?: ConnectionConfig): boolean { return reqVaultId(cfg) === KB_VAULT_ID }
/** 外部库那一档：读换路径（带 vaultId），主库时原样返回 */
function vaultReadPath(path: string, method = 'GET', cfg?: ConnectionConfig): string {
  if (isKbVault(cfg)) return path
  const [base, query = ''] = path.split('?')
  const q = new URLSearchParams(query)
  q.set('vaultId', reqVaultId(cfg))
  if (base === '/api/knowledge') return `/api/knowledge/vault/docs?${q.toString()}`
  if (base === '/api/knowledge/folders') return `/api/knowledge/vault/folders?${q.toString()}`
  if (base === '/api/knowledge/search') return `/api/knowledge/vault/search?${q.toString()}`
  if (base === '/api/knowledge/asset') return `/api/knowledge/vault/asset?${q.toString()}`
  if (base === '/api/knowledge/locate') return `/api/knowledge/vault/locate?${q.toString()}`
  // 写：只有这几条能改道到外部仓库那条口；改不动的原样交回，由下面的闸统一拒（不静默落到知识库里）
  const mm = String(method || 'GET').toUpperCase()
  if (mm !== 'GET' && mm !== 'HEAD') {
    if (base === '/api/knowledge') return `/api/knowledge/vault/doc?${q.toString()}`
    if (base === '/api/knowledge/folder') return `/api/knowledge/vault/folder?${q.toString()}`
    if (base === '/api/knowledge/folder/rename') return `/api/knowledge/vault/folder/rename?${q.toString()}`
    if (base === '/api/knowledge/folder/trash') return `/api/knowledge/vault/folder/trash?${q.toString()}`
    if (base === '/api/knowledge/rename') return `/api/knowledge/vault/rename?${q.toString()}`
    if (base === '/api/knowledge/copy') return `/api/knowledge/vault/copy?${q.toString()}`
    if (base === '/api/knowledge/move') return `/api/knowledge/vault/move?${q.toString()}`
    // 「在资源管理器里显示」不改盘一个字节，但它**要按这一库的根解路径**；不改道就会拿主库根
    // 去找外部库的文件 ⇒ 恒回 not_on_disk（阅读器"其它类型"那唯一的出口在外部库上死掉）。
    if (base === '/api/knowledge/reveal') return `/api/knowledge/vault/reveal?${q.toString()}`
    const w = /^\/api\/knowledge\/([^/]+\.md)$/.exec(base)
    if (w) { q.set('name', decodeURIComponent(w[1])); return `/api/knowledge/vault/doc?${q.toString()}` }
    return path
  }
  // `/api/knowledge/<档名>` ⇒ `/api/knowledge/vault/doc?name=<档名>`：服务端那条通配只吃一段，
  // 而外部库的档名本来就该按查询参数编一次（含中文与空格）
  const one = /^\/api\/knowledge\/([^/]+)$/.exec(base)
  // 这些名字**没有扩展名**，而真实的档名一律带 `.md` ⇒ 不会撞车；撞上了也只可能是我漏了一条命名口
  const RESERVED = ['vaults', 'vault', 'agents', 'export', 'import', 'graph', 'bases', 'canvases', 'shares', 'promote', 'maintain', 'search', 'folders', 'asset', 'locate', 'copy', 'move', 'decay', 'task-doc', 'todo']
  if (one && !RESERVED.includes(one[1])) { q.set('name', decodeURIComponent(one[1])); return `/api/knowledge/vault/doc?${q.toString()}` }
  return path
}
/** 写口在外部库上的统一拒因（**不发请求**）：调用方拿到的是同一份 ApiResult 形状，界面照旧说话。
 *  库位按**这一次请求**那一份判（`cfg.kbVaultId`），没带才退回模块级那一枚 —— 两只板并发各挂各的库时，
 *  拒因不许串到别人的库上。
 *  ⚠ 这里**不看**只读位：接进来的写口早已被 `vaultReadPath` 改道到 `/api/knowledge/vault/*`
 *  （那条口由服务端按清单的只读位挡），会走到这一句的只有「这一条还没接到外部仓库」的写口 ——
 *  放过它就会打到**主库**，正是这一句存在的理由（屏幕上看着对，盘上多写一篇没人要的档）。 */
export function vaultWriteBlocked(cfg?: ConnectionConfig): ApiResult | null {
  const vid = reqVaultId(cfg)
  if (vid === KB_VAULT_ID) return null
  if (vid === TASK_VAULT_ID) {
    return {
      ok: false, error: 'vault_source_elsewhere',
      message: '「任务规划链」这枚仓库的写走它自己那条口（/api/tasks/doc*，真相源 = 账本 board.json），知识库这条口不动它 —— 一个字都没写',
    }
  }
  return {
    ok: false, error: 'vault_read_only',
    message: `现在挂在「${vid}」这枚外部仓库上，而这一条动作还没接到外部仓库：一个字都没改，也没有写进知识库里。知识库这一域的写口（保存 / 新建 / 删除 / 移动 / 改名 / 复制 / 建夹 / 目录改名 / 目录移进回收档）都跟着换库了；没接的是这一条。若这一库在清单里被标为只读，请到「管理仓库」那一行把它标为可写。`,
  }
}
// 把这条拒因挂到唯一的出口上，覆盖**所有**知识库写口（保存 / 新建 / 删除 / 改名 / 移动 / 复制 /
// 建夹 / 改名夹 / 移进回收站 / 导入），而不是只挑几个 —— 漏一个就是一个假成功。
// 例外只有一条：`/api/knowledge/vaults*` 管的是**我们自己的清单**（挂哪个库进来、去掉哪条），
// 那是对本机配置文件的写，与盘上那个外部库无关，切着库也必须能改。
restWriteGuard.current = (path, method, cfg) => {
  if (isKbVault(cfg as ConnectionConfig)) return undefined
  if (method === 'GET' || method === 'HEAD') return undefined
  if (!path.startsWith('/api/knowledge')) return undefined
  if (path.startsWith('/api/knowledge/vaults') || path.startsWith('/api/knowledge/vault/')) return undefined
  // 「在文件管理器里选中」这一条虽然是 POST，但它**不动那个库一个字节**（只是叫系统打开看一眼），
  // 所以不算写口 —— 挡掉它，外部库里那篇的右键就少一项且说不出原因（那是"说了但没做"的镜像）。
  if (path.startsWith('/api/knowledge/reveal')) return undefined
  // Base 的三条**只读 POST** 也不算写口：query 是求值一张表、new 是问「这里新建一条该带什么」、
  // filter/expr 是把三格条件折成一条表达式 —— 三条都不落盘（落点判据见 routes-knowledge 那三段）。
  // 挡掉它们，切到外部库（人生仪表盘这类）时 Base 视图整张表出不来（客户端假拒，服务端其实答得出）。
  if (path === '/api/knowledge/bases/query' || path === '/api/knowledge/bases/new' || path === '/api/knowledge/bases/filter/expr') return undefined
  return vaultWriteBlocked(cfg as ConnectionConfig) ?? undefined
}
interface KbAgentsResp {
  agents?: KbAgent[]
}
/** 附件那一行（图 / 视频 / 音频 / pdf 四型，判据一处 lib/kb-asset-kinds.ts）—— 与 docs **并列**交回，
 *  不混进 files（图谱/双链/属性表都吃 files，把一张 png 当文档解析就是灌脏数据）。
 *  形状与 mock/kb-vault-read 那一份一致。⚠ 这一格从前只有 'image' 一个字面值 ⇒ 白板那颗"新建媒体"
 *  在数据侧就给不出视频/音频（修的就是这一格）。 */
export interface KbAssetRow { name: string; folder: string; kind: import("./kb-asset-kinds.ts").KbAssetKind }
/* 「其它文件」那一行（文本类 / 其它二进制，判据一处 lib/kb-asset-kinds.ts 的 kbListKindOf）——
 * 与 docs、assets 三份并列交回：它既不是能解析正文的文档，也不是四型媒体，混进哪一份都会让
 * 那边的读者按错误的类型去处理（图谱啃二进制、白板选件里冒出 zip）。 */
export interface KbOtherRow { name: string; folder: string; kind: import("./kb-asset-kinds.ts").KbOtherKind }
interface KbListResp {
  files?: KbFile[]
  assets?: KbAssetRow[]
  others?: KbOtherRow[]
}
interface KbUpdateBody {
  filename: string
  title?: string
  body?: string
  category?: string
  domain?: string
  tags?: string[]
  aliases?: string[]
  source?: string
  status?: string
  related?: string[]
  scope?: KbScopeKind
  agentId?: string | null
  /** 整篇原文（含 --- 头部）：源码/实时预览那条保存路交的就是它，服务端只改写变了的那几行 */
  raw?: string
  /** GET 时那份盘上文字的指纹。带上它 = 声明「我编辑的起点是这一版」，服务端不符就拒（409） */
  base_sha?: string | null
  /** 「我编辑的起点是那一篇」的那一份**原文**（外部改动时服务端据此做三方合并，判据 `lib/kb-merge.ts` 一处）。
   *  不带 = 没有可合的起点 ⇒ 服务端退回今天的「挡下并说清」，行为逐字节不变。 */
  base_raw?: string | null
  /** 冲突已经看过了，确认用我这一版覆盖（界面必须由人明确按一下，保存本身绝不默认覆盖） */
  force?: boolean
  [k: string]: unknown
}

export function kbAgents(cfg: ConnectionConfig): Promise<KbAgent[]> {
  return restFetch(cfg, '/api/knowledge/agents').then((r) => (r as KbAgentsResp).agents ?? [])
}

/** 本层唯一的读出口：主库时路径逐字不变；挂了别的库 ⇒ 换成 `/api/knowledge/vault/*` 那一条口。
 *  写**不经过**这里（每个写口自己先问 `vaultWriteBlocked()`），所以这一支不会把 POST 悄悄改道。 */
function kbFetch(cfg: ConnectionConfig, path: string, opts: NonNullable<Parameters<typeof restFetch>[2]> = {}): Promise<unknown> {
  return restFetch(cfg, vaultReadPath(path, String(opts.method || 'GET'), cfg), opts)
}

/** 最近一次 `kbList` 带回来的「这一库是不是只列了一部分」。扫描上限是**我们的**限制
 *  （参照物没有），所以这条读数必须能被界面读到；它只由那一条口写，别处不许再算第二份。 */
let lastListTrunc = { truncated: false, cap: 0 }
export function kbLastListTrunc(): { truncated: boolean; cap: number } { return lastListTrunc }
/** 同一次清单请求带回的附件名单（用户 2026-10-17 第 6 条：图片要能在文件列表里看见）。
 *  与 `kbLastListTrunc` 同一个理由：**一次请求读两份**，不分两趟问盘（两趟就会读到两份不一致的盘）。 */
let lastListAssets: KbAssetRow[] = []
export function kbLastListAssets(): KbAssetRow[] { return lastListAssets }
/** 同一次请求带回来的「其它文件」（2026-10-25：srt/json/py/zip 这些也要在列表里看得见）。
 *  仍然守「一次请求读三份」那条：文档、媒体、其它各一格，但来自**同一次**盘扫描。 */
let lastListOthers: KbOtherRow[] = []
export function kbLastListOthers(): KbOtherRow[] { return lastListOthers }

export async function kbList(
  cfg: ConnectionConfig,
  opts: { scope: KbScopeKind; agentId?: string | null } = { scope: 'global' },
): Promise<KbFile[]> {
  const q = new URLSearchParams()
  q.set('scope', opts.scope)
  if (opts.scope === 'agent' && opts.agentId) q.set('agentId', opts.agentId)
  const r = await kbFetch(cfg, `/api/knowledge?${q.toString()}`) as KbListResp & { truncated?: boolean; cap?: number }
  lastListTrunc = { truncated: r.truncated === true, cap: Number(r.cap ?? 0) }
  lastListAssets = Array.isArray(r.assets) ? r.assets : []
  lastListOthers = Array.isArray(r.others) ? r.others : []
  return r.files ?? []
}

/**
 * 附件（图片 / pdf）的取用 URL —— 只要**一条**拼法；白板 file 卡与笔记内嵌图都走这里。
 * 穿越与扩展名白名单的判据在服务端 `mock/kb-assets.ts`，不在前端重复（前端只负责整体编码一次，
 * 免得子目录里的图被拆成多段路径打到 `:filename` 通配上）。⚠ 必须带 `?token=`：`<img>` 的请求
 * **带不上 `Authorization` 头**而鉴权门对所有路由生效（只有 /api/health 免）—— 同形先例是
 * `agent-avatar.ts` 的 resolveAvatarSrc。2026-10-11 真浏览器量到：只拼 path 的版本卡上图全 401
 * → `@error` → 碎图被撤、屏上只剩文件名（撤是对的，但「只剩文件名」会被当成「图没做」）。
 */
export function kbAssetUrl(cfg: ConnectionConfig, name: string, from = ''): string {
  const q = new URLSearchParams({ name: String(name ?? '') })
  // `from` = 引用所在那篇文档的目录：参照物的相对路径是按**这一篇**算的（`![[子夹/图.png]]`）
  if (from) q.set('from', from)
  // 外部库的图走那条只读口：穿越与白名单判据仍在服务端同一片叶里，只是根换成清单里那条路径
  const base = isKbVault() ? '/api/knowledge/asset' : '/api/knowledge/vault/asset'
  if (!isKbVault()) q.set('vaultId', activeVaultId)
  const token = cfg.token ? `&token=${encodeURIComponent(cfg.token)}` : ''
  return `${cfg.httpBase}${base}?${q.toString()}${token}`
}

/**
 * 「按文件夹」这一档要的两条读/写口（2026-10-09 新目标：分类从标签换成盘上目录）。
 * `kbFolders` 单独一条而不是塞进 `kbList`：`kbList` 已有三个调用方（编译依赖、素材源、清单），
 * 为一个读数改它的返回形状 = 三处跟着改，那才是真的扩散。
 */
export function kbFolders(cfg: ConnectionConfig): Promise<string[]> {
  return kbFetch(cfg, '/api/knowledge/folders').then((r) => (r as { folders?: string[] }).folders ?? [])
}

/** 建一个库内目录。服务端撞名是**幂等回同一个**（不覆盖、不改人名），交回的 `folder` 就是树里那一格 */
export function kbCreateFolder(cfg: ConnectionConfig, name: string): Promise<ApiResult> {
  return kbFetch(cfg, '/api/knowledge/folder', { method: 'POST', body: { name } }) as Promise<ApiResult>
}

/**
 * 整棵子树改名 / 整棵搬进回收档（Obsidian 文件浏览器右键那两条的写口）。
 * 两条都必须带 `confirm: true` —— 服务端缺一条就点名拒（动的是别人的内容，没有"顺手一下"这一档）；
 * 拒绝的理由原样交回界面，不在这里翻译成一句笼统的"失败"。
 */
export function kbRenameFolder(cfg: ConnectionConfig, body: { from: string; to: string; confirm: true }): Promise<ApiResult> {
  return kbFetch(cfg, '/api/knowledge/folder/rename', { method: 'POST', body }) as Promise<ApiResult>
}
export function kbTrashFolder(cfg: ConnectionConfig, body: { from: string; confirm: true }): Promise<ApiResult> {
  return kbFetch(cfg, '/api/knowledge/folder/trash', { method: 'POST', body }) as Promise<ApiResult>
}

/**
 * 「这一格在盘上的哪儿」（参照物 = `adapter.getFullPath`，右键那两条 复制绝对路径 /
 * 在系统资源管理器中显示 都吃它）。请求里**只交库内的名字与目录**，
 * 绝对路径由服务端解 —— 客户端从不知道也不该知道自己的库根在哪（那才是任意读写的入口）。
 */
export function kbLocate(cfg: ConnectionConfig, q: { name?: string; folder?: string }): Promise<KbLocateResp> {
  const sp = new URLSearchParams()
  if (q.name) sp.set('name', q.name)
  if (q.folder) sp.set('folder', q.folder)
  return kbFetch(cfg, `/api/knowledge/locate?${sp.toString()}`) as Promise<KbLocateResp>
}
/** 让操作系统把那一格在文件管理器里选中（桌面端动作；非桌面端服务端如实回一句"开不出来"并仍给路径）
 *  ⚠ **外部库**额外把名字与目录放进查询串：那条口要按它自己的根解路径，而改道只看 path、看不到 body；
 *  主库仍走老形状（URL 逐字不变，body 带着），不为一个库把另一条路的形状也改掉。 */
export function kbReveal(cfg: ConnectionConfig, q: { name?: string; folder?: string }): Promise<KbLocateResp> {
  const sp = new URLSearchParams()
  if (!isKbVault(cfg)) {
    if (q.name) sp.set('name', q.name)
    if (q.folder) sp.set('folder', q.folder)
  }
  const qs = sp.toString()
  return kbFetch(cfg, `/api/knowledge/reveal${qs ? `?${qs}` : ''}`, { method: 'POST', body: q }) as Promise<KbLocateResp>
}
export interface KbLocateResp extends ApiResult { vaultRel?: string; abs?: string; exists?: boolean; isDir?: boolean; note?: string; message?: string }

/* ─── 仓库（Obsidian 的 vault）────────────────────────────────────────────────
 * 清单只说"有哪些库、各自能不能写"；库里有什么一律现读盘。
 * 前端**只交 id**，路径由服务端从清单解析 —— 清单就是 allowlist，
 * 把路径放进请求等于开放任意目录读写（唯一例外是"挂一个新目录进来"那一步）。 */
export interface KbVaultRow {
  id: string
  name: string
  path: string
  readonly: boolean
  addedAt?: string
  lastOpenedAt?: string
  missing?: boolean
  docs: number
  docsTruncated: boolean
}
export interface KbVaultResp extends ApiResult {
  vaults?: KbVaultRow[]; vault?: KbVaultRow;
  /** 「创建本地仓库」撞同名那一格专用：那一层目录**已在清单里** ⇒ `already`，并把重读回来的
   *  `vaults` 一起交回。界面上这一档说的该是"刚才那一下已经建好了"，而不是"这里不许建"。 */
  already?: boolean;
}

/** 读仓库清单。回 `null` = **这份响应里没有清单那一格**（读不到），与"清单真的是空的"（`[]`）是两件事：
 *  把前者洗成后者，屏上就是"用户的库凭空少一枚"，而那一枚的只读位也一起没了（本仓点名的假话形状）。 */
export function kbVaults(cfg: ConnectionConfig): Promise<KbVaultRow[] | null> {
  return restFetch(cfg, '/api/knowledge/vaults')
    .then((r) => (Array.isArray((r as KbVaultResp).vaults) ? (r as KbVaultResp).vaults as KbVaultRow[] : null))
}
/** 挂一个目录进来。`path` 只在"登记这一步"出现，之后一律用回来的 id */
export function kbVaultAdd(cfg: ConnectionConfig, v: { name: string; path: string; readonly?: boolean }): Promise<KbVaultResp> {
  return restFetch(cfg, '/api/knowledge/vaults', { method: 'POST', body: v }) as Promise<KbVaultResp>
}
/** 参照物那一档「创建本地仓库」：在 `parent` 下**新建**一层目录当仓库并登记（区别于只登记已有目录）。 */
export function kbVaultCreate(cfg: ConnectionConfig, v: { name: string; parent: string; readonly?: boolean }): Promise<KbVaultResp> {
  return restFetch(cfg, '/api/knowledge/vaults/create', { method: 'POST', body: v }) as Promise<KbVaultResp>
}
/** 问一句"盘上有没有被别处改过"（长轮询：服务端最多等 `wait` 毫秒，有变化立刻回）。
 *  失败**不**折成 `{rev:0}`：那会把"连不上后端"读成"盘上没变化"，界面就一直停在旧字上 ——
 *  而停在旧字上正是这一条要治的那件事。调用方自己退避重试。 */
export function kbRev(
  cfg: ConnectionConfig, since: number, wait = 20000,
): Promise<{ ok: boolean; rev: number; changed: boolean; reason?: string; watching?: number }> {
  const s = Math.max(0, Math.floor(Number(since) || 0))
  const w = Math.min(30000, Math.max(1000, Math.floor(Number(wait) || 20000)))
  return restFetch(cfg, `/api/knowledge/rev?since=${s}&wait=${w}`, { timeout: w + 10000 }) as Promise<{
    ok: boolean; rev: number; changed: boolean; reason?: string; watching?: number
  }>
}
/** 从列表移除 —— 服务端只改清单，**不动盘上一个字节**（反向例钉在 kb-vaults.test.ts ④） */
export function kbVaultForget(cfg: ConnectionConfig, id: string): Promise<KbVaultResp> {
  return restFetch(cfg, '/api/knowledge/vaults/forget', { method: 'POST', body: { id } }) as Promise<KbVaultResp>
}
export function kbVaultSetReadonly(cfg: ConnectionConfig, id: string, readonly: boolean): Promise<KbVaultResp> {
  return restFetch(cfg, '/api/knowledge/vaults/readonly', { method: 'POST', body: { id, readonly } }) as Promise<KbVaultResp>
}

/**
 * 改一枚仓库的**标签**（只改清单里那一格；路径与盘上内容一个字节都不动）。
 * 从前清单里的 `name` 没有写口 ⇒ 界面那颗「重命名仓库…」按下去只是退出编辑态（2026-11-11 实拍）。
 */
export function kbVaultRename(cfg: ConnectionConfig, id: string, name: string): Promise<KbVaultResp> {
  return restFetch(cfg, '/api/knowledge/vaults/rename', { method: 'POST', body: { id, name } }) as Promise<KbVaultResp>
}

export function kbVaultOpen(cfg: ConnectionConfig, id: string): Promise<KbVaultResp> {
  return restFetch(cfg, '/api/knowledge/vaults/open', { method: 'POST', body: { id } }) as Promise<KbVaultResp>
}

/**
 * 把若干篇**移到库内另一个真目录**（只换目录不换文件名 ⇒ `[[双链]]` 不动）。
 * 逐条结果必须带回来：批量里"8 成 2 败"只报一句"完成"就是拿成功盖住失败。
 */
export function kbMoveDocs(
  cfg: ConnectionConfig,
  moves: Array<{ name: string, folder: string, from?: string }>,
): Promise<ApiResult> {
  return kbFetch(cfg, '/api/knowledge/move', { method: 'POST', body: { moves } }) as Promise<ApiResult>
}

/**
 * 把**操作系统**拖进来的文本档交进那条**早就在**的导入口（`POST /api/knowledge/import`）。
 * 载荷键名是后端自己读的那一格（`IO_LIST_KEYS.knowledge` = `docs`），每条要 `filename` + `body`；
 * 判重/改名/拒收与落盘全在后端那一份判据里 ⇒ 客户端不拼路径、不写字节，也就没有路径穿越面。
 * 账 （二进制附件那一档要的是字节写入口，还没批，不走这里）。
 */
export function kbImportDocs(
  cfg: ConnectionConfig,
  docs: Array<{ filename: string, body: string, title?: string }>,
): Promise<ApiResult> {
  return kbFetch(cfg, '/api/knowledge/import', { method: 'POST', body: { docs } }) as Promise<ApiResult>
}

/**
 * 把若干篇**复制**进库内某个真目录（参照物 `adapter.copy` + `getAvailablePath`：字节照搬，
 * 撞名换名 `笔记.md → 笔记 1.md`，**不覆盖也不动源文件**）。与移动同一条形状：逐条结果原样交回。
 */
export function kbCopyDocs(
  cfg: ConnectionConfig,
  copies: Array<{ name: string, folder: string, from?: string }>,
): Promise<ApiResult> {
  return kbFetch(cfg, '/api/knowledge/copy', { method: 'POST', body: { copies } }) as Promise<ApiResult>
}

/* ─── 任务规划链那一档：「文件列表 / 文档阅读」两块板的**第二个数据源** ──────────
 * 同一块板读两个域（用户 2026-10-08 裁定：切换器只留一级 = 知识库 / 任务规划链）。
 * 两域共用一份形状是硬要求 —— 形状一分开，板里就得长出一堆「这是不是任务书」的分叉，
 * 那等于把两域的差别搬进界面，而不是消掉它。所以这里交回的是 `KbFile` / `KbSearchHit`
 * 那两份现有类型，不是新造一份「任务书清单」类型。
 * 任务书在板里的写口只有 `taskDocEdit` 那一条（= `/api/tasks/doc/edit`，同一份文件不长第二条口）；
 * 知识库那一档走 `kbUpdate`。两域的形状仍是同一份。 */
interface TaskDocsResp {
  files?: KbFile[]
  unreadable?: string[]
  scanned?: number
  dropped?: number
  error?: string
}

/** 任务书 → 文档名（`b.md` ⇒ `b`）。服务端 id 白名单只认裸卡号，剥扩展名这一处只在前端。 */
export function taskDocIdOf(name: string): string {
  return String(name ?? '').trim().replace(/\.md$/i, '')
}

export function taskDocsList(cfg: ConnectionConfig, term = ''): Promise<KbFile[]> {
  const q = new URLSearchParams()
  if (term) q.set('q', term)
  const suffix = q.toString() ? `?${q.toString()}` : ''
  return restFetch(cfg, `/api/tasks/docs${suffix}`).then((r) => (r as TaskDocsResp).files ?? [])
}

/** 字面检索（与 `kbSearch` 的 literal 同口径）：交回 KbSearchHit，store 那份 `list` 不改动就能吃 */
export function taskDocsSearch(cfg: ConnectionConfig, term: string): Promise<KbSearchHit[]> {
  return taskDocsList(cfg, term).then((files) => files.map((f) => ({
    filename: f.name,
    title: f.title,
    domain: f.domain,
    score: 1,
  })))
}

/**
 * 读一篇任务书的**整篇**（统一阅读器用）。
 * 交回的是服务端原样（含 `raw` / `raw_sha` / `body` / `title`）：store 的 `toDetail`
 * 本来就是吃这个形状的（它按 `raw` 在不在判 `rawSource`），多带几个任务书字段只是属性表上
 * 多几行 —— 那几行本来就是这份文件头里真写着的。
 */
export function taskDocGet(cfg: ConnectionConfig, name: string): Promise<ApiResult> {
  const id = encodeURIComponent(taskDocIdOf(name))
  return restFetch(cfg, `/api/tasks/doc?id=${id}`) as Promise<ApiResult>
}

/**
 * 任务书**唯一**那条写口（用户 2026-10-10 第 7 条：任务详情那一屏已被文档阅读替代 —— 替代要成立，
 * 那一屏就得写得动，而写的还是这一条口，不是给任务书开第二条）。
 * `raw` = 整篇原文（阅读器的编辑 / 源码视图、属性表改一格的落盘都交这份字）；
 * `base_sha` = 「我编辑的起点是这一版」，盘上不是那一版就被 409 挡下（与 `kbUpdate` 同形状）；
 * `confirm` 恒 true —— 这份文件是施工图，覆盖一次就没了，所以显式下笔不是可选项。
 */
export function taskDocEdit(
  cfg: ConnectionConfig,
  body: { id: string; confirm: true; raw?: string; base_sha?: string | null; base_raw?: string | null; force?: boolean },
): Promise<ApiResult> {
  return restFetch(cfg, '/api/tasks/doc/edit', { method: 'POST', body }) as Promise<ApiResult>
}

export function kbSearch(
  cfg: ConnectionConfig,
  opts: { q: string; mode: 'literal' | 'semantic'; scope: KbScopeKind; agentId?: string | null },
): Promise<KbSearchHit[]> {
  return kbSearchRaw(cfg, opts).then((r) => r.results ?? [])
}

/** nodes-72: 完整形态（results + method_used/degraded 三层降级如实上报）
 *  query_help 是**服务端**那份"这条查询支持哪些写法"（mock/knowledge-runtime 的 KB_QUERY_HELP）：
 *  界面照它摆，别在前端另抄一份 —— 这里加了一个操作符而前端那份列表不会自己长出来。 */
export interface KbSearchRawResp {
  query?: string
  mode?: string
  scope?: string
  results?: KbSearchHit[]
  method_used?: string
  degraded?: string[]
  terms?: string[]
  query_help?: Array<{ syntax: string; means: string }>
}
export function kbSearchRaw(
  cfg: ConnectionConfig,
  opts: { q: string; mode: 'literal' | 'semantic'; scope: KbScopeKind; agentId?: string | null; topK?: number },
): Promise<KbSearchRawResp> {
  const q = new URLSearchParams()
  q.set('q', opts.q)
  q.set('mode', opts.mode)
  q.set('scope', opts.scope)
  if (opts.scope === 'agent' && opts.agentId) q.set('agentId', opts.agentId)
  if (opts.topK) q.set('top_k', String(opts.topK))
  // 切了库就必须跟着换道：拿主库的命中答另一个库的查询，屏上那句「N 处命中」就是假答案
  return kbFetch(cfg, `/api/knowledge/search?${q.toString()}`) as Promise<KbSearchRawResp>
}

/** nodes-74 (MS-10 B2): 关系子图数据源（mock 端 buildKbGraph 装配, 前端只做邻域/截断） */
export interface KbGraphNode {
  name: string
  /** 这一篇住在库内哪一层（缺省/'' = 库根）。从前服务端发了、客户端类型里没有这一格
   *  ⇒ 界面上任何"按目录"的判据（点开的是哪一篇、同名两篇怎么分）都无从下手。
   *  可选是因为**标签顶点与附件点没有这一格**（它们不是库里的某一篇文档）。 */
  folder?: string
  title: string
  domain: string
  score: number
  tags: string[]
  /** 头部属性名（与清单行 `propKeys` 同一份算法）。颜色组查询框的 `[property]` 候选就靠这一格 */
  propKeys?: string[]
}
export interface KbGraphData {
  nodes: KbGraphNode[]
  links: Array<{ source: string; target: string }>
  unresolved: string[]
  /** 这一库的扫描撞上了我们设的上限 ⇒ 图是从**不完整**的那批档算的（清单那侧早就是必填读数） */
  truncated?: boolean
  cap?: number
  /** 服务端那句原因（空图最常见的原因不在我们这一侧：那一库没有 md 档 / 路径已不在盘上） */
  note?: string
  vaultId?: string
  /** 同名跨目录被按文件名折成一颗的那些组（图谱这一层的身份律还没走完，先出声） */
  shadowed?: Array<{ name: string; folders: string[] }>
}
export function kbGraph(
  cfg: ConnectionConfig,
  opts: { scope: KbScopeKind; agentId?: string | null; source?: 'kb' | 'tasks'; vaultId?: string } = { scope: 'global' },
): Promise<KbGraphData> {
  const q = new URLSearchParams()
  q.set('scope', opts.scope)
  if (opts.scope === 'agent' && opts.agentId) q.set('agentId', opts.agentId)
  // `source=tasks` = 图的数据来源换成任务规划链那一批任务书（用户 2026-10-09 第 8 条）。
  // 不传 = 知识库，与旧行为逐字相同；连线判据在服务端同一份 `buildKbGraph`，这里不多带任何东西。
  if (opts.source && opts.source !== 'kb') q.set('source', opts.source)
  // 用户 2026-10-16 第 8 条(a) + 2026-10-17 第 2 条(b)：图谱要跟着「此刻挂的是哪一枚仓库」走，
  // 不是永远画主库。带 `vaultId` 时服务端读那一枚盘上的档（用**清单那一份读法** `kb-vault-read.vaultDocs`），
  // 认不出的 id 直接拒并说原因。
  // 优先次序只在这一处判：调用方（那块板）递了 `opts.vaultId` 就用它，没递才退回 cfg 上那一格
  //（旧调用与别的板一字不变）—— 两处各写一遍"谁赢"就是两份答案，迟早一边改一边不改。
  const wantVault = opts.vaultId !== undefined ? opts.vaultId : reqVaultId(cfg)
  if (wantVault && wantVault !== KB_VAULT_ID && wantVault !== TASK_VAULT_ID) q.set('vaultId', wantVault)
  return restFetch(cfg, `/api/knowledge/graph?${q.toString()}`) as Promise<KbGraphData>
}

export function kbGet(
  cfg: ConnectionConfig,
  filename: string,
  opts: { scope: KbScopeKind; agentId?: string | null; folder?: string | null } = { scope: 'global' },
): Promise<ApiResult> {
  const q = new URLSearchParams()
  q.set('scope', opts.scope)
  if (opts.scope === 'agent' && opts.agentId) q.set('agentId', opts.agentId)
  // 目录参与寻址（2026-10-10，#13）：盘上有 18 组跨目录同名档，而身份 = 文件名 ⇒ 不带目录就只能在
  // "扫到的第一篇"里认人。`null` 与 `''` 不是一回事：`null` = 调用方没指（退回按名字首见），
  // `''` = 明确指库根。这一格与写侧那条同源，判据住 `pickKbDocByFolder` 一处。
  if (typeof opts.folder === 'string') q.set('folder', opts.folder)
  return kbFetch(cfg, `/api/knowledge/${encodeURIComponent(filename)}?${q.toString()}`) as Promise<ApiResult>
}

export function kbCreate(
  cfg: ConnectionConfig,
  body: {
    filename: string
    title: string
    body: string
    category?: string
    domain?: string
    tags?: string[]
    aliases?: string[]
    source?: string
    status?: string
    related?: string[]
    scope?: KbScopeKind
    agentId?: string | null
    /** 从 Base 表里新建时带回来的那几个属性（服务端拥有的那几格会被挡并回话 rejected） */
    props?: Record<string, unknown>
  },
): Promise<ApiResult> {
  return kbFetch(cfg, '/api/knowledge', { method: 'POST', body }) as Promise<ApiResult>
}

export function kbUpdate(cfg: ConnectionConfig, filename: string, body: KbUpdateBody): Promise<ApiResult> {
  return kbFetch(cfg, `/api/knowledge/${encodeURIComponent(filename)}`, { method: 'PUT', body }) as Promise<ApiResult>
}

export function kbDelete(
  cfg: ConnectionConfig,
  filename: string,
  opts: { scope: KbScopeKind; agentId?: string | null; folder?: string } = { scope: 'global' },
): Promise<ApiResult> {
  const q = new URLSearchParams()
  q.set('scope', opts.scope)
  if (opts.scope === 'agent' && opts.agentId) q.set('agentId', opts.agentId)
  // 同名可以跨目录并存（现库里有 18 组）。服务端对**写了而没带目录**的删除一律 409 拒掉
  // （`ambiguous_filename`），所以调用方知道自己那一篇住在哪儿就必须带上 ——
  // 不带的那一支表现是"库里同名两篇的档永远删不掉"。空串 = 明确指库根，照发。
  if (typeof opts.folder === 'string') q.set('folder', opts.folder)
  return kbFetch(cfg, `/api/knowledge/${encodeURIComponent(filename)}?${q.toString()}`, { method: 'DELETE' }) as Promise<ApiResult>
}


/**
 * 改名牵动全库（Obsidian rename）。**缺省就是试运行**（dryRun 不为 false 时服务端一个字都不写），
 * 返回 { rewritten: [{file,count}], left: […], message } —— 界面必须先把这句话给人看过，
 * 再让他点"应用"（改名是跨全库的批量写，看不见影响就直接落盘 = 拿别人的文档当自己的草稿）。
 */
export function kbRename(
  cfg: ConnectionConfig,
  body: { from: string; to: string; title?: string; owner?: string; folder?: string; dry_run?: boolean },
): Promise<ApiResult & {
  rewritten?: Array<{ file: string; count: number }>
  left?: string[]
  scanned?: number
  dryRun?: boolean
  message?: string
  error?: string
}> {
  return kbFetch(cfg, '/api/knowledge/rename', { method: 'POST', body }) as never
}


/**
 * ：Obsidian Bases（统一库里的 `*.base` 视图定义）。
 * 类型直接引 `lib/kb-base.ts` 那一份（列/组/诊断的形状只在求值器那里定义一次）——
 * 在客户端重抄一遍 `BaseColumn` 就是第二份形状，加一个读数会只改一处而另一处静默缺字段。
 */
export interface KbBaseSummary {
  name: string
  /** 盘上原文（源码那一格编辑的就是它）；读不通时为空串 */
  raw: string
  /** 非空 = 这份文件在盘上而读不出，值就是原因（不拿空原文冒充「空的 Base」） */
  unreadable: string
  views: string[]
  formulas: string[]
  /** 名字 → 现有表达式（公式编辑器要把改前那一句 pre-fill 出来，不该让人先抄一遍）。
   *  可选：读不通的那一份没有映射，交回的是原因而不是猜一份空的。 */
  formulaExprs?: Record<string, string>
  /** 视图名 → 定义里现有的筛选行 + 那一份是不是行编辑器摊不开的形状（or/not 套嵌） */
  viewFilters?: Record<string, { rows: string[]; join?: 'and' | 'or'; opaque: boolean }>
  /** 视图名 → 定义里现有的排序行（`-名` 表降序；顺序就是裁决的先后） */
  viewSorts?: Record<string, string[]>
  /** 视图名 → 第五型 rollup 的那三格（哪一列做分布 / 哪一列判完成 / 哪些值算完成）。
   *  交回映射而不是让浏览器再解析一遍 `.base`：读法只许有 `parseBase` 一处。 */
  viewRollups?: Record<string, { prop?: string; doneProp?: string; done?: string[] }>
  /** 视图名 → 现有的样式四键（样式菜单要 pre-fill：卡宽/封面/宽高比/适配，Obsidian 同款存盘口径） */
  viewStyles?: Record<string, { image?: string; imageFit?: string; imageAspectRatio?: number; cardSize?: number }>
  problems: BaseProblem[]
}
/** 「新建了一份 .base」这件事的窗口级信号：文件列表建完 → 已经挂着的 Base 板重列并切过去。
 *  生产方（kb-store）与消费方（Base 板）都读这一枚，别各写各的字符串。 */
export const KB_BASE_CREATED_EVENT = 'aziya:kb-base-created'
/** 「把这份 .base 打开」：文件列表点了那一行 → Base 板前置并切过去。
 *  分两半接力：`markWantedBase` 留一枚提示（板还没挂时靠它在挂载后认领），
 *  事件负责叫醒**已经挂着**的板（它不必每次都在场）。 */
export const KB_OPEN_BASE_EVENT = 'aziya:kb-open-base'
let wantedBase = ''
export function markWantedBase(name: string): void { wantedBase = String(name ?? '').trim() }
export function takeWantedBase(): string { const n = wantedBase; wantedBase = ''; return n }

export interface KbBasesResp {
  ok?: boolean
  bases?: KbBaseSummary[]
  /** 全库篇数 —— 「N 个结果」旁边要说得出它是从多少篇里筛出来的 */
  docs?: number
  /** 新建时的起手内容（界面模板，不自动落盘）。旧键 = 知识库那一份，留着是给没跟上 starters 的调用方 */
  starter?: string
  /** 三档行来源各一份模板（键名与 Base 节点 `source` 那格 combo 的取值同一套） */
  starters?: Record<string, string>
}
export interface KbBaseQueryResp extends Partial<BaseRunResult> {
  ok?: boolean
  name?: string
  error?: string
  message?: string
  problems?: BaseProblem[]
}

export function kbBases(cfg: ConnectionConfig): Promise<KbBasesResp> {
  const v = reqVaultId(cfg)
  const qs = v && v !== KB_VAULT_ID ? `?vaultId=${encodeURIComponent(v)}` : ''
  return restFetch(cfg, `/api/knowledge/bases${qs}`) as Promise<KbBasesResp>
}

/** 保存一份 Base。名字不合白名单会带 message 回来（不静默回 ok:false 让人猜是哪一格坏了） */
export function kbBaseSave(cfg: ConnectionConfig, body: { name: string; text: string; vaultId?: string }): Promise<ApiResult> {
  return restFetch(cfg, '/api/knowledge/bases', { method: 'POST', body }) as Promise<ApiResult>
}

export function kbBaseDelete(cfg: ConnectionConfig, name: string, vaultId?: string): Promise<ApiResult> {
  const vq = vaultId && vaultId !== KB_VAULT_ID ? `&vaultId=${encodeURIComponent(vaultId)}` : ''
  return restFetch(cfg, `/api/knowledge/bases?name=${encodeURIComponent(name)}${vq}`, { method: 'DELETE' }) as Promise<ApiResult>
}

/**
 * 把界面上的排序 / 筛选 / 上限写进**那一项视图**的定义（Obsidian 的视图是存盘的）。
 * 只发意图，不发整份文本： splice 的判据在后端 lib/kb-base.ts 一处，
 * 前端自己拼 YAML 就是第二份写法，早晚和后端对不上。
 */
export function kbBaseViewSave(
  cfg: ConnectionConfig,
  body: { name: string; view: string; sortBy?: string[] | null; filters?: string | string[] | null; filtersJoin?: 'and' | 'or'; limit?: number | null; groupBy?: string | null; vaultId?: string; cardSize?: number | null; image?: string | null; imageFit?: 'contain' | null; imageAspectRatio?: number | null },
): Promise<ApiResult & { wrote?: string[]; views?: string[]; problems?: unknown[] }> {
  return restFetch(cfg, '/api/knowledge/bases/view', { method: 'POST', body }) as Promise<ApiResult & { wrote?: string[]; views?: string[]; problems?: unknown[] }>
}

/**
 * 「＋ 条件」那一行三格 ⇒ 一条表达式（判据在 lib/kb-base 的 buildFilterExpr 一处）。
 * 界面不自己拼串：拼第二份写法迟早和求值器对不上，而红的是用户存盘的那份定义。
 */
export function kbBaseFilterExpr(
  cfg: ConnectionConfig,
  body: { prop: string; op: string; value: string },
): Promise<ApiResult & { expr?: string }> {
  return restFetch(cfg, '/api/knowledge/bases/filter/expr', { method: 'POST', body }) as Promise<ApiResult & { expr?: string }>
}

/**
 * 公式列的结构化编辑（Obsidian 的 Base 里点那一列的表头就能改表达式）。
 * 和视图写回同一条口径：**只发意图，不发整份文本** —— 行级 splice、表达式先过求值器、
 * 删时把 `formula.X` 的引用一起摘干净，这些判据全在 lib/kb-base.ts 一处；
 * 界面自己拼一份 YAML 就是第二份写法，早晚和求值器对不上。
 */
export function kbBaseFormula(
  cfg: ConnectionConfig,
  body: { name: string; op: 'add' | 'set' | 'delete'; formula: string; expr?: string; view?: string; vaultId?: string },
): Promise<ApiResult & { wrote?: string[]; noop?: boolean; formulas?: string[]; formulaExprs?: Record<string, string>; problems?: unknown[] }> {
  return restFetch(cfg, '/api/knowledge/bases/formula', { method: 'POST', body }) as Promise<ApiResult & { wrote?: string[]; noop?: boolean; formulas?: string[]; formulaExprs?: Record<string, string>; problems?: unknown[] }>
}

/**
 * 那颗「＋ 视图」：把工具条上现成的排序 / 分组 / 筛选（加上名字与类型）存成**一项新视图**。
 * 与视图写回同一条口径 —— 只发意图，不发整份文本：views 是 list-of-maps，
 * 前端自己缩进一份 YAML 就是第二份写法，而最容易出错的地方恰恰是那层缩进。
 */
export function kbBaseViewAdd(
  cfg: ConnectionConfig,
  body: {
    name: string
    spec: { name: string; type?: string; order?: string[]; sortBy?: string[]; groupBy?: string; filters?: string; limit?: number }
    vaultId?: string
  },
): Promise<ApiResult & { wrote?: string[]; views?: string[]; problems?: unknown[] }> {
  return restFetch(cfg, '/api/knowledge/bases/view/add', { method: 'POST', body }) as Promise<ApiResult & { wrote?: string[]; views?: string[]; problems?: unknown[] }>
}

/**
 * 视图改名 / 删除（Obsidian 里右键那一页签的这两项）。同样只发意图：
 * 行级 splice、「只剩最后一项不删」、写完读回来核数这些判据全在 lib/kb-base.ts 一处。
 * `active` 是服务端算出来的"现在该停在哪一视图"—— 删的正好是当前那一项时前端不该自己猜。
 */
export function kbBaseViewManage(
  cfg: ConnectionConfig,
  body: { name: string; op: 'rename' | 'delete'; view: string; to?: string; current?: string; vaultId?: string },
): Promise<ApiResult & { wrote?: string[]; views?: string[]; active?: string; problems?: unknown[] }> {
  return restFetch(cfg, '/api/knowledge/bases/view/manage', { method: 'POST', body }) as Promise<ApiResult & { wrote?: string[]; views?: string[]; active?: string; problems?: unknown[] }>
}

/**
 * 问这张表：「在这里新建一条，该带上什么」。推断在服务端 lib/kb-base（与求值同一棵树），
 * 界面只负责把结果 pre-fill 进新建那篇并说出哪几条没照做（skipped）。
 */
export function kbBaseNewGuess(
  cfg: ConnectionConfig,
  body: { name: string; view?: string; vaultId?: string },
): Promise<ApiResult & { props?: Record<string, unknown>; tags?: string[]; skipped?: string[] }> {
  return restFetch(cfg, '/api/knowledge/bases/new', { method: 'POST', body }) as Promise<ApiResult & { props?: Record<string, unknown>; tags?: string[]; skipped?: string[] }>
}

/**
 * 跑一个视图。行与判据全在服务端算（那里有全库每篇的每个属性 + 反链 + 盘上的字节数与修改时刻；
 * 浏览器清单只有 `propKeys` 这种键名没有值 —— 在浏览器重算会静默丢属性）。
 * 带 `text` = 编辑时的**实时预览**（还没保存的那份定义），不带就按 `name` 读盘上那份。
 */
export function kbBaseQuery(
  cfg: ConnectionConfig,
  body: { name?: string; text?: string; view?: string; sort?: string[]; query?: string; filter?: string; groupBy?: string; source?: string; vaultId?: string },
): Promise<KbBaseQueryResp> {
  const source = String(body.source || 'kb')
  const vaultId = body.vaultId ?? (source === 'tasks' || source === 'agents' ? undefined : reqVaultId(cfg))
  return restFetch(cfg, '/api/knowledge/bases/query', { method: 'POST', body: { ...body, ...(vaultId ? { vaultId } : {}) } }) as Promise<KbBaseQueryResp>
}

/**
 * 2026-09-28（接管实测）：跨助手只读引用白名单。
 * 语义 = 「谁可以只读引用谁的私有库」——共享 ≠ 让渡所有权：被引用的档物理不动、owner 不变，
 * 读方在 kb_search / kb_read 里额外看得见它，且结果标 `access:'shared'`（read_only）。
 * readerId = 读方助手 id（哪一位助手"能读"）；allow = 她可以读哪些库主的私有库。
 */
export interface KbSharesResp {
  ok?: boolean
  error?: string
  /** 读方助手 id → 允许只读引用的库主 id 列表 */
  allow?: Record<string, string[]>
  /** 可选库主清单（与 /api/knowledge/agents 同形，含计数） */
  agents?: KbAgent[]
  ignored?: string[]
}
export function kbSharesGet(cfg: ConnectionConfig): Promise<KbSharesResp> {
  return restFetch(cfg, '/api/knowledge/shares') as Promise<KbSharesResp>
}
export function kbSharesPut(
  cfg: ConnectionConfig,
  body: { readerId: string; allow: string[] },
): Promise<KbSharesResp> {
  return restFetch(cfg, '/api/knowledge/shares', { method: 'PUT', body }) as Promise<KbSharesResp>
}

/** (C1): 外部源库(vault)目录导入——dry_run=true 只回预览；服务端 raw 只读铁律兜底 */
export interface VaultImportStats {
  scanned: number
  importable: number
  noiseSkipped: number
  uncategorized: number
  layer1_only: number
  by_domain: Record<string, number>
}
export interface VaultImportResp {
  ok?: boolean
  error?: string
  dry_run?: boolean
  rules_source?: string
  stats?: VaultImportStats
  preview?: Array<{ filename: string; title: string; domain: string; source: string }>
  imported?: number
  updated?: number
}
export function kbVaultImport(
  cfg: ConnectionConfig,
  body: { vault_dir: string; dry_run?: boolean; limit?: number; domain_dirs?: string[] },
): Promise<VaultImportResp> {
  return restFetch(cfg, '/api/knowledge/vault-import', { method: 'POST', body }) as Promise<VaultImportResp>
}
