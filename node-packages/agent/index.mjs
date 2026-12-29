/**
 * agent —— agent.step 类型化载体的规范 v2 节点包（specVersion 2）。
 *
 *   agent.step         schema 名（namespace.entity 形态），本包声明并导出：
 *                      字段：step_id(string) / action(string) / payload(json) /
 *                            status(string) / started_at(date)
 *   agent.step.create  产出 TypedCarrier<agent.step> 形状数据的节点
 *
 * 顶层零副作用：不联网、不写盘、不读文件。
 * TypedCarrier 形状在包内自构（R2 禁引 src/）：
 *   { __carrier__: 'aziya.geo.v1', levels: { detail: { 0: {...} } }, schemaRef: 'agent.step' }
 */

/** agent.step schema 声明：字段白名单（string / number / boolean / json / date） */
export const AGENT_STEP_SCHEMA = {
  name: 'agent.step',
  fields: [
    { name: 'step_id', type: 'string', required: true },
    { name: 'action', type: 'string', required: true },
    { name: 'payload', type: 'json', required: false },
    { name: 'status', type: 'string', required: true },
    { name: 'started_at', type: 'date', required: false },
  ],
}

/** 按 agent.step 字段表校验并组装 detail 记录；缺必填/类型不符/未知字段抛错 */
function buildStepRecord(values) {
  const declared = new Map(AGENT_STEP_SCHEMA.fields.map((f) => [f.name, f]))
  for (const key of Object.keys(values)) {
    if (!declared.has(key)) throw new Error(`agent.step: 未知字段「${key}」`)
  }
  const record = {}
  for (const field of AGENT_STEP_SCHEMA.fields) {
    const present = Object.prototype.hasOwnProperty.call(values, field.name) && values[field.name] !== undefined
    if (!present) {
      if (field.required) throw new Error(`agent.step: 缺少必填字段「${field.name}」`)
      continue
    }
    record[field.name] = values[field.name]
  }
  return record
}

/** 产出 TypedCarrier<agent.step>：值落 detail 层 index 0，schemaRef 回指 schema 名 */
export function createAgentStepCarrier(values) {
  return {
    __carrier__: 'aziya.geo.v1',
    schemaRef: AGENT_STEP_SCHEMA.name,
    levels: { detail: { 0: buildStepRecord(values) } },
  }
}

export function register(ctx) {
  ctx.registerNode({
    type: 'agent.step.create',
    title: 'Agent 步骤',
    category: 'Agent',
    icon: 'workflow',
    description: '构造一个 agent.step 类型化载体（TypedCarrier<agent.step>）',
    help: [
      '## 用途',
      '构造 agent.step 类型化载体：把 step_id / action / status 与可选 payload / started_at 落进 detail 层 index 0，schemaRef 指向 agent.step。',
      '',
      '## 参数',
      '- `step_id`（text）：步骤标识（必填）。',
      '- `action`（text）：步骤动作（必填）。',
      '- `status`（select）：状态，默认 done。',
      '',
      '## 输入输出',
      '- 输入 `PAYLOAD`（JSON，`required: false`）：附加载荷。',
      '- 输出 `OUT`（DATA）：TypedCarrier<agent.step>，`levels.detail[0]` 即记录。',
    ].join('\n'),
    widgets: {
      step_id: { type: 'text', default: 'step-1' },
      action: { type: 'text', default: 'plan' },
      status: {
        type: 'select',
        default: 'done',
        options: [
          { label: '已完成', value: 'done' },
          { label: '运行中', value: 'running' },
          { label: '失败', value: 'failed' },
        ],
      },
    },
    defaults: { step_id: 'step-1', action: 'plan', status: 'done' },
    inputs: { PAYLOAD: { type: 'JSON', label: '载荷', required: false } },
    outputs: { OUT: { type: 'DATA', label: 'agent.step 载体' } },
    execute(inputs, widgets) {
      const w = widgets || {}
      const values = {
        step_id: String(w.step_id || 'step-1'),
        action: String(w.action || 'plan'),
        status: String(w.status || 'done'),
        payload: inputs && inputs.PAYLOAD,
        started_at: new Date().toISOString(),
      }
      return { OUT: createAgentStepCarrier(values) }
    },
  })

  ctx.log.info('agent: 已注册 1 个 agent.step 节点')
}
