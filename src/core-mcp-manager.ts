/**
 * core-mcp-manager.ts —— MCP 服务器连接池 / 工具清单 / 执行路由（P1-10）。
 * ============================================================================
 * 按 memory-state/mcp.json 的启用 stdio 服务器懒连接并握手；工具以
 * `mcp__<serverId>__<rawToolName>` 暴露给 /api/agent/tools 与 /api/agent/tool，
 * 执行沿用路由层统一的鉴权/审批/超时/取消闸；禁用/改配置会关闭旧连接并重连。
 * 仅支持 stdio（command）；http/SSE transport 如实标 unsupported，不假装在线。
 */
import {
  McpStdioClient,
  listMcpServerEntries,
  type McpRawServerEntry,
  type McpStdioConfig,
  type McpToolInfo,
} from './core-mcp-client.ts'

export interface McpServerStatus {
  id: string
  name: string
  enabled: boolean
  status: 'connected' | 'error' | 'disabled' | 'unsupported'
  transport: string
  protocolVersion?: string
  tools: string[]
  error?: string
}

export interface McpToolDecl {
  /** 暴露给模型的唯一名：mcp__<serverId>__<rawName>（只保留协议安全字符） */
  name: string
  rawName: string
  serverId: string
  serverName: string
  description: string
  parameters: Record<string, unknown>
  dangerous: boolean
  readOnly: boolean
  timeoutMs: number
}

export interface McpManagerOptions {
  /** 返回 mcp.json 原始对象（失败可返回 null） */
  readConfig: () => unknown
  /** 单次请求缺省超时（毫秒，上限 120s） */
  defaultTimeoutMs?: number
  /** 测试注入：自定义 client 工厂 */
  createClient?: (cfg: McpStdioConfig) => McpStdioClient
}

interface Slot {
  sig: string
  client: McpStdioClient
  status: McpServerStatus
  tools: McpToolInfo[]
}

function safeNamePart(s: string): string {
  return String(s || '').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 48) || 'x'
}

function exposedName(serverId: string, rawName: string): string {
  return `mcp__${safeNamePart(serverId)}__${String(rawName || '').replace(/[^A-Za-z0-9_.:-]/g, '_')}`.slice(0, 128)
}

export function createMcpManager(opts: McpManagerOptions) {
  const slots = new Map<string, Slot>()
  const toolDecls = new Map<string, McpToolDecl>()
  let lastEntries: McpRawServerEntry[] = []
  let lastGlobalEnabled = true
  let connecting: Promise<{ enabled: boolean; servers: McpServerStatus[] }> | null = null
  let closed = false

  function sigOf(entry: McpRawServerEntry): string {
    const c = entry.config
    if (!c) return `${entry.id}|no-stdio`
    return JSON.stringify([entry.id, c.command, c.args, c.env, c.cwd || '', c.timeoutMs])
  }

  function closeSlot(id: string): void {
    const slot = slots.get(id)
    if (!slot) return
    try { slot.client.close() } catch (_) { /* ignore */ }
    slots.delete(id)
  }

  function closeAll(): void {
    closed = true
    for (const id of [...slots.keys()]) closeSlot(id)
    toolDecls.clear()
  }

  function rebuildToolDecls(): void {
    toolDecls.clear()
    for (const slot of slots.values()) {
      if (slot.status.status !== 'connected') continue
      for (const t of slot.tools) {
        const exposed = exposedName(slot.status.id, t.name)
        if (toolDecls.has(exposed)) continue
        const ann = (t.annotations && typeof t.annotations === 'object' ? t.annotations : {}) as Record<string, unknown>
        const sch = (t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : {}) as Record<string, unknown>
        const readOnlyHint = ann.readOnlyHint === true || ann['x-readOnly'] === true || sch['x-readOnly'] === true
        toolDecls.set(exposed, {
          name: exposed,
          rawName: t.name,
          serverId: slot.status.id,
          serverName: slot.status.name,
          description: t.description || `MCP 服务器 ${slot.status.name} 提供的工具 ${t.name}`,
          parameters: t.inputSchema && Object.keys(t.inputSchema).length ? t.inputSchema : { type: 'object', properties: {} },
          // MCP 工具默认按危险件（需审批/身份）；只有显式 readOnlyHint 才降为只读
          dangerous: !readOnlyHint,
          readOnly: readOnlyHint,
          timeoutMs: slot.client.config.timeoutMs,
        })
      }
    }
  }

  async function ensureConnected(force = false): Promise<{ enabled: boolean; servers: McpServerStatus[] }> {
    if (closed) return { enabled: false, servers: [] }
    if (connecting && !force) return connecting
    const run = (async () => {
      let raw: unknown = null
      try { raw = opts.readConfig() } catch (_) { raw = null }
      const { enabled, entries } = listMcpServerEntries(raw)
      lastGlobalEnabled = enabled
      lastEntries = entries
      const wanted = new Set(entries.filter((e) => e.enabled && e.config && e.transport !== 'http').map((e) => e.id))

      // 清理被禁用/删除/改配置的旧连接
      for (const [id, slot] of [...slots.entries()]) {
        const entry = entries.find((e) => e.id === id)
        if (!wanted.has(id) || !entry || sigOf(entry) !== slot.sig) closeSlot(id)
      }

      const result: McpServerStatus[] = []
      const tasks: Array<Promise<void>> = []
      for (const entry of entries) {
        if (!entry.enabled) {
          result.push({
            id: entry.id, name: entry.name, enabled: false, status: 'disabled',
            transport: entry.transport || 'stdio', tools: [],
          })
          continue
        }
        if (!entry.config || entry.transport === 'http') {
          result.push({
            id: entry.id, name: entry.name, enabled: true, status: 'unsupported',
            transport: entry.transport || (entry.config ? 'stdio' : 'http'), tools: [],
            error: entry.transport === 'http' ? 'MCP http/SSE 传输暂未接入，仅支持 stdio command' : '缺少 command（stdio 服务器配置无效）',
          })
          continue
        }
        const existing = slots.get(entry.id)
        if (existing && existing.sig === sigOf(entry) && existing.client.connected) {
          result.push(existing.status)
          continue
        }
        const cfg = entry.config
        tasks.push((async () => {
          const client = (opts.createClient || ((c: McpStdioConfig) => new McpStdioClient(c)))(cfg)
          const slot: Slot = {
            sig: sigOf(entry),
            client,
            status: {
              id: entry.id, name: entry.name, enabled: true, status: 'error',
              transport: 'stdio', tools: [],
            },
            tools: [],
          }
          try {
            const meta = await client.connect()
            const tools = await client.listTools()
            slot.tools = tools
            slot.status = {
              id: entry.id, name: entry.name, enabled: true, status: 'connected',
              transport: 'stdio', protocolVersion: meta.protocolVersion,
              tools: tools.map((t) => t.name),
            }
            slots.set(entry.id, slot)
          } catch (e) {
            try { client.close() } catch (_) { /* ignore */ }
            slot.status = {
              id: entry.id, name: entry.name, enabled: true, status: 'error',
              transport: 'stdio', tools: [],
              error: e instanceof Error ? e.message : String(e),
            }
          }
          result.push(slot.status)
        })())
      }
      await Promise.all(tasks)
      rebuildToolDecls()
      // 按配置顺序稳定输出
      const order = new Map(entries.map((e, i) => [e.id, i]))
      result.sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999))
      return { enabled, servers: result }
    })()
    connecting = run
    try { return await run } finally { if (connecting === run) connecting = null }
  }

  function getStatusesSync(): { enabled: boolean; servers: McpServerStatus[] } {
    const servers: McpServerStatus[] = []
    for (const entry of lastEntries) {
      if (!entry.enabled) {
        servers.push({ id: entry.id, name: entry.name, enabled: false, status: 'disabled', transport: entry.transport || 'stdio', tools: [] })
        continue
      }
      const slot = slots.get(entry.id)
      if (slot) servers.push(slot.status)
      else servers.push({
        id: entry.id, name: entry.name, enabled: true, status: 'error', transport: entry.transport || 'stdio', tools: [],
        error: '尚未连接（可 GET /api/mcp/servers 触发握手）',
      })
    }
    return { enabled: lastGlobalEnabled, servers }
  }

  function getToolDecls(): McpToolDecl[] {
    return [...toolDecls.values()]
  }

  function getPublicTools(): Array<{ name: string; qualifiedName: string; server: string; serverId: string; description: string; available: boolean }> {
    const out: Array<{ name: string; qualifiedName: string; server: string; serverId: string; description: string; available: boolean }> = []
    for (const slot of slots.values()) {
      if (slot.status.status !== 'connected') continue
      for (const t of slot.tools) {
        out.push({
          name: t.name,
          qualifiedName: exposedName(slot.status.id, t.name),
          server: slot.status.name,
          serverId: slot.status.id,
          description: t.description,
          available: true,
        })
      }
    }
    return out
  }

  async function executeTool(name: string, args: unknown, callOpts?: { signal?: AbortSignal; timeoutMs?: number }): Promise<string> {
    const decl = toolDecls.get(name)
    if (!decl) throw new Error(`未知 MCP 工具「${name}」`)
    const slot = slots.get(decl.serverId)
    if (!slot || slot.status.status !== 'connected' || !slot.client.connected) {
      throw new Error(`MCP 服务器「${decl.serverName}」未连接`)
    }
    const a = args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {}
    const text = await slot.client.callTool(decl.rawName, a, callOpts)
    const MAX = 64 * 1024
    return text.length > MAX ? `${text.slice(0, MAX)}\n…[截断，原长 ${text.length} 字符]` : text
  }

  async function refresh(): Promise<{ enabled: boolean; servers: McpServerStatus[] }> {
    return ensureConnected(true)
  }

  return { ensureConnected, refresh, getStatusesSync, getToolDecls, getPublicTools, executeTool, closeAll }
}

export type McpManager = ReturnType<typeof createMcpManager>
