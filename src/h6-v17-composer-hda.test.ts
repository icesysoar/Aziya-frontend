// @vitest-environment jsdom
// H6 V17：输入栏规范节点 HDA 外壳 + 外壳开关驱动内部原子 bypass 守卫
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { UI_TYPE_IDS } from './ui-types.ts'
import { NODE_SHAPES } from './node-shapes.generated.ts'
import { H6_PRESET_IDS } from './h6-canonical-alias.ts'
import { h6ShellAppearanceOf } from './h6-preset-appearance.ts'
import { h6PresetSwitchPatch } from './h6-preset-switch.ts'
import { executeGraph } from './core-execution-engine.ts'
import { runContainerSubgraph } from './node-subgraph-run.ts'
import { readPromotedParams, shellBypassTogglesOf, validatePromotedFrom } from './node-promote.ts'
import { applyShellToggleBypass } from './node-bypass.ts'
import { subgraphEnterDetail, commitContainerView } from './node-subgraph-container.ts'
import { NodeContent, setNodeContentHost } from './node-content.ts'
import { registerShellPackage, unregisterShellPackage } from './shell-package-runtime.ts'
import { checkPackageContract } from './shell-package-contract.ts'
import { loadShellPackageServers } from './sys-shell-package-server.ts'
import { ensureHdaSubgraphInstance, hydrateHdaDoc } from './h6-auto-upgrade.ts'
import { EXECUTOR_MAP } from '../node-packages/executor-loader.ts'
import { assembleRunners, missingTypesInGraph } from '../node-packages/task/core/task-run-surface.ts'
import { workflowReadiness } from '../node-packages/task/core/task-run-readiness.ts'
import { register as registerCanonical } from '../node-packages/h6-canonical-nodes/index.mjs'

const ROOT = path.join(__dirname, '..')
const PKG_DIR = path.join(ROOT, 'node-packages', 'h6-canonical-nodes')
const COMPOSER = 'canonical::composer::1'
const ATOM_TYPES = [
  'core.input.collect',
  'core.branch.gate',
  'core.widget.resolve',
  'core.object.merge',
  'core.output.publish',
  'core.json.stringify',
  'core.log.append',
  'core.bypass.shortCircuit',
  'core.store.set',
]
const USED_ATOMS = [
  'core.input.collect',
  'core.branch.gate',
  'core.bypass.shortCircuit',
  'core.object.merge',
  'core.store.set',
  'core.output.publish',
  'core.log.append',
]
const MANIFEST = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8')) as {
  id: string
  types: string[]
  [key: string]: unknown
}
const PRESETS: Record<string, { shape: string; label: string }> = {
  fifth: { shape: 'tilted', label: '输入栏' },
  workbuddy: { shape: 'squared', label: 'WorkBuddy 输入' },
  deepseek: { shape: 'circle', label: 'DeepSeek 输入' },
  trae: { shape: 'tabbed_left', label: 'Trae 输入' },
  evox: { shape: 'diamond', label: 'EvoX 输入' },
}

function collectorCtx(extra: Record<string, unknown> = {}): Record<string, any> {
  return {
    log: { info() {}, warn() {}, error() {} },
    manifest: MANIFEST,
    ...extra,
  }
}

function collectDefs(): Record<string, any> {
  const defs: Record<string, any> = {}
  registerCanonical({
    ...collectorCtx(),
    registerNode(def: Record<string, any>) {
      if (def && typeof def === 'object') defs[String(def.type)] = def
    },
  } as never)
  return defs
}

export interface GuardReport {
  ok: boolean
  issues: string[]
  defs: Record<string, any>
}

export function composerBypassGuard(ctx: Record<string, any>): GuardReport {
  const defs: Record<string, any> = {}
  registerCanonical({
    ...ctx,
    registerNode(def: Record<string, any>) {
      if (def && typeof def === 'object') defs[String(def.type)] = def
      ctx?.registerNode?.(def)
    },
  } as never)
  const issues: string[] = []
  for (const t of ATOM_TYPES) if (!defs[t]) issues.push(`missing-atom:${t}`)
  if (!defs[COMPOSER]?.subgraph) issues.push('composer-not-subgraph')
  return { ok: issues.length === 0, issues, defs }
}

async function withRegisteredPackage<T>(
  fn: (defs: Record<string, any>) => T | Promise<T>,
): Promise<T> {
  const defs = collectDefs()
  await registerShellPackage(MANIFEST.id, {
    manifest: MANIFEST as never,
    register: registerCanonical as never,
  } as never)
  try {
    return await fn(defs)
  } finally {
    unregisterShellPackage(MANIFEST.id)
  }
}

function containerNodeOf(
  def: Record<string, any>,
  id: string,
  widgetValues: Record<string, unknown> = {},
): Record<string, any> {
  const sub = JSON.parse(JSON.stringify(def.subgraph || {}))
  return {
    id,
    type: String(def.type),
    position: { x: 0, y: 0 },
    data: {
      nodeType: String(def.type),
      label: String(def.title || def.type),
      subgraph: sub,
      inputs: JSON.parse(JSON.stringify(sub.inputs || [])),
      outputs: JSON.parse(JSON.stringify(sub.outputs || [])),
      widgetValues,
    },
  }
}

function subgraphSignature(sub: Record<string, any> | undefined): string {
  return JSON.stringify({
    nodes: (sub?.nodes || []).map((n: Record<string, any>) => [n.id, n.type]),
    links: (sub?.links || []).map((l: Record<string, any>) => [l.source, l.target]),
  })
}

async function captureInner(def: Record<string, any>, widgetValues: Record<string, unknown>) {
  const node = containerNodeOf(def, 'cp-params', widgetValues)
  let captured: Array<Record<string, any>> = []
  await withRegisteredPackage(async () => {
    await runContainerSubgraph({}, node.data.widgetValues, {
      __currentNode: node as never,
      edges: [],
      log: () => {},
      warn: () => {},
      runGraph: async (inner: unknown[]) => {
        captured = inner as Array<Record<string, any>>
        return { results: new Map(), logs: [], errors: [] }
      },
    } as never)
  })
  return { node, captured }
}

describe('H6 V17 输入栏 HDA 外壳 + 外壳开关驱动 bypass 守卫', () => {
  it('1. 新增条件旁路与存储写入两种原子进 manifest.types 并带完整普通节点声明', () => {
    const { defs, issues } = composerBypassGuard(collectorCtx())
    for (const type of ATOM_TYPES) {
      expect(MANIFEST.types, `manifest.types 缺 ${type}`).toContain(type)
      const def = defs[type]
      expect(def, `缺原子定义 ${type}`).toBeTruthy()
      expect(def.subgraph, `${type} 不应是容器`).toBeUndefined()
      expect(def.codeSpec, `${type} 不应带 codeSpec`).toBeUndefined()
      expect(def.widgets && typeof def.widgets === 'object' && !Array.isArray(def.widgets), `${type} 缺 widgets`).toBe(true)
      expect(def.defaults && typeof def.defaults === 'object' && !Array.isArray(def.defaults), `${type} 缺 defaults`).toBe(true)
      for (const [key, w] of Object.entries(def.widgets || {})) {
        expect(UI_TYPE_IDS, `${type}.widgets.${key}`).toContain((w as { type?: string })?.type)
      }
      for (const key of Object.keys(def.defaults || {})) {
        expect(key in (def.widgets || {}), `${type}.defaults.${key} 不在 widgets 中`).toBe(true)
      }
      const inputs = def.inputs || {}
      expect(Object.keys(inputs).length, `${type} 缺输入口`).toBeGreaterThan(0)
      for (const [name, port] of Object.entries(inputs)) {
        expect(typeof (port as { required?: unknown })?.required, `${type}.inputs.${name}.required`).toBe('boolean')
      }
      expect(Object.keys(def.outputs || {}).length, `${type} 缺输出口`).toBeGreaterThan(0)
      expect(typeof def.execute, `${type} 缺执行器`).toBe('function')
    }
    expect(issues).toEqual([])
  })

  it('2. 输入栏注册为 subgraph 复合容器：10 节点 11 边、互斥旧字段全空', () => {
    const { defs } = composerBypassGuard(collectorCtx())
    const def = defs[COMPOSER]
    expect(def, `缺 ${COMPOSER} 定义`).toBeTruthy()
    expect(def.subgraph, `${COMPOSER} 应声明 subgraph`).toBeTruthy()
    for (const key of ['codeSpec', 'widgets', 'inputs', 'outputs', 'execute', 'renderBoard']) {
      expect(def[key], `${COMPOSER} 不应再声明 ${key}`).toBeUndefined()
    }
    const sub = def.subgraph as Record<string, any>
    expect(sub.nodes).toHaveLength(10)
    expect(sub.links).toHaveLength(11)
    for (const node of sub.nodes) {
      expect(USED_ATOMS, `内部节点 ${node.id} 类型`).toContain(node.type)
      expect(MANIFEST.types).toContain(node.type)
      expect(defs[node.type], `内部节点 ${node.id} 未登记`).toBeTruthy()
    }
    const sources = new Set(sub.links.map((l: Record<string, any>) => l.source))
    const targets = new Set(sub.links.map((l: Record<string, any>) => l.target))
    for (const node of sub.nodes) {
      expect(sources.has(node.id) || targets.has(node.id), `内部节点 ${node.id} 孤立`).toBe(true)
    }
    expect(checkPackageContract(PKG_DIR).errors, checkPackageContract(PKG_DIR).errors.join(' | ')).toEqual([])
  })

  it('3. 外壳参数 5 项提升来源命中内部真实原子控件，断链判错', () => {
    const { defs } = composerBypassGuard(collectorCtx())
    const def = defs[COMPOSER]
    const sub = def?.subgraph
    expect(sub, '缺子图').toBeTruthy()
    const params = readPromotedParams(sub)
    expect(params.map((p) => p.id)).toEqual(['show_attach', 'show_skill', 'show_command', 'placeholder', 'send_label'])
    const byId = Object.fromEntries(params.map((p) => [p.id, p]))
    expect(byId.show_attach?.promotedFrom).toEqual({ nodeId: 'attach', widgetKey: 'enabled' })
    expect(byId.show_skill?.promotedFrom).toEqual({ nodeId: 'skill', widgetKey: 'enabled' })
    expect(byId.show_command?.promotedFrom).toEqual({ nodeId: 'command', widgetKey: 'enabled' })
    expect(byId.placeholder?.promotedFrom).toEqual({ nodeId: 'collect', widgetKey: 'value' })
    expect(byId.send_label?.promotedFrom).toEqual({ nodeId: 'collect', widgetKey: 'send_label' })
    for (const key of ['show_attach', 'show_skill', 'show_command']) {
      expect(byId[key]?.bypasses, `${key} 应声明 bypasses`).toBe(true)
    }
    expect(byId.placeholder?.bypasses).toBeUndefined()
    expect(validatePromotedFrom(def)).toEqual([])

    for (const nodeId of ['attach', 'skill', 'command']) {
      const widget = defs['core.bypass.shortCircuit'].widgets || {}
      expect(widget.enabled, `条件旁路原子缺 enabled 控件`).toBeTruthy()
    }
    const collectWidgets = defs['core.input.collect'].widgets || {}
    expect(collectWidgets.value).toBeTruthy()
    expect(collectWidgets.send_label).toBeTruthy()

    const brokenNode = JSON.parse(JSON.stringify(def))
    const entries = brokenNode.subgraph.paramInterface
    const attachEntry = entries.find((e: Record<string, any>) => (e.key || e.id) === 'show_attach')
    attachEntry.importedFrom = { nodeId: 'missing-atom', widgetKey: 'enabled' }
    const nodeViolations = validatePromotedFrom(brokenNode)
    expect(nodeViolations).toHaveLength(1)
    expect(nodeViolations[0].reason).toBe('missing-node')

    const brokenWidget = JSON.parse(JSON.stringify(def))
    const entries2 = brokenWidget.subgraph.paramInterface
    const placeholderEntry = entries2.find((e: Record<string, any>) => (e.key || e.id) === 'placeholder')
    placeholderEntry.importedFrom = { nodeId: 'collect', widgetKey: 'not-a-widget' }
    const widgetViolations = validatePromotedFrom(brokenWidget)
    expect(widgetViolations).toHaveLength(1)
    expect(widgetViolations[0].reason).toBe('missing-widget')
  })

  it('4. 5 套预设外壳形状/标题与非法形状回落 tilted，切预设不改内部图', async () => {
    await withRegisteredPackage(async (defs) => {
      const def = defs[COMPOSER]
      const before = subgraphSignature(def.subgraph)
      for (const preset of H6_PRESET_IDS) {
        const view = h6ShellAppearanceOf(COMPOSER, { h6PresetId: preset })
        expect(view, `${COMPOSER}@${preset} 无外观`).toBeTruthy()
        expect(view?.presetId).toBe(preset)
        expect(view?.shape, `${COMPOSER}@${preset} shape`).toBe(PRESETS[preset].shape)
        expect(view?.label, `${COMPOSER}@${preset} label`).toBe(PRESETS[preset].label)
        expect(NODE_SHAPES[view!.shape], `${view?.shape} 不在真实形状表`).toBeTruthy()
        const patch = h6PresetSwitchPatch(COMPOSER, {}, preset)
        expect(patch.ok).toBe(true)
        expect(subgraphSignature(def.subgraph)).toBe(before)
      }
      const illegal = h6ShellAppearanceOf(COMPOSER, { h6PresetId: 'trae', shape: 'not-a-shape' })
      expect(illegal?.shape).toBe('tilted')
      const unknownPreset = h6ShellAppearanceOf(COMPOSER, { h6PresetId: 'unknown-preset' })
      expect(unknownPreset?.presetId).toBe('fifth')
      expect(unknownPreset?.shape).toBe('tilted')
      expect(unknownPreset?.label).toBe('输入栏')
    })
  })

  it('5. 改外壳参数把值注入内部原子控件且不污染包定义', async () => {
    const { defs } = composerBypassGuard(collectorCtx())
    const def = defs[COMPOSER]
    expect(def?.subgraph, '缺子图').toBeTruthy()
    const { captured } = await captureInner(def, { placeholder: '问点什么', send_label: '发吧', show_attach: false })
    expect(captured).toHaveLength(10)
    const collect = captured.find((n) => n.id === 'collect')
    const attach = captured.find((n) => n.id === 'attach')
    expect(collect?.data?.widgetValues?.value, '外壳 placeholder 未注入输入收集').toBe('问点什么')
    expect(collect?.data?.widgetValues?.send_label, '外壳 send_label 未注入输入收集').toBe('发吧')
    expect(attach?.data?.widgetValues?.enabled, '外壳 show_attach 未注入条件旁路').toBe(false)
    const defCollect = def.subgraph.nodes.find((n: Record<string, any>) => n.id === 'collect')
    const defAttach = def.subgraph.nodes.find((n: Record<string, any>) => n.id === 'attach')
    expect(defCollect?.data?.widgetValues?.value, '包定义被子图执行污染').toBe('给 Agent 说点什么…')
    expect(defAttach?.data?.widgetValues?.enabled, '包定义被子图执行污染').toBe(true)
  })

  it('6. 关闭附件/技能/命令开关 → 对应原子 bypass 标记、节点边不删；重开完全恢复', async () => {
    const { defs } = composerBypassGuard(collectorCtx())
    const def = defs[COMPOSER]
    expect(def?.subgraph, '缺子图').toBeTruthy()
    const plain = await captureInner(def, {})
    expect(plain.captured.some((n) => n.data?.bypass === true), '默认应无 bypass').toBe(false)

    const toggles = shellBypassTogglesOf(def.subgraph, { show_attach: false, show_skill: false, show_command: false })
    expect(toggles).toEqual({ attach: true, skill: true, command: true })
    const applied = applyShellToggleBypass({ nodes: def.subgraph.nodes, edges: def.subgraph.links }, toggles)
    expect(applied.nodes).toHaveLength(10)
    expect(applied.edges).toHaveLength(11)
    expect(applied.bypassed.sort()).toEqual(['attach', 'command', 'skill'])
    const flagged = applied.nodes.filter((n: any) => n.data?.bypass === true).map((n: any) => n.id).sort()
    expect(flagged).toEqual(['attach', 'command', 'skill'])

    const off = await captureInner(def, { show_attach: false, show_skill: false, show_command: false })
    expect(off.captured).toHaveLength(10)
    expect(off.captured.filter((n) => n.data?.bypass === true).map((n) => n.id).sort()).toEqual(['attach', 'command', 'skill'])
    expect(off.captured.filter((n) => n.data?.bypass === true).every((n) => n.data?.widgetValues?.enabled === false)).toBe(true)
    expect(subgraphSignature(def.subgraph)).toBe(subgraphSignature(plain.node.data.subgraph))

    const reopened = await captureInner(def, { show_attach: true, show_skill: true, show_command: true })
    expect(reopened.captured).toHaveLength(10)
    expect(reopened.captured.some((n) => n.data?.bypass === true)).toBe(false)
    expect(reopened.captured).toEqual(plain.captured)
  })

  it('7. 真实执行引擎 cook 输入栏容器与改造前等价（开关开/关两态）', async () => {
    const { defs } = composerBypassGuard(collectorCtx())
    const def = defs[COMPOSER]
    expect(def?.subgraph, '缺子图').toBeTruthy()
    await withRegisteredPackage(async () => {
      const run = async (id: string, widgetValues: Record<string, unknown>) => {
        const node = containerNodeOf(def, id, widgetValues)
        const res = await executeGraph([node] as never, [] as never, {} as never)
        expect(res.errors, JSON.stringify(res.errors)).toEqual([])
        return res.results.get(id)
      }
      expect(await run('cp-on', {})).toEqual({ OUT: { item0: '附件', item1: '技能', item2: '命令' } })
      expect(await run('cp-off-attach', { show_attach: false })).toEqual({ OUT: { item0: '技能', item1: '命令' } })
      expect(await run('cp-off-all', { show_attach: false, show_skill: false, show_command: false })).toEqual({ OUT: {} })
      expect(await run('cp-off-skill', { show_skill: false })).toEqual({ OUT: { item0: '附件', item1: '命令' } })
    })
  })

  it('8. 双击进入/退出写回内部子图往返一致，下钻视图反映外壳开关 bypass', () => {
    const { defs } = composerBypassGuard(collectorCtx())
    const def = defs[COMPOSER]
    expect(def?.subgraph, '缺子图').toBeTruthy()
    const node = containerNodeOf(def, 'cp-drill', { show_attach: false })
    const detail = subgraphEnterDetail(node)
    expect(detail, '不可进入子图').toBeTruthy()
    const entered = detail!.subgraph as Record<string, any>
    expect(entered.nodes).toHaveLength(10)
    expect(Array.from(new Set(entered.nodes.map((n: Record<string, any>) => n.type))).sort()).toEqual([...USED_ATOMS].sort())
    expect(entered.links).toHaveLength(11)
    const attach = entered.nodes.find((n: Record<string, any>) => n.id === 'attach')
    expect(attach.data.bypass, '下钻视图缺 bypass 旗标').toBe(true)
    expect(attach.data.widgetValues.enabled).toBe(false)
    const view = { subgraph: JSON.parse(JSON.stringify(entered)) }
    view.subgraph.nodes.find((n: Record<string, any>) => n.id === 'collect').data.widgetValues.value = '改过的占位'
    const saved = commitContainerView(node.data, view)
    expect(saved.saved).toBe(true)
    const again = subgraphEnterDetail(node)
    const againSub = (again?.subgraph || {}) as Record<string, any>
    expect(againSub.nodes.find((n: Record<string, any>) => n.id === 'collect').data.widgetValues.value).toBe('改过的占位')
    expect(subgraphSignature(againSub)).toBe(subgraphSignature(entered))
  })

  it('9. 应用态 NodeContent 只显示 HDA 外壳：无 Board/JSON/顶部原始参数行', async () => {
    await withRegisteredPackage(async (defs) => {
      const def = defs[COMPOSER]
      expect(def?.subgraph, '缺子图').toBeTruthy()
      setNodeContentHost({ getNodeDef: () => null })
      const node = containerNodeOf(def, 'cp-ui', { h6PresetId: 'workbuddy' })
      const wrapper = mount(NodeContent, { attachTo: document.body, props: { node } })
      await nextTick()
      try {
        const shells = wrapper.findAll('[data-hda-shell]')
        expect(shells.length, '应用态缺 HDA 外壳').toBe(1)
        expect(shells[0].attributes('data-hda-shell')).toBe('squared')
        expect(wrapper.text()).toContain('WorkBuddy 输入')
        expect(wrapper.find('[data-panel]').exists(), '不应显示 Board 面板').toBe(false)
        expect(wrapper.find('.node-content__params').exists(), '不应显示顶部原始参数行').toBe(false)
        expect(wrapper.text()).not.toContain('应用形态加载中')
        expect(wrapper.text()).not.toContain('暂无界面配置项')
      } finally {
        wrapper.unmount()
      }
    })
  })

  it('10. 包后端导出 9 原子执行器（含条件旁路/存储写入），能力预检对输入栏无缺失执行器', async () => {
    const { defs } = composerBypassGuard(collectorCtx())
    const def = defs[COMPOSER]
    expect(def?.subgraph, '缺子图').toBeTruthy()
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'h6-v17-pkg-'))
    const installed: string[] = []
    try {
      const copy = path.join(tmp, MANIFEST.id)
      fs.cpSync(PKG_DIR, copy, { recursive: true })
      const loaded = await loadShellPackageServers(tmp)
      expect(loaded.report.failed, JSON.stringify(loaded.report.failed)).toEqual([])
      for (const type of ATOM_TYPES) {
        expect(typeof loaded.executors[type], `后端缺执行器 ${type}`).toBe('function')
      }
      const bypass = loaded.executors['core.bypass.shortCircuit'] as (i: Record<string, unknown>, c: unknown) => unknown
      expect(await bypass({ INPUT: 'src', payload: '附件', enabled: true }, {})).toEqual({ OUT: '附件' })
      expect(await bypass({ INPUT: 'src' }, {})).toEqual({ OUT: 'src' })
      const store = loaded.executors['core.store.set'] as (i: Record<string, unknown>, c: unknown) => unknown
      const mem = new Map<string, unknown>()
      const ctx = { storage: (k: string, v?: unknown) => { if (v !== undefined) mem.set(k, v); return mem.get(k) } }
      expect(await store({ INPUT: { a: 1 }, key: 'composer.message' }, ctx)).toEqual({ OUT: { a: 1 } })
      expect(mem.get('composer.message')).toEqual({ a: 1 })
      await expect(store({ INPUT: 1, key: 'k' }, {})).rejects.toThrow(/storage/)

      for (const [type, fn] of Object.entries(loaded.executors)) {
        EXECUTOR_MAP[type] = ((_node: unknown, inputs: Record<string, unknown>, ctx2: unknown) =>
          (fn as (i: Record<string, unknown>, c: unknown) => unknown)(inputs, ctx2)) as never
        installed.push(type)
      }
      const { map } = assembleRunners()
      const graphNode = {
        id: 'cp',
        type: COMPOSER,
        data: { nodeType: COMPOSER, subgraph: JSON.parse(JSON.stringify(def.subgraph)) },
      }
      const missing = missingTypesInGraph([graphNode], map as never)
      expect(missing, `输入栏预检仍缺执行器：${missing.join(', ')}`).toEqual([])
      const readiness = workflowReadiness([graphNode], { missingExecutors: missing })
      expect(readiness.ready).toBe(true)
      expect(readiness.blockedBy).toEqual([])
    } finally {
      for (const type of installed) delete (EXECUTOR_MAP as Record<string, unknown>)[type]
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('11. 旧图输入栏节点自动补齐内部子图：外观与旧参数保留、幂等', () => {
    const { defs } = composerBypassGuard(collectorCtx())
    const def = defs[COMPOSER]
    const oldNode = {
      id: 'cp-old',
      type: COMPOSER,
      position: { x: 55, y: 66 },
      data: {
        nodeType: COMPOSER,
        h6Canonical: COMPOSER,
        h6UpgradeVersion: 1,
        h6PresetId: 'evox',
        shape: 'diamond',
        color: 'var(--an-warn)',
        title: '我的输入栏',
        widgetValues: { show_attach: false, show_skill: true, show_command: false, placeholder: '旧占位', send_label: '旧发送' },
      },
    }
    const once = ensureHdaSubgraphInstance(oldNode, def)
    expect(once.id).toBe('cp-old')
    expect(once.position).toEqual({ x: 55, y: 66 })
    expect(once.data.h6PresetId).toBe('evox')
    expect(once.data.shape).toBe('diamond')
    expect(once.data.color).toBe('var(--an-warn)')
    expect(once.data.title).toBe('我的输入栏')
    expect(once.data.widgetValues).toEqual({ show_attach: false, show_skill: true, show_command: false, placeholder: '旧占位', send_label: '旧发送' })
    const sub = (once.data as Record<string, any>).subgraph as Record<string, any>
    expect(sub.nodes).toHaveLength(10)
    expect(sub.links).toHaveLength(11)
    expect(sub.nodes.find((n: Record<string, any>) => n.id === 'attach').data.widgetValues.enabled).toBe(false)
    expect(sub.nodes.find((n: Record<string, any>) => n.id === 'collect').data.widgetValues.value).toBe('旧占位')
    expect(sub.nodes.find((n: Record<string, any>) => n.id === 'collect').data.widgetValues.send_label).toBe('旧发送')
    expect(ensureHdaSubgraphInstance(once, def)).toBe(once)
    const twice = hydrateHdaDoc({ nodes: [oldNode] }, { definitions: { [COMPOSER]: def } })
    const twiceAgain = hydrateHdaDoc(twice, { definitions: { [COMPOSER]: def } })
    expect(twiceAgain).toBe(twice)
  })
})
