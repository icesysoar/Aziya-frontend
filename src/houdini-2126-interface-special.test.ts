// 2026-12-25 接口伪节点（Sub-Network Input / Output #N）是特殊对象：
// 不弹普通节点的扇形环；右键新增接口要真摆出来（含锁定蓝图先解锁）
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (f: string) => readFileSync(resolve(process.cwd(), 'src', f), 'utf8')

describe('接口伪节点：不弹扇形环（用户 2026-12-25：接口是特殊的，不用显示扇形菜单）', () => {
  const bar = read('node-title-bar.ts')
  it('悬停判定对接口伪节点返回 other（不产生 hoveredNode）', () => {
    expect(bar).toMatch(/import \{ isInterfaceNodeId \} from '\.\/node-subgraph-interface\.ts'/)
    expect(bar).toMatch(/return \(isBlueprintShell\(id\) \|\| isInterfaceNodeId\(id\)\) \? \{ kind: 'other' \}/)
  })
  it('ringTarget 与持久环都跳过接口伪节点', () => {
    expect(bar).toMatch(/if \(t && \(isBlueprintShell\(t\.id\) \|\| isInterfaceNodeId\(t\.id\)\)\) return null/)
    expect(bar).toMatch(/if \(isInterfaceNodeId\(n && n\.id\)\) continue/)
  })
})

describe('右键新增接口：真实摆出新伪节点（锁定蓝图先解锁）', () => {
  const nav = read('composable-use-subgraph-navigation.ts')
  it('锁定蓝图不再静默拒绝：先 allowEditingData 解锁，再 addInterfacePort 摆节点', () => {
    const at = nav.indexOf('function onInterfaceAdd')
    const body = nav.slice(at, at + 1800)
    expect(body).toMatch(/const blocked = lockedRefBlock\(ctx\)/)
    expect(body).toMatch(/if \(blocked\) \{\s*allowEditingData\(ctx\.containerNode\.data\)/)
    expect(body).toMatch(/const r = addInterfacePort\(ctx\.sub, dir\)/)
    expect(body).toMatch(/refreshInterfaceView\(\)/)
  })
})

describe('资源管理：接口伪节点选中不弹「节点未注册」报错卡', () => {
  it('RightPanel 把接口伪节点当特殊对象', () => {
    const rp = read('ui-RightPanel.vue')
    expect(rp).toMatch(/import \{ isInterfaceNodeId \} from '\.\/node-subgraph-interface\.ts'/)
    expect(rp).toMatch(/data\.subgraph \|\| isInterfaceNodeId\(n\.id\)/)
  })
})

describe('锁定蓝图：只点一下（改的只是 selected）不该弹「改动没有落到任何地方」假告警', () => {
  const nav = read('composable-use-subgraph-navigation.ts')
  it('指针纹前只留文档字段（选中/拖拽/尺寸/handleBounds 等屏上状态不算改动）', () => {
    expect(nav).toMatch(/return \{ id: n\.id, type: n\.type, position: n\.position \? \{ x: n\.position\.x, y: n\.position\.y \} : undefined, data: n\.data \};/)
    expect(nav).toMatch(/nodes: \(Array\.isArray\(o\.nodes\) \? o\.nodes : \[\]\)\.map\(contentNodeForSig\)/)
    expect(nav).toMatch(/links: links\.map\(contentEdgeForSig\)/)
  })
  it('stageBlueprintEdit 先判「没改」再判「锁定」', () => {
    const at = nav.indexOf('function stageBlueprintEdit')
    const body = nav.slice(at, at + 1200)
    const iSig = body.indexOf('if (contentSigOfDef(sub) === beforeSig) return;')
    const iLock = body.indexOf('if (data.locked !== false)')
    expect(iSig).toBeGreaterThan(-1)
    expect(iLock).toBeGreaterThan(-1)
    expect(iSig).toBeLessThan(iLock)
  })
})
