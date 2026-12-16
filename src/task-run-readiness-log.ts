export interface ReadinessLike {
  page: string
  known: boolean
  runnable: boolean | null
  ready: boolean | null
  missingExecutors: string[]
  blockedBy: string[]
  error: string
  /** restFetch 抛出的 HTTP 状态码；只在后端有应答时有值 */
  status?: number
}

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

function failureCopyOf(r: ReadinessLike): { headline: string; advice: string } {
  if (typeof r.status !== 'number') {
    return { headline: '预检接口不可达', advice: '未判为就绪，建议确认后端是否在运行' }
  }
  if (r.status === 404) {
    return { headline: '预检请求失败', advice: '未判为就绪，预检接口不存在或后端版本过旧，建议升级后重试' }
  }
  return { headline: '预检请求失败', advice: `未判为就绪，后端返回 HTTP ${r.status}，请查看后端日志` }
}

export function readinessLogLine(r: ReadinessLike): string | null {
  if (!r || !r.page) return null
  if (r.error) {
    const copy = failureCopyOf(r)
    return `[预检] ${r.page}：${copy.headline}（${r.error}）—— ${copy.advice}`
  }
  const items: string[] = []
  for (const b of r.blockedBy) {
    const s = String(b || '').trim()
    if (s) items.push(s)
  }
  if (!items.length && r.missingExecutors.length) {
    items.push(`缺执行器：${r.missingExecutors.join('、')}`)
  }
  if (!items.length) return null
  const parts = items.map((t, i) => `${i + 1}) ${t}${adviceOf(t)}`)
  return `[预检] ${r.page}：跑不了，共 ${items.length} 项 —— ${parts.join('；')}`
}
