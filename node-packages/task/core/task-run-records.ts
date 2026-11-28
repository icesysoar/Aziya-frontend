/**
 * run-records.ts — 运行记录（逐次留档）
 * ============================================================================
 * 为什么要有这个文件（2026-11-07 现场）：应用壳里跑完一条，横幅只写「有 N 个错误」，
 * 提示条 4 秒就消失；日志窗要另开一扇窗、还不保证滚到最新；复跑只能靠产物倒推。
 * 于是「哪颗节点报的什么错」在事后根本读不到 —— 这不是日志不够细，是**没有一份活的落点**。
 *
 * 本件只做三件事：
 *   1. 一轮运行开始时建一条记录（点击时刻 / 本轮 userMessage 真值 / 目标节点）；
 *   2. 逐节点收状态、耗时、错误原文（nodeId / 名称 / running→done 或 error / ms / 错误原文）；
 *   3. 收整体 errors 原文，落 localStorage（按次留存，跨 reload 仍可读）。
 *
 * 刻意不做：不改执行引擎、不重试、不把失败改写成成功、不编造默认值 —— 记录只陈述事实。
 */
import { shallowRef, type ShallowRef } from 'vue'
/** 单颗节点在**这一轮**里的读数（只列真正开跑过的节点）。 */
export interface RunNodeRecord {
  nodeId: string
  /** 画布上的可读名（data.label / data.nodeType / type），没有就退回 nodeId。 */
  name: string
  type: string
  status: 'running' | 'done' | 'error'
  startedAt: number | null
  durationMs: number | null
  /** 失败原文（引擎交回的 err 文本）；成功为 null —— 不用空串假冒「没报错」。 */
  error: string | null
  /**
   * 引擎交回的 outputs 端口原文（值 → 文本，未加工/未编排结论）。
   * `null` = 引擎交回的不是对象（没输出）；`{}` = 交回了对象但没有端口（也是没输出）；
   * `undefined` = 这条记录**没采集**输出（旧版记录）—— 三者必须分开显示，不许都写成「无输出」：
   * 「没采集」是读不到，「没输出」是本来就没有。
   * 单节点/单端口有存储上限，超限时文本尾部写明「已截断：原文 N 字符」（不静默丢）。
   */
  outputs?: Record<string, string> | null
  /** 该节点在这轮里写出的日志（截最近若干条，原文）。 */
  logs: string[]
}

/** 一轮运行的完整记录。 */
export interface RunRecord {
  id: string
  /** 点击「运行」那一刻（毫秒时间戳）。 */
  startedAt: number
  finishedAt: number | null
  /** 当前工作流键（分页/分支时用于对照）。 */
  pageKey: string
  /** 本轮交给引擎的 userMessage 真值；没提交/无用户输入节点 ⇒ null。 */
  userMessage: string | null
  /** 本轮目标节点（选中节点及其上游）；整图为 null。 */
  targetIds: string[] | null
  nodes: RunNodeRecord[]
  /** 引擎交回的 errors 原文（整对象，不做摘要加工）。 */
  errors: unknown[]
  /** 运行口抛出的异常原文（不是节点级失败）。 */
  thrown: string | null
  status: 'running' | 'finished' | 'thrown'
  summary: {
    total: number
    ok: number
    failed: number
    errorCount: number
    durationMs: number | null
  } | null
}

/** 日志窗按这个键监听跨窗写入（不要在第二个地方再写一遍字面量）。 */
export const RUN_RECORDS_STORAGE_KEY = 'aziya.run-records.v1'
const STORAGE_KEY = RUN_RECORDS_STORAGE_KEY
/** 只留最近若干轮：记录是排障用的，不是审计库；无上限会把 localStorage 撑爆。 */
const MAX_RUNS = 20
/** 单轮节点上限（防御超大图把一条记录写成几 MB）。 */
const MAX_NODES = 600
/** 单节点保留的日志行数。 */
const MAX_NODE_LOGS = 12
/** 单节点 outputs 原文的存储上限（字符，含所有端口合计）：只为排障可读，不是审计库。 */
const MAX_OUTPUT_CHARS = 4000
/** 单个输出端口的上限（字符）：避免第一个端口把整节点预算吃光。 */
const MAX_OUTPUT_PORT_CHARS = 2000

function getStorage(): Storage | null {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null
  } catch {
    return null
  }
}

/** 错误原文：Error → message（没有 message 就 String），其余 → String(err)。 */
export function errorText(err: unknown): string {
  if (err == null) return ''
  if (typeof err === 'string') return err
  if (err instanceof Error) return err.message || String(err)
  try {
    const msg = (err as { message?: unknown }).message
    if (typeof msg === 'string' && msg.trim()) return msg
  } catch { /* 取不到 message 就走 String */ }
  try { return JSON.stringify(err) || String(err) } catch { return String(err) }
}

/**
 * 引擎交回的 outputs → 可存储、可整段复制的端口原文。
 * 字符串原样（就是执行器写出的那串字），其余值 JSON 序列化（结构值也只有这一份真相）；
 * 超上限时**在文本里写明截断与原文长度** —— 不允许把「看不到」伪装成「没有」。
 * 返回 null = 交回的根本不是对象（没输出）；返回 {} = 交回了对象但一个端口都没有。
 */
export function serializeNodeOutputs(raw: unknown): Record<string, string> | null {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const src = raw as Record<string, unknown>
  const keys = Object.keys(src)
  if (!keys.length) return {}
  const out: Record<string, string> = {}
  let budget = MAX_OUTPUT_CHARS
  for (const key of keys) {
    const v = src[key]
    let text: string
    if (typeof v === 'string') text = v
    else {
      try { text = JSON.stringify(v) ?? String(v) } catch { text = String(v) }
    }
    if (budget <= 0) {
      out[key] = `（未展开：本节点输出已超过 ${MAX_OUTPUT_CHARS} 字符存储上限）`
      continue
    }
    const cap = Math.min(MAX_OUTPUT_PORT_CHARS, budget)
    if (text.length > cap) {
      out[key] = text.slice(0, cap) + `…（已截断：原文 ${text.length} 字符）`
      budget -= cap
    } else {
      out[key] = text
      budget -= text.length
    }
  }
  return out
}

/**
 * 输出端口原文的唯一展示口径（运行记录面板与壳日志窗共读这一处，避免两套写法）：
 *   undefined → 「未采集」（旧版记录，读不到 ≠ 没有）；null / {} → 「无输出」；
 *   有键 → 每行 `端口 = 原文`。值就是落盘的那一份文本，此处不做任何改写。
 */
export function outputsText(outputs: Record<string, string> | null | undefined): string {
  if (outputs === undefined) return '（该记录未采集输出端口：旧版记录）'
  if (outputs === null) return '无输出'
  const keys = Object.keys(outputs)
  if (!keys.length) return '无输出'
  return keys.map((k) => `${k} = ${outputs[k] ?? ''}`).join('\n')
}

function sortDesc(list: RunRecord[]): RunRecord[] {
  return [...list].sort((a, b) => b.startedAt - a.startedAt)
}

/** 从盘上读回；坏数据不猜，逐条校验字段后只留能渲染的。 */
export function loadRunRecords(): RunRecord[] {
  const s = getStorage()
  if (!s) return []
  try {
    const raw = s.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const out: RunRecord[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const r = item as Partial<RunRecord>
      if (typeof r.id !== 'string' || typeof r.startedAt !== 'number') continue
      out.push({
        id: r.id,
        startedAt: r.startedAt,
        finishedAt: typeof r.finishedAt === 'number' ? r.finishedAt : null,
        pageKey: typeof r.pageKey === 'string' ? r.pageKey : '',
        userMessage: typeof r.userMessage === 'string' ? r.userMessage : null,
        targetIds: Array.isArray(r.targetIds) ? (r.targetIds as string[]) : null,
        nodes: Array.isArray(r.nodes) ? (r.nodes as RunNodeRecord[]) : [],
        errors: Array.isArray(r.errors) ? r.errors : [],
        thrown: typeof r.thrown === 'string' ? r.thrown : null,
        status: r.status === 'finished' || r.status === 'thrown' ? r.status : 'running',
        summary: (r.summary && typeof r.summary === 'object') ? r.summary : null,
      })
    }
    return sortDesc(out).slice(0, MAX_RUNS)
  } catch (e) {
    // 读不出来就说出来（不静默吞）：记录读坏不等于「没有记录」。
    console.warn('[run-records] 读取失败，按空记录继续:', errorText(e))
    return []
  }
}

/** 主窗与日志窗各持一份；运行口（App.vue）写，面板读。 */
export const runRecords: ShallowRef<RunRecord[]> = shallowRef(loadRunRecords())

function persist(): void {
  const s = getStorage()
  if (!s) return
  try {
    s.setItem(STORAGE_KEY, JSON.stringify(runRecords.value.slice(0, MAX_RUNS)))
  } catch (e) {
    console.warn('[run-records] 落盘失败（记录仍在本窗内存里）:', errorText(e))
  }
}

/** 开跑前的节点快照：只用来取可读名与类型，不持有 Vue 响应式对象。 */
export interface RunNodeSnapshot {
  id: string
  type?: string
  data?: Record<string, unknown>
}

export interface BeginRunInput {
  pageKey: string
  userMessage?: string | null
  targetIds?: string[] | null
  nodes?: RunNodeSnapshot[]
  now?: number
}

export interface RunHandle {
  readonly id: string
  nodeStarted: (nodeId: string) => void
  nodeDone: (nodeId: string, err?: unknown, outputs?: unknown) => void
  nodeLog: (nodeId: string, level: string, message: string) => void
  addThrown: (err: unknown) => void
  finish: (input?: { errors?: unknown[]; durationMs?: number | null }) => RunRecord | null
}

function readableName(node: RunNodeSnapshot): string {
  const d = node.data || {}
  const label = d.label ?? d.nodeType ?? d.blueprintName
  return String(label ?? node.type ?? node.id)
}

/**
 * 开一轮记录。**在点击那一刻调用**（startedAt 就是点击时刻）。
 * 立刻 unshift 并落盘：中途崩掉/断线时，事后仍能看到「这轮开过、跑到哪颗」。
 */
export function beginRun(input: BeginRunInput): RunHandle {
  const now = input.now ?? Date.now()
  const meta = new Map<string, { name: string; type: string }>()
  for (const n of input.nodes || []) {
    meta.set(n.id, { name: readableName(n), type: String(n.type ?? '') })
  }
  const record: RunRecord = {
    id: 'run-' + now + '-' + Math.random().toString(36).slice(2, 8),
    startedAt: now,
    finishedAt: null,
    pageKey: input.pageKey,
    userMessage: input.userMessage ?? null,
    targetIds: input.targetIds?.length ? [...input.targetIds] : null,
    nodes: [],
    errors: [],
    thrown: null,
    status: 'running',
    summary: null,
  }
  runRecords.value = sortDesc([record, ...runRecords.value]).slice(0, MAX_RUNS)
  persist()

  const findNode = (nodeId: string): RunNodeRecord => {
    let hit = record.nodes.find((n) => n.nodeId === nodeId)
    if (!hit) {
      if (record.nodes.length >= MAX_NODES) {
        // 超限也不丢信息：截断这件事本身写进记录。
        record.nodes.push({
          nodeId: nodeId, name: '（节点数超限，后续节点未记录）', type: '',
          status: 'done', startedAt: null, durationMs: null, error: null, logs: [],
        })
        hit = record.nodes[record.nodes.length - 1]
        return hit
      }
      const m = meta.get(nodeId)
      hit = {
        nodeId,
        name: m?.name || nodeId,
        type: m?.type || '',
        status: 'running',
        startedAt: null,
        durationMs: null,
        error: null,
        logs: [],
      }
      record.nodes.push(hit)
    }
    return hit
  }

  return {
    id: record.id,
    nodeStarted(nodeId) {
      const n = findNode(nodeId)
      if (n.name === '（节点数超限，后续节点未记录）') return
      n.status = 'running'
      n.startedAt = Date.now()
      persist()
    },
    nodeDone(nodeId, err, outputs) {
      const n = findNode(nodeId)
      if (n.name === '（节点数超限，后续节点未记录）') return
      const end = Date.now()
      n.status = err ? 'error' : 'done'
      n.durationMs = n.startedAt != null ? end - n.startedAt : null
      n.error = err ? (errorText(err) || '（引擎未给出错误原文）') : null
      // 直接取自引擎的 normalized 回值（results.set 的同一份），不另起日志复述结论。
      n.outputs = serializeNodeOutputs(outputs)
      persist()
    },
    nodeLog(nodeId, level, message) {
      const n = findNode(nodeId)
      if (n.name === '（节点数超限，后续节点未记录）') return
      const line = '[' + level + '] ' + message
      n.logs.push(line)
      if (n.logs.length > MAX_NODE_LOGS) n.logs.splice(0, n.logs.length - MAX_NODE_LOGS)
    },
    addThrown(err) {
      record.thrown = errorText(err) || '（未给出异常原文）'
      record.status = 'thrown'
      persist()
    },
    finish(res) {
      if (record.finishedAt != null) {
        // 幂等：finally 与成功分支都调也不重复收尾。
        return record
      }
      record.finishedAt = Date.now()
      if (record.status !== 'thrown') record.status = 'finished'
      if (res?.errors) record.errors = res.errors
      const failed = record.nodes.filter((n) => n.status === 'error').length
      record.summary = {
        total: record.nodes.length,
        ok: record.nodes.filter((n) => n.status === 'done').length,
        failed,
        errorCount: record.errors.length,
        durationMs: res?.durationMs ?? null,
      }
      persist()
      return record
    },
  }
}

/** 「本轮没跑到的节点」不在 nodes 里 —— 记录只列真跑过的，不把整张图当结果。 */
export function recordsSnapshot(): RunRecord[] {
  return runRecords.value
}
