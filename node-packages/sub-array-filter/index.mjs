/**
 * sub-array-filter —— 默认子图包之三：数组源 → 过滤 → 合并 → 输出。
 *   subarray.source 叶子：数组源（JSON 数组字面量或逗号/换行拆分）
 *   subarray.filter 叶子：数组过滤（contains / not-empty / gt），输出 PASSED / REJECTED / COUNT
 *   subarray.merge  叶子：合并数组（多路数组展平成一维流）
 *   subarray.flow   复合：subgraph 内 数组源 → 过滤 → 合并 → 输出
 * 顶层零副作用；纯函数，不联网、不写盘。
 */

function toList(raw) {
  if (Array.isArray(raw)) return raw
  if (raw == null || raw === '') return []
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed)
        if (Array.isArray(parsed)) return parsed
      } catch { /* 退回逗号拆分 */ }
    }
    return trimmed.split(/[,\n]/).map((item) => item.trim()).filter((item) => item.length > 0)
  }
  return [raw]
}

function predicateOf(mode, target) {
  if (mode === 'not-empty') return (item) => item !== undefined && item !== null && String(item).trim() !== ''
  if (mode === 'gt') return (item) => Number(item) > Number(target)
  return (item) => String(item).includes(target)
}

export function register(ctx) {
  ctx.registerNode({
    type: 'subarray.source',
    title: '数组源',
    category: '子图',
    icon: 'list',
    description: '把文本参数解析成数组：优先 JSON 数组字面量，否则按逗号/换行拆分',
    help: [
      '## 用途',
      '纯函数数组源：把 `value` 文本解析成数组（JSON 数组字面量优先，其次逗号/换行拆分并去空白），供子图与工作流作为数组起点。',
      '',
      '## 参数',
      '- `value`（text，默认 `["苹果","香蕉","","橙子","苹果汁"]`）：数组文本，JSON 数组或逗号/换行分隔。',
      '',
      '## 输入输出',
      '- 输入：无。',
      '- 输出 `ARRAY`（JSON）：解析后的数组；`COUNT`（NUMBER）：元素个数。',
      '',
      '## 例子',
      '- `value="10,20,30"` → `ARRAY=["10","20","30"]`、`COUNT=3`；`value="[1,2]"` → `ARRAY=[1,2]`。',
    ].join('\n'),
    widgets: {
      value: { type: 'text', default: '["苹果","香蕉","","橙子","苹果汁"]' },
    },
    defaults: { value: '["苹果","香蕉","","橙子","苹果汁"]' },
    outputs: {
      ARRAY: { type: 'JSON', label: '数组' },
      COUNT: { type: 'NUMBER', label: '元素个数' },
    },
    execute(_inputs, widgets) {
      const raw = String((widgets && widgets.value) ?? '')
      const trimmed = raw.trim()
      let list = []
      if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
        try {
          const parsed = JSON.parse(trimmed)
          list = Array.isArray(parsed) ? parsed : [parsed]
        } catch {
          list = trimmed.split(/[,\n]/).map((item) => item.trim()).filter((item) => item.length > 0)
        }
      } else {
        list = trimmed.length > 0 ? trimmed.split(/[,\n]/).map((item) => item.trim()).filter((item) => item.length > 0) : []
      }
      return { ARRAY: list, COUNT: list.length }
    },
  })

  ctx.registerNode({
    type: 'subarray.merge',
    title: '合并数组',
    category: '子图',
    icon: 'graph',
    description: '把多路数组/值合并成一维保序数组（单路数组原样输出）',
    help: [
      '## 用途',
      '纯函数合并：把 IN 接入的一路或多路数组/值按顺序展平成一维数组；单路数组原样输出。',
      '',
      '## 参数',
      '- 无参数。',
      '',
      '## 输入输出',
      '- 输入 `IN`（JSON，`required: false`）：一路或多路数组/值（同口多源成数组）。',
      '- 输出 `MERGED`（JSON）：合并后的一维数组；无输入为 undefined。',
      '',
      '## 例子',
      '- `IN=["苹果","苹果汁"]` → `MERGED=["苹果","苹果汁"]`；`IN=[["a","b"],["c"]]` → `MERGED=["a","b","c"]`。',
    ].join('\n'),
    inputs: { IN: { type: 'JSON', label: '待合并数组', required: false } },
    outputs: { MERGED: { type: 'JSON', label: '合并结果' } },
    execute(inputs) {
      const raw = inputs && inputs.IN
      if (raw === undefined || raw === null) return { MERGED: undefined }
      if (!Array.isArray(raw)) return { MERGED: [raw] }
      const merged = []
      for (const item of raw) {
        if (Array.isArray(item)) merged.push(...item)
        else merged.push(item)
      }
      return { MERGED: merged }
    },
  })

  ctx.registerNode({
    type: 'subarray.filter',
    title: '数组过滤',
    category: '子图',
    icon: 'filter',
    description: '按条件（包含文本 / 非空 / 大于阈值）把数组拆成通过项与拒绝项',
    help: [
      '## 用途',
      '纯函数数组过滤：把 ARRAY 拆成 PASSED（通过）与 REJECTED（拒绝）两组，输出通过数量；输入可为数组、JSON 数组串或逗号/换行分隔文本。',
      '',
      '## 参数',
      '- `mode`（select，默认 `contains`）：`contains` 文本包含 `value`；`not-empty` 剔除空串/null；`gt` 数值大于 `value`。',
      '- `value`（text，默认空）：`contains` 的包含文本或 `gt` 的比较阈值。',
      '',
      '## 输入输出',
      '- 输入 `ARRAY`（JSON，`required: false`）：待过滤数组或文本。',
      '- 输出 `PASSED`（JSON）：通过项数组；`REJECTED`（JSON）：拒绝项数组；`COUNT`（NUMBER）：通过项数量。',
      '',
      '## 例子',
      '- `ARRAY=["苹果","香蕉","","苹果汁"]`、`mode=contains`、`value=苹果` → `PASSED=["苹果","苹果汁"]`、`REJECTED=["香蕉",""]`、`COUNT=2`。',
    ].join('\n'),
    widgets: {
      mode: {
        type: 'select',
        default: 'contains',
        options: [
          { label: '包含文本', value: 'contains' },
          { label: '非空', value: 'not-empty' },
          { label: '数值大于', value: 'gt' },
        ],
      },
      value: { type: 'text', default: '' },
    },
    defaults: { mode: 'contains', value: '' },
    inputs: { ARRAY: { type: 'JSON', label: '待过滤数组', required: false } },
    outputs: {
      PASSED: { type: 'JSON', label: '通过项' },
      REJECTED: { type: 'JSON', label: '拒绝项' },
      COUNT: { type: 'NUMBER', label: '通过数量' },
    },
    execute(inputs, widgets) {
      const list = toList(inputs && inputs.ARRAY)
      const keep = predicateOf(String((widgets && widgets.mode) || 'contains'), String((widgets && widgets.value) ?? ''))
      const passed = []
      const rejected = []
      for (const item of list) (keep(item) ? passed : rejected).push(item)
      return { PASSED: passed, REJECTED: rejected, COUNT: passed.length }
    },
  })

  ctx.registerNode({
    type: 'subarray.flow',
    title: '数组源过滤合并（子图）',
    category: '子图',
    icon: 'blueprint',
    description: '复合节点：内部 数组源 → 过滤 → 合并 → 输出，默认筛出含「苹果」的条目',
    help: [
      '## 用途',
      '默认子图包 sub-array-filter 的复合节点：把「数组源 → 过滤 → 合并 → 输出」收进一颗大节点，接口为 subgraph.inputs / subgraph.outputs。',
      '',
      '## 参数',
      '- 无普通参数（复合节点不能同时声明 widgets / inputs / outputs / execute）；内部参数写在 subgraph.nodes[].data.widgetValues（数组源文本、过滤模式与关键字）。',
      '',
      '## 输入输出',
      '- 输入：无（数组源在内部按参数生成数组）。',
      '- 输出 `RESULT`（JSON）：取内部合并数组节点 MERGED；`COUNT`（NUMBER）：取内部数组过滤节点 COUNT。',
      '',
      '## 例子',
      '- 默认内部 `subarray.source.value="[\\"苹果\\",\\"香蕉\\",\\"\\",\\"橙子\\",\\"苹果汁\\"]"`、过滤 `mode=contains value=苹果` → `RESULT=["苹果","苹果汁"]`、`COUNT=2`。',
    ].join('\n'),
    subgraph: {
      name: '数组源 → 过滤 → 合并',
      inputs: [],
      outputs: [
        { id: 'RESULT', name: '结果', type: 'JSON', from: { nodeId: 'n_merge', handle: 'type:MERGED:JSON' } },
        { id: 'COUNT', name: '数量', type: 'NUMBER', from: { nodeId: 'n_filter', handle: 'type:COUNT:NUMBER' } },
      ],
      nodes: [
        {
          id: 'n_src',
          type: 'subarray.source',
          position: { x: 0, y: 0 },
          data: { label: '数组源', nodeType: 'subarray.source', widgetValues: { value: '["苹果","香蕉","","橙子","苹果汁"]' } },
        },
        {
          id: 'n_filter',
          type: 'subarray.filter',
          position: { x: 220, y: 0 },
          data: { label: '数组过滤', nodeType: 'subarray.filter', widgetValues: { mode: 'contains', value: '苹果' } },
        },
        {
          id: 'n_merge',
          type: 'subarray.merge',
          position: { x: 440, y: 0 },
          data: { label: '合并数组', nodeType: 'subarray.merge', widgetValues: {} },
        },
      ],
      links: [
        { id: 'l_src_filter', source: 'n_src', sourceHandle: 'type:ARRAY:JSON', target: 'n_filter', targetHandle: 'type:ARRAY:JSON' },
        { id: 'l_filter_merge', source: 'n_filter', sourceHandle: 'type:PASSED:JSON', target: 'n_merge', targetHandle: 'type:IN:JSON' },
      ],
    },
  })

  ctx.log.info('sub-array-filter: 已注册 4 个节点')
}
