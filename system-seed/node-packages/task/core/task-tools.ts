/**
 * task-tools.ts — 工具面 task_update：让助手与控制者改得动任务账（用户 2026-10-02 口径）。
 * 图仍不写账，但带身份的助手/控制者可经这件工具显式下笔；schema 与透传住这里，实现由 server.ts 注入
 * （直接 import task-board-store 会把 node:fs 拖进浏览器包）。
 * 五条判据：① 动作是九枚举，不收 URL/路径；② 写必须 confirm:true 且回带 before/after；
 * ③ 删除只认显式 remove（删表行 ≠ 删任务）；④ 状态只有 move 一个动作，edit 的 patch.status 点名拒并指路；
 * ⑤ move 落的那行流水是「谁在做/何时/可撤销」的唯一来源，工具面也必须走它。
 */
import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
import { DETAIL_WRITE_FIELDS, ADD_FIELDS, MOVE_COLUMNS, MOVE_COLUMNS_TEXT, type MoveColumn } from './task-doc-spec.ts'
export interface TaskBoardHost {
  /** 读清单与看板视图（等价 GET /api/tasks/board） */
  read(): Promise<Record<string, unknown>> | Record<string, unknown>
  /** 一次改动（等价 POST /api/tasks/board/edit）；`vision` 走 text 那一格 */
  edit(action: 'edit' | 'add' | 'remove' | 'vision', id: string, patch: Record<string, unknown>, vision?: string): Promise<Record<string, unknown>> | Record<string, unknown>
  /** 状态列那一格（等价 POST /api/tasks/board/move）—— 会同时落一行活动流水 */
  move(id: string, input: { to?: string; statusText?: string; reason?: string }, actor: { id: string; name?: string }): Promise<Record<string, unknown>> | Record<string, unknown>
  /** 撤销那一次拖动（等价 POST /api/tasks/board/undo） */
  undo(id: string, moveId: string, actor: { id: string; name?: string }): Promise<Record<string, unknown>> | Record<string, unknown>
  /** 手动三方对账（等价 POST /api/tasks/board/sync） */
  sync(): Promise<Record<string, unknown>> | Record<string, unknown>
}

let host: TaskBoardHost | null = null

export function registerTaskBoardHost(h: TaskBoardHost | null): void {
  host = h
}

function needHost(): TaskBoardHost {
  if (!host) throw new Error('任务清单宿主未注册（task_update 只在应用后端进程内可用）')
  return host
}

/** 导出：判据只有一处实现（§0 硬规则 2）—— 锁 `soara-autocode-skill` 要拿它核对
 *  skill 文档教的九个动作与本枚举逐个对齐，抄一份到锁里就会各自漂。 */
export const ACTIONS = ['list', 'read', 'move', 'undo', 'edit', 'add', 'remove', 'vision', 'sync'] as const
type Action = (typeof ACTIONS)[number]
/**
 * 写档那一档。`sync` 也在里面：它只在有差异时重写任务账，但「重写一份共享文档」这件事
 * 本身就该是显式的 —— 别的会话可能正在写它（/那族踩踏的成因从来不是内容，是时机）。
 */
const WRITE_ACTIONS = new Set<Action>(['move', 'undo', 'edit', 'add', 'remove', 'vision', 'sync'])

/** edit 与 add 的可写字段分开两份（新卡要落在某一列所以 add 带 status；edit 的 status 走 move） */
const EDIT_KEYS = DETAIL_WRITE_FIELDS as readonly string[]
const ADD_KEYS = ADD_FIELDS as readonly string[]

function sanitizePatch(raw: unknown, keys: readonly string[]): { patch: Record<string, string>; dropped: string[] } {
  const o = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const patch: Record<string, string> = {}
  const dropped: string[] = []
  for (const [k, v] of Object.entries(o)) {
    if (!keys.includes(k)) { dropped.push(k); continue }
    if (v === null || v === undefined) { dropped.push(k); continue }
    patch[k] = String(v)
  }
  return { patch, dropped }
}

/** 人话摘要由**结构化对象**派生（⑤ 那处收口）：两处各拼一句迟早互相打脸 */
function summarize(data: Record<string, unknown>): string {
  if (data.ok === false) return String(data.rejected || data.error || '这一轮没改成（没给原因）')
  const action = String(data.action || '')
  if (action === 'list') {
    const kinds = (data.kinds || {}) as Record<string, unknown>
    const active = Array.isArray(data.active) ? data.active : []
    // **机器面按五档**逐项列（第一版手写四档 ⇒ 报给 agent 的总数加起来不等于 total，它拿这个数做判断）。
    // 界面那一份合成四列是 `family-defs` 的 `BOARD_VISIBLE_COLUMNS`；这里要分得开「收尾」与「放弃」。
    const head = `清单 ${data.total ?? '—'} 张：` + MOVE_COLUMNS.map((c) => `${MOVE_COLUMNS_TEXT[c]} ${kinds[c] ?? '—'}`).join(' / ')
    const who = active.length
      ? `；正在有人做：${active.map((a) => { const o = (a || {}) as Record<string, unknown>; return `${o.id}(${o.agentName || o.agentId || '?'})` }).join(' ')}`
      : '；当前没人领取'
    const drift = data.ledger && typeof data.ledger === 'object' && (data.ledger as Record<string, unknown>).drift
      ? '；⚠任务账与清单不一致 —— 先 sync 再改，否则你的改动会被对账覆盖'
      : ''
    return head + who + drift
  }
  if (action === 'sync') return `对账完成：清单 ${data.cards ?? '—'} 张${data.imported ? `，从表里导进 ${data.imported} 张` : ''}${data.mdWins ? `，按表更新 ${data.mdWins} 张` : ''}${data.restored ? `，把 ${data.restored} 张带回表里` : ''}${data.wroteLedger ? '；任务账已重写' : '；任务账无需改动'}`
  // read 不是写动作，绝不能落进下面那句「已改 …」—— 那会把一次只读说成一次改动
  if (action === 'read') {
    const c = (data.card || {}) as Record<string, unknown>
    const doc = c.hasDoc === true ? '有施工图' : c.hasDoc === false ? '无施工图' : '施工图未查'
    const col = MOVE_COLUMNS_TEXT[c.kind as MoveColumn] || String(c.kind || '—')
    const h = (c.holder || null) as Record<string, unknown> | null
    return `${c.id}｜列=${col}｜状态=${String(c.status || '状态未写')}｜${doc}${h ? `｜拿着的人=${h.agentName || h.agentId || '?'}${h.at ? `（自 ${String(h.at).slice(11, 16)}）` : ''}` : ''}｜${String(c.text || c.task || '')}`
  }
  // 拖动与撤销都说得出「从哪列到哪列 + 状态列现在的原文」—— 只回一句「已改」的那本账没法复盘，
  // 而这两颗动作恰好是**唯一**允许程序写 L1 的那一格（用户 2026-10-02 拍板的那条例外规矩）
  if (action === 'move' || action === 'undo') {
    const from = MOVE_COLUMNS_TEXT[data.from as MoveColumn] || '—'
    const to = MOVE_COLUMNS_TEXT[data.to as MoveColumn] || '—'
    const after = (data.after || {}) as Record<string, unknown>
    const mv = (data.move || {}) as Record<string, unknown>
    // **同列重新认领说另一句话**：状态列一个字没动，这次改的是「谁在做」。把「已挪动 A → A」
    // 当收据发出去，就是拿一件没发生的事替这次动作签字（§1.6），而调用方下一步会去查那一格有没有变。
    if (action === 'move' && data.reclaim === true) {
      return `已认领 ${data.id}：状态列本来就写着「${String(after.status || '—')}」（这一格没改动），`
        + `这次落的是「谁在做」${mv.moveId ? `（流水 ${mv.moveId}，可撤）` : ''} —— 界面上那一格会从「没人认领」换成你的名字`
    }
    //任务账那一行到底写没写成，要说得出**凭据**。旧写法读的是 `data.syncError` 那一个字符串，
    // 而它非空的原因有三种（任务账写失败 / 本轮本来就一致没得写 / 清单为空不写）⇒ 拼成一句
    // 「已同步」或「没写动」就是把三件相反的事说成一件；现在按三格分开讲。
    const landed = data.wroteLedger === true
    const stillPending = Array.isArray(data.pendingExport) && (data.pendingExport as string[]).includes(String(data.id))
    const ledgerSaid = landed
      ? '任务账那一行的状态列已同步'
      : stillPending
        ? `任务账那一行**还没写成**（${String(data.syncError || '原因未给出')}）—— 这一格已记进待补清单，下一次对账以清单为准，不会被表的旧值盖回去`
        : '任务账那一行本轮没有要写的改动（两边本来就一致）'
    return `${action === 'undo' ? '已撤回' : '已挪动'} ${data.id}：${from} → ${to}，状态列现在写着「${String(after.status || '—')}」${mv.moveId ? `（流水 ${mv.moveId}，可撤）` : ''}；${ledgerSaid}`
  }
  return `已${action === 'vision' ? '改愿景' : action === 'add' ? '新增' : action === 'remove' ? '删除' : '改'}${data.id ? ` ${data.id}` : ''}（清单 ${data.cards ?? '—'} 张）`
}

export function createTaskTool(): AgentTool {
  return {
    name: 'task_update',
    dangerous: true,
    description:
      '读或改任务清单（权威源 = .aziya/tasks/board.json；任务账那张表由它导出，不是反过来）。' +
      'action: list（读清单与四态计数）/ read（读一张，含它有没有施工图、谁在拿着）' +
      ` / move（**状态列唯一的写口 = 把卡拖进某一列**，to 取 ${MOVE_COLUMNS.join(' / ')}；也可给 statusText 写一句 §2 口径的原文，如「完成（2026-10-02）」「部分完成（3/5 条判据过了）」—— 拖进 archived 必须给 reason）` +
      ' / undo（撤销那一次拖动，要给 moveId）' +
      ` / edit（改详情：${DETAIL_WRITE_FIELDS.join(' / ')}；**状态列不在这里**，走 move）` +
      ' / add（新增一张）/ remove（删除一张）/ vision（改项目愿景）' +
      ' / sync（与任务账做一次三方对账：有人直接改了表就按表更新清单，并把导出补齐）。' +
      '写动作必须带 confirm: true。' +
      '两条要注意：① 只在 AGENTS.md 里删一行不算删除任务（导出会带回来），要真删走 remove；' +
      '② 每一次 move 都同时落一行活动流水，界面上「谁在做 / 从几点开始 / 撤销」就是从它读的 —— 所以别用 edit 去绕它。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: [...ACTIONS], description: '要做的事（枚举，不接受任意路径或 URL）' },
        id: { type: 'string', description: '卡号，如 / b（list / vision / sync 不需要；add 是新建，本来就没有号，别传）' },
        to: { type: 'string', enum: [...MOVE_COLUMNS], description: `move 的目标列（界面四列：${MOVE_COLUMNS.map((c) => MOVE_COLUMNS_TEXT[c]).join(' / ')}）` },
        statusText: { type: 'string', description: 'move 时可给一句 §2 口径的状态原文；给了就必须与 to 属于同一列，否则被拒' },
        reason: { type: 'string', description: 'move 到 archived 时必填：这一张为什么取消（§2：取消必须写原因）' },
        moveId: { type: 'string', description: 'undo 要撤的那一条（read/list 回来的 lastMove.moveId 就是它）' },
        patch: {
          type: 'object',
          description: `edit 的字段：${DETAIL_WRITE_FIELDS.join(' / ')}；add 可另带 status（新卡要落在哪一列）。表外键会被点名拒收`,
        },
        vision: { type: 'string', description: 'action=vision 时的新愿景文本' },
        confirm: { type: 'boolean', description: '写动作必须显式 true（这一格管「这次真打算改账」）' },
      },
      required: ['action'],
    },
    execute: async (args: Record<string, unknown>, ctx?: ToolExecutionContext) => {
      const action = String(args?.action || '') as Action
      if (!ACTIONS.includes(action)) {
        return { __text: `未知 action「${action}」—— 合法: ${ACTIONS.join(' / ')}`, __ok: false }
      }
      const id = String(args?.id || '').trim()
      // `sync` 不需要卡号（它整账对账）；`vision` 同理；**`add` 同理 —— 新建的那一张还没有号**
      // （2026-10-22 那轮只放开了 sync/vision，`add` 仍被挡在「必须给 id」上：
      //  2026-10-23 接管实测，她工具面建一张卡必然失败，而 REST 那条口 `POST /api/tasks/board/edit`
      //  带 action:add 不传 id 是**能建成**的（本轮 ~五张卡都从那一条口建出来）。
      //  同一件事两个口一个能做一个做不了 = 人机不同形，宪法 §1.6。）
      if (action !== 'list' && action !== 'vision' && action !== 'sync' && action !== 'add' && !id) {
        return { __text: `action=${action} 必须给 id（要改哪一张；不确定就先 action:list 读一遍清单）`, __ok: false }
      }
      if (WRITE_ACTIONS.has(action) && args?.confirm !== true) {
        return { __text: `写动作 ${action} 必须显式带 confirm:true —— 这一格管的是「这一次是不是真打算改任务账」，与会话级批准是两维；缺它一个拼错的参数就会改掉权威清单`, __ok: false }
      }
      let patch: Record<string, string> = {}
      let dropped: string[] = []
      if (action === 'edit' || action === 'add') {
        const keys = action === 'add' ? ADD_KEYS : EDIT_KEYS
        const s = sanitizePatch(args?.patch, keys)
        patch = s.patch
        dropped = s.dropped
        if (dropped.length) {
          return { __text: `这些字段不在 ${action} 的形状里，已拒收：${dropped.join(' / ')}。可改的只有：${keys.join(' / ')}${action === 'edit' ? '（状态列走 action:move —— 那条口才会落活动流水，界面上才说得出谁在做、从几点开始、能不能撤）' : ''}`, __ok: false }
        }
        if (action === 'edit' && !Object.keys(patch).length) {
          return { __text: 'edit 至少要改一个字段（空的 patch 我拒了 —— 落一条「改了什么：无」的账没有意义）', __ok: false }
        }
        if (action === 'add' && !String(patch.task || '').trim()) {
          return { __text: 'add 必须给 patch.task（新卡那一格说清要做什么，空任务的卡在账上说不清是哪件事）', __ok: false }
        }
      }
      // 活动流水那一行要写「谁做的这个动作」—— 身份只可能来自 ctx.agentId（模型侧 schema 里没有
      // agentId 入口，参数里塞的那个不认，与 workflow_run 同一条口径）。所以没有身份就大声拒，
      // 而不是悄悄写一行 `agentId: ''` 的流水（appendMove 也会拒，但那句拒因说不清是"你该带身份"）。
      const actorId = String(ctx?.agentId || '').trim()
      if ((action === 'move' || action === 'undo') && !actorId) {
        return { __text: `${action} 被拒：这一轮没有身份（ctx.agentId 为空）。拖动会往活动流水落一行「谁挪的」，那一格空着这条流水就撤不了、也说不出谁在做 —— 请用她的会话或 /api/agent/tool 带 agentId 再跑`, __ok: false }
      }
      try {
        if (action === 'list') {
          const view = await needHost().read()
          // buildBoardView 的真实形状是 { board:{cards}, views, kinds, ... } —— 没有顶层 total。
          // 旧写法读 view.total / view.vision 于是清单一直是「— 张」、愿景恒空（2026-10-22 实测）。
          const rows = Array.isArray(view.views) ? view.views : []
          const rawCards = Array.isArray((view.board as { cards?: unknown })?.cards) ? (view.board as { cards: unknown[] }).cards : []
          const total = rows.length || rawCards.length || Number(view.total) || 0
          const source = String((view.read as { source?: unknown })?.source ?? view.source ?? '')
          const data = { ok: true, action, total, kinds: view.kinds, milestones: view.milestones, active: view.active, vision: view.visions ?? view.vision, ledger: view.ledger, source }
          return { __text: summarize(data), __structured: data }
        }
        if (action === 'read') {
          const view = (await needHost().read()) as Record<string, unknown>
          // 视图行（含 lastMove / holder / hasDoc）才是 read 要的形状；只有宿主回老形状时才退回
          // 顶层 cards 或 board.cards。旧写法只认顶层 view.cards ⇒ 永远「共 0 张」。
          const rows = Array.isArray(view.views) ? (view.views as Array<Record<string, unknown>>) : []
          const rawCards = Array.isArray((view.board as { cards?: unknown })?.cards) ? ((view.board as { cards: unknown[] }).cards as Array<Record<string, unknown>>) : []
          const cards = rows.length ? rows : Array.isArray(view.cards) ? (view.cards as Array<Record<string, unknown>>) : rawCards
          const hit = cards.find((c) => String(c.id) === id)
          if (!hit) {
            return { __text: `清单里没有 ${id}（共 ${cards.length} 张）。要改账上确实有的那张，先 action:list 看清卡号。`, __ok: false }
          }
          const data = { ok: true, action, card: hit }
          return { __text: summarize(data), __structured: data }
        }
        if (action === 'move' || action === 'undo') {
          if (action === 'move' && args?.to === undefined && args?.statusText === undefined) {
            return { __text: `move 要给 to（${MOVE_COLUMNS.join(' / ')}）或 statusText（§2 口径的一句原文）—— 两个都没给就不动状态列：一次没人要求的写比不写更坏`, __ok: false }
          }
          if (action === 'undo' && !String(args?.moveId || '').trim()) {
            return { __text: 'undo 必须给 moveId（撤哪一次动作）；read 一张卡回来的 lastMove.moveId 就是它', __ok: false }
          }
          const actor = { id: actorId, name: '' }
          const r = (action === 'move'
            ? await needHost().move(id, {
                to: args?.to === undefined ? undefined : String(args.to),
                statusText: args?.statusText === undefined ? undefined : String(args.statusText),
                reason: String(args?.reason ?? ''),
              }, actor)
            : await needHost().undo(id, String(args?.moveId || ''), actor)) as Record<string, unknown>
          if (r.ok !== true) {
            return { __text: `${action} 被拒：${r.rejected || r.error || '没给原因'}`, __ok: false }
          }
          const sync = (r.sync || {}) as Record<string, unknown>
          // 三格分开带：**写成了 / 没写成但记进待补 / 本轮本来就一致**。旧pack 只带一个 `syncError`
          // 字符串，而它非空的原因有三种（写失败、本轮没改动、清单为空不写），拼成一句
          // 「任务账已同步 / 没写动」就是把三种相反的情况说成一种（§1.6）。
          const pending = Array.isArray(sync.pendingExport) ? (sync.pendingExport as unknown[]).map(String) : []
          const data = {
            ok: true,
            action,
            id,
            from: r.from ?? '',
            to: r.to ?? '',
            before: r.before ?? null,
            after: r.after ?? null,
            move: r.move ?? null,
            cards: r.cards,
            reclaim: r.reclaim === true,
            wroteLedger: sync.wroteLedger === true,
            pendingExport: pending,
            syncError: String(sync.ledgerError || sync.error || ''),
          }
          return { __text: summarize(data as unknown as Record<string, unknown>), __structured: data }
        }
        if (action === 'sync') {
          const r = (await needHost().sync()) as Record<string, unknown>
          const data = {
            ok: r.ok !== false,
            action,
            cards: r.cards,
            imported: Array.isArray(r.imported) ? (r.imported as string[]).length : 0,
            mdWins: Array.isArray(r.mdWins) ? (r.mdWins as string[]).length : 0,
            restored: Array.isArray(r.restored) ? (r.restored as string[]).length : 0,
            droppedByDelete: Array.isArray(r.droppedByDelete) ? (r.droppedByDelete as string[]).length : 0,
            wroteLedger: r.wroteLedger === true,
            ledgerError: r.ledgerError || '',
          }
          return { __text: summarize(data as unknown as Record<string, unknown>), __structured: data }
        }
        const r = (await needHost().edit(action as 'edit' | 'add' | 'remove' | 'vision', id, patch, String(args?.vision ?? ''))) as Record<string, unknown>
        if (r.ok !== true) {
          return { __text: `${action} 被拒：${r.rejected || r.error || '没给原因'}`, __ok: false }
        }
        const data = {
          ok: true,
          action,
          // `add` 的卡号是**后端现算的**，调用方给的那个 id 本来就是空（刚把免号放开）。
          // 旧写法 `id: id || undefined` 于是让 add 的回话停在「已新增（清单 341 张）」——
          // 号就在 `r.after.id` 里却不报出去。2026-10-23 她真循环里的原话：
          // 「卡号 （**add 没回卡号，我从 board.json grep 定位的**）」—— 多绕一整步去猜自己刚建的卡。
          id: id || (r.after as { id?: string } | undefined)?.id || undefined,
          before: r.before ?? null,
          after: r.after ?? null,
          cards: r.cards,
          syncError: ((r.sync || {}) as Record<string, unknown>).ledgerError || '',
        }
        return { __text: summarize(data as unknown as Record<string, unknown>), __structured: data }
      } catch (e) {
        // 抛错也要出声：宿主没注册 / store 抛的系统错，回一句 ok:false 比让调用方拿到 undefined 强
        return { __text: `task_update 这一轮失败：${e instanceof Error ? e.message : String(e)}`, __ok: false }
      }
    },
  }
}

/** 名册里的一件（与 `pageTools` / `storeTools` 同形：一族一数组，本族只一件） */
export const taskTools: AgentTool[] = [createTaskTool()]
