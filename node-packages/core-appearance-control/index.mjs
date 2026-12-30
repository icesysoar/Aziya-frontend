// core.appearance.control：万能外观节点。
// R2 要求代码全在包目录内，因此包内带一份 block-appearance.mjs 副本
// （由 h6-canonical-nodes/block-appearance.mjs 逐字节拷入，自身无外部 import）。
// 归一化仍走同一套 normalizeBlockAppearance 逻辑，不另抄清洗规则。
const { normalizeBlockAppearance } = await import(new URL('./block-appearance.mjs', import.meta.url).href)

const OPERATIONS = ['merge', 'replace', 'clear']

export const APPEARANCE_CONTROL_DEF = {
  type: 'core.appearance.control',
  title: '外观控制',
  category: '原子',
  description: '向任意页面/板块下发外观描述符：IN 携带 { target, operation, descriptor } 或走节点参数；描述符经统一归一化后从 OUT 输出 { block, descriptor } 供壳端落盘',
  widgets: {
    target: { type: 'text', default: 'conversation', label: '目标页面/板块' },
    operation: {
      type: 'select',
      default: 'merge',
      options: [
        { label: '合并（merge）', value: 'merge' },
        { label: '替换（replace）', value: 'replace' },
        { label: '清空（clear）', value: 'clear' },
      ],
      label: '操作方式',
    },
    descriptorJson: { type: 'text', default: '', label: '描述符 JSON（可选）' },
  },
  defaults: { target: 'conversation', operation: 'merge', descriptorJson: '' },
  inputs: { IN: { type: 'DATA', label: '输入', required: false } },
  outputs: { OUT: { type: 'DATA', label: '外观指令' }, ERROR: { type: 'STRING', label: '错误' } },
}

/**
 * 解析入参：IN 的 DATA 优先（可含 { target, operation, descriptor }），
 * descriptorJson 文本兜底；返回 { ok, error, target, operation, descriptor }。
 */
export function resolveAppearanceInput(inputs = {}, widgets = {}) {
  const payload = inputs && inputs.IN !== undefined ? inputs.IN : undefined
  let descriptor
  let target
  let operation
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    target = payload.target
    operation = payload.operation
    descriptor = payload.descriptor !== undefined ? payload.descriptor : payload
  } else if (typeof payload === 'string' && payload.trim()) {
    const parsed = parseDescriptorText(payload)
    if (!parsed.ok) return parsed
    descriptor = parsed.descriptor
  }
  if (descriptor === undefined) {
    const json = widgets.descriptorJson
    if (typeof json === 'string' && json.trim()) {
      const parsed = parseDescriptorText(json)
      if (!parsed.ok) return parsed
      descriptor = parsed.descriptor
    }
  }
  const op = operation !== undefined ? String(operation) : String(widgets.operation || 'merge')
  if (!OPERATIONS.includes(op)) {
    return { ok: false, error: `未知操作「${op}」，仅支持 merge/replace/clear` }
  }
  const block = target !== undefined && String(target).trim()
    ? String(target).trim()
    : String(widgets.target || 'conversation')
  return { ok: true, target: block, operation: op, descriptor }
}

function parseDescriptorText(text) {
  try {
    const parsed = JSON.parse(text)
    return { ok: true, descriptor: parsed }
  } catch (error) {
    return { ok: false, error: `描述符不是合法 JSON：${error instanceof Error ? error.message : String(error)}` }
  }
}

/** 执行入口：merge/replace 走归一化清洗，clear 输出空描述符，供壳端统一落盘。 */
export function executeAppearanceControl(inputs = {}, widgets = {}, ctx = {}) {
  const resolved = resolveAppearanceInput(inputs, widgets)
  if (!resolved.ok) {
    ctx.warn?.(`[core.appearance.control] ${resolved.error}`)
    return { OUT: undefined, ERROR: resolved.error }
  }
  const { target, operation } = resolved
  if (operation === 'clear') {
    return { OUT: { target, operation, descriptor: {}, block: target } }
  }
  const normalized = normalizeBlockAppearance(resolved.descriptor)
  if (!normalized) {
    return { OUT: { target, operation, descriptor: {}, block: target } }
  }
  ctx.log?.(`[core.appearance.control] ${operation} → ${target}`)
  return { OUT: { target, operation, descriptor: normalized, block: target } }
}

export function register(ctx) {
  ctx.registerNode({
    ...APPEARANCE_CONTROL_DEF,
    execute: (inputs = {}, widgets = {}, ctx2 = {}) => executeAppearanceControl(inputs, widgets, ctx2),
  })
  if (typeof ctx.registerModuleSpec === 'function') {
    ctx.registerModuleSpec({
      id: 'core.appearance.control',
      kind: 'function',
      title: '外观控制',
      executorType: 'core.appearance.control',
      inputs: [{ name: 'IN', type: 'DATA', required: false }],
      outputs: [{ name: 'OUT', type: 'DATA' }, { name: 'ERROR', type: 'STRING' }],
      defaults: { target: 'conversation', operation: 'merge', descriptorJson: '' },
    })
  }
  ctx.log?.info?.('core-appearance-control: 已登记 core.appearance.control（外观控制）')
}