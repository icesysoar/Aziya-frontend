import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  GENERICITY_TIERS,
  classifyPackages,
  familyOf,
  packageSignatureOf,
  scanUtilPackages,
} from './package-genericity-scan.ts'

const repo = process.cwd()
const chunkSource = fs.readFileSync(path.join(repo, 'node-packages/util-array-chunk/index.mjs'), 'utf8')

describe('util-* 包泛化性扫描器', () => {
  it('从单份入口源码提取 inputs/outputs/widgets 与 execute 骨架', () => {
    const sig = packageSignatureOf(chunkSource)
    expect(sig.nodeType).toBe('util.array-chunk')
    expect(sig.inputs).toEqual([{ name: 'ITEMS', type: 'JSON', required: false }])
    expect(sig.outputs).toEqual([
      { name: 'CHUNKS', type: 'JSON' },
      { name: 'COUNT', type: 'NUMBER' },
    ])
    expect(sig.widgets).toEqual([{ name: 'size', type: 'text' }])
    expect(sig.inputSignature).toBe('ITEMS:JSON')
    expect(sig.outputSignature).toBe('CHUNKS:JSON,COUNT:NUMBER')
    expect(sig.widgetKeySet).toBe('size:text')
    expect(sig.executeSkeleton?.params).toEqual(['inputs', 'widgets'])
    expect(sig.executeSkeleton?.widgetReads).toContain('size')
    expect(sig.executeSkeleton?.returnsObject).toBe(true)
  })

  it('支持单引号字段、required:true 与空端口/空控件', () => {
    const src = `export function register(ctx) {
  ctx.registerNode({
    type: 'util.sample',
    widgets: {},
    inputs: {'A': {'type': 'STRING', 'required': true}, 'B': {'type': 'JSON'}},
    outputs: {'OUT': {'type': 'NUMBER'}},
    execute(inputs, widgets) { return { OUT: 1 } },
  })
}`
    const sig = packageSignatureOf(src)
    expect(sig.inputs).toEqual([
      { name: 'A', type: 'STRING', required: true },
      { name: 'B', type: 'JSON', required: false },
    ])
    expect(sig.inputSignature).toBe('A:STRING!,B:JSON')
    expect(sig.widgets).toEqual([])
  })

  it('24 个 util-* 入口全部命中三类签名，且可注入根路径', () => {
    const entries = scanUtilPackages(repo)
    expect(entries).toHaveLength(24)
    for (const e of entries) {
      expect(e.packageName).toMatch(/^util-/)
      expect(e.inputs).toBeInstanceOf(Array)
      expect(e.outputs.length).toBeGreaterThan(0)
      expect(e.widgets).toBeInstanceOf(Array)
      expect(e.inputSignature).toBeTypeOf('string')
      expect(e.outputSignature).toBeTypeOf('string')
      expect(e.widgetKeySet).toBeTypeOf('string')
      expect(e.executeSkeleton).not.toBeNull()
    }
    expect(scanUtilPackages(path.join(repo, 'not-a-real-root'))).toEqual([])
  })

  it('族划分 >= 4，候选 >= 16，三档分布完整且确定性', () => {
    const entries = scanUtilPackages(repo)
    const result = classifyPackages(entries)
    const again = classifyPackages(scanUtilPackages(repo))
    expect(result).toEqual(again)
    expect(GENERICITY_TIERS).toEqual(['可归并', '须证伪', '不可并'])
    expect(result.families.length).toBeGreaterThanOrEqual(4)
    expect(result.stats.hitCount).toBe(24)
    expect(result.stats.familyCount).toBe(result.families.length)
    expect(result.stats.candidateCount).toBeGreaterThanOrEqual(16)
    expect(result.stats.tiers['可归并'] + result.stats.tiers['须证伪']).toBe(result.stats.candidateCount)
    expect(Object.values(result.stats.tiers).reduce((a, b) => a + b, 0)).toBe(24)
    expect(result.stats.tiers['可归并']).toBeGreaterThanOrEqual(2)
    expect(result.stats.tiers['须证伪']).toBeGreaterThanOrEqual(8)
    expect(result.stats.tiers['不可并']).toBeGreaterThan(0)
    expect(result.rows).toHaveLength(24)
  })

  it('族名按包名前缀归类且扫描器无动态执行', () => {
    expect(familyOf('util-array-chunk')).toBe('array')
    expect(familyOf('util-json-diff')).toBe('json')
    expect(familyOf('util-text-case')).toBe('text')
    expect(familyOf('util-num-clamp')).toBe('num')
    expect(familyOf('util-date-add')).toBe('date')
    expect(familyOf('util-base64-codec')).toBe('codec')
    expect(familyOf('util-hash-text')).toBe('hash')
    expect(familyOf('util-url-build')).toBe('url')
    const source = fs.readFileSync(path.join(repo, 'src/package-genericity-scan.ts'), 'utf8')
    expect(source).not.toMatch(/\beval\s*\(|new\s+Function\s*\(/)
  })
})
