/**
 * core-code-node-pool.test.ts —— S12 单票：壳级通用模块化代码节点池与编码类型闭表。
 *
 * ① 编码类型闭表唯一且完整（JSON / 文本 / 数组 / 数学 / 日期 / 编解码）；
 * ② registerCodeNodeType 只登记通用命名空间下的闭表编码能力，越权/重复/畸形一律判红；
 * ③ 前后端同构纯执行：六类通用能力逐族可执行、确定性、入参只读；
 * ④ 三层解耦：零业务节点类型硬编码、零包目录依赖、求值期零写盘 / 联网 / 定时 / 随机。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CODE_NODE_ENCODING_TYPES,
  CODE_NODE_TYPE_PREFIX,
  createCodeNodePool,
  executeCodeNodeType,
  isCodeNodeEncodingType,
  isRegisteredCodeNodeType,
  registerCodeNodeType,
  type CodeNodeEncodingType,
  type CodeNodePool,
  type CodeNodeTypeRegistration,
} from './core-code-node-pool.ts'

const ENCODINGS: readonly CodeNodeEncodingType[] = [
  'json', 'text', 'array', 'math', 'date', 'codec',
]

const customSpec = (): CodeNodeTypeRegistration => ({
  type: 'shell.code.json.custom',
  encoding: 'json',
  title: '通用 JSON 自检',
  description: '仅用于验证闭表扩展的通用能力',
  inputs: { value: 'JSON' },
  outputs: { value: 'JSON' },
  widgets: { flag: { type: 'boolean', default: true } },
  execute: (inputs) => ({ value: inputs.value }),
})

function parseSpec(source: string): CodeNodeTypeRegistration {
  return {
    type: 'shell.code.text.custom',
    encoding: 'text',
    title: '自定义文本算子',
    description: source,
    inputs: { text: 'STRING' },
    outputs: { text: 'STRING' },
    widgets: {},
    execute: (inputs, params) => ({ text: `${String(inputs.text)}${String(params?.suffix ?? '')}` }),
  }
}

describe('S12 core-code-node-pool：通用代码节点池与编码类型闭表', () => {
  it('编码类型闭表', () => {
    // 1. 闭表本身：顺序、冻结、判据唯一
    expect(CODE_NODE_ENCODING_TYPES).toEqual([...ENCODINGS])
    expect(Object.isFrozen(CODE_NODE_ENCODING_TYPES)).toBe(true)
    expect(CODE_NODE_TYPE_PREFIX).toBe('shell.code.')
    for (const enc of ENCODINGS) expect(isCodeNodeEncodingType(enc)).toBe(true)
    for (const bad of ['business', 'fs', 'network', 'JSON', '', null, 1, undefined]) {
      expect(isCodeNodeEncodingType(bad), String(bad)).toBe(false)
    }

    // 2. 内置池覆盖六类通用能力，深冻结、确定性重建
    const pool: CodeNodePool = createCodeNodePool()
    expect(pool.version).toBe('code-node-pool.v1')
    expect(Object.isFrozen(pool)).toBe(true)
    expect(Object.isFrozen(pool.types)).toBe(true)
    expect(Object.isFrozen(pool.byType)).toBe(true)
    expect(pool.types.length).toBeGreaterThanOrEqual(12)
    expect(createCodeNodePool()).toEqual(pool)
    expect(new Set(pool.types.map((t) => t.encoding))).toEqual(new Set(ENCODINGS))
    for (const spec of pool.types) {
      expect(spec.type.startsWith(CODE_NODE_TYPE_PREFIX), spec.type).toBe(true)
      expect(ENCODINGS, spec.type).toContain(spec.encoding)
      expect(spec.type).toBe(`${CODE_NODE_TYPE_PREFIX}${spec.encoding}.${spec.op}`)
      expect(spec.title.length).toBeGreaterThan(0)
      expect(spec.description.length).toBeGreaterThan(0)
      expect(Object.isFrozen(spec)).toBe(true)
      expect(Object.isFrozen(spec.inputs)).toBe(true)
      expect(Object.isFrozen(spec.outputs)).toBe(true)
      expect(Object.isFrozen(spec.widgets)).toBe(true)
      expect(typeof spec.execute).toBe('function')
      expect(isRegisteredCodeNodeType(spec.type, pool)).toBe(true)
      expect(pool.byType[spec.type]).toBe(spec)
    }
    expect(isRegisteredCodeNodeType('shell.code.json.unknown', pool)).toBe(false)
    expect(isRegisteredCodeNodeType('acme.plan', pool)).toBe(false)
    expect(isRegisteredCodeNodeType(null, pool)).toBe(false)

    // 3. registerCodeNodeType 只放通用能力，越权/重复/畸形一律显式判红
    const spec = customSpec()
    const before = JSON.stringify(pool.types.map((t) => t.type))
    const extended = registerCodeNodeType(spec, pool)
    expect(extended).not.toBe(pool)
    expect(extended.types).toHaveLength(pool.types.length + 1)
    expect(extended.byType['shell.code.json.custom']?.encoding).toBe('json')
    expect(Object.isFrozen(extended)).toBe(true)
    expect(Object.isFrozen(extended.types)).toBe(true)
    expect(Object.isFrozen(extended.byType)).toBe(true)
    expect(JSON.stringify(pool.types.map((t) => t.type))).toBe(before)
    expect(() => registerCodeNodeType(spec, extended)).toThrow(/重复/)
    const standalone = registerCodeNodeType(spec)
    expect(standalone.types).toHaveLength(pool.types.length + 1)
    expect(standalone.byType['shell.code.json.custom']).toBeDefined()

    // 编码类型越权
    expect(() => registerCodeNodeType({ ...spec, encoding: 'business' as CodeNodeEncodingType }, pool)).toThrow(/编码类型闭表/)
    expect(() => registerCodeNodeType({ ...spec, type: 'shell.code.business.run' }, pool)).toThrow(/编码类型闭表/)
    // 命名空间越权：类型前缀、编码段与声明编码必须一致；业务类型名不硬编码也能拦住
    expect(() => registerCodeNodeType({ ...spec, type: 'shell.code.text.custom' }, pool)).toThrow(/编码类型闭表/)
    expect(() => registerCodeNodeType({ ...spec, type: 'acme.plan' }, pool)).toThrow(/通用命名空间/)
    expect(() => registerCodeNodeType({ ...spec, type: 'shell.code.json.Custom' }, pool)).toThrow()
    expect(() => registerCodeNodeType({ ...spec, type: 'shell.code.json.parse' }, pool)).toThrow(/重复/)
    // 形状与契约判红
    expect(() => registerCodeNodeType(null as unknown as CodeNodeTypeRegistration, pool)).toThrow(/普通对象/)
    expect(() => registerCodeNodeType({ ...spec, title: '' }, pool)).toThrow(/title/)
    expect(() => registerCodeNodeType({ ...spec, description: '' }, pool)).toThrow(/description/)
    expect(() => registerCodeNodeType({ ...spec, execute: undefined as unknown as CodeNodeTypeRegistration['execute'] }, pool)).toThrow(/execute/)
    expect(() => registerCodeNodeType({ ...spec, inputs: { bad: 'BLOB' as never } }, pool)).toThrow(/端口/)
    expect(() => registerCodeNodeType({ ...spec, widgets: { w: { type: 'rawHtml' as never } } }, pool)).toThrow(/控件/)
    expect(registerCodeNodeType(parseSpec('x'), extended).types).toHaveLength(extended.types.length + 1)

    // 4. 六类通用能力前后端同构纯执行（无 IO / 时钟 / 随机）
    expect(executeCodeNodeType('shell.code.json.stringify', { value: { a: 1 } })).toEqual({ text: '{"a":1}' })
    expect(executeCodeNodeType('shell.code.json.parse', { text: '{"a":1}' })).toEqual({ value: { a: 1 } })
    expect(executeCodeNodeType('shell.code.json.path', { value: { a: { b: [10, 20] } } }, { path: 'a.b[1]' })).toEqual({ result: 20 })
    expect(executeCodeNodeType('shell.code.text.trim', { text: '  hi  ' })).toEqual({ text: 'hi' })
    expect(executeCodeNodeType('shell.code.text.split', { text: 'a,b,c' }, { separator: ',' })).toEqual({ items: ['a', 'b', 'c'] })
    expect(executeCodeNodeType('shell.code.text.join', { items: ['a', 'b'] }, { separator: '-' })).toEqual({ text: 'a-b' })
    expect(executeCodeNodeType('shell.code.text.replace', { text: 'a-b-a' }, { from: 'a', to: 'x' })).toEqual({ text: 'x-b-x' })
    expect(executeCodeNodeType('shell.code.array.unique', { items: [1, 2, 1, 3, 2] })).toEqual({ items: [1, 2, 3] })
    expect(executeCodeNodeType('shell.code.array.flatten', { items: [1, [2, [3]]] }, { depth: 2 })).toEqual({ items: [1, 2, 3] })
    expect(executeCodeNodeType('shell.code.array.slice', { items: [1, 2, 3, 4] }, { start: 1, count: 2 })).toEqual({ items: [2, 3] })
    expect(executeCodeNodeType('shell.code.math.sum', { items: [1, 2, 3.5] })).toEqual({ value: 6.5 })
    expect(executeCodeNodeType('shell.code.math.clamp', { value: 9 }, { min: 0, max: 5 })).toEqual({ value: 5 })
    expect(executeCodeNodeType('shell.code.math.round', { value: 1.2345 }, { digits: 2 })).toEqual({ value: 1.23 })
    const ts = 1700000000000
    const formatted = executeCodeNodeType('shell.code.date.format', { timestamp: ts }) as { text: string }
    expect(formatted.text).toBe('2023-11-14T22:13:20Z')
    expect(executeCodeNodeType('shell.code.date.parse', { text: formatted.text })).toEqual({ timestamp: ts })
    const unicode = '中文🚀a+b/c?=1'
    const b64 = (executeCodeNodeType('shell.code.codec.base64Encode', { text: unicode }) as { text: string }).text
    expect(executeCodeNodeType('shell.code.codec.base64Decode', { text: b64 })).toEqual({ text: unicode })
    const url = (executeCodeNodeType('shell.code.codec.urlEncode', { text: unicode }) as { text: string }).text
    expect(executeCodeNodeType('shell.code.codec.urlDecode', { text: url })).toEqual({ text: unicode })
    const hex = (executeCodeNodeType('shell.code.codec.hexEncode', { text: unicode }) as { text: string }).text
    expect(executeCodeNodeType('shell.code.codec.hexDecode', { text: hex })).toEqual({ text: unicode })
    expect(() => executeCodeNodeType('shell.code.json.parse', { text: '{oops' })).toThrow()
    expect(() => executeCodeNodeType('shell.code.json.unknown', {})).toThrow(/未登记/)
    expect(() => executeCodeNodeType('acme.plan', {})).toThrow(/未登记/)
    expect(executeCodeNodeType('shell.code.json.custom', { value: { ok: true } }, {}, extended)).toEqual({ value: { ok: true } })
    // 确定性与入参只读
    const payload = { text: '  a,b  ' }
    const snapshot = JSON.stringify(payload)
    expect(executeCodeNodeType('shell.code.text.split', payload, { separator: ',' })).toEqual({ items: ['  a', 'b  '] })
    expect(JSON.stringify(payload)).toBe(snapshot)
    expect(executeCodeNodeType('shell.code.text.trim', payload)).toEqual(executeCodeNodeType('shell.code.text.trim', payload))

    // 5. 三层解耦与求值期零副作用的源码守卫
    const src = readFileSync(path.resolve(process.cwd(), 'src/core-code-node-pool.ts'), 'utf8')
    expect(src).not.toMatch(/node-packages\/|\.\.\/|\bfrom ['"](?!\.)/)
    expect(src).not.toMatch(/\bnode:fs\b|\bfrom ['"]fs['"]|\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b/)
    expect(src).not.toMatch(/\b(?:setTimeout|setInterval|setImmediate|Date\.now|performance|globalThis|process|window|document)\b|Math\.random/)
    expect(src).not.toMatch(/\b(?:wq|dsh|evox|trae|workbuddy|h6|lark|feishu)\b/i)
  })
})
