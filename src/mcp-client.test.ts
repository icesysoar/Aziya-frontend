import { describe, it, expect, afterAll } from 'vitest'
import path from 'node:path'
import { createMcpManager } from './core-mcp-manager.ts'
import { parseMcpConfig, listMcpServerEntries } from './core-mcp-client.ts'

const SERVER_SCRIPT = [
  "const readline = require('readline');",
  "const rl = readline.createInterface({ input: process.stdin });",
  "const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');",
  "rl.on('line', (line) => {",
  "  let m; try { m = JSON.parse(line) } catch { return }",
  "  if (m.id === undefined) return;",
  "  if (m.method === 'initialize') { send({ jsonrpc:'2.0', id:m.id, result:{ protocolVersion:'2024-11-05', capabilities:{ tools:{} }, serverInfo:{ name:'mock-mcp', version:'0.1.0' } } }); return }",
  "  if (m.method === 'tools/list') { send({ jsonrpc:'2.0', id:m.id, result:{ tools:[",
  "    { name:'echo', description:'回显文本', inputSchema:{ type:'object', properties:{ text:{ type:'string' } }, required:['text'] }, annotations:{ readOnlyHint:true } },",
  "    { name:'fail', description:'总是失败', inputSchema:{ type:'object', properties:{} } },",
  "    { name:'slow', description:'慢工具', inputSchema:{ type:'object', properties:{} } }",
  "  ] } }); return }",
  "  if (m.method === 'tools/call') {",
  "    const a = (m.params && m.params.arguments) || {};",
  "    if (m.params.name === 'echo') { send({ jsonrpc:'2.0', id:m.id, result:{ content:[{ type:'text', text:'ECHO:' + String(a.text || '') }] } }); return }",
  "    if (m.params.name === 'fail') { send({ jsonrpc:'2.0', id:m.id, result:{ isError:true, content:[{ type:'text', text:'工具自报失败' }] } }); return }",
  "    if (m.params.name === 'slow') { setTimeout(() => { try { send({ jsonrpc:'2.0', id:m.id, result:{ content:[{ type:'text', text:'slow-done' }] } }) } catch {} }, 5000); return }",
  "    send({ jsonrpc:'2.0', id:m.id, error:{ code:-32601, message:'unknown tool' } }); return",
  "  }",
  "  send({ jsonrpc:'2.0', id:m.id, error:{ code:-32601, message:'method not found' } });",
  "});",
].join('\n')

const enc = Buffer.from(SERVER_SCRIPT, 'utf8').toString('base64')
const nodeArgs = ['-e', `eval(Buffer.from(${JSON.stringify(enc)},'base64').toString('utf8'))`]

const managers: Array<ReturnType<typeof createMcpManager>> = []
function mk(readConfig: () => unknown) {
  const m = createMcpManager({ readConfig })
  managers.push(m)
  return m
}

afterAll(() => {
  for (const m of managers) { try { m.closeAll() } catch (_) { /* ignore */ } }
})

describe('P1-10 MCP stdio 客户端/连接池', () => {
  it('parseMcpConfig/listMcpServerEntries 解析数组与 mcpServers 对象，丢弃无 command 条目', () => {
    const p1 = parseMcpConfig({ enabled: true, servers: [
      { id: 'a', name: 'A', command: 'node', args: ['x.js'], env: { FOO: '1' } },
      { id: 'off', command: 'node', enabled: false },
      { id: 'no-cmd', url: 'http://127.0.0.1:1' },
    ] })
    expect(p1.enabled).toBe(true)
    expect(p1.servers.map((s) => s.id)).toEqual(['a'])
    expect(p1.servers[0].env).toEqual({ FOO: '1' })
    const all = listMcpServerEntries({ enabled: true, servers: [{ id: 'a', command: 'node' }, { id: 'off', command: 'node', enabled: false }] })
    expect(all.entries.map((e) => [e.id, e.enabled])).toEqual([['a', true], ['off', false]])
    const p2 = parseMcpConfig({ mcpServers: { z: { command: 'node', args: ['z.js'] } } })
    expect(p2.servers[0].id).toBe('z')
  })

  it('连接 → tools/list → tools/call（成功/错误/取消）', async () => {
    const m = mk(() => ({ enabled: true, servers: [{ id: 'mock', name: 'Mock', command: process.execPath, args: nodeArgs }] }))
    const st = await m.ensureConnected()
    expect(st.servers[0]).toMatchObject({ id: 'mock', status: 'connected', protocolVersion: '2024-11-05' })
    expect(st.servers[0].tools).toEqual(['echo', 'fail', 'slow'])
    const decls = m.getToolDecls()
    const echo = decls.find((d) => d.rawName === 'echo')
    expect(echo).toMatchObject({ name: 'mcp__mock__echo', readOnly: true, dangerous: false })
    const fail = decls.find((d) => d.rawName === 'fail')
    expect(fail).toMatchObject({ readOnly: false, dangerous: true })
    expect(m.getPublicTools().map((t) => t.qualifiedName)).toContain('mcp__mock__echo')
    await expect(m.executeTool('mcp__mock__echo', { text: 'hi' })).resolves.toBe('ECHO:hi')
    await expect(m.executeTool('mcp__mock__fail', {})).rejects.toThrow('工具自报失败')
    const ctl = new AbortController()
    setTimeout(() => ctl.abort(), 80)
    await expect(m.executeTool('mcp__mock__slow', {}, { signal: ctl.signal })).rejects.toThrow(/取消|已取消/)
  }, 20_000)

  it('禁用/缺失 command 如实标 disabled/unsupported，不伪造在线', async () => {
    const m = mk(() => ({ enabled: true, servers: [
      { id: 'off', name: 'Off', command: 'node', enabled: false },
      { id: 'http', name: 'Http', url: 'http://127.0.0.1:9999' },
    ] }))
    const st = await m.ensureConnected()
    expect(st.servers.find((s) => s.id === 'off')).toMatchObject({ status: 'disabled', enabled: false, tools: [] })
    expect(st.servers.find((s) => s.id === 'http')).toMatchObject({ status: 'unsupported', tools: [] })
    expect(m.getToolDecls()).toEqual([])
  })

  it('启动失败（命令不存在）状态为 error 且带错误原因', async () => {
    const m = mk(() => ({ enabled: true, servers: [{ id: 'bad', name: 'Bad', command: path.join(process.cwd(), '__no_such_mcp_cmd__.exe') }] }))
    const st = await m.ensureConnected()
    expect(st.servers[0].status).toBe('error')
    expect(String(st.servers[0].error || '')).not.toBe('')
    expect(m.getToolDecls()).toEqual([])
  }, 15_000)

  it('配置变化会关闭旧连接并按新配置重连', async () => {
    let cmd: unknown = { enabled: true, servers: [{ id: 'mock', name: 'Mock', command: process.execPath, args: nodeArgs }] }
    const m = mk(() => cmd)
    const st1 = await m.ensureConnected()
    expect(st1.servers[0].status).toBe('connected')
    cmd = { enabled: true, servers: [] }
    const st2 = await m.ensureConnected()
    expect(st2.servers).toEqual([])
    expect(m.getToolDecls()).toEqual([])
  }, 20_000)
})
