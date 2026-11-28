/**
 * task-claim-gate.ts — 「这次改任务账的调用是有主的吗」的唯一判定（纯函数，零 I/O）：管 `routes-tasks.ts` 的
 * move / undo / run / edit 四个写口 —— 它们物理上不经 `tool-perms.ts` 第五维，自己只有 `confirm:true` 一道，
 * 而 `actorOf()` 的身份由 `body.actor` 自报。三条口径（与 `tool-perms.ts` 故意同型，同一件事不许两套规矩）：
 * **1** `via` **缺省 = 进程外**（fail-closed：这四口人机共用，缺省放行就是给「不声明来源」留绕路），仓内路径
 * 各自在**唯一写点**显式声明（见 `TASK_WRITE_VIA`）；**2** 只认 `actorId` + 宿主查好的 `leaseHeld`（`takeovers.isTaken()`
 * 判过期）；**3** 进程外报不出身份 ⇒ 直接拒（流水要有主）。
 * ⚠ **2026-11-06 用户裁定：§2.17 免接管例外废止** —— 原口径 4（`via:'external-agent'` 只免「约」）不再存在；
 * 外部改账一律走 §2.14 接管（先登记取约）。历史推理存档见 `docs/constitution/notes/2-17-external-agent.md`。
 */

/** 仓内两条已知路径的来源标识（**只有这两个值**算豁免；其余一律按进程外处理）。
 *  ⚠ 原第三个字面量 `externalAgent: 'external-agent'`（§2.17 免接管口）已随废止删除 ——
 *  该值现在是「未知 via」，按进程外走身份→约两道检查，且拒因里点名废止（见 decideTaskWrite）。 */
export const TASK_WRITE_VIA = {
  /** 浏览器里的任务台界面（`use-task-board.ts` 那一处唯一写点，人拖卡/改详情都走它） */
  boardUi: 'board-ui',
  /** 应用内助手的工具面（`task_update`；那条链经 server 注入的 host，物理上不经本函数） */
  agentTool: 'agent-tool',
} as const

export type TaskWriteVia = (typeof TASK_WRITE_VIA)[keyof typeof TASK_WRITE_VIA]

/**
 * 受本闸管辖的写口名单 —— 精确集合，不是前缀放行（同 `repo-hygiene` 白名单口径）。
 *
 * **为什么是这四个、不是全部写口**：
 *   · move / undo / run / edit = 动**账**：落活动流水、改权威清单、跑验收并可能把完成的卡打回。
 *   · sync 不在内：它只把「人直接改过的那张表」重导出成清单，**不改任何一张卡的内容**，
 *     也不落活动流水（它是导出补齐，不是领活）。把它拦掉会在「别人手改了表、按一下同步」
 *     这条纯维护动作上锁死用户。
 *   · doc/edit 与 vision/edit 不在内：那是**施工图与愿景文档**（`.aziya/tasks/<id>.md`），
 *     治理归属见 AGENTS.md §3/§7，不属「领任务」；它们同样只有 confirm 一道，记账在
 *     宪法 §2.11 与任务账 一族。
 * 加新写口时**必须**先想清这一格：漏一个 = 一条新的无主改账路（那正是本函数要治的病）。
 */
export const TASK_WRITE_GATED = ['/api/tasks/board/move', '/api/tasks/board/undo', '/api/tasks/board/run', '/api/tasks/board/edit'] as const

export type TaskWritePath = (typeof TASK_WRITE_GATED)[number]

/** 宿主要查的两件事实：指名的人是谁、那个人此刻有没有约。判定本身零 I/O（可单测） */
export interface TaskWriteGateInput {
  /** 这次要打的口 */
  path: string
  /** 调用方声明的来源；**缺省 / 未知值一律按进程外处理**（见头注口径 1） */
  via?: unknown
  /** 指名的人（`actor.id`）；进程外报不出来就是空 */
  actorId?: unknown
  /** 宿主查好的持约事实（`takeovers.isTaken(actorId)`，读时判过期） */
  leaseHeld?: boolean
}

/** 拒因里要带的「怎么改」—— 与 `tool-perms.ts` 同一条要求：失败必须可诊断（§1.6） */
const HOW_TO_CLAIM = [
  '先在 POST /api/takeover/controllers 登记控制者并取得一次性口令，',
  '再 POST /api/agents/<id>/takeover 取一份接管约（leaseId 与口令续期各是一条路），',
  '然后在这次请求里带上 actor:{id,name} 与 via 之外的一切正常字段重发。',
  '约会过期（读时即判过期），过期后必须重新取约。',
].join('')

/** §2.17 废止后的点名拒因（2026-11-06）：带 via:"external-agent" 的调用一眼认出、一句说清 */
const HOW_TO_CLAIM_AFTER_REPEAL =
  'via:"external-agent" 免接管口已废止（2026-11-06 用户裁定，宪法 §2.17 撤销）—— 外部改任务账一律先持接管约。' + HOW_TO_CLAIM

/**
 * 这条请求能不能改任务账。
 * 返回 `ok:false` 时 `reason` 是要回给人/模型的那句话 —— 必须说清「谁被拒、为什么、怎么改」。
 */
export function decideTaskWrite(o: TaskWriteGateInput): { ok: boolean; reason?: string; gate: 'bypass' | 'declared' | 'workflow' | 'lease' | 'identity' | 'scope' } {
  // 不在本闸管辖范围 ⇒ 放行。**刻意不做前缀匹配**：`/api/tasks/board/move` 与
  // `/api/tasks/board/moves` 必须分得开，否则将来加一条真端点会被这条闸无声吃掉。
  if (!(TASK_WRITE_GATED as readonly string[]).includes(o.path)) return { ok: true, gate: 'scope' }

  // 仓内两条已知路径：显式声明来源即放行。**必须是精确匹配两个字面量之一** ——
  // 「以 board-ui 开头」「包含 ui」这种宽松判据等于给绕路开门。
  if (o.via === TASK_WRITE_VIA.boardUi || o.via === TASK_WRITE_VIA.agentTool) return { ok: true, gate: 'declared' }

  // 到这里 = 进程外（缺省或未知 via，含已废止的 external-agent）。先问身份：改账要落活动流水，匿名的那一行没有主。
  const actorId = String(o.actorId ?? '').trim()
  if (!actorId) {
    return {
      ok: false,
      gate: 'identity',
      reason: `改任务账必须指名是谁在改（actor.id）—— 活动流水那一行「谁在做 / 从几点开始」是从它算出来的，报不出身份的领活等于这张卡没人负责。${HOW_TO_CLAIM}`,
    }
  }

  // ★ §2.17 免接管口已废止（2026-11-06）：external-agent 一律按进程外拒，点名说明去哪条正路。
  if (o.via === 'external-agent') {
    return { ok: false, gate: 'lease', reason: `${actorId} 要动任务账，但走的是已废止的免接管口。${HOW_TO_CLAIM_AFTER_REPEAL}` }
  }

  // 再问约：身份可以自报（名册内真实存在的 id 就过），约不能自报。
  if (o.leaseHeld !== true) {
    return {
      ok: false,
      gate: 'lease',
      reason: `${actorId} 要动任务账，而这次调用没有声明来源（也没带 via）—— 按进程外处理：进程外改任务账必须先持一份未过期的接管约，这是宪法 §2.14「领任务须有主」的那道闸，与危险工具那道（§2.10 规则 6 第五维）同一条理由。${HOW_TO_CLAIM}`,
    }
  }

  return { ok: true, gate: 'lease' }
}
