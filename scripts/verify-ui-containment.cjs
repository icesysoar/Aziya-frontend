#!/usr/bin/env node
/**
 * 壳级 UI 防越界真实 DOM 探针（通过 Electron CDP 运行）。
 *
 * 用法：node scripts/verify-ui-containment.cjs --port=9349 [--out=.scratch/verify-aziya/...]
 *
 * 两类客观判据（全部基于浏览器真实布局，不看源码自述）：
 *  1) 作者压力样例：复现用户截图中的两种结构 —— 窄行「路径」标签 + 工具栏、
 *     长模型名胶囊 + 工具行；检验文字是否竖排、按钮是否越出所属容器。
 *  2) 页面全量扫描：所有可见的单行文本/按钮/标签是否越出直接边界或异常竖排。
 *
 * 覆盖 1440 / 1024 / 800 三档宽度（缩放与窄栏适配）。有任一违规 => exit 1。
 */
const fs = require('node:fs')
const path = require('node:path')

const argv = process.argv.slice(2)
const arg = (key, def) => {
  const hit = argv.find((a) => a.startsWith(`--${key}=`))
  return hit ? hit.slice(key.length + 3) : def
}
const PORT = Number(arg('port', '9349'))
const OUT = arg('out', '')

async function connectCdp(port) {
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  const page = list.find((t) => t.type === 'page')
  if (!page) throw new Error('CDP page target not found on port ' + port)
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
  let id = 0
  const pending = new Map()
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
  }
  const send = (method, params = {}) => new Promise((r) => {
    const n = ++id
    pending.set(n, (m) => r(m.result || m.error))
    ws.send(JSON.stringify({ id: n, method, params }))
  })
  return { send, close: () => ws.close() }
}

const PROBE_JS = `(() => {
  const probeRoot = document.getElementById('__containment_probe__')
  if (probeRoot) probeRoot.remove()
  const root = document.createElement('div')
  root.id = '__containment_probe__'
  root.style.cssText = 'position:fixed;left:20px;top:80px;z-index:99999;display:flex;flex-direction:column;gap:8px;pointer-events:none;'
  root.innerHTML = [
    '<div class="an-wb-chat__composer" data-probe="composer" style="width:320px;margin:0;pointer-events:auto;">',
    '  <textarea class="an-wb-chat__input" rows="1" readonly></textarea>',
    '  <div class="an-wb-chat__tools">',
    '    <button type="button" class="an-wb-chat__tool an-wb__more-summary an-wb-chat__tool-summary" data-composer-model=""><span>sensnova-6.8-flash-long-model-name-for-containment-probe</span></button>',
    '    <button type="button" class="an-wb-chat__tool an-wb__more-summary an-wb-chat__tool-summary"><span>自动审批</span></button>',
    '    <button type="button" class="an-wb-chat__send">S</button>',
    '  </div>',
    '</div>',
    '<div class="right-side-panel" data-probe="author" style="width:240px;height:80px;pointer-events:auto;">',
    '  <div class="rsp-nodeview__box">',
    '    <div class="cap-panel__row" style="display:flex;align-items:center;gap:4px;width:100%;">',
    '      <label>路径</label>',
    '      <div style="display:flex;align-items:center;gap:4px;flex:1 0 auto;">',
    '        <button type="button">新建文件</button><button type="button">新建文件夹</button>',
    '        <button type="button">重命名</button><button type="button">删除</button><button type="button">收起</button>',
    '      </div>',
    '    </div>',
    '  </div>',
    '</div>'
  ].join('')
  document.body.appendChild(root)

  const CJK = /[\\u3400-\\u9fff]/
  const visible = (el) => {
    const s = getComputedStyle(el)
    if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0
  }
  const boundaryOf = (el) => {
    // 找最近的壳容器边界（面板/卡片/浮层），不含滚动内容容器
    let cur = el.parentElement
    while (cur && cur !== document.body) {
      const s = getComputedStyle(cur)
      if (/^(fixed|absolute)$/.test(s.position)) return cur
      if (cur.hasAttribute('data-probe')) return cur
      if (/right-side-panel|an-wb-chat__composer|an-wb__head|azb__head|alpha-workspace-header/.test(cur.className || '')) return cur
      cur = cur.parentElement
    }
    return document.body
  }
  const violations = []
  const check = (el, source) => {
    if (!visible(el)) return
    const s = getComputedStyle(el)
    if (/^(absolute|fixed)$/.test(s.position)) return
    const r = el.getBoundingClientRect()
    const b = boundaryOf(el)
    const br = b.getBoundingClientRect()
    const text = (el.textContent || '').trim()
    // 若祖先已做 overflow 裁剪/滚动，超出部分视觉上不会「跳到外部」，不算越界
    let clipped = false
    let up = el.parentElement
    while (up && up !== b) {
      const us = getComputedStyle(up)
      if (/^(hidden|clip|auto|scroll)$/.test(us.overflowX)) { clipped = true; break }
      up = up.parentElement
    }
    const outRight = r.right - br.right
    const outLeft = br.left - r.left
    const hasEllipsis = s.textOverflow === 'ellipsis' && s.overflowX === 'hidden'
    const scrollOverflow = el.scrollWidth - el.clientWidth
    // 中文竖排：标签宽不足 2 个汉字，且实际高度超过单行行高（overflow:visible 时 clientHeight 会包含折行，故比行高）
    const lineH = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.5
    const cjkStack = CJK.test(text) && r.width < 26 && r.height > lineH * 1.6 + 2
    const realOut = !clipped && (outRight > 2 || outLeft > 2)
    const realScroll = !clipped && scrollOverflow > 2 && !hasEllipsis && s.overflowX === 'visible'
    if (realOut || realScroll || cjkStack) {
      violations.push({
        source,
        selector: el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).slice(0, 3).join('.') : ''),
        text: text.slice(0, 60),
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        boundary: { w: Math.round(br.width), h: Math.round(br.height) },
        outRight: Math.round(outRight),
        outLeft: Math.round(outLeft),
        scrollOverflow: Math.round(scrollOverflow),
        cjkStack,
        textOverflow: s.textOverflow,
        overflowX: s.overflowX,
        whiteSpace: s.whiteSpace
      })
    }
  }
  // 压力样例先查
  root.querySelectorAll('button, label, span, .an-wb-chat__tools').forEach((el) => check(el, 'author-pressure'))
  // 页面真实可见控件全量扫（限前 1500 个，避免长列表卡顿）
  ;[...document.querySelectorAll('button, [role="button"], label, summary, .cap-panel__label, .rsp-param-label, .an-wb__title, .an-wb__more-summary')]
    .filter((el) => !root.contains(el)).slice(0, 1500).forEach((el) => check(el, 'live-page'))
  return { violations, violationCount: violations.length }
})()`

async function main() {
  const cdp = await connectCdp(PORT)
  const widths = [1440, 1024, 800]
  const results = []
  for (const width of widths) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width, height: 900, deviceScaleFactor: 1, mobile: false,
    })
    await new Promise((r) => setTimeout(r, 250))
    const r = await cdp.send('Runtime.evaluate', { expression: PROBE_JS, returnByValue: true })
    const v = r.result?.value || { violations: [], violationCount: -1 }
    results.push({ width, violationCount: v.violationCount, violations: v.violations })
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  const total = results.reduce((s, x) => s + (x.violationCount > 0 ? x.violationCount : 0), 0)
  const report = { port: PORT, widths, totalViolations: total, results }
  if (OUT) {
    fs.mkdirSync(OUT, { recursive: true })
    fs.writeFileSync(path.join(OUT, 'containment-probe.json'), JSON.stringify(report, null, 2))
  }
  console.log(JSON.stringify({ totalViolations: total, perWidth: results.map((r) => ({ width: r.width, n: r.violationCount })) }, null, 2))
  for (const r of results) {
    for (const v of r.violations.slice(0, 12)) {
      console.log(`[${r.width}px][${v.source}] ${v.selector} "${v.text}" outRight=${v.outRight} scrollOver=${v.scrollOverflow} cjkStack=${v.cjkStack} ellipsis=${v.textOverflow}`)
    }
  }
  cdp.close()
  process.exit(total > 0 || results.some((r) => r.violationCount < 0) ? 1 : 0)
}

main().catch((e) => { console.error(e); process.exit(2) })
