// Demo 面板控件声明数据 —— 仅声明，不含任何渲染/引擎逻辑。
// 依赖仅为 type-only import；不引入任何运行时模块。
import type { ControlTypeDef } from './core-control-registry'

const DECLARATIONS: ControlTypeDef[] = [
  {
    id: 'demo.title',
    label: '标题文案',
    defaultSlot: 'top',
    defaultSpan: 2,
    propDescriptors: [
      {
        key: 'text',
        label: '文案',
        type: 'string',
        defaultValue: 'Demo 面板标题'
      }
    ]
  },
  {
    id: 'demo.action-button',
    label: '操作按钮',
    defaultSlot: 'stage',
    defaultSpan: 1,
    propDescriptors: [
      {
        key: 'text',
        label: '文案',
        type: 'string',
        defaultValue: '执行'
      },
      {
        key: 'shape',
        label: '形状',
        type: 'enum',
        defaultValue: 'circle',
        options: [
          { value: 'circle', label: 'circle' },
          { value: 'square', label: 'square' }
        ]
      }
    ]
  },
  {
    id: 'demo.list',
    label: '列表示例',
    defaultSlot: 'bottom',
    defaultSpan: 2,
    composite: true,
    propDescriptors: [
      {
        key: 'items',
        label: '子项列表',
        type: 'items',
        defaultValue: [
          { label: '示例项一', icon: 'item', enabled: true, isDefault: true },
          { label: '示例项二', icon: 'item', enabled: true, isDefault: false }
        ]
      }
    ]
  }
]

/** 3 个 Demo 面板控件声明；对外类型即注册表 ControlTypeDef[]。 */
export const DEMO_PANEL_CONTROLS: ControlTypeDef[] = DECLARATIONS