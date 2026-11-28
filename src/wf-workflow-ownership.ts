/**
 * workflow-ownership.ts — 「哪张图归谁」的解析与裁决（纯函数，零 I/O）。
 * 需求：wq 可专人研究；工作流可多助手共管，一主多辅。档案 workflows: {owned:[{page,role}]}（一图一角色一条事实）。
 * 裁决：① 未设专责 = 不限制（没写不许会让所有 workflow_run 静默拒答；界面显式写「未设专责(不限)」）；
 * ② 单节点也按图裁：类型→哪些图在用→取交集；一图都不在 = 类型不存在，照拒（打错字不静默放过）。
 */

export type WorkflowRole = 'owner' | 'support'

export interface OwnedWorkflow {
  page: string
  role: WorkflowRole
}

const ROLES: readonly string[] = ['owner', 'support']

/** 角色 → 中文（界面与拒绝理由共读，避免同一件事两处各译一遍） */
export function workflowRoleLabel(role: WorkflowRole | string): string {
  return role === 'owner' ? '主责' : role === 'support' ? '协助' : String(role || '')
}

/**
 * 容错解析：档案是用户可编辑的盘上数据，坏条目要**丢掉并留痕**，不是整段读崩。
 * 同页重复出现时以先出现的为准（写侧由界面保证唯一，这里只兜底不报错）。
 */
export function parseOwnedWorkflows(raw: unknown): { owned: OwnedWorkflow[]; dropped: unknown[] } {
  const list = Array.isArray(raw) ? raw : []
  const owned: OwnedWorkflow[] = []
  const dropped: unknown[] = []
  const seen = new Set<string>()
  for (const item of list) {
    const o = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    const page = String(o.page ?? '').trim()
    const role = String(o.role ?? '').trim()
    if (!page || !ROLES.includes(role) || seen.has(page)) {
      dropped.push(item)
      continue
    }
    seen.add(page)
    owned.push({ page, role: role as WorkflowRole })
  }
  return { owned, dropped }
}

/** 只取页名（界面与执行口都要用，收在一处） */
export function ownedPages(owned: OwnedWorkflow[]): string[] {
  return owned.map((o) => o.page)
}

/** 该页在名册里的负责人（owner 在前、support 在后；用于拒绝理由里指名道姓） */

export interface AccessRequest {
  /** 整链运行的目标页 */
  page?: string
  /** 单节点运行：该类型实际出现在哪些图里（由宿主解析后传入，本模块不读盘） */
  pagesForType?: string[]
}

export interface AccessDecision {
  allow: boolean
  /** 拒绝理由（原样回给模型，它要据此自我纠正，所以必须是人话且带下一步指引） */
  reason?: string
  /** 放行时的说明：让「不限制」与「在你的授权范围内」在留痕上可区分 */
  note?: string
}

/**
 * 一次调用该不该放行。
 * `owned` 为空 ⇒ 该助手未设专责 ⇒ 不限制（见文件头 ①）；
 * 非空 ⇒ 只许碰清单里的图。
 */
export function decideWorkflowAccess(owned: OwnedWorkflow[], req: AccessRequest): AccessDecision {
  if (!owned.length) return { allow: true, note: '未设专责工作流（不限制）' }
  const mine = new Set(ownedPages(owned))
  const allowList = [...mine].join(', ')

  if (typeof req.page === 'string' && req.page) {
    if (mine.has(req.page)) return { allow: true }
    const role = owned.find((o) => o.page === req.page)?.role
    return {
      allow: false,
      reason: `你的专责清单是 [${allowList}]，不含「${req.page}」`
        + (role ? `（你在该图的角色：${workflowRoleLabel(role)}）` : '')
        + `。要跑它请先由用户在该助手的档案卡「负责的工作流」里加上这一页。`,
    }
  }

  if (Array.isArray(req.pagesForType)) {
    if (!req.pagesForType.length) {
      return {
        allow: false,
        reason: `没有任何工作流图使用这个节点类型，无法判定归属（可能是类型名写错）。你的专责清单：[${allowList}]。`,
      }
    }
    const hit = req.pagesForType.filter((p) => mine.has(p))
    if (hit.length) return { allow: true }
    return {
      allow: false,
      reason: `该类型只出现在 [${req.pagesForType.join(', ')}]，与你的专责清单 [${allowList}] 无交集。`,
    }
  }

  return { allow: false, reason: '缺少 page 或节点类型，无法判定归属。' }
}
