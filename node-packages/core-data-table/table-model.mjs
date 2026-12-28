// core.data.table 的数据层：上游输入或板上原始数据 → 格式适配器 → 类型化载体 → Schema 驱动表格视图。
// 数据层函数（Schema 注册表 / 适配器 / 表格视图 / 类型化载体）全部由外壳经执行上下文 ctx.tdm 提供
// （契约 R2/BE-01：包不 import 壳源码，也不在包内另造第二份 Schema 或建表逻辑）。
// 本文件零副作用：不联网、不写盘、不读环境。

export const DEFAULT_FORMAT = 'qb'
export const DEFAULT_SCHEMA_REF = 'wq.alpha'

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isTypedCarrier(value) {
  return isPlainObject(value) && value.__carrier__ === 'aziya.geo.v1' && typeof value.schemaRef === 'string' && value.schemaRef.length > 0
}

/** 上游连线优先（INPUT / IN / DATA 任一非空即算有输入），没有再看板上数据框 */
function upstreamValue(inputs) {
  if (!isPlainObject(inputs)) return undefined
  for (const key of ['INPUT', 'IN', 'DATA']) {
    const value = inputs[key]
    if (value !== undefined && value !== null && value !== '') return value
  }
  return undefined
}

function isEmptySource(source) {
  if (source === undefined || source === null) return true
  if (typeof source === 'string') return source.trim().length === 0
  if (isPlainObject(source)) return Object.keys(source).length === 0
  return false
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/** 空数据也出表：列逐列来自 Schema，行数为 0，不抛错 */
function emptyTableView(tdm) {
  const schema = tdm.getSchema(DEFAULT_SCHEMA_REF)
  if (!schema) throw new Error(`缺少 ${DEFAULT_SCHEMA_REF} Schema`)
  const emptyCarrier = { __carrier__: 'aziya.geo.v1', schemaRef: schema.name, levels: { detail: {} } }
  const view = tdm.renderDataTable(emptyCarrier)
  return { OUT: undefined, VIEW: { schemaRef: schema.name, columns: view.columns, rows: view.rows }, ERROR: '' }
}

/**
 * 建表：返回 { OUT, VIEW, ERROR }。
 * - OUT   = wq.alpha 类型化载体（空数据时为 undefined）
 * - VIEW  = { schemaRef, columns: [{name,type}], rows }（板直接渲染这一份）
 * - ERROR = 可读错误文案（合规时为空串）
 */
export function runDataTable(inputs = {}, widgets = {}, ctx = {}) {
  const tdm = ctx && ctx.tdm
  if (!tdm || typeof tdm.getSchema !== 'function' || typeof tdm.adapt !== 'function' || typeof tdm.renderDataTable !== 'function') {
    return { OUT: undefined, VIEW: undefined, ERROR: '宿主未提供统一数据底座（ctx.tdm），无法建表' }
  }
  try {
    const fromUpstream = upstreamValue(inputs)
    const widgetRaw = widgets && widgets.raw !== undefined ? widgets.raw : ''
    const source = fromUpstream !== undefined ? fromUpstream : widgetRaw
    if (isEmptySource(source)) return emptyTableView(tdm)

    let carrier
    if (isTypedCarrier(source)) {
      carrier = source
    } else {
      let payload = source
      if (typeof source === 'string') {
        try {
          payload = JSON.parse(source)
        } catch (error) {
          throw new Error(`原始数据不是合法 JSON：${messageOf(error)}`)
        }
      }
      const format = String((widgets && widgets.format) || DEFAULT_FORMAT)
      carrier = tdm.adapt(format, payload)
      // 血缘：本节点把某格式裸行适配成 Schema 载体时记下「来源适配器 → 本节点」；
      // 取不到 recordLineage（旧宿主/旧测试）就跳过，不阻断建表。
      if (typeof tdm.recordLineage === 'function') {
        const at = Date.now()
        tdm.recordLineage(carrier, { adapter: format, at })
        tdm.recordLineage(carrier, { node: '表格预览', at })
      }
    }
    const view = tdm.renderDataTable(carrier)
    return {
      OUT: carrier,
      VIEW: { schemaRef: carrier.schemaRef, columns: view.columns, rows: view.rows },
      ERROR: '',
    }
  } catch (error) {
    return { OUT: undefined, VIEW: undefined, ERROR: messageOf(error) }
  }
}
