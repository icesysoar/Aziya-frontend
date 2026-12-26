// 服务票 06：老工作流聊天节点参数键迁移（纯函数，零 IO）。
// 新键真相源：node-packages/workbuddy-workflow/index.mjs 的 widgets/defaults、
// workflows/workbuddy.json:28 与 src/chat-tristate-converge.test.ts:14-18。
// 旧键来源：旧壳/旧节点所用的 camelCase 与描述性别名（见 core-page-renderer.ts:550,554）。
export const CHAT_WIDGET_ALIASES: Record<string, string> = {
  emptyText: 'empty_text',
  welcomeText: 'empty_text',
  welcome_text: 'empty_text',
  inputPlaceholder: 'placeholder',
  composerPlaceholder: 'placeholder',
  placeholderText: 'placeholder',
  sendLabel: 'send_label',
  sendButtonLabel: 'send_label',
  send_button: 'send_label',
}

export interface ChatMigrationResult {
  scene: any
  changed: boolean
  changes: string[]
}

/** 把老聊天节点 widgetValues 的旧参数键升级为新键；新键已存在时以新键为准。 */
export function migrateChatWidgetValues(scene: any): ChatMigrationResult {
  if (!scene || typeof scene !== 'object') throw new Error('迁移输入不是对象')
  const doc = JSON.parse(JSON.stringify(scene))
  const changes: string[] = []
  for (const node of Array.isArray(doc.nodes) ? doc.nodes : []) {
    const wv = node?.data?.widgetValues
    if (!wv || typeof wv !== 'object' || Array.isArray(wv)) continue
    for (const [oldKey, newKey] of Object.entries(CHAT_WIDGET_ALIASES)) {
      if (!Object.prototype.hasOwnProperty.call(wv, oldKey)) continue
      const value = wv[oldKey]
      delete wv[oldKey]
      // 新旧键并存时保留新键值，旧值只作兜底；删旧键保证二次调用幂等
      if (!Object.prototype.hasOwnProperty.call(wv, newKey)) wv[newKey] = value
      changes.push(`${oldKey} → ${newKey}`)
    }
  }
  return { scene: doc, changed: changes.length > 0, changes }
}
