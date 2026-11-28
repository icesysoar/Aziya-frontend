/**
 * comfy-ws-proxy.ts — ComfyUI WebSocket 进度桥（③）：实时采样进度只走 /ws?clientId=，而 renderer 禁直连 :8188（CORS + 端口暴露面），HTTP 代理承载不了长连接。
 * 做法：renderer 连本后端 /api/comfy/ws?clientId=…，后端以同一 clientId 连上游 /ws，把上游帧**原样**下行转发（progress/executing/execution_success…）。
 * 分工：上游基址 = comfyUpstreamBase()（同 HTTP 代理一份真相）；鉴权 = tokenValid（?token=，platform-22 同口径）；只桥接不解析（进度语义归前端适配器，不把协议细节焊进 mock 层）。
 * 失败面：上游连不上/中途断 ⇒ 关闭该 renderer 连接并尽力通知，绝不静默留僵尸（前端 onclose 后降级为无实时进度，完成判定仍走 /history）。
 * 严格类型不挂 @ts-nocheck（R11 预算只许减），ws 声明见 ws.d.ts；每个 catch 都出声，不写空 catch（R16 ⑧）。
 */
import { WebSocketServer, WebSocket } from 'ws'
import { comfyUpstreamBase } from './comfy-proxy.ts'
import { mountWsRoute } from '../../net/core/net-ws-router.ts'
/** http(s) 上游基址 → ws(s) 地址（仅换协议头，端口/主机不动）。 */
export function httpToWsBase(httpBase: string): string {
  return httpBase.replace(/^http/i, 'ws')
}

/** 尽力关一条 ws 连接：CONNECTING(0)/OPEN(1) 才关，已 CLOSING/CLOSED 不动（不靠 catch 兜状态）。 */
function closeAll(sock: { close: () => void; readyState: number } | null | undefined): void {
  if (sock && (sock.readyState === 0 || sock.readyState === 1)) {
    try { sock.close() } catch (e) { console.warn('[mock] ComfyUI WS 关闭连接异常（忽略）:', e) }
  }
}

export interface ComfyWsBridgeDeps {
  server: import('node:http').Server
  tokenValid: (token: string | null | undefined) => boolean
  /** 注入便于单测覆盖上游基址（缺省读 comfyUpstreamBase()） */
  upstreamBase?: string
}

// ws 事件回调形参（ws 是最小 any 声明，这里给具名标注满足 noImplicitAny；运行时由 ws 提供）。
type WsMsg = (data: unknown, isBinary: boolean) => void

/**
 * 挂一条 ComfyUI WS 进度桥到共享 http server（路径 /api/comfy/ws）。
 * 返回 { wss, dispose }：dispose 关所有在途连接 + 关 wss。当前 server 随进程退出即散，
 * 无人调 dispose，导出仅为可测试性与未来热重载留口。
 */
export function createComfyWsBridge(deps: ComfyWsBridgeDeps) {
  const { server, tokenValid } = deps
  const wsBase = httpToWsBase(deps.upstreamBase || comfyUpstreamBase())

  // : 同主 WS —— 走 `ws-router` 按路径分派（`{server, path}` 那种挂法在共享 server 上
  // 会被先挂的 WSS 用 400 打死，这条桥因此从来没通过；见 ws-router.ts 头注与 `ws-multi-route` 那把锁）
  const wss = new WebSocketServer({
    noServer: true,
    verifyClient: (info: { req: { url?: string } }, cb: (ok: boolean, code?: number, msg?: string) => void) => {
      try {
        const u = new URL(info.req.url || '', 'http://localhost')
        const t = u.searchParams.get('token')
        if (tokenValid(t)) return cb(true)
        cb(false, 401, 'Unauthorized')
      } catch (e) {
        console.warn('[mock] ComfyUI WS 桥鉴权解析失败:', e)
        cb(false, 401, 'Unauthorized')
      }
    },
  })
  // 与主 WS 服务同处理：端口占用（EADDRINUSE）交 server 层自愈，不在这里崩进程；其它错误出声。
  mountWsRoute(server, '/api/comfy/ws', (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (client: any) => { wss.emit('connection', client, req) })
  })

  wss.on('error', (err: { code?: string; message?: string }) => {
    if (err && err.code === 'EADDRINUSE') return
    console.error('[mock] ComfyUI WS 桥错误:', err && err.message ? err.message : String(err))
  })

  const live = new Set<{ client: { close: () => void; readyState: number }; upstream: { close: () => void; readyState: number } }>()

  wss.on('connection', (client: any, req: { url?: string }) => {
    // clientId 从 renderer 的 query 带来；缺省给空串（ComfyUI 无 client_id 也服务，只是进度不分片）。
    let clientId = ''
    try {
      clientId = new URL(req.url || '', 'http://localhost').searchParams.get('clientId') || ''
    } catch (e) {
      console.warn('[mock] ComfyUI WS 桥 client_id 解析失败，按无 client_id 连上游:', e)
    }

    const upstreamUrl = `${wsBase}/ws` + (clientId ? `?clientId=${encodeURIComponent(clientId)}` : '')
    let upstream: any
    try {
      upstream = new WebSocket(upstreamUrl)
    } catch (e) {
      // 上游地址非法等构造即抛：如实关掉 renderer 侧连接（它的 onclose 会降级到无进度模式）
      console.warn('[mock] ComfyUI WS 桥上游构造失败:', upstreamUrl, e)
      if (client && client.readyState === WebSocket.OPEN) client.close()
      return
    }
    const pair = { client, upstream }
    live.add(pair)

    const teardown = () => {
      live.delete(pair)
      closeAll(client)
      closeAll(upstream)
    }

    upstream.on('open', () => {
      // 上游开了但 renderer 侧已断（半开）→ 立刻拆，不留一条对上游的空连接
      if (!client || client.readyState !== WebSocket.OPEN) teardown()
    })
    upstream.on('message', ((data: unknown, isBinary: boolean) => {
      if (client && client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary })
    }) as WsMsg)
    upstream.on('error', (err: { message?: string }) => {
      console.warn('[mock] ComfyUI WS 上游错误:', err && err.message ? err.message : String(err))
      teardown()
    })
    upstream.on('close', teardown)

    // renderer → 上游：ComfyUI 的 /ws 客户端一般只下行接收，上行可忽略；但保留透传不假设。
    client.on('message', ((data: unknown, isBinary: boolean) => {
      if (upstream && upstream.readyState === WebSocket.OPEN) upstream.send(data, { binary: isBinary })
    }) as WsMsg)
    client.on('close', teardown)
    client.on('error', (err: { message?: string }) => {
      console.warn('[mock] ComfyUI WS renderer 侧错误:', err && err.message ? err.message : String(err))
      teardown()
    })
  })

  return {
    wss,
    dispose() {
      for (const { client, upstream } of live) {
        closeAll(client)
        closeAll(upstream)
      }
      live.clear()
      wss.close()
    },
  }
}
