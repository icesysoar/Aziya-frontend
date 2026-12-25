// 2126 回归锁：连线拒绝来回反接（strict） / 属性栏改名与蓝图节点显示同一条链 / 蓝图不弹扇形环
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (f: string) => readFileSync(resolve(process.cwd(), 'src', f), 'utf8')

describe('连线方向：只允许 输出 → 输入', () => {
  it('VueFlow 必须声明 connectionMode: strict（默认 loose 会把线吸到最近把手、连到输出口）', () => {
    const src = read('node-canvas-panel.ts')
    expect(src).toMatch(/connectionMode:\s*'strict'/)
  })
})

describe('属性栏改名 ↔ 节点显示 同一条链', () => {
  it('蓝图节点显示名读 data.title（属性栏改名写的就是这一格）', () => {
    const src = read('node-blueprint-container-node.ts')
    expect(src).toMatch(/props\.data\.title\s*\|\|\s*props\.data\.blueprintName/)
  })
  it('蓝图瓦片传原名给第二行灰显（Houdini 双名）', () => {
    const src = read('node-blueprint-container-node.ts')
    expect(src).toMatch(/origName:\s*origName\s*&&\s*origName\s*!==\s*name/)
    const tile = read('node-tile-view.ts')
    expect(tile).toMatch(/o\.origName\s*\?/)
  })
  it('蓝图双击名字也能进子图（不再被改名手势截走）', () => {
    const src = read('node-blueprint-container-node.ts')
    expect(src).not.toMatch(/onNameDblclick:\s*startTitleEdit/)
    expect(src).toMatch(/onToggle:\s*onDoubleClick/)
  })
})

describe('蓝图壳不弹扇形环', () => {
  it('悬停命中蓝图壳时按空白处理', () => {
    const src = read('node-title-bar.ts')
    // 2026-12-25：接口伪节点与蓝图壳同样按空白处理（不弹扇形环）
    expect(src).toMatch(/\(isBlueprintShell\(id\) \|\| isInterfaceNodeId\(id\)\)\s*\?\s*\{\s*kind:\s*'other'\s*\}/)
  })
})
