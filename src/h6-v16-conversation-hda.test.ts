// @vitest-environment jsdom
// H6 V16：主对话规范节点 HDA 外壳守卫（只走包 register(ctx) 与壳公开入口）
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
import { readPromotedParams, validatePromotedFrom } from './node-promote.ts'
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
const CONVERSATION = 'canonical::conversation::1'
const ATOM_TYPES = [
  'core.input.collect',
  'core.branch.gate',
  'core.widget.resolve',
  'core.object.merge',
  'core.output.publish',
  'core.json.stringify',
  'core.log.append',
]
const USED_ATOMS = ATOM_TYPES.filter((t) => t !== 'core.branch.gate')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8')) as {
  id: string
  types: string[]
  [key: string]: unknown
}
const PRESETS: Record<string, { shape: string; label: string }> = {
  fifth: { shape: 'squared', label: '主对话' },
  workbuddy: { shape: 'tilted', label: 'WorkBuddy 对话' },
  deepseek: { shape: 'circle', label: 'DeepSeek 对话' },
  trae: { shape: 'tabbed_left', label: 'Trae 对话' },
  evox: { shape: 'diamond', label: 'EvoX 对话' },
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

export function conversationHdaGuard(ctx: Record<string, any>): GuardReport {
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
  if (!defs[CONVERSATION]?.subgraph) issues.push('conversation-not-subgraph')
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

describe('H6 V16 主对话 HDA 外壳守卫', () => {
  it('1. 新增 JSON 序列化与日志追加两种原子进 manifest.types 并带完整普通节点声明', () => {
    const { defs, issues } = conversationHdaGuard(collectorCtx())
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

  it('2. 主对话注册为 subgraph 复合容器：6 节点 5 边、互斥旧字段全空', () => {
    const { defs } = conversationHdaGuard(collectorCtx())
    const def = defs[CONVERSATION]
    expect(def, `缺 ${CONVERSATION} 定义`).toBeTruthy()
    expect(def.subgraph, `${CONVERSATION} 应声明 subgraph`).toBeTruthy()
    for (const key of ['codeSpec', 'widgets', 'inputs', 'outputs', 'execute', 'renderBoard']) {
      expect(def[key], `${CONVERSATION} 不应再声明 ${key}`).toBeUndefined()
    }
    const sub = def.subgraph as Record<string, any>
    expect(sub.nodes).toHaveLength(6)
    expect(sub.links).toHaveLength(5)
    expect(sub.nodes.map((n: Record<string, any>) => n.type).sort()).toEqual([...USED_ATOMS].sort())
    for (const node of sub.nodes) {
      expect(ATOM_TYPES, `内部节点 ${node.id} 类型`).toContain(node.type)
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

  it('3. 外壳参数 title/empty_text/render_mode 提升来源命中内部真实原子控件，断链判错', () => {
    const { defs } = conversationHdaGuard(collectorCtx())
    const def = defs[CONVERSATION]
    const sub = def?.subgraph
    expect(sub, '缺子图').toBeTruthy()
    const params = readPromotedParams(sub)
    const byId = Object.fromEntries(params.map((p) => [p.id, p]))
    expect(byId.title?.promotedFrom).toEqual({ nodeId: 'header', widgetKey: 'title' })
    expect(byId.empty_text?.promotedFrom).toEqual({ nodeId: 'header', widgetKey: 'empty_text' })
    expect(byId.render_mode?.promotedFrom).toEqual({ nodeId: 'header', widgetKey: 'render_mode' })
    expect(validatePromotedFrom(def)).toEqual([])

    const headerWidgets = defs['core.widget.resolve'].widgets || {}
    for (const key of ['title', 'empty_text', 'render_mode']) {
      expect(headerWidgets[key], `控件解析原子缺真实控件 ${key}`).toBeTruthy()
    }

    const brokenNode = JSON.parse(JSON.stringify(def))
    const entries = brokenNode.subgraph.paramInterface
    const titleEntry = entries.find((e: Record<string, any>) => (e.key || e.id) === 'title')
    titleEntry.importedFrom = { nodeId: 'missing-atom', widgetKey: 'title' }
    const nodeViolations = validatePromotedFrom(brokenNode)
    expect(nodeViolations).toHaveLength(1)
    expect(nodeViolations[0].reason).toBe('missing-node')

    const brokenWidget = JSON.parse(JSON.stringify(def))
    const entries2 = brokenWidget.subgraph.paramInterface
    const emptyEntry = entries2.find((e: Record<string, any>) => (e.key || e.id) === 'empty_text')
    emptyEntry.importedFrom = { nodeId: 'header', widgetKey: 'not-a-widget' }
    const widgetViolations = validatePromotedFrom(brokenWidget)
    expect(widgetViolations).toHaveLength(1)
    expect(widgetViolations[0].reason).toBe('missing-widget')
  })

  it('4. 5 套预设外壳形状/标题与非法形状回落 tilted，切预设不改内部图', async () => {
    await withRegisteredPackage(async (defs) => {
      const def = defs[CONVERSATION]
      const before = subgraphSignature(def.subgraph)
      for (const preset of H6_PRESET_IDS) {
        const view = h6ShellAppearanceOf(CONVERSATION, { h6PresetId: preset })
        expect(view, `${CONVERSATION}@${preset} 无外观`).toBeTruthy()
        expect(view?.presetId).toBe(preset)
        expect(view?.shape, `${CONVERSATION}@${preset} shape`).toBe(PRESETS[preset].shape)
        expect(view?.label, `${CONVERSATION}@${preset} label`).toBe(PRESETS[preset].label)
        expect(NODE_SHAPES[view!.shape], `${view?.shape} 不在真实形状表`).toBeTruthy()
        const patch = h6PresetSwitchPatch(CONVERSATION, {}, preset)
        expect(patch.ok).toBe(true)
        expect(subgraphSignature(def.subgraph)).toBe(before)
      }
      const illegal = h6ShellAppearanceOf(CONVERSATION, { h6PresetId: 'deepseek', shape: 'not-a-shape' })
      expect(illegal?.shape).toBe('tilted')
      const unknownPreset = h6ShellAppearanceOf(CONVERSATION, { h6PresetId: 'unknown-preset' })
      expect(unknownPreset?.presetId).toBe('fifth')
      expect(unknownPreset?.shape).toBe('squared')
      expect(unknownPreset?.label).toBe('主对话')
    })
  })

  it('5. 改外壳参数把值注入内部原子控件且不污染包定义', async () => {
    const { defs } = conversationHdaGuard(collectorCtx())
    const def = defs[CONVERSATION]
    expect(def?.subgraph, '缺子图').toBeTruthy()
    const node = containerNodeOf(def, 'cv-params', { title: '我的对话', empty_text: '空态', render_mode: 'plain' })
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
    expect(captured).toHaveLength(6)
    const header = captured.find((n) => n.id === 'header')
    expect(header?.data?.widgetValues?.title, '外壳 title 未注入控件解析').toBe('我的对话')
    expect(header?.data?.widgetValues?.empty_text, '外壳 empty_text 未注入控件解析').toBe('空态')
    expect(header?.data?.widgetValues?.render_mode, '外壳 render_mode 未注入控件解析').toBe('plain')
    const defHeader = def.subgraph.nodes.find((n: Record<string, any>) => n.id === 'header')
    expect(defHeader?.data?.widgetValues?.title, '包定义被子图执行污染').toBe('主对话')
    expect(defHeader?.data?.widgetValues?.empty_text, '包定义被子图执行污染').toBe('')
  })

  it('6. 真实执行引擎 cook 主对话容器与改造前等价', async () => {
    const { defs } = conversationHdaGuard(collectorCtx())
    const def = defs[CONVERSATION]
    expect(def?.subgraph, '缺子图').toBeTruthy()
    await withRegisteredPackage(async () => {
      const plain = containerNodeOf(def, 'cv-cook')
      const res = await executeGraph([plain] as never, [] as never, {} as never)
      expect(res.errors, JSON.stringify(res.errors)).toEqual([])
      expect(res.results.get('cv-cook')).toEqual({ OUT: '{"item0":"主对话"}' })

      const titled = containerNodeOf(def, 'cv-cook-title', { title: '新标题' })
      const res2 = await executeGraph([titled] as never, [] as never, {} as never)
      expect(res2.errors, JSON.stringify(res2.errors)).toEqual([])
      expect(res2.results.get('cv-cook-title')).toEqual({ OUT: '{"item0":"新标题"}' })
    })
  })

  it('7. 双击进入/退出写回内部子图往返一致', () => {
    const { defs } = conversationHdaGuard(collectorCtx())
    const def = defs[CONVERSATION]
    expect(def?.subgraph, '缺子图').toBeTruthy()
    const node = containerNodeOf(def, 'cv-drill')
    const detail = subgraphEnterDetail(node)
    expect(detail, '不可进入子图').toBeTruthy()
    const entered = detail!.subgraph as Record<string, any>
    expect(entered.nodes).toHaveLength(6)
    expect(entered.nodes.map((n: Record<string, any>) => n.type).sort()).toEqual([...USED_ATOMS].sort())
    expect(entered.links).toHaveLength(5)
    const view = { subgraph: JSON.parse(JSON.stringify(entered)) }
    view.subgraph.nodes.find((n: Record<string, any>) => n.id === 'header').data.widgetValues.title = '改过的标题'
    const saved = commitContainerView(node.data, view)
    expect(saved.saved).toBe(true)
    const again = subgraphEnterDetail(node)
    const againSub = (again?.subgraph || {}) as Record<string, any>
    expect(againSub.nodes.find((n: Record<string, any>) => n.id === 'header').data.widgetValues.title).toBe('改过的标题')
    expect(subgraphSignature(againSub)).toBe(subgraphSignature(entered))
  })

  it('8. 应用态 NodeContent 只显示 HDA 外壳：无 Board/JSON/顶部原始参数行', async () => {
    await withRegisteredPackage(async (defs) => {
      const def = defs[CONVERSATION]
      expect(def?.subgraph, '缺子图').toBeTruthy()
      setNodeContentHost({ getNodeDef: () => null })
      const node = containerNodeOf(def, 'cv-ui', { h6PresetId: 'deepseek' })
      const wrapper = mount(NodeContent, { attachTo: document.body, props: { node } })
      await nextTick()
      try {
        const shells = wrapper.findAll('[data-hda-shell]')
        expect(shells.length, '应用态缺 HDA 外壳').toBe(1)
        expect(shells[0].attributes('data-hda-shell')).toBe('circle')
        expect(wrapper.text()).toContain('DeepSeek 对话')
        expect(wrapper.find('[data-panel]').exists(), '不应显示 Board 面板').toBe(false)
        expect(wrapper.find('.node-content__params').exists(), '不应显示顶部原始参数行').toBe(false)
        expect(wrapper.text()).not.toContain('应用形态加载中')
        expect(wrapper.text()).not.toContain('暂无界面配置项')
      } finally {
        wrapper.unmount()
      }
    })
  })

  it('9. 包后端导出 7 原子执行器（含 JSON 序列化/日志追加），能力预检对主对话无缺失执行器', async () => {
    const { defs } = conversationHdaGuard(collectorCtx())
    const def = defs[CONVERSATION]
    expect(def?.subgraph, '缺子图').toBeTruthy()
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'h6-v16-pkg-'))
    const installed: string[] = []
    try {
      const copy = path.join(tmp, MANIFEST.id)
      fs.cpSync(PKG_DIR, copy, { recursive: true })
      const loaded = await loadShellPackageServers(tmp)
      expect(loaded.report.failed, JSON.stringify(loaded.report.failed)).toEqual([])
      for (const type of ATOM_TYPES) {
        expect(typeof loaded.executors[type], `后端缺执行器 ${type}`).toBe('function')
      }
      const stringify = loaded.executors['core.json.stringify'] as (i: Record<string, unknown>, c: unknown) => unknown
      expect(await stringify({ INPUT: { a: 1 } }, {})).toEqual({ OUT: '{"a":1}' })
      expect(await stringify({ INPUT: 'already' }, {})).toEqual({ OUT: 'already' })
      expect(await stringify({ INPUT: null }, {})).toEqual({ OUT: 'null' })
      const logs: string[] = []
      const append = loaded.executors['core.log.append'] as (i: Record<string, unknown>, c: unknown) => unknown
      expect(await append({ INPUT: 'x', tag: 'conversation' }, { log: (m: string) => logs.push(m) })).toEqual({ OUT: 'x' })
      expect(logs).toEqual(['[H6] conversation'])

      for (const [type, fn] of Object.entries(loaded.executors)) {
        EXECUTOR_MAP[type] = ((_node: unknown, inputs: Record<string, unknown>, ctx: unknown) =>
          (fn as (i: Record<string, unknown>, c: unknown) => unknown)(inputs, ctx)) as never
        installed.push(type)
      }
      const { map } = assembleRunners()
      const graphNode = {
        id: 'cv',
        type: CONVERSATION,
        data: { nodeType: CONVERSATION, subgraph: JSON.parse(JSON.stringify(def.subgraph)) },
      }
      const missing = missingTypesInGraph([graphNode], map as never)
      expect(missing, `主对话预检仍缺执行器：${missing.join(', ')}`).toEqual([])
      const readiness = workflowReadiness([graphNode], { missingExecutors: missing })
      expect(readiness.ready).toBe(true)
      expect(readiness.blockedBy).toEqual([])
    } finally {
      for (const type of installed) delete (EXECUTOR_MAP as Record<string, unknown>)[type]
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('10. 旧图主对话节点自动补齐内部子图：外观与旧参数保留、幂等', () => {
    const { defs } = conversationHdaGuard(collectorCtx())
    const def = defs[CONVERSATION]
    const oldNode = {
      id: 'cv-old',
      type: CONVERSATION,
      position: { x: 33, y: 44 },
      data: {
        nodeType: CONVERSATION,
        h6Canonical: CONVERSATION,
        h6UpgradeVersion: 1,
        h6PresetId: 'trae',
        shape: 'diamond',
        color: 'var(--an-ok)',
        title: '我改过的名',
        widgetValues: { title: '旧标题', empty_text: '旧空态', render_mode: 'html' },
      },
    }
    const once = ensureHdaSubgraphInstance(oldNode, def)
    expect(once.id).toBe('cv-old')
    expect(once.position).toEqual({ x: 33, y: 44 })
    expect(once.data.h6PresetId).toBe('trae')
    expect(once.data.shape).toBe('diamond')
    expect(once.data.color).toBe('var(--an-ok)')
    expect(once.data.title).toBe('我改过的名')
    expect(once.data.widgetValues).toEqual({ title: '旧标题', empty_text: '旧空态', render_mode: 'html' })
    const sub = (once.data as Record<string, any>).subgraph as Record<string, any>
    expect(sub.nodes).toHaveLength(6)
    expect(sub.links).toHaveLength(5)
    const header = sub.nodes.find((n: Record<string, any>) => n.id === 'header')
    expect(header.data.widgetValues.title).toBe('旧标题')
    expect(header.data.widgetValues.empty_text).toBe('旧空态')
    expect(header.data.widgetValues.render_mode).toBe('html')
    expect(ensureHdaSubgraphInstance(once, def)).toBe(once)
    const twice = hydrateHdaDoc({ nodes: [oldNode] }, { definitions: { [CONVERSATION]: def } })
    const twiceAgain = hydrateHdaDoc(twice, { definitions: { [CONVERSATION]: def } })
    expect(twiceAgain).toBe(twice)
    expect(((twice.nodes as any[])[0].data.subgraph.nodes as any[])).toHaveLength(6)
  })
})
