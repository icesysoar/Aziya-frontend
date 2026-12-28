// core.script.run：代码节点定义与界面（定义随包，执行归包内解释器，皮肤归壳）
import { evalScript } from './script-eval.mjs'
import { createScriptBoard } from './script-board.mjs'

export const SCRIPT_RUN_DEF = {
  type: 'core.script.run',
  title: '代码节点',
  category: '原子',
  description: '写一条 return 表达式并真解释执行；输出或报错在界面回显',
  widgets: { code: { type: 'text', default: 'return 1 + 2', label: '代码' } },
  defaults: { code: 'return 1 + 2' },
  inputs: { INPUT: { type: 'STRING', label: '输入', required: false } },
  outputs: { OUT: { type: 'STRING', label: '输出' }, ERROR: { type: 'STRING', label: '错误' } },
  appearance: {
    default: { shape: 'pointy', label: '代码节点' },
    presets: {
      fifth: { shape: 'pointy', label: '代码节点 · fifth' },
      workbuddy: { shape: 'squared', label: '代码节点 · workbuddy' },
      deepseek: { shape: 'circle', label: '代码节点 · deepseek' },
      trae: { shape: 'tabbed_left', label: '代码节点 · trae' },
      evox: { shape: 'diamond', label: '代码节点 · evox' },
    },
  },
  execute: (inputs = {}, widgets = {}, ctx = {}) => {
    const code = widgets.code ?? 'return 1 + 2'
    const incoming = inputs.INPUT !== undefined ? inputs.INPUT : (inputs.IN ?? inputs.VALUE)
    try {
      const value = evalScript(code, incoming)
      ctx?.log?.(`[core.script.run] ${String(code).trim()} → ${String(value)}`)
      return { OUT: value, ERROR: '' }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      ctx?.warn?.(`[core.script.run] ${message}`)
      return { OUT: undefined, ERROR: message }
    }
  },
}

export function register(ctx) {
  const board = ctx.h && ctx.defineComponent && ctx.controls ? createScriptBoard(ctx) : null
  ctx.registerNode({
    ...SCRIPT_RUN_DEF,
    ...(board ? { renderBoard: (props) => ctx.h(board, props) } : {}),
  })
  if (typeof ctx.registerModuleSpec === 'function') {
    ctx.registerModuleSpec({
      id: 'core.script.run',
      kind: 'function',
      title: '代码节点',
      executorType: 'core.script.run',
      inputs: [{ name: 'INPUT', type: 'STRING', required: false }],
      outputs: [{ name: 'OUT', type: 'STRING' }, { name: 'ERROR', type: 'STRING' }],
      defaults: { code: 'return 1 + 2' },
    })
  }
  ctx.log?.info?.('core-script-run: 已登记 core.script.run（代码节点）')
}
