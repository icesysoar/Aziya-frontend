// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const mocks = vi.hoisted(() => ({
  defs: {} as Record<string, unknown>,
  availability: {} as Record<string, unknown>,
  packageExecutors: {} as Record<string, unknown>,
}))

vi.mock('./node-registry.ts', () => ({
  getNodeDef: (type: string) => mocks.defs[type] ?? null,
  getAvailability: async (type: string) => mocks.availability[type] ?? { declared: false, available: true },
}))

vi.mock('./node-package-registry.ts', () => ({
  nodeRegistry: { getNodeExecutor: (type: string) => mocks.packageExecutors[type] ?? null },
}))

vi.mock('./node-executors.ts', () => ({
  NODE_EXECUTORS: {
    _passthrough: (inputs: Record<string, unknown>) => ({ OUTPUT: Object.values(inputs)[0] }),
  },
}))

vi.mock('./core-engine-network.ts', () => ({
  streamLlm: vi.fn(),
  abortOnError: (errors: unknown[], throwOnError?: boolean) => {
    if (throwOnError && errors.length) throw new Error('throwOnError')
  },
}))

vi.mock('../node-packages/llm/core/llm-error-data.ts', () => ({
  kindOfError: () => ({ errorKind: 'unknown' }),
}))

import { executeGraph } from './core-execution-engine.ts'
import {
  AGENT_BOARD_CATALOG, SHELL_AGENT_TYPE, agentAssetAppearance, createShellAgentWorkflow,
  migrateBaselineBoards, parseAgentBoards, shellAgentDef,
} from './shell-agent-asset.ts'
import { SHELL_BUILTIN_TYPE_IDS, isShellBuiltinType } from './shell-builtin-defs.ts'

const ROOT = path.join(__dirname, '..')

function baselineTypes(relPath: string): string[] {
  const file = path.isAbsolute(relPath) ? relPath : path.join(ROOT, relPath)
  const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as { nodes?: Array<{ type?: string }> }
  return (doc.nodes || []).map((n) => String(n.type || ''))
}

function shellTokensInCss(): Set<string> {
  const dirs = [path.join(ROOT, 'src')]
  const tokens = new Set<string>()
  const visit = (dir: string): void => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name.startsWith('.')) continue
      const full = path.join(dir, ent.name)
      if (ent.isDirectory()) { if (!/node-packages|dist|out/.test(ent.name)) visit(full); continue }
      if (!ent.name.endsWith('.css')) continue
      const text = fs.readFileSync(full, 'utf8')
      for (const m of text.matchAll(/(--an-[a-z0-9-]+)\s*:/g)) tokens.add(m[1])
    }
  }
  for (const d of dirs) visit(d)
  return tokens
}

beforeEach(() => {
  mocks.defs = {}
  mocks.availability = {}
  mocks.packageExecutors = {}
})

describe('T8 通用 Agent 资产 def（复合节点 + 参数接口 + 板块选配）', () => {
  it('def 以壳内置 shell.agent 登记，含参数接口/板块目录/决策循环标记', () => {
    expect(isShellBuiltinType(SHELL_AGENT_TYPE)).toBe(true)
    expect(SHELL_BUILTIN_TYPE_IDS).toContain(SHELL_AGENT_TYPE)
    const def = shellAgentDef()
    expect(def.type ?? def.name).toBe(SHELL_AGENT_TYPE)
    expect(def.loopProtocol).toBe('decision')
    expect(def.builtinAsset).toBe(true)
    expect((def.input_order as { optional: string[] }).optional).toEqual(expect.arrayContaining(['IN', 'INTERRUPT', 'goal', 'boards', 'maxIterations', 'budgetMs']))
    expect((def.output_name as string[])).toEqual(expect.arrayContaining(['OUT', 'iterations', 'stopReason', 'boards']))
    expect(Array.isArray(def.boards)).toBe(true)
    expect((def.boards as string[]).length).toBe(Object.keys(AGENT_BOARD_CATALOG).length)
    expect(parseAgentBoards('chat,engine').boards).toEqual(['chat', 'engine'])
    expect(parseAgentBoards('chat,no-such').invalid).toEqual(['no-such'])
  })

  it('四条基线逐例迁移对照一致（节点→板块映射无漏、tokens 全部来自壳）', () => {
    // evox 原件不进仓（docs/agent-baselines/MANIFEST.md：只读、仅记 sha256 ec5f7daf…），
    // 这里原先直读 ~/.aziya/workflows/evox.json——用户改那张 WIP 图就把测试带红
    // （2026-12-23：5 节点被改成 evox.sidebar/evox.chat/evox.files 3 节点）；改为固定类型清单，与用户目录解耦。
    const EVOX_BASELINE_TYPES = ['evox.shell', 'evox.chat', 'evox.work', 'evox.composer', 'evox.engine']
    const cases: Array<[string, string[]]> = [
      ['workbuddy', baselineTypes('docs/agent-baselines/workbuddy/workbuddy.json')],
      ['trae', baselineTypes('docs/agent-baselines/trae/trae-solo.json')],
      ['dsh', baselineTypes('docs/agent-baselines/dsh/dsh-workflow.json')],
      ['evox', EVOX_BASELINE_TYPES],
    ]
    for (const [name, types] of cases) {
      const { boards, unmapped } = migrateBaselineBoards(types)
      expect(unmapped, `${name} 未映射节点`).toEqual([])
      expect(boards.length, `${name} 板块数`).toBe(types.length)
      for (const b of boards) {
        expect(AGENT_BOARD_CATALOG[b], `${name} 未知板块 ${b}`).toBeTruthy()
        expect(['left', 'center', 'right', 'bottom']).toContain(AGENT_BOARD_CATALOG[b].zone)
      }
      const wf = createShellAgentWorkflow({ page: `agent-${name}`, boards, goal: `迁移 ${name}`, maxIterations: 2 })
      const node = (wf.nodes as any[])[0]
      expect(node.type).toBe(SHELL_AGENT_TYPE)
      expect(String(node.data.widgetValues.boards).split(',')).toEqual(boards)
    }
  })

  it('外观全走壳令牌：目录/外观声明的 token 都在壳 CSS 定义里，且无裸色值/私有 token', () => {
    const defined = shellTokensInCss()
    const app = agentAssetAppearance()
    expect(app.tokensOnly).toBe(true)
    for (const token of app.tokens) expect(defined.has(token), `缺壳令牌 ${token}`).toBe(true)
    for (const [kind, tokens] of Object.entries(app.boards)) {
      for (const token of tokens) expect(defined.has(token), `${kind} 缺壳令牌 ${token}`).toBe(true)
    }
    const serialized = JSON.stringify(shellAgentDef())
    expect(serialized).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(serialized).not.toMatch(/\brgba?\s*\(/)
    expect(serialized).not.toMatch(/--(?!an-)[a-z0-9-]+\s*:/i)
  })
})

describe('T8 第 5 条新 Agent 图零内部开发搭出并跑通', () => {
  it('只用资产实例（作者只选板块/配参数/连线）：真实引擎按决策循环跑通', async () => {
    const wf = createShellAgentWorkflow({ page: 'agent-fifth', boards: ['chat', 'engine', 'composer'], goal: '新需求', maxIterations: 2 })
    mocks.defs[SHELL_AGENT_TYPE] = shellAgentDef()
    const seen: Array<Record<string, unknown>> = []
    const executors = {
      '合并': async (inputs: Record<string, unknown>) => { seen.push({ ...inputs }); return { MERGED: inputs.IN ?? 'step' } },
    }
    const r = await executeGraph(wf.nodes as any[], wf.edges as any[], { executors })
    expect(r.errors).toEqual([])
    const out = r.results.get('agent')!
    expect(out.iterations).toBe(2)
    expect(out.stopReason).toBe('budget')
    expect(out.stopped).toBe(false)
    expect(seen.length).toBe(2)
    expect(out.actions.slice(0, 4)).toEqual(['turn_start', 'stop_check', 'goal_check', 'goal_tick'])
  })
})
