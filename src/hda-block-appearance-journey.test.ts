// @vitest-environment node
// P4 收口闸：板块外观描述符「写侧 → 读侧」接缝旅程。
// 构造一份新编辑器写形态（text.<key> 新写入目标）+ 旧文档残留（content.* 只读兼容键、
// geometry 五输入残值、skin 旧档）的混合描述符，走 serializeNodes（存盘唯一出口）→
// 文档级 JSON 往返（盘上真实发生的事）→ 读侧归一入口（block-appearance.mjs 的
// blockAppearanceOf / normalizeBlockAppearance）→ 消费侧 resolveBoardStyle（parts.mjs，
// put() 映射消费 text.<key>）。三条断言：
//   ① text.<key> 新写入目标存活到读侧，且被 resolveBoardStyle 的 put() 消费到槽位；
//   ② 旧 content.* 键（labels/icons 映射 + 文案键）被归一化保留为只读兼容——不迁移、不丢失；
//   ③ geometry/skin 旧值不炸：白名单内的值存活、白名单外的值被丢弃，全程无异常。
// 另：deserializeNodes（读盘唯一入口）白名单已补 blockAppearance 一格（生产缺陷 D-1 已修）——
// 旅程第 ⑤ 条正向断言：往返后描述符存在、深拷贝斩断引用共享、density/text/element 三处存活。
import { describe, expect, it } from 'vitest'
import { serializeNodes, deserializeNodes } from './wf-workflow-storage.ts'
import { blockAppearanceOf, normalizeBlockAppearance } from '../node-packages/h6-canonical-nodes/block-appearance.mjs'
import { resolveBoardStyle } from '../node-packages/h6-canonical-nodes/parts.mjs'

/** 新编辑器写形态 + 旧文档残留的混合描述符（与 docs/block-appearance-diy-spec.md 的口径一致） */
function legacyMixedDescriptor() {
  return {
    // skin 旧档值：编辑器已删选择器，但旧文档里的值由 skinTierOf 兜底
    skin: 'standard',
    parts: { head: 'title', composer: 'card' },
    // 新写入目标（编辑器现行出口）：文案写 text.<key>，与 parts.mjs put() 映射对齐
    text: {
      placeholder: '新写入目标·占位',
      sendLabel: '发送',
    },
    // 旧 content.* 键残留：labels/icons 映射 + content 段内的 TEXT_KEYS 文案
    content: {
      labels: { send: '旧发送标签', mic: '旧麦克风标签' },
      icons: { send: 'icon-send' },
      placeholder: '旧 content 段文案',
    },
    // geometry 五输入残值：radius/density/height 在归一白名单内；width/gap 在白名单外（丢弃但不炸）
    geometry: { radius: 12, density: 'compact', height: 40, width: 200, gap: 8 },
    elements: {
      'composer.btn.send': { shape: 'pill', text: { label: '发送按钮' } },
    },
  }
}

function journeyNode(appearance: unknown) {
  return {
    id: 'board-journey-1',
    type: 'h6_board',
    position: { x: 0, y: 0 },
    data: { nodeType: 'h6_board', title: '板块旅程', blockAppearance: appearance },
  }
}

/** 写侧 → 盘上文档：serializeNodes + JSON 往返（盘上真实发生的事） */
function toDiskDocument(appearance: unknown) {
  const [saved] = serializeNodes([journeyNode(appearance)])
  const doc = JSON.parse(JSON.stringify({ version: 2, nodes: [saved], edges: [] }))
  return doc
}

describe('板块外观描述符：写侧 → 读侧接缝旅程', () => {
  it('① 写侧：serializeNodes 放行 blockAppearance，深拷贝落盘、改源不伤盘', () => {
    const source = legacyMixedDescriptor()
    const [saved] = serializeNodes([journeyNode(source)])
    expect(saved.data.blockAppearance).toEqual(source)
    // 深拷贝：序列化之后改画布现值，已落盘的文档不受影响
    source.text.placeholder = '改源不伤盘'
    source.content.labels.send = '改源不伤盘'
    expect(saved.data.blockAppearance.text.placeholder).toBe('新写入目标·占位')
    expect(saved.data.blockAppearance.content.labels.send).toBe('旧发送标签')
  })

  it('② 文档级：JSON 往返（盘上真实发生的事）不丢描述符', () => {
    const doc = toDiskDocument(legacyMixedDescriptor())
    expect(doc.nodes[0].data.blockAppearance).toEqual(legacyMixedDescriptor())
  })

  it('③ 读侧归一入口：text.<key> 存活、content.* 只读兼容保留、geometry/skin 旧值不炸', () => {
    const doc = toDiskDocument(legacyMixedDescriptor())
    // 读侧入口一：blockAppearanceOf 从 node.data 顶层取描述符并归一
    // （.mjs 无类型声明，归一结果是动态形状 —— 这里按 any 消费，断言即契约）
    const normalized = blockAppearanceOf(doc.nodes[0]) as any
    expect(normalized).not.toBeNull()
    // ③-a 新写入目标存活到读侧
    expect(normalized.text.placeholder).toBe('新写入目标·占位')
    expect(normalized.text.sendLabel).toBe('发送')
    // ③-b 旧 content.* 键被归一化保留为只读兼容（不迁移、不丢失）
    expect(normalized.content.labels).toEqual({ send: '旧发送标签', mic: '旧麦克风标签' })
    expect(normalized.content.icons).toEqual({ send: 'icon-send' })
    expect(normalized.content.placeholder).toBe('旧 content 段文案')
    // ③-c geometry/skin 旧值不炸：白名单内存活、白名单外（width/gap）被丢弃
    expect(normalized.geometry).toEqual({ radius: 12, density: 'compact', height: 40 })
    expect(normalized.skin).toBe('standard')
    expect(normalized.elements['composer.btn.send'].shape).toBe('pill')
    // 读侧入口二：normalizeBlockAppearance 直接吃文档里的描述符，结果与入口一同形
    expect(normalizeBlockAppearance(doc.nodes[0].data.blockAppearance)).toEqual(normalized)
  })

  it('④ 消费侧：resolveBoardStyle 把 text.<key> 放进槽位，旧值混入不抛', () => {
    const doc = toDiskDocument(legacyMixedDescriptor())
    // 整份混合描述符（含 geometry/skin/content 残值）喂进 resolveBoardStyle 不应抛
    const resolved = resolveBoardStyle('neutral', null, doc.nodes[0].data.blockAppearance)
    // put() 映射消费新写入目标：composer 槽拿到 text.placeholder / text.sendLabel
    expect(resolved.composer.placeholder).toBe('新写入目标·占位')
    expect(resolved.composer.sendLabel).toBe('发送')
    // 归一化后的描述符随结果携带（descriptor/appearance 两键同源）
    expect(resolved.descriptor.text.placeholder).toBe('新写入目标·占位')
    expect(resolved.appearance.content.labels).toEqual({ send: '旧发送标签', mic: '旧麦克风标签' })
    // 旧 geometry 值不炸地并入槽位风格
    expect(resolved.composer.geometry).toEqual({ radius: 12, density: 'compact', height: 40 })
  })

  it('⑤ 读盘入口：deserializeNodes 放行 blockAppearance，深拷贝落位（D-1 已修）', () => {
    const doc = toDiskDocument(legacyMixedDescriptor())
    const [back] = deserializeNodes(doc.nodes)
    // 往返后 blockAppearance 存在且与源描述符深等
    expect(back.data.blockAppearance).toEqual(legacyMixedDescriptor())
    // density/text/element 三处存活：文案键、密度维、部件映射、元素覆盖都在
    expect(back.data.blockAppearance.text.placeholder).toBe('新写入目标·占位')
    expect(back.data.blockAppearance.geometry.density).toBe('compact')
    expect(back.data.blockAppearance.parts).toEqual({ head: 'title', composer: 'card' })
    expect(back.data.blockAppearance.elements['composer.btn.send'].shape).toBe('pill')
    // 读侧同样斩断引用共享：改文档现值不伤读回值（与写侧 ① 同口径）
    doc.nodes[0].data.blockAppearance.text.placeholder = '改文档不伤读回'
    expect(back.data.blockAppearance.text.placeholder).toBe('新写入目标·占位')
    // 节点本身与其余白名单字段不受影响
    expect(back.id).toBe('board-journey-1')
    expect(back.data.nodeType).toBe('h6_board')
  })
})