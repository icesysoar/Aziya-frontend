/**
 * core-code-node-pool.ts —— S12：壳级通用模块化代码节点池与编码类型闭表。
 *
 * 定位（CLAUDE.md §1「加法条款」）：壳设施层提供前后端同构的通用代码算子池，
 * 替代各包重复自研的通用前后端执行实现；具体业务节点类型、业务逻辑与私有资产
 * 仍以包内声明为唯一真相源，保持「壳设施 / 通用代码节点池 / 具体业务包」三层解耦。
 *
 * 编码类型闭表（六类，唯一白名单）：
 *   json / text / array / math / date / codec
 * 登记类型格式固定 `shell.code.<encoding>.<op>`；闭表外类型、业务命名空间、
 * 重复登记与畸形声明一律显式判红，不做猜测式兜底。
 *
 * 纪律：纯函数、确定性、入参只读、输出深度冻结；求值期零 IO / 零 DOM / 零时钟 /
 * 零随机；不导入任何包内代码或 Node 专有 API，前端画布与后端执行器共用同一份实现。
 */

/** 通用编码类型闭表（顺序即唯一真相源） */
export const CODE_NODE_ENCODING_TYPES = Object.freeze([
  'json', 'text', 'array', 'math', 'date', 'codec',
] as const)
export type CodeNodeEncodingType = (typeof CODE_NODE_ENCODING_TYPES)[number]

/** 壳保留的通用代码节点命名空间（与 shell.* 内置资产同口径） */
export const CODE_NODE_TYPE_PREFIX = 'shell.code.'
export const CODE_NODE_POOL_VERSION = 'code-node-pool.v1'

/** 通用端口类型闭表（与壳已声明端口类型同词表） */
export const CODE_NODE_PORT_TYPES = ['STRING', 'NUMBER', 'BOOLEAN', 'JSON'] as const
export type CodeNodePortType = (typeof CODE_NODE_PORT_TYPES)[number]

/** 通用参数控件词闭表（仅官方规范词） */
export const CODE_NODE_WIDGET_TYPES = ['string', 'number', 'boolean', 'select'] as const
export type CodeNodeWidgetType = (typeof CODE_NODE_WIDGET_TYPES)[number]

export interface CodeNodeWidget {
  readonly type: CodeNodeWidgetType
  readonly default?: string | number | boolean | null
  readonly options?: readonly (string | number | boolean)[]
}

export type CodeNodeExecute = (
  inputs: Readonly<Record<string, unknown>>,
  params?: Readonly<Record<string, unknown>>,
) => unknown

export interface CodeNodeTypeRegistration {
  readonly type: string
  readonly encoding: CodeNodeEncodingType
  readonly title: string
  readonly description: string
  readonly inputs?: Readonly<Record<string, CodeNodePortType>>
  readonly outputs?: Readonly<Record<string, CodeNodePortType>>
  readonly widgets?: Readonly<Record<string, CodeNodeWidget>>
  readonly execute: CodeNodeExecute
}

export interface CodeNodeSpec extends CodeNodeTypeRegistration {
  readonly op: string
  readonly inputs: Readonly<Record<string, CodeNodePortType>>
  readonly outputs: Readonly<Record<string, CodeNodePortType>>
  readonly widgets: Readonly<Record<string, CodeNodeWidget>>
}

export interface CodeNodePool {
  readonly version: typeof CODE_NODE_POOL_VERSION
  readonly types: readonly CodeNodeSpec[]
  readonly byType: Readonly<Record<string, CodeNodeSpec>>
}

const ENCODING_SET: ReadonlySet<string> = new Set(CODE_NODE_ENCODING_TYPES)
const PORT_SET: ReadonlySet<string> = new Set(CODE_NODE_PORT_TYPES)
const WIDGET_SET: ReadonlySet<string> = new Set(CODE_NODE_WIDGET_TYPES)
const KEY_RE = /^[a-z][A-Za-z0-9_]*$/
const OP_RE = /^[a-z][A-Za-z0-9]*$/
const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) {
      if (child && typeof child === 'object') deepFreeze(child)
    }
    Object.freeze(value)
  }
  return value
}

/** 静态闭表判据：仅六类通用编码能力，未知一律 false，不猜 */
export function isCodeNodeEncodingType(value: unknown): value is CodeNodeEncodingType {
  return typeof value === 'string' && ENCODING_SET.has(value)
}

function assertKeyMap(
  map: unknown,
  label: string,
  valueCheck: (v: unknown, key: string) => void,
): Readonly<Record<string, unknown>> {
  if (!isPlainObject(map)) throw new Error(`${label} 必须是普通对象`)
  for (const [key, value] of Object.entries(map)) {
    if (!KEY_RE.test(key) || FORBIDDEN_KEYS.has(key)) {
      throw new Error(`${label} 键名非法：${key}`)
    }
    valueCheck(value, key)
  }
  return deepFreeze({ ...map })
}

function normalizeSpec(raw: CodeNodeTypeRegistration): CodeNodeSpec {
  if (!isPlainObject(raw)) throw new Error('registerCodeNodeType: spec 必须是普通对象')
  const { type, encoding, title, description, inputs, outputs, widgets, execute } = raw
  if (typeof type !== 'string' || !type.startsWith(CODE_NODE_TYPE_PREFIX)) {
    throw new Error(`registerCodeNodeType: 类型必须落在通用命名空间 ${CODE_NODE_TYPE_PREFIX} 内：${String(type)}`)
  }
  if (!isCodeNodeEncodingType(encoding)) {
    throw new Error(`registerCodeNodeType: 编码类型闭表越权：${String(encoding)}`)
  }
  const tail = type.slice(CODE_NODE_TYPE_PREFIX.length)
  const dot = tail.indexOf('.')
  const typeEncoding = tail.slice(0, dot)
  const op = tail.slice(dot + 1)
  if (dot <= 0 || !ENCODING_SET.has(typeEncoding) || typeEncoding !== encoding || !OP_RE.test(op)) {
    throw new Error(`registerCodeNodeType: 编码类型闭表越权或类型形态非法：${type}（声明 ${encoding}）`)
  }
  if (typeof title !== 'string' || title.trim().length === 0) {
    throw new Error('registerCodeNodeType: title 必须是非空字符串')
  }
  if (typeof description !== 'string' || description.trim().length === 0 || description.length > 2000) {
    throw new Error('registerCodeNodeType: description 必须是 ≤2000 的非空字符串')
  }
  const checkPort = (v: unknown, key: string): void => {
    if (typeof v !== 'string' || !PORT_SET.has(v)) {
      throw new Error(`registerCodeNodeType: 端口类型闭表越权：${key}=${String(v)}`)
    }
  }
  const checkWidget = (v: unknown, key: string): void => {
    if (!isPlainObject(v) || typeof v.type !== 'string' || !WIDGET_SET.has(v.type)) {
      throw new Error(`registerCodeNodeType: 控件类型闭表越权：${key}`)
    }
    if ('default' in v && v.default !== undefined
      && !['string', 'number', 'boolean'].includes(typeof v.default) && v.default !== null) {
      throw new Error(`registerCodeNodeType: 控件默认值非法：${key}`)
    }
    if ('options' in v && v.options !== undefined
      && (!Array.isArray(v.options) || !v.options.every((o) => ['string', 'number', 'boolean'].includes(typeof o)))) {
      throw new Error(`registerCodeNodeType: 控件候选项非法：${key}`)
    }
  }
  if (typeof execute !== 'function') throw new Error('registerCodeNodeType: execute 必须是函数')
  return deepFreeze({
    type,
    encoding,
    op,
    title,
    description,
    inputs: assertKeyMap(inputs ?? {}, '端口 inputs', checkPort),
    outputs: assertKeyMap(outputs ?? {}, '端口 outputs', checkPort),
    widgets: assertKeyMap(widgets ?? {}, '控件 widgets', checkWidget),
    execute,
  }) as CodeNodeSpec
}

function buildPool(specs: readonly CodeNodeSpec[]): CodeNodePool {
  const byType: Record<string, CodeNodeSpec> = {}
  for (const spec of specs) byType[spec.type] = spec
  return deepFreeze({
    version: CODE_NODE_POOL_VERSION,
    types: [...specs],
    byType,
  }) as CodeNodePool
}

function builtin(
  encoding: CodeNodeEncodingType,
  op: string,
  title: string,
  description: string,
  inputs: Readonly<Record<string, CodeNodePortType>>,
  outputs: Readonly<Record<string, CodeNodePortType>>,
  widgets: Readonly<Record<string, CodeNodeWidget>>,
  execute: CodeNodeExecute,
): CodeNodeSpec {
  return normalizeSpec({
    type: `${CODE_NODE_TYPE_PREFIX}${encoding}.${op}`,
    encoding,
    title,
    description,
    inputs,
    outputs,
    widgets,
    execute,
  })
}

const numParam = (params: Readonly<Record<string, unknown>> | undefined, key: string, fallback: number): number => {
  const v = params?.[key]
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}
const strParam = (params: Readonly<Record<string, unknown>> | undefined, key: string, fallback: string): string => {
  const v = params?.[key]
  return typeof v === 'string' ? v : fallback
}
const asText = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v ?? null))
const asArray = (v: unknown): unknown[] => {
  if (!Array.isArray(v)) throw new Error('通用代码节点：输入必须是数组')
  return v
}

/** JSON 点分 / 数组下标只读路径取值，不沿原型链回退 */
function readJsonPath(root: unknown, source: string): unknown {
  const parts: (string | number)[] = []
  for (const m of source.matchAll(/([A-Za-z0-9_]+)|\[(\d+)\]/g)) {
    if (m[1] !== undefined) {
      if (FORBIDDEN_KEYS.has(m[1])) throw new Error('通用代码节点：非法路径段')
      parts.push(m[1])
    } else if (m[2] !== undefined) parts.push(Number(m[2]))
  }
  let cur: unknown = root
  for (const seg of parts) {
    if (!cur || typeof cur !== 'object') return undefined
    if (typeof seg === 'string') {
      if (!Object.prototype.hasOwnProperty.call(cur, seg)) return undefined
      cur = (cur as Record<string, unknown>)[seg]
    } else {
      if (!Array.isArray(cur) || seg >= cur.length) return undefined
      cur = cur[seg]
    }
  }
  return cur
}

/** 纯 UTF-8 编解码（不依赖 Node Buffer 或宿主全局对象） */
function utf8Bytes(text: string): number[] {
  const out: number[] = []
  for (let i = 0; i < text.length; i++) {
    let cp = text.charCodeAt(i)!
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < text.length) {
      const lo = text.charCodeAt(i + 1)!
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00)
        i++
      }
    }
    if (cp < 0x80) out.push(cp)
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f))
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f))
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f))
  }
  return out
}

function fromUtf8Bytes(bytes: readonly number[]): string {
  let out = ''
  for (let i = 0; i < bytes.length;) {
    const b = bytes[i]!
    let cp: number
    let len: number
    if (b < 0x80) { cp = b; len = 1 }
    else if ((b & 0xe0) === 0xc0) { cp = b & 0x1f; len = 2 }
    else if ((b & 0xf0) === 0xe0) { cp = b & 0x0f; len = 3 }
    else if ((b & 0xf8) === 0xf0) { cp = b & 0x07; len = 4 }
    else throw new Error('通用代码节点：非法 UTF-8 字节')
    if (i + len > bytes.length) throw new Error('通用代码节点：UTF-8 字节截断')
    for (let k = 1; k < len; k++) {
      const c = bytes[i + k]!
      if ((c & 0xc0) !== 0x80) throw new Error('通用代码节点：非法 UTF-8 续字节')
      cp = (cp << 6) | (c & 0x3f)
    }
    i += len
    if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) throw new Error('通用代码节点：非法 Unicode 码点')
    out += cp <= 0xffff
      ? String.fromCharCode(cp)
      : String.fromCharCode(0xd800 + ((cp - 0x10000) >> 10), 0xdc00 + ((cp - 0x10000) & 0x3ff))
  }
  return out
}

function base64Encode(text: string): string {
  const bytes = utf8Bytes(text)
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    out += B64_CHARS[a >> 2]! + B64_CHARS[((a & 3) << 4) | ((b ?? 0) >> 4)]!
    out += b === undefined ? '=' : B64_CHARS[((b & 15) << 2) | ((c ?? 0) >> 6)]!
    out += c === undefined ? '=' : B64_CHARS[c & 63]!
  }
  return out
}

function base64Decode(text: string): string {
  const clean = text.replace(/\s+/g, '')
  if (clean.length % 4 !== 0) throw new Error('通用代码节点：非法 base64 长度')
  const bytes: number[] = []
  for (let i = 0; i < clean.length; i += 4) {
    const quad = clean.slice(i, i + 4)
    const pad = (quad.match(/=+$/)?.[0].length ?? 0)
    if (pad > 2 || /[^A-Za-z0-9+/=]/.test(quad) || quad.indexOf('=') !== -1 && quad.indexOf('=') !== 4 - pad) {
      throw new Error('通用代码节点：非法 base64 字符')
    }
    const n = [0, 1, 2, 3].map((k) => (quad[k] === '=' ? 0 : B64_CHARS.indexOf(quad[k]!)))
    if (n.some((v) => v < 0)) throw new Error('通用代码节点：非法 base64 字符')
    const triple = (n[0]! << 18) | (n[1]! << 12) | (n[2]! << 6) | n[3]!
    bytes.push((triple >> 16) & 0xff)
    if (pad < 2) bytes.push((triple >> 8) & 0xff)
    if (pad < 1) bytes.push(triple & 0xff)
  }
  return fromUtf8Bytes(bytes)
}

const HEX = '0123456789abcdef'
const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n))
const pad3 = (n: number): string => (n < 10 ? `00${n}` : n < 100 ? `0${n}` : String(n))

function formatUtc(ms: number, pattern: string): string {
  const d = new Date(ms)
  const map: Record<string, string> = {
    YYYY: String(d.getUTCFullYear()).padStart(4, '0'),
    MM: pad2(d.getUTCMonth() + 1),
    DD: pad2(d.getUTCDate()),
    HH: pad2(d.getUTCHours()),
    mm: pad2(d.getUTCMinutes()),
    ss: pad2(d.getUTCSeconds()),
    SSS: pad3(d.getUTCMilliseconds()),
  }
  return pattern.replace(/YYYY|MM|DD|HH|mm|ss|SSS/g, (token) => map[token] ?? token)
}

/** 内置通用能力池：六类编码各含纯函数算子，前后端共享同一份实现 */
const BUILTIN_SPECS: readonly CodeNodeSpec[] = [
  builtin('json', 'stringify', 'JSON 序列化', '把 JSON 值序列化为字符串，可指定缩进',
    { value: 'JSON' }, { text: 'STRING' },
    { indent: { type: 'number', default: 0 } },
    (inputs, params) => ({
      text: JSON.stringify(inputs.value ?? null, null, Math.min(8, Math.max(0, Math.trunc(numParam(params, 'indent', 0))))),
    })),
  builtin('json', 'parse', 'JSON 解析', '把 JSON 字符串解析为值，非法 JSON 显式报错',
    { text: 'STRING' }, { value: 'JSON' }, {},
    (inputs) => ({ value: JSON.parse(asText(inputs.text)) as unknown })),
  builtin('json', 'path', 'JSON 路径取值', '按点分与数组下标只读提取 JSON 子值',
    { value: 'JSON' }, { result: 'JSON' },
    { path: { type: 'string', default: '' } },
    (inputs, params) => {
      const hit = readJsonPath(inputs.value, strParam(params, 'path', ''))
      return { result: hit === undefined ? null : hit }
    }),

  builtin('text', 'trim', '文本去空白', '去除首尾空白字符',
    { text: 'STRING' }, { text: 'STRING' }, {},
    (inputs) => ({ text: asText(inputs.text).trim() })),
  builtin('text', 'split', '文本切分', '按字面分隔符切分为数组',
    { text: 'STRING' }, { items: 'JSON' },
    { separator: { type: 'string', default: ',' } },
    (inputs, params) => {
      const sep = strParam(params, 'separator', ',')
      if (sep.length === 0) throw new Error('通用代码节点：分隔符不能为空')
      return { items: asText(inputs.text).split(sep) }
    }),
  builtin('text', 'join', '文本拼接', '把数组项按字面分隔符拼为字符串',
    { items: 'JSON' }, { text: 'STRING' },
    { separator: { type: 'string', default: ',' } },
    (inputs, params) => ({ text: asArray(inputs.items).map(asText).join(strParam(params, 'separator', ',')) })),
  builtin('text', 'replace', '文本替换', '按字面匹配全量替换，不解释正则',
    { text: 'STRING' }, { text: 'STRING' },
    { from: { type: 'string', default: '' }, to: { type: 'string', default: '' } },
    (inputs, params) => {
      const from = strParam(params, 'from', '')
      if (from.length === 0) throw new Error('通用代码节点：被替换串不能为空')
      return { text: asText(inputs.text).split(from).join(strParam(params, 'to', '')) }
    }),

  builtin('array', 'unique', '数组去重', '按值去重并保持首次出现顺序',
    { items: 'JSON' }, { items: 'JSON' }, {},
    (inputs) => {
      const seen = new Set<string>()
      const out: unknown[] = []
      for (const item of asArray(inputs.items)) {
        const key = typeof item === 'string' ? `s:${item}`
          : typeof item === 'number' ? `n:${item}`
            : typeof item === 'boolean' ? `b:${item}` : `j:${JSON.stringify(item ?? null)}`
        if (!seen.has(key)) { seen.add(key); out.push(item) }
      }
      return { items: out }
    }),
  builtin('array', 'flatten', '数组展平', '按指定层数展平嵌套数组',
    { items: 'JSON' }, { items: 'JSON' },
    { depth: { type: 'number', default: 1 } },
    (inputs, params) => {
      const depth = Math.min(8, Math.max(0, Math.trunc(numParam(params, 'depth', 1))))
      const flatten = (list: readonly unknown[], level: number): unknown[] => {
        const out: unknown[] = []
        for (const item of list) {
          if (level > 0 && Array.isArray(item)) out.push(...flatten(item, level - 1))
          else out.push(item)
        }
        return out
      }
      return { items: flatten(asArray(inputs.items), depth) }
    }),
  builtin('array', 'slice', '数组切片', '按起始下标与数量截取数组',
    { items: 'JSON' }, { items: 'JSON' },
    { start: { type: 'number', default: 0 }, count: { type: 'number', default: -1 } },
    (inputs, params) => {
      const list = asArray(inputs.items)
      const start = Math.max(0, Math.trunc(numParam(params, 'start', 0)))
      const count = numParam(params, 'count', -1)
      return { items: count < 0 ? list.slice(start) : list.slice(start, start + Math.trunc(count)) }
    }),

  builtin('math', 'sum', '数值求和', '对数组中的有限数值求和',
    { items: 'JSON' }, { value: 'NUMBER' }, {},
    (inputs) => ({
      value: asArray(inputs.items).reduce<number>((acc, item) => {
        if (typeof item !== 'number' || !Number.isFinite(item)) throw new Error('通用代码节点：求和项必须是有限数值')
        return acc + item
      }, 0),
    })),
  builtin('math', 'clamp', '数值夹取', '把数值限制在闭区间内',
    { value: 'NUMBER' }, { value: 'NUMBER' },
    { min: { type: 'number', default: 0 }, max: { type: 'number', default: 1 } },
    (inputs, params) => {
      const v = inputs.value
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('通用代码节点：输入必须是有限数值')
      const min = numParam(params, 'min', 0)
      const max = numParam(params, 'max', 1)
      if (min > max) throw new Error('通用代码节点：min 不能大于 max')
      return { value: Math.min(max, Math.max(min, v)) }
    }),
  builtin('math', 'round', '数值舍入', '按小数位数四舍五入',
    { value: 'NUMBER' }, { value: 'NUMBER' },
    { digits: { type: 'number', default: 0 } },
    (inputs, params) => {
      const v = inputs.value
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('通用代码节点：输入必须是有限数值')
      const digits = Math.min(12, Math.max(0, Math.trunc(numParam(params, 'digits', 0))))
      return { value: Number(v.toFixed(digits)) }
    }),

  builtin('date', 'format', '时间戳格式化', '以 UTC 口径把毫秒时间戳格式化为文本，不读系统时钟',
    { timestamp: 'NUMBER' }, { text: 'STRING' },
    { pattern: { type: 'string', default: 'YYYY-MM-DDTHH:mm:ssZ' } },
    (inputs, params) => {
      const ms = inputs.timestamp
      if (typeof ms !== 'number' || !Number.isFinite(ms)) throw new Error('通用代码节点：时间戳必须是有限数值')
      return { text: formatUtc(ms, strParam(params, 'pattern', 'YYYY-MM-DDTHH:mm:ssZ')) }
    }),
  builtin('date', 'parse', 'ISO 日期解析', '把严格 UTC ISO 文本解析为毫秒时间戳',
    { text: 'STRING' }, { timestamp: 'NUMBER' }, {},
    (inputs) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?Z$/.exec(asText(inputs.text))
      if (!m) throw new Error('通用代码节点：日期必须是 UTC ISO 格式 YYYY-MM-DDTHH:mm:ss[.SSS]Z')
      const [y, mo, d, h, mi, s, ms] = [1, 2, 3, 4, 5, 6, 7].map((i) => (m[i] ? Number(m[i]) : 0))
      const ts = Date.UTC(y!, mo! - 1, d!, h!, mi!, s!, ms)
      const check = new Date(ts)
      if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo! - 1 || check.getUTCDate() !== d
        || check.getUTCHours() !== h || check.getUTCMinutes() !== mi || check.getUTCSeconds() !== s) {
        throw new Error('通用代码节点：非法日期')
      }
      return { timestamp: ts }
    }),

  builtin('codec', 'base64Encode', 'Base64 编码', '把文本按 UTF-8 编码为 Base64',
    { text: 'STRING' }, { text: 'STRING' }, {},
    (inputs) => ({ text: base64Encode(asText(inputs.text)) })),
  builtin('codec', 'base64Decode', 'Base64 解码', '把 Base64 文本按 UTF-8 解码',
    { text: 'STRING' }, { text: 'STRING' }, {},
    (inputs) => ({ text: base64Decode(asText(inputs.text)) })),
  builtin('codec', 'urlEncode', 'URL 编码', '按 UTF-8 百分号编码文本',
    { text: 'STRING' }, { text: 'STRING' }, {},
    (inputs) => ({ text: encodeURIComponent(asText(inputs.text)) })),
  builtin('codec', 'urlDecode', 'URL 解码', '解码 UTF-8 百分号编码文本',
    { text: 'STRING' }, { text: 'STRING' }, {},
    (inputs) => ({ text: decodeURIComponent(asText(inputs.text)) })),
  builtin('codec', 'hexEncode', '十六进制编码', '把文本按 UTF-8 编码为小写十六进制',
    { text: 'STRING' }, { text: 'STRING' }, {},
    (inputs) => ({
      text: utf8Bytes(asText(inputs.text)).map((b) => HEX[b >> 4]! + HEX[b & 15]!).join(''),
    })),
  builtin('codec', 'hexDecode', '十六进制解码', '把小写或大写十六进制按 UTF-8 解码',
    { text: 'STRING' }, { text: 'STRING' }, {},
    (inputs) => {
      const hex = asText(inputs.text).replace(/\s+/g, '')
      if (hex.length % 2 !== 0 || /[^0-9a-fA-F]/.test(hex)) throw new Error('通用代码节点：非法十六进制文本')
      const bytes: number[] = []
      for (let i = 0; i < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16))
      return { text: fromUtf8Bytes(bytes) }
    }),
]

export const BUILTIN_CODE_NODE_POOL: CodeNodePool = buildPool(BUILTIN_SPECS)

/** 取内置通用代码节点池的确定性快照（深冻结，无共享可变状态） */
export function createCodeNodePool(): CodeNodePool {
  return BUILTIN_CODE_NODE_POOL
}

/** 静态闭表判据：类型必须在池内且属于通用编码闭表；未知一律 false */
export function isRegisteredCodeNodeType(type: unknown, pool: CodeNodePool = BUILTIN_CODE_NODE_POOL): boolean {
  return typeof type === 'string'
    && isCodeNodeEncodingType(type.slice(CODE_NODE_TYPE_PREFIX.length).split('.')[0])
    && Object.prototype.hasOwnProperty.call(pool.byType, type)
}

/**
 * 纯函数登记一个通用代码节点类型：返回全新深冻结池，不改任何既有池。
 * 只接受 `shell.code.<闭表编码>.<op>` 形态，业务命名空间与闭表外编码一律判红。
 */
export function registerCodeNodeType(
  spec: CodeNodeTypeRegistration,
  pool: CodeNodePool = BUILTIN_CODE_NODE_POOL,
): CodeNodePool {
  const normalized = normalizeSpec(spec)
  if (Object.prototype.hasOwnProperty.call(pool.byType, normalized.type)) {
    throw new Error(`registerCodeNodeType: 重复登记通用代码节点类型「${normalized.type}」`)
  }
  return buildPool([...pool.types, normalized])
}

/** 按类型执行通用代码节点（前后端同构纯函数；未登记类型显式判红） */
export function executeCodeNodeType(
  type: string,
  inputs: Readonly<Record<string, unknown>>,
  params: Readonly<Record<string, unknown>> = {},
  pool: CodeNodePool = BUILTIN_CODE_NODE_POOL,
): unknown {
  if (!isRegisteredCodeNodeType(type, pool)) {
    throw new Error(`executeCodeNodeType: 未登记的通用代码节点类型「${String(type)}」`)
  }
  return pool.byType[type]!.execute(inputs, params)
}
