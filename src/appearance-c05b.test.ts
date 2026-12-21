// @vitest-environment node
/**
 * C05b 外观消费收口复检（D02/D03 补齐真实最小可用包之后）：
 * ① 壳四张外观映射表（形状/颜色/旗标/图标）对 manifest 可用包 + D02/D03 真实新包逐一显式登记并被查表函数真消费；
 * ② 真实包声明外观（shape / flags / 端口坐标角度 / 裸色值）100% 不越权，越权注入 100% 被拦。
 */
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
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
import { appearanceDeclarationErrors } from './node-appearance-contract.ts'
import { checkPackageContract } from './shell-package-contract.ts'

const SRC_ROOT = path.join(__dirname, '..')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(SRC_ROOT, 'docs', 'aziya-baseline-manifest.json'), 'utf8'))
const usablePackages = ((MANIFEST.packages || []) as any[]).filter((p) => p && p.usable === true && p.wip === false)
const manifestUsableTypes: string[] = Array.from(new Set(usablePackages.flatMap((p) => (p.types || []).map(String))))

/** D02/D03 补齐的真实最小可用包（包目录 + package.json + entry + workflow；均不含用户 WIP） */
const D02_D03_PACKAGE_IDS = ['pure-fn', 'sub-text-clean', 'sub-json-map', 'sub-array-filter'] as const
/** 复检底线：18 型 = manifest 可用 5 型（核心 4 + 样例 1）+ D02/D03 新包 13 型 */
const EXPECTED_TYPES = [
  '合并', '几何源', '分裂', '循环', 'example.hello',
  'pure.date-format', 'pure.text-template', 'pure.json-pick',
  'subtext.clean', 'subtext.merge', 'subtext.flow',
  'subjson.pick', 'subjson.map', 'subjson.flow',
  'subarray.source', 'subarray.filter', 'subarray.merge', 'subarray.flow',
]
/** Houdini default.nodecolors 原表无 merge 条目 → 合并语义保持中性灰（null），不硬造颜色 */
const MERGE_SEMANTIC_TYPES = new Set(['合并', 'subtext.merge', 'subarray.merge'])

const tempDirs: string[] = []
afterEach(() => {
  for (const d of tempDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

async function loadPackageDefs(id: string): Promise<{
  dir: string
  contractOk: boolean
  errors: string[]
  defs: Map<string, any>
}> {
  const dir = path.join(SRC_ROOT, 'node-packages', id)
  const contract = checkPackageContract(dir)
  const mod = await import(`${pathToFileURL(path.join(dir, 'index.mjs')).href}?t=${Date.now()}-${id}`)
  const defs = new Map<string, any>()
  mod.register({
    h: () => null,
    defineComponent: (c: any) => c,
    log: { info: () => {}, warn: () => {}, error: () => {} },
    registerNode: (def: any) => defs.set(def.type, def),
  })
  return { dir, contractOk: contract.ok, errors: contract.errors || [], defs }
}

describe('C05b 复检：manifest 可用包 + D02/D03 新包共 18 型在四张外观表显式登记', () => {
  it('真实包目录样本可加载且契约通过，类型集合覆盖 18 型底线', async () => {
    expect(usablePackages.length).toBeGreaterThanOrEqual(2)
    expect(manifestUsableTypes.length).toBeGreaterThanOrEqual(5)
    const realTypes: string[] = []
    for (const id of D02_D03_PACKAGE_IDS) {
      const loaded = await loadPackageDefs(id)
      expect(fs.existsSync(path.join(loaded.dir, 'package.json')), `${id} 缺 package.json`).toBe(true)
      expect(loaded.contractOk, `${id} 契约错误：${loaded.errors.join(' | ')}`).toBe(true)
      expect(loaded.defs.size, `${id} 未注册任何节点`).toBeGreaterThan(0)
      for (const type of loaded.defs.keys()) realTypes.push(type)
    }
    const allTypes = Array.from(new Set([...manifestUsableTypes, ...realTypes]))
    for (const type of EXPECTED_TYPES) {
      expect(allTypes, `复检样本缺类型 ${type}`).toContain(type)
    }
  })

  it('18 型形状/颜色/旗标/图标四表逐一命中：运行时查表返回真值，不靠兜底', async () => {
    const allTypes = new Set<string>(manifestUsableTypes)
    for (const id of D02_D03_PACKAGE_IDS) {
      const loaded = await loadPackageDefs(id)
      for (const type of loaded.defs.keys()) allTypes.add(type)
    }
    for (const type of EXPECTED_TYPES) {
      expect(allTypes.has(type), `${type} 不在真实样本中`).toBe(true)

      // 形状：显式登记 + 运行时查表真命中（不是 fallback）
      expect(isExplicitShapeType(type), `${type} 未显式登记形状`).toBe(true)
      expect(Object.prototype.hasOwnProperty.call(EXACT_SHAPE_BY_TYPE, type)).toBe(true)
      expect(shapeForType(type), `${type} 形状落到 rect`).not.toBe('rect')
      expect(shapeForNodeType(type), `${type} 注册表与形状表不一致`).toBe(shapeForType(type))

      // 颜色：壳类型色表派生 rgb()；合并语义按 Houdini 原表无色保持 null（中性灰）
      const color = nodeTypeColorOf(type)
      if (MERGE_SEMANTIC_TYPES.has(type)) {
        expect(color, `${type} 合并语义 Houdini 原表无色，应为 null`).toBeNull()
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

  it('D02/D03 新包声明 icon 与壳映射表一致（包声明面与壳表同一 key）', async () => {
    for (const id of D02_D03_PACKAGE_IDS) {
      const loaded = await loadPackageDefs(id)
      for (const [type, def] of loaded.defs) {
        if (typeof def.icon === 'string' && def.icon) {
          expect((NODE_TYPE_ICON_MAP as Record<string, string>)[type], `${type} icon=${def.icon}`).toBe(def.icon)
          expect(catalogGlyph(def.icon).known, `${id} ${type} 声明 icon=${def.icon} 不在壳目录`).toBe(true)
        }
      }
    }
  })
})

describe('C05b 真实包声明外观 100% 不越权、越权 100% 被拦', () => {
  it('四个真实新包全部节点定义零外观违规，CLI 运行闸输出 PACKAGE=OK', async () => {
    for (const id of D02_D03_PACKAGE_IDS) {
      const loaded = await loadPackageDefs(id)
      for (const [type, def] of loaded.defs) {
        expect(appearanceDeclarationErrors(type, def), `${id} ${type} 外观声明违规`).toEqual([])
      }
      const run = spawnSync(process.execPath, ['src/sys-check-shell-package.ts', `node-packages/${id}`], {
        cwd: SRC_ROOT,
        encoding: 'utf8',
      })
      const out = `${run.stdout || ''}${run.stderr || ''}`
      expect(run.status, `${id} CLI 退出码 ${run.status}：${out.trim()}`).toBe(0)
      expect(out, `${id} CLI 输出缺 PACKAGE=OK：${out.trim()}`).toContain('PACKAGE=OK')
    }
  })

  it('在真实节点定义上注入越权声明：shape/flags/端口坐标/裸色值逐类判红', async () => {
    for (const id of D02_D03_PACKAGE_IDS) {
      const loaded = await loadPackageDefs(id)
      for (const [type, def] of loaded.defs) {
        const cases: Array<[string, any, RegExp]> = [
          ['顶层 shape', { ...def, shape: 'cigar' }, /^R8/],
          ['顶层 flags', { ...def, flags: ['bypass'] }, /^R8/],
          ['canvas.shape', { ...def, canvas: { ...(def.canvas || {}), shape: 'diamond' } }, /^R8/],
          ['canvas.flags', { ...def, canvas: { ...(def.canvas || {}), flags: { display: true } } }, /^R8/],
          ['顶层 color 裸色', { ...def, color: '#ff0000' }, /^DS-01/],
          ['canvas.iconColor 命名色', { ...def, canvas: { ...(def.canvas || {}), iconColor: 'tomato' } }, /^DS-01/],
          ['canvas.ports.input 坐标/角度', {
            ...def,
            canvas: { ...(def.canvas || {}), ports: { input: { P: { type: 'STRING', x: 12, angleOut: 45 } } } },
          }, /^R8/],
          ['旧式 ports 输出角度', {
            ...def,
            ports: { output: { Q: { type: 'STRING', y: 4 } } },
          }, /^R8/],
        ]
        for (const [name, mutated, prefix] of cases) {
          const errors = appearanceDeclarationErrors(type, mutated)
          expect(
            errors.some((e) => prefix.test(e)),
            `${id} ${type} 注入「${name}」应判 ${prefix}，实际：${errors.join(' | ') || '(空)'}`,
          ).toBe(true)
        }
      }
    }
  })
})
