/**
 * pure-fn —— 三个默认纯函数新需求只靠节点包实现（不改壳）：
 *   pure.date-format   日期格式化（UTC/local，token：YYYY MM DD HH mm ss SSS）
 *   pure.text-template 字符串模板（{{路径}} 取 DATA 字段；缺字段 empty/keep/error）
 *   pure.json-pick     JSON 取值（a.b[1].c 路径；给 fallback 与 FOUND/TYPE）
 * 顶层零副作用；只用参数与上游数据算结果，不联网、不写盘、不读文件。
 */

function pad(value, width) {
  return String(value).padStart(width, '0')
}

function parseDateInput(raw) {
  const text = raw == null ? '' : String(raw).trim()
  if (!text) return new Date()
  if (/^-?\d+$/.test(text)) {
    const ms = Number(text)
    if (!Number.isFinite(ms)) throw new Error(`日期时间戳无效：${text}`)
    return new Date(ms)
  }
  const date = new Date(text)
  if (Number.isNaN(date.getTime())) throw new Error(`日期无法解析：${text}`)
  return date
}

function formatDate(date, pattern, timezone) {
  const local = String(timezone || 'UTC') === 'local'
  const parts = {
    YYYY: pad(local ? date.getFullYear() : date.getUTCFullYear(), 4),
    MM: pad((local ? date.getMonth() : date.getUTCMonth()) + 1, 2),
    DD: pad(local ? date.getDate() : date.getUTCDate(), 2),
    HH: pad(local ? date.getHours() : date.getUTCHours(), 2),
    mm: pad(local ? date.getMinutes() : date.getUTCMinutes(), 2),
    ss: pad(local ? date.getSeconds() : date.getUTCSeconds(), 2),
    SSS: pad(local ? date.getMilliseconds() : date.getUTCMilliseconds(), 3),
  }
  return String(pattern || 'YYYY-MM-DD HH:mm:ss').replace(/YYYY|MM|DD|HH|mm|ss|SSS/g, (token) => parts[token])
}

function parseDataInput(raw) {
  if (raw == null || raw === '') return {}
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' ? parsed : { value: parsed }
    } catch {
      return { value: raw }
    }
  }
  if (typeof raw === 'object') return raw
  return { value: raw }
}

function lookupPath(data, path) {
  let current = data
  for (const segment of String(path).split('.')) {
    if (current == null || typeof current !== 'object' || !(segment in current)) return { found: false }
    current = current[segment]
  }
  return { found: true, value: current }
}

function stringifyValue(value) {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function parseJsonPath(path) {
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

function typeOfValue(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

export function register(ctx) {
  ctx.registerNode({
    type: 'pure.date-format',
    title: '日期格式化',
    category: '纯函数',
    icon: 'calendar',
    description: '把日期串或时间戳格式化成指定样式，同时给出 ISO 与毫秒时间戳',
    help: [
      '## 用途',
      '纯函数日期格式化：读 DATE（ISO 日期串或毫秒时间戳；不接时取运行当时），按 pattern 输出文本，并附 ISO 与 EPOCH_MS。不联网、不写盘。',
      '',
      '## 参数',
      '- `pattern`（text，默认 `YYYY-MM-DD HH:mm:ss`）：支持 `YYYY` `MM` `DD` `HH` `mm` `ss` `SSS`。',
      '- `timezone`（select，默认 `UTC`）：`UTC` 用 UTC 分量；`local` 用本机时区分量。',
      '',
      '## 输入输出',
      '- 输入 `DATE`（STRING，`required: false`）：ISO 字符串（如 `2026-12-22T14:05:09.123Z`）或毫秒时间戳字符串；非法值抛错。',
      '- 输出 `FORMATTED`（STRING）：格式化文本；`ISO`（STRING）：`toISOString()`；`EPOCH_MS`（NUMBER）：毫秒时间戳。',
      '',
      '## 例子',
      '- `DATE="2026-12-22T14:05:09.123Z"`、`pattern="YYYY/MM/DD HH:mm:ss.SSS"`、`timezone=UTC` → `FORMATTED="2026/12/22 14:05:09.123"`。',
      '- `DATE="1797948309123"`、`pattern="YYYY-MM-DD"` → `FORMATTED="2026-12-22"`。',
    ].join('\n'),
    widgets: {
      pattern: { type: 'text', default: 'YYYY-MM-DD HH:mm:ss' },
      timezone: {
        type: 'select',
        default: 'UTC',
        options: [
          { label: 'UTC', value: 'UTC' },
          { label: '本机时区', value: 'local' },
        ],
      },
    },
    defaults: { pattern: 'YYYY-MM-DD HH:mm:ss', timezone: 'UTC' },
    inputs: { DATE: { type: 'STRING', label: '日期或时间戳', required: false } },
    outputs: {
      FORMATTED: { type: 'STRING', label: '格式化文本' },
      ISO: { type: 'STRING', label: 'ISO 时间' },
      EPOCH_MS: { type: 'NUMBER', label: '毫秒时间戳' },
    },
    execute(inputs, widgets) {
      const date = parseDateInput(inputs && inputs.DATE)
      return {
        FORMATTED: formatDate(date, widgets && widgets.pattern, widgets && widgets.timezone),
        ISO: date.toISOString(),
        EPOCH_MS: date.getTime(),
      }
    },
  })

  ctx.registerNode({
    type: 'pure.text-template',
    title: '字符串模板',
    category: '纯函数',
    icon: 'text',
    description: '按模板串替换 {{字段路径}}，给出缺失字段清单',
    help: [
      '## 用途',
      '纯函数字符串模板：拿 DATA（JSON 对象或 JSON 字符串）填充模板里的 `{{路径}}`（支持 `user.city` 点路径），返回文本与缺失字段清单。',
      '',
      '## 参数',
      '- `template`（text，默认 `你好，{{name}}！`）：模板串，占位符写作 `{{字段}}` 或 `{{user.city}}`。',
      '- `missing`（select，默认 `empty`）：缺字段处置——`empty` 替换为空串，`keep` 保留原占位符，`error` 直接抛错。',
      '',
      '## 输入输出',
      '- 输入 `DATA`（JSON，`required: false`）：数据对象，也接受 JSON 字符串；非对象按 `{ value: 原值 }` 提供。',
      '- 输出 `TEXT`（STRING）：替换后的文本；`MISSING`（JSON）：缺失字段路径数组（按出现顺序去重）。',
      '',
      '## 例子',
      '- `DATA={"name":"Aziya","user":{"city":"深圳"}}`、`template="你好 {{name}} @ {{user.city}} {{missing}}"`、`missing=keep` → `TEXT="你好 Aziya @ 深圳 {{missing}}"`、`MISSING=["missing"]`。',
      '- 同上 `missing=empty`、`template="你好 {{name}} @ {{nope}}"` → `TEXT="你好 Aziya @ "`。',
    ].join('\n'),
    widgets: {
      template: { type: 'text', default: '你好，{{name}}！' },
      missing: {
        type: 'select',
        default: 'empty',
        options: [
          { label: '替换为空串', value: 'empty' },
          { label: '保留占位符', value: 'keep' },
          { label: '抛错', value: 'error' },
        ],
      },
    },
    defaults: { template: '你好，{{name}}！', missing: 'empty' },
    inputs: { DATA: { type: 'JSON', label: '数据对象', required: false } },
    outputs: {
      TEXT: { type: 'STRING', label: '替换后的文本' },
      MISSING: { type: 'JSON', label: '缺失字段路径' },
    },
    execute(inputs, widgets) {
      const data = parseDataInput(inputs && inputs.DATA)
      const template = String((widgets && widgets.template) || '')
      const mode = String((widgets && widgets.missing) || 'empty')
      const missing = []
      const text = template.replace(/\{\{\s*([A-Za-z0-9_.$\[\]-]+)\s*\}\}/g, (_whole, path) => {
        const hit = lookupPath(data, path)
        if (hit.found) return stringifyValue(hit.value)
        if (!missing.includes(path)) missing.push(path)
        if (mode === 'keep') return `{{${path}}}`
        return ''
      })
      if (mode === 'error' && missing.length) throw new Error(`模板缺字段：${missing.join('、')}`)
      return { TEXT: text, MISSING: missing }
    },
  })

  ctx.registerNode({
    type: 'pure.json-pick',
    title: 'JSON 取值',
    category: '纯函数',
    icon: 'code',
    description: '按路径（a.b[1].c）从 JSON 取值，返回 VALUE、FOUND 与 TYPE',
    help: [
      '## 用途',
      '纯函数 JSON 取值：按 `path` 从 DATA 取嵌套值（点路径 + `[下标]`），取不到时回退 fallback 并把 FOUND 置 false。',
      '',
      '## 参数',
      '- `path`（text，默认空）：路径，如 `a.b[1].c`、`$.a.b`；空路径返回整个 DATA。',
      '- `fallback`（text，默认空）：路径缺失或 DATA 不可用时返回的兜底值（字符串）。',
      '',
      '## 输入输出',
      '- 输入 `DATA`（JSON，`required: false`）：任意 JSON 值，也接受 JSON 字符串。',
      '- 输出 `VALUE`（JSON）：取到的值或 fallback；`FOUND`（BOOLEAN）：是否取到；`TYPE`（STRING）：`object` / `array` / `string` / `number` / `boolean` / `null` / `missing`。',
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
      const data = parseDataInput(raw)
      const segments = parseJsonPath(widgets && widgets.path)
      let current = data
      for (const segment of segments) {
        if (current == null || typeof current !== 'object') return { VALUE: fallback, FOUND: false, TYPE: 'missing' }
        if (typeof segment === 'number') {
          if (!Array.isArray(current) || segment >= current.length) return { VALUE: fallback, FOUND: false, TYPE: 'missing' }
        } else if (!(segment in current)) {
          return { VALUE: fallback, FOUND: false, TYPE: 'missing' }
        }
        current = current[segment]
      }
      return { VALUE: current, FOUND: true, TYPE: typeOfValue(current) }
    },
  })

  ctx.log.info('pure-fn: 已注册 3 个纯函数节点')
}
