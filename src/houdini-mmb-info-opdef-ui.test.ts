// @vitest-environment jsdom
// R1 / R3：非报错节点 MMB 走 Node Info 事件桥（报错仍进应用面板）；opdef 资源/提示在信息窗与蓝图列表被消费
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { renderNodeTile } from './node-tile-view.ts'
import { buildNodeInfoElement, nodeInfoDataOfNode } from './node-info.ts'
import { initialBlueprintHdaMeta, withBlueprintHdaMeta } from './blueprint-hda.ts'
import { blueprintEntriesFromDefs, resetBlueprintDiscoveryPreferences } from './blueprint-discovery.ts'
import { opdefIconDataUrl, resolveOpdefAssetResources } from './blueprint-opdef-ref.ts'

const REPO = path.resolve(__dirname, '..')
const read = (f: string) => fs.readFileSync(path.join(REPO, 'src', f), 'utf8')

function tile(node: { id: string; data?: Record<string, unknown> }, opts: Record<string, unknown> = {}) {
  return mount(defineComponent({
    render: () => renderNodeTile('demo/probe', null, { id: node.id, data: node.data || {}, selected: false }, opts),
  }))
}

function opdefBlueprint(id: string, name: string, embedded: Record<string, string>, slots: Record<string, string>) {
  return withBlueprintHdaMeta({
    id, name, display_name: name, category: '用户', version: 1,
    inputs: [{ id: 'in1', name: '输入' }], outputs: [{ id: 'out1', name: '输出' }],
    nodes: [], links: [],
  }, {
    ...initialBlueprintHdaMeta('user', '1.0.0'),
    ...(slots.icon ? { icon: slots.icon } : {}),
    opdef: { embedded, ...slots },
  } as any) as Record<string, any>
}

describe('R1 · 非报错节点 MMB 打开信息窗，报错节点仍进应用面板', () => {
  it('普通节点/蓝图壳 MMB 派发 alpha-node-info-open（带锚点与 Ctrl 固定标记），不派发 page-open', async () => {
    const info: any[] = []
    const pages: any[] = []
    const onInfo = (e: Event) => info.push((e as CustomEvent).detail)
    const onPage = (e: Event) => pages.push((e as CustomEvent).detail)
    window.addEventListener('alpha-node-info-open', onInfo)
    window.addEventListener('alpha-node-page-open', onPage)
    const w = tile({ id: 'n_plain', data: {} })
    await w.find('.alpha-node__tile').trigger('mousedown', { button: 1, ctrlKey: false })
    await w.find('.alpha-node__tile').trigger('mousedown', { button: 1, ctrlKey: true })
    expect(info.length).toBe(2)
    expect(info[0].nodeId).toBe('n_plain')
    expect(info[0].pinned).toBe(false)
    expect(info[1].pinned).toBe(true)
    expect(info[0].anchor && info[0].anchor.nodeType).toBe(1)
    expect(pages.length).toBe(0)
    // 左键不触发
    await w.find('.alpha-node__tile').trigger('mousedown', { button: 0 })
    expect(info.length).toBe(2)
    window.removeEventListener('alpha-node-info-open', onInfo)
    window.removeEventListener('alpha-node-page-open', onPage)
    w.unmount()
  })

  it('报错节点 MMB 仍进应用面板、不弹信息窗；画布层已监听事件桥并调用 openNodeInfo', async () => {
    const info: any[] = []
    const pages: any[] = []
    const onInfo = (e: Event) => info.push((e as CustomEvent).detail)
    const onPage = (e: Event) => pages.push((e as CustomEvent).detail)
    window.addEventListener('alpha-node-info-open', onInfo)
    window.addEventListener('alpha-node-page-open', onPage)
    const w = tile({ id: 'n_err', data: {} }, { badges: [{ kind: 'error', title: 'Error Badge' }] })
    await w.find('.alpha-node__tile').trigger('mousedown', { button: 1 })
    expect(pages.length).toBe(1)
    expect(pages[0].nodeId).toBe('n_err')
    expect(info.length).toBe(0)
    window.removeEventListener('alpha-node-info-open', onInfo)
    window.removeEventListener('alpha-node-page-open', onPage)
    w.unmount()

    const tileSrc = read('node-tile-view.ts')
    expect(tileSrc).not.toMatch(/openNodeInfo\(/)
    const canvasSrc = read('node-canvas-panel.ts')
    expect(canvasSrc).toContain("addEventListener('alpha-node-info-open', onNodeInfoOpenEvent)")
    expect(canvasSrc).toContain('nodeInfoDataOfNode(node, blueprintDefsSnapshot())')
    expect(canvasSrc).toContain('openNodeInfo(anchor, data')
  })
})

describe('R3 · opdef 资源在信息窗与蓝图列表被消费', () => {
  it('信息窗内嵌资源区列出图标/脚本/帮助/来源说明/未引用文件；缺失引用显示提示不空白', () => {
    const def = opdefBlueprint('bp_city', '城市清理', {
      'icon.svg': '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>',
      'script.py': 'def cook():\n    return 42\n',
      'help.txt': '把输入网格按城市归并。',
      'source.txt': '示例资产库 · 内置',
      'extra.txt': '未挂槽的内嵌文件',
    }, {
      icon: 'opdef:.?icon.svg', script: 'opdef:.?script.py', help: 'opdef:.?help.txt', source: 'opdef:.?source.txt',
    })
    const defs = { bp_city: def }
    const node = { id: 'n_bp', type: '容器', data: { blueprintId: 'bp_city', blueprintName: '城市清理', label: '城市清理' } }
    const data = nodeInfoDataOfNode(node, defs)!
    const kinds = data.resources!.map((r) => r.kind)
    expect(kinds).toEqual(['icon', 'script', 'help', 'source', 'file'])
    expect(data.resources!.find((r) => r.kind === 'help')).toMatchObject({ ok: true, content: '把输入网格按城市归并。' })
    expect(data.resources!.find((r) => r.kind === 'script')!.content).toContain('def cook()')
    expect(data.resources!.find((r) => r.kind === 'file')).toMatchObject({ ok: true, content: '未挂槽的内嵌文件' })

    const el = buildNodeInfoElement(data)
    expect(el.querySelector('[data-definition-resources]')).toBeTruthy()
    expect(el.querySelectorAll('.an-node-info__resource-row').length).toBe(5)
    expect(el.querySelector('[data-opdef-kind="help"] .an-node-info__resource-value')?.textContent).toBe('把输入网格按城市归并。')
    expect(el.querySelector('[data-opdef-kind="icon"] img')).toBeNull() // 信息窗只消费文本资源，不内联 HTML

    // 缺失引用：一行可读提示，不是空白
    const broken = opdefBlueprint('bp_bad', '缺图标', { 'help.txt': 'ok' }, { icon: 'opdef:.?nope.svg', help: 'opdef:.?help.txt' })
    const d2 = nodeInfoDataOfNode({ id: 'n_bad', type: '容器', data: { blueprintId: 'bp_bad', label: '缺图标' } }, { bp_bad: broken })!
    const miss = d2.resources!.find((r) => r.kind === 'icon')!
    expect(miss.ok).toBe(false)
    expect(miss.notice).toContain('没有内嵌资源')
    const el2 = buildNodeInfoElement(d2)
    expect(el2.querySelector('[data-opdef-kind="icon"]')?.getAttribute('data-opdef-status')).toBe('missing')
    expect(el2.querySelector('[data-opdef-kind="icon"] .an-node-info__resource-value')?.textContent).toContain('没有内嵌资源')
    // 普通节点没有资源段
    expect(nodeInfoDataOfNode({ id: 'n_plain', type: 'demo/probe', data: {} }, {})!.resources).toBeUndefined()
  })

  it('蓝图发现条目带 iconOpdef/iconNotice，节点库蓝图列表消费它们（内联图标 data URL / 缺失提示）', () => {
    resetBlueprintDiscoveryPreferences()
    const okDef = opdefBlueprint('bp_ok', '有图标', { 'icon.svg': '<svg viewBox="0 0 8 8"><rect width="8" height="8"/></svg>' }, { icon: 'opdef:.?icon.svg' })
    const badDef = opdefBlueprint('bp_bad', '缺图标', {}, { icon: 'opdef:.?nope.svg' })
    const defs = { bp_ok: okDef, bp_bad: badDef }
    const entries = blueprintEntriesFromDefs(defs, { allVersions: true })
    const ok = entries.find((e) => e.id === 'bp_ok')!
    const bad = entries.find((e) => e.id === 'bp_bad')!
    expect(ok.iconOpdef).toMatchObject({ ok: true, kind: 'icon' })
    expect(ok.iconNotice).toBe('')
    expect(bad.iconOpdef).toMatchObject({ ok: false, status: 'missing' })
    expect(bad.iconNotice).toContain('没有内嵌资源')
    expect(opdefIconDataUrl(ok.iconOpdef)).toMatch(/^data:image\/svg\+xml;charset=utf-8,/)
    expect(opdefIconDataUrl(bad.iconOpdef)).toBe('')
    // resolveOpdefAssetResources 直接消费四槽（运行时/信息窗共用同一解析）
    const res = resolveOpdefAssetResources(okDef, defs, 'bp_ok')
    expect(res.icon?.kind).toBe('icon')

    const panel = read('ui-NodeLibraryPanel.vue')
    expect(panel).toContain('opdefIconDataUrl(bp.iconOpdef)')
    expect(panel).toContain('bp.iconNotice')
    expect(panel).toContain('data-opdef-notice')
  })
})
