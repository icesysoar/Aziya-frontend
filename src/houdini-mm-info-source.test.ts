// @vitest-environment jsdom
// 票 06 / G2：中键节点信息窗的「定义来源」分区（归属::名字::版本 / 来源库 / 锁态）
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_DEFINITION_SOURCE, buildNodeInfoElement, closeNodeInfo, definitionSourceOfNode,
  nodeInfoDataOfNode, nodeInfoElement, openNodeInfo, refreshNodeInfo,
} from './node-info.ts'
import { initialBlueprintHdaMeta, withBlueprintHdaMeta } from './blueprint-hda.ts'
import { blueprintBadgeOf } from './blueprint-lock-state.ts'

function makeDefs(opts: { name?: string; displayName?: string } = {}) {
  const base = {
    id: 'bp-demo',
    name: opts.name || 'demo',
    display_name: opts.displayName || '示例蓝图',
    category: '用户',
    version: 1,
    inputs: [{ name: 'in', type: 'geo' }],
    outputs: [{ name: 'out', type: 'geo' }],
    nodes: [{ id: 'inner1', type: 'common/seed' }],
    links: [],
  }
  const def = withBlueprintHdaMeta(base, {
    ...initialBlueprintHdaMeta('acme', '1.2.0'),
    typeVersion: 2,
    source: 'workflow',
  })
  return { 'bp-demo': def }
}

function shellNode(extra: Record<string, unknown> = {}) {
  return {
    id: 'n-bp',
    type: '容器',
    data: { blueprintId: 'bp-demo', blueprintName: '示例蓝图', label: '示例蓝图', locked: true, ...extra },
  }
}

function sourceValues(el: HTMLElement): Record<string, string> {
  const out: Record<string, string> = {}
  for (const row of el.querySelectorAll('.an-node-info__source-row')) {
    out[row.getAttribute('data-field') || ''] = row.querySelector('.an-node-info__source-value')?.textContent || ''
  }
  return out
}

afterEach(() => {
  closeNodeInfo()
  document.body.innerHTML = ''
})

describe('G2 定义来源：蓝图壳取定义真值，普通节点给显式默认值', () => {
  it('蓝图壳：定义来源三项与定义元数据一致（归属::名字::版本 / 来源库 / 锁态）', () => {
    const defs = makeDefs()
    const node = shellNode()
    const data = nodeInfoDataOfNode(node, defs)
    expect(data).toBeTruthy()
    expect(data!.rows).toEqual([]) // 没有错误也要能给信息窗数据（定义来源照常显示）
    const lockedText = blueprintBadgeOf(node.data).aria // 锁态文案唯一判据 = blueprintBadgeOf
    expect(lockedText).toContain('已锁定')
    expect(data!.definitionSource).toMatchObject({
      identity: 'acme::demo::2',
      library: '工作流带入',
      lockState: lockedText,
      resolved: true,
    })

    const el = buildNodeInfoElement(data!)
    const box = el.querySelector('.an-node-info__source') as HTMLElement
    expect(box).toBeTruthy()
    expect(box.getAttribute('data-definition-source')).toBe('resolved')
    expect(box.querySelector('.an-node-info__source-title')?.textContent).toBe('定义来源')
    const labels = [...box.querySelectorAll('.an-node-info__source-label')].map((e) => e.textContent)
    expect(labels).toEqual(['归属::名字::版本', '来源库', '锁态'])
    expect(sourceValues(el)).toEqual({
      identity: 'acme::demo::2',
      library: '工作流带入',
      lock: lockedText,
    })
    // 锁态带 blueprintBadgeOf 的悬停说明（唯一判据）
    expect(box.querySelector('[data-field="lock"] .an-node-info__source-value')?.getAttribute('title')).toBe(blueprintBadgeOf(node.data).title)
    // 没有错误行时不出现错误分区，原有分区语义不变
    expect(el.querySelector('.an-node-info__section')).toBeNull()

    // 窗口真能打开并显示这一组
    const anchor = document.createElement('div')
    document.body.appendChild(anchor)
    openNodeInfo(anchor, data!, { pinned: true })
    expect(sourceValues(nodeInfoElement()!)).toEqual({
      identity: 'acme::demo::2',
      library: '工作流带入',
      lock: lockedText,
    })
  })

  it('改名或锁定状态变化后，信息窗显示随之更新', () => {
    const defs = makeDefs()
    const node = shellNode()
    const anchor = document.createElement('div')
    document.body.appendChild(anchor)
    openNodeInfo(anchor, nodeInfoDataOfNode(node, defs)!, { pinned: true })
    expect(sourceValues(nodeInfoElement()!).lock).toBe(blueprintBadgeOf(node.data).aria)
    expect(sourceValues(nodeInfoElement()!).lock).toContain('已锁定')

    // 解锁 → 有未保存改动：每次 nodeInfoDataOfNode 都现场读 node.data，refresh 回灌即更新
    Object.assign(node.data as any, { locked: false })
    expect(refreshNodeInfo(nodeInfoDataOfNode(node, defs)!)).toBe(true)
    expect(sourceValues(nodeInfoElement()!).lock).toBe(blueprintBadgeOf(node.data).aria)
    expect(sourceValues(nodeInfoElement()!).lock).toContain('已解锁')
    expect(sourceValues(nodeInfoElement()!).lock).not.toContain('未保存')
    Object.assign(node.data as any, { bpDirty: true })
    expect(refreshNodeInfo(nodeInfoDataOfNode(node, defs)!)).toBe(true)
    expect(sourceValues(nodeInfoElement()!).lock).toBe(blueprintBadgeOf(node.data).aria)
    expect(sourceValues(nodeInfoElement()!).lock).toContain('未保存改动')
    expect(nodeInfoElement()!.querySelector('[data-field="lock"] .an-node-info__source-value')?.getAttribute('title')).toContain('Save Node Type')

    // 改名（定义名 + 节点标签）：归属::名字::版本 与标题一起更新
    const renamed = makeDefs({ name: 'renamed', displayName: '改名后' })
    const node2 = shellNode({ label: '改名后' })
    const data2 = nodeInfoDataOfNode(node2, renamed)!
    expect(refreshNodeInfo(data2)).toBe(true)
    expect(nodeInfoElement()!.querySelector('.an-node-info__title')?.textContent).toBe('改名后')
    expect(sourceValues(nodeInfoElement()!).identity).toBe('acme::renamed::2')

    // 没有打开的窗口时 refresh 是空操作
    closeNodeInfo()
    expect(refreshNodeInfo(data2)).toBe(false)
  })

  it('普通节点：不出现假来源行，三项显示明确默认值；错误分区照旧', () => {
    const node = { id: 'n-plain', type: 'common/seed', data: { label: '种子 (Seed)', comment: '真实注释' } }
    const data = nodeInfoDataOfNode(node, makeDefs())!
    expect(data.definitionSource).toEqual(DEFAULT_DEFINITION_SOURCE)
    expect(data.definitionSource!.resolved).toBe(false)

    const el = buildNodeInfoElement(data)
    const box = el.querySelector('.an-node-info__source') as HTMLElement
    expect(box.getAttribute('data-definition-source')).toBe('default')
    const values = sourceValues(el)
    expect(values).toEqual({
      identity: DEFAULT_DEFINITION_SOURCE.identity,
      library: DEFAULT_DEFINITION_SOURCE.library,
      lock: DEFAULT_DEFINITION_SOURCE.lockState,
    })
    for (const v of Object.values(values)) expect(v.trim().length).toBeGreaterThan(0)
    // 不冒出 defs 里的蓝图归属/来源库
    expect(box.textContent).not.toContain('acme')
    expect(box.textContent).not.toContain('工作流带入')
    // 没有来源数据时 buildNodeInfoElement 也落到同一默认值，不留空白
    const bare = buildNodeInfoElement({ title: '裸节点', rows: [] })
    expect(sourceValues(bare)).toEqual(values)

    // 现有分区不变：普通节点的注释区照旧；错误节点的 Error 分区照旧且仍带默认来源行
    expect(el.querySelector('.an-node-info__comment-body')?.textContent).toBe('真实注释')
    const missing = nodeInfoDataOfNode({ id: 'n-miss', type: '__unknown__', data: { label: '缺节点' } }, makeDefs())!
    const errEl = buildNodeInfoElement(missing)
    expect(errEl.querySelector('.an-node-info__section[data-severity="error"] .an-node-info__section-label')?.textContent).toBe('1 Error')
    expect(sourceValues(errEl).identity).toBe(DEFAULT_DEFINITION_SOURCE.identity)
  })

  it('蓝图壳在库里查不到定义：不编造归属/来源库，锁态仍取节点真实状态', () => {
    const node = { id: 'n-x', type: '容器', data: { blueprintId: 'bp-missing', locked: false } }
    const src = definitionSourceOfNode(node, makeDefs())
    expect(src.resolved).toBe(false)
    expect(src.identity).toBe('未找到定义（bp-missing）')
    expect(src.library).toBe('未找到（蓝图库无此定义）')
    expect(src.lockState).toBe(blueprintBadgeOf(node.data).aria)
    expect(src.lockState).toContain('已解锁')
    expect(src.identity).not.toContain('acme')
    // 没传 defs 与空 defs 都不抛、不造假
    expect(definitionSourceOfNode(node).identity).toBe('未找到定义（bp-missing）')
  })
})
