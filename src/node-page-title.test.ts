// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { NodePagePanel } from './node-content.ts'

const node = {
  id: 'node-1',
  type: 'test.node',
  data: { title: '测试节点', widgetValues: {} },
}

describe('节点页标题唯一性', () => {
  it('嵌入式节点页不重复渲染内层标题', () => {
    const wrapper = mount(NodePagePanel, { props: { node, embedded: true } })
    expect(wrapper.findAll('.alpha-node-page__head')).toHaveLength(0)
    expect(wrapper.findAll('.alpha-node-page__title')).toHaveLength(0)
  })

  it('浮动节点页保留唯一标题', () => {
    const wrapper = mount(NodePagePanel, { props: { node, embedded: false } })
    expect(wrapper.findAll('.alpha-node-page__head')).toHaveLength(1)
    expect(wrapper.get('.alpha-node-page__title').text()).toBe('测试节点')
  })
})
