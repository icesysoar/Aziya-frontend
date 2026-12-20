/**
 * gene-store.ts — 经验基因库读写单点（经验库×知识库工作流接通）
 * ============================================================================
 * 数据真相源两处（与 routes-skills.ts 既有口径一致，本文件是它们的唯一实现）：
 *   · 全局库：`.aziya/agents/me/experience/genes.jsonl`（起与「我的」同格；隐私根里唯一入库那件）（append-only，taskctl --learn 沉淀；
 *     路径常量 = `runtime-data.GLOBAL_GENES_FILE`，2026-10-04 随 `.agent/` 并入 `.aziya/`；
 *     打包环境该目录不在 asar → source:'missing' 诚实降级，不造空库假象）
 *   · 助手私有库：`.aziya/agents/<id>/experience/genes.jsonl`（AGENT_HOME_ROOT=隐私根/agents，开机建骨架，
 *     遗留的「空目录零消费」从此有语义 = 助手私有经验源；AZIYA_DATA_ROOT 覆盖生效）
 *
 * 为什么收口：此前 routes-skills.ts 内联读全局库（GET /api/genes），已下线的 kb.gene_source
 * 执行器与 POST 追加口各写一份迟早漂移 —— 解析/验重/落盘形状三处共用本模块。
 *
 * append 语义：逐条校验 → 同 id 验重（目标文件已存在该 id = 幂等跳过并如实计数）
 * → mkdir -p → JSONL 追加。**不重写既有行**（append-only 是基因库的契约，
 * hits 等自进化计数器属于 taskctl 的管辖，本口不碰）。
 * ============================================================================
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { GLOBAL_GENES_FILE, AGENT_HOME_ROOT } from '../../../src/core-runtime-data.ts'
/** 基因最小形状（对齐 lib/genes.ts 的 Gene / gene-retrieval 的 GeneLike） */
export interface GeneRecord {
  id: string
  category?: string
  summary?: string
  strategy?: string
  signals_match?: string[]
  confidence?: number
  evidence?: string
  hits?: number
  created?: string
  [k: string]: unknown
}

/** 助手 id 白名单：真实 id 全为 ASCII 短横线形；拒绝路径穿越与空串 */
export function safeAgentGeneId(id: unknown): string | null {
  const s = String(id || '').trim()
  return /^[A-Za-z0-9_-]+$/.test(s) ? s : null
}

/**
 * 全局基因库路径。
 *
 * 2026-10-04 改为**缺省走 `runtime-data` 的 `GLOBAL_GENES_FILE`**，不再 `process.cwd()` 锚定 ——
 * 那是本仓最后一个吃 cwd 的落点（`runtime-data` 自己早就改成 `__file__` 上溯锚定了，见那里
 * 的旁注）：从别的目录起后端会静默读空库，而基因库偏偏是「没读到＝没有经验」的那类数据。
 * `root` 参数保留给测试与显式注入（传了就按该 root 拼同名相对路径）。
 */
export function globalGenesPath(root?: string): string {
  return root
    ? pathMod.join(root, '.aziya', 'agents', 'me', 'experience', 'genes.jsonl')
    : GLOBAL_GENES_FILE
}

/** 助手私有基因库路径（dataRoot 缺省 = AGENT_HOME_ROOT，AZIYA_DATA_ROOT 覆盖生效） */
export function agentGenesPath(agentId: string, agentHomeRoot?: string): string {
  return pathMod.join(agentHomeRoot || AGENT_HOME_ROOT, agentId, 'experience', 'genes.jsonl')
}

/** JSONL 解析：坏行跳过（完整性由 taskctl --verify 第 11 类门禁负责，读取不阻断） */
function parseGenesJsonl(text: string): { genes: GeneRecord[]; badLines: number } {
  const genes: GeneRecord[] = []
  let badLines = 0
  for (const line of String(text || '').split('\n')) {
    const t = line.trim()
    if (!t) continue
    try { genes.push(JSON.parse(t)) } catch { badLines++ }
  }
  return { genes, badLines }
}

export interface GenesReadResult {
  ok: boolean
  /** ok=读到了（可以为空表）；missing=文件真不存在（真没有，不是读坏了）；
   *  unreadable=文件在但读不出来（权限/被占用/是目录/EISDIR-EPERM-EACCES…）——
   *  这一档以前被折进 missing，于是「取不到」长成「这份库还没有基因」，两者下一步动作相反。 */
  source: 'ok' | 'missing' | 'unreadable'
  /** 只有 source='unreadable' 才有；原文带系统码，让人看得出是哪种读不动 */
  error?: string
  genes: GeneRecord[]
  badLines: number
  path: string
}

/** 读一份基因库文件：不存在如实 missing；**读不动**如实 unreadable；半行不伪装成功。 */
export function readGenesFile(absPath: string): GenesReadResult {
  let text: string
  try {
    text = fs.readFileSync(absPath, 'utf8')
  } catch (e) {
    const code = String((e as { code?: string })?.code || '')
    if (code === 'ENOENT') return { ok: true, source: 'missing', genes: [], badLines: 0, path: absPath }
    // 非「文件不存在」的失败一律不许长成「没有内容」：调用方据此要点名原因，不能显示空库
    return { ok: false, source: 'unreadable', error: `${code || 'Error'}: ${String((e as Error)?.message || e)}`, genes: [], badLines: 0, path: absPath }
  }
  const { genes, badLines } = parseGenesJsonl(text)
  return { ok: true, source: 'ok', genes, badLines, path: absPath }
}

/** 单条基因字段校验：写口的四条底线（id 唯一键 / 一句话 / 可执行策略 / 信号数组） */
function validateGene(gene: unknown): { ok: boolean; error?: string } {
  if (!gene || typeof gene !== 'object' || Array.isArray(gene)) return { ok: false, error: '基因条目必须是对象' }
  const g = gene as GeneRecord
  if (!String(g.id || '').trim()) return { ok: false, error: '缺少 id（唯一键，验重靠它）' }
  if (!String(g.summary || '').trim()) return { ok: false, error: '缺少 summary（一句话概要）' }
  if (!String(g.strategy || '').trim()) return { ok: false, error: '缺少 strategy（机器可执行策略）' }
  if (g.signals_match !== undefined && !Array.isArray(g.signals_match)) return { ok: false, error: 'signals_match 必须是字符串数组' }
  if (g.confidence !== undefined && (typeof g.confidence !== 'number' || g.confidence < 0 || g.confidence > 1)) {
    return { ok: false, error: 'confidence 必须在 0~1 之间' }
  }
  return { ok: true }
}

export interface AppendResult {
  ok: boolean
  file: string
  appended: string[]
  /** 同 id 已存在 = 幂等跳过（不是错误，如实计数） */
  skipped: Array<{ id: string; reason: string }>
  /** 校验不过 = 拒收该条（其余继续，不整批失败） */
  rejected: Array<{ id: string; reason: string }>
  error?: string
}

/** 追加基因到目标文件：校验 → 验重 → mkdir -p → 逐行追加（不重写既有行） */
export function appendGenesToFile(absPath: string, genes: unknown[]): AppendResult {
  const r: AppendResult = { ok: true, file: absPath, appended: [], skipped: [], rejected: [] }
  const existing = readGenesFile(absPath)
  const existingIds = new Set(existing.genes.map((g) => String(g.id || '')))
  const lines: string[] = []
  for (const raw of genes || []) {
    const v = validateGene(raw)
    if (!v.ok) {
      r.rejected.push({ id: String((raw as GeneRecord)?.id ?? '(无 id)'), reason: v.error || '校验失败' })
      continue
    }
    const g = raw as GeneRecord
    if (existingIds.has(g.id)) {
      r.skipped.push({ id: g.id, reason: '同 id 已存在（幂等跳过，append-only 不改既有行）' })
      continue
    }
    existingIds.add(g.id)
    lines.push(JSON.stringify(g))
    r.appended.push(g.id)
  }
  if (lines.length) {
    try {
      fs.mkdirSync(pathMod.dirname(absPath), { recursive: true })
      fs.appendFileSync(absPath, lines.join('\n') + '\n', 'utf8')
    } catch (e) {
      return { ...r, ok: false, error: `落盘失败: ${e instanceof Error ? e.message : String(e)}` }
    }
  }
  return r
}

/** 全局库读取（前的 GET /api/genes 内联逻辑收口到此，行为一致） */
export function readGlobalGenes(root?: string): GenesReadResult {
  return readGenesFile(globalGenesPath(root))
}
