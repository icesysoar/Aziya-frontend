// 5 套工作流外观预设（应用态 Board 的文案 / 动作 / 空态 / 快捷动作）：面板骨架、配色与令牌归壳，本包只给数据
export const PRESET_IDS = ['fifth', 'workbuddy', 'deepseek', 'trae', 'evox']

export const PRESET_STYLES = {
  fifth: {
    skin: 'standard',
    badge: '本壳',
    sessionList: { newLabel: '新建对话', searchPlaceholder: '搜索会话', emptyText: '暂无会话', projectName: '会话' },
    conversation: {
      emptyText: '开始与 Agent 对话',
      welcome: {
        eyebrow: '本壳 · 主对话',
        title: '开始和 Agent 聊聊',
        description: '把目标说清楚，Agent 会在工作流里拆步骤、调工具、出结果。',
        suggestions: [
          { id: 'fifth-map', title: '梳理当前工作流', detail: '读一遍节点图，指出可合并或该补齐的地方' },
          { id: 'fifth-run', title: '跑一遍并说明结果', detail: '执行当前图并解释每一步输出' },
          { id: 'fifth-pkg', title: '新建一个节点包', detail: '生成参数面板、Board 与内部图骨架' },
        ],
      },
    },
    composer: {
      placeholder: '给 Agent 说点什么…',
      sendLabel: '发送',
      approvalLabel: '自动',
      agentLabel: 'Agent',
      modelLabel: 'Hy4.1 flash',
      autoMenu: [
        { id: 'auto', label: '自动审批', description: '按权限规则自动放行' },
        { id: 'manual', label: '每次询问' },
        { id: 'full', label: '完全放行' },
      ],
      agentMenu: [
        { id: 'default', label: '默认 Agent', description: '通用对话与执行' },
        { id: 'plan', label: '规划 Agent', description: '拆解目标与步骤' },
        { id: 'code', label: '编码 Agent', description: '读写文件与运行命令' },
      ],
      modelMenu: [
        { id: 'auto', label: '自动', variant: 'auto' },
        { id: 'hy4.1-flash', label: 'Hy4.1 flash', group: '腾讯混元', provider: 'hunyuan', context: 256000 },
        { id: 'claude-sonnet', label: 'Claude Sonnet', group: 'Anthropic', provider: 'anthropic', context: 200000 },
        { id: '__manage_models__', label: '管理模型', variant: 'manage' },
      ],
      tools: [
        { id: 'attach', label: '附件' },
        { id: 'skill', label: '技能' },
        { id: 'command', label: '命令' },
        { id: 'permission', label: '权限' },
      ],
    },
    context: {
      empty: { title: '暂无上下文', detail: '工具调用与文件变更会出现在这里' },
      quickActions: [
        { id: 'new_chat', label: '新建临时对话', icon: 'commentAdd' },
        { id: 'view_changes', label: '查看变更', icon: 'diff' },
        { id: 'open_terminal', label: '打开终端', icon: 'terminal' },
      ],
    },
  },
  workbuddy: {
    skin: 'spacious',
    badge: 'WorkBuddy',
    sessionList: {
      newLabel: '新建任务', searchPlaceholder: '搜索', emptyText: '暂无会话', projectName: '最近',
      nav: [
        { id: 'discover', label: '发现', icon: 'sparkle' },
        { id: 'agents', label: '智能体', icon: 'robot' },
        { id: 'connectors', label: '连接器', icon: 'linkExternal' },
        { id: 'schedule', label: '定时任务', icon: 'clock' },
        { id: 'knowledge', label: '知识库', icon: 'folder' },
      ],
      footer: [{ id: 'user', label: '成员', icon: 'robot' }],
    },
    conversation: {
      emptyText: '开始与 WorkBuddy 对话',
      welcome: {
        eyebrow: 'WorkBuddy 工作流',
        title: '交给 WorkBuddy 一个任务',
        description: '说清目标和产出，WorkBuddy 会列计划、逐步执行并汇报。',
        suggestions: [
          { id: 'wb-plan', title: '帮我拆解一个任务', detail: '生成可勾选的执行清单' },
          { id: 'wb-browse', title: '打开浏览器查资料', detail: '检索并整理成要点' },
          { id: 'wb-folder', title: '查看当前文件夹', detail: '列出项目结构并给出建议' },
        ],
      },
    },
    composer: {
      placeholder: '输入消息…',
      sendLabel: '发送',
      approvalLabel: '自动',
      agentLabel: 'Agent',
      modelLabel: 'Hy4.1 flash',
      autoMenu: [
        { id: 'auto', label: '自动审批', description: '按权限规则自动放行' },
        { id: 'manual', label: '每次询问' },
        { id: 'full', label: '完全放行' },
      ],
      agentMenu: [
        { id: 'default', label: '默认 Agent', description: '通用任务执行' },
        { id: 'plan', label: '规划 Agent', description: '生成可勾选执行清单' },
        { id: 'code', label: '编码 Agent', description: '读写文件与跑验证' },
        { id: 'browse', label: '浏览 Agent', description: '检索资料并整理要点' },
      ],
      modelMenu: [
        { id: 'auto', label: '自动', variant: 'auto' },
        { id: 'hy4.1-flash', label: 'Hy4.1 flash', group: '腾讯混元', provider: 'hunyuan', context: 256000 },
        { id: 'claude-sonnet', label: 'Claude Sonnet', group: 'Anthropic', provider: 'anthropic', context: 200000 },
        { id: 'gpt-5', label: 'GPT-5', group: 'OpenAI', provider: 'openai', context: 128000 },
        { id: '__manage_models__', label: '管理模型', variant: 'manage' },
      ],
      tools: [
        { id: 'attach', label: '上传文件' },
        { id: 'folder', label: '添加文件夹' },
        { id: 'context', label: '添加上下文' },
      ],
      microphone: { title: '语音输入' },
    },
    context: {
      title: '新标签页',
      empty: { title: '暂无上下文', detail: '当前会话的工具调用与文件变更会显示在这里' },
      quickActions: [
        { id: 'open_browser', label: '打开浏览器', icon: 'linkExternal' },
        { id: 'view_folder', label: '查看文件夹', icon: 'folderOpen' },
        { id: 'view_changes', label: '查看变更', icon: 'diff' },
        { id: 'open_terminal', label: '打开终端', icon: 'terminal' },
        { id: 'new_chat', label: '新建临时对话', icon: 'commentAdd' },
      ],
    },
  },
  deepseek: {
    skin: 'minimal',
    badge: 'DeepSeek',
    sessionList: {
      badge: 'BETA',
      newLabel: '新会话', searchPlaceholder: '打开对话', emptyText: '还没有对话', projectName: '工作区',
      nav: [
        { id: 'plugins', label: '插件', icon: 'sparkle' },
        { id: 'automation', label: '自动化任务', icon: 'clock' },
        { id: 'knowledge', label: '知识库', icon: 'folder' },
      ],
      footer: [{ id: 'user', label: 'soara', icon: 'robot' }],
    },
    conversation: {
      tabs: [{ id: 'chat', label: '对话' }, { id: 'activity', label: '活动' }, { id: 'stats', label: '统计' }],
      activeTab: 'chat',
      emptyText: '给 DeepSeek 发送消息…',
      welcome: {
        eyebrow: 'DeepSeek 对话',
        title: '向 DeepSeek 提问',
        description: '直接输入问题，或引用文件与函数后再提问，回答会附在对话里。',
        suggestions: [
          { id: 'ds-ask', title: '解释这段代码', detail: '引用文件后让我逐行说明' },
          { id: 'ds-refactor', title: '重构当前函数', detail: '给出改法并说明理由' },
          { id: 'ds-link', title: '分享这次对话', detail: '生成可转发的对话链接' },
        ],
      },
    },
    composer: {
      placeholder: '发给 DeepSeek 或提问 / @ 文件或提问',
      sendLabel: '发送',
      approvalLabel: '自动搜索',
      agentLabel: '',
      modelLabel: 'bonsai-2.7b High',
      footer: '5.13K tokens · 14.1M context · 45%',
      autoMenu: [
        { id: 'auto_search', label: '自动搜索', description: '按需检索工作区与网页' },
        { id: 'workspace_only', label: '仅工作区' },
        { id: 'off', label: '关闭搜索' },
      ],
      agentMenu: [
        { id: 'deepseek', label: 'DeepSeek', description: '默认对话助手' },
        { id: 'reasoner', label: '深度推理', description: '先分析再回答' },
      ],
      modelMenu: [
        { id: 'auto', label: '自动', variant: 'auto' },
        { id: 'bonsai-2.7b-high', label: 'bonsai-2.7b High', group: 'DeepSeek', provider: 'deepseek', context: 128000 },
        { id: 'bonsai-2.7b-low', label: 'bonsai-2.7b Low', group: 'DeepSeek', provider: 'deepseek', context: 128000 },
        { id: 'deepseek-reasoner', label: 'DeepSeek Reasoner', group: 'DeepSeek', provider: 'deepseek', context: 64000 },
        { id: '__manage_models__', label: '管理模型', variant: 'manage' },
      ],
      tools: [
        { id: 'attach', label: '上传文件' },
        { id: 'workspace', label: '引用工作区文件' },
        { id: 'slash', label: '斜杠命令' },
      ],
      microphone: { title: '语音输入' },
    },
    context: {
      empty: { title: '尚未引用内容', detail: '对话中读取的文件与函数会出现在这里' },
      quickActions: [
        { id: 'workspace_files', label: '工作区文件', icon: 'folder', shortcut: 'Ctrl+P' },
        { id: 'new_terminal', label: '新建终端', icon: 'terminal', shortcut: 'Ctrl+`' },
        { id: 'browser', label: '浏览器', icon: 'linkExternal', shortcut: 'Ctrl+T' },
        { id: 'timeline', label: '时间线', icon: 'clock' },
        { id: 'diagnose', label: '会话诊断', icon: 'sparkle' },
        { id: 'more_tools', label: '更多工具', icon: 'plus' },
      ],
    },
  },
  trae: {
    skin: 'task',
    badge: 'SOLO',
    sessionList: { newLabel: '新建任务', searchPlaceholder: '搜索任务', emptyText: '暂无任务', projectName: '任务' },
    conversation: {
      emptyText: '描述任务，SOLO 开始执行',
      ideShortcuts: [
        { label: '与 AI 对话', shortcut: 'Ctrl + U' },
        { label: 'Editor AI 乐码', shortcut: 'Ctrl + I' },
      ],
      welcome: {
        eyebrow: 'Trae · SOLO',
        title: '交给 SOLO 一个任务',
        description: '描述任务目标与验收标准，SOLO 会自动规划并执行。',
        suggestions: [
          { id: 'trae-task', title: '实现一个小需求', detail: '描述目标后由 SOLO 直接改代码' },
          { id: 'trae-run', title: '运行并验证', detail: '执行测试并汇总结果' },
          { id: 'trae-ctx', title: '查看任务上下文', detail: '列出任务涉及的文件与终端' },
        ],
      },
    },
    composer: {
      placeholder: '添加上下文，/ 使用命令或技能',
      sendLabel: '发送',
      approvalLabel: '',
      agentLabel: '@ Agent',
      modelLabel: 'DeepSeek-V4-Flash-128k',
      autoMenu: [
        { id: 'auto', label: '自动审批' },
        { id: 'manual', label: '每次询问' },
      ],
      agentMenu: [
        { id: 'solo', label: 'SOLO', description: '自动规划并执行任务' },
        { id: 'builder', label: 'Builder', description: '写代码与改文件' },
        { id: 'reviewer', label: 'Reviewer', description: '审查变更' },
      ],
      modelMenu: [
        { id: 'auto', label: '自动', variant: 'auto' },
        { id: 'deepseek-v4-flash', label: 'DeepSeek-V4-Flash-128k', group: 'DeepSeek', provider: 'deepseek', context: 128000 },
        { id: 'claude-4-sonnet', label: 'Claude 4 Sonnet', group: 'Anthropic', provider: 'anthropic', context: 200000 },
        { id: 'gpt-5', label: 'GPT-5', group: 'OpenAI', provider: 'openai', context: 128000 },
        { id: '__manage_models__', label: '管理模型', variant: 'manage' },
      ],
      tools: [
        { id: 'attach', label: '添加上下文' },
        { id: 'command', label: '使用命令' },
        { id: 'skill', label: '使用技能' },
      ],
    },
    context: {
      empty: { title: '暂无上下文', detail: '任务的文件、终端与执行记录会显示在这里' },
      quickActions: [
        { id: 'new_task', label: '新建任务', icon: 'commentAdd' },
        { id: 'view_changes', label: '查看变更', icon: 'diff' },
        { id: 'open_terminal', label: '打开终端', icon: 'terminal' },
      ],
    },
  },
  evox: {
    skin: 'command',
    badge: 'EvoX',
    sessionList: {
      newLabel: '新增任务', searchPlaceholder: '搜索全部', searchShortcut: 'Ctrl+K', emptyText: '还没有会话', projectName: '项目',
      nav: [
        { id: 'new_task', label: '新增任务', icon: 'plus' },
        { id: 'new_window', label: '新窗口', icon: 'folderOpen' },
        { id: 'chat_center', label: '对话中心', icon: 'commentAdd' },
        { id: 'workbench', label: '工作台', icon: 'file' },
      ],
      footer: [{ id: 'settings', label: '成员与设置', icon: 'robot' }],
    },
    conversation: {
      emptyText: '输入指令开始 EvoX 会话',
      welcome: {
        eyebrow: 'EvoX 会话',
        title: '输入指令开始会话',
        description: '用一条指令开启 EvoX 会话，文件与执行记录会收进上下文侧栏。',
        suggestions: [
          { id: 'evox-session', title: '开启新会话', detail: '输入指令后自动记录执行轨迹' },
          { id: 'evox-file', title: '查看会话文件', detail: '列出本次会话读写过的文件' },
          { id: 'evox-diff', title: '查看变更', detail: '对比会话前后的改动' },
        ],
      },
    },
    composer: {
      placeholder: '输入 / 命令或选择技能',
      sendLabel: '发送',
      approvalLabel: '全自动',
      agentLabel: '',
      modelLabel: 'qwen3-235b-a22b-thinking-2507 本轮模型',
      autoMenu: [
        { id: 'full', label: '全自动', description: '自动执行全部步骤' },
        { id: 'semi', label: '半自动', description: '关键步骤需确认' },
        { id: 'manual', label: '手动确认' },
      ],
      agentMenu: [
        { id: 'evox', label: 'EvoX 默认', description: '会话与任务编排' },
        { id: 'coder', label: '编码助手' },
      ],
      modelMenu: [
        { id: 'auto', label: '自动', variant: 'auto' },
        { id: 'qwen3-235b', label: 'qwen3-235b-a22b-thinking-2507', group: '通义千问', provider: 'qwen', context: 128000 },
        { id: 'qwen3-32b', label: 'qwen3-32b', group: '通义千问', provider: 'qwen', context: 32000 },
        { id: '__manage_models__', label: '管理模型', variant: 'manage' },
      ],
      tools: [
        { id: 'attach', label: '添加文件' },
        { id: 'command', label: '选择命令' },
        { id: 'skill', label: '选择技能' },
      ],
    },
    context: {
      tabs: [{ id: 'progress', label: '进度' }, { id: 'detail', label: '详情' }, { id: 'changes', label: '变更' }],
      activeTab: 'progress',
      progress: { label: '已完成 0/0', toolbar: ['列表', '检查', '告警', '文件'], empty: '暂无进度数据' },
      empty: { title: '设置步骤', detail: 'EvoX 处理多个任务时，会在会话里生成每一步。' },
      quickActions: [
        { id: 'new_chat', label: '新建会话', icon: 'commentAdd' },
        { id: 'view_folder', label: '查看文件', icon: 'folderOpen' },
        { id: 'view_changes', label: '查看变更', icon: 'diff' },
      ],
    },
  },
}

/**
 * 每套预设的默认输入栏槽位布局（固定 6 槽 col1..col6，控件取自 COMPOSER_CONTROL_IDS）。
 * 纯数据、与 elements/皮肤段完全隔离：可直接交给 normalizeComposerLayout 归一化且结果与自身相等。
 * 未分配的槽位只保留 { id }。
 */
export const PRESET_LAYOUTS = {
  fifth: {
    slots: [
      { id: 'col1', control: 'plus' },
      { id: 'col2', control: 'autoApprove' },
      { id: 'col3', control: 'agent' },
      { id: 'col4', control: 'model' },
      { id: 'col5', control: 'microphone' },
      { id: 'col6', control: 'send' },
    ],
  },
  workbuddy: {
    slots: [
      { id: 'col1', control: 'plus' },
      { id: 'col2', control: 'agent' },
      { id: 'col3', control: 'model' },
      { id: 'col4', control: 'autoApprove' },
      { id: 'col5', control: 'microphone' },
      { id: 'col6', control: 'send' },
    ],
  },
  deepseek: {
    slots: [
      { id: 'col1', control: 'plus' },
      { id: 'col2', control: 'autoApprove' },
      { id: 'col3', control: 'model' },
      { id: 'col4' },
      { id: 'col5', control: 'microphone' },
      { id: 'col6', control: 'send' },
    ],
  },
  trae: {
    slots: [
      { id: 'col1', control: 'plus' },
      { id: 'col2', control: 'agent' },
      { id: 'col3', control: 'autoApprove' },
      { id: 'col4', control: 'model' },
      { id: 'col5' },
      { id: 'col6', control: 'send' },
    ],
  },
  evox: {
    slots: [
      { id: 'col1', control: 'plus' },
      { id: 'col2', control: 'autoApprove' },
      { id: 'col3', control: 'model' },
      { id: 'col4' },
      { id: 'col5' },
      { id: 'col6', control: 'send' },
    ],
  },
}

export function presetStyleOf(presetId) {
  return PRESET_STYLES[PRESET_IDS.includes(presetId) ? presetId : 'fifth']
}

/**
 * 元素级签名表：每套预设在各元素上的形状/几何/变量签名。
 * resolveElementAppearance(descriptor, ELEMENT_STYLES) 据此做跨预设混搭。
 */
export const ELEMENT_STYLES = {
  fifth: {
    elements: {
      'composer.btn.auto': { shape: 'ghost' },
      'composer.frame': { shape: 'card', geometry: { radius: 'lg' }, vars: { '--az-el-accent': 'var(--an-el-fifth-accent)' } },
      'composer.input': { shape: 'soft' },
      'composer.row': { shape: 'row' },
      'composer.btn.attach': { shape: 'ghost' },
      'composer.btn.tools': { shape: 'ghost' },
      'composer.btn.model': { shape: 'ghost' },
      'composer.btn.agent': { shape: 'ghost' },
      'composer.btn.send': { shape: 'circle', vars: { '--az-el-btn-bg': 'var(--an-el-fifth-accent)' } },
      'composer.btn.mic': { shape: 'ghost' },
      'menu.tools': { shape: 'panel' },
      'menu.model': { shape: 'panel' },
      'menu.agent': { shape: 'panel' },
      'menu.auto': { shape: 'panel' },
      'menu.tools.item': { shape: 'row' },
      'menu.model.item': { shape: 'row' },
      'menu.agent.item': { shape: 'row' },
      'menu.auto.item': { shape: 'row' },
    },
  },
  workbuddy: {
    elements: {
      'composer.btn.auto': { shape: 'circle' },
      'composer.frame': { shape: 'card', geometry: { radius: 'xl' }, vars: { '--az-el-accent': 'var(--an-el-workbuddy-accent)' } },
      'composer.input': { shape: 'soft' },
      'composer.row': { shape: 'card' },
      'composer.btn.attach': { shape: 'circle' },
      'composer.btn.tools': { shape: 'circle' },
      'composer.btn.model': { shape: 'pill' },
      'composer.btn.agent': { shape: 'pill' },
      'composer.btn.send': { shape: 'pill', vars: { '--az-el-btn-bg': 'var(--an-el-workbuddy-accent)' } },
      'composer.btn.mic': { shape: 'circle' },
      'menu.tools': { shape: 'floating' },
      'menu.model': { shape: 'floating' },
      'menu.agent': { shape: 'floating' },
      'menu.auto': { shape: 'floating' },
      'menu.tools.item': { shape: 'row' },
      'menu.model.item': { shape: 'chip' },
      'menu.agent.item': { shape: 'row' },
      'menu.auto.item': { shape: 'row' },
    },
  },
  deepseek: {
    elements: {
      'composer.btn.auto': { shape: 'text' },
      'composer.frame': { shape: 'flat', vars: { '--az-el-accent': 'var(--an-el-deepseek-accent)' } },
      'composer.input': { shape: 'plain' },
      'composer.row': { shape: 'row' },
      'composer.btn.attach': { shape: 'text' },
      'composer.btn.tools': { shape: 'text' },
      'composer.btn.model': { shape: 'text' },
      'composer.btn.agent': { shape: 'text' },
      'composer.btn.send': { shape: 'circle', vars: { '--az-el-btn-bg': 'var(--an-el-deepseek-accent)' } },
      'composer.btn.mic': { shape: 'text' },
      'menu.tools': { shape: 'floating' },
      'menu.model': { shape: 'floating' },
      'menu.agent': { shape: 'floating' },
      'menu.auto': { shape: 'floating' },
      'menu.tools.item': { shape: 'plain' },
      'menu.model.item': { shape: 'plain' },
      'menu.agent.item': { shape: 'plain' },
      'menu.auto.item': { shape: 'plain' },
    },
  },
  trae: {
    elements: {
      'composer.btn.auto': { shape: 'square' },
      'composer.frame': { shape: 'underline', vars: { '--az-el-accent': 'var(--an-el-trae-accent)' } },
      'composer.input': { shape: 'plain' },
      'composer.row': { shape: 'row' },
      'composer.btn.attach': { shape: 'square' },
      'composer.btn.tools': { shape: 'square' },
      'composer.btn.model': { shape: 'square' },
      'composer.btn.agent': { shape: 'square' },
      'composer.btn.send': { shape: 'square', vars: { '--az-el-btn-bg': 'var(--an-el-trae-accent)' } },
      'composer.btn.mic': { shape: 'square' },
      'menu.tools': { shape: 'grouped' },
      'menu.model': { shape: 'grouped' },
      'menu.agent': { shape: 'grouped' },
      'menu.auto': { shape: 'grouped' },
      'menu.tools.item': { shape: 'row' },
      'menu.model.item': { shape: 'row' },
      'menu.model.group': { shape: 'plain' },
      'menu.agent.item': { shape: 'row' },
      'menu.auto.item': { shape: 'row' },
    },
  },
  evox: {
    elements: {
      'composer.btn.auto': { shape: 'circle' },
      'composer.frame': { shape: 'pill', vars: { '--az-el-accent': 'var(--an-el-evox-accent)' } },
      'composer.input': { shape: 'soft' },
      'composer.row': { shape: 'chip' },
      'composer.btn.attach': { shape: 'circle' },
      'composer.btn.tools': { shape: 'circle' },
      'composer.btn.model': { shape: 'pill' },
      'composer.btn.agent': { shape: 'pill' },
      'composer.btn.send': { shape: 'pill', vars: { '--az-el-btn-bg': 'var(--an-el-evox-accent)' } },
      'composer.btn.mic': { shape: 'circle' },
      'menu.tools': { shape: 'floating' },
      'menu.model': { shape: 'floating' },
      'menu.agent': { shape: 'floating' },
      'menu.auto': { shape: 'floating' },
      'menu.tools.item': { shape: 'row' },
      'menu.model.item': { shape: 'chip' },
      'menu.agent.item': { shape: 'row' },
      'menu.auto.item': { shape: 'row' },
    },
  },
}
