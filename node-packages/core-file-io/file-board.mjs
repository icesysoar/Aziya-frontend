// core.file.read / core.file.write 的节点正面：路径/格式控件走 shell 控件工厂（R13），
// 状态徽标与错误框只读 outputs（板不自行重算）；样式只消费 var(--an-*) token（DS-01/DS-02）。

const PANEL = {
  display: 'flex', flexDirection: 'column', gap: 'var(--an-space-2)', padding: 'var(--an-space-25) var(--an-space-3)',
  font: 'var(--an-font-body)', color: 'var(--an-card-foreground)',
}
const HEAD = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--an-space-2)',
  font: 'var(--an-font-body)', fontWeight: 600,
}
const BADGE = {
  font: 'var(--an-font-micro)', color: 'var(--an-muted-foreground)',
  border: 'var(--an-control-border-width) solid var(--an-border)', borderRadius: 'var(--an-radius-pill)', padding: 'var(--an-space-0) var(--an-space-2)',
  whiteSpace: 'nowrap',
}
const ROW = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--an-space-25)', minHeight: 'var(--an-widget-h)' }
const LABEL = { font: 'var(--an-font-caption)', color: 'var(--an-muted-foreground)', whiteSpace: 'nowrap' }
const NOTE = { font: 'var(--an-font-caption)', color: 'var(--an-muted-foreground)', lineHeight: '1.5' }
const ERROR_BOX = {
  padding: 'var(--an-space-2) var(--an-space-25)', borderRadius: 'var(--an-radius-md)',
  border: 'var(--an-control-border-width) solid var(--an-border)', background: 'var(--an-bg-soft)',
  font: 'var(--an-font-caption)', color: 'var(--an-danger-fg)',
  whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: '1.5',
}

const READ_FORMAT_OPTIONS = [
  { label: 'WQ 因子行（qb）', value: 'qb' },
  { label: '纯文本原文', value: 'text' },
]
const WRITE_FORMAT_OPTIONS = [
  { label: '类型化数据 → JSON', value: 'json' },
  { label: '类型化数据 → CSV', value: 'csv' },
  { label: '文本原文', value: 'text' },
]

export function createFileBoard(ctx, kind) {
  const { h, defineComponent, controls } = ctx
  const isRead = kind === 'read'
  return defineComponent({
    name: isRead ? 'CoreFileReadBoard' : 'CoreFileWriteBoard',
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
      run() {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('alpha-run-graph'))
        }
      },
      summary(out) {
        if (out.ERROR) return '上次运行报错'
        if (isRead) {
          if (out.PATH) return `已读 ${out.PATH}`
          return '待运行'
        }
        if (out.OUT && out.OUT.path) return `已写 ${out.OUT.bytes} 字节`
        return '待运行'
      },
      detail(out) {
        if (isRead) {
          if (out.DATA && out.DATA.schemaRef) return `${out.DATA.schemaRef} 类型化数据（${String(out.TEXT || '').length} 字符原文）`
          if (out.TEXT) return `原文 ${String(out.TEXT).length} 字符（未做类型适配）`
          return '填写文件路径并选择格式后点「运行读文件」。'
        }
        return '上游接「读文件」的 DATA 或 TEXT，选择输出格式后点「运行写出」。'
      },
    },
    render() {
      const out = this.outputs || {}
      const errorText = out.ERROR ? String(out.ERROR) : ''
      const wv = this.wv()
      const pathValue = wv.path === undefined ? '' : String(wv.path)
      const formatValue = String(wv.format || (isRead ? 'qb' : 'json'))
      const badge = this.summary(out)
      const head = h('div', { style: HEAD }, [
        h('span', null, isRead ? '读文件' : '写结果'),
        h('span', { style: BADGE, [isRead ? 'data-file-read-summary' : 'data-file-write-summary']: '' }, badge),
      ])
      const body = errorText
        ? h('div', { style: ERROR_BOX, [isRead ? 'data-file-read-error' : 'data-file-write-error']: '' }, `错误：${errorText}`)
        : h('div', { style: NOTE, [isRead ? 'data-file-read-note' : 'data-file-write-note']: '' }, this.detail(out))
      const controlsBox = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--an-space-15)' } }, [
        h('div', { style: ROW }, [
          h('span', { style: LABEL }, '文件路径'),
          controls.text({
            value: pathValue,
            placeholder: isRead ? '例如 C:\\data\\alpha.json' : '例如 C:\\data\\out.json',
            onInput: (v) => this.set('path', String(v)),
            style: 'flex: 1; min-width: 0;',
          }),
        ]),
        h('div', { style: ROW }, [
          h('span', { style: LABEL }, isRead ? '内容格式' : '写出格式'),
          controls.select({
            value: formatValue,
            options: isRead ? READ_FORMAT_OPTIONS : WRITE_FORMAT_OPTIONS,
            onChange: (v) => this.set('format', String(v)),
            style: 'flex: 1; min-width: 0;',
          }),
        ]),
        controls.button({
          label: this.isRunning ? '运行中…' : (isRead ? '运行读文件' : '运行写出'),
          variant: 'primary',
          size: 'sm',
          disabled: !!this.isRunning,
          onClick: () => this.run(),
        }),
      ])
      return h('div', { style: PANEL, [isRead ? 'data-file-read-board' : 'data-file-write-board']: '' }, [head, body, controlsBox])
    },
  })
}
