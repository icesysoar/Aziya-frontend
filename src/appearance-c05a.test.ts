// @vitest-environment node
/**
 * C05a 外观消费收口：
 * ① 壳的四张外观映射表（形状/颜色/旗标/图标）对 manifest 全部可用包节点逐一登记并被运行时查表函数真消费；
 * ② 包声明 shape / flags / 端口坐标角度 / 裸色值 100% 被拦（运行闸 + 静态扫）。
 */
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  EXACT_SHAPE_BY_TYPE,
  isExplicitShapeType,
  shapeForType,
} from './node-shape-map.ts'
import { shapeForNodeType } from './node-shape-registry.ts'
import { nodeTypeColorOf } from './node-type-color.ts'
import { flagFamilyOf } from './node-flag-family.ts'
import {
  EXACT_FAMILY_BY_TYPE,
  flagFamilyForType,
  plateSlotTokensForFamily,
} from './node-flag-family-wiring.ts'
import { NODE_TYPE_ICON_MAP, catalogGlyph } from './node-icon-catalog.ts'
import { nodeIconKey } from './node-icon-key.ts'
import {
  APPEARANCE_COLOR_FIELDS,
  appearanceDeclarationErrors,
  isRawColorValue,
  isShellTokenColor,
} from './node-appearance-contract.ts'
import { checkPackageContract } from './shell-package-contract.ts'

const SRC_ROOT = path.join(__dirname, '..')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(SRC_ROOT, 'docs', 'aziya-baseline-manifest.json'), 'utf8'))
const usablePackages = ((MANIFEST.packages || []) as any[]).filter((p) => p && p.usable === true && p.wip === false)
const usableTypes: string[] = Array.from(new Set(usablePackages.flatMap((p) => (p.types || []).map(String))))
// 合并语义（Houdini default.nodecolors 原表无 merge 条目）保持中性灰 null，不硬造色
const MERGE_SEMANTIC_TYPES = new Set(['合并', 'subtext.merge', 'subarray.merge'])

const tempDirs: string[] = []
afterEach(() => {
  for (const d of tempDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

describe('C05a 壳消费四张外观映射：manifest 可用包全覆盖', () => {
  it('可用包全部节点在形状/旗标/图标表显式登记，颜色由壳类型色表派生（合并按 Houdini 无色=中性灰）', () => {
    expect(usablePackages.length).toBeGreaterThanOrEqual(2)
    expect(usableTypes.length).toBeGreaterThanOrEqual(5)
    for (const type of usableTypes) {
      // 形状：显式登记 + 运行时查表真命中（不是 fallback）
      expect(isExplicitShapeType(type), `${type} 未显式登记形状`).toBe(true)
      expect(Object.prototype.hasOwnProperty.call(EXACT_SHAPE_BY_TYPE, type)).toBe(true)
      expect(shapeForType(type)).not.toBe('rect')
      expect(shapeForNodeType(type)).toBe(shapeForType(type))

      // 颜色：壳类型色表派生为可消费 rgb()；合并语义按 Houdini 原表无条目 → null（中性灰，不硬造色）
      const color = nodeTypeColorOf(type)
      if (MERGE_SEMANTIC_TYPES.has(type)) {
        expect(color, `${type} 合并语义 Houdini 原表无色，应回落 null`).toBeNull()
      } else {
        expect(color, `${type} 未从壳颜色表派生`).toMatch(/^rgb\(\d+, \d+, \d+\)$/)
      }

      // 旗标：显式登记族 → 族表存在 → 显示令牌逐槽正确
      expect(EXACT_FAMILY_BY_TYPE[type], `${type} 未显式登记旗标族`).toBeTruthy()
      const family = flagFamilyForType(type)
      expect(flagFamilyOf(family), `${type} 族 ${family} 不在族表`).toBeTruthy()
      expect(plateSlotTokensForFamily(['bypass', 'lock', 'template', 'display'], family), `${type} 旗标令牌`).toEqual([
        'bypass', 'lock', 'template', 'display',
      ])

      // 图标：显式映射到壳目录已有的 key
      expect((NODE_TYPE_ICON_MAP as Record<string, string>)[type], `${type} 未显式登记图标`).toBeTruthy()
      const icon = nodeIconKey({ type })
      expect(catalogGlyph(icon).known, `${type} 图标 key ${icon} 不在壳图标目录`).toBe(true)
    }
  })

  it('两种包系（核心节点无斜杠 / 样例包点号）都走同一套查表链', () => {
    expect(shapeForType('合并')).toBe('cigar')
    expect(flagFamilyForType('example.hello')).toBe(flagFamilyForType('example.hello'.split('.')[0]))
    expect(catalogGlyph(nodeIconKey({ type: 'example.hello' })).known).toBe(true)
  })
})

describe('C05a 包外观声明拦截：shape / flags / 裸色值 100% 判红', () => {
  const CLEAN_DEF = {
    type: 'x.demo',
    title: '演示',
    icon: 'sparkles',
    color: 'var(--an-primary)',
    widgets: {},
    inputs: { SRC: { type: 'STRING' } },
    outputs: { OUT: { type: 'STRING' } },
  }

  it('正例：只声明 icon + 壳 token 颜色 → 不报外观错', () => {
    expect(appearanceDeclarationErrors('x.demo', CLEAN_DEF)).toEqual([])
  })

  it('shape / flags 无论写在哪一层都判红（R8）', () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ['顶层 shape', { shape: 'cigar' }],
      ['顶层 flags', { flags: ['bypass'] }],
      ['canvas.shape', { canvas: { shape: 'diamond' } }],
      ['canvas.flags', { canvas: { flags: { display: true } } }],
      ['canvas.ports.input.x', { canvas: { ports: { input: { SRC: { type: 'STRING', x: 12 } } } } }],
      ['canvas.ports.output.y', { canvas: { ports: { output: { OUT: { type: 'STRING', y: 4 } } } } }],
      ['canvas.ports.input.angle', { canvas: { ports: { input: { SRC: { type: 'STRING', angle: 90 } } } } }],
      ['canvas.ports.output.anchor', { canvas: { ports: { output: { OUT: { type: 'STRING', anchor: 'top' } } } } }],
      ['旧式 ports.angle', { ports: { input: { SRC: { type: 'STRING', angleOut: 45 } } } }],
      ['顶层 port_positions', { port_positions: { SRC: [0, 0] } }],
    ]
    for (const [name, patch] of cases) {
      const errors = appearanceDeclarationErrors('x.demo', { ...CLEAN_DEF, ...patch })
      expect(errors.some((e) => e.startsWith('R8')), `${name} 应判 R8，实际：${errors.join(' | ')}`).toBe(true)
    }
  })

  it('裸色值 100% 判红：hex/rgb/hsl/hwb/lab/oklch/color()/CSS 命名色/私有变量', () => {
    const raws = [
      '#fff', '#ff0000', '#11223344',
      'rgb(1, 2, 3)', 'rgba(0,0,0,0.5)', 'hsl(0 0% 0%)', 'hsla(0,0%,0%,1)',
      'hwb(0 0% 0%)', 'lab(50% 0 0)', 'lch(50% 0 0)', 'oklab(0.5 0 0)', 'oklch(0.5 0 0)',
      'color(display-p3 1 0 0)', 'red', 'tomato', 'rebeccapurple', 'white',
      'var(--not-shell)', 'var(--an-unknown, #fff)',
    ]
    for (const raw of raws) {
      expect(isRawColorValue(raw), `应识别为裸色值: ${raw}`).toBe(true)
      const errors = appearanceDeclarationErrors('x.demo', { ...CLEAN_DEF, color: raw })
      expect(errors.some((e) => e.startsWith('DS-01') && e.includes('color')), `color=${raw} 应判 DS-01，实际：${errors.join(' | ')}`).toBe(true)
    }
    expect(isRawColorValue('#ff0000')).toBe(true)
    expect(isShellTokenColor('var(--an-primary)')).toBe(true)
    expect(isShellTokenColor('var(--an-surface-2)')).toBe(true)
    expect(isShellTokenColor('var(--an-primary, #fff)')).toBe(false)
    expect(isShellTokenColor('#4F8CFF')).toBe(false)
    expect(isRawColorValue(123)).toBe(true)
  })

  it('所有颜色外观字段逐一拦截（顶层与 canvas）', () => {
    expect(APPEARANCE_COLOR_FIELDS).toEqual(expect.arrayContaining(['color', 'bgColor', 'backgroundColor', 'iconColor']))
    const patches: Array<Record<string, unknown>> = [
      { color: 'red' },
      { bgColor: '#111' },
      { backgroundColor: 'rgb(0,0,0)' },
      { iconColor: 'tomato' },
      { canvas: { color: '#222' } },
      { canvas: { bgColor: 'hsl(0,0%,0%)' } },
      { canvas: { backgroundColor: 'blue' } },
      { canvas: { iconColor: 'var(--other)' } },
    ]
    for (const patch of patches) {
      const errors = appearanceDeclarationErrors('x.demo', { ...CLEAN_DEF, ...patch })
      expect(errors.some((e) => e.startsWith('DS-01')), `${JSON.stringify(patch)} 应判 DS-01，实际：${errors.join(' | ')}`).toBe(true)
    }
  })
})

describe('C05a 静态包闸 DS-01：裸色值（含命名色）文件级也拦', () => {
  function makePackage(id: string, index: string): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'az-c05a-'))
    tempDirs.push(root)
    const dir = path.join(root, id)
    fs.mkdirSync(path.join(dir, 'workflows'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      specVersion: 2, id, name: id, version: '1.0.0', entry: 'index.mjs',
      types: ['x.demo'], workflows: ['workflows/demo.json'], permissions: [],
    }))
    fs.writeFileSync(path.join(dir, 'index.mjs'), index)
    fs.writeFileSync(path.join(dir, 'PACKAGE-CONTRACT.md'), '# package contract\n\n契约版本：contract-11\n')
    fs.writeFileSync(path.join(dir, 'workflows/demo.json'), JSON.stringify({ page: 'demo', nodes: [{ id: 'n1', type: 'x.demo' }], edges: [] }))
    return dir
  }
  const CLEAN = "export function register(ctx) { ctx.registerNode({ type: 'x.demo', widgets: {} }) }\n"

  it('正例：只用壳 token，不报 DS-01', () => {
    const result = checkPackageContract(makePackage('c05a-ok', CLEAN + "export const C = { color: 'var(--an-primary)' }\n"))
    expect(result.errors.filter((e) => e.startsWith('DS-01'))).toEqual([])
    expect(result.ok).toBe(true)
  })

  it('反例：命名色 / 新色彩函数 / 属性式写死色都判 DS-01', () => {
    const cases = [
      "export const C = { color: 'red' }\n",
      "export const S = '.x{background: tomato}'\n",
      "export const C = { color: 'hwb(0 0% 0%)' }\n",
      "export const C = 'color: oklch(0.5 0 0)'\n",
      "export const C = 'color: color(display-p3 1 0 0)'\n",
    ]
    for (const snippet of cases) {
      const result = checkPackageContract(makePackage('c05a-bad', CLEAN + snippet))
      expect(result.ok, snippet).toBe(false)
      expect(result.errors.some((e) => e.startsWith('DS-01') && /硬编码颜色|裸色值/.test(e)), snippet).toBe(true)
    }
  })
})

describe('C05a 运行闸接线：sys-check-shell-package 调用外观声明检查', () => {
  it('检查器导入并调用 appearanceDeclarationErrors（R8 不再只查顶层 shape/flags）', () => {
    const source = fs.readFileSync(path.join(SRC_ROOT, 'src', 'sys-check-shell-package.ts'), 'utf8')
    expect(source).toMatch(/import\s*\{[^}]*appearanceDeclarationErrors[^}]*\}\s*from\s*'\.\/node-appearance-contract\.ts'/)
    expect(source).toMatch(/appearanceDeclarationErrors\(\s*label\s*,\s*def\s*\)/)
    expect(source).not.toMatch(/def\.shape\s*!==\s*undefined\s*\|\|\s*def\.flags\s*!==\s*undefined/)
  })
})
