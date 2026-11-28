/**
 * data-io-client.ts — 数据档案导出/导入客户端层（单聊会话/群聊频道/知识库，2026-09-21）
 * ============================================================================
 * 与服务端 `mock/data-io.ts` 裁决层 + `mock/server.ts` 三组路由对接：
 *   导出 = GET /api/<域>/export 拿整包 JSON → 浏览器落盘为文件；
 *   导入 = 选文件 → 校验 kind/版本 → **调用方确认后** POST /api/<域>/import。
 * 冲突口径（沿用助手导入，用户在 已认可）：撞名/撞 id 服务端自动改派、
 * 绝不覆盖；坏数据只丢该项（rejected 计数）。本层不做 UI：确认/toast 在各面板。
 */
import type { ConnectionConfig, KbScopeKind } from './core-types.ts'
import { restFetch } from '../node-packages/net/core/net-rest.ts'
import { IO_DOC_VERSION, IO_KINDS, IO_LIST_KEYS, type IoDomain } from './core-io-contract.ts'
const IO_LABELS: Record<IoDomain, string> = { sessions: '会话', channels: '频道', knowledge: '文档' }

/** 知识库域的作用域（sessions/channels 忽略）。档位名单走 `KbScopeKind` 一处，这里不抄第二份。 */
export interface IoScope {
  scope?: KbScopeKind
  agentId?: string
}

export interface IoRename {
  from: string
  to: string
}

export interface IoImportResult {
  ok?: boolean
  error?: string
  imported?: number
  rejected?: number
  renamed?: IoRename[]
}

function stamp(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`
}

/** 清单条数（非数组 = 0） */
function archiveCount(doc: Record<string, unknown> | null | undefined, domain: IoDomain): number {
  const list = doc?.[IO_LIST_KEYS[domain]]
  return Array.isArray(list) ? list.length : 0
}

/**
 * 导出整包并触发下载。返回 { filename, count }；后端不可达/kind 不符会抛异常
 * （消息已是中文，调用方 catch 后直接展示）。
 */
export async function archiveExport(
  cfg: ConnectionConfig,
  domain: IoDomain,
  opts: IoScope = {},
): Promise<{ filename: string; count: number }> {
  let path = `/api/${domain}/export`
  if (domain === 'knowledge') {
    const qs = new URLSearchParams({ scope: opts.scope || 'global' })
    if (opts.scope === 'agent' && opts.agentId) qs.set('agentId', opts.agentId)
    path += `?${qs.toString()}`
  }
  const doc = (await restFetch(cfg, path, { timeout: 30000 })) as Record<string, unknown>
  if (!doc || doc.kind !== IO_KINDS[domain]) throw new Error('后端返回的档案格式不认识（kind 不符），已中止导出')
  const count = archiveCount(doc, domain)
  const filename = `openaziya-${domain}-${stamp()}.json`
  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const el = document.createElement('a')
  el.href = url
  el.download = filename
  el.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return { filename, count }
}

/**
 * 文件文本 → 档案对象（三重门：合法 JSON / kind 属于本域 / 版本可导入 / 清单非空）。
 * 校验失败抛中文 Error —— 界面直接展示，不打无效 POST。
 */
export function parseArchive(text: string, domain: IoDomain): { doc: Record<string, unknown>; count: number } {
  let doc: unknown
  try {
    doc = JSON.parse(text)
  } catch {
    throw new Error('文件不是合法 JSON —— 请使用应用「导出档案」产出的 .json 文件')
  }
  return validateArchive(doc as Record<string, unknown>, domain)
}

/** 与 parseArchive 同一裁决，只是入参已是对象（供内联拼包的调用方复用） */
function validateArchive(doc: Record<string, unknown> | null | undefined, domain: IoDomain): { doc: Record<string, unknown>; count: number } {
  if (!doc || typeof doc !== 'object') throw new Error('档案内容不是对象，无法导入')
  const kind = String(doc.kind || '')
  if (!kind) throw new Error('文件缺少 kind 标记，不是本应用的档案文件')
  if (kind !== IO_KINDS[domain]) {
    const where = kind === IO_KINDS.sessions ? '单聊会话' : kind === IO_KINDS.channels ? '群聊频道' : kind === IO_KINDS.knowledge ? '知识库' : ''
    throw new Error(where ? `这是「${where}」档案，请在对应界面导入` : `未知的档案类型：${kind}`)
  }
  if (Number(doc.version) > IO_DOC_VERSION) throw new Error(`档案版本 ${doc.version} 高于当前应用支持的 ${IO_DOC_VERSION}，请升级后再导入`)
  const count = archiveCount(doc, domain)
  if (!count) throw new Error('档案里没有任何可导入的数据')
  return { doc, count }
}

/** POST 导入。业务拒绝恒为 HTTP 200 + {ok:false}（restFetch 语义），网络错抛异常由调用方兜。 */
export async function archiveImport(
  cfg: ConnectionConfig,
  domain: IoDomain,
  doc: Record<string, unknown>,
  opts: IoScope = {},
): Promise<IoImportResult> {
  const body: Record<string, unknown> = { [IO_LIST_KEYS[domain]]: doc[IO_LIST_KEYS[domain]] }
  if (domain === 'knowledge') {
    body.scope = opts.scope || 'global'
    if (opts.scope === 'agent' && opts.agentId) body.agentId = opts.agentId
  }
  return (await restFetch(cfg, `/api/${domain}/import`, { method: 'POST', body, timeout: 60000 })) as IoImportResult
}

/** 导入结果 → 一句中文播报（成功/部分/失败都覆盖） */
export function describeImportResult(domain: IoDomain, r: IoImportResult): string {
  const label = IO_LABELS[domain]
  if (r?.ok !== true) return `导入失败：${r?.error || '未知错误'}`
  const bits: string[] = [`已导入 ${r.imported ?? 0} 个${label}`]
  if (r.renamed?.length) {
    bits.push(`${r.renamed.length} 个因${domain === 'knowledge' ? '文件名' : domain === 'sessions' ? ' id' : '名称'}重复自动改派（未覆盖原数据）`)
  }
  if (r.rejected) bits.push(`${r.rejected} 个数据格式不符已跳过`)
  return bits.join('；')
}

/** 弹出系统文件选择框选一个 JSON；用户取消 = null */
function pickArchiveFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'application/json,.json'
    input.style.display = 'none'
    let settled = false
    const done = (f: File | null) => {
      if (settled) return
      settled = true
      resolve(f)
      input.remove()
    }
    // 取消不触发 change 也不触发 cancel（部分内核）→ focus 兜底延迟判一次
    window.addEventListener('focus', () => setTimeout(() => { if (!settled && !input.value) done(null) }, 800), { once: true })
    input.onchange = async () => {
      const file = input.files?.[0]
      input.value = ''
      done(file || null)
    }
    document.body.appendChild(input)
    input.click()
  })
}

/** 选文件 → 解析校验一步完成；解析错误转成 { error } 而非抛异常（界面直接展示） */
export async function pickAndParseArchive(domain: IoDomain): Promise<
  { ok: true; doc: Record<string, unknown>; count: number } | { ok: false; error: string }
> {
  const file = await pickArchiveFile()
  if (!file) return { ok: false, error: '' } // 用户取消 = 静默
  try {
    const { doc, count } = parseArchive(await file.text(), domain)
    return { ok: true, doc, count }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/**
 * 导入前确认框（用户口径「要考虑用户确认」）：报条数 + 导出时间 + 改派规则。
 * 用原生 confirm —— 三面板与 Electron 壳行为一致，不引第四套弹层样式。
 */
export function confirmArchiveImport(domain: IoDomain, count: number, doc: Record<string, unknown>): boolean {
  const label = IO_LABELS[domain]
  const at = typeof doc.exportedAt === 'string' ? doc.exportedAt.replace('T', ' ').slice(0, 16) : '未知时间'
  return window.confirm(
    `档案含 ${count} 个${label}（导出于 ${at}）。\n` +
      `确认导入？撞名/撞 id 的条目会自动改派编号，不会覆盖现有数据。`,
  )
}
