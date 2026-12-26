// verify-native-capabilities.mjs — REQ-06 原生通知与全局快捷键门禁（纯加法）
import assert from 'node:assert/strict'
import fs from 'node:fs'
import * as sc from '../src/core-package-shortcuts.ts'

const src = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8')
let pass = 0
const ok = (name, fn) => { fn(); pass++; console.log(`PASS | ${name}`) }

ok('主进程 notify:show 与 preload notify 通道已交付', () => {
  const main = src('../src/sys-electron-main.ts')
  const pre = src('../src/sys-preload.ts')
  assert(main.includes("ipcMain.handle('notify:show'"))
  assert(main.includes('new Notification('))
  assert(pre.includes("notify: (p?:"))
})

ok('ctx.notify / ctx.shortcuts.register 已在前端 ctx 暴露', () => {
  const rt = src('../src/shell-package-runtime.ts')
  assert(rt.includes('notify('))
  assert(rt.includes('shortcuts: {'))
  assert(rt.includes('register('))
})

ok('快捷键组合解析：Mod 匹配 Ctrl 或 Cmd（不混绑）', () => {
  assert.equal(sc.matchCombo('Mod+Shift+K', { key: 'k', ctrlKey: true, shiftKey: true }), true)
  assert.equal(sc.matchCombo('Mod+Shift+K', { key: 'K', metaKey: true, shiftKey: true }), true)
  assert.equal(sc.matchCombo('Mod+Shift+K', { key: 'k', shiftKey: true }), false)
  assert.equal(sc.matchCombo('Mod+Shift+K', { key: 'j', ctrlKey: true, shiftKey: true }), false)
})

ok('快捷键注册表：派发与退订', () => {
  const reg = sc.createShortcutRegistry()
  let hits = 0
  const un = reg.register('Mod+Shift+K', () => { hits++ })
  assert.equal(reg.dispatch({ key: 'k', ctrlKey: true, shiftKey: true, preventDefault() {} }), true)
  assert.equal(hits, 1)
  assert.equal(reg.dispatch({ key: 'k', metaKey: true, shiftKey: true, preventDefault() {} }), true)
  assert.equal(hits, 2)
  un()
  assert.equal(reg.dispatch({ key: 'k', ctrlKey: true, shiftKey: true, preventDefault() {} }), false)
  assert.equal(hits, 2)
})

console.log(`NATIVE-CAPABILITIES: PASS (${pass})`)
