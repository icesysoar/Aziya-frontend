// wq-blueprint v2 —— 后端入口（contract-2 server 面）
//
// 壳在启动时 import 本文件（loadShellPackageServers：manifest.server === 'server.mjs' 的包），
// executors 装进后端 EXECUTOR_MAP（机器调用面）。模块顶层顺带把**原版 WQ 后端**（mock 域
// 编译子集，server/*.js 1:1 对应原版 src/mock/*.ts）作为环回 sidecar 拉起：
//
//   http://127.0.0.1:8210   挂 /api/wq/* 与 /api/run/wq/*
//
// 为什么必须是环回 sidecar：安装版壳把 /api/wq/* 后端剥离了（167 条真实路由里一条都没有，
// WQ_EXECUTORS = {}、adaptExecutor = () => null），而渲染层 CSP 的 connect-src 实测放行
// http://127.0.0.1:* —— 前端 execute 直接 fetch 本 sidecar，等于把原版「宿主后端」换成
// 「包自带后端」，节点壳零改动。
//
// 端口被占（旧壳实例还在跑）→ 幂等跳过，不自杀也不抢占。
// CORS：渲染层以 file:// 起源 fetch，需 Access-Control-Allow-Origin 全开（无凭据，纯本地）。
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { WQ_EXECUTORS, WQ_NODE_TYPES } from './nodes/index.js'
import { withState } from './shared/adapt.js'
import { readWqState, writeWqState, createEmptyWqState } from './shared/state.js'
import { handleWqViewRoutes } from './server/routes-wq-view.js'
import { handleWqRoutes } from './server/routes-wq.js'
import { handleWqPlatformRoutes } from './server/wq-platform.js'
import { handleWqDbRoutes } from './server/routes-wq-db.js'
import { WQ_BRAIN_TMP_DIR } from './server/runtime-data.js'

const PORT = Number(process.env.WQ_SIDECAR_PORT || 8210)
const HOST = '127.0.0.1'

/** tmp/ 容量上限（字节）：超出即从最旧开始清，直到回到上限内（数据规范 §4，用户拍板 20MB）。 */
const TMP_CAP_BYTES = 20 * 1024 * 1024

function tmpCapSweep() {
  try {
    if (!fs.existsSync(WQ_BRAIN_TMP_DIR)) return
    const entries = []
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) walk(p)
        else {
          try { entries.push({ p, size: fs.statSync(p).size, mtime: fs.statSync(p).mtimeMs }) } catch { /* 已消失 */ }
        }
      }
    }
    walk(WQ_BRAIN_TMP_DIR)
    let total = entries.reduce((a, e) => a + e.size, 0)
    if (total <= TMP_CAP_BYTES) return
    entries.sort((a, b) => a.mtime - b.mtime) // 最旧在前
    const removed = []
    for (const e of entries) {
      if (total <= TMP_CAP_BYTES) break
      try {
        fs.rmSync(e.p, { force: true })
        total -= e.size
        removed.push(path.relative(WQ_BRAIN_TMP_DIR, e.p))
      } catch { /* 单个失败跳过，不中断清理 */ }
    }
    console.log(`[wq-blueprint] tmp 容量清理：超 20MB 上限，删除最旧 ${removed.length} 个文件（剩 ${(total / 1048576).toFixed(2)}MB）`)
  } catch (e) {
    console.error('[wq-blueprint] tmp 容量清理失败（不影响服务）:', e instanceof Error ? e.message : String(e))
  }
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
}

/** 请求统计（诊断轮询风暴；每 15s 汇总一行） */
const REQ_STATS = new Map()
/* check:package-ok:unref-timer */
setInterval(() => {
  if (!REQ_STATS.size) return
  const parts = [...REQ_STATS].map(([p, c]) => `${p}×${c}`)
  console.log(`[wq-blueprint] 请求统计(15s): total ${parts.reduce((a, s) => a + Number(s.split('×')[1]), 0)} | ${parts.join(' ')}`)
  REQ_STATS.clear()
}, 15000).unref()

function send(res, code, obj, raw = false) {
  try {
    res.writeHead(code, {
      'Content-Type': raw ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
      // 禁止浏览器缓存 GET 响应（与原版 server.ts 同口径，防「写入后读回旧值」）
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      Pragma: 'no-cache',
      ...CORS_HEADERS,
    })
    res.end(raw ? obj : JSON.stringify(obj))
  } catch { /* 连接已断 */ }
}

const server = http.createServer((req, res) => {
  const method = (req.method || 'GET').toUpperCase()
  if (method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS)
    res.end()
    return
  }
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`)
  const path = url.pathname
  // 请求统计（诊断轮询风暴用；15s 汇总一行进壳后端日志）
  REQ_STATS.set(path, (REQ_STATS.get(path) || 0) + 1)
  const q = url.searchParams
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('error', () => { try { res.end() } catch { /* 连接已断 */ } })
  req.on('end', () => {
    let json = null
    const body = Buffer.concat(chunks)
    if (body.length) {
      try { json = JSON.parse(body.toString('utf8')) } catch { json = null }
    }
    const ctx = { method, path, q, json, res, send }
    try {
      // 机器调用面（2026-12-04）：原版 routes-wq-run.ts 的单节点端点（不拖图引擎，快照走 Board 的 8201 通道）
      if (method === 'POST' && path === '/api/wq/run-node') {
        const body = json && typeof json === 'object' ? json : {}
        const nodeType = String(body.nodeType || body.type || '')
        const exec = WQ_EXECUTORS[nodeType]
        if (!exec) return send(res, 400, { ok: false, error: `未注册执行器: ${nodeType || '（缺 nodeType/type）'}（可用: ${Object.keys(WQ_EXECUTORS).join(', ')}）` })
        const wv = (body.widgetValues && typeof body.widgetValues === 'object') ? body.widgetValues : {}
        const inputs = (body.inputs && typeof body.inputs === 'object') ? body.inputs : {}
        const logs = []
        Promise.resolve(exec(withState(nodeType, inputs), wv, { log: (m) => logs.push(m) }))
          .then((r) => {
            if (nodeType === 'wq/memory' && r.ok && r.data?.state_patch) writeWqState({ ...readWqState(), ...r.data.state_patch })
            send(res, 200, { ok: r.ok, error: r.error || null, data: r.data || null, logs })
          })
          .catch((e) => send(res, 500, { ok: false, error: String(e?.message || e) }))
        return
      }
      if (method === 'GET' && path === '/api/wq/state') {
        return send(res, 200, { ok: true, state: readWqState() })
      }
      if (method === 'POST' && path === '/api/wq/state/reset') {
        const empty = createEmptyWqState()
        writeWqState(empty)
        return send(res, 200, { ok: true, state: empty })
      }
      if (handleWqViewRoutes(ctx)) return
      if (handleWqRoutes(ctx)) return
      if (handleWqDbRoutes(ctx)) return
      if (handleWqPlatformRoutes(ctx)) return
      // sidecar 自身健康口（前端 execute 探活用；不与 /api/wq/health 撞名）
      if (method === 'GET' && path === '/api/wq-sidecar/health') {
        return send(res, 200, { ok: true, sidecar: 'wq-blueprint', port: PORT })
      }
      return send(res, 404, { ok: false, error: `WQ sidecar 没有这条路由：${method} ${path}` })
    } catch (e) {
      return send(res, 500, { ok: false, error: `WQ sidecar 内部错误：${e instanceof Error ? e.message : String(e)}` })
    }
  })
})

try {
  tmpCapSweep()
  server.listen(PORT, HOST, () => {
    console.log(`[wq-blueprint] WQ sidecar 已起：http://${HOST}:${PORT}（原版 /api/wq/* 面，数据根 ${process.env.AZIYA_PRIVATE_ROOT || '~/.aziya'}）`)
  })
  server.on('error', (e) => {
    if (e && e.code === 'EADDRINUSE') {
      console.log(`[wq-blueprint] 端口 ${PORT} 已被占用 —— WQ sidecar 已在运行（幂等跳过）`)
      return
    }
    console.error('[wq-blueprint] WQ sidecar 启动失败:', e && e.message)
  })
} catch (e) {
  console.error('[wq-blueprint] WQ sidecar listen 异常:', e instanceof Error ? e.message : String(e))
}

/** executors：机器调用面（2026-12-04 装回）。键全在 manifest.types 内（壳契约 §5）；
 *  单节点 REST 端点 /api/wq/run-node 见上方路由 —— Agent/自动化可 HTTP 触发真执行（带凭据）；
 *  画布的人肉闸口原样保留（两条路径共享同一套执行器，一条给人、一条给机器）。 */
export const executors = Object.fromEntries(
  Object.entries(WQ_EXECUTORS).filter(([k]) => WQ_NODE_TYPES.includes(k)),
)
