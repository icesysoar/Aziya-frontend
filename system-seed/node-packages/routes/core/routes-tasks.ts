/**
 * routes-tasks.ts — 任务台（清单权威源 + 任务账导出 + 看板拖动）的 HTTP 面（同域另有 routes-verify.ts 的 GET /api/tasks/books）。
 * 读：GET /api/tasks/board（卡片 + 四态计数 + 愿景分组 + 谁在做 + 表与清单是否一致）· GET /api/tasks/docs（列全部任务书，「文件列表」切任务规划链那一档的数据源，与 /api/knowledge 同形）· GET /api/tasks/doc?id=（一份任务书：frontmatter + 正文 + 盘上原文）· GET /api/tasks/visions（清单分组的数据源）。
 * 写：POST /api/tasks/board/move = **状态列唯一的写口**（拖进某一列 / 写一句 §2 口径的状态文本，agent 工具面的 move 同打这里）· /undo（写回流水记下的状态原文）·
 * /edit（详情板块：任务 / 依据 / 里程碑 / 指派 / 备注，**不收状态列**）· /doc/edit（正文 = 施工图）· /vision/edit（一个大项目一份）· /board/sync（手动跑一次三方对账）。
 * 四条约定：① 状态只有一条口 —— 「谁在做 / 从几点开始 / 撤销」三样读数全从活动流水算，多一条能写状态的路就是多一条「改了而流水不知道」的分叉（界面挂着人名而账上写着「待办」）；
 * 所以 edit 收到 patch.status 是**点名拒并指路**，不静默丢也不照单收。② 两块板块的读写边界住在一处判据（src/lib/task-doc-spec.ts 的 BOARD_WRITE_FIELDS / DETAIL_WRITE_FIELDS），路由与锁共读那一份名单。
 * ③ 两条写口都要求 confirm:true（与 data_store / page_command 同一口径）：会话级批准管「这一轮允不允许调这件工具」，confirm 管「这一次是不是真打算改账」；人和 agent 走同一条口同一个形状（§1.6 人机同契约）。
 * ④ 读口不制造文档（）：清单不存在时如实回 source:'missing' 并给空表，界面上那句必须是「清单还没建（点同步即可从任务账建）」而不是「没有任务」——「没查过」与「查过是空」相反。
 */
import { readBoard, syncLedgerAndBoard, editBoardCard, editBoardVision, moveBoardCard, undoBoardMove } from '../../task/core/task-board-store.ts'
import { readMoves, readLedgerDoc, readLedgerAllDoc, readTaskBrief, listTaskDocs, writeTaskDoc, readTaskDeclarations, readVisions, writeVision, DEFAULT_TASK_PATHS, type TaskPaths } from '../../task/core/task-store.ts'
import { boardViews, boardMilestones, kindCountsOfViews, holdersFromMoves, latestMovePerCard, emptyBoard, type TaskBoard, type TaskCard } from '../../task/core/task-board.ts'
import { BOARD_WRITE_FIELDS, groupOfCard } from '../../task/core/task-doc-spec.ts'
import { decideTaskWrite } from '../../task/core/task-claim-gate.ts'
import { domainOf, parseLedger, LEDGER_ROW_RE, statusKind, type LedgerRow } from '../../task/core/task-ledger.ts'
import { nowStamp } from '../../../src/core-time-stamp.ts'
// 任务结项入经验（宪法 §2.16 规矩④）。`origin:'task'` 早写在 experience-core 的名单里（立的），
// 但本轮之前全仓 0 个调用点 —— 判据在、接线不在。走 store 直写而不是 HTTP 自打自己那个口：
// 同一进程里绕一圈 HTTP 只会把「谁写的」弄丢，而经验库不需要领用约（它不是账，是学习材料）。
import { recordExperience, readExperienceRecords } from '../../experience/core/experience-store.ts'
// routes-verify 只能动态取，见 /board/run 那一口 —— 静态 import 会在装载期与执行器装配口互相等死。

interface TaskRouteCtx {
  method: string
  path: string
  q?: URLSearchParams | Record<string, string>
  json?: Record<string, unknown> | null
  res: unknown
  send: (res: unknown, code: number, obj: unknown) => void
  /** 落点可注入（测试与验证实例传临时目录；缺省 = runtime-data 常量，`AZIYA_DATA_ROOT` 生效） */
  taskPaths?: TaskPaths
  /**
   * 「这个人此刻持没持有未过期的接管约」—— 宿主（`server.ts`）注入，闭包读内存租约。
   * 缺省 = 恒答 false（fail-closed：接不上租约内核就当没人持约，宁可拒不可放）。
   * 查法与 `routes-llm.ts` 那处刻意同一条：`takeovers.isTaken()` **读时顺带判过期**，
   * 不另写一份「租约是否有效」的判据（§0 硬规则 2）。
   */
  leaseHeld?: (agentId: string) => boolean
}

/**
 * 查询参数只经这一个口取。
 *
 * 存在的理由是一条实测断链：`server.ts:1439` 递给本域的是 **`url.searchParams`（URLSearchParams）**，
 * 而这里的 `q` 曾被声明成 `Record<string, string>` 并用 `q?.id` 取值 —— 类型没拦下（调用侧那位是宽松
 * 类型），运行期取到的永远是 `undefined`，于是 `GET /api/tasks/doc?id=` 实回
 * 「任务 id 不合法（要像 / b）：」+ `source:'unreadable'`。表现是**详情那一屏永远读不到任务书**
 * 而它说的是"读不出来"（不是"没有"），这恰好是 §1.6 里最难查的一种：话半真，指不到人。
 * 两种形状都收：真 HTTP 面走 URLSearchParams，测试直驱可以给普通对象 —— 但取值只这一处。
 */
function queryValue(q: TaskRouteCtx['q'], key: string): string {
  if (!q) return ''
  const get = (q as URLSearchParams).get
  if (typeof get === 'function') return String(get.call(q, key) ?? '')
  return String((q as Record<string, string>)[key] ?? '')
}

/**
 * 任务结项入经验（宪法 §2.16 规矩④）—— **全仓唯一实现**，`/move` 与建卡两条路共读它。
 * ① **只认 `absorbed`，不认 `done`**：「完成」是流转事实、「已吸收」才是沉淀事实；按 done 入账会把经验库灌满 156 条「它完成了」——那是任务自我复述，不是经验。
 * ② **走 store 直写，不 HTTP 自打 `/api/experience`**：自打会被 §2.14 领用约闸当成进程外来调，且「谁写的」丢掉。
 * ③ **入账失败不回滚账**（回滚是第二次没人同意的写），失败原样带进响应，让人看得见「账改了、经验没入」。
 * ④ **同一张卡只入账一次**：absorbed 在卡已吸收后一直为真，「吸收后再改一次 note」会再入一条，而经验库 append-only
 *   没有覆盖语义 ⇒ 入账前先查该 `ref` 在库里有没有过；不查的后果是知识库失真（同一句话在候选基因同类计数算两票）。
 *   查重键 = `ref`+摘要：改写算修订许再入，原样重写不产生第二条，真要修订人自己 `DELETE` 旧条目（脚本不替人改历史）。
 * ⚠ 判据必须挂模块级而非某路由闭包：第一版挂 `/move` 闭包时「建卡直接写已吸收」路（applyCardAdd）完全绕过入账——
 *   判据两处各写一份就是 §0 硬规则 2 的原样复发。
 */
export function recordAbsorbExperience(
  card: { id: string; task?: unknown; basis?: unknown; note?: unknown; status: string },
  actorId: string,
): { recorded: boolean; recordId?: string; error?: string; duplicate?: boolean } {
  if (statusKind(card.status) !== 'absorbed') return { recorded: false }
  // 域沿用账上那一份（`domainOf` 是唯一判据）。**推不出就如实落「未标域」** ——
  // 实测 `CLAUDE.md §2.16` 这类依据落的就是「未标域」，而 §2.14/§2.15 同样推不出。
  // 不为了分组好看去扩 `DOMAIN_BY_SECTION`：那会把「明说推不出」变成「猜一个域」，
  // 而分组只是读数辅助，猜错的代价是经验按错误的域被归类（§2.16 诚实边界①）。
  const domain = domainOf({ basis: String(card.basis || '') } as LedgerRow)
  // `经验：` 前缀是**人写的标记**（`tasks-archive.ts` 按它认「这句是经验不是任务描述」），
  // 入库要剥掉 —— 库里的 `summary` 是要被人读的，前缀进了就是噪音。
  const note = String(card.note || '').trim()
  const summary = (note.startsWith('经验：') ? note.slice('经验：'.length) : note) || String(card.task || '').trim()
  if (!summary) {
    return { recorded: false, error: '这张卡既没有任务描述也没有备注，入不了经验库（经验记录要有一句能复述的话）' }
  }
  // 同一张卡 + 同一句话 ⇒ 已经入过了，返回既有那条的 id 而不是再追加一行。
  // 读失败时**不阻断入账**（宁可多一条也不要静默丢一条），但这处静默是刻意的：读的是append-only 流水，
  // 读不出来只会是文件不存在（那种情况下本来也一条都没有）。
  const seen = readExperienceRecords().records.find(
    (r) => r?.source?.origin === 'task' && String(r?.source?.ref || '') === card.id && String(r?.task?.summary || '') === summary,
  )
  if (seen) return { recorded: false, duplicate: true, recordId: seen.recordId }
  const r = recordExperience({
    origin: 'task',
    ...(actorId ? { agentId: actorId } : {}),
    // `ref` 指向卡号：经验库里那条要能反查回它是从哪张卡来的，否则以后没人知道它凭什么存在。
    ref: card.id,
    domain,
    summary,
    verdict: 'completed',
    // 示范型的 `steps` 留空：任务经验的「做法」是人写的那句话本身（归档文档里那一行），
    // 不是工具序列。空 steps 会落成 `recipe:no-tool` 签名，够它进示范组被提炼。
    // ⚠ 真正的配方在 `archive.md` 那一行，**不在这里编** —— 拿任务描述冒充做法就是造教材。
    steps: [],
  })
  return r.ok ? { recorded: true, recordId: r.recordId } : { recorded: false, error: r.error || '经验库拒收' }
}

/** 表里正文合法带着 ` | ` 的那些行（拆格会多切几刀 ⇒ 列归属是读数误差，内容不丢） */
function ambiguousRowIds(text: string): string[] {
  return text
    .split(/\r?\n/)
    .filter((l) => LEDGER_ROW_RE.test(l))
    .map((l) => {
      const cells = l.trim().replace(/^\|/, '').replace(/\|$/, '').split(' | ').map((c) => (c || '').trim())
      const id = (cells[0] || '').replace(/^\[\[/, '').replace(/\]\]$/, '')
      return cells.length > 4 ? id : ''
    })
    .filter(Boolean)
}

/** 表与清单的差（导出没跑 / 有人直接改了表，都会在这里现形 —— 界面上必须看得见这一格） */
function ledgerDrift(paths: TaskPaths, board: TaskBoard): { source: string; rows: number; cards: number; drift: boolean; ambiguous: string[]; note: string } {
  // 整本账（活跃卷 + 历史卷）：表与清单对不上这条判据比的是**卡数**，只看活跃卷会永远差 181 张
  const read = readLedgerAllDoc(paths)
  if (read.source !== 'ok') return { source: read.source, rows: 0, cards: board.cards.length, drift: true, ambiguous: [], note: `账本读不出来：${read.error || '原因未给出'}` }
  const rows = parseLedger(read.text)
  const ambiguous = ambiguousRowIds(read.text)
  const byId = new Map(board.cards.map((c) => [c.id, c]))
  // 判「不一致」只看两件事：行数、以及每一行落在哪一态。刻意**不**比全文 ——
  // 表里行距/空行与导出的紧凑表本来就不同，拿全文比会把每次读都报成漂移（那是噪音不是信号）。
  const drift = rows.length !== board.cards.length || rows.some((r) => statusKind(byId.get(r.id)?.status) !== statusKind(r.status))
  const tail = ambiguous.length ? `；另有 ${ambiguous.length} 行的正文里带着竖线（\` | \`），那几张卡的列归属是**读数误差**：内容没丢，但状态可能落错列 —— 要看真实状态请以该卡状态列开头那段为准` : ''
  return {
    source: 'ok',
    rows: rows.length,
    cards: board.cards.length,
    drift,
    ambiguous,
    note: (drift ? '任务账与清单不一致（有人直接改了表）—— 点「与账本对账」按表更新清单' : '表与清单一致') + tail,
  }
}

/** `view=active` 的默认回看天数：够覆盖一个正常任务的生命周期，又不至于把上季度的收尾都拖出来 */
const ACTIVE_VIEW_DAYS = 7

/**
 * 一次读齐「清单 + 活动流水 + 任务书在不在 + 愿景文档 + 表」五样，装配成界面直接能画的视图。
 * 判据全在 `src/lib/*`，这里只装配不判断。
 *
 * `hasDoc` 必须真的来自盘上读数：此前它是可选格而从不赋值 ⇒ 界面上每张卡都挂着「缺任务书」，
 * 而实际 45 张里 43 张有 —— 那是界面在说假话（§1.6）。这一格也正是「清单板块只读任务书里固定
 * 的那一部分」的全部（那份固定就是 `task-doc-spec.BOARD_READS_FROM_DOC`）。
 *
 * 第二个参数 `scope`（上游那一筛交回的卡号）为什么也住在这里而不是各面自己 filter 一遍：
 * 「一次读、装配成一份视图」这件事全仓只这一处（文件头第 1 条）。下游三型自己按号挑卡 =
 * 第二份装配 —— 四态计数与分组进度早晚和清单那一屏对不上，而两处的代码看起来都是对的。
 * 带 scope 时 `milestones[].complete` 只在**这一筛覆盖了整组**时才成立：筛掉半组而剩下
 * 恰好全完成，按子集算会报「整组完成」，那是把「这一筛看不到」说成「这组做完了」。
 *
 * 第三个参数 `opts.view`（2026-10-25，账 ）是给 **Agent 起手读账**的便宜读物：
 * 全账 587 张 / 1.0 MB 塞进上下文是浪费，而它要决定的事只有「领哪张」。
 * `view:'active'` ⇒ 只留未终结态（todo / doing）+ 近 `days` 天在流水里动过的卡
 * —— 后者是必须的：卡刚做完就从屏上消失，Agent 会以为活没干成。
 * 收缩后四样派生读数（kinds / milestones / active / visionAmbiguous）必须一起重算，
 * 否则屏上 130 行而计数写着 587，那正是 §1.6 说的「界面在说假话」。
 */
export function buildBoardView(
  paths: TaskPaths = DEFAULT_TASK_PATHS,
  scope?: readonly string[] | null,
  opts: { view?: '' | 'active'; days?: number } = {},
) {
  const read = readBoard(paths)
  const board: TaskBoard = read.source === 'ok' ? read.board : emptyBoard()
  const moves = readMoves(paths)
  const holders = holdersFromMoves(moves.moves, Date.now())
  const lastMoves = latestMovePerCard(moves.moves)
  const decl = readTaskDeclarations(paths)
  const visions = readVisions(paths)
  const views = boardViews(board.cards, holders, lastMoves)
  for (const v of views) v.hasDoc = decl.present[v.id] === true
  const kinds = kindCountsOfViews(views)
  const domainOfCard = (c: TaskCard) => domainOf({ id: c.id, task: c.task, basis: c.basis, status: c.status, line: 0, num: 0, sub: false } as LedgerRow)
  const sharedAmbig: string[] = []
  const milestones = boardMilestones(board.cards, domainOfCard, visions.docs, sharedAmbig)
  // 顶部那一行「谁在操作」：进行中列里的。`from` 与 `kind` 必须带 —— 状态列写着进行中、与末条
  // 流水把她放在进行中，是两句话（前者是账上的说法，后者是"谁正拿着、她领的还是有人拖的"）。
  // 另外四格是「这一格具体在做什么」的来源（用户 2026-10-04 的第 1 条口径）：状态列原文、
  // 所属大任务、那次挪动的因由、施工图标题 —— 全部现成读数，**板块不自己编一句话**。
  const activeOf = (list: typeof views) => list
    .filter((v) => v.kind === 'doing')
    .map((v) => {
      // 分组走**里程碑那堵墙同一个出处判据**（愿景 > 声明 > 依据派生），并把出处一起带出来：
      // 「域：WQ 因子研究」是派生的，不是谁声明的大任务 —— 混着标就是界面在替账撒谎。
      const grp = groupOfCard(v, visions.docs, domainOfCard, sharedAmbig)
      return {
        id: v.id,
        text: v.text,
        agentId: v.holder?.agentId || '',
        agentName: v.holder?.agentName || v.assignee || '',
        at: v.holder?.at || '',
        expiresAt: v.holder?.expiresAt || '',
        kind: v.holder?.kind || '',
        from: v.kindFrom,
        milestone: v.milestone || '',
        group: grp.name,
        groupFrom: grp.from,
        statusText: v.status || '',
        reason: v.holder?.reason || v.lastMove?.reason || '',
        docTitle: decl.titles[v.id] || '',
        hasDoc: v.hasDoc,
      }
    })
  const base = {
    read,
    board,
    views,
    kinds,
    milestones,
    active: activeOf(views),
    visions,
    declarations: decl,
    movesBad: { badLines: moves.badLines, badRows: moves.badRows },
    /** 被两份愿景同时列为成员的卡（只算进第一组，但必须说得出 —— 否则两条进度条都在虚高） */
    visionAmbiguous: sharedAmbig,
    ledger: ledgerDrift(paths, board),
    /** 上游那一筛的读数（没接就是 null —— 下游三面据此说「按全账算」还是「按这一筛算」） */
    scope: null as { requested: number; matched: number; unknown: string[]; total: number; groupsTotal: number; kindsTotal: Record<string, number> } | null,
    /** `view=active` 那一档的读数（同上：没接就是 null，界面据此说「这是便宜读物、不是全账」） */
    view: null as { name: 'active'; days: number; kept: number; total: number; dropped: number; recentTouched: number } | null,
  }

  /**
   * 收缩一次：把 views 缩成给定集合，**四样派生读数一起重算**。
   * 抽成一处是因为现在有两个收缩入口（上游 scope / 便宜读物 view）——
   * 各写一遍就会长成两份装配，而两份「看起来都对」的计数是本仓最贵的一类不一致（文件头第 1 条）。
   */
  const shrinkTo = (list: typeof views) => {
    const fullGroupTotal = new Map(milestones.map((m) => [m.name, m.total]))
    const ambig: string[] = []
    const ms = boardMilestones(list, domainOfCard, visions.docs, ambig).map((m) => {
      const fullTotal = fullGroupTotal.get(m.name) ?? m.total
      const covered = m.total >= fullTotal
      return { ...m, covered, fullTotal, complete: covered ? m.complete : false }
    })
    return { views: list, kinds: kindCountsOfViews(list), milestones: ms, active: activeOf(list), visionAmbiguous: ambig }
  }

  // 便宜读物：未终结态 + 近 N 天动过的卡。`archived` 不额外排除 —— 它在流水里动过也照收，
  // 让 Agent 看得见「这张刚被取消」，比让它以为卡消失了要好。
  if (opts.view === 'active') {
    const days = Math.min(90, Math.max(1, Math.floor(Number(opts.days) || ACTIVE_VIEW_DAYS)))
    const since = Date.now() - days * 86400_000
    const touched = new Set<string>()
    for (const m of moves.moves as never[]) {
      const mm = m as { taskId?: string; at?: string }
      const at = Date.parse(String(mm?.at || ''))
      if (mm?.taskId && Number.isFinite(at) && at >= since) touched.add(String(mm.taskId))
    }
    const kept = views.filter((v) => v.kind === 'todo' || v.kind === 'doing' || touched.has(v.id))
    return {
      ...base,
      ...shrinkTo(kept),
      view: { name: 'active' as const, days, kept: kept.length, total: views.length, dropped: views.length - kept.length, recentTouched: touched.size },
    }
  }

  if (!scope) return base
  const wanted = new Set(scope)
  const scopedViews = views.filter((v) => wanted.has(v.id))
  const hit = new Set(scopedViews.map((v) => v.id))
  return {
    ...base,
    ...shrinkTo(scopedViews),
    scope: { requested: scope.length, matched: scopedViews.length, unknown: scope.filter((id) => !hit.has(id)), total: views.length, groupsTotal: base.milestones.length, kindsTotal: base.kinds },
  }
}

/** 拖动那条口的字段闸：清单板块只许写状态，多给一个键就点名拒（静默丢 = 让调用方以为写了） */
function rejectBeyondStatus(body: Record<string, unknown>): string {
  // `via` 是**来源声明**，不是清单字段（它不进账、不落流水）—— 但必须在这里放行，
  // 否则界面拖卡会被自己的字段闸拒掉，那正是「把闸做成墙」的老坑（§2.12 沙箱那一格同教训）。
  // `expectedUpdatedAt` 同理（）：它是乐观锁的**声明**（我读的是哪一版），不是清单字段 ——
  // 不在这里放行，带锁的拖卡会被字段闸先拦，锁永远轮不到自己说话。
  const allowed = new Set(['id', 'to', 'statusText', 'reason', 'confirm', 'actor', 'ttlMs', 'kind', 'via', 'expectedUpdatedAt'])
  const extra = Object.keys(body).filter((k) => !allowed.has(k))
  if (!extra.length) return ''
  // `status` 单独指路：这一口的状态列用 `statusText`（或 `to` 那一列）写，不叫 `status`。
  // 把它一并塞进下面那句「去 /edit」是死循环 —— /edit 收到 status 会点名拒并指回 /move
  // （`task-board.ts` 的 applyCardEdit），调用方在两条口之间来回撞，谁都没受理。
  if (extra.includes('status')) {
    const rest = extra.filter((k) => k !== 'status')
    const head = '改状态列就在这一口，用 statusText（或直接给 to 那一列），别用 status —— 它是 /move 认的键名，不是清单字段'
    return rest.length ? `${head}；这些字段确实不在这条口里：${rest.join(' / ')} —— 要改内容、依据、里程碑、指派、备注，去那张卡的详情板块（POST /api/tasks/board/edit）` : head
  }
  return `清单板块只能改状态列（可写的就 ${BOARD_WRITE_FIELDS.join(' / ')} 这一格）。这些字段不在这条口里：${extra.join(' / ')} —— 要改内容、依据、里程碑、指派、备注，请去那张卡的详情板块（POST /api/tasks/board/edit）`
}

/** 身份：界面上是「当前选中的助手」或没选（=人自己挪的），工具面上是引擎注入的 ctx.agentId */
function actorOf(body: Record<string, unknown>): { id: string; name: string } {
  const a = body.actor && typeof body.actor === 'object' && !Array.isArray(body.actor) ? (body.actor as Record<string, unknown>) : {}
  return { id: String(a.id ?? '').trim(), name: String(a.name ?? '').trim() }
}

/**
 * 写口乐观锁（G5，2026-11-16）：`expectedUpdatedAt` 带了且与账上那张卡的
 * `updatedAt` 对不上 = 有人在你读之后改过这张卡 ⇒ 拒写、如实回当前值。
 *
 * 为什么收在路由层一处而不是 store：move 与 edit 两个写口共用这一个判定（漏一口等于没锁）；
 * store 层的函数签名被 undo / run / 脚本族复用，动签名会扫到一堆与锁无关的调用点。
 * 向后兼容：**不带 `expectedUpdatedAt` 的调用照旧放行**（老客户端/脚本不因这格被锁死）——
 * 闸只对「声明了自己读的是哪一版」的调用生效，这是乐观锁的本义，不是放水的口子。
 */
function etagConflict(body: Record<string, unknown>, paths: TaskPaths): { conflict: true; updatedAt: string } | null {
  const expected = String((body.expectedUpdatedAt as string | undefined) ?? '').trim()
  if (!expected) return null
  const id = String(body.id || '').trim()
  const { board, source } = readBoard(paths)
  if (source !== 'ok') return null // 清单本身读不出来时让后续写口自己去报读因，锁不抢戏
  const card = board.cards.find((c) => c.id === id)
  if (!card) return null // 没这张卡的错由写口自己给（那里的话更准）
  if (card.updatedAt === expected) return null
  return { conflict: true, updatedAt: card.updatedAt }
}

export function handleTaskRoutes(ctx: TaskRouteCtx): boolean {
  const { method, path, json, res, send, q } = ctx
  const paths: TaskPaths = ctx.taskPaths || DEFAULT_TASK_PATHS
  const rsend = (code: number, obj: unknown): boolean => {
    send(res, code, obj)
    return true
  }

  /**
   * 领任务那道闸（2026-10-05 宪法 §2.14）：**四个改账写口共用这一个入口**。
   *
   * 为什么放在 `handleTaskRoutes` 的最前面、而不是各口里各写一遍：这道闸治的病就是
   * 「多一条能改账的路」—— 逐口加判断，下次加第五个写口的人不会记得（而 `moveBoardCard`
   * 那一层是纯 store，它不知道 HTTP 语义，判不了「从哪来」）。收在一处 ⇒ 加新写口时
   * 名单在 `lib/task-claim-gate.ts` 一眼可见，漏了就是漏了。
   *
   * 顺序刻意在 `confirm` 之前：闸门答的是「你有没有资格改账」，`confirm` 答的是「这次是不是
   * 真打算改」。一个没资格的人问 confirm 问不出资格，只会把「你必须先登记取约」这句有用的话
   * 藏在一句「缺 confirm」后面（§1.6：拒因要能指到人）。
   *
   * ⚠ 返回值语义：`true` = **放行、继续往下走**。拒绝时必须回 `false`，而不能靠
   * 「把 rsend 的返回值顺带传出去」—— `rsend` 恒回 `true`（它答的是「本口已认领」，
   * 与「准不准改」是两件事），于是调用处 `if (!claimGate(..)) return true` 会在
   * **拒了之后继续执行下面的改账**。第一版就是这么写的，被本口那组端到端用例当场抓出来
   * （拒因都生成了，账照样被改）—— 只验判据函数的锁漏不到这一格。
   */
  const claimGate = (body: Record<string, unknown>): boolean => {
    const d = decideTaskWrite({
      path,
      via: body.via,
      actorId: actorOf(body).id,
      // 持约这件事宿主查好传进来（`takeovers.isTaken()` 读时顺带判过期）——
      // 判据刻意保持纯函数：不碰时钟、不读盘、不认名册（与 `decideToolCall` 同型）。
      leaseHeld: ctx.leaseHeld ? ctx.leaseHeld(actorOf(body).id) : undefined,
    })
    if (d.ok) return true
    rsend(200, { ok: false, gate: d.gate, rejected: d.reason })
    return false
  }

  /**
   * 任务结项入经验（宪法 §2.16 规矩④）—— 判据在模块级的 `recordAbsorbExperience`。
   *
   * **闭包这一层只做「转调」是刻意的**：建卡那条路（`applyCardAdd` 允许直接给一个干净状态，
   * 见 `lib/task-board.ts`）也必须走同一判据。第一版只挂在 `/move` 上，于是「建卡时就写
   * 『已吸收』」那条路完全绕过了入账 —— 账上有了已吸收卡而经验库一条没有。
   * **实测就撞上了**：本轮登记 /用的正是建卡口。
   * 判据两处各写一份 = §0 硬规则 2 说的「其中一份漂了没人知道」。
   */
  const absorbToExperience = recordAbsorbExperience

  if (method === 'GET' && path === '/api/tasks/board') {
    // `?view=active`（账 ）：给 Agent 起手读账的便宜读物。未知值点名拒而不静默退化成全账
    // —— 静默退化会让调用方以为拿到的是筛过的，实际塞进上下文的是 1 MB（§1.6 同族）。
    const wantView = queryValue(q, 'view').trim()
    if (wantView && wantView !== 'active') {
      return rsend(400, { ok: false, rejected: `未知 view「${wantView}」—— 合法只有 active（未终结态 + 近 N 天动过的卡）；不传 = 全账` })
    }
    const wantDays = Number(queryValue(q, 'days'))
    const v = buildBoardView(paths, null, wantView === 'active' ? { view: 'active', days: Number.isFinite(wantDays) && wantDays > 0 ? wantDays : undefined } : {})
    return rsend(200, {
      ok: true,
      source: v.read.source,
      ...(v.read.error ? { error: v.read.error } : {}),
      dropped: v.read.dropped,
      vision: v.board.vision,
      cards: v.views,
      kinds: v.kinds,
      milestones: v.milestones,
      active: v.active,
      visions: { source: v.visions.source, docs: v.visions.docs, unreadable: v.visions.unreadable, droppedTasks: v.visions.droppedTasks },
      docs: { source: v.declarations.source, present: Object.keys(v.declarations.present).length, unreadable: v.declarations.unreadable, error: v.declarations.error || '' },
      visionAmbiguous: v.visionAmbiguous,
      total: v.board.cards.length,
      ledger: v.ledger,
      view: v.view,
      ...(v.movesBad.badLines || v.movesBad.badRows ? { movesBad: v.movesBad } : {}),
    })
  }

  // ── 状态列那一格：唯一写口（拖动与详情里的「改状态」都打这里）────────────────
  if (method === 'POST' && path === '/api/tasks/board/move') {
    const body = (json || {}) as Record<string, unknown>
    if (!claimGate(body)) return true
    if (body.confirm !== true) {
      return rsend(200, { ok: false, rejected: '改任务状态必须显式带 confirm:true（这一格管「这次真打算改账」，与会话级批准是两维；缺它一个拼错的参数就会改掉权威清单）' })
    }
    const bad = rejectBeyondStatus(body)
    if (bad) return rsend(200, { ok: false, rejected: bad })
    const stale = etagConflict(body, paths)
    if (stale) return rsend(200, { ok: false, rejected: `这张卡在你读取之后被改过（etag 不符）—— 现值 updatedAt=${stale.updatedAt}，请重读后带新值再提交（不带 expectedUpdatedAt = 放弃锁保护）`, conflict: true, cardUpdatedAt: stale.updatedAt })
    const actor = actorOf(body)
    const r = moveBoardCard(
      String(body.id || ''),
      { to: body.to, statusText: body.statusText, reason: String(body.reason ?? '') },
      {
        actorId: actor.id,
        actorName: actor.name,
        ttlMs: typeof body.ttlMs === 'number' && Number.isFinite(body.ttlMs) && body.ttlMs > 0 ? body.ttlMs : undefined,
        kind: body.kind === 'claim' ? 'claim' : 'drag',
        nowIso: nowStamp(),
      },
      paths,
    )
    const absorbed = r.ok && r.after ? absorbToExperience(r.after, actor.id) : { recorded: false as const }
    return rsend(200, { ok: r.ok, rejected: r.rejected, action: 'move', id: String(body.id || ''), from: r.from, to: r.to, before: r.before, after: r.after, move: r.move, reclaim: r.reclaim, cards: r.cards, sync: r.sync, ...(absorbed.recorded ? { experience: { recorded: true, recordId: absorbed.recordId } } : {}), ...(absorbed.duplicate ? { experience: { recorded: false, duplicate: true, recordId: absorbed.recordId, note: '这张卡这句话已入账过（未重复追加）' } } : {}), ...(absorbed.error ? { experience: { recorded: false, error: absorbed.error } } : {}) })
  }

  // ── 显式触发口：点一下就跑这张卡绑的验证用例（2026-10-05 乙路线 B 档）────────
  // 为什么不塞进任务板块的按钮里：task-chain-run.test.ts:112-125 那把反向锁钉死了
  // 「板块不许自己 POST /api/run/workflow」，理由是「板块上有颗按钮点下去跑的是一条没有
  // 写入节点的图，而没人说得清这一点」。这里刻意走**独立端点** —— 谁点的、跑了哪条用例、
  // 判决是什么，都在这一条响应里说得清。
  if (method === 'POST' && path === '/api/tasks/board/run') {
    const body = (json || {}) as Record<string, unknown>
    // 跑验收同样动账（会把已完成的卡打回），所以它在领任务那道闸的管辖范围内。
    if (!claimGate(body)) return true
    // 与 /move 同口径：跑一次验证是有副作用的动作（可能把完成的卡打回），不是只读查询。
    if (body.confirm !== true) {
      return rsend(200, { ok: false, rejected: '跑验收同样是动账（不过会把已完成的卡打回）：必须显式带 confirm:true' })
    }
    const id = String(body.id || '').trim()
    if (!id) return rsend(200, { ok: false, rejected: '没给卡号 —— 这一口跑的是某一张具体的卡，不是「所有卡」' })

    const read = readBoard(paths)
    if (read.source !== 'ok') return rsend(200, { ok: false, rejected: `任务台${read.source === 'missing' ? '还不存在' : '读不出来'}（${read.error || '原因未给出'}）—— 先在界面上点一次「与账本对账」` })
    const card = read.board.cards.find((c) => c.id === id)
    if (!card) return rsend(200, { ok: false, rejected: `任务台没有 ${id} —— 这一口不凭空造卡` })

    // 绑用例只有一条判据：`tags` 含 task:<id>（与打回、结项流水、任务书列表共用）。
    // 没有就据实说没有，并**告诉人怎么补** —— 不静默跑一个「什么都没验」的空用例。
    //
    // 对 routes-verify 的依赖只能是**运行时动态取**：静态 import 把 routes-verify → run-surface
    // → executor-loader（顶层 await 装配整张执行器表）串进装载期，而 loader 装配的
    // task-blueprint → faces 又反向 import 本文件 —— 环上两头互相等死，Node 以
    // "unsettled top-level await" 退出、8787 从不监听（用户看到的是工作流整批不见了）。
    //
    // 同步外壳 + 异步执行（与 `/api/verify/cases/:id/run` 同一形状）：本处理器
    // `handleTaskRoutes` 返回 boolean、server 在 `server.ts:2123` 直接 `if(...) return`——
    // 把它改成 async 会整条调用链断掉（返回值变Promise，if 恒真，后面的路由全被吃掉）。
    void (async () => {
      const { executeCaseRun, findVerifyCaseOfTask } = await import('./routes-verify.ts')
      const vc = findVerifyCaseOfTask(id)
      if (!vc) {
        send(res, 200, {
          ok: false,
          id,
          rejected: `${id} 还没绑验证用例 —— 它一张判据都没有，跑出来必然是「什么都没验就通过」。先用 POST /api/verify/cases/from-task 从任务书生成（该任务书的 verify 判据会原样变成用例判据）`,
        })
        return
      }

      // 身份给谁：优先这次调用显式带的 actor，其次**账上现在谁持有这张卡**（holdersFromMoves
      // 是全仓唯一判据，不另写一份）。两个都没有 ⇒ 拒：跑出来的成果流水必须指名是谁做的，
      // 匿名跑一遍等于这次验收没有责任人。
      const actor = actorOf(body)
      const holderId = String(holdersFromMoves(readMoves(paths).moves, Date.now())[id]?.agentId || '').trim()
      const runnerId = actor.id || holderId
      if (!runnerId) {
        send(res, 200, { ok: false, id, rejected: `没有人跑得动这张卡 —— ${id} 既没有本次调用的 actor，账上也没有人持有。成果流水要指名是谁做的，匿名跑出来的验收没有责任人` })
        return
      }
      const runnerName = actor.name || String(holdersFromMoves(readMoves(paths).moves, Date.now())[id]?.agentName || '').trim() || runnerId

      // 复用验证链那一条编排（跑 + 自动迭代 + 信任联动 + 打回 + 结项流水全在里面）。
      // 复制一份的坏处很安静：今天改信任联动只改了一处，两条路径的判决就开始打架。
      const actorIdForCase = runnerId
      const actorNameForCase = runnerName
      try {
        const run = await executeCaseRun({ ...vc, agent: actorIdForCase, agent_name: actorNameForCase })
        send(res, 200, {
          ok: true,
          id,
          case_id: vc.id,
          case_name: vc.name,
          verdict: run.verdict,
          quality_score: run.quality_score,
          // 打回结果原样带回：不过时那张卡已经从完成退回进行中了，界面上要立刻看见
          task_rejected: run.task_rejected ?? null,
          task_run_id: run.task_run_id ?? null,
          iterations: run.iterations ?? null,
          runner: { id: actorIdForCase, name: actorNameForCase },
        })
      } catch (e) {
        // 跑挂就是跑挂：回包说清真实原因，不折成「验证通过」，也不改卡状态
        send(res, 200, { ok: false, id, case_id: vc.id, rejected: `验收跑挂：${e instanceof Error ? e.message : String(e)}` })
      }
    })().catch((e) => {
      // 到这里只剩两种：这一口的依赖没取到，或异步外壳自己起了意外 —— 都不是判决
      send(res, 200, { ok: false, id, rejected: `验收跑挂：${e instanceof Error ? e.message : String(e)}` })
    })
    return true
  }

  if (method === 'POST' && path === '/api/tasks/board/undo') {
    const body = (json || {}) as Record<string, unknown>
    if (!claimGate(body)) return true
    if (body.confirm !== true) {
      return rsend(200, { ok: false, rejected: '撤销同样是写账：必须显式带 confirm:true' })
    }
    const actor = actorOf(body)
    const r = undoBoardMove(String(body.id || ''), String(body.moveId || ''), { actorId: actor.id, actorName: actor.name, nowIso: nowStamp() }, paths)
    return rsend(200, { ok: r.ok, rejected: r.rejected, action: 'undo', id: String(body.id || ''), from: r.from, to: r.to, before: r.before, after: r.after, move: r.move, cards: r.cards, sync: r.sync })
  }

  // ── 详情板块的写口：除状态以外的字段 ───────────────────────────────────────
  if (method === 'POST' && path === '/api/tasks/board/edit') {
    const body = (json || {}) as Record<string, unknown>
    if (!claimGate(body)) return true
    if (body.confirm !== true) {
      return rsend(200, { ok: false, rejected: '改任务账必须显式带 confirm:true（这一格管的是「这次真打算改账」，与会话级批准是两维；缺它一个拼错的参数就会改掉权威清单）' })
    }
    const action = String(body.action || 'edit')
    if (action === 'vision') {
      const r = editBoardVision(String(body.vision ?? ''), paths, nowStamp())
      return rsend(200, { ok: r.ok, rejected: r.rejected, before: { vision: r.before }, after: { vision: r.after }, cards: r.cards, sync: r.sync })
    }
    if (!['edit', 'add', 'remove'].includes(action)) {
      return rsend(200, { ok: false, rejected: `未知动作「${action}」—— 合法: edit / add / remove / vision（改状态是 move，撤销是 undo）` })
    }
    if (action === 'edit') {
      const stale = etagConflict(body, paths)
      if (stale) return rsend(200, { ok: false, rejected: `这张卡在你读取之后被改过（etag 不符）—— 现值 updatedAt=${stale.updatedAt}，请重读后带新值再提交（不带 expectedUpdatedAt = 放弃锁保护）`, conflict: true, cardUpdatedAt: stale.updatedAt })
    }
    const patch = (body.patch && typeof body.patch === 'object' && !Array.isArray(body.patch) ? body.patch : {}) as Record<string, unknown>
    // `add` 允许带 status（新卡总要落在某一列）；`edit` 里的 status 由 `applyCardEdit` 点名拒并指路 move
    const r = editBoardCard(action as 'edit' | 'add' | 'remove', String(body.id || ''), patch as never, paths, nowStamp())
    // 建卡 / 改卡那条路**同样要走经验入账**（§2.16 规矩④）：`applyCardAdd` 允许直接给一个
    // 干净状态，所以「建卡时就写『已吸收』」不经过 `/move` —— 判据只挂在 move 上时，
    // 账上会有已吸收卡而经验库一条没有（第一版的错，本轮登记 /时自投罗网撞上）。
    // 判据本身是模块级的 `recordAbsorbExperience`，两条路共读它（不许各写一份）。
    const absorbed = r.ok && r.after ? recordAbsorbExperience(r.after, actorOf(body).id) : { recorded: false as const }
    return rsend(200, { ok: r.ok, rejected: r.rejected, before: r.before, after: r.after, cards: r.cards, sync: r.sync, ...(absorbed.recorded ? { experience: { recorded: true, recordId: absorbed.recordId } } : {}), ...(absorbed.duplicate ? { experience: { recorded: false, duplicate: true, recordId: absorbed.recordId, note: '这张卡这句话已入账过（未重复追加）' } } : {}), ...(absorbed.error ? { experience: { recorded: false, error: absorbed.error } } : {}) })
  }

  if (method === 'POST' && path === '/api/tasks/board/sync') {
    const report = syncLedgerAndBoard(paths, nowStamp())
    return rsend(200, { ...report })
  }

  // ── 任务书（详情板块的「修改详细内容」）────────────────────────────────────
  /**
   * 任务规划链的**列举口**（「文件列表」切到任务规划链那一档时读的就是它）。
   * 与 `GET /api/knowledge` 那份 `{ files }` 同形：同一块板读两域，形状必须同一份。
   * `q` = 字面检索（与知识库 `mode:'literal'` 同口径），不带就是全量。
   */
  if (method === 'GET' && path === '/api/tasks/docs') {
    const r = listTaskDocs(paths, queryValue(q, 'q'))
    return rsend(200, {
      ok: r.source === 'ok' || r.source === 'missing',
      source: r.source,
      files: r.docs,
      unreadable: r.unreadable,
      scanned: r.scanned,
      dropped: r.dropped,
      error: r.error || '',
    })
  }

  if (method === 'GET' && path === '/api/tasks/doc') {
    const b = readTaskBrief(queryValue(q, 'id'), paths)
    // raw / raw_sha 是给**统一阅读器**的：属性表、大纲、断链判定全从盘上原文现解，
    // 只给拆好的字段那一屏的属性表会空着而界面不说为什么。任务书**只读**地进阅读器
    // （写仍走 /api/tasks/doc/edit 那一条口，同一份文件不长第二条写口）。
    return rsend(200, {
      ok: b.source === 'ok',
      source: b.source,
      id: b.taskId,
      title: b.title,
      milestone: b.milestone,
      geneRef: b.geneRef,
      assignee: b.assignee,
      checks: b.checks,
      checksDropped: b.checksDropped,
      body: b.body,
      raw: b.raw,
      raw_sha: b.rawSha,
      error: b.error || '',
    })
  }

  if (method === 'POST' && path === '/api/tasks/doc/edit') {
    const body = (json || {}) as Record<string, unknown>
    if (body.confirm !== true) {
      return rsend(200, { ok: false, rejected: '写任务书正文必须显式带 confirm:true（这份文件是施工图，覆盖一次就没了）' })
    }
    // `raw` / `base_sha` / `force` 是**统一阅读器**那一条保存用的（用户 2026-10-10 第 7 条：
    // 「任务详情已经被文档阅读所替代」—— 替代成立的前提是那一屏能写，而写只有这一条口）。
    // 四条格子与知识库那条 PUT 同名同义：整篇原文、起点指纹、**起点原文本身**（外部改动时要合的那一份）、
    // 看完冲突后的人工覆盖确认。少给 `base_raw` 就等于让任务书这一域合不了 —— 同一件事两条口两种行为。
    const allowed = new Set(['id', 'confirm', 'title', 'milestone', 'gene', 'assignee', 'verify', 'body', 'raw', 'base_sha', 'base_raw', 'force'])
    const extra = Object.keys(body).filter((k) => !allowed.has(k))
    if (extra.length) return rsend(200, { ok: false, rejected: `任务书文档没有这些格：${extra.join(' / ')}（可写的只有 title / milestone / gene / assignee / verify / body，或整篇 raw；账本那几列走 /api/tasks/board/edit）` })
    const r = writeTaskDoc(body.id, { title: body.title, milestone: body.milestone, gene: body.gene, assignee: body.assignee, verify: body.verify, body: body.body, raw: body.raw, base_sha: body.base_sha, base_raw: body.base_raw, force: body.force }, paths)
    // 起点不是盘上那一版 ⇒ 与知识库同一句话：409 + 盘上那份，让界面摆「看盘上那份 / 仍然覆盖」，
    // 不替人覆盖（Obsidian 或另一个窗口刚改过的那一段字，静默保存就是洗掉它）。
    if (r.conflict) {
      return rsend(409, {
        ok: false,
        error: 'conflict',
        message: r.diskSha
          ? '这张卡的任务书在你打开之后被别处改过（Obsidian 或另一个窗口），照现在这样保存会把那一次改动洗掉 —— 你的改动一个字都没写进盘上。想看那份盘上的内容就点「看盘上那份」，确认要用你这一版就点「仍然覆盖」。'
          : '这张卡的任务书在盘上已经不见了（被删掉，或从来没落过盘），照现在这样保存等于凭空重写一篇 —— 你的改动一个字都没写进去。确认要用你这一版就点「仍然覆盖」。',
        disk_sha: r.diskSha,
        disk_raw: r.diskRaw ?? '',
      })
    }
    // `merged` 是"外部改动被三方合并干净"那一句（与知识库那条 PUT 同名）；没合成就走上面那条 409
    return rsend(200, { ok: r.ok, rejected: r.rejected, id: String(body.id || ''), beforeBytes: r.beforeBytes, afterBytes: r.afterBytes, keptKeys: r.keptKeys, ...(r.merged ? { merged: r.merged } : {}) })
  }

  // ── 愿景文档（清单分组的数据源）────────────────────────────────────────────
  if (method === 'GET' && path === '/api/tasks/visions') {
    const v = readVisions(paths)
    return rsend(200, { ok: v.source === 'ok' || v.source === 'missing', source: v.source, docs: v.docs, unreadable: v.unreadable, droppedTasks: v.droppedTasks, error: v.error || '' })
  }

  if (method === 'POST' && path === '/api/tasks/vision/edit') {
    const body = (json || {}) as Record<string, unknown>
    if (body.confirm !== true) {
      return rsend(200, { ok: false, rejected: '写愿景文档必须显式带 confirm:true（它决定哪些卡算同一组、哪一组算完成）' })
    }
    const r = writeVision({ id: body.id, title: body.title, tasks: body.tasks, goal: body.goal }, paths)
    return rsend(200, { ok: r.ok, rejected: r.rejected, file: r.file, tasksDropped: r.tasksDropped })
  }

  return false
}
