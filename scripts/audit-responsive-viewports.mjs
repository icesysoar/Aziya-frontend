// 四视口真机回归：CDP 在真实 Electron 页面上按 core-responsive.ts 的 BASELINE_VIEWPORTS + MIN_VIEWPORT
// 逐视口截图并量测横向溢出、视口高度、关键按钮可点性、媒体档命中。
//   node scripts/audit-responsive-viewports.mjs capture --port 9337 --out <dir> --tag after
//   node scripts/audit-responsive-viewports.mjs report --before <dir> --after <dir> --report <md>
import fs from 'node:fs'
import path from 'node:path'
import { PNG } from 'pngjs'

const ROOT = path.resolve(import.meta.dirname, '..')

/** 视口唯一出处是 src/core-responsive.ts，这里解析而非另抄一份 */
function loadViewports() {
  const src = fs.readFileSync(path.join(ROOT, 'src/core-responsive.ts'), 'utf8')
  const base = src.match(/BASELINE_VIEWPORTS\s*=\s*\[([\s\S]*?)\]\s*as const/)
  if (!base) throw new Error('core-responsive.ts 缺少 BASELINE_VIEWPORTS')
  const out = [...base[1].matchAll(/id:\s*'(\w+)',\s*width:\s*(\d+),\s*height:\s*(\d+)/g)]
    .map(([, id, width, height]) => ({ id, width: +width, height: +height }))
  const floor = src.match(/MIN_VIEWPORT\s*=\s*\{\s*width:\s*(\d+),\s*height:\s*(\d+)\s*\}/)
  if (!floor) throw new Error('core-responsive.ts 缺少 MIN_VIEWPORT')
  out.push({ id: 'floor', width: +floor[1], height: +floor[2] })
  return out
}

const VIEWPORTS = loadViewports()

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
    let page = null
    for (let i = 0; i < 60 && !page; i++) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
        page = list.find((t) => t.type === 'page')
      } catch { /* 启动中 */ }
      if (!page) await new Promise((r) => setTimeout(r, 250))
    }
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

const MEASURE = `(() => {
  const vw = innerWidth, vh = innerHeight;
  const root = document.querySelector('.app-root');
  const rr = root && root.getBoundingClientRect();
  const cs = root && getComputedStyle(root);
  const meta = document.querySelector('meta[name="viewport"]')?.getAttribute('content') || '';
  const nodes = [...document.querySelectorAll('button, [role="button"], .azb__btn, .ws-topbar__round, .wc-btn, .an-control-btn')];
  const vis = (el) => {
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    return s.display !== 'none' && s.visibility !== 'hidden' && +s.opacity > 0.01 && r.width > 0 && r.height > 0;
  };
  const visible = nodes.filter(vis);
  // 只评当前视口内起算的按钮；滚动区下方的元素不算视口裁切
  const inView = visible.filter((el) => {
    const r = el.getBoundingClientRect();
    return r.top < vh && r.bottom > 0 && r.left < vw && r.right > 0;
  });
  const scrollableAncestor = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (/auto|scroll/.test(s.overflowX) || /auto|scroll/.test(s.overflowY)) return p.className || p.tagName;
    }
    return '';
  };
  const clippedAll = inView.filter((el) => {
    const r = el.getBoundingClientRect();
    return r.right > vw + 1 || r.bottom > vh + 1 || r.left < -1 || r.top < -1;
  }).slice(0, 8).map((el) => ({
    tag: el.tagName, cls: String(el.className || '').slice(0, 80),
    text: (el.textContent || '').trim().slice(0, 30),
    scrollable: String(scrollableAncestor(el)).slice(0, 60),
    rect: [Math.round(el.getBoundingClientRect().left), Math.round(el.getBoundingClientRect().top), Math.round(el.getBoundingClientRect().right), Math.round(el.getBoundingClientRect().bottom)],
  }));
  // 滚动容器内的元素可滚到，不算硬裁切
  const clipped = clippedAll.filter((c) => !c.scrollable);
  const clippedScrollable = clippedAll.filter((c) => c.scrollable).length;
  let hitOk = 0, hitTotal = 0;
  const hitMiss = [];
  for (const el of inView.slice(0, 60)) {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    if (cx < 0 || cy < 0 || cx >= vw || cy >= vh) continue;
    const at = document.elementFromPoint(cx, cy);
    hitTotal++;
    if (at && (at === el || el.contains(at) || at.contains(el))) hitOk++;
    else if (hitMiss.length < 8) hitMiss.push({
      cls: String(el.className || '').slice(0, 60),
      text: (el.textContent || '').trim().slice(0, 24),
      at: at ? at.tagName + '.' + String(at.className || '').slice(0, 60) : 'null',
    });
  }
  return {
    innerWidth: vw, innerHeight: vh,
    docScrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
    horizontalOverflow: document.documentElement.scrollWidth - vw,
    rootHeight: rr ? Math.round(rr.height) : null,
    rootHeightCss: cs ? cs.height : null,
    rootPadding: cs ? [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft] : null,
    viewportMeta: meta,
    tiers: {
      compact: matchMedia('(max-width: 639px)').matches,
      medium: matchMedia('(min-width: 640px) and (max-width: 1023px)').matches,
      wide: matchMedia('(min-width: 1024px)').matches,
      coarse: matchMedia('(pointer: coarse)').matches,
      hoverNone: matchMedia('(hover: none)').matches,
    },
    buttonsVisible: visible.length,
    buttonsInView: inView.length,
    buttonsClipped: clipped.length,
    clippedScrollable,
    clippedSamples: clipped,
    hitOk, hitTotal, hitMiss,
  };
})()`

async function capture(argv) {
  const port = Number(argVal(argv, '--port', '9337'))
  const out = argVal(argv, '--out', '')
  const tag = argVal(argv, '--tag', 'after')
  if (!out) throw new Error('capture 需要 --out')
  fs.mkdirSync(out, { recursive: true })
  const cdp = await CDP.connect(port)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.eval('new Promise(r => { if (document.querySelector(".app-root")) return r(true); const t = setInterval(() => { if (document.querySelector(".app-root")) { clearInterval(t); r(true); } }, 100); setTimeout(() => { clearInterval(t); r(false); }, 15000); })')
  const results = {}
  for (const vp of VIEWPORTS) {
    const mobile = vp.id === 'phone' || vp.id === 'floor'
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile,
      screenWidth: vp.width, screenHeight: vp.height,
    })
    await cdp.send('Emulation.setTouchEmulationEnabled', mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false })
    await cdp.send('Emulation.setEmitTouchEventsForMouse', { enabled: mobile, configuration: 'mobile' })
    // 首启引导是隔离 profile 的一次性浮层，与响应式无关；测量前从 DOM 移除以还原常态
    await cdp.eval("document.querySelectorAll('.ob-overlay').forEach(e => e.remove()); true")
    await cdp.eval('new Promise(r => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(r)), 260))')
    const m = await cdp.eval(MEASURE)
    const shot = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: 0, y: 0, width: vp.width, height: vp.height, scale: 1 },
      captureBeyondViewport: false,
    })
    fs.writeFileSync(path.join(out, `${tag}-${vp.id}.png`), Buffer.from(shot.data, 'base64'))
    results[vp.id] = { ...vp, ...m }
    console.log(`${tag}/${vp.id} ${vp.width}x${vp.height} overflow=${m.horizontalOverflow} clipped=${m.buttonsClipped} hit=${m.hitOk}/${m.hitTotal} rootH=${m.rootHeight} tiers=${JSON.stringify(m.tiers)}`)
  }
  fs.writeFileSync(path.join(out, `${tag}-measurements.json`), JSON.stringify(results, null, 2) + '\n')
  cdp.close()
}

function report(argv) {
  const before = argVal(argv, '--before', '')
  const after = argVal(argv, '--after', '')
  const out = argVal(argv, '--report', '')
  if (!before || !after || !out) throw new Error('report 需要 --before --after --report')
  const b = JSON.parse(fs.readFileSync(path.join(before, 'before-measurements.json'), 'utf8'))
  const a = JSON.parse(fs.readFileSync(path.join(after, 'after-measurements.json'), 'utf8'))
  const lines = [
    '# 批次 4 第二段 · 四视口真机回归',
    '',
    '## 视口量测（after）',
    '| 视口 | 尺寸 | 横向溢出 | 根高/视口高 | 视口内按钮 | 越界按钮 | 中心命中 | 档位 |',
    '|---|---|---:|---:|---:|---:|---:|---|',
  ]
  for (const [id, m] of Object.entries(a)) {
    const tier = Object.entries(m.tiers).filter(([, v]) => v).map(([k]) => k).join(',')
    lines.push(`| ${id} | ${m.width}×${m.height} | ${m.horizontalOverflow}px | ${m.rootHeight}/${m.innerHeight} | ${m.buttonsInView} | ${m.buttonsClipped} | ${m.hitOk}/${m.hitTotal} | ${tier} |`)
  }
  lines.push('', '## 桌面 1180×800 像素对拍（before vs after）')
  const pb = PNG.sync.read(fs.readFileSync(path.join(before, 'before-desktop.png')))
  const pa = PNG.sync.read(fs.readFileSync(path.join(after, 'after-desktop.png')))
  if (pb.width !== pa.width || pb.height !== pa.height) throw new Error('desktop 截图尺寸不一致')
  let diff = 0, sum = 0, minX = pb.width, minY = pb.height, maxX = 0, maxY = 0
  for (let y = 0; y < pb.height; y++) {
    for (let x = 0; x < pb.width; x++) {
      const i = (y * pb.width + x) * 4
      const dr = Math.abs(pb.data[i] - pa.data[i])
      const dg = Math.abs(pb.data[i + 1] - pa.data[i + 1])
      const db = Math.abs(pb.data[i + 2] - pa.data[i + 2])
      sum += (dr + dg + db) / 3
      if (dr > 2 || dg > 2 || db > 2) {
        diff++
        if (x < minX) minX = x; if (x > maxX) maxX = x
        if (y < minY) minY = y; if (y > maxY) maxY = y
      }
    }
  }
  const total = pb.width * pb.height
  const pct = +(diff / total * 100).toFixed(3)
  lines.push(`| 差异像素 | 总像素 | 占比 | 平均 RGB 差 | 差异框 |`, `|---:|---:|---:|---:|---|`)
  lines.push(`| ${diff} | ${total} | ${pct}% | ${+(sum / total).toFixed(3)} | ${diff ? `${minX}..${maxX}, ${minY}..${maxY}` : '无'} |`)
  lines.push('', `meta viewport: \`${a.desktop.viewportMeta}\``,
    `before 桌面越界按钮: ${b.desktop.buttonsClipped} / after: ${a.desktop.buttonsClipped}`)
  fs.writeFileSync(out, lines.join('\n') + '\n')
  console.log(lines.join('\n'))
}

const cmd = process.argv[2]
if (cmd === 'capture') await capture(process.argv.slice(3))
else if (cmd === 'report') report(process.argv.slice(3))
else throw new Error('用法: audit-responsive-viewports.mjs capture|report ...')
