/**
 * browser-selftest-lab.ts — 「Agent 自测控制实验场」的页面（只由后端 /api/browser-selftest/lab 下发）
 * ============================================================================
 * 为什么放在后端而不是仓内 html 文件：这份页面只服务自测，不开第二个静态根、不进前端包；
 * 走 `?token=` 与后端同一道鉴权（webview 导航带不了 Authorization 头，server 的 authTokenFromReq
 * 本来就支持查询参数令牌 —— 头像那张图也走这一条）。
 *
 * 页面只做「可验证的状态」：每个控件都把结果写进一个固定 id 的节点，自测脚本读它判真假。
 * 不引第三方、不发网络请求，断网也能跑。
 */
export const BROWSER_SELFTEST_LAB_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>Agent 控制实验场</title>
<style>
  body { font: 14px/1.5 system-ui; padding: 16px; }
  section { border: 1px solid #ccc; border-radius: 8px; padding: 10px; margin: 10px 0; }
  #drop { width: 180px; height: 70px; border: 2px dashed #888; display: flex; align-items: center; justify-content: center; }
  #hoverTarget { width: 160px; padding: 6px; background: #eee; }
  #hoverTarget:hover { background: #ffe08a; }
  #dragBox { position: absolute; left: 0; top: 40px; width: 80px; height: 40px; background: #8ecae6; cursor: grab; user-select: none; }
  #dragArea { position: relative; height: 120px; background: #f6f6f6; }
  #slider { width: 240px; }
  #tall { height: 600px; background: linear-gradient(#fff, #eee); }
  #rightArea { width: 160px; height: 50px; background: #ddd; }
  #keys { font-family: ui-monospace, monospace; white-space: pre-wrap; background: #111; color: #0f0; padding: 6px; min-height: 40px; }
</style>
</head>
<body>
<h1 id="title">Agent 控制实验场</h1>

<section>
  <h2>输入</h2>
  <input id="name" placeholder="姓名" value="">
  <textarea id="note" placeholder="备注"></textarea>
  <div id="rich" contenteditable="true" style="min-height:40px;border:1px solid #aaa;padding:6px;">可编辑富文本</div>
  <select id="city">
    <option value="">请选择</option>
    <option value="bj">北京</option>
    <option value="sh">上海</option>
    <option value="gz">广州</option>
  </select>
  <label><input type="checkbox" id="agree"> 同意</label>
  <button id="submit">提交</button>
  <div id="formOut"></div>
</section>

<section>
  <h2>鼠标</h2>
  <button id="clickBtn">点我</button>
  <div id="clickOut">click=0 dblclick=0 rightclick=0</div>
  <div id="rightArea">右键这里</div>
  <div id="hoverTarget">悬停变色</div>
</section>

<section>
  <h2>键盘</h2>
  <input id="keysink" placeholder="按键落在这里">
  <div id="keys"></div>
</section>

<section>
  <h2>拖拽 / 滚动</h2>
  <div id="dragArea"><div id="dragBox"></div></div>
  <div id="drop">拖进这里</div>
  <div id="dragOut">dropped=no</div>
  <input id="slider" type="range" min="0" max="100" value="10">
  <div id="sliderOut">10</div>
  <div id="tall">滚动测试区（600px）</div>
  <button id="scrollBtn">滚到底</button>
  <div id="scrollOut">y=0</div>
</section>

<section>
  <h2>弹窗 / 上传</h2>
  <button id="alertBtn">alert</button>
  <button id="confirmBtn">confirm</button>
  <button id="promptBtn">prompt</button>
  <div id="dialogOut"></div>
  <input type="file" id="file">
  <div id="fileOut">no file</div>
</section>

<script>
  const $ = (id) => document.getElementById(id)
  let click = 0, dbl = 0, right = 0
  $('clickBtn').addEventListener('click', () => { click++; renderClick() })
  $('clickBtn').addEventListener('dblclick', () => { dbl++; renderClick() })
  $('rightArea').addEventListener('contextmenu', (e) => { e.preventDefault(); right++; renderClick() })
  function renderClick() { $('clickOut').textContent = 'click=' + click + ' dblclick=' + dbl + ' rightclick=' + right }
  $('submit').addEventListener('click', (e) => {
    e.preventDefault()
    $('formOut').textContent = JSON.stringify({
      name: $('name').value, note: $('note').value, rich: $('rich').innerText.trim(),
      city: $('city').value, agree: $('agree').checked,
    })
  })
  $('keysink').addEventListener('keydown', (e) => {
    const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta'].filter(Boolean).join('+')
    $('keys').textContent += (mods ? mods + '+' : '') + e.key + '\\n'
  })
  const box = $('dragBox'), area = $('dragArea')
  let dragging = false
  box.addEventListener('mousedown', () => { dragging = true })
  window.addEventListener('mouseup', () => { dragging = false })
  area.addEventListener('mousemove', (e) => {
    if (!dragging) return
    const r = area.getBoundingClientRect()
    box.style.left = Math.max(0, Math.min(r.width - box.offsetWidth, e.clientX - r.left)) + 'px'
  })
  $('drop').addEventListener('mousemove', () => {
    if (!dragging) return
    $('dragOut').textContent = 'dropped=yes'
  })
  $('slider').addEventListener('input', () => { $('sliderOut').textContent = $('slider').value })
  window.addEventListener('scroll', () => { $('scrollOut').textContent = 'y=' + Math.round(scrollY) })
  $('scrollBtn').addEventListener('click', () => window.scrollTo(0, document.body.scrollHeight))
  $('alertBtn').addEventListener('click', () => alert('实验场警报'))
  // 两格都用 += 而不是 =：自测器在同一段 #dialogOut 里同时要求 confirm=true 与 prompt=Agent输入，
  // 用 = 时后弹的那一枚会把前一枚抹掉 ⇒ 那把尺数学上不可能通过（实测报「自测失败 1 项：dialogs」，
  // 而回读里其实只有 prompt 那一行 —— CDP 的弹窗应答本身是好的，坏的是实验场的读数板）。
  $('confirmBtn').addEventListener('click', () => { $('dialogOut').textContent += 'confirm=' + confirm('确认吗？') + ' ' })
  $('promptBtn').addEventListener('click', () => { $('dialogOut').textContent += 'prompt=' + prompt('说点什么', '默认值') + ' ' })
  $('file').addEventListener('change', () => {
    const f = $('file').files[0]
    $('fileOut').textContent = f ? 'file=' + f.name + ' size=' + f.size : 'no file'
  })
</script>
</body>
</html>`
