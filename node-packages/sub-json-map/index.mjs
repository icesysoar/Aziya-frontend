/**
 * sub-json-map —— 默认子图包之二：JSON 取值 → 字段映射 → 输出。
 *   subjson.pick 叶子：JSON 取值（a.b[1].c 路径，FOUND/TYPE/VALUE）
 *   subjson.map  叶子：字段映射（mapping = {"输出字段":"来源路径"}）
 *   subjson.flow 复合：subgraph 内 JSON 取值 → 字段映射 → 输出
 * 顶层零副作用；纯函数，不联网、不写盘。
 */

function parseJsonInput(raw) {
  if (typeof raw !== 'string') return raw
  try { return JSON.parse(raw) } catch { return raw }
}

function parsePath(path) {
  const normalized = String(path || '').trim().replace(/^\$\.?/, '')
  if (!normalized) return []
  const segments = []
  const pattern = /\[(\d+)\]|\[(?:"([^"]*)"|'([^']*)')\]|([^.[\]]+)/g
  let match
  while ((match = pattern.exec(normalized))) {
    if (match[1] !== undefined) segments.push(Number(match[1]))
    else if (match[2] !== undefined) segments.push(match[2])
    else if (match[3] !== undefined) segments.push(match[3])
    else segments.push(match[4])
  }
  return segments
}

function pickPath(data, path) {
  const segments = parsePath(path)
  let current = data
  for (const segment of segments) {
    if (current == null || typeof current !== 'object') return { found: false }
    if (typeof segment === 'number') {
      if (!Array.isArray(current) || segment >= current.length) return { found: false }
    } else if (!(segment in current)) {
      return { found: false }
    }
    current = current[segment]
  }
  return { found: true, value: current }
}

function typeOfValue(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

export function register(ctx) {
  ctx.registerNode({
    type: 'subjson.pick',
    title: 'JSON 取值',
    category: '子图',
    icon: 'code',
    description: '按路径（a.b[1].c）从 JSON 取值，返回 VALUE、FOUND 与 TYPE',
    help: [
      '## 用途',
      '纯函数 JSON 取值：按 `path` 从 DATA 取嵌套值（支持点路径、`[下标]`、`$.` 前缀），取不到时回退 fallback 并把 FOUND 置 false。',
      '',
      '## 参数',
      '- `path`（text，默认空）：路径，如 `a.b[1].c`；空路径返回整个 DATA。',
      '- `fallback`（text，默认空）：缺失时返回的兜底字符串。',
      '',
      '## 输入输出',
      '- 输入 `DATA`（JSON，`required: false`）：任意 JSON 值（对象/数组，或 JSON 字符串）。',
      '- 输出 `VALUE`（JSON）：取到的值或 fallback；`FOUND`（BOOLEAN）：是否取到；`TYPE`（STRING）：`object`/`array`/`string`/`number`/`boolean`/`null`/`missing`。',
      '',
      '## 例子',
      '- `DATA={"a":{"b":[10,{"c":"x"}]}}`、`path="a.b[1].c"` → `VALUE="x"`、`FOUND=true`、`TYPE="string"`。',
      '- 同上 `path="a.b[5].c"`、`fallback="NA"` → `VALUE="NA"`、`FOUND=false`、`TYPE="missing"`。',
    ].join('\n'),
    widgets: {
      path: { type: 'text', default: '' },
      fallback: { type: 'text', default: '' },
    },
    defaults: { path: '', fallback: '' },
    inputs: { DATA: { type: 'JSON', label: 'JSON 数据', required: false } },
    outputs: {
      VALUE: { type: 'JSON', label: '取到的值' },
      FOUND: { type: 'BOOLEAN', label: '是否取到' },
      TYPE: { type: 'STRING', label: '值类型' },
    },
    execute(inputs, widgets) {
      const raw = inputs && inputs.DATA
      const fallback = String((widgets && widgets.fallback) || '')
      if (raw == null || raw === '') return { VALUE: fallback, FOUND: false, TYPE: 'missing' }
      const data = parseJsonInput(raw)
      const hit = pickPath(data, widgets && widgets.path)
      if (!hit.found) return { VALUE: fallback, FOUND: false, TYPE: 'missing' }
      return { VALUE: hit.value, FOUND: true, TYPE: typeOfValue(hit.value) }
    },
  })

  ctx.registerNode({
    type: 'subjson.map',
    title: '字段映射',
    category: '子图',
    icon: 'table',
    description: '按 mapping（{"输出字段":"来源路径"}）从 JSON 重命名/挑选字段，给出缺失字段',
    help: [
      '## 用途',
      '纯函数字段映射：用 `mapping` 的 `{"输出字段":"来源路径"}` 表从 DATA 取字段并重命名；缺的字段落 `null` 并记入 MISSING。',
      '',
      '## 参数',
      '- `mapping`（text，默认 `{"name":"user.name"}`）：JSON 对象字符串，键是输出字段名，值是来源路径（支持点路径与 `[下标]`）。',
      '',
      '## 输入输出',
      '- 输入 `DATA`（JSON，`required: false`）：来源对象或 JSON 字符串；非法 mapping 抛错。',
      '- 输出 `MAPPED`（JSON）：映射后的对象；`MISSING`（JSON）：来源缺失的输出字段名数组。',
      '',
      '## 例子',
      '- `DATA={"user":{"name":"Aziya","city":"深圳"}}`、`mapping={"name":"user.name","city":"user.city","age":"user.age"}` → `MAPPED={"name":"Aziya","city":"深圳","age":null}`、`MISSING=["age"]`。',
    ].join('\n'),
    widgets: {
      mapping: { type: 'text', default: '{"name":"user.name"}' },
    },
    defaults: { mapping: '{"name":"user.name"}' },
    inputs: { DATA: { type: 'JSON', label: '来源 JSON', required: false } },
    outputs: {
      MAPPED: { type: 'JSON', label: '映射结果' },
      MISSING: { type: 'JSON', label: '缺失字段' },
    },
    execute(inputs, widgets) {
      const data = parseJsonInput(inputs && inputs.DATA)
      let mapping
      try {
        mapping = JSON.parse(String((widgets && widgets.mapping) || '{}'))
      } catch (error) {
        throw new Error(`字段映射 mapping 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`)
      }
      if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) throw new Error('字段映射 mapping 必须是 {"输出字段":"来源路径"} 对象')
      const mapped = {}
      const missing = []
      for (const [key, path] of Object.entries(mapping)) {
        const hit = pickPath(data, String(path))
        if (hit.found) mapped[key] = hit.value
        else {
          mapped[key] = null
          missing.push(key)
        }
      }
      return { MAPPED: mapped, MISSING: missing }
    },
  })

  ctx.registerNode({
    type: 'subjson.flow',
    title: 'JSON 取值映射（子图）',
    category: '子图',
    icon: 'blueprint',
    description: '复合节点：内部 JSON 取值 → 字段映射 → 输出，外层只露 JSON 数据 进 / 结果+缺失 出',
    help: [
      '## 用途',
      '默认子图包 sub-json-map 的复合节点：把「JSON 取值 → 字段映射 → 输出」收进一颗大节点，接口为 subgraph.inputs / subgraph.outputs。',
      '',
      '## 参数',
      '- 无普通参数（复合节点不能同时声明 widgets / inputs / outputs / execute）；内部参数写在 subgraph.nodes[].data.widgetValues。',
      '',
      '## 输入输出',
      '- 输入 `DATA`（JSON）：接到内部 JSON 取值节点（空路径 = 取整个对象）。',
      '- 输出 `RESULT`（JSON）：取内部字段映射节点 MAPPED；`MISSING`（JSON）：取内部字段映射节点 MISSING。',
      '',
      '## 例子',
      '- 输入 `{"user":{"name":"Aziya","city":"深圳"}}` → 取值 → 映射 → `RESULT={"name":"Aziya","city":"深圳","age":null}`、`MISSING=["age"]`。',
    ].join('\n'),
    subgraph: {
      name: 'JSON 取值 → 字段映射',
      inputs: [
        { id: 'DATA', name: 'JSON 数据', type: 'JSON', from: { nodeId: 'n_pick', handle: 'type:DATA:JSON' } },
      ],
      outputs: [
        { id: 'RESULT', name: '结果', type: 'JSON', from: { nodeId: 'n_map', handle: 'type:MAPPED:JSON' } },
        { id: 'MISSING', name: '缺失字段', type: 'JSON', from: { nodeId: 'n_map', handle: 'type:MISSING:JSON' } },
      ],
      nodes: [
        {
          id: 'n_pick',
          type: 'subjson.pick',
          position: { x: 0, y: 0 },
          data: { label: 'JSON 取值', nodeType: 'subjson.pick', widgetValues: { path: '', fallback: '' } },
        },
        {
          id: 'n_map',
          type: 'subjson.map',
          position: { x: 240, y: 0 },
          data: {
            label: '字段映射',
            nodeType: 'subjson.map',
            widgetValues: { mapping: '{"name":"user.name","city":"user.city","age":"user.age"}' },
          },
        },
      ],
      links: [
        { id: 'l_pick_map', source: 'n_pick', sourceHandle: 'type:VALUE:JSON', target: 'n_map', targetHandle: 'type:DATA:JSON' },
      ],
    },
  })

  ctx.log.info('sub-json-map: 已注册 3 个节点')
}
