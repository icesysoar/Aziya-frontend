// core.data.table 的节点正面：顶栏徽标 + Schema 驱动真表格 + 空态/错误可读 + 原始数据框与运行钮。
// 全部控件走 ctx.controls 壳工厂（R13），样式只消费 var(--an-*) 壳 token（DS-01/DS-02）。
// 数据真相源 = 运行输出 outputs.VIEW / outputs.ERROR（板不自行重算，与执行口径同一份）。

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
  border: '0.0625rem solid var(--an-border)', borderRadius: 'var(--an-radius-pill)', padding: '0.0625rem var(--an-space-2)',
  whiteSpace: 'nowrap',
}
const ROW = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--an-space-25)', minHeight: '1.75rem' }
const LABEL = { font: 'var(--an-font-caption)', color: 'var(--an-muted-foreground)', whiteSpace: 'nowrap' }
const NOTE = { font: 'var(--an-font-caption)', color: 'var(--an-muted-foreground)', lineHeight: '1.5' }
const ERROR_BOX = {
  padding: 'var(--an-space-2) var(--an-space-25)', borderRadius: 'var(--an-radius-md)',
  border: '0.0625rem solid var(--an-border)', background: 'var(--an-bg-soft)',
  font: 'var(--an-font-caption)', color: 'var(--an-danger-fg)',
  whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: '1.5',
}
const SCROLL = {
  maxWidth: '100%', overflow: 'auto', borderRadius: 'var(--an-radius-md)',
  border: '0.0625rem solid var(--an-border)', background: 'var(--an-bg-soft)',
}
const TABLE = { borderCollapse: 'collapse', width: 'max-content', font: 'var(--an-font-caption)', color: 'var(--an-card-foreground)' }
const TH = {
  textAlign: 'left', verticalAlign: 'top', padding: 'var(--an-space-15) var(--an-space-25)',
  borderBottom: '0.0625rem solid var(--an-border)', whiteSpace: 'nowrap',
}
const TH_NAME = { display: 'block', fontWeight: 600 }
const TH_TYPE = { display: 'block', font: 'var(--an-font-micro)', color: 'var(--an-muted-foreground)', fontWeight: 400 }
const TD = {
  padding: 'var(--an-space-15) var(--an-space-25)', borderBottom: '0.0625rem solid var(--an-border)',
  whiteSpace: 'nowrap', maxWidth: '17.5rem', overflow: 'hidden', textOverflow: 'ellipsis',
}
const EMPTY_CELL = {
  padding: 'var(--an-space-25)', font: 'var(--an-font-caption)', color: 'var(--an-muted-foreground)', textAlign: 'center',
}
const CODE_BOX = 'font-family: var(--font-family-mono, monospace); width: 100%; min-height: 4rem;'

export function createTableBoard(ctx) {
  const { h, defineComponent, controls } = ctx
  return defineComponent({
    name: 'CoreDataTableBoard',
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
      view() {
        const out = this.outputs || {}
        return out.VIEW && Array.isArray(out.VIEW.columns) ? out.VIEW : null
      },
      errorText() {
        const out = this.outputs || {}
        return out.ERROR ? String(out.ERROR) : ''
      },
      cellText(value) {
        if (value === undefined) return ''
        if (value === null) return 'null'
        if (typeof value === 'string') return value
        if (typeof value === 'number' || typeof value === 'boolean') return String(value)
        try {
          const text = JSON.stringify(value)
          return text === undefined ? '' : text
        } catch {
          return String(value)
        }
      },
      run() {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('alpha-run-graph'))
        }
      },
    },
    render() {
      const view = this.view()
      const errorText = this.errorText()
      const columns = view ? view.columns : []
      const rows = view ? (view.rows || []) : []
      const summary = errorText
        ? '上次运行报错'
        : (view ? `${view.schemaRef || '数据'} · ${columns.length} 列 · ${rows.length} 行` : '待运行')

      const head = h('div', { style: HEAD }, [
        h('span', null, '表格预览'),
        h('span', { style: BADGE, 'data-table-summary': '' }, summary),
      ])

      let body
      if (errorText) {
        body = h('div', { style: ERROR_BOX, 'data-table-error': '' }, `错误：${errorText}`)
      } else if (view) {
        const headerRow = h('tr', null, columns.map((col) => h('th', { style: TH, 'data-col': String(col.name) }, [
          h('span', { style: TH_NAME }, String(col.name)),
          h('span', { style: TH_TYPE }, String(col.type)),
        ])))
        const dataRows = rows.length > 0
          ? rows.map((row, ri) => h('tr', { 'data-row': String(ri) }, columns.map((col) => h('td', { style: TD, 'data-cell': String(col.name) }, this.cellText(row[col.name])))))
          : [h('tr', null, [h('td', { style: EMPTY_CELL, colspan: String(columns.length || 1), 'data-table-empty': '' }, '0 行（没有数据）')])]
        body = h('div', { style: SCROLL }, [
          h('table', { style: TABLE, 'data-table': '' }, [
            h('thead', null, [headerRow]),
            h('tbody', null, dataRows),
          ]),
        ])
      } else {
        body = h('div', { style: NOTE, 'data-table-pending': '' }, '尚未运行：在下方贴一条 WQ 因子记录（JSON），再点「运行表格」。')
      }

      const format = String(this.wv().format || 'qb')
      const raw = this.wv().raw === undefined ? '' : String(this.wv().raw)
      const source = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--an-space-15)' } }, [
        h('div', { style: ROW }, [
          h('span', { style: LABEL }, '数据格式'),
          controls.select({
            value: format,
            options: [{ label: 'WQ 因子行（qb）', value: 'qb' }],
            onChange: (v) => this.set('format', String(v)),
            style: 'flex: 1; min-width: 0;',
          }),
        ]),
        h('div', { style: LABEL }, '原始数据（一行 WQ 因子 JSON）'),
        controls.textarea({
          value: raw,
          rows: 4,
          placeholder: '{"alpha_id":"0mJQk3x7","expression":"...","sharpe":1.87,...}',
          style: CODE_BOX,
          onInput: (v) => this.set('raw', String(v)),
        }),
        controls.button({
          label: this.isRunning ? '运行中…' : '运行表格',
          variant: 'primary',
          size: 'sm',
          disabled: !!this.isRunning,
          onClick: () => this.run(),
        }),
      ])

      return h('div', { style: PANEL, 'data-table-board': 'core.data.table' }, [head, body, source])
    },
  })
}
