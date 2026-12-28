// core.script.run 的操作界面：等宽代码编辑区 + 运行按钮 + 上次执行输出/报错
// 代码唯一真相源 = block.widgetValues.code；执行器读同一份 widgets.code，界面不另存副本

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
  border: 'var(--an-control-border-width) solid var(--an-border)', borderRadius: 'var(--an-radius-pill)', padding: 'var(--an-space-0) var(--an-space-2)',
}
const NOTE = { font: 'var(--an-font-caption)', color: 'var(--an-muted-foreground)', lineHeight: '1.5' }
const CODE_STYLE = 'font-family: var(--font-family-mono, monospace); width: 100%; min-height: calc(var(--an-space-4) * 7.5);'

export function createScriptBoard(ctx) {
  const { defineComponent, h, controls } = ctx
  return defineComponent({
    name: 'CoreScriptRunBoard',
    props: ['block', 'value', 'node', 'outputs', 'inputs', 'widgetValues', 'isRunning', 'onNodeEvent', 'onStop'],
    methods: {
      code() {
        const bag = (this.block && this.block.widgetValues) || this.widgetValues || {}
        return bag.code === undefined ? 'return 1 + 2' : String(bag.code)
      },
      run() {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('alpha-run-graph'))
        }
      },
    },
    render() {
      const err = this.outputs && this.outputs.ERROR
      const hasOut = !!(this.outputs && this.outputs.OUT !== undefined && this.outputs.OUT !== null)
      const result = err ? `错误：${String(err)}` : (hasOut ? String(this.outputs.OUT) : '尚未运行')
      return h('div', { style: PANEL, 'data-script-board': 'core.script.run' }, [
        h('div', { style: HEAD }, [
          h('span', null, '代码节点'),
          h('span', { style: BADGE }, err ? '上次执行报错' : (hasOut ? '上次执行成功' : '待运行')),
        ]),
        h('div', { style: NOTE }, '写一条 return 表达式；可用 input / IN / value 与 len、upper、lower、String、Number、json。'),
        controls.textarea({
          value: this.code(),
          rows: 6,
          placeholder: 'return 1 + 2',
          style: CODE_STYLE,
          onInput: (v) => {
            const bag = (this.block && this.block.widgetValues) || this.widgetValues
            if (!bag) return
            bag.code = String(v)
            if (this.$forceUpdate) this.$forceUpdate()
          },
        }),
        controls.button({
          label: this.isRunning ? '运行中…' : '运行代码',
          variant: 'primary',
          size: 'sm',
          disabled: !!this.isRunning,
          onClick: () => this.run(),
        }),
        controls.output({
          title: '上次执行输出',
          lines: result,
          placeholder: '尚未运行',
        }),
      ])
    },
  })
}
