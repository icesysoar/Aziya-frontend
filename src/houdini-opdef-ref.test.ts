// @vitest-environment node
// houdini-opdef-ref.test.ts — G7 / T6：资产定义用 opdef: 引用内嵌图标/脚本/帮助并解析（含缺失提示与环状引用终止）
import { describe, expect, it } from 'vitest'
import { initialBlueprintHdaMeta, withBlueprintHdaMeta } from './blueprint-hda.ts'
import {
  isOpdefRef, opdefResourceKindOf, resolveOpdefAssetResources, resolveOpdefRef,
} from './blueprint-opdef-ref.ts'
import {
  blueprintEntriesFromDefs, blueprintSourceLabel, blueprintTabMenuItems, resetBlueprintDiscoveryPreferences,
} from './blueprint-discovery.ts'

function opdefDef(id: string, name: string, opdef: Record<string, unknown>, opts: { icon?: string; source?: 'user' | 'workflow' } = {}) {
  return withBlueprintHdaMeta({
    id, name, display_name: name, category: '用户', version: 1,
    inputs: [{ id: 'in_1', name: '数据' }],
    outputs: [{ id: 'out_1', name: '结果' }],
    nodes: [{ id: 'n1', type: 'demo/city', data: {} }],
    links: [],
  }, {
    ...initialBlueprintHdaMeta('user', '1.0.0'),
    source: opts.source ?? 'workflow',
    icon: opts.icon ?? '',
    opdef,
  } as any) as Record<string, any>
}

function assetDefs(): Record<string, any> {
  const city = opdefDef('bp_city', '城市清理', {
    embedded: {
      'icon.svg': '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>',
      'script.py': 'def cook():\n    return 42\n',
      'help.txt': '城市清理：把输入网格按城市归并。',
      'source.txt': '示例资产库 · 内置',
    },
    icon: 'opdef:.?icon.svg',
    script: 'opdef:.?script.py',
    help: 'opdef:.?help.txt',
    source: 'opdef:.?source.txt',
  }, { icon: 'opdef:.?icon.svg' })
  return { bp_city: city }
}

describe('G7 · opdef: 内嵌资源解析（图标/脚本/帮助）', () => {
  it('定义里的 opdef: 引用内嵌图标、脚本、帮助：三项都取到内容；绝对路径/家族前缀/单定义兜底都能解析', () => {
    const defs = assetDefs()
    const city = defs.bp_city

    // 打开资产：icon/script/help/source 四个资源槽一次解析出当前可用资源
    const res = resolveOpdefAssetResources(city, defs)
    expect(res.icon).toMatchObject({ ok: true, status: 'ok', kind: 'icon', file: 'icon.svg' })
    expect(res.icon!.content).toContain('<svg')
    expect(res.script).toMatchObject({ ok: true, status: 'ok', kind: 'script', file: 'script.py' })
    expect(res.script!.content).toContain('def cook()')
    expect(res.help).toMatchObject({ ok: true, status: 'ok', kind: 'help', file: 'help.txt' })
    expect(res.help!.content).toBe('城市清理：把输入网格按城市归并。')
    expect(res.source!.content).toBe('示例资产库 · 内置')
    expect(res.icon!.error).toBe('')
    expect(res.icon!.display).toBe(res.icon!.content)

    // 显式相对引用（fromKey 定位所属定义）
    expect(resolveOpdefRef('opdef:.?help.txt', defs, { fromKey: 'bp_city' }))
      .toMatchObject({ ok: true, status: 'ok', kind: 'help', target: 'bp_city', content: '城市清理：把输入网格按城市归并。' })
    // 绝对引用：opdef:/归属/名字?文件
    expect(resolveOpdefRef('opdef:/user/城市清理?script.py', defs))
      .toMatchObject({ ok: true, status: 'ok', kind: 'script', target: 'bp_city' })
    // Houdini 资产路径形态 opdef:/Sop/myasset?file（家族段跳过）
    expect(resolveOpdefRef('opdef:/Sop/城市清理?help.txt', defs).content).toBe('城市清理：把输入网格按城市归并。')
    // defs 只有一份定义时，两参调用即可解析相对引用
    expect(resolveOpdefRef('opdef:.?icon.svg', { bp_city: city })).toMatchObject({ ok: true, kind: 'icon' })
    // 引用串形态识别
    expect(isOpdefRef('opdef:.?icon.svg')).toBe(true)
    expect(isOpdefRef('blueprint')).toBe(false)
    expect(opdefResourceKindOf('script.py')).toBe('script')
  })

  it('引用不存在的条目/定义/非法串：返回可读缺失结果（display/error 非空，不是空白）', () => {
    const defs = assetDefs()

    const missingFile = resolveOpdefRef('opdef:.?nope.txt', defs, { fromKey: 'bp_city' })
    expect(missingFile.ok).toBe(false)
    expect(missingFile.status).toBe('missing')
    expect(missingFile.content).toBe('')
    expect(missingFile.display).toBe(missingFile.error)
    expect(missingFile.display.length).toBeGreaterThan(0)
    expect(missingFile.error).toContain('没有内嵌资源')
    expect(missingFile.error).toContain('nope.txt')

    const missingDef = resolveOpdefRef('opdef:/user/不存在的资产?help.txt', defs)
    expect(missingDef).toMatchObject({ ok: false, status: 'missing', content: '' })
    expect(missingDef.error).toContain('定义不存在')
    expect(missingDef.display).toContain('不存在的资产')

    // 非法串：空串、非 opdef: 前缀、缺 ?资源名、缺定义段、缺资源名
    for (const bad of ['', '   ', 'blueprint', 'opdef:.', 'opdef:.?', 'opdef:?help.txt']) {
      const r = resolveOpdefRef(bad, defs)
      expect(r.ok).toBe(false)
      expect(r.status).toBe('invalid')
      expect(r.display.length).toBeGreaterThan(0)
      expect(r.error.length).toBeGreaterThan(0)
    }
    // 相对引用在 defs 多份且未给 from 时：可读报错，不乱猜
    const ambiguous = resolveOpdefRef('opdef:.?help.txt', { ...defs, bp_other: opdefDef('bp_other', '别的', { embedded: { 'help.txt': 'x' } }) })
    expect(ambiguous.ok).toBe(false)
    expect(ambiguous.status).toBe('invalid')
    expect(ambiguous.error).toContain('找不到所属定义')
  })
})

describe('G7 · opdef: 自引用/环状引用终止并报错', () => {
  it('自引用（内嵌文件指向自己 / 资源槽指向自己）与互相引用都终止并给出可读环状错误，不卡死', () => {
    const selfFile = opdefDef('bp_self_file', '自引文件', { embedded: { 'icon.svg': 'opdef:.?icon.svg' }, icon: 'opdef:.?icon.svg' })
    const selfSlot = opdefDef('bp_self_slot', '自引槽', { icon: 'opdef:.?icon' })
    const a = opdefDef('bp_a', '甲', { embedded: { 'x.txt': 'opdef:/user/乙?y.txt' }, help: 'opdef:.?x.txt' })
    const b = opdefDef('bp_b', '乙', { embedded: { 'y.txt': 'opdef:/user/甲?x.txt' } })
    const defs = { bp_self_file: selfFile, bp_self_slot: selfSlot, bp_a: a, bp_b: b }

    const t0 = Date.now()
    const r1 = resolveOpdefRef('opdef:.?icon.svg', defs, { fromKey: 'bp_self_file' })
    const r2 = resolveOpdefAssetResources(selfSlot, defs).icon!
    const r3 = resolveOpdefAssetResources(a, defs).help!
    expect(Date.now() - t0).toBeLessThan(1000)

    for (const r of [r1, r2, r3]) {
      expect(r.ok).toBe(false)
      expect(r.status).toBe('cycle')
      expect(r.content).toBe('')
      expect(r.error).toContain('成环')
      expect(r.display.length).toBeGreaterThan(0)
      // 链尾重复出现的键即环（自引用重复一次，互相引用回到更早的键）
      expect(r.chain.length).toBeGreaterThanOrEqual(2)
      expect(r.chain.indexOf(r.chain[r.chain.length - 1])).toBeLessThan(r.chain.length - 1)
    }
    expect(r1.chain[r1.chain.length - 1]).toBe(r1.chain[r1.chain.length - 2])
    expect(r2.chain[r2.chain.length - 1]).toBe(r2.chain[r2.chain.length - 2])
    expect(r3.chain).toEqual(['bp_a?x.txt', 'bp_b?y.txt', 'bp_a?x.txt'])
    expect(r1.error).toContain('bp_self_file?icon.svg')
    expect(r2.error).toContain('bp_self_slot?icon')
    // 互相引用：甲 → 乙 → 甲
    expect(r3.error).toContain('bp_a?x.txt')
    expect(r3.error).toContain('bp_b?y.txt')
    // 环状引用的错误文案里的链与返回的 chain 同源
    expect(r3.error).toContain(r3.chain.join(' → '))

    // 非环长链超过层数上限：同样终止并报错
    const chainDef = opdefDef('bp_chain', '长链', {
      embedded: { 'l1.txt': 'opdef:.?l2.txt', 'l2.txt': 'opdef:.?l3.txt', 'l3.txt': '最终帮助' },
      help: 'opdef:.?l1.txt',
    })
    expect(resolveOpdefRef('opdef:.?l1.txt', { bp_chain: chainDef }, { maxDepth: 2 }))
      .toMatchObject({ ok: false, status: 'cycle' })
    expect(resolveOpdefRef('opdef:.?l1.txt', { bp_chain: chainDef }))
      .toMatchObject({ ok: true, status: 'ok', content: '最终帮助', kind: 'help' })
  })
})

describe('G7 · 发现层来源/图标展示接通 opdef:', () => {
  it('清单条目带图标引用解析结果与缺失提示；来源标签接上 opdef: 来源说明，缺失/成环显示可读提示', () => {
    resetBlueprintDiscoveryPreferences()
    const defs = assetDefs()
    const broken = opdefDef('bp_broken', '坏图标', {
      embedded: { 'icon.svg': 'opdef:.?icon.svg' },
      icon: 'opdef:.?icon.svg',
      source: 'opdef:.?missing.txt',
    }, { icon: 'opdef:.?icon.svg' })
    const all: Record<string, any> = { ...defs, bp_broken: broken }

    const list = blueprintEntriesFromDefs(all)
    const city = list.find((e) => e.id === 'bp_city')!
    expect(city.icon).toBe('opdef:.?icon.svg')
    expect(city.iconOpdef).toMatchObject({ ok: true, status: 'ok', kind: 'icon' })
    expect(city.iconOpdef!.content).toContain('<svg')
    expect(city.iconNotice).toBe('')

    const bad = list.find((e) => e.id === 'bp_broken')!
    expect(bad.iconOpdef).toMatchObject({ ok: false, status: 'cycle' })
    expect(bad.iconNotice.length).toBeGreaterThan(0)
    expect(bad.iconNotice).toContain('成环')
    // Tab 菜单条目同样带可读提示（界面显示提示而非空白）
    const menu = blueprintTabMenuItems(all)
    expect(menu.find((b) => b.id === 'bp_broken')!.iconNotice).toContain('成环')
    expect(menu.find((b) => b.id === 'bp_city')!.iconNotice).toBe('')

    // 来源展示：单参行为不变；带 def 时把 opdef: 来源说明解析出来
    expect(blueprintSourceLabel('user')).toBe('用户库')
    expect(blueprintSourceLabel('workflow')).toBe('工作流带入')
    expect(blueprintSourceLabel('workflow', { def: defs.bp_city, defs })).toBe('工作流带入 · 示例资产库 · 内置')
    const badLabel = blueprintSourceLabel('user', { def: broken, defs: all })
    expect(badLabel).toContain('用户库 · ')
    expect(badLabel).toContain('没有内嵌资源')
    expect(badLabel.length).toBeGreaterThan('用户库 · '.length)
  })
})
