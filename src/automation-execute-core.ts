/**
 * automation-execute-core.ts — /api/automation/execute 的进程内纯计算内核。
 *
 * 背景：画布执行器 dry_run=false 会 POST 本路由，但本仓与装机后端长期只挂 invoke，
 * 语义级真 cook 走不通。本文件补上执行口，**只收纯计算动作白名单**：
 * 文件 / 网络 / 剪贴板 / 浏览器 / 系统等有副作用的动作一律拒绝 ——
 * 后端不变成无沙箱的任意执行面（原 routes-automation.ts 的 automationSafePath 欠账不在这里假装解决）。
 *
 * 输出端口名不硬编码：一律从 AUTOMATION_ACTIONS 的唯一真相源读，前端 mapOutputs 按名取值，
 * 两端口径天然一致。返回值形状 { ok, outputs, error?, audit? } 与执行器读法对齐
 * （outputs 里字符串直出、非字符串由前端 JSON.stringify）。
 */
import { AUTOMATION_ACTIONS } from '../node-packages/automation/core/automation-actions.ts'

/** 可在进程内无沙箱执行的纯计算动作（无 IO、无副作用） */
const PURE_ACTIONS = new Set<string>([
  'auto.json_parse',
  'auto.json_dump',
  'auto.regex_match',
  'auto.regex_replace',
  'auto.base64_encode',
  'auto.base64_decode',
  'auto.dedupe',
  'auto.top_rows',
])

const BY_ACTION = new Map<string, { outputs?: string[] }>(AUTOMATION_ACTIONS.map((a) => [a.action, a]))

export function isPureAutomationAction(action: string): boolean {
  return PURE_ACTIONS.has(String(action || ''))
}

export interface AutomationExecuteResult {
  ok: boolean
  outputs: Record<string, unknown>
  error?: string
  audit?: { ts: string; action: string; ok: boolean }
}

function result(action: string, ok: boolean, outputs: Record<string, unknown>, error?: string): AutomationExecuteResult {
  return {
    ok,
    outputs,
    ...(error ? { error } : {}),
    audit: { ts: new Date().toISOString(), action, ok },
  }
}

/** 端口集合只认动作表：动作表没有的动作不给凭空造端口 */
function blankOutputs(action: string): Record<string, unknown> {
  const def = BY_ACTION.get(action)
  const names = def?.outputs?.length ? def.outputs : ['OK']
  return Object.fromEntries(names.map((n) => [n, '']))
}

function str(v: unknown, fallback = ''): string {
  return v === undefined || v === null ? fallback : String(v)
}

/** 行集合入参：上游连线可能是数组，面板默认是 JSON 字符串；两者都收 */
function parseRows(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw
  const s = str(raw).trim()
  if (!s) return []
  const parsed = JSON.parse(s)
  return Array.isArray(parsed) ? parsed : []
}

/** 点路径取值：pick='a.b' 顺链取；取不到由调用方报现有键 */
function pickPath(root: unknown, path: string): { found: boolean; value?: unknown } {
  let cur: any = root
  for (const key of path.split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return { found: false }
    if (!(key in cur)) return { found: false }
    cur = cur[key]
  }
  return { found: true, value: cur }
}

/**
 * 真执行入口。params 是执行器 collectParams 收集好的业务参数（不含 dry_run/on_error）。
 * 未知 / 危险动作返回 ok=false 且不造端口，路由层据此回 400。
 */
export function executeAutomationAction(action: string, params: Record<string, unknown> = {}): AutomationExecuteResult {
  const id = String(action || '')
  if (!isPureAutomationAction(id)) {
    return { ok: false, outputs: {}, error: `动作 ${id || '(空)'} 不在进程内纯计算白名单（有副作用的动作需带沙箱宿主执行）` }
  }
  const out = blankOutputs(id)
  try {
    switch (id) {
      case 'auto.json_parse': {
        const text = str(params.text)
        let parsed: unknown
        try { parsed = JSON.parse(text) }
        catch (e) { return result(id, false, { ...out, OK: `error: JSON 解析失败：${e instanceof Error ? e.message : String(e)}` }) }
        out.RESULT = parsed
        const pick = str(params.pick)
        if (pick) {
          const got = pickPath(parsed, pick)
          if (!got.found) {
            const keys = parsed && typeof parsed === 'object' ? Object.keys(parsed).join(',') : '(非对象)'
            return result(id, false, { ...out, VALUE: `error: 键 ${pick} 不存在，现有键：${keys}`, OK: `error: 键 ${pick} 不存在，现有键：${keys}` })
          }
          out.VALUE = typeof got.value === 'string' ? got.value : JSON.stringify(got.value)
        } else {
          out.VALUE = typeof parsed === 'string' ? parsed : JSON.stringify(parsed)
        }
        out.OK = 'ok'
        return result(id, true, out)
      }
      case 'auto.json_dump': {
        const text = str(params.obj)
        let parsed: unknown
        try { parsed = JSON.parse(text) }
        catch (e) { return result(id, false, { ...out, OK: `error: JSON 解析失败：${e instanceof Error ? e.message : String(e)}` }) }
        out.TEXT = JSON.stringify(parsed)
        out.OK = 'ok'
        return result(id, true, out)
      }
      case 'auto.regex_match': {
        const text = str(params.text)
        const pattern = str(params.pattern)
        const flags = str(params.flags)
        let re: RegExp
        try { re = new RegExp(pattern, flags) }
        catch (e) { return result(id, false, { ...out, OK: `error: 非法正则：${e instanceof Error ? e.message : String(e)}` }) }
        out.MATCHES = re.global
          ? [...text.matchAll(re)].map((m) => m.slice(1))
          : (text.match(re) || []).slice(1)
        out.OK = 'ok'
        return result(id, true, out)
      }
      case 'auto.regex_replace': {
        const text = str(params.text)
        const pattern = str(params.pattern)
        const replacement = str(params.replacement)
        let re: RegExp
        try { re = new RegExp(pattern, pattern.includes('(?') || str(params.flags).includes('g') ? str(params.flags) || 'g' : str(params.flags)) }
        catch (e) { return result(id, false, { ...out, OK: `error: 非法正则：${e instanceof Error ? e.message : String(e)}` }) }
        out.TEXT = text.replace(re, replacement)
        out.OK = 'ok'
        return result(id, true, out)
      }
      case 'auto.base64_encode': {
        out.RESULT = Buffer.from(str(params.text), 'utf8').toString('base64')
        out.OK = 'ok'
        return result(id, true, out)
      }
      case 'auto.base64_decode': {
        out.RESULT = Buffer.from(str(params.text), 'base64').toString('utf8')
        out.OK = 'ok'
        return result(id, true, out)
      }
      case 'auto.dedupe': {
        // 用户图真实参数：rows 是上游喂的行集合（面板 "[]"），keys='链接'。
        // 多键 = 所有键值都相同才算重复；缺键或空值当场点名，不静默并成一条。
        const rows = parseRows(params.rows)
        const keys = str(params.keys).split(/[,，]/).map((k) => k.trim()).filter(Boolean)
        const seen = new Set<string>()
        const kept: unknown[] = []
        let removed = 0
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i]
          if (!row || typeof row !== 'object' || Array.isArray(row)) {
            return result(id, false, { ...out, OK: `error: 第 ${i + 1} 行不是对象，无法按键去重` })
          }
          const obj = row as Record<string, unknown>
          const missing = keys.filter((k) => !(k in obj) || obj[k] === '' || obj[k] === null || obj[k] === undefined)
          if (missing.length) {
            return result(id, false, { ...out, OK: `error: 第 ${i + 1} 行缺键或键值为空：${missing.join(',')}` })
          }
          const sig = JSON.stringify(keys.map((k) => obj[k]))
          if (seen.has(sig)) { removed++; continue }
          seen.add(sig)
          kept.push(row)
        }
        out.ROWS = kept
        out.COUNT = kept.length
        out.REMOVED = removed
        out.OK = 'ok'
        return result(id, true, out)
      }
      case 'auto.top_rows': {
        // 按输入顺序截断，不按值过滤/排序。top_n=0 不截断；非法值回落 0。
        const rows = parseRows(params.rows)
        const n = Number.parseInt(str(params.top_n, '0'), 10)
        const topN = Number.isFinite(n) && n > 0 ? n : 0
        const selected = topN > 0 ? rows.slice(0, topN) : rows
        out.ROWS = selected
        out.TOTAL = rows.length
        out.SELECTED = selected.length
        out.OK = 'ok'
        return result(id, true, out)
      }
      default:
        return result(id, false, out, `白名单动作 ${id} 尚未实现`)
    }
  } catch (e) {
    return result(id, false, out, `执行失败：${e instanceof Error ? e.message : String(e)}`)
  }
}
