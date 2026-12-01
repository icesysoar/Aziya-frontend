/**
 * shims-modules.d.ts — 模块声明补充
 * ============================================================================
 * platform-09 清理：原为 .js 模块 (node-editor / workflow-engine) 补类型的 8 个
 * 通配声明 (node-registry.js / port-types.js / workflow-storage.js / serializer.js /
 * converter.js / blueprint-manager.js / widgets.js / useNodeResize.js) 已随
 * JS→TS 迁移失效 —— 真实 .ts 模块优先解析，通配声明永不命中，删除。
 * 保留：.vue 兜底声明 + 两个 .ts 模块的手写类型面（page-renderer / execution-engine，
 * 供类型化消费方引用稳定形状）。
 * ============================================================================
 */

// .vue 文件声明 (vue-tsc 原生支持, 此处仅为兜底)
declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, any>
  export default component
}

declare module '*/execution-engine.ts' {
  export function executeGraph(
    nodes: any[],
    edges: any[],
    options?: {
      cookCache?: any
      cache?: boolean
      cacheNamespace?: string
      onLog?: (msg: string) => void
      onNodeDone?: (nodeId: string, nodeType: string, outputs?: Record<string, unknown>, err?: unknown) => void
    }
  ): Promise<{
    results: Map<string, Record<string, unknown>>
    logs: string[]
    errors: Array<{ nodeId: string; nodeType: string; error: string }>
    order: string[]
    duration: number
  }>
  // 返回的是 { order, cycle } 而不是 string[]：从前的声明写成 string[] 与实现不符（类型谎言），
  // 修对 —— 顺带让 serializer 改为 re-export 之后，调试面拿到的形状一致。
  export function topologicalSort(nodes: any[], edges: any[]): { order: string[]; cycle: string[] }
  export function parsePortName(handleId: string | undefined | null): string
}

declare module '*/node-executors.ts' {
  export function setNodeExecutor(
    type: string,
    fn?: (inputs: any, wv: any, ctx: any) => Record<string, unknown>
  ): void
  export const NODE_EXECUTORS: Record<string, (inputs: Record<string, unknown>, wv: Record<string, unknown>, ctx: any) => Record<string, unknown>>
}

declare module '*/engine-network.ts' {
  export function engineAuthHeaders(): Record<string, string>
  export function fetchWithTimeout(
    url: string,
    options?: RequestInit,
    timeoutMs?: number,
    externalSignal?: AbortSignal | null
  ): Promise<Response>
  export function abortOnError(
    errors: Array<{ nodeId: string; nodeType?: string; error: string }>,
    throwOnError?: boolean
  ): void
  export function streamLlm(
    params: Record<string, unknown>,
    hooks?: Record<string, unknown>,
    backendUrl?: string
  ): Promise<string>
  export function streamAgentLlm(
    params: Record<string, unknown>,
    hooks?: Record<string, unknown>,
    backendUrl?: string
  ): Promise<{ content: string; reasoning_content?: string; tool_calls?: unknown[]; usage?: Record<string, unknown> }>
}

declare module '*/page-renderer.ts' {
  export interface PageBlock {
    id: string
    nodeId: string
    nodeType: string
    blockType: string
    title: string
    value: unknown
    outputs: Record<string, unknown>
    widgetValues: Record<string, unknown>
    meta: Record<string, unknown>
  }
  export function buildPageBlocks(
    results: Map<string, Record<string, unknown>>,
    nodes: any[],
    edges: any[],
    execInfo: { logs: string[]; errors: any[]; order: string[]; duration: number }
  ): Promise<any[]>
  export function renderBlockToHTML(block: PageBlock): string
  export function formatValue(v: unknown, maxLen?: number): string
  export const NODE_TO_BLOCK: Record<string, string>
}
