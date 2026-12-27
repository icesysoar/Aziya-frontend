// verify-evox-shell-migration.mjs — REQ-05 三节点整体迁入壳四区布局门禁（r25）
// 红灯条件：移走 src/ui-EvoxShellPanel.ts；绿灯：三节点经同一 NodePagePanel 落入壳四区，
// 包内四区样式删除后布局仍由壳 CSS 承担。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { computed, createSSRApp, h, provide } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { NODE_INDEX_KEY } from '../src/node-index.ts'
import { EVOX_SHELL_PANEL_COMPONENT, EvoxShellPanel } from '../src/ui-EvoxShellPanel.ts'

const src = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8')
let pass = 0
const ok = async (name, fn) => { await fn(); pass++; console.log(`PASS | ${name}`) }

const nodes = [
  { id: 'n_sidebar', type: 'evox.sidebar', data: { title: '会话导航' } },
  { id: 'n_chat', type: 'evox.chat', data: { title: '会话主区' } },
  { id: 'n_files', type: 'evox.files', data: { title: '文件面板' } },
]
const params = {
  params: {
    nodeIds: { sidebar: 'n_sidebar', chat: 'n_chat', files: 'n_files' },
    layout: { sidebarWidth: 286, filesWidth: 338 },
  },
}

await ok('r25 壳面板组件已在 dockview 注册表登记', () => {
  assert.equal(EVOX_SHELL_PANEL_COMPONENT, 'evox-shell-panel')
  const dock = src('../src/AppDockLayout.vue')
  assert(dock.includes('EVOX_SHELL_PANEL_COMPONENT') && dock.includes('EvoxShellPanel'))
  assert(/\[EVOX_SHELL_PANEL_COMPONENT\]:\s*EvoxShellPanel/.test(dock))
})

await ok('三节点经同一 NodePagePanel 落入壳四个窗格（sidebar/chat/files），输入区由 chat 自带', async () => {
  const app = createSSRApp({
    setup() {
      provide(NODE_INDEX_KEY, computed(() => new Map(nodes.map((n) => [n.id, n]))))
      return () => h(EvoxShellPanel, { params })
    },
  })
  const html = await renderToString(app)
  const panes = ['sidebar', 'chat', 'files']
  for (const p of panes) assert(html.includes(`data-pane="${p}"`), `缺少窗格 ${p}`)
  assert.equal(html.includes('data-pane="composer"'), false, 'chat 自带输入区，壳不重复画 composer 槽')
  for (const n of nodes) assert(html.includes(`data-node-id="${n.id}"`) || html.includes(n.data.title), `缺少节点 ${n.id}`)
  assert(html.includes('data-shell-migration="evox-shell-panel"'))
  assert(html.includes('data-shell-control="evox-shell"'))
  assert(html.includes('--azb-evox-sidebar-w:286px') && html.includes('--azb-evox-files-w:338px'))
  // 没有包内自绘四区类名
  for (const cls of ['evox-root-shell', 'evox-shell-sidebar', 'evox-center-frame', 'evox-right-frame']) {
    assert.equal(html.includes(cls), false, `壳面板不得含包内四区类 ${cls}`)
  }
})

await ok('壳收起/展开、缩放、拖放回调齐全，拖放只交路径清单派发 evox:drop-files', () => {
  const srcText = src('../src/ui-EvoxShellPanel.ts')
  assert(srcText.includes('NODE_INDEX_KEY') && srcText.includes('NodePagePanel'))
  assert(srcText.includes('renderEvoxShell'))
  assert(srcText.includes('onTogglePane') && srcText.includes('onLayoutChange'))
  assert(srcText.includes("new CustomEvent('evox:drop-files'"))
  assert(srcText.includes('detail: { sessionId: nodeIds.value.chat, files }'))
  // 窗格收起/缩放真逻辑在壳 core-evox-shell.ts
  const shell = src('../src/core-evox-shell.ts')
  assert(shell.includes("const startResize = (pane: 'sidebar' | 'files', ev: MouseEvent)"))
  assert(shell.includes("'data-action': 'toggle-sidebar'") && shell.includes("'data-action': 'toggle-files'"))
  assert(shell.includes('o.composer ? h('))
})

await ok('包内四区样式已删除，壳 CSS 承担窗格铺满与画布底色', () => {
  const pkgCss = src('../../EvoX/src/styles/evox.css')
  for (const cls of ['.evox-root-shell', '.evox-shell-sidebar', '.evox-center-frame', '.evox-right-frame']) {
    assert.equal(pkgCss.includes(cls), false, `包内仍有四区类 ${cls}`)
  }
  const shellCss = src('../src/core-evox-shell.css')
  assert(shellCss.includes(".azb__evox-shell__sidebar > *"))
  assert(shellCss.includes(".azb__evox-shell__chat > *"))
  assert(shellCss.includes('opacity: 0.03'))
  assert.equal(/#(?:[0-9a-fA-F]{3,8})\b|rgba?\(/.test(shellCss), false)
})

await ok('工作流预设指向壳四区面板，三节点与边保持原拓扑', () => {
  const wf = JSON.parse(src('../../EvoX/workflows/evox.json'))
  const panels = wf.appLayout.panels
  assert.equal(Object.keys(panels).length, 1)
  const p = panels['evox-shell:main']
  assert.equal(p.contentComponent, 'evox-shell-panel')
  assert.deepEqual(p.params.nodeIds, { sidebar: 'n_sidebar', chat: 'n_chat', files: 'n_files' })
  assert.deepEqual(wf.nodes.map((n) => n.id), ['n_sidebar', 'n_chat', 'n_files'])
  assert.equal(wf.edges.length, 4)
})

console.log(`EVOX-SHELL-MIGRATION: PASS (${pass})`)
