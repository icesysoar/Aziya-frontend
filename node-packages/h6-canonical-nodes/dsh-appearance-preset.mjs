// DeepSeek harness 外观预设（纯数据，壳不依赖业务包）：色值/圆角/字体取自 harness 真实 token 表
// packages/client/ui-theme/src/styles/design-platform.css 与 base.css，供编辑器一键套用并逐项微调。
import { normalizeBlockAppearance } from './block-appearance.mjs'

const DSH_FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', Helvetica, Arial, sans-serif"
const DSH_MONO = "'SF Mono', 'JetBrains Mono', 'Fira Code', Consolas, Menlo, 'Microsoft YaHei'"

export const DSH_TOKENS_LIGHT = Object.freeze({
  surface: '#ffffff',
  surfaceSoft: '#f9fafb',
  card: '#ffffff',
  text: '#1f2328',
  textMuted: '#6b7076',
  textSubtle: '#8b9097',
  border: '#e5e8eb',
  borderStrong: '#d5dae1',
  hover: '#f3f4f6',
  selected: '#edf3ff',
  inputBg: '#f5f7fa',
  inputBorder: '#e1e5ec',
  inputPlaceholder: '#9aa0a8',
  accent: '#4176e6',
  accentFg: '#ffffff',
  success: '#22c55e',
  warning: '#f59e0b',
  danger: '#ef4444',
  emptyText: '#8b9097',
  tabbarBg: '#f9fafb',
  tabActiveBg: '#ffffff',
  badgeBg: '#f1f3f6',
  badgeBorder: '#e1e5ec',
  badgeFg: '#6b7076',
  kbdBg: '#f1f3f6',
  kbdBorder: '#d5dae1',
  kbdFg: '#6b7076',
  codeBg: '#f5f7fa',
  commitBg: '#2d3138',
  commitFg: '#ffffff',
  commitHint: '#b5bac2',
  commitDivider: 'rgba(255, 255, 255, 0.22)',
  graphLine: '#c7d0e0',
  radiusXs: '4px',
  radiusSm: '8px',
  radiusMd: '12px',
  radiusLg: '16px',
  radiusXl: '20px',
  radiusPanel: '28px',
  space1: '4px',
  space2: '8px',
  space3: '12px',
  space4: '16px',
  space5: '20px',
  space6: '24px',
  fontSizeXs: '11px',
  fontSizeSm: '12px',
  fontSizeBase: '14px',
  fontSizeLg: '16px',
  fontSizeXl: '24px',
  fontFamily: DSH_FONT,
  fontFamilyMono: DSH_MONO,
  lineHeight: '1.5',
  sidebarWidth: '260px',
  contextWidth: '320px',
  composerMaxWidth: '820px',
  headerHeight: '48px',
  navHeight: '36px',
  composerHeight: '120px',
  transitionMs: '200ms',
})

export const DSH_TOKENS_DARK = Object.freeze({
  ...DSH_TOKENS_LIGHT,
  surface: '#1b1b1c',
  surfaceSoft: '#232325',
  card: '#2c2c2e',
  text: '#f5f5f5',
  textMuted: '#a1a1a6',
  textSubtle: '#7f7f85',
  border: 'rgba(255, 255, 255, 0.12)',
  borderStrong: 'rgba(255, 255, 255, 0.2)',
  hover: 'rgba(255, 255, 255, 0.08)',
  selected: 'rgba(65, 118, 230, 0.18)',
  inputBg: '#232325',
  inputBorder: 'rgba(255, 255, 255, 0.16)',
  inputPlaceholder: '#7f7f85',
  accent: '#7aaaff',
  accentFg: '#ffffff',
  emptyText: '#8b9097',
  tabbarBg: '#1b1b1c',
  tabActiveBg: '#2c2c2e',
  badgeBg: '#2c2c2e',
  badgeBorder: 'rgba(255, 255, 255, 0.14)',
  badgeFg: '#a1a1a6',
  kbdBg: '#2c2c2e',
  kbdBorder: 'rgba(255, 255, 255, 0.18)',
  kbdFg: '#cfd4da',
  codeBg: '#232325',
  commitBg: '#2d3138',
  commitHint: '#b5bac2',
  graphLine: '#44576e',
})

const DSH_ELEMENTS = Object.freeze({
  'conversation.welcome': {
    css: { padding: '48px 24px 24px', 'text-align': 'center', 'max-width': '720px', margin: '0 auto' },
  },
  'conversation.suggestion': {
    css: { 'border-radius': '12px', padding: '12px 16px', 'background-color': 'var(--an-wb-surface-soft)' },
    hover: { 'background-color': 'var(--an-wb-hover)', transform: 'translateY(-1px)' },
  },
  'session.list': { css: { padding: '8px', gap: '4px' } },
  'session.item': {
    css: { 'border-radius': '8px', padding: '8px 12px' },
    hover: { 'background-color': 'var(--an-wb-hover)' },
  },
  'session.nav': { css: { gap: '4px', padding: '8px' } },
  'composer.frame': {
    css: { 'border-radius': '16px', padding: '12px', 'box-shadow': '0 2px 12px rgba(0, 0, 0, 0.06)' },
  },
  'composer.input': {
    css: { 'border-radius': '8px', 'font-size': '14px', 'line-height': '1.5', padding: '12px' },
  },
  'composer.row': { css: { gap: '4px', padding: '4px 0 0' } },
  'composer.btn.send': {
    css: { 'border-radius': '999px', 'background-color': 'var(--an-wb-accent)', color: 'var(--an-wb-accent-fg)' },
    hover: { opacity: '0.9', transform: 'scale(1.04)' },
  },
  'composer.btn.model': { css: { 'border-radius': '999px' } },
  'composer.btn.attach': { css: { 'border-radius': '999px' } },
  'composer.btn.tools': { css: { 'border-radius': '999px' } },
  'composer.btn.agent': { css: { 'border-radius': '999px' } },
  'composer.btn.mic': { css: { 'border-radius': '999px' } },
  'menu.tools': { css: { 'border-radius': '12px', padding: '6px' } },
  'menu.model': { css: { 'border-radius': '12px', padding: '6px' } },
  'menu.agent': { css: { 'border-radius': '12px', padding: '6px' } },
  'menu.auto': { css: { 'border-radius': '12px', padding: '6px' } },
  'context.panel': { css: { padding: '12px', gap: '8px' } },
  'context.action': { css: { 'border-radius': '8px' } },
  'tabs.main': { css: { 'border-radius': '8px', gap: '4px' } },
  'tabs.item': { css: { 'border-radius': '8px' } },
  'window.frame': { css: { 'border-radius': '28px' } },
})

const DSH_REGIONS = Object.freeze({
  startPage: { css: { padding: '48px 24px 24px', 'max-width': '820px', margin: '0 auto', 'text-align': 'center' } },
  sessionNav: { css: { padding: '8px', gap: '4px' } },
  sessionList: { css: { padding: '4px 8px', gap: '2px' } },
  conversation: { css: { padding: '12px 16px', gap: '12px' } },
  composer: { css: { 'max-width': '820px', margin: '0 auto', padding: '12px 16px' } },
  composerInput: { css: { 'border-radius': '8px', padding: '12px', 'font-size': '14px' } },
  composerActions: { css: { gap: '4px', padding: '6px 0 0' } },
  context: { css: { padding: '12px', gap: '8px' } },
  tabs: { css: { 'border-radius': '8px' } },
  menu: { css: { 'border-radius': '12px' } },
})

const DSH_TEXT = Object.freeze({
  placeholder: '给 DeepSeek 发消息…',
  sendLabel: '发送',
  approvalLabel: '自动',
  agentLabel: 'Agent',
  modelLabel: 'DeepSeek',
  title: 'DeepSeek',
  emptyText: '开始与 DeepSeek 对话',
  emptyTitle: '今天想做什么？',
  emptyDetail: '输入问题，或选一个建议开始',
  searchPlaceholder: '搜索会话',
  searchShortcut: '⌘K',
  newLabel: '开启新对话',
  projectName: '对话',
  barLabel: 'DeepSeek',
})

const DSH_ITEMS = Object.freeze({
  suggestions: [
    { id: 'dsh-write', title: '帮我写一段代码', detail: '解释思路并给出可运行示例' },
    { id: 'dsh-analyze', title: '分析一份文档', detail: '提取要点、风险与下一步' },
    { id: 'dsh-plan', title: '制定执行计划', detail: '拆步骤、排优先级' },
  ],
})

export const DSH_APPEARANCE = Object.freeze(normalizeBlockAppearance({
  tokens: DSH_TOKENS_LIGHT,
  regions: DSH_REGIONS,
  elements: DSH_ELEMENTS,
  text: DSH_TEXT,
  items: DSH_ITEMS,
  parts: { head: 'default', welcome: 'hero', composer: 'card', actions: 'inline', empty: 'center', density: 'normal', radius: 'lg', brand: 'DeepSeek', barLabel: 'DeepSeek' },
  layout: {
    slots: [
      { id: 'col1', control: 'plus' },
      { id: 'col2', control: 'autoApprove' },
      { id: 'col3', control: 'model' },
      { id: 'col4' },
      { id: 'col5', control: 'microphone' },
      { id: 'col6', control: 'send' },
    ],
  },
}))

/** 按板块与主题产出可直接写入 node.data.blockAppearance 的完整描述符 */
export function dshAppearanceOf(blockType = 'conversation', opts = {}) {
  const theme = opts && opts.theme === 'dark' ? 'dark' : 'light'
  const tokens = theme === 'dark' ? DSH_TOKENS_DARK : DSH_TOKENS_LIGHT
  const key = String(blockType || '').toLowerCase()
  const isSession = key.includes('session')
  const isComposer = key.includes('composer')
  const isContext = key.includes('context')
  const text = {
    ...DSH_TEXT,
    title: isSession ? 'DeepSeek · 对话' : isComposer ? 'DeepSeek 输入' : isContext ? '上下文' : 'DeepSeek',
  }
  return normalizeBlockAppearance({
    ...DSH_APPEARANCE,
    tokens,
    text,
    ...(isSession ? { parts: { ...DSH_APPEARANCE.parts, brand: 'DeepSeek', barLabel: 'DeepSeek' } } : {}),
  })
}
