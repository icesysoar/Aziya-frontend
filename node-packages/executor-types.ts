/**
 * executor-types.ts — 节点执行器共享类型（platform-07 类型收敛）
 * ============================================================================
 * executor.ts 由 executor-loader.ts 经 `import()` 动态装配（nodes-17），各执行器
 * 默认导出的签名统一为 `(node, inputs, ctx)`。此处集中定义该签名用到的类型，
 * 供全部 executor.ts 与 loader 复用，消除每文件散落的 `any` 隐式推断。
 * 约定执行器返回 `Record<portName, value>`；能力(ctx.abilities)与扩展字段由索引签名兜底。
 * ============================================================================
 */

/** 节点输入端口值映射。取成员值为 unknown，用前自行收敛/断言 */
export type ExecutorInputs = Record<string, unknown>

/** 运行时节点对象。接口驱动节点(parameter/python)读取 data.widgetValues 等处；扩展字段索引签名兜底。 */
export interface ExecutorNode {
  id?: string
  type?: string
  nodeType?: string
  data?: Record<string, unknown> & {
    widgetValues?: Record<string, unknown>
  }
  [key: string]: any
}

/** 节点执行上下文。索引签名兜底各执行器自定义的扩展字段（如 ctx.finalText）。 */
export interface ExecutorCtx {
  [key: string]: any
  log?: (...args: unknown[]) => void
  warn?: (...args: unknown[]) => void
  signal?: AbortSignal
  /** 引擎能力注入（nodes-17 L8）：按 requires 声明提供；llm 为典型能力 */
  abilities?: Record<string, unknown> & {
    llm?: (inputs: ExecutorInputs) => unknown
  }
  getSubgraph?: (id: string) => { nodes: unknown[]; edges: unknown[] } | undefined
}

/** 执行器默认导出签名：`(node, inputs, ctx) => Record<portName, value>` */
export type NodeExecutor<O = Record<string, unknown>> = (
  node: ExecutorNode,
  inputs: ExecutorInputs,
  ctx: ExecutorCtx
) => O | Promise<O>