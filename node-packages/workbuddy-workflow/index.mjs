// WorkBuddy 四节点：可调配置全收 widgets；内容呈现面只读消费 inputs；动作出口双形态并存
function base(type, title, icon, description) { return { type, title, category: 'WorkBuddy', icon, description, widgets: {}, inputs: {}, outputs: {} } }
function finish(def) { for (const w of Object.values(def.widgets)) { w.required = false; w.must_wire = false } return def }
const ACTION_PORT = { 'wb.conversation-list': 'activeSession', 'wb.input-box': 'MESSAGE', 'wb.conversation-content': 'STREAM', 'wb.side-panel': 'SUMMARY' }
// 包内等价 src/chat-action-port.ts 的 publishChatAction：主路径 lastAction + 基线端口载荷，专用输出键过渡形态并存（不收旧路径）
function publishChatAction(ctx, nodeId, nodeType, action) {
  const id = action.id || action.kind
  const payload = { kind: action.kind, id, text: action.text ?? '', ...(action.payload || {}) }
  try {
    if (action.mode === 'dedicated') {
      const key = action.key || 'CHAT_ACTION'
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return false
      if (ctx.publishActionKey) return ctx.publishActionKey(String(nodeId), key, payload) !== false
      ctx.publishOutputs?.(String(nodeId), { [key]: payload })
      return true
    }
    ctx.publishOutputs?.(String(nodeId), { [ACTION_PORT[nodeType] || 'CHAT_ACTION']: payload, lastAction: id })
    return true
  } catch { return false }
}
function conversationListComponent(ctx) {
  const { defineComponent, panels, store } = ctx
  return defineComponent({
    name: 'WorkBuddyConversationList', props: ['value', 'node', 'outputs', 'widgetValues'],
    data() { return { snap: store.snapshot(), query: undefined } },
    mounted() { this._unsubscribe = store.subscribe((e) => { this.snap = e }) },
    beforeUnmount() { this._unsubscribe?.() },
    render() {
      const e = this.widgetValues || {}
      const i = [...this.snap.sessions].sort((l, r) => r.updatedAt - l.updatedAt)
      const a = String(this.query ?? e.search ?? '').trim().toLowerCase()
      const u = a ? i.filter((l) => l.name.toLowerCase().includes(a)) : i
      const d = [{ key: 'workbuddy', name: e.title, sessions: u.map((l) => ({
        id: l.id, title: l.name, preview: l.messages[l.messages.length - 1]?.content || '暂无消息',
        active: l.id === this.snap.activeSessionId, running: l.messages.some((r) => r.streaming),
        onSelect: () => store.selectSession(l.id), onRemove: () => store.removeSession(l.id),
      })) }]
      return panels.taskList({
        title: e.title, view: 'tasks', newLabel: '新建对话', onNew: () => store.newSession(),
        search: { value: this.query ?? e.search ?? '', placeholder: '搜索会话', onInput: (l) => { this.query = l } },
        projects: d, emptyText: '还没有对话',
      })
    },
  })
}
function conversationListNode(ctx, c) {
  const def = base('wb.conversation-list', '对话列表', 'list', '新建、搜索、点选切换会话，按今天/更早分组。')
  def.help = '数据源头：activeSession 与 STREAM 只出不进；板内控件走壳词表（R13）。会话列表归左栏（§4.6）。'
  def.layout = { zone: 'left' }
  def.widgets = { title: { type: 'text', default: '对话列表' }, search: { type: 'text', default: '' } }
  def.inputs = {}
  def.outputs = { activeSession: { type: 'JSON', label: '当前会话' }, STREAM: { type: 'DATA', label: '对话流' } }
  def.defaults = { title: '对话列表', search: '' }
  def.execute = () => { const e = c.store.active(); return { activeSession: e, STREAM: e.messages } }
  def.renderBoard = (e) => ctx.h(conversationListComponent(ctx), e)
  return finish(def)
}
function inputBoxNode(ctx, c) {
  const def = base('wb.input-box', '输入框', 'chat', '消息数据入口：输入区（composer，归对话内容板）发送的消息经本节点落当前会话并透传给下游。')
  def.help = '无板（单输入区）：输入区由对话内容板的 composer 呈现（与原版一致），发送动作经 publishChatAction 语义发布；可调配置全走 widgets。'
  def.layout = { zone: 'bottom' }
  def.widgets = { placeholder: { type: 'text', default: '发消息或创建任务，/ 调用指令，@ 文件或对话' }, send_label: { type: 'text', default: '发送' } }
  def.inputs = {}
  def.outputs = { MESSAGE: { type: 'STRING', label: '消息' } }
  def.defaults = { placeholder: '发消息或创建任务，/ 调用指令，@ 文件或对话', send_label: '发送' }
  def.execute = (t, e, i) => { const a = String(i?.userMessage || c.store.lastUserMessage()); return a && !c.store.hasMessage(a) && c.store.addMessage(a, 'user'), { MESSAGE: a } }
  return finish(def)
}
function conversationContentComponent(ctx) {
  const { defineComponent, panels, store } = ctx
  return defineComponent({
    name: 'WorkBuddyConversationContent', props: ['value', 'node', 'outputs', 'widgetValues', 'inputs'],
    data() { return { snap: store.snapshot(), draft: undefined } },
    mounted() { this._unsubscribe = store.subscribe((e) => { this.snap = e }) },
    beforeUnmount() { this._unsubscribe?.() },
    methods: {
      session() { const s = this.inputs?.SESSION; return s && Array.isArray(s.messages) ? s : null },
      row(e) {
        return {
          id: e.id, role: e.role, markdown: true, content: e.content, time: ctx.timeLabel(e.at),
          status: e.streaming ? 'running' : 'success',
          tools: (e.toolCalls || []).map((i, a) => ({ id: `${e.id}_t${a}`, name: i.name, status: i.status === 'error' ? 'failed' : i.status === 'running' ? 'running' : 'success', summary: i.summary })),
          changes: e.fileChanges?.length ? { count: e.fileChanges.length, additions: e.fileChanges.reduce((i, a) => i + a.added, 0), deletions: e.fileChanges.reduce((i, a) => i + a.removed, 0), files: e.fileChanges.map((i) => ({ id: i.path, path: i.path })) } : undefined,
        }
      },
    },
    render() {
      const e = this.widgetValues || {}
      const s = this.session()
      const text = String(this.draft ?? '').trim()
      const onSend = () => {
        if (!text) return
        publishChatAction(ctx, this.node?.id || '', 'wb.conversation-content', { kind: 'dialogue', text })
        this.draft = ''
      }
      return panels.agentChat({
        title: s?.name || e.title, subtitle: s?.name || '当前会话',
        messages: (s?.messages || []).map((u) => this.row(u)),
        welcome: (s?.messages || []).length ? undefined : {
          eyebrow: e.empty_text, title: '工作',
          description: '把想法变成可开工的事——说清楚目标，我帮你拆步骤、给选项、先拷问你。',
          suggestions: [
            { id: 's1', title: '复述一下我刚才说的', detail: '把模糊想法收拢成可执行的一条' },
            { id: 's2', title: '拷问我的方案', detail: '哪里该重构、哪里在偷懒' },
          ],
        },
        onSuggestion: (u, d) => {
          const l = String(d || '').trim()
          if (l) publishChatAction(ctx, this.node?.id || '', 'wb.conversation-content', { kind: 'suggestion', id: String(u || 'suggestion'), text: l })
        },
        composer: {
          value: this.draft ?? '', placeholder: e.placeholder,
          onInput: (u) => { this.draft = u },
          send: { label: e.send_label, disabled: !text, onSend },
        },
      })
    },
  })
}
function conversationContentNode(ctx) {
  const def = base('wb.conversation-content', '对话内容', 'chat', '按顺序渲染当前会话消息气泡，支持基础 Markdown 与流动态。')
  def.help = '只读输入口：SESSION（当前会话，必连）、MESSAGE（输入框最新消息，必连）；输出 STREAM（消息流）供右侧栏。全页唯一 agentChat：消息区 + composer（输入区）归本板。配置全走 widgets；发送/建议经 publishChatAction 语义发布。'
  def.layout = { zone: 'center' }
  def.widgets = {
    title: { type: 'text', default: '对话内容' },
    empty_text: { type: 'text', default: '开始与 Agent 对话' },
    placeholder: { type: 'text', default: '发消息或创建任务，/ 调用指令，@ 文件或对话' },
    send_label: { type: 'text', default: '发送' },
  }
  def.inputs = { SESSION: { type: 'JSON', label: '当前会话', required: true }, MESSAGE: { type: 'STRING', label: '最新消息', required: true } }
  def.outputs = { SESSION: { type: 'JSON', label: '当前会话（透传）' }, STREAM: { type: 'DATA', label: '消息流' } }
  def.defaults = { title: '对话内容', empty_text: '开始与 Agent 对话', placeholder: '发消息或创建任务，/ 调用指令，@ 文件或对话', send_label: '发送' }
  def.execute = (e) => { const s = e?.SESSION; return { SESSION: s, STREAM: Array.isArray(s?.messages) ? s.messages : [] } }
  def.renderBoard = (e) => ctx.h(conversationContentComponent(ctx), e)
  return finish(def)
}
function sidePanelComponent(ctx) {
  const { defineComponent, panels, store } = ctx
  return defineComponent({
    name: 'WorkBuddySidePanel', props: ['value', 'node', 'outputs', 'widgetValues', 'inputs'],
    data() { return { snap: store.snapshot() } },
    mounted() { this._unsubscribe = store.subscribe((e) => { this.snap = e }) },
    beforeUnmount() { this._unsubscribe?.() },
    methods: {
      stream() {
        const s = this.inputs?.SESSION
        return Array.isArray(this.inputs?.STREAM) ? this.inputs.STREAM : (Array.isArray(s?.messages) ? s.messages : [])
      },
      quickAction(id) {
        const i = this.stream()
        const a = i.flatMap((r) => r.toolCalls || [])
        const u = i.flatMap((r) => r.fileChanges || [])
        const d = i.map((r) => r.plan).filter(Boolean).pop()
        publishChatAction(ctx, this.node?.id || '', 'wb.side-panel', {
          kind: 'quick_action', id,
          payload: { sessionName: this.inputs?.SESSION?.name || '', messageCount: i.length, toolCalls: a, fileChanges: u, plan: d },
        })
      },
    },
    render() {
      const e = this.widgetValues || {}
      const i = this.stream()
      const a = i.flatMap((r) => r.toolCalls || [])
      const u = i.flatMap((r) => r.fileChanges || [])
      const d = i.map((r) => r.plan).filter(Boolean).pop()
      const qa = (id, label, icon, title) => ({ id, label, icon, title, onClick: () => this.quickAction(id) })
      return panels.context({
        title: e.title, count: u.length, toolCount: a.length,
        quickActions: [
          { id: 'new_chat', label: '新建临时对话', icon: 'commentAdd', title: '新建一个临时会话', onClick: () => store.newSession() },
          qa('open_browser', '打开浏览器', 'linkExternal', '动作信号写出口表（完整行为需壳能力）'),
          qa('view_folder', '查看文件夹', 'folderOpen', '动作信号写出口表（完整行为需壳能力）'),
          qa('view_changes', '查看变更', 'diff', '动作信号写出口表（完整行为需壳能力）'),
          qa('open_terminal', '打开终端', 'terminal', '动作信号写出口表（完整行为需壳能力）'),
        ],
        files: u.map((r) => ({ id: r.path, path: r.path, meta: `+${r.added}/-${r.removed}` })),
        tools: a.map((r, x) => ({ id: `side_t${x}`, name: r.name, summary: r.summary, status: r.status === 'error' ? 'failed' : r.status === 'running' ? 'running' : 'success' })),
        runningCount: a.filter((r) => r.status === 'running').length,
        failedCount: a.filter((r) => r.status === 'error').length,
        empty: { title: d ? d.title : '暂无内容', detail: d ? `计划状态：${d.status}` : '工具调用与文件变更出现在这里' },
      })
    },
  })
}
function sidePanelNode(ctx) {
  const def = base('wb.side-panel', '右侧栏', 'panel', '当前会话的工具调用卡、文件变更列表与计划/验证状态汇总。')
  def.help = '数据流：SESSION（当前会话）+ STREAM（消息流）→ SUMMARY。快捷动作经 publishChatAction 语义写出口表；配置只走 widgets，不当端口（§11 P4）。右侧栏归右栏（§4.6）。'
  def.layout = { zone: 'right' }
  def.widgets = { title: { type: 'text', default: '右侧栏' } }
  def.inputs = { SESSION: { type: 'JSON', label: '当前会话', required: true }, STREAM: { type: 'DATA', label: '消息流', required: true } }
  def.outputs = { SUMMARY: { type: 'JSON', label: '汇总' } }
  def.defaults = { title: '右侧栏' }
  def.execute = (e) => {
    const s = e?.SESSION
    const a = Array.isArray(e?.STREAM) ? e.STREAM : (Array.isArray(s?.messages) ? s.messages : [])
    const u = a.flatMap((r) => r.toolCalls || [])
    const d = a.flatMap((r) => r.fileChanges || [])
    const l = a.map((r) => r.plan).filter(Boolean).pop() || null
    return { SUMMARY: { sessionName: s?.name || '', messageCount: a.length, toolCalls: u, fileChanges: d, plan: l, verified: u.some((r) => r.status === 'done') } }
  }
  def.renderBoard = (e) => ctx.h(sidePanelComponent(ctx), e)
  return finish(def)
}
class WorkBuddyStore {
  sessions = []; activeSessionId = ''; listeners = new Set()
  snapshot() { return { sessions: [...this.sessions], activeSessionId: this.activeSessionId } }
  newSession(s) {
    const n = { id: this._id('wb_session'), name: s || '新对话', messages: [], updatedAt: Date.now() }
    return this.sessions.push(n), this.activeSessionId = n.id, this.emit(), n
  }
  selectSession(s) { if (this.sessions.some((n) => n.id === s)) { this.activeSessionId = s; this.emit() } }
  removeSession(s) {
    const n = this.sessions.length
    this.sessions = this.sessions.filter((t) => t.id !== s)
    if (this.sessions.length !== n) { if (this.activeSessionId === s) this.activeSessionId = this.sessions[0]?.id || ''; this.emit() }
  }
  active() { return this.sessions.find((n) => n.id === this.activeSessionId) || this.newSession() }
  lastUserMessage() { const s = this.active(); for (let n = s.messages.length - 1; n >= 0; n -= 1) if (s.messages[n].role === 'user') return s.messages[n].content; return '' }
  hasMessage(s) { return this.active().messages.some((n) => n.content === s) }
  addMessage(s, n = 'user') {
    const t = this.active(), e = { id: this._id('wb_msg'), role: n, content: s, at: Date.now() }
    return t.messages.push(e), t.updatedAt = e.at, n === 'user' && t.messages.length === 1 && (t.name = s.slice(0, 24)), this.emit(), e
  }
  recordToolCall(s, n = '', t = 'done') { const e = this.active().messages[this.active().messages.length - 1]; if (e) { e.toolCalls = [...e.toolCalls || [], { name: s, status: t, summary: n }]; this.emit() } }
  recordFileChange(s, n = 0, t = 0) { const e = this.active().messages[this.active().messages.length - 1]; if (e) { e.fileChanges = [...e.fileChanges || [], { path: s, added: n, removed: t }]; this.emit() } }
  subscribe(s) { return this.listeners.add(s), () => { this.listeners.delete(s) } }
  emit() { const s = this.snapshot(); for (const n of this.listeners) n(s) }
  _id(o) { WorkBuddyStore._seq = (WorkBuddyStore._seq || 0) + 1; return `${o}_${Date.now().toString(36)}_${WorkBuddyStore._seq}` }
}
export function register(o) {
  const c = new WorkBuddyStore()
  const ctx = {
    h: o.h, defineComponent: o.defineComponent, controls: o.controls, panels: o.panels || {}, store: c,
    timeLabel: (n) => new Date(n).toTimeString().slice(0, 5),
    publishOutputs: o.publishOutputs, publishActionKey: o.publishActionKey,
  }
  const defs = [conversationListNode(ctx, c), inputBoxNode(ctx, c), conversationContentNode(ctx), sidePanelNode(ctx)]
  for (const def of defs) o.registerNode(def)
  o.log.info(`workbuddy-workflow: 已注册 ${defs.length} 个节点（四板块）`)
}
