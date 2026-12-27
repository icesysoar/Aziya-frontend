// 2126 回归锁：连线拒绝来回反接（strict） / 属性栏改名与蓝图节点显示同一条链 / HDA 扇形与普通节点同套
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
  it('蓝图瓦片传原名给双名灰显（Houdini：灰原名在上，自定义名在下）', () => {
    const src = read('node-blueprint-container-node.ts')
    expect(src).toMatch(/origName:\s*names\.original/)
    const tile = read('node-tile-view.ts')
    expect(tile).toMatch(/alpha-node__tile-name-orig/)
  })
  it('蓝图双击名字也能进子图（不再被改名手势截走）', () => {
    const src = read('node-blueprint-container-node.ts')
    expect(src).not.toMatch(/onNameDblclick:\s*startTitleEdit/)
    expect(src).toMatch(/onToggle:\s*onDoubleClick/)
  })
})

describe('HDA 扇形环与普通节点同套（2026-12-27 用户裁定：HDA 也能弹环，只有接口伪节点不弹）', () => {
  it('只排除接口伪节点，蓝图/HDA 不再被跳过', () => {
    const src = read('node-title-bar.ts')
    expect(src).not.toMatch(/isBlueprintShell/)
    expect(src).toMatch(/if \(id\) return isInterfaceNodeId\(id\) \? \{ kind: 'other' \} : \{ kind: 'node'/)
    expect(src).toMatch(/if \(t && isInterfaceNodeId\(t\.id\)\) return null/)
  })
})
