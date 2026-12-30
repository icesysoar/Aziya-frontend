// @vitest-environment jsdom
/**
 * T8 通用性实证：demo-panel（非 DSH）只写声明文件即可获得同样能力——
 * 控件类型注册、舞台挂载、检查器按描述符出表单并回传 patch；不改舞台/检查器/右栏代码。
 */
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { bootstrapControlPanels } from './core-control-bootstrap.ts'
import { getControlType } from './core-control-registry.ts'
import ControlStage from './core-control-stage.vue'
import ControlInspector from './ui-ControlInspector.vue'
import type { PlacedControl } from './core-control-registry.ts'

bootstrapControlPanels()

const demoPlaced: PlacedControl = {
  id: 'demo-1',
  typeId: 'demo.action-button',
  slot: 'stage',
  order: 0,
  span: 1,
  props: { text: '执行', shape: 'circle' },
}

describe('T8 第二个非 DSH 面板仅凭声明可用', () => {
  it('1. demo-panel 声明已进注册表且页面已登记', async () => {
    expect(getControlType('demo.action-button')?.label).toBe('操作按钮')
    expect(getControlType('demo.list')?.composite).toBe(true)
    const { listAppearancePages } = await import('./core-appearance-registry.ts')
    expect(listAppearancePages().map((p) => p.pageId)).toContain('demo-panel')
  })

  it('2. 通用舞台/检查器无需改动即可挂载 demo 控件并回传属性改动', async () => {
    const stage = mount(ControlStage, {
      props: { placed: [demoPlaced], template: { top: 4, stage: true, bottom: 4 } },
    })
    expect(stage.find('[data-cs-item="demo-1"]').text()).toContain('操作按钮')
    await stage.find('[data-cs-item="demo-1"]').trigger('click')
    expect(stage.emitted('select')?.[0]).toEqual(['demo-1'])

    const inspector = mount(ControlInspector, {
      props: { type: getControlType('demo.action-button'), placed: demoPlaced },
    })
    expect(inspector.find('[data-csi-field="text"]').exists()).toBe(true)
    expect(inspector.find('[data-csi-field="shape"]').exists()).toBe(true)
    await inspector.find('[data-csi-input="text"]').setValue('新按钮')
    expect(inspector.emitted('update-props')?.[0]).toEqual([{ text: '新按钮' }])
  })
})
