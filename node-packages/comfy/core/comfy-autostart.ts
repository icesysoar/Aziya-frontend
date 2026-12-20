/**
 * comfy-autostart.ts — 代理层「自动拉起」分流（纯逻辑 · 依赖可注入 · 可单测；2026-09-25 用户定标「不再手动开 Comfy-Desktop」）。
 * 两种触发（都是「这一扇不门当户对」）：① 上游不可达（502 comfy_unreachable）且回环 → 拉起后重试；② 上游应答但不是 ComfyUI（8190 被 llama-server 占着时 404）→ 同样拉起 + 按记录重新解析上游再重试。
 * 非回环（COMFY_UPSTREAM 指远端）原样返回，绝不误起本机进程。拉起失败按端点分流：/prompt → 502 + 启动失败人话；其余（轮询/查询）→ 503 comfy_starting + retryAfterMs。
 * 前端 Board 与引擎 executor 零改动获得该能力；throttleMs 由调用方给（30s 节流在 comfy-runtime.startComfy 内实现）。
 */
import { forwardComfyProxy, resolveComfyUpstream } from './comfy-proxy.ts'
import type { ProxyRequest, ProxyResponse } from './comfy-proxy.ts'
import { isLoopbackUpstream, startComfy } from './comfy-runtime.ts'
import type { ComfyRuntimeSettings, ComfyStartResult } from './comfy-runtime.ts'
export interface ComfyAutostartDeps {
  forward?: (upstream: string, req: ProxyRequest) => Promise<ProxyResponse>
  start?: (opts: { settings: ComfyRuntimeSettings; throttleMs?: number }) => Promise<ComfyStartResult>
  isLoopback?: (upstream: string) => boolean
  /** 这一扇是不是真 ComfyUI（缺省 looksLikeComfy：/system_stats 回 system 键才算） */
  looksLike?: (upstream: string) => Promise<boolean>
  /** 拉起成功后重新定上游（缺省 resolveComfyUpstream：换过口的新实例靠记录被找到） */
  reResolve?: (settings: ComfyRuntimeSettings) => Promise<string>
}

function jsonResponse(status: number, payload: unknown): ProxyResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: Buffer.from(JSON.stringify(payload)),
  }
}

/** llama-server 那份 404 的指纹（ComfyUI 的 4xx 不是这个形状；探身份那一步还会再验一遍） */
const LLAMA_404_MARK = '"404_not_found"'

export async function proxyWithAutostart(
  upstream: string,
  req: ProxyRequest,
  settings: ComfyRuntimeSettings = {},
  deps: ComfyAutostartDeps = {},
  throttleMs = 30_000,
): Promise<ProxyResponse> {
  const forward = deps.forward || forwardComfyProxy
  const start = deps.start || ((o: { settings: ComfyRuntimeSettings; throttleMs?: number }) => startComfy(o))
  const isLoopback = deps.isLoopback || isLoopbackUpstream
  const looksLike = deps.looksLike || (async (u: string) => {
    const { looksLikeComfy } = await import('./comfy-proxy.ts')
    return looksLikeComfy(u)
  })
  const reResolve = deps.reResolve || (async (s: ComfyRuntimeSettings) =>
    (await resolveComfyUpstream({ configured: s.upstream })).base)

  const out = await forward(upstream, req)
  const unreachable = out.status === 502 && out.body.toString('utf-8').includes('comfy_unreachable')
  // 打错门：这一扇应答了，但它不是 ComfyUI（缺省口被 llama-server 占着的实况）。 ComfyUI 自己的
  // 4xx 不长这样，且这里还要求「身份探测也说不像」—— 双保险，绝不因为真 ComfyUI 的一次 404 就去拉第二个。
  const wrongDoor =
    out.status >= 400 &&
    out.body.toString('utf-8').includes(LLAMA_404_MARK) &&
    !(await looksLike(upstream))
  if ((!unreachable && !wrongDoor) || !isLoopback(upstream)) return out

  const started = await start({ settings, throttleMs })
  if (started.ok) {
    // 拉起后**重新解析**：新实例可能换了口（缺省被占时自动往下找），不能拿着旧地址重试
    const next = await reResolve(settings).catch(() => upstream)
    return forward(next || upstream, req)
  }

  if (req.subPathQuery.startsWith('/prompt')) {
    return jsonResponse(502, { ok: false, error: 'comfy_unreachable', message: started.message })
  }
  return jsonResponse(503, { ok: false, error: 'comfy_starting', retryAfterMs: 2000, message: started.message })
}
