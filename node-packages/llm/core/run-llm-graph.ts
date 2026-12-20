/**
 * run-llm-graph.ts — 「LLM调用」单节点图的通用执行器（llm 节点包唯一组图点）
 * ============================================================================
 * 宿主（sys-server.ts 等）不再手写 `type: 'LLM调用'` 字面量组图——按 node-packages
 * README §2b，已入包节点的类型名只允许出现在本包内。所有「Node 侧裸调一颗 LLM
 * 节点」的需求统一走这里：调用方只给业务语义参数，组图细节（节点 id/开关/轮数）
 * 收在本文件。
 *
 * 执行引擎属于宿主设施，动态 import（不在模块初始化期反向拉起，避免循环依赖）。
 * ============================================================================
 */

export interface LlmNodeRunResult {
  /** 节点 RESPONSE 输出（trim 后）；失败/无输出为空串 */
  text: string
  /** 首条执行错误（无错为 undefined） */
  error?: string
  /** 逐轮日志（调用方需要进度轨迹时用；默认不采集） */
  logs?: unknown[]
}

/**
 * 组装并执行一颗「LLM调用」单节点图。
 *
 * @param opts.id 节点 id（决定 results 里的键名，也是日志前缀）
 * @param opts.enableTools 是否开工具环（摘要/压缩类一律 false）
 * @param opts.maxTurns 工具环最大轮数（无工具时 1）
 * @param opts.systemPrompt 节点级 system prompt（默认空串——系统提示由 context.agentPrompt 承载）
 * @param opts.context executeGraph 第三参原样透传（userMessage/agentPrompt/chatHistory/
 *        llmModel/llmProvider/perms/signal/log/...，语义由执行引擎定义）
 */
export async function runLlmNode(opts: {
  id: string
  enableTools?: boolean
  maxTurns?: number
  systemPrompt?: string
  context: Record<string, unknown>
}): Promise<LlmNodeRunResult> {
  const { id, enableTools = false, maxTurns = 1, systemPrompt = '', context } = opts
  const { executeGraph } = await import('../../../src/core-execution-engine.ts')
  const { results, logs, errors } = await executeGraph(
    [{ id, type: 'LLM调用', data: { nodeType: 'LLM调用', widgetValues: { enable_tools: enableTools, max_turns: maxTurns, system_prompt: systemPrompt } } }],
    [],
    context,
  )
  const err = errors && errors[0]
  const error = err ? String((err as { error?: string }).error || err) : undefined
  const nodeOut = results instanceof Map
    ? results.get(id)
    : (results as Record<string, unknown>)?.[id]
  return {
    text: String((nodeOut as { RESPONSE?: string })?.RESPONSE || '').trim(),
    error,
    logs,
  }
}
