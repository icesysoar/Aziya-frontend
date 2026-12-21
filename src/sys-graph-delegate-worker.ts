/**
 * sys-graph-delegate-worker.ts — A03 整图执行受控进程入口（Electron utilityProcess.fork 的 modulePath）
 * 由 sys-build-electron.ts 打包为 dist-electron/graph-delegate-worker.cjs。
 * 接上 MessagePort（Electron parentPort；无则退回 Node IPC 便于本地核验），把协议交给
 * graph-delegate-worker-core；真实执行走 runGraphObserved → executeGraph（与浏览器路径同一个引擎）。
 */
import { createGraphDelegateWorker } from './graph-delegate-worker-core.ts'

interface ParentPort {
  on: (event: string, cb: (event: unknown) => void) => void
  postMessage: (message: unknown) => void
}

const parentPort = (process as unknown as { parentPort?: ParentPort }).parentPort

const port = parentPort
  ? {
      onMessage: (cb: (message: unknown) => void) => {
        parentPort.on('message', (event: unknown) => {
          const data = event && typeof event === 'object' && 'data' in (event as Record<string, unknown>)
            ? (event as { data: unknown }).data
            : event
          cb(data)
        })
      },
      postMessage: (message: unknown) => { parentPort.postMessage(message) },
    }
  : {
      // 无 Electron parentPort 时退回 Node child_process IPC（本地核验协议/隔离，不参与画布）
      onMessage: (cb: (message: unknown) => void) => { process.on('message', (message) => cb(message)) },
      postMessage: (message: unknown) => {
        try { process.send?.(message) } catch { /* 父进程已断开 */ }
      },
    }

createGraphDelegateWorker({ port })
port.postMessage({ type: 'ready' })
