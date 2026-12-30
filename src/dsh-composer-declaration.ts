// DSH Composer 控件声明数据 —— 仅声明，不含任何渲染/引擎逻辑。
// 依赖仅为 type-only import；不引入任何运行时模块。
import type { ControlTypeDef, PlacedControl, PropDescriptor } from './core-control-registry'

type DeclProp = PropDescriptor
type DeclTypeDef = Omit<ControlTypeDef, 'propDescriptors'> & { propDescriptors?: DeclProp[] }

const DECLARATIONS: DeclTypeDef[] = [
  {
    id: 'dsh.task-title',
    label: '任务标题',
    defaultSlot: 'top',
    defaultSpan: 2,
    propDescriptors: [
      {
        key: 'text',
        label: '标题文案',
        type: 'text',
        defaultValue: 'Aziya 底层数据架构 …'
      },
      {
        key: 'truncateLength',
        label: '截断长度',
        type: 'number',
        defaultValue: 40,
        min: 1
      }
    ]
  },
  {
    id: 'dsh.progress-bar',
    label: '进度条',
    defaultSlot: 'top',
    defaultSpan: 1,
    propDescriptors: [
      {
        key: 'value',
        label: '进度值',
        type: 'number',
        defaultValue: 100,
        min: 0,
        max: 100
      }
    ]
  },
  {
    id: 'dsh.percent',
    label: '百分比文本',
    defaultSlot: 'top',
    defaultSpan: 1,
    propDescriptors: [
      {
        key: 'text',
        label: '文本',
        type: 'string',
        defaultValue: '100.00%'
      }
    ]
  },
  {
    id: 'dsh.collapse',
    label: '折叠方向',
    defaultSlot: 'top',
    defaultSpan: 1,
    propDescriptors: [
      {
        key: 'direction',
        label: '方向',
        type: 'enum',
        defaultValue: 'down',
        options: [
          { value: 'up', label: 'up' },
          { value: 'down', label: 'down' }
        ]
      }
    ]
  },
  {
    id: 'dsh.input',
    label: '输入框',
    defaultSlot: 'stage',
    defaultSpan: 2,
    propDescriptors: [
      {
        key: 'placeholder',
        label: '占位符',
        type: 'text',
        defaultValue: '发消息或创建任务，/ 调用指令，@ 文件或对话'
      },
      {
        key: 'rows',
        label: '行数',
        type: 'number',
        defaultValue: 1,
        min: 1
      }
    ]
  },
  {
    id: 'dsh.btn-plus',
    label: '加号按钮',
    defaultSlot: 'bottom',
    defaultSpan: 1,
    propDescriptors: [
      {
        key: 'icon',
        label: '图标',
        type: 'string',
        defaultValue: 'plus'
      }
    ]
  },
  {
    id: 'dsh.auto-review',
    label: '自动审查',
    defaultSlot: 'bottom',
    defaultSpan: 2,
    composite: true,
    propDescriptors: [
      {
        key: 'items',
        label: '子项列表',
        type: 'items',
        defaultValue: [
          { label: '自动审查', icon: 'auto-review', enabled: true, isDefault: true },
          { label: '手动审查', icon: 'manual-review', enabled: true, isDefault: false },
          { label: '关闭', icon: 'off', enabled: true, isDefault: false }
        ]
      },
      {
        key: 'value',
        label: '当前选中',
        type: 'string',
        defaultValue: '自动审查'
      }
    ]
  },
  {
    id: 'dsh.model-select',
    label: '模型选择',
    defaultSlot: 'bottom',
    defaultSpan: 2,
    composite: true,
    propDescriptors: [
      {
        key: 'items',
        label: '子项列表',
        type: 'items',
        defaultValue: [
          { label: 'GLM-5.3-Flash · NVIDIA NIM', icon: 'model', enabled: true, isDefault: true },
          { label: 'GLM-4.7-Flash · NVIDIA NIM', icon: 'model', enabled: true, isDefault: false }
        ]
      },
      {
        key: 'value',
        label: '当前选中',
        type: 'string',
        defaultValue: 'GLM-5.3-Flash · NVIDIA NIM'
      }
    ]
  },
  {
    id: 'dsh.mic',
    label: '麦克风按钮',
    defaultSlot: 'bottom',
    defaultSpan: 1,
    propDescriptors: [
      {
        key: 'icon',
        label: '图标',
        type: 'string',
        defaultValue: 'mic'
      }
    ]
  },
  {
    id: 'dsh.send',
    label: '发送按钮',
    defaultSlot: 'bottom',
    defaultSpan: 1,
    propDescriptors: [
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
    id: 'dsh.stat-rounds',
    label: '轮次统计',
    defaultSlot: 'bottom',
    defaultSpan: 1,
    propDescriptors: [
      {
        key: 'text',
        label: '文本',
        type: 'string',
        defaultValue: '30 轮 341 步 · 93 tok/s'
      }
    ]
  },
  {
    id: 'dsh.stat-tokens',
    label: 'Token 统计',
    defaultSlot: 'bottom',
    defaultSpan: 1,
    propDescriptors: [
      {
        key: 'text',
        label: '文本',
        type: 'string',
        defaultValue: '66.4M tok · 缓存命中 85%'
      }
    ]
  },
  {
    id: 'dsh.stat-ring',
    label: '环形统计',
    defaultSlot: 'bottom',
    defaultSpan: 1,
    propDescriptors: [
      {
        key: 'value',
        label: '数值',
        type: 'number',
        defaultValue: 14,
        min: 0
      }
    ]
  }
]

/** 13 个 DSH Composer 控件声明；对外类型即注册表 ControlTypeDef[]。 */
export const DSH_COMPOSER_CONTROLS: ControlTypeDef[] = DECLARATIONS as ControlTypeDef[]

/**
 * DSH 输入框的默认控件布局：按每个声明的 defaultSlot / defaultSpan / defaultValue 铺进 4+1+4 舞台。
 * 只在页面没有已保存布局时作为初值，不写回节点数据。
 */
export function dshComposerDefaultLayout(): PlacedControl[] {
  const orderBySlot: Record<string, number> = {}
  return DECLARATIONS.map((def, index) => {
    const slot = def.defaultSlot
    const order = orderBySlot[slot] ?? 0
    orderBySlot[slot] = order + 1
    const props: Record<string, unknown> = {}
    for (const d of def.propDescriptors ?? []) {
      if (d.defaultValue !== undefined) props[d.key] = d.defaultValue
    }
    return {
      id: `dsh-default-${index + 1}`,
      typeId: def.id,
      slot,
      order,
      span: def.defaultSpan,
      props,
    }
  })
}
