// core.file.read / core.file.write：文件读写节点包 —— 读文件把 WQ 因子 JSON 经 qb 适配器读成 wq.alpha
// 类型化载体并记血缘（也读纯文本原文）；写结果把类型化数据/文本按 JSON/CSV/原文写回磁盘。
// 读写一律走壳受控开口 ctx.files（r36，须登记 files.read/files.write），包内不直碰 node:fs。
import { runFileRead, runFileWrite } from './file-io-model.mjs'
import { createFileBoard } from './file-board.mjs'

const READ_FORMAT_OPTIONS = [
  { label: 'WQ 因子行（qb）', value: 'qb' },
  { label: '纯文本原文', value: 'text' },
]
const WRITE_FORMAT_OPTIONS = [
  { label: '类型化数据 → JSON', value: 'json' },
  { label: '类型化数据 → CSV', value: 'csv' },
  { label: '文本原文', value: 'text' },
]

const APPEARANCE = {
  default: { shape: 'squared', label: '文件读写' },
  presets: {
    fifth: { shape: 'squared', label: '文件读写 · fifth' },
    workbuddy: { shape: 'pointy', label: '文件读写 · workbuddy' },
    deepseek: { shape: 'circle', label: '文件读写 · deepseek' },
    trae: { shape: 'tabbed_left', label: '文件读写 · trae' },
    evox: { shape: 'diamond', label: '文件读写 · evox' },
  },
}

export const FILE_READ_DEF = {
  type: 'core.file.read',
  title: '读文件',
  category: '原子',
  description: '读取本地文件：WQ 因子 JSON 经 qb 适配器读成 wq.alpha 类型化载体并记血缘，也支持纯文本原文',
  widgets: {
    path: { type: 'text', default: '', label: '文件路径' },
    format: { type: 'select', default: 'qb', options: READ_FORMAT_OPTIONS, label: '内容格式' },
  },
  defaults: { path: '', format: 'qb' },
  inputs: {},
  outputs: {
    DATA: { type: 'wq.alpha', label: '类型化数据' },
    TEXT: { type: 'STRING', label: '原文' },
    PATH: { type: 'STRING', label: '文件路径' },
    ERROR: { type: 'STRING', label: '错误' },
  },
  appearance: APPEARANCE,
  execute: (inputs = {}, widgets = {}, ctx = {}) => runFileRead(widgets, ctx),
}

export const FILE_WRITE_DEF = {
  type: 'core.file.write',
  title: '写结果',
  category: '原子',
  description: '把上游类型化数据（或文本原文）按 JSON / CSV / 原文写回磁盘文件',
  widgets: {
    path: { type: 'text', default: '', label: '目标文件路径' },
    format: { type: 'select', default: 'json', options: WRITE_FORMAT_OPTIONS, label: '写出格式' },
  },
  defaults: { path: '', format: 'json' },
  inputs: {
    DATA: { type: 'JSON', label: '结构化数据', required: false },
    TEXT: { type: 'STRING', label: '文本原文', required: false },
  },
  outputs: {
    OUT: { type: 'JSON', label: '写入结果' },
    ERROR: { type: 'STRING', label: '错误' },
  },
  appearance: APPEARANCE,
  execute: (inputs = {}, widgets = {}, ctx = {}) => runFileWrite(inputs, widgets, ctx),
}

export function register(ctx) {
  const canBoard = ctx.h && ctx.defineComponent && ctx.controls
  const readBoard = canBoard ? createFileBoard(ctx, 'read') : null
  const writeBoard = canBoard ? createFileBoard(ctx, 'write') : null
  ctx.registerNode({
    ...FILE_READ_DEF,
    ...(readBoard ? { renderBoard: (props) => ctx.h(readBoard, props) } : {}),
  })
  ctx.registerNode({
    ...FILE_WRITE_DEF,
    ...(writeBoard ? { renderBoard: (props) => ctx.h(writeBoard, props) } : {}),
  })
  if (typeof ctx.registerModuleSpec === 'function') {
    ctx.registerModuleSpec({
      id: 'core.file.read',
      kind: 'function',
      title: '读文件',
      executorType: 'core.file.read',
      inputs: [],
      outputs: [
        { name: 'DATA', type: 'wq.alpha' },
        { name: 'TEXT', type: 'STRING' },
        { name: 'PATH', type: 'STRING' },
        { name: 'ERROR', type: 'STRING' },
      ],
      defaults: { path: '', format: 'qb' },
    })
    ctx.registerModuleSpec({
      id: 'core.file.write',
      kind: 'function',
      title: '写结果',
      executorType: 'core.file.write',
      inputs: [
        { name: 'DATA', type: 'JSON', required: false },
        { name: 'TEXT', type: 'STRING', required: false },
      ],
      outputs: [
        { name: 'OUT', type: 'JSON' },
        { name: 'ERROR', type: 'STRING' },
      ],
      defaults: { path: '', format: 'json' },
    })
  }
  ctx.log?.info?.('core-file-io: 已登记 core.file.read（读文件）与 core.file.write（写结果）')
}
