// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { renderNodeTile } from './node-tile-view.ts'

interface ShapeCase {
  type: string
  displayName: string
  expected: string
}

// 真实节点常见形态：type id 是 ASCII 契约键，display_name 给人看且与 type 不同源。
// 形状是壳语义，必须只认 type id；拿 display_name 查表会把精确登记静默打成 tilted 兜底。
const SHAPE_CASES: ShapeCase[] = [
  { type: 'comfyui-nodes/load-image', displayName: '图片输入', expected: 'tabbed_left' },
  { type: 'comfyui-nodes/save-image', displayName: '保存图片', expected: 'clipped_left' },
  { type: 'minimax-h3/ksampler-select', displayName: '采样选择器', expected: 'diamond' },
  { type: 'wq/memory', displayName: '记忆池', expected: 'cigar' },
]

function shapeOf(type: string, displayName: string, data: Record<string, unknown> = {}): string {
  const wrapper = mount(defineComponent({
    name: 'TileShapeProbe',
    render: () => renderNodeTile(
      type,
      { display_name: displayName },
      { id: `${type}:${displayName}`, data, selected: false },
    ),
  }))
  return String(wrapper.find('.alpha-node__tile').attributes('data-shape'))
}

describe('node tile shape source of truth', () => {
  it.each(SHAPE_CASES)('$type 用 type id 取形状，不被 display_name 改写', ({ type, displayName, expected }) => {
    expect(shapeOf(type, displayName)).toBe(expected)
  })

  it('data.shape 覆写优先于 type 查表', () => {
    expect(shapeOf('comfyui-nodes/load-image', '图片输入', { shape: 'tilted' })).toBe('tilted')
  })
})
