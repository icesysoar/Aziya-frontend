// ③：为 ws 提供一个最小环境声明。
// 本仓 mock 后端一直直接 `import { WebSocketServer } from 'ws'`（server.ts / ws-server.ts），
// 但那两个文件是 @ts-nocheck，从未要求 ws 有类型；comfy-ws-proxy.ts 走严格类型化（不能再挂
// nocheck —— R11 预算只许减）。这里补一份**最小** ambient 声明：只声明我用到的两个具名导出为
// any，不复制 ws 的真实类型面（那会造第二份与 @types/ws 漂移的真相源）。
// tsconfig.mock 的 types:["node","vite/client"] 不自动吃 @types/*，故即便日后装 @types/ws 也只会在
// 显式引用时参与，不会与本声明自动并存冲突。
declare module 'ws' {
  export const WebSocketServer: any
  export const WebSocket: any
}
