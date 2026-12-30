// @ts-nocheck
// T5 路由分片（预览面板（PreviewPanel）内容读写与 HTML 预览）：自 src/sys-server.ts 按职责拆出，路由顺序/路径/方法/中间件/响应逐条不变
import { makeRouteSend } from './sys-server-route-shared.ts'

export function handleSysServerPreviewRoutes(ctx) {
  const { method, path, q, json, res, req, send: baseSend, routeState } = ctx
  const send = makeRouteSend(baseSend, routeState)
  const r = (() => {

  // ---------- 预览面板 (PreviewPanel) ----------
  const previewFiles = {
    '/workspace/README.md': { title: 'README.md', language: 'md', type: 'markdown', content: '# 示例文档\n\n这是一段 **Markdown** 预览内容。\n\n- 列表项一\n- 列表项二\n' },
    '/workspace/data.csv': { title: 'data.csv', language: 'csv', type: 'csv', content: 'name,age,city\nAlice,30,BJ\nBob,25,SH\nCarol,28,SZ\n' },
    '/workspace/util.js': { title: 'util.js', language: 'js', type: 'code', content: "export function add(a, b) {\n  return a + b\n}\n" },
  }
  if (method === 'GET' && path === '/api/preview/content') {
    const p = url.searchParams.get('path') || ''
    const f = previewFiles[p] || { title: p.split('/').pop() || 'file', language: '', type: 'file', content: '' }
    return send(res, 200, f)
  }
  if (method === 'PUT' && path === '/api/preview/content') {
    // 保存（内存态，忽略）
    return send(res, 200, { ok: true })
  }
  if (method === 'POST' && path === '/api/preview/html') {
    const html = json && json.html ? String(json.html) : '<p>hello</p>'
    const previewUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(html)
    return send(res, 200, { previewUrl })
  }

  // ---------- 桥接 / 动态 / 自动化面板 (拆至 mock/routes-desk.ts) ----------；---------- 桥接 / 动态 / 自动化面板 (拆至 mock/routes-desk.ts) ----------；于是 routes-desk.ts 删除分支里那句 `deletedProviderIds.add(id)` 是对 undefined 调方法 = 每次点「删除」；都抛异常 → 顶层兜底转 500 → `persistProviders()` 没跑到 → `_deleted` 永不落盘 → 重启被模板表灌回来；`defaultModelsByApi` 随那份手抄演示模型表一起删除（它唯一的消费者就是那条 seed_default_models）；第二轮：`invalidateDiscovery` —— 改了地址/密钥/协议之后，那份 60s 的**发现错误缓存**必须跟着作废；不做的后果是实打实的：把端口从 8080 改对成 8081，一分钟内界面仍在替你旧地址的失败说话；（`拉取模型` 直接回缓存里那句 fetch failed），用户读到的就是「我改了但它没生效」

  })()
  return r !== undefined || routeState.handled
}
