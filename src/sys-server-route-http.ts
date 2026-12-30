// @ts-nocheck
// T5 路由分片（HTTP 中间件链、二进制上行、Comfy 引擎/代理与头像上传）：自 src/sys-server.ts 按职责拆出，逐条不变

export function createSysServerHttpServer(ctx) {
  const { AGENT_HOME_ROOT, BROWSER_SELFTEST_LAB_HTML, EXPECTED_TOKEN, GLOBAL_KB_ROOT, KB_MEDIA_MAX_BYTES, MAX_ASSET_BYTES, MAX_AVATAR_BYTES, PRIVATE_ROOT, SESSIONS_ROOT, USER_HOME_SLUG, USER_PROFILE_FILE, agentConfigs, agents, appendUiLog, comfyUpstreamBase, contentTypeByExt, declaredContentLength, describeJsonDoc, ensureDir, extForContentType, forwardComfyProxy, fs, handle, handleComfyEngineRoutes, hash8, http, isInsideRoot, kbAssetCapOf, loadComfySettings, makeUploadCollector, mediaDir, mediaUrlPath, originAllowed, pathMod, proxyWithAutostart, readDshDefaultModel, readJsonDoc, recordedComfyUpstream, resolveComfyUpstream, send, tokenFromRequest, tokenMatches, truncateUiLog, uiLogFileOf, writeAgentById, writeKbAsset } = ctx
// JSON(base64) 资产口上限：文件上限按 base64 膨胀 4/3 估算，再加少量 JSON 包装余量
const KB_ASSET_JSON_BASE64_MAX = Math.ceil((MAX_ASSET_BYTES * 4) / 3) + 4096
/* 上一轮本地引擎跑图的**逐帧轨迹**（只留最近一轮，不落盘）；屏幕没读数的时候，这里是唯一还能回答"它跑到哪一颗、报了什么"的地方；—— 2026-10-26 实测吃过亏：用户说"卡住"，而除了屏幕之外没有任何地方留下那一轮做过什么 */
let lastEngineRun: {
  startedAt: number
  endedAt: number | null
  nodes: number
  frames: Array<Record<string, unknown>>
} | null = null
function isAvatarUploadPath(p) {
  return p === '/api/user/avatar' || /^\/api\/agents\/[^/]+\/avatar$/.test(p)
}

/** 与 media 读取路由同源的 JSON 响应（上传通道不走 send()，因其恒发 no-store 且强制 JSON 化） */
function sendUploadJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(obj))
}

/* 处理 `PUT /api/agents/<id>/avatar` 与 `PUT /api/user/avatar`：1. 校验（image/* + 非空 + 体积）→ 2. 写 `data/media/<kind>/.../avatar-<hash8>.<ext>`；→ 3. 清理同目录旧头像（文件名带内容 hash，换图即换名，旧文件无引用）；→ 4. 把 **根相对路径** `/media/...` 写回配置（绝不写绝对 URL：端口可变）；返回 `{ ok: true, yuan }`；失败一律带结构化 error，前端据 `ok` 决定是否回滚预览 */
function handleAvatarUpload(path, q, buf, headers, res) {
  const am = path.match(/^\/api\/agents\/([^/]+)\/avatar$/)
  const isUser = path === '/api/user/avatar'
  // 对外 URL 三条都走助手那一条路，不再另设一套。老值 `/media/user/…` 仍能解析（mediaPhysicalRoot 那条留着）。
  const id = am ? decodeURIComponent(am[1]) : USER_HOME_SLUG
  const kind = 'agents'

  const ct = String(headers['content-type'] || '').split(';')[0].trim().toLowerCase()
  if (!ct.startsWith('image/')) {
    return sendUploadJson(res, 415, { error: 'unsupported_media_type', message: '仅接受 image/* 二进制体' })
  }
  if (!buf || !buf.length) return sendUploadJson(res, 400, { error: 'empty_body', message: '空文件' })
  if (buf.length > MAX_AVATAR_BYTES) {
    return sendUploadJson(res, 413, { error: 'too_large', limit: MAX_AVATAR_BYTES })
  }

  let base = null
  if (!isUser) {
    base = agents.find((a) => a.id === id)
    if (!base) return sendUploadJson(res, 404, { error: 'agent_not_found', agentId: id })
  }

  const dir = mediaDir(kind, id)
  ensureDir(dir)
  const file = `avatar-${hash8(buf)}${extForContentType(ct)}`
  try {
    fs.writeFileSync(pathMod.join(dir, file), buf)
  } catch (e) {
    return sendUploadJson(res, 500, { error: 'write_failed', message: String((e && e.message) || e) })
  }

  // 清理旧头像：同目录内其他 avatar-* 已无任何引用（配置只指向本次写入的那个）
  try {
    for (const old of fs.readdirSync(dir)) {
      if (old !== file && old.startsWith('avatar-')) fs.unlinkSync(pathMod.join(dir, old))
    }
  } catch { /* 清理失败不影响本次结果 */ }

  const yuan = mediaUrlPath(kind, id, file)

  if (isUser) {
    // 灭档族：头像上传要保 name/content，故先读旧档再改写。旧写法把「坏档/读不动」；也 catch 成 {} 再整份覆写 —— 于是一次上传就把一份「只是坏了」的 profile.json 里的；name/content 洗成空。只有「首启无档」才当空档；坏档/读不动一律拒绝这次读-改-写
    const r = readJsonDoc(USER_PROFILE_FILE)
    if (r.status === 'corrupt' || r.status === 'unreadable') {
      return sendUploadJson(res, 500, { error: 'profile_unreadable', message: describeJsonDoc(USER_PROFILE_FILE, r) })
    }
    const doc = r.status === 'ok' && r.value && typeof r.value === 'object'
      ? r.value as { name?: string; content?: string }
      : {}
    try {
      fs.writeFileSync(
        USER_PROFILE_FILE,
        JSON.stringify({ name: doc.name || '', content: doc.content || '', yuan }, null, 2),
      )
    } catch (e) {
      return sendUploadJson(res, 500, { error: 'write_failed', message: String((e && e.message) || e) })
    }
  } else {
    // 两处都写（起 = 同一份助手文档的两字段）：`agent.json` 的元数据 yuan；（列表接口 agent.yuan）+ `config.json` 的 agent.yuan（详情接口 cfg.agent.yuan）；—— 与既有 `PUT /api/agents/:id/config` 的写入面保持一致，避免两条写路径不同步
    base.yuan = yuan
    agentConfigs[id] = agentConfigs[id] || {}
    agentConfigs[id].agent = { ...(agentConfigs[id].agent || {}), yuan }
    try {
      writeAgentById(id, base, agentConfigs[id], AGENT_HOME_ROOT)
    } catch (e) {
      return sendUploadJson(res, 500, { error: 'persist_failed', message: String((e && e.message) || e), yuan })
    }
  }

  return sendUploadJson(res, 200, { ok: true, yuan })
}
const server = http.createServer((req, res) => {
  const origin = req.headers.origin
  res.setHeader('Access-Control-Allow-Origin', originAllowed(origin) ? origin : 'null')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,PATCH,OPTIONS')
  // -1 补口：上面的 CORS 白名单只拦「浏览器读响应」，不拦「服务端执行」；第三方网页可用 text/plain 简单请求（不触发预检）+ `?token=` 直接打到写/执行路由；（本文件下方无视 Content-Type 一律 JSON.parse 请求体），响应读不到但副作用已发生；—— 含 /api/exec/python 这类直接 execSync 的端点。⇒ 显式携带非法 Origin 的请求一律拒；curl / Node 侧脚本不发 Origin，本机开发源照常放行，两条链路都不受影响
  if (typeof origin === 'string' && origin && !originAllowed(origin)) {
    res.writeHead(403, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'forbidden', message: 'origin not allowed' }))
    return
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }
  const url = new URL(req.url, 'http://localhost')
  const path = url.pathname
  // iTab 新标签页是打包过的 Chrome 扩展，代码搬不动，但页面本体是纯静态站点 ——；解压到用户数据根 home-itab/ 后从这里伺服，AI 浏览器的新标签直接开它（http 免中文路径）；⚠ 必须免鉴权：webview 导航带不了 Authorization 头（与 /api/health 同级的豁免；内容是本机 127.0.0.1 only 的用户自放静态文件，风险面与直接双击打开相同）
  if (path === '/itab' || path === '/itab/' || path.startsWith('/itab/')) {
    const rel = path === '/itab' || path === '/itab/' ? 'newtab.html' : decodeURIComponent(path.slice('/itab/'.length))
    const root = pathMod.join(PRIVATE_ROOT, 'home-itab')
    const file = pathMod.resolve(root, rel)
    if (!isInsideRoot(root, file)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('forbidden')
      return
    }
    // 与媒体那两份同键零冲突、只是覆盖不同（它缺视频/音频，另两缺网页与字体）。
    try {
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end('<meta charset="utf-8"><body style="font-family:system-ui;background:#1f1f21;color:#eee;padding:40px">home-itab 目录没就位：把 iTab 扩展解压到 <code>~/.aziya/home-itab/</code>（newtab.html 必须在其中），然后重启应用。</body>')
        return
      }
      const ext = pathMod.extname(file).toLowerCase()
      res.writeHead(200, { 'Content-Type': contentTypeByExt(ext) })
      res.end(fs.readFileSync(file))
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('read failed: ' + String((e as Error)?.message || e))
    }
    return
  }
  // -1: 鉴权门 —— OPTIONS 预检与公开探针 /api/health 免 token
  if (path !== '/api/health') {
    const t = tokenFromRequest(req)
    if (!tokenMatches(t, EXPECTED_TOKEN)) {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'unauthorized', message: 'missing or invalid token' }))
      return
    }
  }
  // Agent 自测实验页：webview 导航带不了 Authorization 头，用 ?token= 与全局鉴权同一条口；（与头像图片同一条通道）；只回一份固定 HTML，不读盘、不反射查询参数
  if (req.method === 'GET' && path === '/api/browser-selftest/lab') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(BROWSER_SELFTEST_LAB_HTML)
    return
  }
  const q = url.searchParams

  // GET /api/agent-default-model —— DSH(DeepSeek harness) 默认模型的唯一读取口。
  // 真相源在 harness 的 cordis.patch.yml（agent-default-model 段），本仓不写死模型名；
  // 官方升级改那行 -> 这里 TTL 到期后自动跟随。读不到返回 source='fallback' 如实标注。
  if (req.method === 'GET' && path === '/api/agent-default-model') {
    return send(res, 200, { ok: true, ...readDshDefaultModel() })
  }

  // `POST /api/logs/ui` —— 界面日志落盘统一口（2026-12-04 补上缺失的路由：前端 addExecutionLog 的文件 sink 与预检 persistLog 一直在 POST，本仓后端此前没人接 ⇒ dev 态这一路整条是死的）；body { entries: [...] } 逐行 JSONL 追加 <私有根>/logs/ui-YYYY-MM-DD.log；每条自带 page（工作流）/type/nodeId，不带 ts 的以服务器时刻为准
  if (path === '/api/logs/ui' && req.method === 'POST') {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      let entries: unknown[] = []
      try {
        const json = JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}')
        if (Array.isArray(json?.entries)) entries = json.entries
      } catch { /* 坏 body 按 0 条处理，不回 5xx 打脸写日志的人 */ }
      const root = pathMod.dirname(SESSIONS_ROOT)
      let written = 0
      for (const e of entries) {
        if (!e || typeof e !== 'object') continue
        const rec = e as Record<string, unknown>
        const tsNum = typeof rec.ts === 'number' ? rec.ts : (typeof rec.ts === 'string' && rec.ts ? new Date(rec.ts).getTime() : NaN)
        const now = Number.isFinite(tsNum) ? tsNum : undefined
        const { ts: _t, ...fields } = rec
        if (appendUiLog(root, fields, now as number | undefined)) written++
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: true, written }))
    })
    return
  }
  // `GET /api/logs/ui?date=YYYY-MM-DD&tail=N` —— 日志窗拉文件存量（后端直写的预检/技能扫描只落文件、不经跨窗广播，窗口不读文件就永远看不见；date 必须是 YYYY-MM-DD，防路径穿越）
  if (path === '/api/logs/ui' && req.method === 'GET') {
    const date = String(q.get('date') || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: 'bad date' }))
      return
    }
    const tail = Math.min(1000, Math.max(1, Math.trunc(Number(q.get('tail')) || 300)))
    const file = uiLogFileOf(pathMod.dirname(SESSIONS_ROOT))
    const fileForDate = pathMod.join(pathMod.dirname(file), `ui-${date}.log`)
    let rows: unknown[] = []
    try {
      const text = fs.existsSync(fileForDate) ? fs.readFileSync(fileForDate, 'utf-8') : ''
      const lines = text.split('\n').filter((l) => l.trim())
      for (const line of lines.slice(-tail)) {
        try { rows.push(JSON.parse(line)) } catch { /* 半行（写盘中被读到）跳过 */ }
      }
    } catch { rows = [] }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: true, date, rows }))
    return
  }

  // `DELETE /api/logs/ui?date=YYYY-MM-DD` —— 「清空」必须落到文件：只清界面内存的话，日志窗每 15 秒 tail 一次就把清掉的行又灌回来（2026-12-14 用户实拍：清空后仍显示两小时前的时间）
  if (path === '/api/logs/ui' && req.method === 'DELETE') {
    const date = String(q.get('date') || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: 'bad date' }))
      return
    }
    const ok = truncateUiLog(pathMod.dirname(SESSIONS_ROOT), date)
    res.writeHead(ok ? 200 : 500, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok, date }))
    return
  }

  // `GET /api/comfy/engine/last-run` —— 上一轮跑图的逐帧轨迹（只读诊断口）；用户只看到"卡住"），现场就彻底消失了，连"到底报没报错、卡在哪一颗"都无从查起；这里只记**最近一轮**的帧（带相对毫秒），不落盘、不含图内容，够答"它跑到哪、说了什么"
  if (path === '/api/comfy/engine/last-run' && (req.method === 'GET' || req.method === 'HEAD')) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(lastEngineRun || { note: '还没有跑过图（这一进程里）' }))
    return
  }
  // `POST /api/comfy/engine/prompt` —— 界面上按 ▶ 那一路的本地引擎落点；浏览器里的 executeGraph 跑到末端「储存图片」时，那片 Node 引擎叶它引不动（求值期就抛）；判据与三条边界（只收编译图 / 不回退提交 / 引擎起不来就点名）在 mock/routes-comfy-engine.ts
  if (path === '/api/comfy/engine/prompt' && req.method === 'POST') {
    // `?stream=1` = 走 SSE 逐帧回报「现在算到哪一颗」（界面那条 ▶ 用）；不带的调用方（MCP/机器面/既有锁）拿到的响应与旧版逐字节相同
    const wantStream = /[?&]stream=1(&|$)/.test(url.search || '')
    // 一颗的等待预算：默认 900 秒够图像链，但视频链里 `SelfLiftH3Sampler` 一颗就要二十几分钟；界面上就是「跑到一半说没就没」。调用侧可带 `?nodeTimeoutMs=`；不是目标值；真跑多久仍由引擎决定
    const nodeTimeoutMs = Math.min(14_400_000, Math.max(0, Math.trunc(Number(url.searchParams.get('nodeTimeoutMs')) || 0)))
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', async () => {
      const sendJson = (code: number, data: unknown): void => {
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(data))
      }
      // 对端走了就置 dead：后续帧静默丢弃，绝不让"浏览器关了标签"把后端带崩
      let dead = false
      // `start` 只有一个意思"这一轮开始了"：本层为了不让首帧黑屏抢发过一次，路由层验完图还会再发一次；⇒ 不去重的话，界面日志板上就是两条一模一样的"启动中"（实测出现过）
      let sentStart = false
      lastEngineRun = { startedAt: Date.now(), endedAt: null, nodes: 0, frames: [] }
      const frame = (f: unknown): void => {
        if (dead) return
        // 轨迹只留读数，不留图（帧里本来也只有 id/序号/耗时）。上限 400 帧：一次 30 步 × 多颗采样器的长图会到几百帧，超了就把开头挤掉（最新的最重要）
        try {
          const rec = lastEngineRun
          if (rec) {
            rec.frames.push({ t: Date.now() - rec.startedAt, ...(f as Record<string, unknown>) })
            if (rec.frames.length > 400) rec.frames.splice(0, rec.frames.length - 400)
            if ((f as { type?: string })?.type === 'done' || (f as { type?: string })?.type === 'error') rec.endedAt = Date.now()
          }
        } catch { /* 记录坏了不许影响这一轮 */ }
        if ((f as { type?: string } | null)?.type === 'start') {
          if (sentStart) return
          sentStart = true
        }
        try { res.write(`data: ${JSON.stringify(f)}\n\n`) } catch { dead = true }
      }
      if (wantStream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        })
        // 这段如果屏幕上没有字，用户看到的就是"点了没反应"。
        frame({ type: 'start' })
      }
      // 心跳：一颗 UNETLoader 装 10GB 模型能占几分钟，中间必须持续有字
      const startedAt = Date.now()
      const beatTimer = wantStream
        ? setInterval(() => frame({ type: 'beat', elapsedMs: Date.now() - startedAt }), 15_000)
        : null
      try {
        const eng = await import('../node-packages/common/comfy-engine.ts')
        const handled = await handleComfyEngineRoutes(
          {
            resolve: () => eng.resolveEngine(),
            run: async (graph, log, onNode, onBegin, onStep) => {
              if (lastEngineRun) lastEngineRun.nodes = Object.keys(graph || {}).length
              const split = eng.handOffTeLeg(graph)
              if (split.note) log(split.note)
              const r = await eng.runApiGraph(split.graph as Record<string, { class_type: string, inputs: Record<string, unknown> }>, {
                log,
                supplied: split.supplied,
                ...(nodeTimeoutMs ? { perNodeTimeoutMs: nodeTimeoutMs } : {}),
                // 界面上那一块日志板要看得见"现在算到哪一颗"—— 不接这一位，一次 5 分钟的跑图；在界面上就是"点了没反应"（这一族被点过名：机器面绿不等于界面能用）
                onNodeBegin: onBegin,
                onNode: (id, info) => {
                  log(`[本地引擎] ${info.index}/${info.total} ${info.classType}（节点 #${id}）· ${(info.ms / 1000).toFixed(1)}s`)
                  onNode?.(id, info)
                },
                // 采样步：KSampler 一颗能跑几十秒到几分钟，期间只有这一路读数在动；（ComfyUI 界面上那条会走的条就是采样步，不是"第几颗节点"）；这里**不写日志板**：8~30 步各打一行会把日志刷没，进度条本身才是那个读数
                onStep,
              })
              return { ok: r.ok, promptId: r.promptId, error: r.error, images: r.images, ran: r.ran, via: 'local-engine' }
            },
          },
          {
            method: req.method || 'POST', path, body: Buffer.concat(chunks), res,
            send: (_r, code, data) => sendJson(code, data),
            log: (m) => console.log('[comfy-engine]', m),
            ...(wantStream ? { streamFrame: frame } : {}),
          },
        )
        if (!handled) {
          const miss = { ok: false, error: '这条口没被认出来（路由判据改了？）', images: [], ran: 0, promptId: '', via: '' }
          if (wantStream) frame({ type: 'error', status: 404, result: miss })
          else sendJson(404, miss)
        }
      } catch (e) {
        const bad = { ok: false, error: `这一口自己坏了：${String((e as Error)?.message || e)}`, images: [], ran: 0, promptId: '', via: '' }
        if (wantStream) frame({ type: 'error', status: 500, result: bad })
        else sendJson(500, bad)
      } finally {
        if (beatTimer) clearInterval(beatTimer)
        if (wantStream) { try { res.end() } catch { /* 已断 */ } }
      }
    })
    return
  }

  // api/comfy/proxy/* → ComfyUI 上游（COMFY_UPSTREAM，缺省 comfyUpstreamBase()）；在 createServer 层分流 = 上下行字节直走 Buffer（handle 的 JSON 字符串通道对二进制有损；头像教训同源）；鉴权沿用上方 token 门，不豁免
  if (path.startsWith('/api/comfy/proxy/')) {
    const chunks = []
    let size = 0
    let tooLarge = false
    req.on('data', (c) => {
      if (tooLarge) return
      size += c.length
      if (size > MAX_ASSET_BYTES) { tooLarge = true; chunks.length = 0; return }
      chunks.push(c)
    })
    req.on('end', async () => {
      if (tooLarge) {
        res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' })
        return res.end(JSON.stringify({ ok: false, error: 'too_large', limit: MAX_ASSET_BYTES }))
      }
      try {
        // 自动拉起分流提取到 comfy-autostart.ts（纯逻辑可单测）——；上游不可达且回环 → 先拉起再重试转发；非回环绝不误起本机进程；失败按端点给人话/503；先定「这一轮打谁」再转发 —— 缺省 8190 会打到自家 llama-server 上；（K2 出不了图/报错指向错对象的真因，判据与来由见 comfy-proxy.ts 的 resolveComfyUpstream）
        const comfySettings = loadComfySettings()
        // extraCandidates = 我们自己拉起那台的记录 upstream（启动换过口的新实例就住那里，排最前）
        const recorded = recordedComfyUpstream()
        const picked = await resolveComfyUpstream({ configured: comfySettings.upstream, extraCandidates: recorded ? [recorded] : [] })
        const proxyReq = {
          method: req.method,
          subPathQuery: path.slice('/api/comfy/proxy'.length) + (url.search || ''),
          headers: req.headers,
          body: Buffer.concat(chunks),
        }
        // 自动拉起只在「打我们自己的那份运行时」（= 缺省上游）时才有意义：用户显式指的/探到的那台，起不了也不该由我们起（那是别人的进程，§0 硬规则）
        const out = picked.base === comfyUpstreamBase()
          ? await proxyWithAutostart(picked.base, proxyReq, comfySettings)
          : await forwardComfyProxy(picked.base, proxyReq)
        try { res.setHeader('X-Comfy-Upstream', `${picked.base} (${picked.source})`) } catch { /* 头已发出，忽略 */ }
        // 每次节点重渲染都重走「上游 webp 重编码 + 全量传输」（ComfyUI 原生前端带缓存头；是两端口观感差距的主因之一）。只缓存 GET /view 的 2xx 媒体响应；/prompt、/history；等动态端点维持 no-store。max-age=60 的 stale 窗口只影响「同名覆盖」罕见场景；上传/产物文件名天然随内容变，URL 变缓存自然失效
        const proxySubPath = path.slice('/api/comfy/proxy'.length).split('?')[0]
        const cacheableMedia =
          req.method === 'GET' &&
          out.status === 200 &&
          proxySubPath === '/view' &&
          /^(image|video)\//.test(String(out.contentType || ''))
        res.writeHead(out.status, {
          'Content-Type': out.contentType,
          'Cache-Control': cacheableMedia ? 'public, max-age=60' : 'no-store',
        })
        res.end(out.body)
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: 'proxy_internal', message: String((e && e.message) || e) }))
      }
    })
    req.on('error', () => { try { res.end() } catch { /* 连接已断 */ } })
    return
  }

  // 二进制上行（头像）必须**单独收 Buffer**。下方 JSON 通道用 `body += c`；字符串累加 —— Buffer 经隐式 utf8 转换是**有损**的（非法字节变 U+FFFD）；图片一旦走那条路，落盘就是坏图。故在 JSON 通道之前分流
  if (req.method === 'PUT' && isAvatarUploadPath(path)) {
    const declared = Number(req.headers['content-length'] || 0)
    if (declared > MAX_AVATAR_BYTES) {
      res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' })
      return res.end(JSON.stringify({ error: 'too_large', limit: MAX_AVATAR_BYTES }))
    }
    const chunks = []
    let size = 0
    let tooLarge = false
    req.on('data', (c) => {
      if (tooLarge) return
      size += c.length
      if (size > MAX_AVATAR_BYTES) { tooLarge = true; chunks.length = 0; return }
      chunks.push(c)
    })
    req.on('end', () => {
      if (tooLarge) {
        res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' })
        return res.end(JSON.stringify({ error: 'too_large', limit: MAX_AVATAR_BYTES }))
      }
      try {
        handleAvatarUpload(path, q, Buffer.concat(chunks), req.headers, res)
      } catch (e) {
        console.error('[mock] 头像上传异常:', e)
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, error: '内部错误: ' + String((e && e.message) || e) }))
        } else {
          try { res.end() } catch { /* 已响应 */ }
        }
      }
    })
    req.on('error', () => { try { res.end() } catch { /* 连接已断 */ } })
    return
  }

  // 附件二进制上行：**大文件不许走 base64 JSON**。512MB 视频 → 683MB 字符串；（`body += c` 无上限）→ Buffer.from 再解出 512MB，峰值 >1.5GB = 主进程 OOM = 整个应用崩；收字节的成本应当是 O(chunk) 而不是 O(1.5N)，做法与上面 avatar 那一段逐字同构；JSON 口仍保留给小程序/工具面（小的图够用），但那里另有一道上限
  if (req.method === 'POST' && path === '/api/knowledge/assets' &&
    /^application\/octet-stream/i.test(String(req.headers['content-type'] || ''))) {
    // 上限**按型**（与 kb-assets 写口同一对常量、同一个三目）：一张 300MB 的 .png 现在收流前就被拒；而不是先白吃 300MB 再在 writeKbAsset 里被判 too_large
    const cap = kbAssetCapOf(q.get('name') || '')
    const declared = declaredContentLength(req.headers['content-length'])
    if (declared > cap) {
      return sendUploadJson(res, 413, {
        ok: false, error: 'too_large', limit: cap,
        message: `这个文件超过附件口对这一型的 ${cap / 1024 / 1024}MB 上限`,
      })
    }
    // 收流状态机在 kb-assets 那片叶里（`makeUploadCollector`）：封顶那一刻只回一次 'overflowed'；此后每格 'discarded' —— 413 只在这里回一次，不会往已发送的响应上再 writeHead
    const up = makeUploadCollector(cap)
    req.on('data', (c) => {
      if (up.push(c) !== 'overflowed') return
      // 超限**当场收口**：chunked 时客户端没有 content-length，上面那道预检拿不到数；512MB 的流不能走完整条链路才回 413 —— 带宽与连接都白占；响应写完再 destroy：先保证客户端拿到原因，再断掉这条流
      sendUploadJson(res, 413, { ok: false, error: 'too_large', limit: cap, message: '这个文件超过附件口对这一型的上限' })
      res.on('finish', () => { try { req.destroy() } catch { /* 已经断了 */ } })
    })
    req.on('end', () => {
      if (up.overflowed) return // 已经回过 413 并断了流
      try {
        const name = q.get('name') || ''
        const r = writeKbAsset(GLOBAL_KB_ROOT, name, up.take(), q.get('folder') || '')
        if (!r.ok) {
          const status = r.error === 'too_large' ? 413 : r.error === 'denied' || r.error === 'bad_name' || r.error === 'empty' ? 400 : 500
          return sendUploadJson(res, status, { ok: false, error: r.error, message: r.message, name })
        }
        return sendUploadJson(res, 200, { ok: true, path: r.path, name: r.name, bytes: r.bytes })
      } catch (e) {
        return sendUploadJson(res, 500, { ok: false, error: 'io', message: String((e && e.message) || e) })
      }
    })
    req.on('error', () => { try { res.end() } catch { /* 连接已断 */ } })
    return
  }

  // 附件 JSON(base64) 口的**收流前**预算：那条通道是 `body += c` 无上限字符串累加；在 handle 里判「收完之后有多长」等于峰值已经付过（683MB 早进堆了）。content-length；是唯一能在收流前拿到的信号；chunked（无声明）过不了这一关，仍由 handle 里的长度判兜底
  if (req.method === 'POST' && path === '/api/knowledge/assets') {
    const declared = Number(req.headers['content-length'] || 0)
    if (declared > KB_ASSET_JSON_BASE64_MAX) {
      return sendUploadJson(res, 413, {
        ok: false, error: 'too_large', limit: KB_ASSET_JSON_BASE64_MAX,
        message: `这条 JSON 口只收 ${Math.round(KB_ASSET_JSON_BASE64_MAX / 1024 / 1024)}MB 的 base64；大文件请走二进制口（同一路径 + content-type: application/octet-stream，上限 ${KB_MEDIA_MAX_BYTES / 1024 / 1024}MB）`,
      })
    }
  }

  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    let json = {}
    try {
      json = body ? JSON.parse(body) : {}
    } catch {
      /* ignore */
    }
    // （一个畸形请求即可打挂 8787）。现在统一捕获 → 结构化 500，进程存活。
    try {
      handle(req.method, path, q, json, res, req)
    } catch (e) {
      console.error('[mock] 路由处理异常:', req.method, path, e)
      if (!res.headersSent) {
        send(res, 500, { ok: false, error: '内部错误: ' + String((e && (e as any).message) || e) })
      } else {
        try { res.end() } catch { /* 已响应，忽略 */ }
      }
    }
  })
})
  return server
}
