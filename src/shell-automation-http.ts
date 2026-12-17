import { isShellAutomationCommand, SHELL_AUTOMATION_TOOLS, SHELL_AUTOMATION_VERSION } from './shell-automation-contract.ts'
import { executeAutomationAction } from './automation-execute-core.ts'

export type ShellAutomationInvoker = (command: string, args: unknown, by?: string) => Promise<{ ok: boolean; result?: unknown; error?: string }>

export interface ShellAutomationHttpContext {
  method: string
  path: string
  json: Record<string, unknown>
  send: (code: number, body: unknown) => boolean
}

function mcpResult(requestId: unknown, result: unknown) {
  return { jsonrpc: '2.0', id: requestId ?? null, result }
}

function mcpError(requestId: unknown, code: number, message: string) {
  return { jsonrpc: '2.0', id: requestId ?? null, error: { code, message } }
}

export function handleShellAutomationRoutes(ctx: ShellAutomationHttpContext, invoke: ShellAutomationInvoker): boolean {
  const { method, path, json, send } = ctx
  if (method === 'GET' && path === '/api/automation/tools') {
    return send(200, { ok: true, version: SHELL_AUTOMATION_VERSION, tools: SHELL_AUTOMATION_TOOLS })
  }
  if (method === 'POST' && path === '/api/automation/invoke') {
    const command = String(json.command || '')
    if (!isShellAutomationCommand(command)) return send(200, { ok: false, error: `未知命令：${command}` })
    void invoke(command, json.args || {}, String(json.by || ''))
      .then((out) => send(200, out))
      .catch((error) => send(200, { ok: false, error: error instanceof Error ? error.message : String(error) }))
    return true
  }
  // 画布执行器 dry_run=false 的真执行口（此前只挂 invoke → 必然 404，语义级 cook 走不通）。
  // 只跑纯计算白名单，危险动作回 400 且不在后端开无沙箱执行面。
  if (method === 'POST' && path === '/api/automation/execute') {
    const action = String(json.action || '')
    const params = json.params && typeof json.params === 'object' && !Array.isArray(json.params)
      ? json.params as Record<string, unknown>
      : {}
    const out = executeAutomationAction(action, params)
    return send(out.ok ? 200 : 400, out)
  }
  if (path !== '/mcp') return false
  if (method === 'GET') return send(405, { ok: false, error: 'MCP Streamable HTTP 使用 POST；此实现为无状态 JSON-RPC' })
  if (method !== 'POST') return false

  const requestId = json.id
  if (requestId === undefined || requestId === null) return send(202, {})
  const rpcMethod = String(json.method || '')
  if (rpcMethod === 'initialize') {
    return send(200, mcpResult(requestId, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'aziya-shell-automation', version: String(SHELL_AUTOMATION_VERSION) },
    }))
  }
  if (rpcMethod === 'ping') return send(200, mcpResult(requestId, {}))
  if (rpcMethod === 'tools/list') {
    return send(200, mcpResult(requestId, {
      tools: SHELL_AUTOMATION_TOOLS.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema })),
    }))
  }
  if (rpcMethod === 'tools/call') {
    const params = (json.params || {}) as { name?: unknown; arguments?: unknown }
    const name = String(params.name || '')
    if (!isShellAutomationCommand(name)) return send(200, mcpError(requestId, -32602, `未知工具：${name}`))
    void invoke(name, params.arguments || {}, String((json.params as { by?: unknown } | undefined)?.by || ''))
      .then((out) => send(200, mcpResult(requestId, {
        content: [{ type: 'text', text: JSON.stringify(out.result ?? out, null, 2) }],
        isError: !out.ok,
      })))
      .catch((error) => send(200, mcpResult(requestId, {
        content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
        isError: true,
      })))
    return true
  }
  return send(200, mcpError(requestId, -32601, `不支持的方法：${rpcMethod}`))
}
