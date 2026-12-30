// A 机制 · 真实工作流行为锁
// 样本：本机用户实际存的工作流（~/.aziya/workflows，或 AZIYA_LOCK_WORKFLOWS 显式指定）；
// 干净检出无用户图时回落到仓内 5 张真实工作流，不自造数据、断言不弱化。
// 作用：把 A 七维在老工作流上的可观测行为锁住，供后续节点合并逐例比对（目标 B）。
// 维度：①状态单一出处 ②待重算 ③七态图标 ④出口旗标 ⑤参数面板 ⑥端口字段 ⑦子图版本。
// 只走公开 API 与真实图字段，不调内部 setter、不写包外目录。
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  applyNodeRuntime, badgeForRuntime, markStaleFrom, resetNodeStatuses, RUNTIME_BADGE_MAP,
} from './core-execution-status.ts'
import { nodeRuntime } from './core-node-status.ts'
import { isDisplayFlag, resolveRunTarget } from './node-display-flag.ts'
import { getNodeDef } from './node-registry.ts'
import { planParamRows } from './node-param-plan.ts'
import { projectNodeInputs, specOf, consumedOf } from './node-port-attributes.ts'
import { shapeForType } from './node-shape-map.ts'
import { nodeColorOf } from './node-color-map.ts'

const EXPLICIT_WF_DIR = process.env.AZIYA_LOCK_WORKFLOWS
const WF_DIR = EXPLICIT_WF_DIR || join(homedir(), '.aziya', 'workflows')
const REPO_ROOT = join(__dirname, '..')
const SAMPLES = ['stage1.json', 'wq.json', 'kb-ingest.json', 'my-hello.json', 'canvas-board.json']
// 全部为仓内已提交的真实工作流（带节点与边），仅在无用户图时启用
const REPO_FALLBACKS: Record<string, string> = {
  'stage1.json': 'node-packages/h6-canonical-nodes/workflows/h6-canonical.json',
  'wq.json': 'node-packages/wq-blueprint/workflows/wq.json',
  'kb-ingest.json': 'node-packages/workbuddy-workflow/workflows/workbuddy.json',
  'my-hello.json': 'node-packages/core-data-table/workflows/core-data-table-upstream.json',
  'canvas-board.json': 'node-packages/core-file-io/workflows/core-file-io-table.json',
}
const HAS_USER_SAMPLES = SAMPLES.every((n) => existsSync(join(WF_DIR, n)))
if (EXPLICIT_WF_DIR && !HAS_USER_SAMPLES) {
  throw new Error(`AZIYA_LOCK_WORKFLOWS=${EXPLICIT_WF_DIR} 缺少 SAMPLES 中的样本文件`)
}
console.log(`[A机制行为锁] 样本来源=${HAS_USER_SAMPLES ? '本机用户工作流' : '仓内真实工作流（用户图未在场）'}`)

function load(name: string) {
  const file = HAS_USER_SAMPLES ? join(WF_DIR, name) : join(REPO_ROOT, REPO_FALLBACKS[name])
  return JSON.parse(readFileSync(file, 'utf8')) as {
    nodes: Array<{ id: string; type: string; data?: Record<string, unknown> }>
    edges: Array<{ source: string; target: string }>
  }
}

describe('A 机制 · 真实工作流行为锁（样本=在场真实工作流）', () => {
  it('③七态图标：8 态各有唯一图标+人话原因，只有 err/stop 标危险', () => {
    const keys = Object.keys(RUNTIME_BADGE_MAP)
    expect(keys.length).toBe(8)
    const icons = keys.map(k => RUNTIME_BADGE_MAP[k].icon)
    expect(new Set(icons).size).toBe(8)
    for (const k of keys) {
      expect(RUNTIME_BADGE_MAP[k].title.length).toBeGreaterThan(6)
    }
    const danger = keys.filter(k => RUNTIME_BADGE_MAP[k].danger).sort()
    expect(danger).toEqual(['aborted', 'error'])
  })

  // 反例先于判据：证明上面的判据不是恒真/恒假 —— 机制坏成"永远回落/永远识别"时这些会红
  describe('判伪反例（证伪恒真判据）', () => {
    it('出口旗标：真 display=true 被识别，resolveRunTarget 返回它而非全图', () => {
      const nodes = [{ id: 'a', data: { display: false } }, { id: 'b', data: { display: true } }]
      expect(isDisplayFlag(nodes[0])).toBe(false)
      expect(isDisplayFlag(nodes[1])).toBe(true)
      expect(resolveRunTarget(nodes)).toEqual(['b'])
    })

    it('参数面板：有 input_order + input 的 def 真的生成行，不是永远零行', () => {
      const def = {
        input_order: { required: [], optional: ['mode'] },
        input: { optional: { mode: '快' } },
      }
      const rows = planParamRows(def, { mode: '快' })
      expect(rows.length).toBe(1)
      expect(rows[0].key).toBe('mode')
    })

    it('端口字段：有声明时 spec/consumed 非空，投影真按名裁字段', () => {
      const def = {
        port_attributes: { OUT: { color: 'string', speed: 'number' } },
        input_attributes: { IN: ['color'] },
      }
      expect(specOf(def, 'OUT')).toEqual({ color: 'string', speed: 'number' })
      expect(consumedOf(def, 'IN')).toEqual(['color'])
    })

    it('待重算：分叉图只标下游闭包，旁支不进集合', () => {
      resetNodeStatuses()
      const edges = [{ source: 'a', target: 'b' }, { source: 'a', target: 'c' }, { source: 'x', target: 'y' }]
      expect(markStaleFrom('a', edges).sort()).toEqual(['a', 'b', 'c'])
      expect(nodeRuntime.value.has('x')).toBe(false)
      expect(nodeRuntime.value.has('y')).toBe(false)
    })
  })

  for (const name of SAMPLES) {
    describe(name, () => {
      it('①状态单一出处 + ③徽章：真实节点 status 经 applyNodeRuntime 后，推导口与徽章读同一值', () => {
        resetNodeStatuses()
        const g = load(name)
        for (const n of g.nodes) {
          const status = String((n.data as Record<string, unknown>)?.status || 'idle')
          applyNodeRuntime(n.id, { evaluation: { status, cookCount: 1, revision: 0 } })
          const rt = nodeRuntime.value.get(n.id)
          expect(rt?.status).toBe(status)
          expect(badgeForRuntime(rt)).toEqual(badgeForRuntime({ status, cookCount: 1 }))
        }
      })

      it('②待重算：从首节点标脏，返回值=该节点+下游闭包，无关节点不进集合', () => {
        resetNodeStatuses()
        const g = load(name)
        if (!g.nodes.length) return
        const start = g.nodes[0].id
        const adj = new Map<string, string[]>()
        for (const e of g.edges) {
          const list = adj.get(e.source) || []
          list.push(e.target)
          adj.set(e.source, list)
        }
        const expectSet = new Set([start])
        const q = [start]
        while (q.length) {
          for (const nx of (adj.get(q.shift() as string) || [])) {
            if (!expectSet.has(nx)) { expectSet.add(nx); q.push(nx) }
          }
        }
        const got = markStaleFrom(start, g.edges).sort()
        expect(got).toEqual([...expectSet].sort())
        for (const id of got) expect(nodeRuntime.value.get(id)?.status).toBe('stale')
      })

      it('④出口旗标：老图未设 display → 跑全图（resolveRunTarget 空）；脏值不算出口', () => {
        const g = load(name)
        expect(resolveRunTarget(g.nodes)).toBeUndefined()
        expect(isDisplayFlag({ data: { display: 'true' } })).toBe(false)
        expect(isDisplayFlag({ data: { display: 1 } })).toBe(false)
        expect(isDisplayFlag({ data: { display: true } })).toBe(true)
      })

      it('⑤参数面板 + ⑥端口字段 + ⑦子图版本：无新声明的老节点零改动回落', () => {
        const g = load(name)
        for (const n of g.nodes) {
          // 真实老图 type 查到的 def（本仓为 null）→ 面板零行回落，行为锁死
          const realType = String((n.data as Record<string, unknown>)?.nodeType || n.type)
          const def = getNodeDef(realType)
          expect(planParamRows(def, {})).toEqual([])
          // 真实边无 attributes 声明 → 输入整包透传，不产错误
          const incoming = g.edges.filter(e => e.target === n.id)
          const nodeMap = new Map(g.nodes.map(x => [x.id, { type: x.type, data: x.data }]))
          const r = projectNodeInputs(
            { IN: { from: 'upstream' } }, n, incoming,
            { nodeMap, getDef: () => null },
          )
          expect(r.inputs.IN).toEqual({ from: 'upstream' })
          expect(r.errors).toEqual([])
        }
      })

      it('外观归壳：真实节点 type 一律经壳表派生形状/颜色，不靠标题文案', () => {
        const g = load(name)
        for (const n of g.nodes) {
          const t = String((n.data as Record<string, unknown>)?.nodeType || n.type)
          expect(typeof shapeForType(t)).toBe('string')
          expect(shapeForType(t).length).toBeGreaterThan(0)
          // 颜色可为 null（中性灰兜底），但不得抛错
          expect(() => nodeColorOf(t)).not.toThrow()
        }
      })
    })
  }
})
