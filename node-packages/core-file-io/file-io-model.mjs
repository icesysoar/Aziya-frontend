// core.file.read / core.file.write 的数据层：
// 读文件：ctx.files.readText 取原文 → qb 适配器翻成 wq.alpha 类型化载体并记血缘（或纯文本原文）。
// 写结果：把上游类型化载体/普通 JSON/文本原文按 json/csv/text 序列化 → ctx.files.writeText 落盘。
// 数据底座 tdm 与文件读写口 files 全部由外壳经执行上下文 ctx 注入（契约 R2/BE-01），包内不另造 Schema / 序列化口径。
// 本文件零副作用：不联网、不直接读盘、不读环境。

export const READ_FORMATS = ['qb', 'text']
export const WRITE_FORMATS = ['json', 'csv', 'text']

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isTypedCarrier(value) {
  return isPlainObject(value) && value.__carrier__ === 'aziya.geo.v1' && typeof value.schemaRef === 'string' && value.schemaRef.length > 0
}

function readError(message, path = '', text = '') {
  return { DATA: undefined, TEXT: text, PATH: path, ERROR: message }
}

/**
 * 读文件：返回 { DATA, TEXT, PATH, ERROR }。
 * - DATA  = wq.alpha 类型化载体（format=qb 且适配成功；format=text 时为 undefined）
 * - TEXT  = 文件原文（读成功即原样保留，适配失败时仍可当文本消费）
 * - PATH  = 实际读取路径
 * - ERROR = 可读错误文案（成功为空串）
 */
export async function runFileRead(widgets = {}, ctx = {}) {
  const files = ctx && ctx.files
  if (!files || typeof files.readText !== 'function') {
    return readError('宿主未提供文件读写能力（ctx.files），无法读文件')
  }
  const path = String(widgets && widgets.path !== undefined && widgets.path !== null ? widgets.path : '').trim()
  if (!path) return readError('请填写文件路径')
  let text
  try {
    text = await files.readText(path)
  } catch (error) {
    return readError(`读取失败：${messageOf(error)}`, path)
  }
  if (typeof text !== 'string') {
    return readError(`读取失败或文件不存在：${path}`, path)
  }
  const format = String((widgets && widgets.format) || 'qb')
  if (format === 'text') {
    return { DATA: undefined, TEXT: text, PATH: path, ERROR: '' }
  }
  try {
    let payload = JSON.parse(text)
    if (Array.isArray(payload)) {
      if (payload.length === 1) payload = payload[0]
      else throw new Error('qb 适配需要单条 WQ 因子行对象（数组只能含 1 条）')
    }
    const tdm = ctx && ctx.tdm
    if (!tdm || typeof tdm.adapt !== 'function') {
      throw new Error('宿主未提供统一数据底座（ctx.tdm），无法适配')
    }
    const carrier = tdm.adapt(format, payload)
    if (typeof tdm.recordLineage === 'function') {
      const at = Date.now()
      tdm.recordLineage(carrier, { adapter: format, at })
      tdm.recordLineage(carrier, { node: '读文件', at })
    }
    return { DATA: carrier, TEXT: text, PATH: path, ERROR: '' }
  } catch (error) {
    return readError(messageOf(error), path, text)
  }
}

/** 从类型化载体取表格视图（优先外壳 tdm.renderDataTable；缺省按 detail 层兜底） */
function carrierTable(carrier, tdm) {
  if (tdm && typeof tdm.renderDataTable === 'function') {
    const view = tdm.renderDataTable(carrier)
    return {
      columns: (view.columns || []).map((c) => ({ name: c.name, type: c.type })),
      rows: view.rows || [],
    }
  }
  const detail = (carrier.levels && carrier.levels.detail) || {}
  const indices = Object.keys(detail).map(Number).filter((n) => Number.isInteger(n) && n >= 0).sort((a, b) => a - b)
  const rows = indices.map((i) => ({ ...(isPlainObject(detail[i]) ? detail[i] : {}) }))
  const names = []
  for (const row of rows) for (const key of Object.keys(row)) if (!names.includes(key)) names.push(key)
  return { columns: names.map((name) => ({ name, type: 'string' })), rows }
}

function csvCell(value) {
  if (value === undefined || value === null) return ''
  const raw = typeof value === 'object' ? JSON.stringify(value) : String(value)
  return /[",\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw
}

function toCsv(columns, rows) {
  const header = columns.map((col) => csvCell(col.name)).join(',')
  const lines = rows.map((row) => columns.map((col) => csvCell(row[col.name])).join(','))
  return `${[header, ...lines].join('\n')}\n`
}

/** 按 format 生成要落盘的文本；没有可写内容时抛可读错误 */
export function buildWriteContent(inputs = {}, format = 'json', tdm = null) {
  const src = isPlainObject(inputs) ? inputs : {}
  if (format === 'text') {
    if (typeof src.TEXT === 'string') return src.TEXT
    if (typeof src.DATA === 'string') return src.DATA
    if (src.DATA !== undefined && src.DATA !== null) return JSON.stringify(src.DATA, null, 2)
    throw new Error('没有可写出的内容（TEXT 与 DATA 均为空）')
  }
  let data = src.DATA
  if (data === undefined || data === null || data === '') data = src.TEXT
  if (data === undefined || data === null || data === '') {
    throw new Error('没有可写出的内容（上游 DATA 为空）')
  }
  if (format === 'json') {
    if (isTypedCarrier(data)) {
      const view = carrierTable(data, tdm)
      const payload = view.rows.length === 1 ? view.rows[0] : view.rows
      return JSON.stringify(payload, null, 2)
    }
    if (typeof data === 'string') {
      let parsed
      try { parsed = JSON.parse(data) } catch (error) { throw new Error(`DATA 不是合法 JSON：${messageOf(error)}`) }
      return JSON.stringify(parsed, null, 2)
    }
    return JSON.stringify(data, null, 2)
  }
  if (format === 'csv') {
    let columns = []
    let rows = []
    if (isTypedCarrier(data)) {
      const view = carrierTable(data, tdm)
      columns = view.columns.map((c) => ({ name: c.name, type: c.type }))
      rows = view.rows
    } else if (Array.isArray(data)) {
      rows = data.map((v) => (isPlainObject(v) ? v : { value: v }))
    } else if (isPlainObject(data)) {
      rows = [data]
    } else {
      throw new Error('CSV 需要对象 / 数组 / 类型化载体数据')
    }
    if (!columns.length && rows.length) columns = Object.keys(rows[0]).map((name) => ({ name, type: 'string' }))
    if (!columns.length) throw new Error('CSV 没有可写出的列')
    return toCsv(columns, rows)
  }
  throw new Error(`不支持的写出格式：${format}`)
}

/**
 * 写结果：返回 { OUT, ERROR }。
 * - OUT   = { path, bytes, format }（写入成功时的落盘回执）
 * - ERROR = 可读错误文案（成功为空串）
 */
export async function runFileWrite(inputs = {}, widgets = {}, ctx = {}) {
  const files = ctx && ctx.files
  if (!files || typeof files.writeText !== 'function') {
    return { OUT: undefined, ERROR: '宿主未提供文件写能力（ctx.files），无法写文件' }
  }
  const path = String(widgets && widgets.path !== undefined && widgets.path !== null ? widgets.path : '').trim()
  if (!path) return { OUT: undefined, ERROR: '请填写目标文件路径' }
  const format = String((widgets && widgets.format) || 'json')
  try {
    const content = buildWriteContent(inputs, format, ctx && ctx.tdm)
    const result = await files.writeText(path, content)
    return {
      OUT: {
        path: (result && result.path) || path,
        bytes: result && typeof result.bytes === 'number' ? result.bytes : content.length,
        format,
      },
      ERROR: '',
    }
  } catch (error) {
    return { OUT: undefined, ERROR: messageOf(error) }
  }
}
