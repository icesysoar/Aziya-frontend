/**
 * run-readiness-log.ts — 预检结论 → 一条日志（纯函数，零副作用）
 * ============================================================================
 * 用户 2026-11-07 口径：画布顶部那条依赖预检横幅撤掉，预检结论只进日志。
 * 这里只做「把预检读数折成一行可定位的汇总」：
 *   · 就绪 / 无记录 ⇒ 不记（不拿"通过"刷日志）
 *   · 不齐 ⇒ 一行写清：缺哪些项、每项原因（后端 blockedBy 原文）、建议动作
 * 去重（一次失败只记一条）由调用方按整行签名比对，本模块不做状态。
 */

export interface ReadinessLike {
  page: string
  known: boolean
  runnable: boolean | null
  ready: boolean | null
  missingExecutors: string[]
  blockedBy: string[]
  error: string
}

/** 单项原因后面挂的建议动作（只按原文里有把握的关键词给，不编；后端已带建议就不重复） */
function adviceOf(text: string): string {
  if (/建议|或在|请(先|把)/.test(text)) return ''
  if (/缺执行器|missing executor|executor/i.test(text)) {
    return ' —— 建议：纯 UI 面板在包内声明 passthroughTypes，或把该节点改用现行节点'
  }
  if (/ollama|端点不可达|unreachable/i.test(text)) {
    return ' —— 建议：启动 Ollama 或把该节点的 provider/model 换成已配置的供应商'
  }
  return ''
}

/**
 * 预检读数 → 一行日志；返回 null 表示这一轮不该记（就绪 / 无预检记录）。
 * 页面为空或盘上无记录时也返回 null：那不是失败，是"还没这份文档"。
 */
export function readinessLogLine(r: ReadinessLike): string | null {
  if (!r || !r.page) return null
  if (r.error) {
    return `[预检] ${r.page}：预检接口不可达（${r.error}）—— 未判为就绪，建议确认后端是否在运行`
  }
  const items: string[] = []
  for (const b of r.blockedBy) {
    const s = String(b || '').trim()
    if (s) items.push(s)
  }
  // blockedBy 为空但缺执行器有数：后端某一版只回了名单，这里补一句，避免"有缺口却不记"
  if (!items.length && r.missingExecutors.length) {
    items.push(`缺执行器：${r.missingExecutors.join('、')}`)
  }
  if (!items.length) return null
  const parts = items.map((t, i) => `${i + 1}) ${t}${adviceOf(t)}`)
  return `[预检] ${r.page}：跑不了，共 ${items.length} 项 —— ${parts.join('；')}`
}
