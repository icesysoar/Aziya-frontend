// verify-houdini-asar-gate.cjs — 隔离副本 asar 内容闸门
const asar = require('@electron/asar');
const path = require('node:path');
const p = process.argv[2] || path.join(process.env.TEMP, 'aziya-iso-1to1', 'resources', 'app.asar');
const main = asar.extractFile(p, 'dist-electron/main.cjs').toString();
const files = asar.listPackage(p)
  .map((f) => f.replace(/\\/g, '/').replace(/^\/+/, ''))
  .filter((f) => f.startsWith('dist/assets/') && /\.(js|css)$/.test(f));
const hit = {
  userDataIsolation: main.includes('AZIYA_USER_DATA_DIR'),
  houdiniBoxSelect: false,
  boxSelectCursor: false,
  cutPathTokens: false,
  selectionKeyNull: false,
  pointerdownCapture: false,
  houdiniLayout: false,
  subnetworkTiles: false,
  houdiniParamEditor: false,
  subgraphKeys: false,
};
for (const f of files) {
  const raw = f.startsWith('/') ? f.slice(1) : f;
  let s;
  try { s = asar.extractFile(p, raw.replace(/\//g, '\\')).toString(); }
  catch { try { s = asar.extractFile(p, raw).toString(); } catch { continue; } }
  if (s.includes('houdini-box-select')) hit.houdiniBoxSelect = true;
  if (s.includes('color-mix(in srgb,var(--an-pick-fill)') || s.includes('color-mix(in srgb, var(--an-pick-fill)')) hit.boxSelectCursor = true;
  if (s.includes('--an-wire-cut-path') && s.includes('--an-wire-stitch')) hit.cutPathTokens = true;
  if (s.includes('selectionKeyCode:null')) hit.selectionKeyNull = true;
  if (s.includes('"pointerdown"') && s.includes('houdini-preselected')) hit.pointerdownCapture = true;
  if (s.includes('已按 Houdini 分支树排版') || s.includes('排布选中节点')) hit.houdiniLayout = true;
  if (s.includes('Sub-Network Input #')) hit.subnetworkTiles = true;
  if (s.includes('hpe-row') && s.includes('joinnext')) hit.houdiniParamEditor = true;
  if (s.includes('返回上一层（U，Houdini 式）') && s.includes('进入选中子图（I，Houdini 式）')) hit.subgraphKeys = true;
}
console.log(JSON.stringify(hit, null, 2));
const failed = Object.entries(hit).filter(([, v]) => !v).map(([k]) => k);
if (failed.length) { console.error('GATE FAILED:', failed.join(', ')); process.exit(1); }
