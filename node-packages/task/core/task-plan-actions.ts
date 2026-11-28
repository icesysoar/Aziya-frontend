/**
 * automation-actions/task-plan-actions.ts —— 人生规划两动作（，2026-11-16 用户裁定）
 * ============================================================================
 * `auto.task.decompose`：取账上一张计划卡（kind=year/month），按维度相关性约束 +
 * rule-power 模型卡清单（≤40，kb.absorb 同款纪律）让 LLM 拆出下一层计划**建议**。
 * 建议是建议：输出 SUGGESTIONS JSON 文本就停 —— 审批与改写都在人手里，经 `auto.task.commit`
 * 才落账（建议态零写库，判据）。
 *
 * `auto.task.commit`：把（人改过的）建议行真写进任务账。CONFIRM=false 只报「会加哪些」；
 * true 才走 editBoardCard('add') 唯一写口，并把新卡号回写父卡 children（计划树成形）。
 *
 * 三条硬口径（与 dedupe-actions 同族）：
 * ① 账上没有这张卡 / 不是计划卡（planLevel 空）⇒ 当场点名，不拿空建议冒充成功；
 * ② LLM 没接（执行器未注入）⇒ 显式报「这条要 LLM」，不返回假建议；
 * ③ commit 的行缺 task ⇒ 指名第几行 —— 静默跳过会让「拆了 12 条」与「入了 11 条」无人对账。
 * 路径注入：测试用第二参传 tmp BoardPaths，绝不读写生产账（本仓最贵的事故族）。
 */
import type { AutomationResult } from '../../../src/core-shared.ts'
import { msg } from '../../../src/core-shared.ts'
import { readBoard, editBoardCard, type BoardPaths } from './task-board-store.ts'
import { DEFAULT_TASK_PATHS } from './task-store.ts'
import { LIFE_DOMAINS } from './task-board.ts'
import { KB_LLM_MAX_TOKENS } from '../../kb/core/kb-llm-target.ts'
import fsMod from 'node:fs'
import pathMod from 'node:path'
/** 任务账那几个路径键的最小形状（BoardPaths 三键，测试传 tmp） */
type TaskBoardPaths = Pick<BoardPaths, 'boardFile' | 'ledgerFile' | 'tasksRoot'>

const DEFAULT_BOARD_PATHS: TaskBoardPaths = {
  boardFile: DEFAULT_TASK_PATHS.boardFile,
  ledgerFile: DEFAULT_TASK_PATHS.ledgerFile,
  tasksRoot: DEFAULT_TASK_PATHS.tasksRoot,
}

/** rule-power 概念卡库的缺省落点（用户裁定 2026-11-06：库住 ~/.workbuddy/skills） */
const RULE_POWER_DIR = pathMod.join(
  process.env.USERPROFILE || process.env.HOME || '',
  '.workbuddy', 'skills', 'soara-rule-power', 'references', 'cards',
)

/* ── LLM 执行器注入（setDeepDistillExecutor 同款手法：语义只此一份，接线在 server.ts）── */
type TaskPlanLlm = (req: { system: string; user: string }) => Promise<string>
let taskPlanLlm: TaskPlanLlm | null = null
export function setTaskPlanLlmExecutor(fn: TaskPlanLlm | null): void { taskPlanLlm = fn }

/* ── rule-power 概念清单（≤40）：只取文件名词条，不解析正文（够提示词用，不造第二份索引）── */
export function rulePowerConcepts(dir = RULE_POWER_DIR, max = 40): string[] {
  try {
    const names = fsMod.readdirSync(dir)
      .filter((f) => f.endsWith('.md'))
      .map((f) => f.replace(/\.md$/, '').trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'zh'))
    return names.slice(0, max)
  } catch {
    return []
  }
}

/* ── 建议行的归一：枚举外落缺省（与 normalizeBoard 同口径，宁缺勿脏）── */
export interface SuggestRow {
  task: string
  planLevel: string
  lifeDomain: string
  startDate: string
  dueDate: string
  priority: number
  note: string
}
const PLAN_LEVELS = ['year', 'month', 'week', 'day']
const levelOf = (v: unknown): string => (typeof v === 'string' && PLAN_LEVELS.includes(v) ? v : '')
const domainOfV = (v: unknown): string => (typeof v === 'string' && (LIFE_DOMAINS as readonly string[]).includes(v) ? v : '')

function normalizeSuggestion(raw: unknown): SuggestRow | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const task = String(o.task ?? '').trim()
  if (!task) return null
  const num = typeof o.priority === 'number' && o.priority >= 0 && o.priority <= 3 ? Math.round(o.priority) : 0
  return {
    task: task.slice(0, 500),
    planLevel: levelOf(o.planLevel),
    lifeDomain: domainOfV(o.lifeDomain),
    startDate: String(o.startDate ?? '').trim().slice(0, 40),
    dueDate: String(o.dueDate ?? '').trim().slice(0, 40),
    priority: num,
    note: String(o.note ?? '').trim().slice(0, 500),
  }
}

/** 剥围栏 + 截取 JSON 数组文本（commit 的严格预检与 parseSuggestions 共用这一段） */
function extractArrayText(text: string): string | null {
  let s = String(text ?? '').trim()
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence) s = fence[1].trim()
  const arrStart = s.indexOf('[')
  const arrEnd = s.lastIndexOf(']')
  if (arrStart >= 0 && arrEnd > arrStart) return s.slice(arrStart, arrEnd + 1)
  return null
}

/** LLM 输出容错解析：剥 ``` 围栏 → 找第一个 JSON 数组 → 逐行归一（缺 task 的行丢） */
export function parseSuggestions(text: string): { rows: SuggestRow[]; dropped: number } {
  const arr = extractArrayText(text)
  if (arr === null) return { rows: [], dropped: 0 }
  let parsed: unknown = null
  try { parsed = JSON.parse(arr) } catch { return { rows: [], dropped: 0 } }
  if (!Array.isArray(parsed)) return { rows: [], dropped: 0 }
  const rows: SuggestRow[] = []
  let dropped = 0
  for (const it of parsed) {
    const n = normalizeSuggestion(it)
    if (n) rows.push(n)
    else dropped++
  }
  return { rows, dropped }
}

/* ── N2f SMART 校验（2026-11-16 用户裁定）：五要素判定目标卡，未达标给修改提示 ──
 * 判定只作**建议读数**（输出到界面/日志），不在账上写第二份结论 —— 卡上要不要标记 SMART
 * 归人手改（规划 §五 N2f 原口径）。LLM 缺席 = 显式报错，不返回假判定。 */
export interface SmartVerdict { overall: 'pass' | 'fail'; elements: Array<{ name: string; pass: boolean; reason: string }>; advice: string }
const SMART_ELEMENTS = ['Specific（明确）', 'Measurable（可量化）', 'Achievable（可实现）', 'Relevant（相关）', 'Time-bound（有时限）']

function parseVerdict(text: string): SmartVerdict | null {
  let s = String(text ?? '').trim()
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence) s = fence[1].trim()
  // 先试整段直解（对象是完整 JSON 的常态）；失败再截第一段 {} ——
  // 不能用 extractArrayText：判定对象的 elements 数组会把它截成残片
  const tries = [s]
  const objStart = s.indexOf('{')
  const objEnd = s.lastIndexOf('}')
  if (objStart >= 0 && objEnd > objStart) tries.push(s.slice(objStart, objEnd + 1))
  for (const cand of tries) {
    try {
      const o = JSON.parse(cand) as Record<string, unknown>
      const elements = Array.isArray(o.elements)
        ? (o.elements as Array<Record<string, unknown>>).map((e) => ({
            name: String(e?.name ?? ''),
            pass: e?.pass === true,
            reason: String(e?.reason ?? '').slice(0, 200),
          }))
        : []
      if (!elements.length) continue
      return {
        overall: o.overall === 'pass' ? 'pass' : 'fail',
        elements,
        advice: String(o.advice ?? '').slice(0, 500),
      }
    } catch { /* 试下一段 */ }
  }
  return null
}

export async function taskSmart(params: Record<string, unknown>, paths: TaskBoardPaths = DEFAULT_BOARD_PATHS): Promise<AutomationResult> {
  const taskId = String(params.TASK_ID ?? params.task_id ?? '').trim()
  if (!/^T-\d{1,4}[a-z]?$/.test(taskId)) {
    return { ok: false, error: `TASK_ID 形状不对（要像 ）：${taskId || '（没给）'}`, outputs: {} }
  }
  const { board, source } = readBoard(paths)
  if (source !== 'ok') return { ok: false, error: `任务账读不出来（${source}）`, outputs: {} }
  const card = board.cards.find((c) => c.id === taskId)
  if (!card) return { ok: false, error: `账上没有这张卡：${taskId}`, outputs: {} }
  if (!taskPlanLlm) return { ok: false, error: 'LLM 执行器没接上（服务端未注入）—— SMART 判定要模型，这一步不返回假结论', outputs: {} }
  const system = [
    '你是目标质量审查员。按 SMART 五要素判定这张目标卡：' + SMART_ELEMENTS.join('、'),
    '输出**只有一个 JSON 对象**，不要解释文字、不要代码围栏。字段：',
    'overall（"pass"|"fail"，≥1 项不达标即 fail）、elements（数组，每项 {name（要素名，照抄给定五要素）、pass（布尔）、reason（≤80 字，说清哪句证据/差在哪）}）、advice（≤200 字，不达标时给一句可操作的修改建议；全达标给空串）。',
  ].join('\n')
  const user = [
    `卡号：${card.id}`,
    `任务：${card.task}`,
    card.note ? `备注：${card.note}` : '',
    card.dueDate ? `到期：${card.dueDate}` : '',
    `lifeDomain：${card.lifeDomain || '（未标维度）'}`,
  ].filter(Boolean).join('\n')
  let text = ''
  try {
    text = await taskPlanLlm({ system, user })
  } catch (e) {
    return { ok: false, error: `LLM 调用失败：${msg(e)}`, outputs: {} }
  }
  const verdict = parseVerdict(text)
  if (!verdict) {
    return { ok: false, error: '模型没给出可解析的判定（找不到 JSON 对象或 elements 为空）—— 原文头部：' + text.slice(0, 120), outputs: { RAW: text.slice(0, 2000) } }
  }
  const lines = verdict.elements.map((e) => `${e.pass ? '✓' : '✗'} ${e.name}${e.reason ? ` —— ${e.reason}` : ''}`)
  return {
    ok: true,
    outputs: {
      VERDICT: JSON.stringify(verdict, null, 1),
      OVERALL: verdict.overall,
      REPORT: `${lines.join('\n')}${verdict.advice ? `\n建议：${verdict.advice}` : ''}`,
      SCORE: `${verdict.elements.filter((e) => e.pass).length}/${verdict.elements.length}`,
      OK: 'true',
    },
  }
}

/* ── 动作表（与 dedupe-actions 的 DEDUPE_ACTIONS 同构）：runAutomationAction 按键查这一份 ── */
export const TASK_PLAN_ACTIONS: Record<string, (params: Record<string, unknown>) => Promise<AutomationResult> | AutomationResult> = {
  'auto.task.decompose': (p) => taskDecompose(p),
  'auto.task.commit': (p) => taskCommit(p),
  'auto.task.smart': (p) => taskSmart(p),
}


export async function taskDecompose(params: Record<string, unknown>, paths: TaskBoardPaths = DEFAULT_BOARD_PATHS): Promise<AutomationResult> {
  const taskId = String(params.TASK_ID ?? params.task_id ?? '').trim()
  const target = String(params.TARGET_LEVEL ?? params.target_level ?? 'month').trim()
  const extraHint = String(params.EXTRA_HINT ?? params.extra_hint ?? '').trim()
  const cardsDir = String(params.CARDS_DIR ?? params.cards_dir ?? '').trim() || RULE_POWER_DIR
  if (!/^T-\d{1,4}[a-z]?$/.test(taskId)) {
    return { ok: false, error: `TASK_ID 形状不对（要像 ）：${taskId || '（没给）'}`, outputs: {} }
  }
  const { board, source } = readBoard(paths)
  if (source !== 'ok') return { ok: false, error: `任务账读不出来（${source}）—— 先对账再拆`, outputs: {} }
  const card = board.cards.find((c) => c.id === taskId)
  if (!card) return { ok: false, error: `账上没有这张卡：${taskId}`, outputs: {} }
  const parentLevel = card.planLevel || ''
  if (!parentLevel) return { ok: false, error: `${taskId} 不是计划卡（planLevel 空）—— 只拆挂在计划树上的卡（year/month/week/day）`, outputs: {} }
  const nextLevel = parentLevel === 'year' ? 'month' : parentLevel === 'month' ? 'week' : parentLevel === 'week' ? 'day' : ''
  if (!nextLevel) return { ok: false, error: `${taskId} 是 day 层，下面没有更细的层级可拆`, outputs: {} }
  if (target !== nextLevel) {
    return { ok: false, error: `这张卡是 ${parentLevel} 层，下一层只能是 ${nextLevel}（参数给了 ${target}）`, outputs: {} }
  }
  if (!taskPlanLlm) {
    return { ok: false, error: 'LLM 执行器没接上（服务端未注入）—— 拆解要模型，这一步不返回假建议', outputs: {} }
  }
  const concepts = rulePowerConcepts(cardsDir)
  const domainLine = card.lifeDomain
    ? `这张计划属于人生维度「${card.lifeDomain}」。八维度是：${LIFE_DOMAINS.join('、')}。拆出的每条建议都必须仍属于这一维度（维度内容不可混放）；确实要跨维度，把那一条的 lifeDomain 显式写成目标维度并在 note 里说明。`
    : `这张卡没标人生维度。八维度是：${LIFE_DOMAINS.join('、')}。给每条建议选一个最相关的维度写进 lifeDomain。`
  const system = [
    '你是人生规划助手。把上级计划拆解为下一层可执行计划。',
    '输出**只有一个 JSON 数组**，不要任何解释文字、不要代码围栏。',
    '数组元素字段：task（一句话，≤50 字）、planLevel、lifeDomain、startDate（YYYY-MM-DD 或空）、dueDate（YYYY-MM-DD 或空）、priority（0-3）、note（≤100 字，说清为什么拆出这一条）。',
    `planLevel 一律填「${nextLevel}」。`,
    domainLine,
    concepts.length
      ? `可参考的思维模型概念（只作启发，不必全用，不得杜撰不在此列的概念）：${concepts.join('、')}`
      : '',
    extraHint ? `用户附加要求：${extraHint}` : '',
  ].filter(Boolean).join('\n')
  const user = [
    `上级计划卡：${card.id}`,
    `标题：${card.task}`,
    card.dueDate ? `到期：${card.dueDate}` : '',
    card.startDate ? `开始：${card.startDate}` : '',
    card.note ? `备注：${card.note}` : '',
    `请拆出 ${nextLevel === 'month' ? '12 条左右的月计划' : '这个月 4 条左右的周计划'}。`,
  ].filter(Boolean).join('\n')
  let text = ''
  try {
    text = await taskPlanLlm({ system, user })
  } catch (e) {
    return { ok: false, error: `LLM 调用失败：${msg(e)}`, outputs: {} }
  }
  const { rows, dropped } = parseSuggestions(text)
  if (!rows.length) {
    return { ok: false, error: '模型没给出可解析的建议（找不到 JSON 数组或每行都缺 task）—— 原文头部：' + text.slice(0, 120), outputs: { RAW: text.slice(0, 2000) } }
  }
  return {
    ok: true,
    outputs: {
      SUGGESTIONS: JSON.stringify(rows, null, 2),
      COUNT: String(rows.length),
      DROPPED: String(dropped),
      PARENT: card.id,
      TARGET: nextLevel,
      MATERIAL: concepts.length ? `${concepts.length} 条模型卡概念` : '（模型卡库没找到，提示词未附清单）',
      OK: 'true',
    },
  }
}

/* ── 入库 ── */
export function taskCommit(params: Record<string, unknown>, paths: TaskBoardPaths = DEFAULT_BOARD_PATHS, nowIso = ''): AutomationResult {
  const confirm = String(params.CONFIRM ?? params.confirm ?? 'false').trim().toLowerCase() === 'true'
  const raw = String(params.SUGGESTIONS ?? params.suggestions ?? '').trim()
  // 严格预检（入库半比拆解半严）：人改过的输入里**缺 task 的行指名第几行**，不静默丢 ——
  // 「拆了 12 条入了 11 条」必须有人对账（硬口径 ③）
  const arrText = extractArrayText(raw)
  if (arrText !== null) {
    try {
      const arr = JSON.parse(arrText)
      if (Array.isArray(arr)) {
        const bad = arr
          .map((it: unknown, i: number) => ({ it, i }))
          .filter(({ it }) => !it || typeof it !== 'object' || Array.isArray(it) || !String((it as Record<string, unknown>).task ?? '').trim())
          .map(({ i }) => `第 ${i + 1} 行缺 task`)
        if (bad.length) return { ok: false, error: `${bad.length} 行没入账：${bad.join('；')} —— 补上 task 或把那几行删掉再确认`, outputs: {} }
      }
    } catch { /* 解析不出交给下面的 parseSuggestions 统一报 */ }
  }
  const { rows, dropped } = parseSuggestions(raw)
  if (!rows.length) {
    return { ok: false, error: 'SUGGESTIONS 里没有可入库的行（JSON 数组、每行要有 task）—— 上游拆解那颗的输出直接接进来即可', outputs: {} }
  }
  const bad = rows.flatMap((r, i) => (!r.task ? [`第 ${i + 1} 行缺 task`] : []))
  if (bad.length) return { ok: false, error: bad.join('；'), outputs: {} }
  const parentId = String(params.PARENT_ID ?? params.parent_id ?? '').trim()
  const read = readBoard(paths)
  if (read.source !== 'ok') return { ok: false, error: `任务账读不出来（${read.source}）—— 先对账`, outputs: {} }
  let parent = parentId ? read.board.cards.find((c) => c.id === parentId) || null : null
  if (parentId && !parent) return { ok: false, error: `PARENT_ID「${parentId}」账上没有这张卡`, outputs: {} }
  if (!confirm) {
    const would = rows.map((r, i) => `${i + 1}. [${r.planLevel || '?'}]${r.lifeDomain ? `(${r.lifeDomain})` : ''} ${r.task}`)
    return {
      ok: true,
      outputs: {
        WOULD: would.join('\n'),
        COUNT: String(rows.length),
        DROPPED: String(dropped),
        CONFIRMED: 'false',
        OK: 'true',
      },
    }
  }
  const added: string[] = []
  const rejected: string[] = []
  for (const r of rows) {
    const res = editBoardCard(
      'add', '',
      { task: r.task, status: '待办', planLevel: r.planLevel, lifeDomain: r.lifeDomain, startDate: r.startDate, dueDate: r.dueDate, priority: r.priority, note: r.note } as never,
      paths as never,
      nowIso || undefined,
    )
    if (res.ok && res.after) {
      added.push(res.after.id)
      if (parent) {
        const kids = (parent.children ? parent.children.split(/\s+/).filter(Boolean) : [])
        kids.push(res.after.id)
        const pe = editBoardCard('edit', parent.id, { children: kids.join(' ') } as never, paths as never, nowIso || undefined)
        if (pe.ok && pe.after) parent = pe.after
        else rejected.push(`${res.after.id} 挂到父卡 ${parent.id} 被拒：${pe.rejected}`)
      }
    } else {
      rejected.push(`「${r.task.slice(0, 30)}」被拒：${res.rejected}`)
    }
  }
  return {
    ok: added.length > 0,
    error: rejected.length ? `${rejected.length} 条没入账：${rejected.join('；')}` : undefined,
    outputs: {
      ADDED: JSON.stringify(added),
      COUNT: String(added.length),
      REJECTED: String(rejected.length),
      CONFIRMED: 'true',
      OK: added.length ? 'true' : 'false',
    },
  }
}
