/**
 * structured-result.ts — 「一件工具怎么同时被人和程序读」的单一实现
 * ============================================================================
 * 为什么抽这一处（记过的原账，本仓已在此摔过两次）：
 *   HTTP 工具面（`POST /api/agent/tool`）的返回形状是 `{ok, text, structured?, ms}`，
 *   而 `text` 由 `mock/routes-llm.ts:packToolResult()` 从工具返回值派生 —— 工具不声明
 *   `__structured` 时，**所有信息只剩一句人话**。`subagent_job` 当年就是这样：任务号只活在
 *   散文里，我这轮的探针用 `/job_id=(\S+)/` 取值，全宽标点被一起吃掉 ⇒ 75 次轮询全打在
 *   「未知任务」，而端点的报错一直是对的（任务账 Batch 4/5 与 有实测凭据）。
 *   本轮给 `page_command`/`data_store` 做工具面实测时同形复现：`quota_read` 的数值全在
 *   `text` 那串 JSON 里，顶层读不到任何字段。
 *
 * 所以本文件只立一条规矩，并且把它做成一个函数而不是两段注释：
 *   **散文必须由那份结构化对象派生**（`readout(data)`），不许两处各拼一遍字符串。
 *   两处各拼 = 「人看到的数」与「程序读到的数」迟早不是同一个 —— 而 §1.6 说的是
 *   「界面/接口说的必须是真的」，两份编号本身就是一句假话，哪怕其中一份是对的。
 */

/** 一行读数的上限：够看清「动了什么、动了多少」，不够把整页数据塞进模型上下文 */
const READOUT_MAX = 600

function scalarOf(v: unknown): string | null {
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (typeof v === 'string') return v.length > 60 ? `${v.slice(0, 60)}…` : v
  return null
}

/**
 * 把返回体压成一行 `k=v` 读数：标量直取，数组给条数，对象给键数。
 * 刻意不做深度展开 —— 这一行的用途是「一眼确认这次调用做了什么」，
 * 细数据在 `structured` 里，不在这里。
 */
export function readout(data: Record<string, unknown>): string {
  const bits: string[] = []
  for (const [k, v] of Object.entries(data || {})) {
    if (v === undefined || v === null || v === '') continue
    if (Array.isArray(v)) { bits.push(`${k}=${v.length} 条`); continue }
    if (typeof v === 'object') { bits.push(`${k}=${Object.keys(v as object).length} 个键`); continue }
    const s = scalarOf(v)
    if (s !== null) bits.push(`${k}=${s}`)
    if (bits.length >= 8) break
  }
  const line = bits.join(' · ')
  return line.length > READOUT_MAX ? `${line.slice(0, READOUT_MAX)}…` : line
}

/**
 * 工具返回值的两半：`__text` 给人，`__structured` 给程序（就是 `data` 本身，不另拼一份）。
 * `line` 缺省取 `readout(data)`；调用方想只报**载荷**那几个键（信封里的 method/endpoint
 * 已经在 headline 上说过一遍）就显式传 `readout(那一半)` —— 措辞仍然走这同一个实现，
 * 少一个「两处各写一份格式化」的口子。
 *
 * 第三件事：`data.ok === false` 时**自报失败**（开的那条形窄口子，这里按同一语义用）。
 * 这两件工具都是「转发一条既有端点」的包装，端点自己说没成，工具面就必须跟着说没成 ——
 * 否则控制器拿到外层 `ok:true` + 一句人话里嵌着 `ok:false`，就是「用工具的没抛错」
 * 冒充「这次调用成功了」（`routes-llm.ts:packToolResult` 只认显式 `__ok:false`，
 * 而外层是 `{ok:true, ...packed}` 的展开顺序让它真的能翻过来 —— 那是唯一命门，已被锁钉住）。
 */
export function structuredToolResult(
  headline: string,
  data: Record<string, unknown>,
  line?: string,
): { __text: string; __structured: Record<string, unknown>; __ok?: false } {
  const text = line ?? readout(data)
  return {
    __text: text ? `${headline}｜${text}` : headline,
    __structured: data,
    ...(data && data.ok === false ? { __ok: false as const } : {}),
  }
}
