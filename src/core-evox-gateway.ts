/**
 * core-evox-gateway.ts —— 原版受管内核网关发现（shell-only，r26）
 * 一手证据：`evox.exe --evox-cli gateway start` 启动后写
 * `~/.evox/agent/gateway.endpoint.json`（http_base/ws_url/pid/version/token_file）
 * 与 `gateway.token`；`/api/health` 免鉴权，`/api/config`、`/api/models`、
 * `/api/sessions/rows`、`/api/evolution/*` 需 Bearer 令牌。
 * 凭据仅壳读取、绝不进入包可见返回值；只放行 loopback 或显式信任主机。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export interface DiscoveredGateway {
  origin: string
  wsUrl: string | null
  pid: number | null
  version: string | null
  token: string | null
  tokenFile: string | null
}

export function isLoopback(host: string): boolean {
  return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)
}

export function gatewayEndpointFile(): string {
  return process.env.EVOX_GATEWAY_ENDPOINT_FILE
    ? path.resolve(process.env.EVOX_GATEWAY_ENDPOINT_FILE)
    : path.join(os.homedir(), '.evox', 'agent', 'gateway.endpoint.json')
}

function originOf(raw: string): string | null {
  try {
    const u = new URL(String(raw || '').trim())
    if (!['http:', 'https:'].includes(u.protocol)) return null
    const trusted = String(process.env.EVOX_KERNEL_TRUST_HOSTS || '')
      .split(',').map((s) => s.trim()).filter(Boolean)
    if (!isLoopback(u.hostname) && !trusted.includes(u.hostname)) return null
    return u.origin
  } catch { return null }
}

export function discoverGateway(): DiscoveredGateway | null {
  const override = originOf(process.env.EVOX_KERNEL_ENDPOINT || '')
  const envToken = String(process.env.EVOX_KERNEL_TOKEN || '').trim() || null
  const file = gatewayEndpointFile()
  let discovered: DiscoveredGateway | null = null
  try {
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
      const origin = originOf(String(data.http_base || ''))
      const tokenFile = String(data.token_file || '').trim()
      let token: string | null = null
      if (tokenFile) {
        const resolved = path.isAbsolute(tokenFile) ? tokenFile : path.resolve(path.dirname(file), tokenFile)
        try {
          if (fs.existsSync(resolved)) {
            const t = fs.readFileSync(resolved, 'utf8').trim()
            if (t) token = t
          }
        } catch { /* 令牌文件不可读时如实无凭据 */ }
      }
      if (origin) discovered = {
        origin,
        wsUrl: typeof data.ws_url === 'string' ? data.ws_url : null,
        pid: typeof data.pid === 'number' ? data.pid : null,
        version: typeof data.version === 'string' ? data.version : null,
        token: token || envToken,
        tokenFile,
      }
    }
  } catch { /* 端点文件损坏时回落环境配置 */ }

  if (override) {
    return {
      origin: override,
      wsUrl: discovered?.wsUrl || null,
      pid: discovered?.pid || null,
      version: discovered?.version || null,
      token: envToken || discovered?.token || null,
      tokenFile: discovered?.tokenFile || null,
    }
  }
  return discovered
}
