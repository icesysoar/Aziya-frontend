// 9 个 H6 内部原子的操作界面：一型一板，全部走 ctx.controls 壳控件工厂与 var(--an-*) 标准 token
// 参数读写同一份 block.widgetValues（NodeContent 写回网同步到 node.data.widgetValues）

const PANEL = {
  display: 'flex', flexDirection: 'column', gap: 'var(--an-space-2)', padding: 'var(--an-space-25) var(--an-space-3)',
  font: 'var(--an-font-body)', color: 'var(--an-card-foreground)',
}
const HEAD = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
  font: 'var(--an-font-body)', fontWeight: 600,
}
const BADGE = {
  font: 'var(--an-font-micro)', color: 'var(--an-muted-foreground)',
  border: 'var(--an-control-border-width) solid var(--an-border)', borderRadius: 'var(--an-radius-pill)', padding: '0.0625rem var(--an-space-2)',
}
const ROW = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--an-space-25)',
  minHeight: 'var(--an-widget-h)',
}
const LABEL = { font: 'var(--an-font-caption)', color: 'var(--an-muted-foreground)', whiteSpace: 'nowrap' }
const BOX = {
  padding: 'var(--an-space-2) var(--an-space-25)', borderRadius: 'var(--an-radius-md)',
  border: 'var(--an-control-border-width) solid var(--an-border)', background: 'var(--an-bg-soft)',
  font: 'var(--an-font-caption)', fontFamily: 'var(--font-family-mono, monospace)',
  whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: '10rem', overflow: 'auto',
}
const NOTE = { font: 'var(--an-font-caption)', color: 'var(--an-muted-foreground)', lineHeight: '1.5' }

const textOf = (v) => {
  if (v === undefined) return '(无)'
  if (typeof v === 'string') return v
  try { return JSON.stringify(v) } catch { return String(v) }
}

export function createH6AtomBoards(ctx) {
  const { h, defineComponent, controls } = ctx
  const base = (extra) => ({
    props: ['block', 'value', 'node', 'outputs', 'inputs', 'widgetValues', 'isRunning', 'onNodeEvent', 'onStop'],
    data() {
      return { localTick: 0 }
    },
    methods: {
      wv() {
        return (this.block && this.block.widgetValues) || this.widgetValues || {}
      },
      set(key, val) {
        const bag = (this.block && this.block.widgetValues) || this.widgetValues
        if (!bag) return
        bag[key] = val
        this.localTick++
        if (this.$forceUpdate) this.$forceUpdate()
      },
      out(key = 'OUT') {
        return this.outputs && this.outputs[key]
      },
      hasOut(key = 'OUT') {
        return !!(this.outputs && this.outputs[key] !== undefined && this.outputs[key] !== null)
      },
      row(label, control) {
        return h('div', { style: ROW }, [h('span', { style: LABEL }, label), control])
      },
      head(title, badge) {
        return h('div', { style: HEAD }, [h('span', null, title), h('span', { style: BADGE }, badge)])
      },
      preview(label, value) {
        return h('div', null, [
          h('div', { style: LABEL }, label),
          h('pre', { style: BOX }, textOf(value)),
        ])
      },
      textField(key, placeholder, onValue) {
        return controls.text({
          value: this.wv()[key] ?? '',
          placeholder,
          onInput: (v) => this.set(key, onValue ? onValue(v) : String(v)),
          style: 'flex: 1; min-width: 0;',
        })
      },
      toggleField(key) {
        return controls.toggle({
          value: this.wv()[key] !== false,
          onChange: (v) => this.set(key, !!v),
        })
      },
    },
    ...extra,
  })

  return {
    // 1. 输入收集：值编辑 + 发送文案 + 输出去向
    'core.input.collect': defineComponent(base({
      name: 'H6AtomBoardInputCollect',
      render() {
        return h('div', { style: PANEL, 'data-atom-board': 'input.collect' }, [
          this.head('输入收集', '入口'),
          this.row('输入值', this.textField('value', '无上游入边时输出此值；有入边仍透传上游')),
          this.row('发送文案', this.textField('send_label', '可选，用于下游提示')),
          this.row('输出去向', h('span', { style: BADGE }, 'OUT → 下游 INPUT')),
          this.preview('最近输出 OUT', this.out('OUT')),
        ])
      },
    })),

    // 2. 分支闸：启用开关 + 运行时放行/短接状态
    'core.branch.gate': defineComponent(base({
      name: 'H6AtomBoardBranchGate',
      render() {
        const enabled = this.wv().enabled !== false
        const shorted = this.hasOut('OUT') === false
        const state = !enabled ? '开关关闭 · 短接' : (shorted ? '条件未满足 · 短接' : '放行')
        return h('div', { style: PANEL, 'data-atom-board': 'branch.gate' }, [
          this.head('分支闸', state),
          this.row('启用开关', this.toggleField('enabled')),
          this.row('运行时状态', h('span', { style: BADGE }, state)),
          this.preview('放行结果 OUT', this.out('OUT')),
        ])
      },
    })),

    // 3. 控件解析：标题/值/空态/模式/通道五格 + 选中来源
    'core.widget.resolve': defineComponent(base({
      name: 'H6AtomBoardWidgetResolve',
      render() {
        const wv = this.wv()
        const picked = String(wv.title ?? '') !== '' ? '标题' : (String(wv.value ?? '') !== '' ? '值' : '上游输入')
        return h('div', { style: PANEL, 'data-atom-board': 'widget.resolve' }, [
          this.head('控件解析', `来源：${picked}`),
          this.row('标题', this.textField('title', '优先解析项')),
          this.row('值', this.textField('value', '次优先解析项')),
          this.row('空态文案', this.textField('empty_text', '无值时显示')),
          this.row('渲染模式', this.textField('render_mode', 'text / mono')),
          this.row('通道', this.textField('channel', '可选通道名')),
          this.preview('最近输出 OUT', this.out('OUT')),
        ])
      },
    })),

    // 4. 对象合并：多路来源清单 + 合并预览
    'core.object.merge': defineComponent(base({
      name: 'H6AtomBoardObjectMerge',
      render() {
        const sources = Object.entries(this.inputs || {}).filter(([k]) => k !== 'widgetValues')
        return h('div', { style: PANEL, 'data-atom-board': 'object.merge' }, [
          this.head('对象合并', `${sources.length} 路来源`),
          h('div', { style: NOTE }, '多路输入按端口顺序合为同一对象；对象键覆盖，标量按 itemN 排列。'),
          ...sources.map(([k, v]) => this.row(`来源 ${k}`, h('span', { style: BADGE }, textOf(v)))),
          this.preview('合并预览 OUT', this.out('OUT')),
        ])
      },
    })),

    // 5. 输出发布：发布参数 + 最近发布值
    'core.output.publish': defineComponent(base({
      name: 'H6AtomBoardOutputPublish',
      render() {
        return h('div', { style: PANEL, 'data-atom-board': 'output.publish' }, [
          this.head('输出发布', '节点出口'),
          this.row('发布端口', h('span', { style: BADGE }, 'OUT')),
          this.row('输入来源', h('span', { style: BADGE }, this.hasOut('OUT') ? '已收到输入' : '等待上游')),
          this.preview('最近发布 OUT', this.out('OUT')),
        ])
      },
    })),

    // 6. JSON 序列化：格式参数 + 最近序列化结果
    'core.json.stringify': defineComponent(base({
      name: 'H6AtomBoardJsonStringify',
      render() {
        const wv = this.wv()
        const pretty = wv.pretty === true || wv.pretty === 'true'
        return h('div', { style: PANEL, 'data-atom-board': 'json.stringify' }, [
          this.head('JSON 序列化', pretty ? '缩进 2 格' : '紧凑'),
          this.row('缩进排版', this.toggleField('pretty')),
          this.row('字符串透传', h('span', { style: BADGE }, '原样输出')),
          this.preview('最近序列化 OUT', this.out('OUT')),
        ])
      },
    })),

    // 7. 日志追加：标签表单 + 最近输出
    'core.log.append': defineComponent(base({
      name: 'H6AtomBoardLogAppend',
      render() {
        return h('div', { style: PANEL, 'data-atom-board': 'log.append' }, [
          this.head('日志追加', '记录一条'),
          this.row('日志标签', this.textField('tag', '默认 atom')),
          h('div', { style: NOTE }, '运行时向执行日志追加带标签的记录，并把输入原样传出。'),
          this.preview('透传输出 OUT', this.out('OUT')),
        ])
      },
    })),

    // 8. 条件旁路：启用开关 + 载荷编辑 + 状态
    'core.bypass.shortCircuit': defineComponent(base({
      name: 'H6AtomBoardBypassShortCircuit',
      render() {
        const enabled = this.wv().enabled !== false
        const payload = this.wv().payload
        return h('div', { style: PANEL, 'data-atom-board': 'bypass.shortCircuit' }, [
          this.head('条件旁路', enabled ? '启用' : '外壳短路'),
          this.row('启用开关', this.toggleField('enabled')),
          this.row('自载载荷', this.textField('payload', '留空透传输入')),
          h('div', { style: NOTE }, payload ? '载荷非空时优先输出载荷；被外壳忽略时进线直连出线。' : '载荷为空时输出上游输入；被外壳忽略时进线直连出线。'),
          this.preview('最近输出 OUT', this.out('OUT')),
        ])
      },
    })),

    // 9. 存储写入：键表单 + 写入状态 + 最近输出
    'core.store.set': defineComponent(base({
      name: 'H6AtomBoardStoreSet',
      render() {
        const key = this.wv().key || 'default'
        return h('div', { style: PANEL, 'data-atom-board': 'store.set' }, [
          this.head('存储写入', `键：${key}`),
          this.row('存储键', this.textField('key', '默认 default')),
          h('div', { style: NOTE }, '经壳受控接口 ctx.storage 写入，不直接触碰磁盘。'),
          this.preview('写入回值 OUT', this.out('OUT')),
        ])
      },
    })),
  }
}
