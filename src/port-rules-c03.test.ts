// @vitest-environment node
/**
 * C03 端口规则：只处理 manifest 全部可用节点（usable=true && wip=false）。
 * 每个节点有 name/type/required/max 的输入/输出端口规则；错线 100% 有提示（类型不兼容 / 端口不存在 / 超过最大连接数 / 必填未接）。
 * 20 个目标由 H01 复核（当前 manifest 可用 13 个）。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkCompatible } from './node-port-types.ts'
import { nodeDefs as coreNodeDefs } from './core-nodes.ts'
import {
  BUILTIN_PORT_RULES,
  PORT_RULE_MIN_FIELD_KEYS,
  allPortRules,
  checkWireAgainstRules,
  missingRequiredPorts,
  portRulesOf,
} from './node-port-contract.ts'

const MANIFEST = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'aziya-baseline-manifest.json'), 'utf8'))
const usableNodes = ((MANIFEST.nodes || []) as any[]).filter((n) => n && n.usable === true && n.wip === false)
const usableTypes: string[] = usableNodes.map((n) => String(n.type))

// H01 后可用包扩到 13 个真实类型：按包目录加载真实 def，与运行时 nodeDefs 同源（同 C04 修复口径）
const pkgDefs = new Map<string, any>()
for (const p of ((MANIFEST.packages || []) as any[])) {
  if (!p || p.usable !== true || p.wip === true || p.id === 'core-nodes') continue
  const entry = path.join(__dirname, '..', 'node-packages', String(p.id), 'index.mjs')
  if (!fs.existsSync(entry)) continue
  const mod = await import(`${pathToFileURL(entry).href}?t=${Date.now()}-${p.id}`)
  mod.register({
    h: () => null,
    defineComponent: (c: any) => c,
    log: { info: () => {}, warn: () => {}, error: () => {} },
    registerNode: (def: any) => { if (def && def.type) pkgDefs.set(String(def.type), def) },
  })
}

function defOf(type: string): any {
  if ((coreNodeDefs as any)[type]) return (coreNodeDefs as any)[type]
  return pkgDefs.get(type) || null
}

function rulesFor(type: string): any {
  return portRulesOf(type, defOf(type))
}

describe('C03 端口规则覆盖：manifest 全部可用节点', () => {
  it('manifest 可用节点全部有端口规则（当前 13 个）', () => {
    expect(usableTypes.length).toBeGreaterThanOrEqual(13)
    const missing = usableTypes.filter((t) => !rulesFor(t))
    expect(missing).toEqual([])
    const table = allPortRules(usableTypes, defOf)
    expect(table.map((r: any) => r.nodeType).sort()).toEqual([...usableTypes].sort())
  })

  it('每个节点的每条输入/输出端口都有 name/type/required/max 四字段且取值合法', () => {
    for (const t of usableTypes) {
      const r = rulesFor(t)
      expect(r.nodeType, t).toBe(t)
      for (const side of ['inputs', 'outputs'] as const) {
        for (const p of r[side]) {
          for (const k of PORT_RULE_MIN_FIELD_KEYS) expect(p, `${t}.${side} 缺 ${k}`).toHaveProperty(k)
          expect(typeof p.name, `${t}.${side}.name`).toBe('string')
          expect(p.name.length, `${t}.${side}.name 非空`).toBeGreaterThan(0)
          expect(typeof p.type, `${t}.${side}.${p.name}.type`).toBe('string')
          expect(p.type.length, `${t}.${side}.${p.name}.type 非空`).toBeGreaterThan(0)
          expect(typeof p.required, `${t}.${side}.${p.name}.required`).toBe('boolean')
          expect(Number.isInteger(p.max) && p.max >= 1, `${t}.${side}.${p.name}.max 须为正整数`).toBe(true)
        }
      }
    }
  })

  it('核心节点规则与定义一致：合并 IN max=9999、循环 count 是参数不是端口、example.hello 有 SRC/OUT', () => {
    const merge = rulesFor('合并')
    expect(merge.inputs.find((p: any) => p.name === 'IN')).toMatchObject({ type: 'DATA', required: false, max: 9999 })
    const loop = rulesFor('循环')
    expect(loop.inputs.some((p: any) => p.name === 'count')).toBe(false)
    expect(loop.outputs.find((p: any) => p.name === 'OUT')).toBeTruthy()
    const hello = rulesFor('example.hello')
    expect(hello.inputs.find((p: any) => p.name === 'SRC')).toMatchObject({ type: 'STRING' })
    expect(hello.outputs.find((p: any) => p.name === 'OUT')).toMatchObject({ type: 'STRING' })
    expect(Object.keys(BUILTIN_PORT_RULES).length).toBeGreaterThanOrEqual(10)
  })
})

describe('C03 错线 100% 提示', () => {
  const allRules = allPortRules(usableTypes, defOf)

  it('任意两节点的输出→输入：类型不兼容的每一对都拒绝并给出原因', () => {
    let invalidPairs = 0
    for (const src of allRules) {
      for (const so of src.outputs) {
        for (const dst of allRules) {
          for (const di of dst.inputs) {
            if (checkCompatible(so.type, di.type)) continue
            invalidPairs++
            const res = checkWireAgainstRules(allRules, {
              source: 's', sourceType: src.nodeType, sourcePort: so.name,
              target: 'd', targetType: dst.nodeType, targetPort: di.name,
              targetEdges: [],
            })
            expect(res.ok, `${src.nodeType}.${so.name}(${so.type}) → ${dst.nodeType}.${di.name}(${di.type})`).toBe(false)
            expect(String(res.reason || '')).toMatch(/端口类型不匹配/)
          }
        }
      }
    }
    expect(invalidPairs).toBeGreaterThan(0)
  })

  it('端口不存在：源端口/目标端口写错都拒绝并点名', () => {
    const r1 = checkWireAgainstRules(allRules, {
      source: 's', sourceType: '合并', sourcePort: 'NOPE',
      target: 'd', targetType: 'Display', targetPort: 'IN', targetEdges: [],
    })
    expect(r1.ok).toBe(false)
    expect(r1.reason).toContain('源端口')
    expect(r1.reason).toContain('NOPE')
    const r2 = checkWireAgainstRules(allRules, {
      source: 's', sourceType: '合并', sourcePort: 'MERGED',
      target: 'd', targetType: 'Display', targetPort: 'NOPE', targetEdges: [],
    })
    expect(r2.ok).toBe(false)
    expect(r2.reason).toContain('目标端口')
    expect(r2.reason).toContain('NOPE')
  })

  it('最大连接数 max：单连口已有 1 条再连被拒；合并 IN max=9999 未满放行', () => {
    const r1 = checkWireAgainstRules(allRules, {
      source: 's', sourceType: '合并', sourcePort: 'MERGED',
      target: 'd', targetType: 'Display', targetPort: 'IN',
      targetEdges: [{ target: 'd', targetPort: 'IN' }],
    })
    expect(r1.ok).toBe(false)
    expect(r1.reason).toMatch(/最多只能连 1 条/)
    const r2 = checkWireAgainstRules(allRules, {
      source: 's', sourceType: 'Display', sourcePort: 'OUTPUT',
      target: 'd', targetType: '合并', targetPort: 'IN',
      targetEdges: Array.from({ length: 3 }, () => ({ target: 'd', targetPort: 'IN' })),
    })
    expect(r2.ok).toBe(true)
    const tooMany = Array.from({ length: 9999 }, () => ({ target: 'd', targetPort: 'IN' }))
    const r3 = checkWireAgainstRules(allRules, {
      source: 's', sourceType: 'Display', sourcePort: 'OUTPUT',
      target: 'd', targetType: '合并', targetPort: 'IN', targetEdges: tooMany,
    })
    expect(r3.ok).toBe(false)
    expect(r3.reason).toContain('9999')
  })

  it('合法线放行：合并 MERGED(DATA) → 循环 IN(DATA)', () => {
    const r = checkWireAgainstRules(allRules, {
      source: 's', sourceType: '合并', sourcePort: 'MERGED',
      target: 'd', targetType: '循环', targetPort: 'IN', targetEdges: [],
    })
    expect(r).toEqual({ ok: true })
  })

  it('必填口未接线有提示，接线后不报', () => {
    const missing = missingRequiredPorts(allRules, 'Display', [])
    expect(missing.length).toBe(1)
    expect(missing[0]).toMatchObject({ nodeType: 'Display', port: 'IN' })
    expect(String((missing[0] as any).reason)).toContain('必填')
    expect(missingRequiredPorts(allRules, 'Display', ['IN'])).toEqual([])
    // 条件：value 必填；两个输出不参与必填
    const condMissing = missingRequiredPorts(allRules, '条件', [])
    expect(condMissing.map((m: any) => m.port)).toEqual(['value'])
  })
})
