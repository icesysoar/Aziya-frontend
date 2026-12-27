// H6 V30：HDA 蓝图外观统一 —— 默认不冻结、去黑边、恢复接口与内部交互
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { blueprintBadgeOf, blueprintBadgeStateOf } from './blueprint-lock-state.ts'
import {
  H6_SESSION_LIST_SUBGRAPH, H6_CONVERSATION_SUBGRAPH,
  H6_COMPOSER_SUBGRAPH, H6_CONTEXT_SUBGRAPH,
} from '../node-packages/h6-canonical-nodes/subgraphs.mjs'

const ROOT = path.join(__dirname, '..')
const SUBS = [H6_SESSION_LIST_SUBGRAPH, H6_CONVERSATION_SUBGRAPH, H6_COMPOSER_SUBGRAPH, H6_CONTEXT_SUBGRAPH]

describe('H6 V30 HDA 蓝图外观与接口', () => {
  it('1. 默认不冻结（未写 locked = 可编辑），显式 locked:true 才锁定', () => {
    expect(blueprintBadgeStateOf({})).toBe('unlocked')
    expect(blueprintBadgeOf({}).dot).toBe('hollow')
    expect(blueprintBadgeStateOf({ locked: true })).toBe('locked')
    expect(blueprintBadgeStateOf({ locked: false, bpDirty: true })).toBe('dirty')
  })

  it('2. HDA 瓦片无外黑边、端口名牌不显示', () => {
    const css = fs.readFileSync(path.join(ROOT, 'src', 'node-alpha-node-layout-fix.css'), 'utf8')
    const tile = css.slice(css.indexOf('.node-editor-shell .alpha-node--bp-tile .alpha-node__plate-outline'))
    expect(tile.slice(0, 120)).not.toContain('rgba(0, 0, 0, 0.8)')
    expect(css).toContain('.node-editor-shell .alpha-node--bp-tile .alpha-node__port-label { display: none; }')
  })

  it('3. 4 型 HDA 内部原子纵向排布（连线顺直），输出契约保持 OUT', () => {
    for (const sub of SUBS) {
      expect((sub.outputs || []).map((p: any) => p.id), sub.name).toEqual(['OUT'])
      const ys = (sub.nodes || []).map((n: any) => n.position.y)
      const xs = (sub.nodes || []).map((n: any) => n.position.x)
      expect(new Set(xs).size, sub.name).toBe(1)
      expect(ys.every((y: number, i: number) => i === 0 || y > ys[i - 1]), sub.name).toBe(true)
    }
  })

  it('6. 壳按当前图边 handle 派生补齐接口圆点，线与端口一一对齐', () => {
    const ts = fs.readFileSync(path.join(ROOT, 'src', 'node-blueprint-container-node.ts'), 'utf8')
    expect(ts).toContain('const wiredOf = (dir:')
    expect(ts).toContain("for (const p of wiredOf('target'))")
    expect(ts).toContain("for (const p of wiredOf('source'))")
    expect(ts).toContain('handlePortTypeOf(id)')
  })

  it('4. 网络层下钻保留接口伪节点与派生线（不跳过接口视图刷新）', () => {
    const nav = fs.readFileSync(path.join(ROOT, 'src', 'composable-use-subgraph-navigation.ts'), 'utf8')
    expect(nav).not.toContain('if (isNetworkLayerSubgraph(ctx.sub, ctx.containerNode?.type)) return;')
    expect(nav).toContain('buildInterfaceView(')
  })

  it('5. 锁定编辑闸只认显式 locked:true', () => {
    const nav = fs.readFileSync(path.join(ROOT, 'src', 'composable-use-subgraph-navigation.ts'), 'utf8')
    expect(nav).toContain('if (data.locked === true)')
    const conv = fs.readFileSync(path.join(ROOT, 'src', 'core-converter.ts'), 'utf8')
    expect(conv).toContain('sg.state.locked === true')
  })
})
