// @ts-nocheck
// T5 路由分片共用：send 包装返回已处理标记，保持 handle 原有「真值即已响应」分发约定
const ROUTE_HANDLED = Symbol('sys-server-route-handled')
export function makeRouteSend(baseSend, routeState) {
  return (res, code, obj, raw = false) => {
    routeState.handled = true
    baseSend(res, code, obj, raw)
    return ROUTE_HANDLED
  }
}
