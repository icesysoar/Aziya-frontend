/**
 * bridge-executors.ts — 平台节点在**浏览器/画布**那一侧的执行器
 * ============================================================================
 * 画布跑图时节点要发的那一跳只能走 REST（浏览器没有 node:fs，也不该在渲染层起长轮询）。
 * 语义一律不住这里：发送/dry_run/能力校验/收件箱消费 全部在 mock/bridge-node-ops.ts 那一片叶，
 * 这里只做「组参数 → 打一条口 → 把出口名字原样交回」。dry_run 缺省 = 演练（与自动化族同一条铁律），
 * 后端那一侧读到的也是同一格，所以画布上演练、机器面真发这种事不可能发生。
 */
import { getHttpBase, authHeaders } from '../../../src/core-connection-config.ts'
import { logger } from '../../../src/core-logger.ts'
const CALL_TIMEOUT_MS = 30_000

type W = Record<string, unknown>
type Ins = Record<string, unknown>

/** widget 值优先，缺失回落到同名上游端口（与自动化族 collectParams 同一口径） */
function pick(name: string, wv: W, inputs: Ins): string {
  if (wv && wv[name] !== undefined && wv[name] !== '') return String(wv[name])
  const upper = name.toUpperCase()
  if (inputs && inputs[upper] !== undefined) return String(inputs[upper])
  if (inputs && inputs[name] !== undefined) return String(inputs[name])
  return ''
}

async function call(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), CALL_TIMEOUT_MS)
  try {
    const resp = await fetch(`${getHttpBase()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    })
    const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>
    if (!resp.ok && data.ok !== false) return { ok: false, error: `HTTP ${resp.status}` }
    return data
  } finally {
    clearTimeout(timer)
  }
}

export function makeBridgeExecutor(op: 'receive' | 'send' | 'status') {
  // 第三个参数由引擎给（画布/后端两侧形状一致），这里按 unknown 收进来再取需要的那两格 ——
  // 把 ctx 声明成具体类型会让包侧的 capability.executor 赋值不过（node-capability 那侧的签名是 unknown）
  return async (inputs: Ins, wv: W, ctx?: unknown): Promise<Record<string, string>> => {
    const c = (ctx || {}) as Record<string, unknown>
    const warn = (msg: string) => { (c.warn as ((m: string) => void) | undefined)?.(msg) }
    const softFail = String(pick('on_error', wv || {}, inputs || {}) || 'fail').toLowerCase() === 'ignore'
    const fail = (msg: string): Record<string, string> => {
      warn(`[${op}] ${msg}`)
      if (!softFail) {
        const err = new Error(msg) as Error & { aziyaNodeFail?: boolean }
        err.aziyaNodeFail = true
        throw err
      }
      return op === 'receive'
        ? { TEXT: '', CHAT_ID: '', SESSION_KEY: '', SENDER: '', LIST: '[]', COUNT: '0' }
        : op === 'send' ? { OK: 'false', REPLY: `error: ${msg}` } : { LIST: '[]', COUNT: '0', ONLINE: '0' }
    }
    const body: Record<string, unknown> = {}
    if (op === 'receive') Object.assign(body, {
      platform: pick('platform', wv, inputs), session_key: pick('session_key', wv, inputs),
      limit: pick('limit', wv, inputs) || '5', ack: pick('ack', wv, inputs) || 'yes',
    })
    if (op === 'send') Object.assign(body, {
      platform: pick('platform', wv, inputs), chat_id: pick('chat_id', wv, inputs),
      text: pick('text', wv, inputs), media_path: pick('media_path', wv, inputs),
      kind: pick('kind', wv, inputs) || 'image',
      dry_run: pick('dry_run', wv, inputs) || 'true',
    })
    if (op === 'status') Object.assign(body, { platform: pick('platform', wv, inputs) })
    const path = op === 'receive' ? '/api/bridge/inbox/query' : op === 'send' ? '/api/bridge/send' : '/api/bridge/status'
    try {
      const data = await call(path, body)
      if (data.ok === false) return fail(String(data.error || data.reply || '后端返回失败'))
      if (op === 'receive') {
        const list = Array.isArray(data.messages) ? data.messages : []
        const first = (list[0] || {}) as Record<string, unknown>
        return {
          TEXT: String(first.text ?? ''), CHAT_ID: String(first.chatId ?? ''),
          SESSION_KEY: String(first.sessionKey ?? ''), SENDER: String(first.senderName ?? ''),
          LIST: JSON.stringify(list), COUNT: String(list.length),
        }
      }
      if (op === 'send') return { OK: 'true', REPLY: String(data.reply ?? 'ok') }
      const rows = Array.isArray(data.platforms) ? data.platforms : []
      return { LIST: JSON.stringify(rows), COUNT: String(data.count ?? rows.length), ONLINE: String(data.online ?? 0) }
    } catch (e) {
      if ((e as Error & { aziyaNodeFail?: boolean })?.aziyaNodeFail) throw e
      const msg = e instanceof Error ? e.message : String(e)
      logger.warn('Bridge', `${op} 后端不可达：${msg}`)
      return fail(msg)
    }
  }
}
