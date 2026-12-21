/**
 * sys-delegate-worker.ts — 受控进程入口（Electron utilityProcess.fork 的 modulePath）
 * 由 sys-build-electron.ts 打包为 dist-electron/delegate-worker.cjs。
 * 只做三件事：接上 MessagePort（Electron parentPort；无则退回 Node IPC 便于本地核验）、
 * 把仓库内置执行器表交给协议核心、通报 ready。真正执行逻辑在 node-delegate-worker-core.ts。
 */
import { NODE_EXECUTORS } from './node-executors.ts'
import { createDelegateWorker } from './node-delegate-worker-core.ts'
import { NODE_DELEGATE_TARGET_TYPE } from './node-delegate.ts'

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
      // 无 Electron parentPort 时退回 Node child_process IPC（仅用于本地核验协议/隔离，不参与画布）
      onMessage: (cb: (message: unknown) => void) => { process.on('message', (message) => cb(message)) },
      postMessage: (message: unknown) => {
        try { process.send?.(message) } catch { /* 父进程已断开 */ }
      },
    }

createDelegateWorker({
  executors: NODE_EXECUTORS as unknown as Record<string, unknown>,
  allowedNodeType: NODE_DELEGATE_TARGET_TYPE,
  port,
})

port.postMessage({ type: 'ready' })
