// @vitest-environment node
/**
 * Issue #9 · Houdini 式组口折叠（node-registry.ts TODO 落地）
 *
 * 核心约束（2026-11-18 回退教训）：
 * - 折叠只是「占一格位置」，绝不能删真实 handle（否则存量边按 handleId 找不到端点，线头扎回节点中心）；
 * - 组内所有真实把手保留、叠在同一组口格位；组口代表只是叠在最上面的一颗占位标识，不冒充真实连线口；
 * - 没有声明 group_ports 的节点完全不受影响（零回归）。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { foldShownByGroupPorts, renderCompactBar } from './node-registry.ts'

const GP = { images: { prefix: 'images.image_', type: 'IMAGE' } }
const INS = [
  { name: 'images.image_1', type: 'IMAGE' },
  { name: 'images.image_2', type: 'IMAGE' },
  { name: 'images.image_3', type: 'IMAGE' },
  { name: 'mask', type: 'STRING' },
]
const OUTS = [{ name: 'OUT', type: 'IMAGE' }]

function collectVNodes(v: any, out: any[]): void {
  if (!v) return
  if (Array.isArray(v)) { v.forEach((x) => collectVNodes(x, out)); return }
  if (typeof v !== 'object') return
  if (v.props) out.push(v)
  if (v.children) collectVNodes(v.children, out)
}

function renderAll(nodeDef: Record<string, unknown>, ins = INS) {
  const vnode = renderCompactBar('测试组口', null, nodeDef, { id: 'n1', data: {}, selected: false }, '#4F8CFF', ins, OUTS, {})
  const all: any[] = []
  collectVNodes(vnode, all)
  const realHandles = all.filter((n) => n.props && typeof n.props.id === 'string' && n.props.id.startsWith('type:') && !String(n.props.id).startsWith('type:OUT:'))
  const posKey = (h: any) => `${String(h.props.style?.left ?? '')}|${String(h.props.style?.top ?? '')}`
  return { all, realHandles, posKey }
}

describe('Issue #9 组口折叠 · 纯函数口径', () => {
  it('同前缀 ≥2 个可见口折成 1 个组口项，其余口原样保留', () => {
    const folded = foldShownByGroupPorts(INS, GP)
    const groups = folded.filter((x: any) => x.__group)
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ name: 'images', type: 'IMAGE', __count: 3 })
    expect(folded.some((x: any) => x.name === 'mask')).toBe(true)
  })

  it('只有 1 个可见成员或缺 group_ports 时不折叠', () => {
    expect(foldShownByGroupPorts([INS[0], INS[3]], GP)).toHaveLength(2)
    expect(foldShownByGroupPorts(INS, undefined)).toEqual(INS)
  })
})

describe('Issue #9 组口折叠 · renderCompactBar 真实把手全保留且只占一格', () => {
  it('组内 3 个真实把手 id 全部存在，并与组口叠在同一格位置；整侧只剩 2 个槽位（组 + mask）', () => {
    const { realHandles, posKey } = renderAll({ name: '测试组口', group_ports: GP })
    const ids = realHandles.map((h) => h.props.id)
    for (const m of INS) expect(ids, `缺真实把手 ${m.name}`).toContain(`type:${m.name}:${m.type}`)
    // 假代表不能冒充真实 handle id（type:images:IMAGE 不在真实端口表里）
    expect(ids).not.toContain('type:images:IMAGE')

    const members = realHandles.filter((h) => String(h.props.id).includes('images.image_'))
    const memberPositions = new Set(members.map(posKey))
    expect(memberPositions.size, '同组真实把手应叠在同一位置').toBe(1)

    const allPositions = new Set(realHandles.map(posKey))
    expect(allPositions.size, '4 个口折叠后应只占 2 个槽位（组口 1 格 + mask 1 格）').toBe(2)
  })

  it('组口代表占位标识渲染在组槽位上且不拦截鼠标/连线', () => {
    const { all } = renderAll({ name: '测试组口', group_ports: GP })
    const badges = all.filter((n) => {
      const cls = Array.isArray(n.props?.class) ? n.props.class.flat(Infinity).join(' ') : String(n.props?.class || '')
      return cls.includes('alpha-node__handle--group')
    })
    expect(badges.length, '应渲染 1 颗组口代表占位').toBe(1)
    expect(badges[0].props['data-label']).toBe('images')
    expect(String(badges[0].props.style?.pointerEvents || '')).toBe('none')
    expect(badges[0].props.id).toBeUndefined()
  })

  it('无 group_ports 的节点：4 个口仍占 4 个独立槽位、零组口占位', () => {
    const { realHandles, all, posKey } = renderAll({ name: '普通节点' })
    expect(realHandles).toHaveLength(4)
    expect(new Set(realHandles.map(posKey)).size).toBe(4)
    expect(all.some((n) => String(n.props?.class || '').includes('alpha-node__handle--group') || (Array.isArray(n.props?.class) && n.props.class.join(' ').includes('alpha-node__handle--group')))).toBe(false)
  })

  it('源码已删除组口折叠回退 TODO 标记', () => {
    const src = readFileSync(new URL('./node-registry.ts', import.meta.url), 'utf8')
    expect(src).not.toContain('TODO(组口折叠)')
  })
})
