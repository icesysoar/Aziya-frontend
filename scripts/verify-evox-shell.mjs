// verify-evox-shell.mjs — REQ-04/05 壳侧富控件与四区布局门禁（r23/r24，纯加法）
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { h } from 'vue'
import { createRichControls, renderEvoxShell } from '../src/core-evox-shell.ts'
import { confirmState, askForm, settlePrompt } from '../src/core-app-confirm.ts'

const src = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8')
let pass = 0
const ok = async (name, fn) => { await fn(); pass++; console.log(`PASS | ${name}`) }

/** 极简 VNode 遍历：收集 props / tag / children，不依赖 Vue DOM 挂载 */
function walk(v, fn) {
  if (v == null || typeof v !== 'object') return
  if (Array.isArray(v)) { for (const x of v) walk(x, fn); return }
  fn(v)
  const ch = v.children
  if (ch != null) walk(ch, fn)
  if (v.props && Array.isArray(v.props.children)) walk(v.props.children, fn)
}
function collect(v) {
  const nodes = []
  walk(v, (n) => nodes.push(n))
  return nodes
}
const byProp = (nodes, key, val) => nodes.find((n) => n.props && n.props[key] === val)

const controls = createRichControls({
  h,
  button: (o) => h('button', o, o.label),
  menu: (o) => h('div', { class: 'an-menu-pop', 'data-open': o.open ? 'true' : 'false', onClose: o.onClose }, o.children),
})

await ok('splitButton：主按钮 + 更多下拉 + 菜单项回调，显隐与关闭语义归壳', () => {
  let toggled = 0, selected = '', closed = 0
  const items = [
    { id: 'same_kind', label: '允许同类型命令' },
    { id: 'full_access', label: '完全访问' },
  ]
  const tree = controls.splitButton({
    primary: { label: '允许一次', onClick: () => {} },
    items,
    open: true,
    moreHint: '更多允许选项',
    onToggle: () => { toggled++ },
    onSelect: (id) => { selected = id },
    onClose: () => { closed++ },
  })
  const nodes = collect(tree)
  assert.equal(byProp(nodes, 'data-shell-control', 'split-button')?.props['data-open'], 'true')
  assert.equal(byProp(nodes, 'data-action', 'approval-more')?.props.title, '更多允许选项')
  assert.equal(byProp(nodes, 'data-item-id', 'same_kind')?.props['data-shell-control'], 'split-button-item')
  assert.equal(byProp(nodes, 'data-item-id', 'full_access')?.props['data-shell-control'], 'split-button-item')
  byProp(nodes, 'data-action', 'approval-more').props.onClick()
  byProp(nodes, 'data-item-id', 'same_kind').props.onClick()
  assert.equal(toggled, 1)
  assert.equal(selected, 'same_kind')
  assert.equal(closed, 2)
})

await ok('railTabs：单选状态与 onChange', () => {
  let picked = ''
  const tree = controls.railTabs({
    items: [{ id: 'files', label: '文件' }, { id: 'progress', label: '进度' }],
    value: 'files',
    onChange: (id) => { picked = id },
  })
  const nodes = collect(tree)
  assert.equal(byProp(nodes, 'data-shell-control', 'rail-tabs')?.props['data-selection-mode'], 'single')
  assert.equal(byProp(nodes, 'data-item-id', 'files')?.props['aria-selected'], 'true')
  assert.equal(byProp(nodes, 'data-item-id', 'progress')?.props['aria-selected'], 'false')
  byProp(nodes, 'data-item-id', 'progress').props.onClick()
  assert.equal(picked, 'progress')
})

await ok('collapsible：展开态与 onToggle', () => {
  let n = 0
  const tree = controls.collapsible({ title: '详情', open: false, onToggle: () => { n++ }, children: h('div', null, 'BODY') })
  const nodes = collect(tree)
  assert.equal(byProp(nodes, 'data-shell-control', 'collapsible')?.props['data-open'], 'false')
  assert.equal(nodes.some((x) => x.props && 'aria-expanded' in x.props), true)
  assert.equal(collect(tree).some((x) => x.children === 'BODY'), false)
  byProp(nodes, 'data-shell-control', 'collapsible').children[0].props.onClick()
  assert.equal(n, 1)
})

await ok('evoxShell：四区齐备、宽度 token 与收起/展开回调', () => {
  const toggled = []
  const tree = renderEvoxShell({
    sidebar: h('div', null, 'SIDEBAR'), chat: h('div', null, 'CHAT'),
    composer: h('div', null, 'COMPOSER'), files: h('div', null, 'FILES'),
    layout: { sidebarWidth: 300, filesWidth: 360, split: 'dual' },
    onTogglePane: (p) => toggled.push(p),
  })
  const nodes = collect(tree)
  const root = byProp(nodes, 'data-shell-control', 'evox-shell')
  assert.equal(root.props.style['--azb-evox-sidebar-w'], '300px')
  assert.equal(root.props.style['--azb-evox-files-w'], '360px')
  for (const pane of ['sidebar', 'chat', 'composer', 'files']) {
    assert(nodes.some((x) => x.props && x.props['data-pane'] === pane), `missing pane ${pane}`)
  }
  const btns = nodes.filter((x) => x.props && x.props['data-action'] === 'toggle-sidebar')
  btns[0].props.onClick()
  assert.deepEqual(toggled, ['sidebar'])
})

await ok('evoxShell：拖放附件交给壳，未接回调如实拒绝', () => {
  const dropped = []
  const rejected = []
  const fake = { files: [{ name: 'a.txt', size: 12, path: 'C:/tmp/a.txt' }] }
  const mk = (o) => collect(renderEvoxShell({
    sidebar: null, chat: null, composer: null, files: null, ...o,
  })).find((x) => x.props && String(x.props.class || '').includes('azb__evox-shell__center'))
  const ev = { dataTransfer: fake, preventDefault() {} }
  mk({ onDropFiles: (files) => dropped.push(files) }).props.onDrop(ev)
  mk({ onDropRejected: (r) => rejected.push(r) }).props.onDrop(ev)
  assert.deepEqual(dropped, [[{ path: 'C:/tmp/a.txt', name: 'a.txt', size: 12 }]])
  assert.deepEqual(rejected, ['当前会话不接受拖放附件'])
})

await ok('evoxShell：分栏缩放经壳回调、宽度受夹逼', () => {
  const patches = []
  const prevWin = globalThis.window
  const handlers = {}
  globalThis.window = {
    addEventListener: (k, fn) => { handlers[k] = fn },
    removeEventListener: (k) => { delete handlers[k] },
  }
  try {
    const tree = renderEvoxShell({
      sidebar: null, chat: null, composer: null, files: null,
      layout: { sidebarWidth: 260, filesWidth: 320 },
      onLayoutChange: (p) => patches.push(p),
    })
    const splitter = collect(tree).find((x) => x.props && x.props['data-pane'] === 'files' && x.props.role === 'separator')
    const target = { closest: () => ({ getBoundingClientRect: () => ({ left: 0, right: 1200 }) }) }
    splitter.props.onMousedown({ currentTarget: target, preventDefault() {} })
    assert.equal(typeof handlers.mousemove, 'function')
    handlers.mousemove({ clientX: 900 })
    handlers.mouseup()
    assert.deepEqual(patches, [{ filesWidth: 300 }])
    assert.equal(handlers.mousemove, undefined)
  } finally {
    globalThis.window = prevWin
  }
})

await ok('dialog.form：壳统一表单状态与必填校验', async () => {
  const p = askForm({
    title: '新建议会',
    fields: [{ name: 'topic', label: '议题', required: true }, { name: 'mode', label: '模式', type: 'select', options: ['快', '深'], value: '深' }],
  })
  assert.equal(confirmState.open, true)
  assert.equal(confirmState.kind, 'form')
  assert.deepEqual(confirmState.formValues, { topic: '', mode: '深' })
  settlePrompt(null)
  assert.equal(await p, null)
  assert.equal(confirmState.open, false)
})

await ok('ctx 接线：splitButton/railTabs/collapsible/dialog.form/panels.evoxShell 已暴露', () => {
  const rt = src('../src/shell-package-runtime.ts')
  for (const k of ['splitButton(opts)', 'railTabs(opts)', 'collapsible(opts)', 'form(opts)', 'evoxShell: renderEvoxShell']) {
    assert(rt.includes(k), `missing ${k}`)
  }
  const main = src('../src/sys-main.ts')
  assert(main.includes("import './core-evox-shell.css'"))
})

await ok('样式只用设计 token，无硬编码色值', () => {
  const css = src('../src/core-evox-shell.css')
  assert.equal(/#(?:[0-9a-fA-F]{3,8})\b|rgba?\(/.test(css), false)
  assert(css.includes('var(--an-background)'))
  assert(css.includes('var(--an-border)'))
})

console.log(`EVOX-SHELL: PASS (${pass})`)
