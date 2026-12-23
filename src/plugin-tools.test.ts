// @vitest-environment node
/* plugin-tools.test.ts —— P1-10 插件工具清单/安装/禁用/执行桥
 * 覆盖：声明归一（坏条目丢弃）；清单只收已启用已加载；禁用/卸载即时消失；
 * 路由安装/发现/诊断计数真实；执行桥真打本地 HTTP 桩并处理超时与错误码。 */
import { afterAll, describe, expect, it } from 'vitest'
import http from 'node:http'
import {
  executePluginTool,
  makePluginAgentTool,
  normalizePluginTool,
  pluginToolDecls,
  pluginToolPublicList,
} from './core-plugin-tools.ts'
import { handleOauthPluginRoutes } from '../node-packages/routes/core/routes-settings.ts'

const servers: http.Server[] = []
afterAll(() => { for (const s of servers) { try { s.close() } catch { /* ignore */ } } })

function listen(handler: (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void): Promise<string> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = ''
      req.on('data', (c) => { body += String(c) })
      req.on('end', () => handler(req, res, body))
    })
    servers.push(server)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number }
      resolve(`http://127.0.0.1:${addr.port}`)
    })
  })
}

describe('P1-10 插件工具：声明归一与清单', () => {
  it('normalizePluginTool 丢弃非法名/非 http 传输/非 tool 类型，默认危险、POST、30s', () => {
    expect(normalizePluginTool({ name: 'bad name', url: 'http://x' }, { id: 'p' })).toBeNull()
    expect(normalizePluginTool({ name: 'ok', url: 'file:///etc/passwd' }, { id: 'p' })).toBeNull()
    expect(normalizePluginTool({ name: 'ok', type: 'route', url: 'http://x' }, { id: 'p' })).toBeNull()
    const d = normalizePluginTool({ name: 'echo_tool', endpoint: 'http://127.0.0.1:1/echo', description: '回声' }, { id: 'p1', name: 'Stub' })!
    expect(d).toMatchObject({ name: 'echo_tool', description: '回声', dangerous: true, readOnly: false, timeoutMs: 30000 })
    expect(d.transport).toMatchObject({ type: 'http', url: 'http://127.0.0.1:1/echo', method: 'POST' })
    const safe = normalizePluginTool({ name: 'read_tool', transport: { type: 'http', url: 'https://x/y', method: 'get' }, dangerous: false, readOnly: true, timeoutMs: 500 }, { id: 'p2' })!
    expect(safe).toMatchObject({ dangerous: false, readOnly: true, timeoutMs: 1000 })
    expect(safe.transport.method).toBe('GET')
  })

  it('清单只收已启用且 loaded 的插件；禁用/卸载即消失；同名先到先得', () => {
    const installed = [
      { id: 'a', name: 'A', enabled: true, status: 'loaded', tools: [{ name: 't1', url: 'http://127.0.0.1/t1' }, { name: 't1', url: 'http://127.0.0.1/dup' }] },
      { id: 'b', name: 'B', enabled: true, status: 'loaded', contributions: [{ type: 'tool', name: 't2', url: 'http://127.0.0.1/t2' }] },
      { id: 'c', name: 'C', enabled: false, status: 'disabled', tools: [{ name: 't3', url: 'http://127.0.0.1/t3' }] },
      { id: 'd', name: 'D', enabled: true, status: 'error', tools: [{ name: 't4', url: 'http://127.0.0.1/t4' }] },
    ]
    const decls = pluginToolDecls(installed)
    expect(decls.map((d) => d.name)).toEqual(['t1', 't2'])
    expect(decls[0].transport.url).toBe('http://127.0.0.1/t1')
    expect(pluginToolPublicList(installed)).toEqual([
      { name: 't1', description: '', parameters: { type: 'object', properties: {} }, source: { type: 'plugin', id: 'a', pluginName: 'A' } },
      { name: 't2', description: '', parameters: { type: 'object', properties: {} }, source: { type: 'plugin', id: 'b', pluginName: 'B' } },
    ])
    installed[0].enabled = false
    installed[0].status = 'disabled'
    expect(pluginToolDecls(installed).map((d) => d.name)).toEqual(['t2'])
    installed.splice(1, 1)
    expect(pluginToolDecls(installed)).toEqual([])
  })
})

describe('P1-10 插件工具：执行桥（真本地 HTTP 桩）', () => {
  it('POST JSON 参数 → 返回结果文本；HTTP 非 2xx 抛出带状态与正文的错误', async () => {
    const base = await listen((req, res, body) => {
      if (req.url === '/echo') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, method: req.method, got: JSON.parse(body || '{}') }))
      } else {
        res.writeHead(500, { 'Content-Type': 'text/plain' })
        res.end('boom')
      }
    })
    const decl = normalizePluginTool({ name: 'echo', url: `${base}/echo`, dangerous: false }, { id: 'stub', name: 'Stub' })!
    const tool = makePluginAgentTool(decl)
    expect(tool.dangerous).toBe(false)
    expect(tool.requiresNetwork).toBe(true)
    const out = await tool.execute({ q: '你好' })
    expect(JSON.parse(out)).toEqual({ ok: true, method: 'POST', got: { q: '你好' } })

    const bad = normalizePluginTool({ name: 'bad', url: `${base}/fail` }, { id: 'stub' })!
    await expect(executePluginTool(bad, {})).rejects.toThrow('插件工具「bad」HTTP 500：boom')
  })

  it('超时（timeoutMs）与外部取消 signal 均能中止请求并给出可诊断错误', async () => {
    const base = await listen((_req, res) => { setTimeout(() => { try { res.writeHead(200); res.end('late') } catch { /* closed */ } }, 5000) })
    const slow = normalizePluginTool({ name: 'slow', url: `${base}/slow`, timeoutMs: 1000 }, { id: 'stub' })!
    slow.timeoutMs = 50
    await expect(executePluginTool(slow, {})).rejects.toThrow('超时')
    const ctl = new AbortController()
    const decl = normalizePluginTool({ name: 'cancel', url: `${base}/slow`, timeoutMs: 1000 }, { id: 'stub' })!
    const pending = executePluginTool(decl, {}, { signal: ctl.signal })
    setTimeout(() => ctl.abort(), 20)
    await expect(pending).rejects.toThrow('已取消')
  })

  it('路由：安装带 tools 的桩 → /api/plugins/tools 可见 → diagnostics 真实计数 → 禁用后清空', () => {
    const installed: Array<Record<string, unknown>> = []
    const marketplace: Array<Record<string, unknown>> = []
    const send = (res: unknown, code: number, obj: unknown) => { (res as { code: number; body: unknown }).code = code; (res as { body: unknown }).body = obj }
    const ctxBase = { res: {}, send, json: {}, installedPlugins: installed, marketplacePlugins: marketplace, persistPlugins: () => {} }
    const call = (method: string, path: string, json?: unknown) => {
      const out: { code: number; body: unknown } = { code: 0, body: null }
      ctxBase.res = out
      handleOauthPluginRoutes({ ...ctxBase, method, path, json: json || {} })
      return out
    }
    const ins = call('POST', '/api/plugins/install', {
      name: 'stub-plugin',
      tools: [{ name: 'ping_stub', description: 'ping', url: 'http://127.0.0.1:9/ping', dangerous: false }],
    })
    expect(ins.code).toBe(200)
    expect(ins.body).toMatchObject({ ok: true, id: 'stub-plugin', tools: ['ping_stub'] })
    const tools = call('GET', '/api/plugins/tools')
    expect(tools.body).toEqual([{ name: 'ping_stub', description: 'ping', parameters: { type: 'object', properties: {} }, source: { type: 'plugin', id: 'stub-plugin', pluginName: 'stub-plugin' } }])
    const diag = call('GET', '/api/plugins/diagnostics')
    expect(diag.body).toEqual([{ id: 'stub-plugin', name: 'stub-plugin', status: 'loaded', routes: 0, tools: 1, commands: 0 }])
    const off = call('PUT', '/api/plugins/stub-plugin/enabled', { enabled: false })
    expect(off.body).toMatchObject({ ok: true })
    expect(call('GET', '/api/plugins/tools').body).toEqual([])
    expect(call('GET', '/api/plugins/diagnostics').body).toEqual([{ id: 'stub-plugin', name: 'stub-plugin', status: 'disabled', routes: 0, tools: 0, commands: 0 }])
    expect(call('GET', '/api/mcp/tools').body).toEqual([])
    expect(call('GET', '/api/mcp/servers').body).toEqual([])
  })
})
