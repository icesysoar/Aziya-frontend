/**
 * core-plugin-tools.ts —— 插件工具声明/清单/执行桥（P1-10，壳侧单一判据）。
 * ============================================================================
 * 插件在安装记录里声明 `tools`（或 contributions 里 `{type:'tool', ...}`）：
 *   { name, description?, parameters?, dangerous?, timeoutMs?,
 *     transport?: { type:'http', url, method?, headers? } }
 * 也接受简写 `endpoint`/`url`（默认 POST JSON）。执行只支持受控 HTTP 传输：
 * 不评估 JS、不读本地任意文件；超时 30s 上限、可被调用方 signal 中止；输出截断 64KB。
 * 清单只收「已安装且 enabled !== false 且 status === 'loaded'」的插件；禁用/卸载后立即消失。
 * 鉴权/审批仍由调用口（/api/agent/tool 的 tool-perms.ts 网关）统一兜底。
 */

export interface PluginToolTransport {
  type: 'http'
  url: string
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  headers?: Record<string, string>
}

export interface PluginToolDecl {
  name: string
  description: string
  parameters: Record<string, unknown>
  dangerous: boolean
  readOnly: boolean
  timeoutMs: number
  transport: PluginToolTransport
  pluginId: string
  pluginName?: string
}

export interface PluginToolPublic {
  name: string
  description: string
  parameters: Record<string, unknown>
  source: { type: 'plugin'; id: string; pluginName?: string }
}

function str(v: unknown): string { return typeof v === 'string' ? v.trim() : '' }

function normalizeTransport(raw: Record<string, unknown>): PluginToolTransport | null {
  const t = (raw.transport && typeof raw.transport === 'object' ? raw.transport : {}) as Record<string, unknown>
  const url = str(t.url) || str(raw.endpoint) || str(raw.url)
  if (!/^https?:\/\//i.test(url)) return null
  const methodRaw = str(t.method || raw.method).toUpperCase()
  const method = (['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(methodRaw) ? methodRaw : 'POST') as PluginToolTransport['method']
  const headers: Record<string, string> = {}
  const hs = t.headers && typeof t.headers === 'object' ? t.headers as Record<string, unknown> : {}
  for (const [k, v] of Object.entries(hs)) if (typeof v === 'string' && k.trim()) headers[k.trim()] = v
  return { type: 'http', url, method, headers }
}

/** 把任意安装记录里的工具声明归一成 PluginToolDecl；坏条目丢弃（不静默造工具） */
export function normalizePluginTool(raw: unknown, plugin: { id?: string; name?: string }): PluginToolDecl | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (r.type !== undefined && r.type !== 'tool') return null
  const name = str(r.name)
  if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(name)) return null
  const transport = normalizeTransport(r)
  if (!transport) return null
  const timeoutRaw = Number(r.timeoutMs)
  return {
    name,
    description: str(r.description),
    parameters: r.parameters && typeof r.parameters === 'object' && !Array.isArray(r.parameters)
      ? r.parameters as Record<string, unknown>
      : { type: 'object', properties: {} },
    dangerous: r.dangerous !== false,
    readOnly: r.readOnly === true,
    timeoutMs: Math.min(120_000, Math.max(1000, Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : 30_000)),
    transport,
    pluginId: str(plugin.id) || str(plugin.name) || 'plugin',
    pluginName: str(plugin.name) || undefined,
  }
}

/** 已启用已加载插件声明的工具（同名先到先得；停用/卸载后自动消失） */
export function pluginToolDecls(installed: unknown[]): PluginToolDecl[] {
  if (!Array.isArray(installed)) return []
  const out: PluginToolDecl[] = []
  const seen = new Set<string>()
  for (const raw of installed) {
    if (!raw || typeof raw !== 'object') continue
    const p = raw as Record<string, unknown>
    if (p.enabled === false || String(p.status || '') !== 'loaded') continue
    const plugin = { id: str(p.id), name: str(p.name) }
    const candidates: unknown[] = []
    if (Array.isArray(p.tools)) candidates.push(...p.tools)
    if (Array.isArray(p.contributions)) {
      for (const c of p.contributions) {
        if (c && typeof c === 'object' && (c as Record<string, unknown>).type === 'tool') candidates.push(c)
      }
    }
    for (const c of candidates) {
      const decl = normalizePluginTool(c, plugin)
      if (!decl || seen.has(decl.name)) continue
      seen.add(decl.name)
      out.push(decl)
    }
  }
  return out
}

export function pluginToolPublicList(installed: unknown[]): PluginToolPublic[] {
  return pluginToolDecls(installed).map((d) => ({
    name: d.name,
    description: d.description,
    parameters: d.parameters,
    source: { type: 'plugin', id: d.pluginId, ...(d.pluginName ? { pluginName: d.pluginName } : {}) },
  }))
}

const MAX_PLUGIN_OUTPUT = 64 * 1024

function withTimeoutSignal(timeoutMs: number, outer?: AbortSignal): { signal: AbortSignal; dispose: () => void } {
  const ctl = new AbortController()
  const timer = setTimeout(() => { try { ctl.abort(new Error(`timed out after ${timeoutMs}ms`)) } catch { ctl.abort() } }, timeoutMs)
  const onOuter = (): void => { try { ctl.abort(outer?.reason) } catch { ctl.abort() } }
  if (outer) {
    if (outer.aborted) onOuter()
    else outer.addEventListener('abort', onOuter, { once: true })
  }
  return {
    signal: ctl.signal,
    dispose: () => {
      clearTimeout(timer)
      try { outer?.removeEventListener('abort', onOuter) } catch { /* ignore */ }
    },
  }
}

/** 插件工具执行：受控 HTTP 传输 + 超时/取消 + 结果文本（与内置工具同形返回字符串） */
export async function executePluginTool(decl: PluginToolDecl, args: unknown, opts?: { signal?: AbortSignal }): Promise<string> {
  const parsedArgs = args && typeof args === 'object' ? args as Record<string, unknown> : {}
  let url = decl.transport.url
  const method = decl.transport.method || 'POST'
  const init: RequestInit = {
    method,
    headers: { Accept: 'application/json, text/plain;q=0.9, */*;q=0.5', ...(decl.transport.headers || {}) },
  }
  if (method === 'GET') {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(parsedArgs)) if (v !== undefined && v !== null) qs.set(k, typeof v === 'string' ? v : JSON.stringify(v))
    const q = qs.toString()
    if (q) url += (url.includes('?') ? '&' : '?') + q
  } else {
    init.headers = { 'Content-Type': 'application/json; charset=utf-8', ...(init.headers as Record<string, string>) }
    init.body = JSON.stringify(parsedArgs)
  }
  const { signal, dispose } = withTimeoutSignal(decl.timeoutMs, opts?.signal)
  try {
    const res = await fetch(url, { ...init, signal })
    const text = await res.text()
    if (!res.ok) {
      throw new Error(`插件工具「${decl.name}」HTTP ${res.status}：${text.slice(0, 600) || res.statusText}`)
    }
    return text.length > MAX_PLUGIN_OUTPUT ? `${text.slice(0, MAX_PLUGIN_OUTPUT)}\n…[截断，原长 ${text.length} 字符]` : text
  } catch (e) {
    if (signal.aborted) {
      const reason = signal.reason
      if (reason instanceof Error && /timed out/i.test(reason.message)) throw new Error(`插件工具「${decl.name}」超时（${decl.timeoutMs}ms）`)
      throw new Error(`插件工具「${decl.name}」已取消`)
    }
    throw e instanceof Error ? e : new Error(String(e))
  } finally {
    dispose()
  }
}

/** 适配成 /api/agent/tool 可调度的 AgentTool 形状（不依赖 tool-registry 类型，保持纯数据契约） */
export function makePluginAgentTool(decl: PluginToolDecl) {
  return {
    name: decl.name,
    description: decl.description || `插件 ${decl.pluginName || decl.pluginId} 提供的工具`,
    parameters: decl.parameters,
    dangerous: decl.dangerous,
    requiresNetwork: true,
    pluginSource: { type: 'plugin' as const, id: decl.pluginId, pluginName: decl.pluginName },
    async execute(args: Record<string, unknown>, ctx?: { signal?: AbortSignal }): Promise<string> {
      return executePluginTool(decl, args, { signal: ctx?.signal })
    },
  }
}
