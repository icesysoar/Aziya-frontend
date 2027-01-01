// 4 个规范节点的应用态 Board：只调壳工作台面板（taskList / agentChat / context）与数据回调；样式、配色、令牌归壳
import { H6_SESSION_LIST_APPEARANCE, H6_CONVERSATION_APPEARANCE, H6_COMPOSER_APPEARANCE, H6_CONTEXT_APPEARANCE } from './subgraphs.mjs'
import { NEUTRAL_PRESET_ID, ELEMENT_STYLES, PRESET_LAYOUTS } from './preset-styles.mjs'
import { migrateBase } from './migrate-base.mjs'
import { mixOf, resolveBoardStyle } from './parts.mjs'
import { blockAppearanceOf, resolveElementAppearance, normalizeComposerLayout, compileAppearanceCss } from './block-appearance.mjs'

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

export function boardPresetOf() {
  // 五套预设已收敛为中性底子：存量 h6PresetId 只作兼容入口，选完即脱钩
  return NEUTRAL_PRESET_ID
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 零件偏移：预览与真实面板同吃这一份（位置 translate + 落格框体 width/height 都由面板呈现，舞台只落格点） */
function partOffsetsFor(nodeData) {
  return isRecord(nodeData) && Array.isArray(nodeData.controlParts) ? nodeData.controlParts : undefined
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

/** 板块外观：内联 CSS 变量串（名称:值; 拼接） */
function appearanceVarsCss(style) {
  const vars = style && style.style && style.style.vars
  if (!vars || typeof vars !== 'object') return ''
  let out = ''
  for (const key of Object.keys(vars)) {
    if (!/^--[a-z0-9-]+$/i.test(key)) continue
    const value = vars[key]
    if (typeof value !== 'string') continue
    out += `${key}:${value};`
  }
  return out
}

/** 板块外观：把 style.css 每条规则的选择器限定到 [data-h6-block-appearance="<作用域>"]；scopeId 缺省=block（现状） */
export function scopeBlockCss(css, block, scopeId) {
  const source = typeof css === 'string' ? css : ''
  if (!source.trim()) return ''
  const scopeKey = scopeId === undefined || scopeId === null ? block : scopeId
  const scope = `[data-h6-block-appearance="${scopeKey}"]`
  const rules = []
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g
  let match = ruleRe.exec(source)
  while (match) {
    const selectors = match[1].split(',').map((s) => s.trim()).filter(Boolean)
    const body = match[2].trim()
    if (selectors.length && body) {
      const scoped = []
      for (const sel of selectors) {
        if (sel.startsWith('@')) continue
        if (sel === ':root' || sel === ':host' || sel === 'body' || sel === 'html') scoped.push(scope)
        else if (sel.includes('&')) scoped.push(sel.replace(/&/g, scope))
        else scoped.push(`${scope} ${sel}`)
      }
      if (scoped.length) rules.push(`${scoped.join(', ')} { ${body} }`)
    }
    match = ruleRe.exec(source)
  }
  return rules.join('\n')
}

/** 板块外观根元素：统一类名/块标记/基础布局 + 变量 + 作用域 CSS 标签 */
function appearanceRoot(h, block, style, panel, scopeId) {
  // 全量可调：裸 CSS 沿用 scopeBlockCss，tokens/regions/elements 由 compileAppearanceCss 编译成作用域规则
  const explicitCss = scopeBlockCss(style && style.style && style.style.css, block, scopeId)
  const compiledCss = compileAppearanceCss(style && style.descriptor, block, scopeId)
  const scoped = [explicitCss, compiledCss].filter(Boolean).join('\n')
  const cssNode = scoped ? h('style', { 'data-h6-block-appearance-css': '' }, scoped) : null
  const varsCss = appearanceVarsCss(style)
  const rootStyle = 'height:100%;min-height:0;display:flex;flex-direction:column;' + varsCss
  const props = {
    class: 'h6-block-appearance',
    'data-h6-block-appearance': scopeId === undefined || scopeId === null ? block : scopeId,
    'style': rootStyle,
  }
  // 兼容既有断言：壳面板根上的 data-wb-* 结构属性同步到外观根，旧读法仍能读到
  if (panel && typeof panel === 'object' && panel.props && typeof panel.props === 'object') {
    for (const key of Object.keys(panel.props)) {
      if (key.startsWith('data-wb-') && panel.props[key] !== undefined) props[key] = panel.props[key]
    }
  }
  return h('div', props, cssNode ? [cssNode, panel] : [panel])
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
    /**
     * 只读输入口灌数（2027-01-01 DSH Houdini 化）：上游数据节点（如 dsh.sessions）经边递来真实会话行，
     * 按 id 合并进共享 store —— 本地新增的会话保留，同名不改；activeId 空时选中首个非空白行。
     * 行形状兼容 {id,name} 与 dsh 原始行 {sessionId,title,blank,updatedAt}。
     * 返回是否有变更（无变更不 emit —— 输入口对象身份每次渲染都新，必须靠它断开 NodeContent 更新环）。
     */
    importSessions(rows) {
      if (!Array.isArray(rows)) return false
      let changed = false
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue
        const id = String(row.id ?? row.sessionId ?? '').trim()
        if (!id) continue
        const name = String(row.name ?? row.title ?? '').trim() || '未命名会话'
        const updatedAt = Number(row.updatedAt ?? 0) || Date.now()
        const existing = state.sessions.find((s) => s.id === id)
        if (existing) {
          if (existing.name !== name) { existing.name = name; changed = true }
          if (updatedAt && existing.updatedAt !== updatedAt) { existing.updatedAt = updatedAt; changed = true }
        } else {
          state.sessions.push({ id, name, messages: [], updatedAt })
          changed = true
        }
      }
      if (!state.activeId && state.sessions.length) {
        const pick = rows.find((r) => r && r.blank !== true && String(r.id ?? r.sessionId ?? '').trim()) || rows[0]
        const pid = String(pick?.id ?? pick?.sessionId ?? '').trim()
        if (pid && state.sessions.some((s) => s.id === pid)) state.activeId = pid
        else state.activeId = state.sessions[0].id
        changed = true
      }
      if (changed) emit()
      return changed
    },
    /**
     * 只读输入口灌数：上游（如 dsh.chat 的 CHAT 投影）递来语义消息，整批替换当前选中会话的消息列表。
     * 消息形状兼容 {role,content,at} 与 dsh 投影 {role,text}；工具块退化为正文行。
     * 本地输入栏刚发出、尚未落进上游事件流的 user 消息保留在尾部，不被重灌抹掉。
     */
    importMessages(list) {
      if (!Array.isArray(list) || !list.length) return 0
      const target = active() || newSession()
      const mapped = []
      for (const m of list) {
        if (!m || typeof m !== 'object') continue
        const role = ['user', 'assistant', 'system'].includes(String(m.role)) ? String(m.role) : 'assistant'
        const content = String(m.content ?? m.text ?? '').trim() || (m.tool ? `[工具] ${String(m.tool.name || '')}` : '')
        if (!content) continue
        mapped.push({ id: nextId('h6_msg'), role, content, at: Number(m.at ?? 0) || Date.now() })
      }
      if (!mapped.length) return 0
      const fingerprint = (arr) => arr.map((m) => `${m.role}:${m.content}`).join('\u0001')
      const upstreamKeys = new Set(mapped.map((m) => `${m.role}:${m.content}`))
      const localPending = (target.messages || []).filter((m) => m && m.role === 'user' && !upstreamKeys.has(`${m.role}:${m.content}`))
      const merged = localPending.length ? mapped.concat(localPending) : mapped
      if (fingerprint(target.messages) === fingerprint(merged)) return mapped.length
      target.messages = merged
      target.updatedAt = Date.now()
      emit()
      return mapped.length
    },
    /**
     * Houdini 发送回路入口：输入栏板经边递来 SEND 消息，追加到当前选中会话。
     * 同内容紧邻去重（composer 自身已写共享 store 时不再重复追加），返回新增消息或 null。
     */
    appendSent(payload) {
      const content = String(payload?.content ?? '').trim()
      if (!content) return null
      const target = active() || newSession()
      const last = target.messages[target.messages.length - 1]
      if (last && last.role === 'user' && last.content === content) return null
      const msg = {
        id: nextId('h6_msg'),
        role: 'user',
        content,
        at: Date.now(),
        model: payload?.model ?? state.model,
        agent: payload?.agent ?? state.agent,
        auto: payload?.auto ?? state.auto,
      }
      target.messages.push(msg)
      target.updatedAt = msg.at
      emit()
      return msg
    },
  }
  return store
}

export function createH6Boards(ctx) {
  const { defineComponent, panels } = ctx
  const h = ctx.h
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
          // 迁移前置：旧描述符的 base / from / position 先在归一化前拍平，再交 blockAppearanceOf 白名单清洗
          const node = this.node
          const data = isRecord(node) && isRecord(node.data) ? node.data : null
          const dataWidgets = data && isRecord(data.widgetValues) ? data.widgetValues : null
          const widgets = isRecord(node) && isRecord(node.widgetValues) ? node.widgetValues : null
          const migratedNode = {
            data: {
              blockAppearance: data ? migrateBase(data.blockAppearance) : undefined,
              ...(dataWidgets ? { widgetValues: { ...dataWidgets, blockAppearance: migrateBase(dataWidgets.blockAppearance) } } : {}),
            },
            widgetValues: widgets ? { ...widgets, blockAppearance: migrateBase(widgets.blockAppearance) } : undefined,
          }
          // parts.mjs 的 PART_PRESETS 仍以 'fifth' 作中性零件表兼容键；presetStyleOf 对任意键均返回中性底子
          return resolveBoardStyle('fifth', mixOf(this.node, this.widgetValues), blockAppearanceOf(migratedNode))
        },
        titleOf(type) {
          return boardTitle(type, this.preset(), this.widgetValues || {})
        },
        choiceOf(kind, items, fallback) {
          const snap = store.snapshot()
          const out = { label: snap[kind] || fallback || '' }
          const list = Array.isArray(items) ? items.filter((it) => it && it.visible !== false) : []
          if (list.length) {
            out.menu = list.map((it) => {
              const entry = {
                id: it.id, label: it.label, description: it.description, group: it.group,
                provider: it.provider, context: it.context, variant: it.variant,
                active: snap[kind] === it.label,
              }
              if (it.disabled === true) entry.disabled = true
              return entry
            })
            out.onMenuSelect = (id) => {
              const hit = list.find((x) => x.id === id)
              if (!hit || hit.variant === 'manage') return
              const label = store.setChoice(kind, hit.id, hit.label)
              publish(this, { OUT: { choice: kind, value: label } })
            }
          }
          return out
        },
        composerOf(style, descriptor) {
          const c = style.composer
          const ap = descriptor && typeof descriptor === 'object' ? descriptor : null
          const text = (ap && ap.text && typeof ap.text === 'object') ? ap.text : {}
          const controls = (ap && ap.controls && typeof ap.controls === 'object') ? ap.controls : {}
          const menus = (ap && ap.menus && typeof ap.menus === 'object') ? ap.menus : {}
          const ctrlOf = (id) => (controls[id] && typeof controls[id] === 'object' ? controls[id] : {})
          const hiddenOf = (id) => ctrlOf(id).visible === false
          const labelOf = (id, ...candidates) => {
            const ch = ctrlOf(id)
            for (const value of [ch.label, ...candidates]) {
              if (typeof value === 'string') return value
            }
            return ''
          }
          const visibleOf = (list) => (Array.isArray(list) ? list.filter((it) => it && it.visible !== false) : [])
          const tools = visibleOf(Array.isArray(menus.tools) ? menus.tools : (c.tools || []))
          const autoMenu = visibleOf(Array.isArray(menus.autoMenu) ? menus.autoMenu : c.autoMenu)
          const agentMenu = visibleOf(Array.isArray(menus.agentMenu) ? menus.agentMenu : c.agentMenu)
          const modelMenu = visibleOf(Array.isArray(menus.modelMenu) ? menus.modelMenu : c.modelMenu)
          const plusHidden = hiddenOf('plus')
          const sendLabel = labelOf('send', text.sendLabel, c.sendLabel)
          const autoLabel = labelOf('autoApprove', text.approvalLabel, c.approvalLabel)
          const agentLabel = labelOf('agent', text.agentLabel, c.agentLabel)
          const modelLabel = labelOf('model', text.modelLabel, c.modelLabel)
          const node = this
          const decorate = (base, id) => {
            const ch = ctrlOf(id)
            if (typeof ch.label === 'string') base.label = ch.label
            if (typeof ch.icon === 'string') base.icon = ch.icon
            if (typeof ch.title === 'string') {
              if (id === 'autoApprove') base.menuTitle = ch.title
              else base.title = ch.title
            }
            return base
          }
          const out = {
            value: this.draft,
            placeholder: typeof text.placeholder === 'string' ? text.placeholder : c.placeholder,
            footer: hiddenOf('footer') ? '' : (typeof text.footer === 'string' ? text.footer : c.footer),
            onInput: (v) => { this.draft = String(v ?? '') },
            send: hiddenOf('send')
              ? { hidden: true }
              : {
                  label: sendLabel,
                  onSend: () => {
                    const msg = store.addMessage(node.draft)
                    if (!msg) return
                    publish(node, { OUT: { role: 'user', content: msg.content, model: msg.model, agent: msg.agent, auto: msg.auto, at: msg.at } })
                    node.draft = ''
                    // 发送回路业务侧触发（2027-01-01）：本地回显 + OUT 出口只是数据；
                    // 真正的发送（包写契约，如 dsh.input.send → harness）由下游消费节点在
                    // 重算时执行。与会话选中联动同一座桥：请求重算图，运行中壳自会拒绝重入。
                    if (typeof node.onNodeEvent === 'function') {
                      node.onNodeEvent({ kind: 'run-graph', nodeId: (node.node && node.node.id) || '', port: 'OUT' })
                    }
                  },
                },
            menu: plusHidden ? [] : tools.map((t) => {
              const item = { id: t.id, label: t.label }
              if (typeof t.icon === 'string') item.icon = t.icon
              if (typeof t.description === 'string') item.description = t.description
              if (t.disabled === true) item.disabled = true
              return item
            }),
          }
          if (!plusHidden) {
            out.onMenuSelect = (id) => {
              const hit = tools.find((t) => t.id === id)
              if (!hit) return
              const act = store.addActivity(hit.label)
              publish(node, { OUT: { action: hit.id, label: hit.label, file: act } })
            }
          }
          out.autoApprove = !hiddenOf('autoApprove') && autoLabel
            ? decorate(this.choiceOf('auto', autoMenu, autoLabel), 'autoApprove')
            : undefined
          out.agent = !hiddenOf('agent') && agentLabel
            ? decorate(this.choiceOf('agent', agentMenu, agentLabel), 'agent')
            : undefined
          out.model = !hiddenOf('model') && modelLabel
            ? decorate(this.choiceOf('model', modelMenu, modelLabel), 'model')
            : undefined
          const micCtrl = ctrlOf('microphone')
          let microphone = hiddenOf('microphone') ? undefined : c.microphone
          if (microphone && typeof microphone === 'object') {
            if (typeof micCtrl.icon === 'string' || typeof micCtrl.title === 'string' || typeof micCtrl.label === 'string') {
              const next = { ...microphone }
              if (typeof micCtrl.icon === 'string') next.icon = micCtrl.icon
              if (typeof micCtrl.title === 'string') next.title = micCtrl.title
              else if (typeof micCtrl.label === 'string') next.title = micCtrl.label
              microphone = next
            }
          }
          out.microphone = microphone
          if (ap && Array.isArray(ap.order)) out.order = ap.order.slice()
          // 固定槽位布局：描述符 layout.slots 优先；描述符 old order 走兼容路径；否则用节点预设默认布局
          const ownLayout = ap && ap.layout ? normalizeComposerLayout(ap.layout) : null
          if (ownLayout) {
            out.layout = ownLayout
          } else if (!(ap && Array.isArray(ap.order) && ap.order.length)) {
            const mix = mixOf(this.node, this.widgetValues)
            const mixedPreset = mix && typeof mix.composer === 'string' && PRESET_LAYOUTS[mix.composer] ? mix.composer : null
            const presetLayout = normalizeComposerLayout(PRESET_LAYOUTS[mixedPreset || 'fifth'])
            if (presetLayout) out.layout = presetLayout
          }
          out.elements = resolveElementAppearance(ap, ELEMENT_STYLES)
          // 控件编排布局：只认 dsh.* 旧控件；舞台区块摆放（canonical::*）不交给旧的输入栏控件编排路径
          const nodeData = isRecord(this.node) && isRecord(this.node.data) ? this.node.data : null
          const controlLayout = nodeData && Array.isArray(nodeData.controlLayout)
            ? nodeData.controlLayout.filter((c) => c && typeof c === 'object' && typeof c.typeId === 'string' && c.typeId.startsWith('dsh.'))
            : []
          if (controlLayout.length) {
            out.controlLayout = controlLayout
            out.onControlMenuSelect = (kind, label) => {
              if (kind !== 'auto' && kind !== 'model') return
              const next = store.setChoice(kind, label)
              publish(this, { OUT: { choice: kind, value: next } })
            }
          }
          // 预览舞台拆零件：让输入栏每个按钮/文字/输入框都带 data-az-el 标记，供舞台逐个挂拖拽手柄
          if (nodeData && nodeData.hsStageParts === true) out.previewParts = true
          // 零件偏移（舞台拖出来的位置与落格框体）：真实节点/应用态/预览同吃这一份；落格尺寸由面板 width/height 呈现，内容不缩放
          out.partOffsets = partOffsetsFor(nodeData)
          return out
        },
      },
      ...extra,
    }
  }

  const sessionList = defineComponent(base({
    name: 'H6BoardSessionList',
    /* 只读输入口：上游 dsh.sessions 经边递 SESSIONS 真实行，灌进共享 store（与本地交互同源）；有变更才回发 SESSIONS 供下游 start 用。
     * 指纹护栏：NodeContent 每次渲染都递新 inputs 对象（身份恒新），无指纹就等于每次渲染都灌一次 + 发布一次 → NodeContent 无限递归更新（2027-01-01 真机实测）。
     * deep:true：重载后先挂载后运行的时序下，inputs 对象会被原地变更（引用不变），引用 watch 永不再触发 → 板灌不进数（2027-01-01 真机实测二连）；指纹护栏兜住 deep 带来的额外触发，空转成本一行字符串拼接。 */
    watch: {
      inputs: {
        immediate: true,
        deep: true,
        handler(v) {
          const rows = v && Array.isArray(v.SESSIONS) ? v.SESSIONS : null
          if (!rows || !rows.length) return
          const fp = rows.map((r) => `${String(r?.id ?? r?.sessionId ?? '')}:${String(r?.updatedAt ?? '')}`).join('|')
          if (fp === this._lastSessFp) return
          this._lastSessFp = fp
          if (store.importSessions(rows)) publish(this, { SESSIONS: store.snapshot().sessions })
        },
      },
    },
    render() {
      const style = this.skin()
      const s = style.sessionList
      const ap = style.descriptor && typeof style.descriptor === 'object' ? style.descriptor : null
      const text = (ap && ap.text && typeof ap.text === 'object') ? ap.text : {}
      const items = (ap && ap.items && typeof ap.items === 'object') ? ap.items : {}
      const controls = (ap && ap.controls && typeof ap.controls === 'object') ? ap.controls : {}
      const ctrlOf = (id) => (controls[id] && typeof controls[id] === 'object' ? controls[id] : {})
      const pickText = (key, fallback) => (typeof text[key] === 'string' ? text[key] : fallback)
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
            // Houdini 选中联动（2027-01-01）：OUT 端口发布选中会话 id（STRING，与声明口一致），
            // 再请宿主重跑一次图，让下游 dsh.chat 以该 id 重新取数 → CHAT 回流主对话板。
            publish(this, { OUT: x.id })
            try {
              if (typeof this.onNodeEvent === 'function') {
                this.onNodeEvent({ kind: 'run-graph', nodeId: (this.node && this.node.id) || '', port: 'OUT', value: x.id })
              }
            } catch (err) { /* 宿主没接这条桥时仅停留在本地选中 */ }
          },
        }))
        .filter((x) => !query || String(x.title).toLowerCase().includes(query))
      const navSource = Array.isArray(items.nav) ? items.nav : (s.nav || [])
      const footerSource = Array.isArray(items.footer) ? items.footer : (s.footer || [])
      const nav = navSource.map((n) => ({
        ...n,
        onClick: () => {
          const act = store.addActivity(n.label)
          publish(this, { OUT: { nav: n.id, label: n.label, file: act } })
        },
      }))
      const footer = footerSource.map((n) => ({
        ...n,
        onClick: () => { publish(this, { OUT: { footer: n.id, label: n.label } }) },
      }))
      const searchHidden = ctrlOf('search').visible === false
      const newHidden = ctrlOf('new').visible === false
      const params = {
        skin: style.skin,
        parts: s.parts,
        brand: s.parts.brand,
        badge: s.badge,
        nav,
        footer,
        barLabel: pickText('barLabel', s.parts.barLabel),
        partOffsets: partOffsetsFor(isRecord(this.node) ? this.node.data : undefined),
        title: pickText('title', this.titleOf(BOARD_TYPES.sessionList)),
        view: 'tasks',
        onSelectView: () => {},
        newLabel: pickText('newLabel', s.newLabel),
        search: searchHidden
          ? undefined
          : {
              value: this.query || (typeof current === 'string' ? current : ''),
              placeholder: pickText('searchPlaceholder', s.searchPlaceholder),
              shortcut: pickText('searchShortcut', s.searchShortcut),
              onInput: (v) => { this.query = String(v ?? '') },
            },
        projects: rows.length ? [{ key: 'h6-sessions', name: pickText('projectName', s.projectName), sessions: rows }] : [],
        emptyText: pickText('emptyText', s.emptyText),
      }
      if (!newHidden) {
        params.onNew = () => {
          const created = store.newSession()
          publish(this, { OUT: created })
        }
      }
      return appearanceRoot(h, 'sessionList', style, panels.taskList(params))
    },
  }))

  const conversation = defineComponent(base({
    name: 'H6BoardConversation',
    /* 只读输入口：上游 dsh.chat 经边递 CHAT 投影消息整批写入当前选中会话；
     * 输入栏板经边递 SEND 用户消息追加到当前会话（Houdini 发送回路）；
     * 两路各自指纹护栏，deep 兜原地变更、指纹断 NodeContent 递归环。 */
    watch: {
      inputs: {
        immediate: true,
        deep: true,
        handler(v) {
          const msgs = v && Array.isArray(v.CHAT) ? v.CHAT : null
          if (msgs && msgs.length) {
            const last = msgs[msgs.length - 1] || {}
            const fp = `${msgs.length}:${String(last?.id ?? '')}:${String(last?.text ?? last?.content ?? '').slice(0, 64)}`
            if (fp !== this._lastChatFp) {
              this._lastChatFp = fp
              store.importMessages(msgs)
            }
          }
          const sent = v && v.SEND && typeof v.SEND === 'object' ? v.SEND : null
          if (sent) {
            const fp = `${String(sent.content ?? '')}:${String(sent.at ?? '')}`
            if (fp !== this._lastSendFp) {
              this._lastSendFp = fp
              store.appendSent(sent)
            }
          }
        },
      },
    },
    render() {
      const style = this.skin()
      const conv = style.conversation
      const ap = style.descriptor && typeof style.descriptor === 'object' ? style.descriptor : null
      const text = (ap && ap.text && typeof ap.text === 'object') ? ap.text : {}
      const items = (ap && ap.items && typeof ap.items === 'object') ? ap.items : {}
      const active = this.snap.sessions.find((x) => x.id === this.snap.activeId)
      const messages = (active ? active.messages : []).map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        time: clock(m.at),
      }))
      let welcome = conv.welcome
      if (welcome && typeof welcome === 'object') {
        const next = { ...welcome }
        if (typeof text.title === 'string') next.title = text.title
        if (Array.isArray(items.suggestions)) {
          next.suggestions = items.suggestions.map((x) => ({
            id: x.id || x.title || x.label || '',
            title: x.title || x.label || '',
            detail: x.detail || x.description || '',
          }))
        }
        welcome = next
      }
      const ideShortcuts = Array.isArray(items.ideShortcuts)
        ? items.ideShortcuts.map((x) => ({
            label: x.label || x.title || '',
            shortcut: x.shortcut,
            description: x.description || x.detail,
          }))
        : conv.ideShortcuts
      return appearanceRoot(h, 'conversation', style, panels.agentChat({
        skin: style.skin,
        parts: conv.parts,
        brand: conv.parts.brand,
        tabs: conv.tabs,
        activeTab: conv.activeTab,
        title: typeof text.title === 'string' ? text.title : this.titleOf(BOARD_TYPES.conversation),
        badge: style.badge,
        partOffsets: partOffsetsFor(isRecord(this.node) ? this.node.data : undefined),
        emptyText: typeof text.emptyText === 'string' ? text.emptyText : conv.emptyText,
        welcome,
        ideShortcuts,
        onSuggestion: (_id, title) => {
          const msg = store.addMessage(String(title || ''))
          if (msg) publish(this, { OUT: { role: 'user', content: msg.content, model: msg.model, agent: msg.agent, auto: msg.auto, at: msg.at } })
        },
        messages,
      }))
    },
  }))

  const composer = defineComponent(base({
    name: 'H6BoardComposer',
    render() {
      const style = this.skin()
      return appearanceRoot(h, 'composer', style, panels.agentChat({
        skin: style.skin,
        parts: style.composer.parts,
        brand: style.composer.parts.brand,
        title: this.titleOf(BOARD_TYPES.composer),
        badge: style.badge,
        emptyText: style.composer.placeholder,
        messages: [],
        composer: this.composerOf(style, style.descriptor || null),
      }))
    },
  }))

  const context = defineComponent(base({
    name: 'H6BoardContext',
    render() {
      const style = this.skin()
      const s = style.context
      const ap = style.descriptor && typeof style.descriptor === 'object' ? style.descriptor : null
      const text = (ap && ap.text && typeof ap.text === 'object') ? ap.text : {}
      const items = (ap && ap.items && typeof ap.items === 'object') ? ap.items : {}
      const controls = (ap && ap.controls && typeof ap.controls === 'object') ? ap.controls : {}
      const ctrlOf = (id) => (controls[id] && typeof controls[id] === 'object' ? controls[id] : {})
      const filesHidden = ctrlOf('files').visible === false
      const toolsHidden = ctrlOf('tools').visible === false
      const active = this.snap.sessions.find((x) => x.id === this.snap.activeId)
      const quickSource = Array.isArray(items.quickActions) ? items.quickActions : (s.quickActions || [])
      const quickActions = quickSource.map((a) => ({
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
      const files = filesHidden
        ? []
        : this.snap.files.map((f) => ({ id: f.id, rel: f.name, path: f.path, onRemove: () => store.removeFile(f.id) }))
      const tools = toolsHidden
        ? []
        : this.snap.activities.map((a) => ({ id: a.id, name: a.name, status: a.status }))
      const tabs = Array.isArray(items.tabs)
        ? items.tabs.map((t) => ({ id: t.id, label: t.label || t.title || t.id, icon: t.icon }))
        : s.tabs
      const activeTab = tabs && tabs.length
        ? (tabs.some((t) => t.id === s.activeTab) ? s.activeTab : tabs[0].id)
        : s.activeTab
      const empty = { ...(s.empty && typeof s.empty === 'object' ? s.empty : {}) }
      if (typeof text.emptyTitle === 'string') empty.title = text.emptyTitle
      else if (typeof text.emptyText === 'string') empty.title = text.emptyText
      if (typeof text.emptyDetail === 'string') empty.detail = text.emptyDetail
      const progress = s.progress
        ? { ...s.progress, label: `已完成 ${tools.length}/${tools.length}` }
        : undefined
      return appearanceRoot(h, 'context', style, panels.context({
        skin: style.skin,
        parts: s.parts,
        brand: s.parts.brand,
        partOffsets: partOffsetsFor(isRecord(this.node) ? this.node.data : undefined),
        tabs,
        activeTab,
        title: typeof text.title === 'string' ? text.title : this.titleOf(BOARD_TYPES.context),
        count: active ? active.messages.length : 0,
        toolCount: tools.length,
        progress,
        quickActions,
        files,
        tools,
        empty,
      }))
    },
  }))

  return { sessionList, conversation, composer, context }
}
