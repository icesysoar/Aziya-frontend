/**
 * verify-wire-cursor.cjs — Houdini Y 剪线 / J 连线光标与手势真机探针（CDP）
 * 用法：node scripts/verify-wire-cursor.cjs --port=9352 --out=.scratch/verify-aziya/1645-wire-cursor
 * 只读隔离实例（绝不碰 8201）；断言失败 exit 1。
 */
const fs = require('node:fs');
const path = require('node:path');

const argv = Object.fromEntries(process.argv.slice(2).map(a => {
  const m = /^--([^=]+)=(.*)$/.exec(a);
  return m ? [m[1], m[2]] : [a, true];
}));
const PORT = Number(argv.port || 9352);
const OUT = path.resolve(argv.out || '.scratch/verify-aziya/1645-wire-cursor');
fs.mkdirSync(OUT, { recursive: true });
const wait = (ms) => new Promise(r => setTimeout(r, ms));

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find(t => t.type === 'page');
  if (!page) throw new Error('no page target: ' + JSON.stringify(list));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const n = ++id;
    pending.set(n, { res, rej });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + JSON.stringify(r.exceptionDetails.exception));
    return r.result?.value;
  };
  const click = async (x, y) => {
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    }
  };
  const drag = async (from, to, step = 8, onStep = null) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y, button: 'none' });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', clickCount: 1 });
    let trailSample = null;
    for (let i = 1; i <= step; i++) {
      const x = Math.round(from.x + ((to.x - from.x) * i) / step);
      const y = Math.round(from.y + ((to.y - from.y) * i) / step);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
      if (i === Math.ceil(step / 2) && onStep) trailSample = await onStep();
    }
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', clickCount: 1 });
    return trailSample;
  };
  const key = async (type, k, code, vk, modifiers = 0) => {
    await send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
  };
  const cursorState = () => evalJs(`(() => {
    const root = document.querySelector('.np-canvas');
    const pane = document.querySelector('.vue-flow__pane');
    const cs = el => el ? getComputedStyle(el).cursor : null;
    return {
      armedClass: root ? root.classList.contains('is-wire-armed') : false,
      rootCursor: cs(root), paneCursor: cs(pane),
      varValue: root ? root.style.getPropertyValue('--an-wire-cursor') : null,
    };
  })()`);
  const statusText = () => evalJs(`(() => {
    const el = [...document.querySelectorAll('div')].find(e => /alpha-status|canvas-status|np-status/.test(String(e.className||'')) && (e.textContent||'').trim());
    return el ? (el.textContent||'').trim() : null;
  })()`);
  const trailState = () => evalJs(`(() => {
    const svg = document.querySelector('.alpha-wire-gesture-trail');
    const pl = svg && svg.querySelector('polyline');
    return { exists: !!svg, points: pl ? pl.getAttribute('points') : null, stroke: pl ? pl.getAttribute('stroke') : null };
  })()`);
  const edgeScreenMid = () => evalJs(`(() => {
    const paths = [...document.querySelectorAll('.vue-flow__edge-path')];
    for (const p of paths) {
      if (!p.getTotalLength || !p.getScreenCTM) continue;
      const len = p.getTotalLength();
      if (!(len > 0)) continue;
      const pt = p.getPointAtLength(len / 2);
      const sp = new DOMPoint(pt.x, pt.y).matrixTransform(p.getScreenCTM());
      if (Number.isFinite(sp.x) && Number.isFinite(sp.y)) return { x: Math.round(sp.x), y: Math.round(sp.y), paths: paths.length };
    }
    return null;
  })()`);

  await send('Page.bringToFront');
  // 1) 跳过引导 + 切节点模式
  await evalJs(`(() => {
    const skip = [...document.querySelectorAll('button')].find(b => (b.textContent||'').trim() === '跳过');
    if (skip) skip.click();
    const nodeBtn = [...document.querySelectorAll('.mode-toggle__btn')].find(b => (b.textContent||'').trim() === '节点');
    if (nodeBtn && !nodeBtn.classList.contains('active')) nodeBtn.click();
  })()`);
  await wait(800);

  // 2) 先清空画布（Ctrl+A / Delete），再摆两颗已注册且端口兼容的纯计算节点
  await key('keyDown', 'a', 'KeyA', 65, 2);
  await key('keyUp', 'a', 'KeyA', 65, 2);
  await wait(100);
  await key('keyDown', 'Delete', 'Delete', 46);
  await key('keyUp', 'Delete', 'Delete', 46);
  await wait(300);
  const seed = await evalJs(`(() => {
    const types = [...new Set([...document.querySelectorAll('[data-node-type]')].map(e => e.getAttribute('data-node-type')).filter(Boolean))];
    const candidates = ['pure.text-template', 'pure.text-template', 'core.merge', ...types];
    const aType = candidates[0], bType = candidates[1];
    const a = window.__canvasAddNode ? window.__canvasAddNode(aType, 180, 220) : null;
    const b = window.__canvasAddNode ? window.__canvasAddNode(bType, 620, 220) : null;
    return { types: types.slice(0, 8), aType, bType, a, b };
  })()`);
  await wait(600);
  const centers = await evalJs(`(() => {
    return [${JSON.stringify(seed.a)}, ${JSON.stringify(seed.b)}].map(id => {
      const el = id && document.querySelector('.vue-flow__node[data-id="' + CSS.escape(String(id)) + '"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { id, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) };
    });
  })()`);
  if (!centers[0] || !centers[1]) throw new Error('node boxes missing: ' + JSON.stringify(centers));
  // 先点画布空白拿焦点
  await click(centers[0].x, centers[0].y - 120);
  await wait(150);

  // 3) J 连线：键按下 → 光标 → 划线轨迹 → 松手 → 新边
  const edgesBeforeJoin = await evalJs('window.__canvasGetEdges ? window.__canvasGetEdges().length : -1');
  await key('keyDown', 'j', 'KeyJ', 74);
  await wait(150);
  const cursorJ = await cursorState();
  const joinTrail = await drag(centers[0], centers[1], 10, trailState);
  await wait(350);
  const edgesAfterJoin = await evalJs('window.__canvasGetEdges ? window.__canvasGetEdges().length : -1');
  const statusAfterJoin = await statusText();
  await key('keyUp', 'j', 'KeyJ', 74);
  await wait(150);
  const cursorAfterJ = await cursorState();

  // 4) Y 剪线：键按下 → 光标 → 竖划过边中点 → 边减少
  const mid = await edgeScreenMid();
  let cutTrail = null, edgesAfterCut = -1, cursorY = null, cursorAfterY = null;
  if (mid) {
    await key('keyDown', 'y', 'KeyY', 89);
    await wait(150);
    cursorY = await cursorState();
    cutTrail = await drag(
      { x: mid.x, y: mid.y - 45 },
      { x: mid.x, y: mid.y + 45 },
      8,
      trailState,
    );
    await wait(350);
    edgesAfterCut = await evalJs('window.__canvasGetEdges ? window.__canvasGetEdges().length : -1');
    await key('keyUp', 'y', 'KeyY', 89);
    await wait(150);
    cursorAfterY = await cursorState();
  }

  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(OUT, 'wire-cursor-after.png'), Buffer.from(shot.data, 'base64'));

  const result = {
    seed, centers, edgesBeforeJoin, edgesAfterJoin, statusAfterJoin, mid, edgesAfterCut,
    cursorJ, joinTrail, cursorAfterJ,
    cursorY, cutTrail, cursorAfterY,
  };
  const checks = {
    jCursorIsStitch: !!cursorJ.paneCursor && cursorJ.paneCursor.includes('data:image/svg+xml') && /\) 7 2, crosshair/.test(cursorJ.paneCursor),
    jTrailVisible: !!joinTrail && joinTrail.exists && !!joinTrail.points,
    jJoinedNewEdge: edgesAfterJoin > edgesBeforeJoin,
    jCursorRestored: !!cursorAfterJ.paneCursor && !cursorAfterJ.paneCursor.includes('data:image/svg+xml'),
    yCursorIsCut: !!cursorY && !!cursorY.paneCursor && cursorY.paneCursor.includes('data:image/svg+xml') && /\) 5 10, crosshair/.test(cursorY.paneCursor),
    yTrailVisible: !!cutTrail && cutTrail.exists && !!cutTrail.points,
    yCutEdge: mid && edgesAfterCut < edgesAfterJoin,
    yCursorRestored: !!cursorAfterY && !!cursorAfterY.paneCursor && !cursorAfterY.paneCursor.includes('data:image/svg+xml'),
  };
  result.checks = checks;
  fs.writeFileSync(path.join(OUT, 'wire-cursor-probe.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(checks, null, 2));
  console.log('cursorJ:', JSON.stringify(cursorJ));
  console.log('cursorY:', JSON.stringify(cursorY));
  ws.close();
  const failed = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  if (failed.length) { console.error('FAILED:', failed.join(', ')); process.exit(1); }
}

main().catch(e => { console.error(e); process.exit(1); });
