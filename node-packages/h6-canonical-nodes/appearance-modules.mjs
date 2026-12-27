// 5 组外观模块：把原 4 型外观预设与 5 份皮肤文案收成统一选择表。
import { PRESET_IDS, PRESET_STYLES } from './preset-styles.mjs'

export const H6_SESSION_LIST_APPEARANCE = {
  default: { shape: 'tabbed_left', label: '会话列表', parmInterface: { order: ['search', 'title'] } },
  presets: {
    fifth: { shape: 'tabbed_left', label: '会话列表' },
    workbuddy: { shape: 'squared', label: 'WorkBuddy 会话' },
    deepseek: { shape: 'circle', label: 'DeepSeek 会话' },
    trae: { shape: 'tabbed_left', label: 'Trae 任务' },
    evox: { shape: 'diamond', label: 'EvoX 会话' },
  },
}

export const H6_CONVERSATION_APPEARANCE = {
  default: { shape: 'squared', label: '主对话', parmInterface: { order: ['title', 'empty_text', 'render_mode'] } },
  presets: {
    fifth: { shape: 'squared', label: '主对话' },
    workbuddy: { shape: 'tilted', label: 'WorkBuddy 对话' },
    deepseek: { shape: 'circle', label: 'DeepSeek 对话' },
    trae: { shape: 'tabbed_left', label: 'Trae 对话' },
    evox: { shape: 'diamond', label: 'EvoX 对话' },
  },
}

export const H6_COMPOSER_APPEARANCE = {
  default: { shape: 'tilted', label: '输入栏', parmInterface: { order: ['show_attach', 'show_skill', 'show_command', 'placeholder', 'send_label'] } },
  presets: {
    fifth: { shape: 'tilted', label: '输入栏' },
    workbuddy: { shape: 'squared', label: 'WorkBuddy 输入' },
    deepseek: { shape: 'circle', label: 'DeepSeek 输入' },
    trae: { shape: 'tabbed_left', label: 'Trae 输入' },
    evox: { shape: 'diamond', label: 'EvoX 输入' },
  },
}

export const H6_CONTEXT_APPEARANCE = {
  default: { shape: 'circle', label: '上下文侧栏', parmInterface: { order: ['title', 'channel'] } },
  presets: {
    fifth: { shape: 'circle', label: '上下文侧栏' },
    workbuddy: { shape: 'squared', label: 'WorkBuddy 侧栏' },
    deepseek: { shape: 'circle', label: 'DeepSeek 侧栏' },
    trae: { shape: 'tabbed_left', label: 'Trae 上下文' },
    evox: { shape: 'diamond', label: 'EvoX 上下文' },
  },
}

const HOST_APPEARANCE = {
  'canonical::session-list::1': H6_SESSION_LIST_APPEARANCE,
  'canonical::conversation::1': H6_CONVERSATION_APPEARANCE,
  'canonical::composer::1': H6_COMPOSER_APPEARANCE,
  'canonical::context::1': H6_CONTEXT_APPEARANCE,
}

export const H6_APPEARANCE_MODULES = PRESET_IDS.map((presetId) => {
  const style = PRESET_STYLES[presetId]
  const targets = {}
  for (const [type, appearance] of Object.entries(HOST_APPEARANCE)) {
    const preset = appearance.presets[presetId] || {}
    targets[type] = {
      shape: preset.shape || appearance.default.shape,
      label: preset.label || appearance.default.label,
      parmInterface: appearance.default.parmInterface,
    }
  }
  return {
    id: `appearance:${presetId}`,
    kind: 'appearance',
    title: style.badge || presetId,
    presetId,
    skin: style.skin,
    targets,
    copy: style,
    style,
  }
})
