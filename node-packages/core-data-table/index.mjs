// core.data.table：表格预览节点 —— 把一条 WQ 因子行经 qb 适配器翻成 wq.alpha 类型化载体，
// 再按 Schema 建成表格视图（列名/列类型/行数来自外壳统一数据底座，经执行上下文 ctx.tdm 取用）。
import { runDataTable } from './table-model.mjs'
import { createTableBoard } from './table-board.mjs'

const FORMAT_OPTIONS = [{ label: 'WQ 因子行（qb）', value: 'qb' }]

export const DATA_TABLE_DEF = {
  type: 'core.data.table',
  title: '表格预览',
  category: '原子',
  description: '把一条 WQ 因子行按 wq.alpha Schema 建成表格：列与类型逐列来自 Schema，空数据出 0 行',
  widgets: {
    format: { type: 'select', default: 'qb', options: FORMAT_OPTIONS, label: '数据格式' },
    raw: { type: 'text', default: '', label: '原始数据' },
  },
  defaults: { format: 'qb', raw: '' },
  inputs: {
    INPUT: { type: 'STRING', label: '上游数据', required: false },
    DATA: { type: 'wq.alpha', label: '类型化数据', required: false },
  },
  outputs: {
    OUT: { type: 'wq.alpha', label: '类型化数据' },
    VIEW: { type: 'JSON', label: '表格视图' },
    ERROR: { type: 'STRING', label: '错误' },
  },
  appearance: {
    default: { shape: 'squared', label: '表格预览' },
    presets: {
      fifth: { shape: 'squared', label: '表格预览 · fifth' },
      workbuddy: { shape: 'pointy', label: '表格预览 · workbuddy' },
      deepseek: { shape: 'circle', label: '表格预览 · deepseek' },
      trae: { shape: 'tabbed_left', label: '表格预览 · trae' },
      evox: { shape: 'diamond', label: '表格预览 · evox' },
    },
  },
  execute: (inputs = {}, widgets = {}, ctx = {}) => runDataTable(inputs, widgets, ctx),
}

export function register(ctx) {
  const board = ctx.h && ctx.defineComponent && ctx.controls ? createTableBoard(ctx) : null
  ctx.registerNode({
    ...DATA_TABLE_DEF,
    ...(board ? { renderBoard: (props) => ctx.h(board, props) } : {}),
  })
  if (typeof ctx.registerModuleSpec === 'function') {
    ctx.registerModuleSpec({
      id: 'core.data.table',
      kind: 'function',
      title: '表格预览',
      executorType: 'core.data.table',
      inputs: [
        { name: 'INPUT', type: 'STRING', required: false },
        { name: 'DATA', type: 'wq.alpha', required: false },
      ],
      outputs: [
        { name: 'OUT', type: 'wq.alpha' },
        { name: 'VIEW', type: 'JSON' },
        { name: 'ERROR', type: 'STRING' },
      ],
      defaults: { format: 'qb', raw: '' },
    })
  }
  ctx.log?.info?.('core-data-table: 已登记 core.data.table（表格预览）')
}
