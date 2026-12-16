// @ts-nocheck
/* 日志深模块：归一 / 合并 / 清空水位 / 跨窗 / 落盘。候选 1 从 core-execution-status 拆出；跨窗出口可注入（setLogRelay），不再硬摸 window。 */
import { ref } from 'vue';

export const executionLogs = ref<any[]>([])
export const nodeTimings = ref(new Map())
let _logSeq = 0

export const LOG_MERGE_WINDOW_MS = 3000
const LEVEL_RANK = { debug: 1, info: 2, success: 3, warn: 4, error: 5 }
function rankOf(level) { return LEVEL_RANK[level] || 2 }

interface NormalizedLog { ts: number; level: string; type: string | null; nodeId: string | null; page: string | null; message: string; count: number }
export function normalizeLogEntry(raw: unknown): NormalizedLog {
  const e = (raw && typeof raw === 'object') ? (raw as Record<string, unknown>) : {}
  const pick = (...keys: string[]) => { for (const k of keys) { const v = e[k]; if (v !== undefined && v !== null && v !== '') return v } return undefined }
  const rawTs = pick('ts', 'time', 'timestamp')
  let ts = Date.now()
  if (typeof rawTs === 'number' && Number.isFinite(rawTs) && rawTs > 0) ts = rawTs
  else if (typeof rawTs === 'string' && rawTs) { const d = new Date(rawTs); if (!Number.isNaN(d.getTime())) ts = d.getTime() }
  const rawLevel = String(pick('level', 'severity') ?? 'info').toLowerCase()
  const level = rawLevel === 'warning' || rawLevel === 'notice' ? 'warn' : (rawLevel === 'err' || rawLevel === 'fail' || rawLevel === 'failed') ? 'error' : rawLevel === 'ok' ? 'success' : (rawLevel in LEVEL_RANK) ? rawLevel : 'info'
  const rawMsg = pick('message', 'msg', 'text', 'line', 'content')
  const message = rawMsg instanceof Error ? (rawMsg.stack || rawMsg.message) : (typeof rawMsg === 'object' ? JSON.stringify(rawMsg) : String(rawMsg ?? ''))
  return {
    ts,
    level,
    type: pick('type', 'scope', 'source', 'module', 'category') != null ? String(pick('type', 'scope', 'source', 'module', 'category')) : null,
    nodeId: pick('nodeId', 'node_id', 'node') != null ? String(pick('nodeId', 'node_id', 'node')) : null,
    page: pick('page', 'workflow', 'wf', '工作流') != null ? String(pick('page', 'workflow', 'wf', '工作流')) : null,
    message,
    count: Number(pick('count')) || 1,
  }
}

let _pageProvider: (() => string | null) | null = null
export function setCurrentPageKeyProvider(fn: (() => string | null) | null | undefined): void { _pageProvider = typeof fn === 'function' ? fn : null }
function currentPageKeyOf(): string | null { try { return (_pageProvider && _pageProvider()) || null } catch { return null } }

function _pushExecutionLog(entry: unknown, opts?: { remote?: boolean }) {
  const remote = !!(opts && opts.remote)
  const n = normalizeLogEntry(entry)
  const message = n.message
  const level = n.level
  const ts = n.ts
  const page = n.page || (remote ? null : currentPageKeyOf())
  const type = n.type
  const nodeId = n.nodeId
  const all = executionLogs.value
  const last = all.length ? all[all.length - 1] : null
  if (last && last.message === message && last.page === page && ts - last.ts <= LOG_MERGE_WINDOW_MS) {
    const escalate = rankOf(level) > rankOf(last.level)
    const specific = !escalate && last.type === '提示' && type && type !== '提示'
    const merged = { ...last, ts, level: escalate ? level : last.level, type: escalate || specific ? (type ?? last.type) : last.type, count: (last.count || 1) + (n.count || 1) }
    executionLogs.value = [...all.slice(0, -1), merged]
    return merged
  }
  const item = { id: ++_logSeq, ts, nodeId, type, level, page, message, count: n.count }
  executionLogs.value = [...executionLogs.value, item].slice(-500)
  return item
}

const _relaySeen: Set<string> = new Set()

let _relayOverride: ((e: Record<string, unknown>) => void) | null = null
export function setLogRelay(fn: ((e: Record<string, unknown>) => void) | null | undefined): void { _relayOverride = typeof fn === 'function' ? fn : null }
export function resetLogRelay(): void { _relayOverride = null }

let _relaySeq = 0
function _relayToOtherWindows(item: Record<string, any>) {
  const payload = { ts: item.ts, nodeId: item.nodeId, type: item.type, level: item.level, page: item.page, message: item.message, count: item.count, _uid: `${item.ts}-${++_relaySeq}` }
  if (_relayOverride) {
    _relaySeen.add(payload._uid)
    if (_relaySeen.size > 200) _relaySeen.clear()
    try { _relayOverride(payload) } catch { /* 注入口异常不影响本地日志 */ }
    return
  }
  _relaySeen.add(payload._uid)
  if (_relaySeen.size > 200) _relaySeen.clear()
  const electron = (typeof window !== 'undefined')
    ? (window as unknown as { electron?: { logCenter?: { append?: (e: unknown) => void } } }).electron
    : undefined
  try { electron?.logCenter?.append?.(payload) } catch { /* 纯浏览器环境没有通道，本地日志照常工作 */ }
}

export function addExecutionLog(entry: unknown) {
  const item = _pushExecutionLog(entry)
  _relayToOtherWindows(item)
  _queueLogFile(item)
  return item
}

const LOG_FILE_FLUSH_MS = 800
const LOG_FILE_BATCH_MAX = 50
let _fileSinkOn = false
let _fileQueue = []
let _fileTimer = null

export function enableLogFileSink() { _fileSinkOn = true }

function _queueLogFile(item) {
  if (!_fileSinkOn) return
  _fileQueue.push({ ts: item.ts, level: item.level, type: item.type, nodeId: item.nodeId, page: item.page, message: item.message, count: item.count, merged: item.count > 1 })
  if (_fileQueue.length >= LOG_FILE_BATCH_MAX) { void _flushLogFile(); return }
  if (_fileTimer) return
  _fileTimer = setTimeout(() => { _fileTimer = null; void _flushLogFile() }, LOG_FILE_FLUSH_MS)
}

async function _flushLogFile() {
  if (!_fileSinkOn || !_fileQueue.length) return
  const batch = _fileQueue
  _fileQueue = []
  try {
    const [{ restFetch }, { buildConnectionConfig }] = await Promise.all([
      import('../node-packages/net/core/net-rest.ts'),
      import('./core-connection-config.ts'),
    ])
    await restFetch(buildConnectionConfig(), '/api/logs/ui', { method: 'POST', timeout: 4000, body: { entries: batch } })
  } catch { /* 后端不可达：界面日志照常，文件这半静默跳过 */ }
}

export function logNotice(kind, message, _duration?) {
  const level = kind === 'warning' ? 'warn' : (kind || 'info')
  return addExecutionLog({ type: '提示', level, message: String(message ?? '') })
}

export function addNodeTiming(nodeId, ms) {
  const next = new Map(nodeTimings.value)
  next.set(nodeId, ms)
  nodeTimings.value = next
}

export function clearExecutionLogs() {
  _clearLocal()
  const electron = (typeof window !== 'undefined')
    ? (window as unknown as { electron?: { logCenter?: { clear?: () => unknown } } }).electron
    : undefined
  try { electron?.logCenter?.clear?.() } catch { /* 纯浏览器环境没有通道，本地日志照常清 */ }
  void _truncateUiLogFile()
}

async function _truncateUiLogFile(): Promise<void> {
  try {
    const [{ restFetch }, { buildConnectionConfig }] = await Promise.all([
      import('../node-packages/net/core/net-rest.ts'),
      import('./core-connection-config.ts'),
    ])
    const d = new Date()
    const p = (n: number) => String(n).padStart(2, '0')
    const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
    await restFetch(buildConnectionConfig(), `/api/logs/ui?date=${date}`, { method: 'DELETE', timeout: 4000 })
  } catch { /* 后端不可达：屏上已清，残留旧行由清空水位挡住 */ }
}

let _clearSeq = 0
let _clearFloorTs = 0
function _clearLocal(): void {
  executionLogs.value = []
  nodeTimings.value = new Map()
  _logSeq = 0
  _clearSeq++
  _clearFloorTs = Date.now()
  _relaySeen.clear()
  _fileQueue = []
}

export function ingestExternalLogs(rows: unknown) {
  for (const row of (Array.isArray(rows) ? rows : [])) {
    if (!row || typeof row !== 'object') continue
    const raw = (row as Record<string, unknown>).ts
    const ms = typeof raw === 'number' ? raw : (typeof raw === 'string' ? new Date(raw).getTime() : NaN)
    if (_clearFloorTs && Number.isFinite(ms) && ms <= _clearFloorTs) continue
    _pushExecutionLog(row, { remote: true })
  }
}

;(() => {
  const electron = (typeof window !== 'undefined')
    ? (window as unknown as {
        electron?: {
          logCenter?: {
            append?: (e: unknown) => void
            dump?: () => Promise<Array<Record<string, unknown>>>
            onUpdate?: (cb: (e: Record<string, unknown>) => void) => void
            onClear?: (cb: () => void) => void
          }
        }
      }).electron
    : undefined
  if (!electron?.logCenter) return
  const ingestRelay = (entry: unknown) => {
    const e = (entry && typeof entry === 'object') ? entry as Record<string, unknown> : {}
    const uid = typeof e._uid === 'string' ? e._uid : null
    if (uid) {
      if (_relaySeen.has(uid)) return
      _relaySeen.add(uid); if (_relaySeen.size > 200) _relaySeen.clear()
    }
    const echoMine = e.__echo === true && !uid
    _pushExecutionLog(e, { remote: !echoMine })
  }
  try {
    electron.logCenter.onUpdate?.(ingestRelay)
    electron.logCenter.onClear?.(() => { _clearLocal() })
    const seqAtRequest = _clearSeq
    void electron.logCenter.dump?.()?.then?.((list) => {
      if (_clearSeq !== seqAtRequest) return
      for (const entry of (list || [])) {
        _pushExecutionLog(entry as Record<string, unknown>, { remote: true })
      }
    })
  } catch { /* 通道异常不影响本地日志 */ }
})()
