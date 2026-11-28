'use strict'
/**
 * backend-health-shared.ts — 后端「在不在 / 是不是本应用」那两个判据
 * ============================================================================
 * 为什么从 launcher-core.ts 里拆出来（2026-10-30）：`launcher-core.ts` 是**给 esbuild
 * 打包用的**模块（它用 `__dirname` 定位项目根 ⇒ 只能在 CJS 产物里跑），
 * 而开发态那条编排脚本 `src/scripts/dev-shell.ts` 是**原生 ESM**（Node 原生擦类型直跑 `.ts`）
 * ⇒ ESM 作用域里没有 `__dirname` ⇒ 直接 import launcher-core 会当场炸
 * （实测：`ReferenceError: __dirname is not defined in ES module scope`）。
 *
 * 这一格拆出来之后：**判据仍只有一份**（本文件），两个消费方各自 import 它：
 *   · 主进程 `src/electron/main/main.ts`（开机预检 + 身份核对 + 热重启后核对）
 *   · 开发态编排 `src/scripts/dev-shell.ts`（起 Electron 之前先探端口上有没有别人）
 *
 * ⚠ 本文件**不许**碰 `__dirname` / `electron` —— 它的存在意义就是「哪一侧都能 import」。
 * ============================================================================
 */
import http from 'node:http'
/** 探回来的一次读数（`/api/health` 的公开探针） */
export interface BackendHealth {
  app: string
  pid: number
}

/**
 * 探一次后端的**公开探针** `/api/health`，拿回它自报的 pid（探不到 ⇒ null）。
 *
 * ⚠ 为什么不用 `/api/sessions/new` 那种业务端点判「后端起来了」：它要鉴权，
 *   而 `waitForServer` 只看「有没有 HTTP 响应」⇒ 401 也算通 ⇒ **端口上任何在回 HTTP 的
 *   东西都能骗过它**（aziya 壳那侧 2026-10-29 实测：本机端口上是另一个 AI IDE 的 agent 起的后端，
 *   壳拉起的那个秒退后照样「探活成功」⇒ 连上别人的后端 ⇒ 读写别人的数据根）。
 *   `/api/health` 是**公开**探针（launcher 用它认端口），且响应里带 `pid` ⇒ 能验身份。
 */
export function probeBackendHealth(httpBase: string): Promise<BackendHealth | null> {
  return new Promise((resolve) => {
    let done = false
    const finish = (v: BackendHealth | null): void => {
      if (done) return
      done = true
      resolve(v)
    }
    try {
      const url = new URL(`${httpBase.replace(/\/+$/, '')}/api/health`)
      const req = http.get(url, (res) => {
        let body = ''
        res.setEncoding('utf-8')
        res.on('data', (c: string) => { body += c })
        res.on('end', () => {
          try {
            const j = JSON.parse(body) as { app?: unknown; pid?: unknown }
            finish(typeof j.app === 'string' && typeof j.pid === 'number' ? { app: j.app, pid: j.pid } : null)
          } catch {
            finish(null)
          }
        })
      })
      req.on('error', () => finish(null))
      req.setTimeout(3000, () => { req.destroy(); finish(null) })
    } catch {
      finish(null)
    }
  })
}

/** 判据：端口上那个后端是不是本次拉起的这一个（纯函数，好测）。 */
export function backendIdentityVerdict(
  health: BackendHealth | null,
  ownPid: number | undefined,
): { ok: boolean; kind: 'ok' | 'other-instance' | 'no-identity'; msg: string } {
  if (!health) {
    return { ok: false, kind: 'no-identity', msg: '探不到本应用的 /api/health ⇒ 端口上那个不是本应用的后端（可能是别的程序占着端口）' }
  }
  if (ownPid !== undefined && health.pid === ownPid) {
    return { ok: true, kind: 'ok', msg: `端口上的后端就是本次拉起的那个（pid ${ownPid}）` }
  }
  return {
    ok: false,
    kind: 'other-instance',
    msg: `端口上跑着另一个 Aziya 后端（pid ${health.pid}），不是本次拉起的那个（pid ${ownPid ?? '未知'}）`,
  }
}
