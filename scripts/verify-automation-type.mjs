// verify-automation-type.mjs — G41-07 shell_ui_type 契约 / 分派 / 键入行为三条验收（exit 0 且 PASS 3）
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import esbuild from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const contract = await import(pathToFileURL(path.join(root, 'src/shell-automation-contract.ts')).href)
const runtimeSource = fs.readFileSync(path.join(root, 'src/shell-automation-runtime.ts'), 'utf8')

let pass = 0
const ok = (name, fn) => { fn(); pass++; console.log(`PASS | ${name}`) }

// ① 契约：shell_ui_type 存在，参数校验拒绝空 text、接受合法参数
ok('契约声明 shell_ui_type 且参数校验拒绝空 text / 接受合法参数', () => {
  const tool = contract.shellAutomationTool('shell_ui_type')
  assert(tool, 'SHELL_AUTOMATION_TOOLS 缺少 shell_ui_type')
  assert.equal(tool.inputSchema.type, 'object')
  assert.deepEqual(tool.inputSchema.required, ['text'])
  assert.equal(tool.inputSchema.properties.text.type, 'string')
  assert.equal(contract.isShellAutomationCommand('shell_ui_type'), true)
  const bad = [
    {},
    { text: '' },
    { text: '   ' },
    { text: 42 },
    { text: 'ok', selector: '' },
    { text: 'ok', selector: 5 },
    { text: 'ok', x: 10 },
    { text: 'ok', x: 'a', y: 1 },
    { text: 'ok', submit: 'yes' },
    { text: 'ok', clear: 1 },
  ]
  for (const args of bad) assert(contract.checkShellAutomationArgs('shell_ui_type', args).length > 0, `应拒绝：${JSON.stringify(args)}`)
  const good = [
    { text: 'hello' },
    { selector: '#q', text: 'hello', clear: true, submit: true },
    { x: 12, y: 34, text: 'hi' },
  ]
  for (const args of good) assert.deepEqual(contract.checkShellAutomationArgs('shell_ui_type', args), [], `应接受：${JSON.stringify(args)}`)
})

// ② runtime 分派包含 shell_ui_type（源码级 + 打包后 invoke 冒烟）
const bundleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-t10-type-'))
const bundlePath = path.join(bundleDir, 'runtime.mjs')
await esbuild.build({
  entryPoints: [path.join(root, 'src/shell-automation-runtime.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: bundlePath,
  logLevel: 'silent',
})
const runtime = await import(pathToFileURL(bundlePath).href)

try {
  await (async () => {
    const dispatchHit = /command === 'shell_ui_type'/.test(runtimeSource)
    const unknownRejected = await runtime.invokeShellAutomation('shell_ui_type', { text: '' }).then(
      () => false,
      (error) => /text 必须是非空字符串|未实现命令/.test(String(error && error.message)),
    )
    ok('runtime 分派包含 shell_ui_type 且经由统一参数校验', () => {
      assert(dispatchHit, 'runtime 未找到 shell_ui_type 分派分支')
      assert.equal(unknownRejected, true, 'shell_ui_type 未进入已注册命令路径')
    })

    // ③ 轻量 mock DOM：验证聚焦、原生赋值、事件派发、clear / submit 与错误回退
    const events = []
    const makeEl = (tag, extra = {}) => ({
      tagName: tag.toUpperCase(),
      value: '',
      textContent: '',
      type: 'text',
      isContentEditable: false,
      disabled: false,
      readOnly: false,
      _attrs: {},
      focused: false,
      getAttribute(name) { return this._attrs[name] ?? null },
      focus() { this.focused = true; document.activeElement = this },
      dispatchEvent(event) {
        events.push({ target: this, type: event.type, key: event.key, data: event.data })
        return !event.defaultPrevented
      },
      getBoundingClientRect() { return { x: 0, y: 0, width: 120, height: 24 } },
      closest() { return null },
      querySelector() { return null },
      ...extra,
    })
    globalThis.KeyboardEvent = class KeyboardEvent {
      constructor(type, init = {}) { this.type = type; Object.assign(this, init); this.defaultPrevented = false }
      preventDefault() { if (this.cancelable) this.defaultPrevented = true }
    }
    const input = makeEl('input')
    const editable = makeEl('div', { isContentEditable: true })
    const bySelector = new Map([['#title', input], ['.editor', editable]])
    let pointHit = null
    globalThis.document = {
      activeElement: null,
      querySelector(selector) { return bySelector.get(selector) ?? null },
      querySelectorAll() { return [] },
      elementFromPoint() { return pointHit },
    }
    const invokeType = (args) => runtime.invokeShellAutomation('shell_ui_type', args)

    // selector 定位 + clear 清空 + 设值并派发 input/change
    input.value = 'old'
    events.length = 0
    const r1 = await invokeType({ selector: '#title', text: 'hello', clear: true })
    assert.equal(r1.ok, true)
    assert.equal(r1.result.ok, true)
    assert.equal(r1.result.typed, 5)
    assert.equal(r1.result.submitted, false)
    assert.equal(input.value, 'hello')
    assert.equal(input.focused, true)
    assert.equal(document.activeElement, input)
    assert(events.some((e) => e.target === input && e.type === 'input' && e.data === 'hello'))
    assert(events.some((e) => e.target === input && e.type === 'change'))

    // 不 clear 时追加 + submit 派发 Enter keydown/keyup
    events.length = 0
    const r2 = await invokeType({ selector: '#title', text: ' world', submit: true })
    assert.equal(r2.result.typed, 6)
    assert.equal(r2.result.submitted, true)
    assert.equal(input.value, 'hello world')
    const keys = events.filter((e) => e.target === input && e.type.startsWith('key')).map((e) => `${e.type}:${e.key}`)
    assert(keys.includes('keydown:Enter') && keys.includes('keyup:Enter'))

    // 坐标定位命中元素
    input.value = ''
    pointHit = input
    const r3 = await invokeType({ x: 10, y: 10, text: 'point' })
    assert.equal(r3.result.typed, 5)
    assert.equal(input.value, 'point')

    // contenteditable 编辑区
    events.length = 0
    const r4 = await invokeType({ selector: '.editor', text: 'abc', clear: true })
    assert.equal(r4.result.ok, true)
    assert.equal(editable.textContent, 'abc')
    assert(events.some((e) => e.target === editable && e.type === 'input' && e.data === 'abc'))

    // 失败路径返回可读错误（拒绝 Promise，不崩溃进程）
    await assert.rejects(() => invokeType({ selector: '#missing', text: 'x' }), /未命中/)
    await assert.rejects(() => invokeType({ selector: '#title', text: '' }), /text 必须是非空字符串/)
    await assert.rejects(() => invokeType({ selector: '.editor', text: 'x', clear: false }).then(() => invokeType({ selector: '#title', text: 'x', x: 1 })), /x 与 y 必须同时给出/)

    ok('mock DOM 下键入设值 / clear / submit / 可读错误全部符合预期', () => {
      assert.equal(pass, 2, '前置两条应已通过')
      assert.equal(input.value, 'point')
    })
  })()
} finally {
  fs.rmSync(bundleDir, { recursive: true, force: true })
}

assert.equal(pass, 3, `预期 3 条 PASS，实际 ${pass}`)
console.log(`PASS ${pass}`)
