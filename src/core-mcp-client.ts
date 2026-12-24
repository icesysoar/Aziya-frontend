/**
 * core-mcp-client.ts —— 极简 MCP stdio JSON-RPC 客户端（P1-10 壳侧单一实现）。
 * ============================================================================
 * 只做壳真正需要的四步：spawn 配置里的 command → initialize 握手 →
 * notifications/initialized → tools/list / tools/call。协议为换行分隔 JSON-RPC 2.0。
 * 不引第三方 SDK、不读任意外部文件；超时/取消/退出错误都转成明确 Error，
 * 由上层 manager / 路由统一做鉴权、审批与结果截断。
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'

export interface McpStdioConfig {
  id: string
  name: string
  command: string
  args: string[]
  env: Record<string, string>
  cwd?: string
  timeoutMs: number
}

export interface McpToolInfo {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: Record<string, unknown>
}

interface Pending {
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  timer: ReturnType<typeof setTimeout>
  cleanup?: () => void
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

export function normalizeMcpStdioConfig(raw: unknown, fallbackId: string): McpStdioConfig | null {
  const r = asRecord(raw)
  const id = str(r.id) || str(r.name) || fallbackId
  const name = str(r.name) || id
  const command = str(r.command)
  if (!command) return null
  const args = Array.isArray(r.args) ? r.args.map((a) => String(a)) : []
  const env: Record<string, string> = {}
  const rawEnv = asRecord(r.env)
  for (const [k, v] of Object.entries(rawEnv)) {
    if (k.trim() && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) env[k.trim()] = String(v)
  }
  const timeoutRaw = Number(r.timeoutMs)
  const timeoutMs = Math.min(120_000, Math.max(1000, Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : 60_000))
  return { id, name, command, args, env, ...(str(r.cwd) ? { cwd: str(r.cwd) } : {}), timeoutMs }
}

export interface McpRawServerEntry {
  id: string
  name: string
  enabled: boolean
  transport: string
  config: McpStdioConfig | null
  declaredTools: string[]
}

/** 列出配置里的全部服务器（含禁用条目，供状态展示）；不启动任何进程 */
export function listMcpServerEntries(raw: unknown): { enabled: boolean; entries: McpRawServerEntry[] } {
  const root = asRecord(raw)
  const enabled = root.enabled !== false
  let list: unknown[] = []
  if (Array.isArray(root.servers)) list = root.servers
  else if (Array.isArray(root.mcpServers)) list = root.mcpServers
  else if (root.mcpServers && typeof root.mcpServers === 'object') {
    list = Object.entries(asRecord(root.mcpServers)).map(([id, v]) => ({ id, ...asRecord(v) }))
  }
  const entries: McpRawServerEntry[] = []
  const seen = new Set<string>()
  for (let i = 0; i < list.length; i++) {
    const item = asRecord(list[i])
    const fallbackId = `server-${i + 1}`
    const id = str(item.id) || str(item.name) || fallbackId
    if (seen.has(id)) continue
    seen.add(id)
    const cfg = normalizeMcpStdioConfig(item, fallbackId)
    const rawTools = Array.isArray(item.tools) ? item.tools : []
    entries.push({
      id,
      name: str(item.name) || id,
      enabled: enabled && item.enabled !== false,
      transport: str(item.transport) || (item.command ? 'stdio' : (str(item.url) ? 'http' : '')),
      config: cfg,
      declaredTools: rawTools.map((t) => typeof t === 'string' ? t : str(asRecord(t).name)).filter(Boolean),
    })
  }
  return { enabled, entries }
}

/** 从 memory-state/mcp.json 原始形状解析出启用列表；坏条目丢弃，不伪造服务器 */
export function parseMcpConfig(raw: unknown): { enabled: boolean; servers: McpStdioConfig[] } {
  const { enabled, entries } = listMcpServerEntries(raw)
  return { enabled, servers: entries.filter((e) => e.enabled && e.config).map((e) => e.config as McpStdioConfig) }
}

const MAX_BUFFER = 1024 * 1024

export class McpStdioClient {
  readonly config: McpStdioConfig
  private child: ChildProcessWithoutNullStreams | null = null
  private nextId = 1
  private pending = new Map<number, Pending>()
  private stdoutBuf = ''
  private stderrTail = ''
  private exited = false
  private exitError = ''
  private protocolVersion = ''

  constructor(config: McpStdioConfig) {
    this.config = config
  }

  get connected(): boolean {
    return !!this.child && !this.exited
  }

  get lastError(): string {
    return this.exitError || this.stderrTail.trim().slice(-800)
  }

  private rejectAll(err: Error): void {
    for (const [id, p] of this.pending) {
      try { clearTimeout(p.timer) } catch (_) { /* ignore */ }
      try { p.cleanup?.() } catch (_) { /* ignore */ }
      p.reject(err)
      this.pending.delete(id)
    }
  }

  private writeLine(obj: unknown): void {
    if (!this.child || this.exited || !this.child.stdin.writable) throw new Error('MCP 连接已关闭')
    this.child.stdin.write(JSON.stringify(obj) + '\n')
  }

  private notify(method: string, params: Record<string, unknown>): void {
    this.writeLine({ jsonrpc: '2.0', method, params })
  }

  private request(method: string, params: Record<string, unknown>, opts?: { timeoutMs?: number; signal?: AbortSignal }): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this.connected) {
        reject(new Error(`MCP 服务器「${this.config.name}」未连接${this.lastError ? `：${this.lastError}` : ''}`))
        return
      }
      if (opts?.signal?.aborted) {
        reject(new Error('MCP 请求已取消'))
        return
      }
      const id = this.nextId++
      const timeoutMs = Math.min(this.config.timeoutMs, Math.max(500, Number(opts?.timeoutMs) || this.config.timeoutMs))
      const timer = setTimeout(() => {
        this.pending.delete(id)
        try { this.notify('notifications/cancelled', { requestId: id, reason: 'timeout' }) } catch (_) { /* ignore */ }
        reject(new Error(`MCP 请求超时（${method}，${timeoutMs}ms）`))
      }, timeoutMs)
      const onAbort = (): void => {
        this.pending.delete(id)
        try { clearTimeout(timer) } catch (_) { /* ignore */ }
        try { this.notify('notifications/cancelled', { requestId: id, reason: 'cancelled' }) } catch (_) { /* ignore */ }
        reject(new Error(`MCP 请求已取消（${method}）`))
      }
      if (opts?.signal) opts.signal.addEventListener('abort', onAbort, { once: true })
      this.pending.set(id, {
        resolve,
        reject,
        timer,
        cleanup: () => { if (opts?.signal) opts.signal.removeEventListener('abort', onAbort) },
      })
      try {
        this.writeLine({ jsonrpc: '2.0', id, method, params })
      } catch (e) {
        this.pending.delete(id)
        try { clearTimeout(timer) } catch (_) { /* ignore */ }
        try { opts?.signal?.removeEventListener('abort', onAbort) } catch (_) { /* ignore */ }
        reject(e instanceof Error ? e : new Error(String(e)))
      }
    })
  }

  private handleLine(line: string): void {
    const text = line.trim()
    if (!text) return
    let msg: Record<string, unknown>
    try { msg = asRecord(JSON.parse(text)) } catch (_) { return /* 非 JSON 行（服务器日志）忽略 */ }
    const id = typeof msg.id === 'number' ? msg.id : undefined
    if (id === undefined) return // 通知/服务器请求不处理
    const p = this.pending.get(id)
    if (!p) return
    this.pending.delete(id)
    try { clearTimeout(p.timer) } catch (_) { /* ignore */ }
    try { p.cleanup?.() } catch (_) { /* ignore */ }
    const err = msg.error
    if (err && typeof err === 'object') {
      const eo = asRecord(err)
      p.reject(new Error(`MCP ${String(eo.code ?? '')}: ${String(eo.message || '服务器返回错误')}`.trim()))
      return
    }
    p.resolve(msg.result)
  }

  private onStdout(chunk: Buffer): void {
    this.stdoutBuf += chunk.toString('utf8')
    if (this.stdoutBuf.length > MAX_BUFFER) this.stdoutBuf = this.stdoutBuf.slice(-MAX_BUFFER)
    let idx: number
    while ((idx = this.stdoutBuf.indexOf('\n')) >= 0) {
      const line = this.stdoutBuf.slice(0, idx)
      this.stdoutBuf = this.stdoutBuf.slice(idx + 1)
      this.handleLine(line)
    }
  }

  async connect(): Promise<{ protocolVersion: string }> {
    if (this.connected) return { protocolVersion: this.protocolVersion }
    this.exited = false
    this.exitError = ''
    this.stderrTail = ''
    this.stdoutBuf = ''
    let child: ChildProcessWithoutNullStreams
    try {
      child = spawn(this.config.command, this.config.args, {
        cwd: this.config.cwd,
        env: { ...process.env, ...this.config.env },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        shell: false,
      }) as ChildProcessWithoutNullStreams
    } catch (e) {
      throw new Error(`MCP 服务器「${this.config.name}」启动失败：${e instanceof Error ? e.message : String(e)}`)
    }
    this.child = child
    child.stdout.on('data', (c: Buffer) => this.onStdout(c))
    child.stderr.on('data', (c: Buffer) => {
      this.stderrTail = (this.stderrTail + c.toString('utf8')).slice(-2000)
    })
    child.on('error', (e: Error) => {
      this.exited = true
      this.exitError = `启动失败：${e.message}`
      this.rejectAll(new Error(`MCP 服务器「${this.config.name}」${this.exitError}`))
    })
    child.on('exit', (code, signal) => {
      this.exited = true
      const tail = this.stderrTail.trim().slice(-400)
      this.exitError = `进程退出（code=${code ?? 'null'}${signal ? `, signal=${signal}` : ''}）${tail ? `：${tail}` : ''}`
      this.rejectAll(new Error(`MCP 服务器「${this.config.name}」${this.exitError}`))
    })
    try {
      const init = await this.request('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'aziya-shell', version: '0.1.24' },
      }, { timeoutMs: Math.min(this.config.timeoutMs, 15_000) })
      const ir = asRecord(init)
      this.protocolVersion = str(ir.protocolVersion) || '2024-11-05'
      this.notify('notifications/initialized', {})
      return { protocolVersion: this.protocolVersion }
    } catch (e) {
      this.close()
      throw e
    }
  }

  async listTools(): Promise<McpToolInfo[]> {
    const out: McpToolInfo[] = []
    let cursor: string | undefined
    for (let page = 0; page < 20; page++) {
      const res = await this.request('tools/list', cursor ? { cursor } : {})
      const r = asRecord(res)
      const tools = Array.isArray(r.tools) ? r.tools : []
      for (const raw of tools) {
        const t = asRecord(raw)
        const name = str(t.name)
        if (!name) continue
        const inputSchema = asRecord(t.inputSchema)
        const annotations = asRecord(t.annotations)
        out.push({
          name,
          description: str(t.description),
          inputSchema: Object.keys(inputSchema).length ? inputSchema : { type: 'object', properties: {} },
          ...(Object.keys(annotations).length ? { annotations } : {}),
        })
      }
      const next = str(r.nextCursor)
      if (!next || next === cursor) break
      cursor = next
    }
    return out
  }

  async callTool(rawName: string, args: Record<string, unknown>, opts?: { timeoutMs?: number; signal?: AbortSignal }): Promise<string> {
    const res = await this.request('tools/call', { name: rawName, arguments: args || {} }, opts)
    const r = asRecord(res)
    const parts: string[] = []
    if (Array.isArray(r.content)) {
      for (const item of r.content) {
        const it = asRecord(item)
        if (it.type === 'text' && typeof it.text === 'string') parts.push(it.text)
        else if (it.type === 'resource' && it.resource) {
          const rr = asRecord(it.resource)
          if (typeof rr.text === 'string') parts.push(rr.text)
          else parts.push(JSON.stringify(it))
        } else if (it.type === 'image' || it.type === 'audio') {
          parts.push(`[${String(it.type)}${it.mimeType ? ` ${String(it.mimeType)}` : ''} 已省略]`)
        } else {
          parts.push(JSON.stringify(item))
        }
      }
    }
    if (!parts.length && r.structuredContent !== undefined) parts.push(JSON.stringify(r.structuredContent))
    const text = parts.join('\n').trim()
    if (r.isError === true) throw new Error(text || 'MCP 工具返回错误')
    return text || '(MCP 工具无文本输出)'
  }

  close(): void {
    const child = this.child
    this.child = null
    this.exited = true
    if (!child) return
    this.rejectAll(new Error(`MCP 服务器「${this.config.name}」连接已关闭`))
    try { child.stdin.end() } catch (_) { /* ignore */ }
    try { child.kill() } catch (_) { /* ignore */ }
  }
}
