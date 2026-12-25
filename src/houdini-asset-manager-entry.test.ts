// @vitest-environment node
/**
 * houdini-asset-manager-entry.test.ts — 票 03 / G8：Asset Manager 式资产库管理入口
 * 验收：
 *  1) 清单列出各来源蓝图资产（名字/版本/来源库/内置或本地/可用状态），同名多版本可切换生效版本，
 *     切换后画布展开与搜索清单都指向所选那份。
 *  2) 卸载本地副本后清单移除该条且不影响内置资产；内置资产卸载不可用；
 *     设置弹窗已接通「资产库」管理入口（registerSettingsBlock + 面板）。
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  assetLibraryEntries, expandWorkflow, getBlueprintDef, loadBlueprintDefs, uninstallAssetLibraryEntry,
} from './node-blueprint-manager.ts'
import { initialBlueprintHdaMeta, withBlueprintHdaMeta } from './blueprint-hda.ts'
import { blueprintEntriesFromDefs, resetBlueprintDiscoveryPreferences, useBlueprintDefinition } from './blueprint-discovery.ts'
import { resetHdaTypeRegistry } from './hda-type-registry.ts'

function makeBlueprint(id: string, name: string, opts: {
  displayName?: string; version?: number; typeVersion?: number; assetVersion?: string
  namespace?: string; source?: 'user' | 'workflow'; marker?: string
} = {}) {
  return withBlueprintHdaMeta({
    id,
    name,
    display_name: opts.displayName || name,
    category: '用户',
    version: opts.version || 1,
    inputs: [{ id: 'in_1', label: '输入' }],
    outputs: [{ id: 'out_1', label: '输出' }],
    nodes: [{ id: 1, type: 'demo.city', data: { marker: opts.marker || id } }],
    links: [],
  }, {
    ...initialBlueprintHdaMeta(opts.namespace || 'user', opts.assetVersion || '1.0.0'),
    typeVersion: opts.typeVersion || 1,
    source: opts.source || 'user',
  })
}

describe('G8 · 资产库式管理入口（来源查看 / 切换生效版本 / 卸载本地副本）', () => {
  const originalFetch = globalThis.fetch
  let store: Record<string, any> = {}
  let calls: string[] = []

  beforeEach(() => {
    resetHdaTypeRegistry()
    resetBlueprintDiscoveryPreferences()
    store = {}
    calls = []
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input)
      const method = String(init?.method || 'GET').toUpperCase()
      calls.push(`${method} ${url}`)
      if (url.endsWith('/api/subgraph/defs')) {
        return {
          ok: true, status: 200,
          json: async () => ({ success: true, defs: JSON.parse(JSON.stringify(store)), name_index: { '城市清理': 'bp_city_v2' } }),
        }
      }
      if (url.endsWith('/api/subgraph/delete')) {
        const body = JSON.parse(String(init?.body || '{}'))
        const key = String(body.id || body.name || '')
        let hit = key && store[key] ? key : ''
        if (!hit) {
          for (const [k, raw] of Object.entries(store)) {
            if (raw && (raw.id === key || raw.name === key || raw.display_name === key)) { hit = k; break }
          }
        }
        if (!hit) return { ok: false, status: 404, json: async () => ({ success: false, error: 'not found: ' + key }) }
        delete store[hit]
        return { ok: true, status: 200, json: async () => ({ success: true, id: hit, name: key }) }
      }
      return { ok: false, status: 404, json: async () => ({ success: false, error: 'unexpected ' + url }) }
    }) as unknown as typeof fetch
  })

  afterEach(() => { globalThis.fetch = originalFetch })

  it('清单按来源列出名字/版本/来源库/内置或本地/可用状态，同名多版本可切换生效版本并贯通画布与搜索', async () => {
    store = {
      bp_city_v1: makeBlueprint('bp_city_v1', '城市清理', { displayName: '城市清理 · 旧版', version: 1, typeVersion: 1, assetVersion: '1.0.0', marker: 'old' }),
      bp_city_v2: makeBlueprint('bp_city_v2', '城市清理', { displayName: '城市清理 · 新版', version: 2, typeVersion: 2, assetVersion: '2.0.0', marker: 'new' }),
      bp_wf: makeBlueprint('bp_wf', '工作流带入项', { source: 'workflow', version: 1 }),
      bp_builtin: makeBlueprint('bp_builtin', '壳内置示例', { namespace: 'shell', version: 1 }),
      // 读坏的定义（无节点无接口）：列出但标不可用
      bp_broken: { id: 'bp_broken', name: '坏资产', display_name: '坏资产', version: 3, nodes: [], links: [] },
    }
    const { defs } = await loadBlueprintDefs(true)
    const entries = assetLibraryEntries(defs)

    const cityRows = entries.filter((e: any) => e.stem === '城市清理')
    expect(cityRows).toHaveLength(2)
    expect(cityRows.every((e: any) => e.library === '用户库' && e.libraryLabel === '用户库 · user')).toBe(true)
    expect(cityRows.every((e: any) => e.builtin === false && e.local === true && e.uninstallable === true)).toBe(true)
    expect(cityRows.every((e: any) => e.available === true && e.status === '可用')).toBe(true)
    expect(cityRows.every((e: any) => e.versionCount === 2)).toBe(true)
    expect(cityRows.map((e: any) => e.name).sort()).toEqual(['城市清理 · 新版', '城市清理 · 旧版'])
    // 默认生效版本 = typeVersion 最高那份
    expect(cityRows.filter((e: any) => e.isActive).map((e: any) => e.id)).toEqual(['bp_city_v2'])

    const wf = entries.find((e: any) => e.id === 'bp_wf')
    expect(wf).toMatchObject({ source: 'workflow', library: '工作流带入', libraryLabel: '工作流带入 · user', builtin: false, local: true, available: true })

    const builtin = entries.find((e: any) => e.id === 'bp_builtin')
    expect(builtin).toMatchObject({ source: 'builtin', library: '内置库', libraryLabel: '内置库 · shell', builtin: true, local: false, uninstallable: false, available: true, status: '可用' })

    const broken = entries.find((e: any) => e.id === 'bp_broken')
    expect(broken!).toMatchObject({ available: false, status: '不可用' })
    expect(broken!.availabilityReason).toBeTruthy()

    // 同名多版本切换：选旧版生效 → 资产清单 isActive、搜索清单 current、画布展开、按名解析全部跟到旧版
    expect(getBlueprintDef('城市清理').id).toBe('bp_city_v2')
    expect(useBlueprintDefinition('bp_city_v1', defs)).toBe(true)
    const afterSwitch = assetLibraryEntries(defs)
    expect(afterSwitch.filter((e: any) => e.stem === '城市清理' && e.isActive).map((e: any) => e.id)).toEqual(['bp_city_v1'])
    const searchCurrent = blueprintEntriesFromDefs(defs).find((e) => e.key === 'user::城市清理')
    expect(searchCurrent?.id).toBe('bp_city_v1')
    expect(getBlueprintDef('城市清理').id).toBe('bp_city_v1')
    expect(getBlueprintDef('user::城市清理').id).toBe('bp_city_v1')
    // 精确 id 仍取那一份，不被会话偏好串改
    expect(getBlueprintDef('bp_city_v2').id).toBe('bp_city_v2')

    const expanded: any = await expandWorkflow({
      last_node_id: 10,
      nodes: [{ id: 1, type: 'bp_city_v1', data: {} }],
      definitions: { subgraphs: [{ id: '城市清理', name: '城市清理', version: 1 }] },
    }, false)
    expect(expanded.definitions.subgraphs[0].nodes[0].data.marker).toBe('old')
  })

  it('卸载本地副本后清单移除该条且不影响内置资产，内置资产卸载不可用；设置弹窗已接通管理入口', async () => {
    store = {
      bp_local: makeBlueprint('bp_local', '本地副本', { version: 1 }),
      bp_local_keep: makeBlueprint('bp_local_keep', '本地副本', { version: 2, typeVersion: 2 }),
      bp_builtin: makeBlueprint('bp_builtin', '内置保留', { namespace: 'shell', version: 1 }),
    }
    let { defs } = await loadBlueprintDefs(true)
    expect(assetLibraryEntries(defs).map((e: any) => e.id).sort()).toEqual(['bp_builtin', 'bp_local', 'bp_local_keep'])

    // 内置：不可卸载，调用被拒绝且后端未收到删除请求
    const refused = await uninstallAssetLibraryEntry('bp_builtin', defs)
    expect(refused.ok).toBe(false)
    expect(refused.reason).toBe('builtin')
    expect(store.bp_builtin).toBeTruthy()
    expect(calls.some((c) => c.includes('/api/subgraph/delete'))).toBe(false)

    // 本地：按 id 精确卸载这一份，同名另一版本与内置资产都保留
    const removed = await uninstallAssetLibraryEntry('bp_local', defs)
    expect(removed.ok).toBe(true)
    expect(store.bp_local).toBeUndefined()
    expect(store.bp_local_keep).toBeTruthy()
    expect(store.bp_builtin).toBeTruthy()
    expect(calls.some((c) => c.includes('DELETE') && c.includes('/api/subgraph/delete'))).toBe(true)

    defs = (await loadBlueprintDefs()).defs
    const after = assetLibraryEntries(defs)
    expect(after.some((e: any) => e.id === 'bp_local')).toBe(false)
    expect(after.find((e: any) => e.id === 'bp_local_keep')).toMatchObject({ builtin: false, local: true, available: true })
    expect(after.find((e: any) => e.id === 'bp_builtin')).toMatchObject({ builtin: true, local: false, uninstallable: false, available: true })

    // 清单外的不存在资产走 not-found，不误删别人
    const missing = await uninstallAssetLibraryEntry('bp_not_exist', defs)
    expect(missing).toMatchObject({ ok: false, reason: 'not-found' })

    // 设置弹窗接通：注册 assetLibrary 区块 + 面板使用资产库判据与操作按钮
    const root = process.cwd()
    const settingsSrc = readFileSync(resolve(root, 'src/SettingsModal.vue'), 'utf8')
    expect(settingsSrc).toContain("registerSettingsBlock('assetLibrary'")
    expect(settingsSrc).toContain("from './ui-AssetManagerPanel.vue'")
    const panelSrc = readFileSync(resolve(root, 'src/ui-AssetManagerPanel.vue'), 'utf8')
    for (const token of [
      'assetLibraryEntries', 'useBlueprintDefinition', 'uninstallAssetLibraryEntry',
      '来源库', '内置', '本地', '可用', '使用此版本', '卸载本地副本', '内置不可卸载',
    ]) {
      expect(panelSrc, `面板缺少 ${token}`).toContain(token)
    }
  })
})
