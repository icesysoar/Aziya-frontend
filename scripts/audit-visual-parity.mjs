// T11 像素级真机对拍：CDP 注入同一份壳控件 DOM 快照到 before/after 两个真实 Electron 实例，
// 逐组截图后用 pngjs 逐像素比对。用法：
//   node scripts/audit-visual-parity.mjs capture --port 9335 --out <dir>
//   node scripts/audit-visual-parity.mjs report --before <dir> --after <dir> --report <md> [--threshold 1.0]
import fs from 'node:fs'
import path from 'node:path'
import { PNG } from 'pngjs'

const GROUPS = ['dropdown', 'button', 'modal', 'output', 'params']
const VIEW_W = 620
const VIEW_H = 280

const HARNESS = (group) => `
<div id="parity-harness" style="position:fixed;left:0;top:0;width:${VIEW_W}px;height:${VIEW_H}px;background:var(--an-background);color:var(--an-foreground);z-index:2147483647;padding:14px;box-sizing:border-box;font-family:var(--font-family-body);overflow:hidden;">
<div style="font:var(--an-font-micro);color:var(--an-muted-foreground);margin-bottom:8px;" id="parity-label"></div>
<div id="parity-body"></div>
</div>`

const BODIES = {
  dropdown: `
<div class="alpha-select-pop" style="display:flex;flex-direction:column;width:280px;border:1px solid var(--an-border);border-radius:var(--an-radius-md);background:var(--an-card);overflow:hidden;">
  <div class="alpha-search alpha-select-pop__search" style="margin:6px;">
    <svg class="alpha-select-pop__search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
    <input class="alpha-select-pop__search-input" type="text" value="alpha" placeholder="搜索…" aria-label="搜索" />
    <button class="alpha-search__clear" type="button" aria-label="清空搜索"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18"/><path d="M6 6l12 12"/></svg></button>
  </div>
  <div class="alpha-select-pop__list">
    <div class="alpha-select-pop__item is-active"><span class="alpha-select-pop__item-label">Alpha 节点 · 激活项</span><span class="alpha-select-pop__check">✓</span></div>
    <div class="alpha-select-pop__item"><span class="alpha-select-pop__item-label">Beta 节点 · 普通项</span></div>
    <div class="alpha-select-pop__item"><span class="alpha-select-pop__item-label">Gamma 节点 · 普通项</span></div>
  </div>
</div>`,
  button: `
<div style="display:flex;gap:10px;align-items:center;">
  <button class="azb__btn an-control-btn" type="button" id="parity-btn-hover">悬停按钮</button>
  <button class="azb__btn an-control-btn" type="button">默认按钮</button>
  <button class="azb__btn an-control-btn" type="button" disabled>禁用按钮</button>
</div>
<div style="display:flex;gap:10px;margin-top:14px;align-items:center;">
  <div class="alpha-search alpha-select-pop__search" style="width:220px;">
    <svg class="alpha-select-pop__search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
    <input class="alpha-select-pop__search-input" type="text" value="搜索框" aria-label="搜索" />
    <button class="alpha-search__clear" type="button" aria-label="清空搜索"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18"/><path d="M6 6l12 12"/></svg></button>
  </div>
</div>`,
  modal: `
<div class="alpha-settings-modal" style="position:absolute;inset:0;">
  <div class="alpha-settings-dialog" style="width:420px;height:210px;padding:16px;box-sizing:border-box;">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
      <strong style="font-size:var(--an-text-lg)">确认操作</strong>
      <span style="color:var(--an-muted-foreground)">×</span>
    </div>
    <p style="margin:0 0 16px;font-size:var(--an-text-sm);color:var(--an-muted-foreground)">这是一段弹窗说明文字，检查标题与正文排版。</p>
    <div style="display:flex;gap:8px;justify-content:flex-end;">
      <button class="azb__btn an-control-btn" type="button">取消</button>
      <button class="azb__btn an-control-btn" type="button">确认</button>
    </div>
  </div>
</div>`,
  output: `
<div class="cap-chat-dialog__md" style="font-size:var(--an-text-sm);">
  <h1>输出窗标题</h1>
  <p>正文段落与 <code>inline code</code> 以及 <mark>高亮文字</mark>。</p>
  <blockquote>引用块一行</blockquote>
  <div class="code-block-wrap">
    <div class="code-block-toolbar"><span class="code-lang-label">typescript</span><button class="code-copy-btn" type="button">复制</button></div>
    <pre><code><span class="hljs-keyword">const</span> x = <span class="hljs-number">42</span>; <span class="hljs-comment">// 注释</span></code></pre>
  </div>
</div>`,
  params: `
<div style="display:flex;flex-direction:column;gap:8px;">
  <div class="alpha-select-pop__item" style="pointer-events:none;"><span class="alpha-select-pop__item-label">参数名 · 文本档</span><input class="alpha-select-pop__search-input" style="width:160px;height:var(--an-widget-h);" value="示例值" aria-label="参数值" /></div>
  <div class="alpha-select-pop__item" style="pointer-events:none;"><span class="alpha-select-pop__item-label">参数名 · 数值档</span><input class="alpha-select-pop__search-input" style="width:160px;height:var(--an-widget-h);" value="0.75" aria-label="数值" /></div>
  <div style="display:flex;align-items:center;gap:8px;padding:var(--an-space-1) var(--an-space-2);background:var(--an-bg-soft);border-radius:var(--an-radius-sm);font-size:var(--an-text-xs);color:var(--an-muted-foreground)">参数行 · 壳令牌化背景与字号</div>
</div>`,
}

function argVal(argv, name, def) {
  const at = argv.indexOf(name)
  if (at < 0) return def
  const v = argv[at + 1]
  if (!v || v.startsWith('--')) return def
  return v
}

class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.waiters = new Map() }
  static async connect(port) {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
    const page = list.find((t) => t.type === 'page')
    if (!page) throw new Error(`CDP ${port} 无 page target`)
    const ws = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
    const cdp = new CDP(ws)
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && cdp.waiters.has(msg.id)) {
        const { resolve, reject } = cdp.waiters.get(msg.id)
        cdp.waiters.delete(msg.id)
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)
      }
    }
    return cdp
  }
  send(method, params = {}) {
    const id = ++this.id
    return new Promise((resolve, reject) => {
      this.waiters.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text)
    return r.result.value
  }
  close() { this.ws.close() }
}

async function capture(argv) {
  const port = Number(argVal(argv, '--port', '9335'))
  const out = argVal(argv, '--out', '')
  if (!out) throw new Error('capture 需要 --out')
  fs.mkdirSync(out, { recursive: true })
  const cdp = await CDP.connect(port)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEW_W, height: VIEW_H, deviceScaleFactor: 1, mobile: false })
  const env = await cdp.eval('({theme:document.documentElement.dataset.theme||"",dpr:devicePixelRatio,w:innerWidth,h:innerHeight})')
  fs.writeFileSync(path.join(out, 'env.json'), JSON.stringify(env, null, 2) + '\n')
  for (const group of GROUPS) {
    await cdp.eval(`(() => {
      document.documentElement.dataset.theme = 'dark';
      let h = document.getElementById('parity-harness');
      if (!h) { h = document.createElement('div'); document.body.appendChild(h); }
      h.outerHTML = ${JSON.stringify(HARNESS(group))};
      document.getElementById('parity-label').textContent = ${JSON.stringify(group)};
      document.getElementById('parity-body').innerHTML = ${JSON.stringify(BODIES[group])};
      return document.fonts.ready;
    })()`)
    // 等两帧让样式与布局稳定
    await cdp.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))')
    if (group === 'button') {
      const rect = await cdp.eval(`(() => { const r = document.getElementById('parity-btn-hover').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`)
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y })
      await cdp.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))')
    }
    const shot = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: 0, y: 0, width: VIEW_W, height: VIEW_H, scale: 1 },
      captureBeyondViewport: false,
    })
    fs.writeFileSync(path.join(out, `${group}.png`), Buffer.from(shot.data, 'base64'))
    console.log('captured', group, `${out}/${group}.png`)
  }
  cdp.close()
}

function report(argv) {
  const before = argVal(argv, '--before', '')
  const after = argVal(argv, '--after', '')
  const out = argVal(argv, '--report', '')
  const threshold = Number(argVal(argv, '--threshold', '1.0'))
  if (!before || !after || !out) throw new Error('report 需要 --before --after --report')
  const lines = [
    '# T11 像素级真机对拍报告',
    '',
    `- 阈值：差异像素占比 ≤ ${threshold}%（判绿；超阈值逐条裁定）`,
    `- before：\`${before}\` / after：\`${after}\``,
    `- 渲染口径：同一份壳控件 DOM 注入两个真实 Electron 实例（独立 userData / CDP 端口），暗档主题、620×280、DPR 1`,
    '',
    '| 界面 | 差异像素 | 总像素 | 差异占比 | 平均 RGB 差 | 判定 |',
    '|---|---:|---:|---:|---:|---|',
  ]
  let allPass = true
  for (const g of GROUPS) {
    const a = PNG.sync.read(fs.readFileSync(path.join(before, `${g}.png`)))
    const b = PNG.sync.read(fs.readFileSync(path.join(after, `${g}.png`)))
    if (a.width !== b.width || a.height !== b.height) throw new Error(`${g} 尺寸不一致`)
    let diff = 0, sum = 0
    const total = a.width * a.height
    for (let i = 0; i < a.data.length; i += 4) {
      const dr = Math.abs(a.data[i] - b.data[i])
      const dg = Math.abs(a.data[i + 1] - b.data[i + 1])
      const db = Math.abs(a.data[i + 2] - b.data[i + 2])
      sum += (dr + dg + db) / 3
      if (dr > 2 || dg > 2 || db > 2) diff++
    }
    const pct = +(diff / total * 100).toFixed(3)
    const avg = +(sum / total).toFixed(3)
    const ok = pct <= threshold
    if (!ok) allPass = false
    lines.push(`| ${g} | ${diff} | ${total} | ${pct}% | ${avg} | ${ok ? 'PASS' : 'FAIL'} |`)
  }
  lines.push('', `总体：${allPass ? 'PASS' : 'FAIL'}`)
  fs.writeFileSync(out, lines.join('\n') + '\n')
  console.log(lines.join('\n'))
  if (!allPass) process.exitCode = 1
}

const cmd = process.argv[2]
if (cmd === 'capture') await capture(process.argv.slice(3))
else if (cmd === 'report') report(process.argv.slice(3))
else throw new Error('用法: audit-visual-parity.mjs capture|report ...')
