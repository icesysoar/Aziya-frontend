// 4 个规范节点的应用态 Board：只调壳工作台面板（taskList / agentChat / context）与数据回调；样式、配色、令牌归壳
import { H6_SESSION_LIST_APPEARANCE, H6_CONVERSATION_APPEARANCE, H6_COMPOSER_APPEARANCE, H6_CONTEXT_APPEARANCE } from './subgraphs.mjs'
import { PRESET_IDS, presetStyleOf } from './preset-styles.mjs'
import { mixOf, resolveBoardStyle } from './parts.mjs'

export const BOARD_TYPES = {
  sessionList: 'canonical::session-list::1',
  conversation: 'canonical::conversation::1',
  composer: 'canonical::composer::1',
  context: 'canonical::context::1',
}

const APPEARANCE = {
  [BOARD_TYPES.sessionList]: H6_SESSION_LIST_APPEARANCE,
  [BOARD_TYPES.conversation]: H6_CONVERSATION_APPEARANCE,
  [BOARD_TYPES.composer]: H6_COMPOSER_APPEARANCE,
  [BOARD_TYPES.context]: H6_CONTEXT_APPEARANCE,
}

export function boardPresetOf(node) {
  const id = node && node.data && node.data.h6PresetId
  return PRESET_IDS.includes(id) ? id : 'fifth'
}

function specLabel(type, presetId) {
  const ap = APPEARANCE[type]
  return (ap && ap.presets && ap.presets[presetId] && ap.presets[presetId].label) || (ap && ap.default && ap.default.label) || type
}

function boardTitle(type, presetId, widgetValues) {
  const t = widgetValues && widgetValues.title
  return typeof t === 'string' && t.trim() ? t : specLabel(type, presetId)
}

function clock(at) {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** 包内最小会话存储：会话列表 / 对话 / 输入栏 / 上下文四块板共享同一份数据源与当前选择（不写盘） */
export function createBoardStore() {
  let seq = 0
  const state = { sessions: [], activeId: '', auto: '', agent: '', model: '', files: [], activities: [], listeners: new Set() }
  const nextId = (prefix) => `${prefix}_${++seq}`
  const snapshot = () => ({
    sessions: state.sessions.map((s) => ({ id: s.id, name: s.name, messages: s.messages.slice(), updatedAt: s.updatedAt })),
    activeId: state.activeId,
    auto: state.auto,
    agent: state.agent,
    model: state.model,
    files: state.files.slice(),
    activities: state.activities.slice(),
  })
  const emit = () => {
    const snap = snapshot()
    for (const fn of [...state.listeners]) fn(snap)
  }
  const active = () => state.sessions.find((s) => s.id === state.activeId) || null
  const newSession = (name) => {
    const n = { id: nextId('h6_session'), name: name || '新会话', messages: [], updatedAt: Date.now() }
    state.sessions.push(n)
    state.activeId = n.id
    state.files = []
    state.activities = []
    emit()
    return n
  }
  const store = {
    snapshot,
    active,
    subscribe(fn) {
      state.listeners.add(fn)
      return () => state.listeners.delete(fn)
    },
    newSession,
    select(id) {
      if (state.sessions.some((s) => s.id === id)) {
        state.activeId = id
        state.files = []
        state.activities = []
        emit()
      }
    },
    remove(id) {
      state.sessions = state.sessions.filter((s) => s.id !== id)
      if (state.activeId === id) state.activeId = state.sessions[0] ? state.sessions[0].id : ''
      emit()
    },
    setChoice(kind, id, label) {
      if (!['auto', 'agent', 'model'].includes(kind)) return ''
      state[kind] = String(label || id || '')
      emit()
      return state[kind]
    },
    addFile(name) {
      const body = String(name || '').trim()
      if (!body) return null
      const f = { id: nextId('h6_file'), name: body, path: body }
      state.files.push(f)
      emit()
      return f
    },
    addActivity(name) {
      const body = String(name || '').trim()
      if (!body) return null
      const a = { id: nextId('h6_act'), name: body, status: 'ready' }
      state.activities.push(a)
      emit()
      return a
    },
    removeFile(id) {
      state.files = state.files.filter((f) => f.id !== id)
      emit()
    },
    addMessage(text) {
      const body = String(text || '').trim()
      if (!body) return null
      const target = active() || newSession()
      const msg = { id: nextId('h6_msg'), role: 'user', content: body, at: Date.now(), model: state.model, agent: state.agent, auto: state.auto }
      target.messages.push(msg)
      target.updatedAt = msg.at
      if (target.name === '新会话' && target.messages.length === 1) target.name = body.slice(0, 24)
      emit()
      return msg
    },
  }
  return store
}

export function createH6Boards(ctx) {
  const { defineComponent, panels } = ctx
  const store = createBoardStore()
  const baseProps = ['block', 'value', 'node', 'outputs', 'inputs', 'widgetValues', 'isRunning', 'onNodeEvent', 'onStop']

  function publish(node, payload) {
    const id = (node && node.block && node.block.nodeId) || (node && node.node && node.node.id) || ''
    try {
      if (id && typeof ctx.publishOutputs === 'function') ctx.publishOutputs(String(id), payload)
    } catch { /* 出口表只读；发布失败不拦板渲染 */ }
  }

  function base(extra) {
    return {
      props: baseProps,
      data() {
        return { snap: store.snapshot(), draft: '', query: '' }
      },
      mounted() {
        this._off = store.subscribe((s) => { this.snap = s })
      },
      beforeUnmount() {
        if (this._off) this._off()
      },
      methods: {
        preset() {
          return boardPresetOf(this.node)
        },
        skin() {
          return resolveBoardStyle(this.preset(), mixOf(this.node, this.widgetValues))
        },
        titleOf(type) {
          return boardTitle(type, this.preset(), this.widgetValues || {})
        },
        choiceOf(kind, items, fallback) {
          const snap = store.snapshot()
          const out = { label: snap[kind] || fallback || '' }
          if (Array.isArray(items) && items.length) {
            out.menu = items.map((it) => ({
              id: it.id, label: it.label, description: it.description, group: it.group,
              provider: it.provider, context: it.context, variant: it.variant,
              active: snap[kind] === it.label,
            }))
            out.onMenuSelect = (id) => {
              const hit = items.find((x) => x.id === id)
              if (!hit || hit.variant === 'manage') return
              const label = store.setChoice(kind, hit.id, hit.label)
              publish(this, { OUT: { choice: kind, value: label } })
            }
          }
          return out
        },
        composerOf(style) {
          const c = style.composer
          const node = this
          return {
            value: this.draft,
            placeholder: c.placeholder,
            footer: c.footer,
            onInput: (v) => { this.draft = String(v ?? '') },
            send: {
              label: c.sendLabel,
              onSend: () => {
                const msg = store.addMessage(node.draft)
                if (!msg) return
                publish(node, { OUT: { role: 'user', content: msg.content, model: msg.model, agent: msg.agent, auto: msg.auto } })
                node.draft = ''
              },
            },
            menu: (c.tools || []).map((t) => ({ id: t.id, label: t.label })),
            onMenuSelect: (id) => {
              const hit = (c.tools || []).find((t) => t.id === id)
              if (!hit) return
              const act = store.addActivity(hit.label)
              publish(node, { OUT: { action: hit.id, label: hit.label, file: act } })
            },
            autoApprove: c.approvalLabel ? this.choiceOf('auto', c.autoMenu, c.approvalLabel) : undefined,
            agent: c.agentLabel ? this.choiceOf('agent', c.agentMenu, c.agentLabel) : undefined,
            model: c.modelLabel ? this.choiceOf('model', c.modelMenu, c.modelLabel) : undefined,
            microphone: c.microphone,
          }
        },
      },
      ...extra,
    }
  }

  const sessionList = defineComponent(base({
    name: 'H6BoardSessionList',
    render() {
      const style = this.skin()
      const s = style.sessionList
      const query = String(this.query ?? '').trim().toLowerCase()
      const current = this.widgetValues && this.widgetValues.search
      const rows = this.snap.sessions
        .map((x) => ({
          id: x.id,
          title: x.name,
          preview: x.messages.length ? String(x.messages[x.messages.length - 1].content).slice(0, 48) : '',
          active: x.id === this.snap.activeId,
          running: false,
          onSelect: () => {
            store.select(x.id)
            publish(this, { OUT: store.active() })
          },
        }))
        .filter((x) => !query || String(x.title).toLowerCase().includes(query))
      const nav = (s.nav || []).map((n) => ({
        ...n,
        onClick: () => {
          const act = store.addActivity(n.label)
          publish(this, { OUT: { nav: n.id, label: n.label, file: act } })
        },
      }))
      const footer = (s.footer || []).map((n) => ({
        ...n,
        onClick: () => { publish(this, { OUT: { footer: n.id, label: n.label } }) },
      }))
      return panels.taskList({
        skin: style.skin,
        parts: s.parts,
        brand: s.parts.brand,
        badge: s.badge,
        nav,
        footer,
        barLabel: s.parts.barLabel,
        title: this.titleOf(BOARD_TYPES.sessionList),
        view: 'tasks',
        onSelectView: () => {},
        newLabel: s.newLabel,
        onNew: () => {
          const created = store.newSession()
          publish(this, { OUT: created })
        },
        search: {
          value: this.query || (typeof current === 'string' ? current : ''),
          placeholder: s.searchPlaceholder,
          shortcut: s.searchShortcut,
          onInput: (v) => { this.query = String(v ?? '') },
        },
        projects: rows.length ? [{ key: 'h6-sessions', name: s.projectName, sessions: rows }] : [],
        emptyText: s.emptyText,
      })
    },
  }))

  const conversation = defineComponent(base({
    name: 'H6BoardConversation',
    render() {
      const style = this.skin()
      const active = this.snap.sessions.find((x) => x.id === this.snap.activeId)
      const messages = (active ? active.messages : []).map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        time: clock(m.at),
      }))
      return panels.agentChat({
        skin: style.skin,
        parts: style.conversation.parts,
        brand: style.conversation.parts.brand,
        tabs: style.conversation.tabs,
        activeTab: style.conversation.activeTab,
        title: this.titleOf(BOARD_TYPES.conversation),
        badge: style.badge,
        emptyText: style.conversation.emptyText,
        welcome: style.conversation.welcome,
        ideShortcuts: style.conversation.ideShortcuts,
        onSuggestion: (_id, title) => {
          const msg = store.addMessage(String(title || ''))
          if (msg) publish(this, { OUT: { role: 'user', content: msg.content, model: msg.model, agent: msg.agent, auto: msg.auto } })
        },
        messages,
      })
    },
  }))

  const composer = defineComponent(base({
    name: 'H6BoardComposer',
    render() {
      const style = this.skin()
      return panels.agentChat({
        skin: style.skin,
        parts: style.composer.parts,
        brand: style.composer.parts.brand,
        title: this.titleOf(BOARD_TYPES.composer),
        badge: style.badge,
        emptyText: style.composer.placeholder,
        messages: [],
        composer: this.composerOf(style),
      })
    },
  }))

  const context = defineComponent(base({
    name: 'H6BoardContext',
    render() {
      const style = this.skin()
      const s = style.context
      const active = this.snap.sessions.find((x) => x.id === this.snap.activeId)
      const quickActions = s.quickActions.map((a) => ({
        id: a.id,
        label: a.label,
        icon: a.icon,
        shortcut: a.shortcut,
        title: a.label,
        onClick: () => {
          if (a.id === 'new_chat' || a.id === 'new_task') {
            const created = store.newSession()
            publish(this, { OUT: created })
            return
          }
          const isFile = /folder|file|changes|terminal/i.test(`${a.id} ${a.label}`)
          const item = isFile ? store.addFile(`${a.label} · 已加载`) : store.addActivity(a.label)
          publish(this, { OUT: { action: a.id, label: a.label, item } })
        },
      }))
      const files = this.snap.files.map((f) => ({ id: f.id, rel: f.name, path: f.path, onRemove: () => store.removeFile(f.id) }))
      const tools = this.snap.activities.map((a) => ({ id: a.id, name: a.name, status: a.status }))
      const progress = s.progress
        ? { ...s.progress, label: `已完成 ${tools.length}/${tools.length}` }
        : undefined
      return panels.context({
        skin: style.skin,
        parts: s.parts,
        brand: s.parts.brand,
        tabs: s.tabs,
        activeTab: s.activeTab,
        title: this.titleOf(BOARD_TYPES.context),
        count: active ? active.messages.length : 0,
        toolCount: tools.length,
        progress,
        quickActions,
        files,
        tools,
        empty: s.empty,
      })
    },
  }))

  return { sessionList, conversation, composer, context }
}
