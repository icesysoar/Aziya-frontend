/**
 * llm-call/index.ts — LLM 节点能力包（浏览器侧）
 * ============================================================================
 * 引擎核心（core/llm-*.ts）与本节点契约同住本包，前后端共用；
 * 本文件只声明节点契约、使用态板块，以及一薄层浏览器执行语义（call-llm.ts）。
 * 后端冷路径执行语义在同包 executor.ts，两侧共用同一节点类型名「LLM调用」。
 */
import type { BoardCapability } from '../../../../src/node-capability.ts'
import { registerNodeCapability } from '../../../../src/node-capability.ts'
import { registerUsageRenderer } from '../../../../src/core-capability-renderers.ts'
import Board from './Board.vue'
import { callLlmPorts } from './call-llm.ts'

const DESCRIPTION =
  '## 用途\n把仓内 LLM 引擎包成一个可连线的节点：浏览器侧走后端 /api/agent/llm/stream（逐字上屏），Node 侧复用 createLlmRuntime 的 execLlm（不另起第二份运行时）。引擎实现体在本包 core/ 下，这里只做节点契约与两侧薄适配。\n\n' +
  '## 参数\n- `user_prompt`：本轮用户消息；连了 `messages` 端口时以完整消息序列为准。\n' +
  '- `system_prompt`：系统提示词，缺省为「你是一个有用的助手。」。\n' +
  '- `model`：显式模型名。留空时由后端按角色表 / 全局缺省模型路由。\n' +
  '- `role`：调用角色（chat / tool / macro / vision / intake），仅后端执行路径消费。\n' +
  '- `temperature`：采样温度，默认 0.7。\n' +
  '- `max_tokens`：单轮产出上限；0 表示不覆写 provider 的既有行为。\n' +
  '- `messages`：OpenAI 风格完整消息数组（可选数据口，不渲染控件）。\n\n' +
  '## 端口接线\n1. `RESPONSE`（出，STRING）：模型正文。\n2. `META`（出，JSON）：usage / tool_calls / 角色等附加信息。'

const capability: BoardCapability = {
  type: 'LLM调用',
  canvas: {
    title: 'LLM 调用',
    icon: 'sparkles',
    category: 'AI',
    color: 'var(--an-callout-purple)',
    description: DESCRIPTION,
    terminal: true,
    widgets: {
      user_prompt: ['STRING', { widget_type: 'textarea', default: '' }],
      system_prompt: ['STRING', { widget_type: 'textarea', default: '你是一个有用的助手。' }],
      model: ['STRING', { widget_type: 'text', default: '' }],
      role: [['', 'chat', 'tool', 'macro', 'vision', 'intake'], { widget_type: 'combo', default: 'chat' }],
      temperature: ['NUMBER', { widget_type: 'number', default: 0.7, min: 0, max: 2, step: 0.1 }],
      max_tokens: ['INT', { widget_type: 'int', default: 0, min: 0, max: 8192 }],
    },
    ports: {
      input: {
        user_prompt: { type: 'STRING', zone: 'top' },
        system_prompt: { type: 'STRING', zone: 'top' },
        model: { type: 'STRING', zone: 'top' },
        role: { type: 'STRING', zone: 'top' },
        temperature: { type: 'NUMBER', zone: 'top' },
        max_tokens: { type: 'INT', zone: 'top' },
        messages: { type: 'JSON', zone: 'top' },
      },
      output: {
        RESPONSE: { type: 'STRING', zone: 'bottom' },
        META: { type: 'JSON', zone: 'bottom' },
      },
    },
  },
  app: {
    panel: {
      title: '模型调用设置',
      fields: [
        { key: 'model', label: '模型', kind: 'text' },
        { key: 'role', label: '角色', kind: 'select' },
        { key: 'temperature', label: '温度', kind: 'number' },
        { key: 'max_tokens', label: '产出上限', kind: 'number' },
        { key: 'system_prompt', label: '系统提示词', kind: 'textarea' },
      ],
    },
  },
  usage: {
    block: 'llm/llm-call',
    layout: { sizeKey: 'card', dims: ['w', 'h'], zone: 'main', strategy: 'auto' },
  },
  data: {
    defaults: {
      user_prompt: '',
      system_prompt: '你是一个有用的助手。',
      model: '',
      role: 'chat',
      temperature: 0.7,
      max_tokens: 0,
    },
  },
  chat: {
    role: 'model',
    replyProduced: (outputs: Record<string, unknown>) => !!outputs.RESPONSE,
    hasResult: (ctx) => !!ctx.outputs.RESPONSE,
    bubble: (ctx) => (ctx.outputs.RESPONSE
      ? { role: 'assistant', content: String(ctx.outputs.RESPONSE), nodeId: String(ctx.node?.id ?? '') }
      : null),
  },
  availability: { check: 'llm:provider', reason: '需要在设置 → 模型服务配置至少一个可用 provider' },
  executor: callLlmPorts,
}

export const id = 'llm'
export const inject: string[] = []
export const manifest = {
  id,
  version: '1.0.0',
  inject,
  runtime: ['browser', 'node'],
  types: ['LLM调用'],
}
export const invariant = (): { ok: boolean; errors: string[] } => ({
  ok: true,
  errors: ['No runtime invariant: LLM 调用的唯一运行期约束是「运行时单例」，由 node-packages/llm/core/llm-runtime.ts 持有'],
})

export function apply(scope: { effect(fn: unknown): () => void }): void {
  scope.effect(registerNodeCapability(capability))
  scope.effect(registerUsageRenderer('llm/llm-call', Board))
}

export { capability }
export default Board
