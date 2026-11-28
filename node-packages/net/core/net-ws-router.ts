/**
 * ws-router.ts — 一个 http server 上多条 WS 路径的**唯一**分派口（）
 * ============================================================================
 * 为什么会需要它（这是一次实测的结果，不是读代码的担心）：
 *   `new WebSocketServer({ server, path })` 那个形状会自己往 server 上挂一个 'upgrade' 监听器，
 *   而且**不看路径就调 `handleUpgrade`**（`node_modules/ws/lib/websocket-server.js:125-131`），
 *   `handleUpgrade` 开头再判 `shouldHandle` —— 不匹配就 `abortHandshake(socket, 400)`（同文件 277-280）。
 *   于是同一个 server 上挂第二个 WSS 时，先挂的那个会替后挂的那个回 400。
 *
 *   实测到的现场：主 `/ws`（`ws-server.ts` 先注册）把 ComfyUI 的进度桥 `/api/comfy/ws`
 *   （`comfy-ws-proxy.ts` 后注册）打死 —— 客户端拿到的就是 400，
 *   所以「按 ComfyUI 那样显示采样进度」这一条从 ③ 落那天起在活实例上就不成立。
 *   当时没被发现是因为那条锁测的是「帧怎么解析」，不是「这条路径连不连得上」。
 *
 * 分工：各 WS 一律 `noServer: true`，由这里挂**一个**监听器按路径分派；
 * 认领不了的路径如实回 404（「没有这条路径」），不回 400（那会谎称「你的握手不合法」）。
 */
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
type UpgradeHandler = (req: IncomingMessage, socket: Duplex, head: Buffer) => void

/** server → (路径 → 处理口)。按 server 分桶，测试里两个 server 互不影响。 */
const routesByServer = new WeakMap<object, Map<string, UpgradeHandler>>()
const wired = new WeakSet<object>()

/** `/a/b?x=1` → `/a/b`；空串与根路径都归一为 `/`（不交空串 —— 空串当键会让下一条注册悄悄失配） */
export function wsPathOf(url: string | undefined | null): string {
  const raw = String(url ?? '')
  const cut = raw.split('?')[0]
  const trimmed = cut.length > 1 ? cut.replace(/\/+$/, '') : cut
  return trimmed || '/'
}

/**
 * 注册一条路径。返回注销函数（热装卸 / 测试收尾用）；只摘自己那一格。
 * 第一次见到某个 server 时装上那唯一的 'upgrade' 监听器。
 */
export function mountWsRoute(server: object, path: string, handle: UpgradeHandler): () => void {
  const key = wsPathOf(path)
  let map = routesByServer.get(server)
  if (!map) {
    map = new Map()
    routesByServer.set(server, map)
  }
  map.set(key, handle)
  if (!wired.has(server)) {
    wired.add(server)
    const srv = server as { on?: (ev: string, cb: (req: IncomingMessage, socket: Duplex, head: Buffer) => void) => void }
    srv.on?.('upgrade', (req, socket, head) => {
      const hit = map!.get(wsPathOf(req.url))
      if (!hit) {
        // 没有任何一条路认领这个升级 —— 说清楚是「没这条路径」，别学 ws 回 400（那是把没服务说成请求非法）
        try { socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n') } catch { console.warn('[ws-router] 升级请求已被断开，连 404 都写不出去') }
        socket.destroy()
        return
      }
      hit(req, socket, head)
    })
  }
  return () => {
    const m = routesByServer.get(server)
    if (m && m.get(key) === handle) m.delete(key)
  }
}

/** 当前这个 server 上注册着哪些路径（给锁与启动日志用；顺序 = 注册序） */
