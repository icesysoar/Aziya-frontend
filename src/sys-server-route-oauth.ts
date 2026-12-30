// @ts-nocheck
// T5 路由分片（OAuth 模拟与插件分发）：自 src/sys-server.ts 按职责拆出，路由顺序/路径/方法/中间件/响应逐条不变
import { makeRouteSend } from './sys-server-route-shared.ts'

export function handleSysServerOauthRoutes(ctx) {
  const { method, path, q, json, res, req, handleOauthPluginRoutes, installedPlugins, marketplacePlugins, mcpManager, persistPlugins, readMcpStateForRoutes, send: baseSend, routeState } = ctx
  const send = makeRouteSend(baseSend, routeState)
  const r = (() => {

  // ---------- OAuth 模拟 + 插件 (拆至 mock/routes-settings.ts) ----------
  if (handleOauthPluginRoutes({ method, path, res, send, json, installedPlugins, marketplacePlugins, persistPlugins, mcpState: readMcpStateForRoutes, mcpManager })) return true

  })()
  return r !== undefined || routeState.handled
}
