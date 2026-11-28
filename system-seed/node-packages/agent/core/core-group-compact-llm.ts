/**
 * core-group-compact-llm.ts — 群聊压缩的裸 LLM 调用（从 src/sys-server.ts 迁入）
 * ============================================================================
 * 单节点、工具环关死、max_turns=1；入参是压缩前的对话消息，返回摘要文本。
 * 失败/无输出返回空串 ⇒ compactGroupHistory 判定「不压」，原历史保留（绝不阻断调度）。
 * 模型选型走 pickDefaultModel 兜底（后端按已配置服务选一颗能跑的）。
 *
 * 这是 agent/chat 工作流语义，不是应用壳职责。组图细节统一收在 llm 包的
 * run-llm-graph.ts（「LLM调用」类型字面量只允许出现在 llm 包内，README §2b）。
 * ============================================================================
 */
export async function callLlmForGroupCompact(
  msgs: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
): Promise<string> {
  try {
    const { runLlmNode } = await import('../../llm/core/run-llm-graph.ts')
    const run = await runLlmNode({
      id: 'group-compact',
      enableTools: false,
      maxTurns: 1,
      context: {
        userMessage: '',
        agentPrompt: '',
        // 压缩指令已作为最后一条 user 消息塞进 msgs（compactGroupHistory 的 instruction），
        // 这里把整段对话直接喂 chatHistory，让引擎按角色组装 prompt。
        chatHistory: msgs,
        log: () => {},
      },
    })
    if (run.error) {
      console.warn('[compact] 群聊压缩 LLM 失败:', run.error)
      return ''
    }
    return run.text
  } catch (e) {
    console.warn('[compact] 群聊压缩异常:', String((e as Error)?.message || e))
    return ''
  }
}
