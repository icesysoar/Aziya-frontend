// verify-req11-clipboard.mjs — REQ-11 节点包上下文原生剪贴板写入 + 原生另存文本文件（T9）
// 4 条断言：① main 注册两个 handler 且带类型/参数校验 ② preload 暴露对应方法 ③ runtime 挂到 ctx 并可调用（mock bridge）④ 取消/失败回安全结构，不抛错。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const mainPath = path.join(root, 'src', 'sys-electron-main.ts')
const preloadPath = path.join(root, 'src', 'sys-preload.ts')
const runtimePath = path.join(root, 'src', 'shell-package-runtime.ts')

let pass = 0
const ok = (name, fn) => {
  const r = fn()
  if (r && typeof r.then === 'function') return r.then(() => { pass += 1; console.log(`PASS | ${name}`) })
  pass += 1
  console.log(`PASS | ${name}`)
}

const mainSrc = fs.readFileSync(mainPath, 'utf8')
const preloadSrc = fs.readFileSync(preloadPath, 'utf8')

// ① main：clipboard 引入 + 两个 ipcMain.handle + 类型校验 + 实际落盘/写剪贴板调用
await ok('main 注册 clipboard:write-text / file:save-text 且带参数类型校验', () => {
  assert.match(mainSrc, /import\s*\{[^}]*\bclipboard\b[^}]*\}\s*from\s*'electron'/, 'main 需从 electron 引入 clipboard')
  const clipIdx = mainSrc.indexOf("ipcMain.handle('clipboard:write-text'")
  const saveIdx = mainSrc.indexOf("ipcMain.handle('file:save-text'")
  assert.ok(clipIdx >= 0, '缺 ipcMain.handle(\'clipboard:write-text\')')
  assert.ok(saveIdx >= 0, '缺 ipcMain.handle(\'file:save-text\')')
  const clipBlock = mainSrc.slice(clipIdx, clipIdx + 600)
  assert.ok(clipBlock.includes('typeof text !== \'string\''), 'clipboard handler 需做字符串类型校验')
  assert.ok(clipBlock.includes('clipboard.writeText(text)'), 'clipboard handler 需调用 Electron clipboard.writeText')
  const saveBlock = mainSrc.slice(saveIdx, saveIdx + 1400)
  assert.ok(saveBlock.includes('typeof p.content !== \'string\''), 'save handler 需做 content 字符串校验')
  assert.ok(saveBlock.includes('dialog.showSaveDialog('), 'save handler 需走 dialog.showSaveDialog')
  assert.ok(saveBlock.includes('fs.promises.writeFile('), 'save handler 需用 fs 写文件')
  assert.ok(saveBlock.includes("canceled: true"), 'save handler 取消需回 canceled:true')
})

// ② preload：window.electron 暴露 clipboardWriteText / saveTextFile，分别 invoke 对应通道
await ok('preload 暴露 clipboardWriteText / saveTextFile 并转 invoke 对应通道', () => {
  assert.ok(preloadSrc.includes("contextBridge.exposeInMainWorld('electron'"), 'preload 需暴露 electron 桥')
  assert.ok(preloadSrc.includes('clipboardWriteText:'), 'preload 缺 clipboardWriteText')
  assert.ok(preloadSrc.includes("ipcRenderer.invoke('clipboard:write-text'"), 'clipboardWriteText 需 invoke clipboard:write-text')
  assert.ok(preloadSrc.includes('saveTextFile:'), 'preload 缺 saveTextFile')
  assert.ok(preloadSrc.includes("ipcRenderer.invoke('file:save-text'"), 'saveTextFile 需 invoke file:save-text')
})

// 打包 runtime（纯语法/模块验证，产物落临时目录，测后清理）
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'req11-clipboard-'))
const bundleFile = path.join(tmpDir, 'runtime.mjs')
await build({ entryPoints: [runtimePath], bundle: true, platform: 'node', format: 'esm', outfile: bundleFile, logLevel: 'silent' })

const g = globalThis
const hadWindow = Object.prototype.hasOwnProperty.call(g, 'window')
const prevWindow = g.window
const restoreWindow = () => {
  if (hadWindow) g.window = prevWindow
  else delete g.window
}

let rt
try {
  rt = await import(pathToFileURL(bundleFile).href)

  // ③ runtime：attachNativeClipboard 直接挂载 + registerShellPackage 实际装载路径都可用；旧 pickDirectory/preview 不受影响
  await ok('runtime 把 ctx.clipboard.writeText 与 ctx.saveTextFile 挂到上下文并可调用（mock bridge）', async () => {
    assert.equal(typeof rt.attachNativeClipboard, 'function', '需导出 attachNativeClipboard')
    // A. 显式 mock bridge 直测
    const calls = []
    const bridge = {
      clipboardWriteText: async (text) => { calls.push(['clip', text]); return true },
      saveTextFile: async (opts) => { calls.push(['save', opts]); return { saved: true, path: 'C:/tmp/out.txt' } },
    }
    const base = { tag: 'ctx' }
    const ctx = rt.attachNativeClipboard(base, bridge)
    assert.equal(ctx.tag, 'ctx', '应保留原上下文属性（纯加法）')
    assert.equal(typeof ctx.clipboard?.writeText, 'function')
    assert.equal(typeof ctx.saveTextFile, 'function')
    assert.equal(await ctx.clipboard.writeText('你好 REQ-11'), true)
    assert.deepEqual(calls[0], ['clip', '你好 REQ-11'])
    assert.deepEqual(
      await ctx.saveTextFile({ title: '导出', defaultName: 'a.txt', content: 'hello', mime: 'text/plain' }),
      { saved: true, path: 'C:/tmp/out.txt' },
    )
    assert.deepEqual(calls[1], ['save', { title: '导出', defaultName: 'a.txt', content: 'hello', mime: 'text/plain' }])

    // B. 真实装载路径：registerShellPackage 构造的 ctx 自带两能力（经 window.electron 惰性桥）
    const winCalls = []
    g.window = {
      electron: {
        pickDirectory: async () => 'C:/picked-dir',
        clipboardWriteText: async (text) => { winCalls.push(['clip', text]); return true },
        saveTextFile: async (opts) => { winCalls.push(['save', opts]); return { saved: true, path: 'D:/saved.md' } },
      },
    }
    const manifest = {
      specVersion: 2, id: 'req11', name: 'req11', version: '1.0.0', entry: 'index.mjs',
      types: ['req11/t'], workflows: ['workflows/w.json'],
    }
    let captured = null
    await rt.registerShellPackage('req11', {
      manifest,
      register(context) {
        captured = context
        context.registerNode({ type: 'req11/t', title: 'T', widgets: {} })
      },
    })
    try {
      assert.ok(captured, 'register(ctx) 未被调用')
      assert.equal(typeof captured.clipboard?.writeText, 'function')
      assert.equal(typeof captured.saveTextFile, 'function')
      assert.equal(await captured.clipboard.writeText('via-window'), true)
      assert.deepEqual(await captured.saveTextFile({ content: 'md', defaultName: 'x.md' }), { saved: true, path: 'D:/saved.md' })
      assert.deepEqual(winCalls.map((c) => c[0]), ['clip', 'save'])
      // 旧行为保留：pickDirectory / preview 仍在
      assert.equal(typeof captured.pickDirectory, 'function')
      assert.equal(typeof captured.preview?.open, 'function')
      assert.equal(await captured.pickDirectory({ title: '选目录' }), 'C:/picked-dir')
    } finally {
      rt.unregisterShellPackage('req11')
    }
  })

  // ④ 取消 / 无桥 / 桥抛错 / 参数非法 → 安全结构，不抛错
  await ok('取消/失败/无桌面壳/非法参数回安全结构且不抛错', async () => {
    // 取消
    const canceled = rt.attachNativeClipboard({}, {
      clipboardWriteText: async () => false,
      saveTextFile: async () => ({ saved: false, canceled: true }),
    })
    assert.deepEqual(await canceled.saveTextFile({ content: 'x' }), { saved: false, canceled: true })
    assert.equal(await canceled.clipboard.writeText('x'), false)

    // 桥抛错
    const throwing = rt.attachNativeClipboard({}, {
      clipboardWriteText: async () => { throw new Error('boom') },
      saveTextFile: async () => { throw new Error('boom') },
    })
    assert.equal(await throwing.clipboard.writeText('x'), false)
    assert.deepEqual(await throwing.saveTextFile({ content: 'x' }), { saved: false })

    // 参数非法：不调用桥，直接安全值
    let called = 0
    const strict = rt.attachNativeClipboard({}, {
      clipboardWriteText: async () => { called += 1; return true },
      saveTextFile: async () => { called += 1; return { saved: true, path: 'x' } },
    })
    assert.equal(await strict.clipboard.writeText(123), false)
    assert.equal(await strict.clipboard.writeText(null), false)
    assert.deepEqual(await strict.saveTextFile({}), { saved: false })
    assert.deepEqual(await strict.saveTextFile({ content: 42 }), { saved: false })
    assert.deepEqual(await strict.saveTextFile(null), { saved: false })
    assert.equal(called, 0, '非法参数不得触达桥')

    // 坏返回值
    const weird = rt.attachNativeClipboard({}, {
      clipboardWriteText: async () => 'yes',
      saveTextFile: async () => ({ saved: 'true', path: 5 }),
    })
    assert.equal(await weird.clipboard.writeText('x'), false)
    assert.deepEqual(await weird.saveTextFile({ content: 'x' }), { saved: false })

    // 无桌面壳（无 bridge、无 window.electron）
    restoreWindow()
    g.window = {}
    const noShell = rt.attachNativeClipboard({})
    assert.equal(await noShell.clipboard.writeText('x'), false)
    assert.deepEqual(await noShell.saveTextFile({ content: 'x' }), { saved: false })
    delete g.window
    const noWindow = rt.attachNativeClipboard({})
    assert.equal(await noWindow.clipboard.writeText('x'), false)
    assert.deepEqual(await noWindow.saveTextFile({ content: 'x' }), { saved: false })
  })
} finally {
  restoreWindow()
  try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* 临时目录清理失败不掩盖断言结果 */ }
}

assert.equal(pass, 4, `断言数量应为 4，实际 ${pass}`)
console.log('PASS 4')
