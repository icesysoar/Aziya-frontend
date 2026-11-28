/**
 * preview-tools.ts — serve_preview：把「起一个本地预览」收进聊天工作流（对齐 Trae open_preview 族）。
 * 补的是缺少的第一环：dist/ 起成可打开地址 + 关得掉；browser_open/console 已有。
 * 三条边界：① 只绑回环（listen 127.0.0.1；对外=发布，是另一张卡）；② 路径边界用 fs-common.assertWithinSandbox
 * （先 realpath，不写第二份「在不在根内」）；③ 服务器句柄挂 jobs-registry 一条 job（job_list/output/kill 都看得见）。
 * 不标 dangerous：不改盘、不出本机网络；readonly=false（确实占了一个端口）。
 */
import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
import { jobAppend, jobMark, jobRegister, type AgentJob } from '../../task/core/task-jobs-registry.ts'
import { assertWithinSandbox } from '../../../src/core-fs-common.ts'
/** 一个 job id 对应一台正在监听的预览服务器（进程内注册表；关掉即从这张表里摘掉） */
interface PreviewHandle {
  close: () => void
  url: string
  root: string
}
const previews = new Map<string, PreviewHandle>()

/** 现在一共有几台预览在监听（测试与清场核对用；不暴露句柄本体） */
export function previewCount(): number {
  return previews.size
}

const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', wasm: 'application/wasm',
  map: 'application/json; charset=utf-8', xml: 'text/xml; charset=utf-8',
}

/** 按扩展名给 content-type；认不出的一律 octet-stream（不猜成 text/html，那会让浏览器当页面渲染） */
export function previewMimeOf(file: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(file || ''))
  return m ? (MIME[m[1].toLowerCase()] || 'application/octet-stream') : 'application/octet-stream'
}

/**
 * 请求路径**能不能拿去拼盘上路径**。拒绝的是形状而不是"我帮你规范化"：
 * 一个带 `..` 或反斜杠的请求要么是攻击要么是拼错，两种都该被点名，而不是被悄悄改写。
 * ⚠ 这里判的是**URL 已解码之后**的那一串，所以 `%2e%2e` 在更早的解码步就落进来了。
 */
export function isSafeRequestPath(decoded: string): boolean {
  const s = String(decoded || '')
  if (!s) return false
  if (s.includes('\0') || s.includes('\\')) return false
  if (!s.startsWith('/')) return false
  return s.split('/').every((seg) => seg !== '..')
}

/** 端口从哪来：只接受 0（交给系统挑）或 1024–65535；别的形状一律不接 */
export function normalizePreviewPort(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return 0
  const n = Number(raw)
  if (!Number.isInteger(n)) return null
  if (n === 0) return 0
  if (n < 1024 || n > 65535) return null
  return n
}

/** 目录 → 起服务（拆出来是给锁一个"真起真关"的口子，工具面只管参数与回包） */
async function startPreviewServer(opts: { root: string; port: number }): Promise<{ url: string; close: () => void }> {
  const http = await import('node:http')
  const fs = await import('node:fs')
  const path = await import('node:path')
  const rootAbs = path.resolve(opts.root)
  // ⚠ Windows 上 `realpath` 会把 `C:\Users\ADMINI~1\…` 这种短名换成长名 —— 于是**两侧必须在同一坐标系里比**：
  // 只把 target 拿去 realpath 而根还是短名，合法文件会被判成越界（第一版就在这里把 200 读成了 403，
  // 而那条越界例反而"过了"，因为它断的是"不是 200"）。所以这里根与 target 各 realpath 一次再交给那把尺。
  let rootReal = rootAbs
  try { rootReal = await fs.promises.realpath(rootAbs) } catch { /* 读不到就用解析过的绝对路径，判据不变 */ }
  const server = http.createServer((req, res) => {
    const reply = (code: number, body: string, headers: Record<string, string> = {}): void => {
      res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers })
      res.end(body)
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { reply(405, '405 只读预览：只接受 GET/HEAD'); return }
    let decoded = ''
    try {
      decoded = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname)
    } catch { reply(400, '400 URL 无法解码'); return }
    if (!isSafeRequestPath(decoded)) { reply(400, '400 请求路径形状非法（含 .. 、反斜杠或空字节）'); return }
    const rel = decoded.replace(/^\/+/, '')
    // 候选路径是**从那块规范化过的根**拼出来的：不存在的文件也要落在同一个坐标系里，
    // 否则它会被那把尺判成越界（Windows 短名↔长名），一个"预览里还没生成"的东西读起来像攻击。
    const candidate = path.resolve(rootReal, rel === '' || decoded.endsWith('/') ? path.join(rel, 'index.html') : rel)
    void (async () => {
      // 先 realpath 再交给**那把唯一的尺**：根里放一个指向外面的符号链接，
      // 只比字符串前缀是拦不住的（assertWithinSandbox 用的也是 resolve，不是 realpath，
      // 所以这一层的 realpath 是把"链接指向哪"变成判据的输入，而不是新造一份判断）
      let target = candidate
      try { target = fs.existsSync(candidate) ? await fs.promises.realpath(candidate) : candidate } catch { /* 不存在就走下面的 404 */ }
      try {
        await assertWithinSandbox(target, rootReal, 'serve_preview')
      } catch (e) {
        reply(403, `403 越界拒绝：${String((e as Error)?.message || e)}`)
        return
      }
      fs.stat(target, (err, st) => {
        if (err || !st.isFile()) { reply(404, `404 预览根下没有这个文件：/${rel}`); return }
        res.writeHead(200, {
          'content-type': previewMimeOf(target),
          'content-length': String(st.size),
          'cache-control': 'no-store',
        })
        if (req.method === 'HEAD') { res.end(); return }
        const stream = fs.createReadStream(target)
        stream.on('error', () => { try { res.destroy() } catch { /* 已经断了就是断了 */ } })
        stream.pipe(res)
      })
    })()
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.once('listening', () => { resolve() })
    server.listen(opts.port, '127.0.0.1')
  })
  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0
  const url = `http://127.0.0.1:${port}/`
  return {
    url,
    close: () => { try { server.closeAllConnections?.(); server.close() } catch { /* 关了就是关了 */ } },
  }
}

/** 关掉某个 job 名下的预览（不导出去：`job_kill` 走的正是挂在 child 上的那一句，外面不该有第二条关法） */
function stopPreview(jobId: string): boolean {
  const h = previews.get(String(jobId || ''))
  if (!h) return false
  h.close()
  previews.delete(String(jobId || ''))
  return true
}

/** 起预览那条共用的腿给调用方的结构化结果（措辞只有一份，见 `formatPreviewNotice`） */
interface PreviewUp { url: string; jobId: string; root: string }
type PreviewStart = ({ ok: true } & PreviewUp) | { ok: false; error: string }

/**
 * 真正把目录起成预览的那一条实现 —— `serve_preview` 与 `preview_check` 共用。
 * 拆成函数而不是让第二件工具去调第一件：那会把"读数"当"事实"再解一遍（从自己写的文案里
 * 正则抠端口，是本仓点名的那种自我循环）。
 */
async function bringUpPreview(args: Record<string, unknown>, ctx?: ToolExecutionContext): Promise<PreviewStart> {
  const fail = (error: string): PreviewStart => ({ ok: false, error })
  const fs = await import('node:fs')
  const path = await import('node:path')
  const rawDir = String(args.dir ?? '').trim()
  if (!rawDir) return fail('dir 不能为空（要给一个目录，比如 dist）')
  const port = normalizePreviewPort(args.port)
  if (port === null) return fail(`port "${String(args.port)}" 不接受 —— 要么不填（系统挑空闲端口），要么是 1024–65535 的整数`)
  const rootAbs = path.resolve(ctx?.cwd || process.cwd(), rawDir)
  let st: { isDirectory: () => boolean }
  try {
    st = await fs.promises.stat(rootAbs)
  } catch {
    return fail(`预览目录读不到：${rootAbs}（相对路径是按会话工作目录解析的；先确认它存在，或改用绝对路径）`)
  }
  if (!st.isDirectory()) return fail(`${rootAbs} 不是目录 —— 预览只起目录，不起单个文件`)
  // 会话给了工作目录 ⇒ 预览根必须在里面（这一句用**现成的那把尺**，不在这儿再写一份包含判断）。
  // 没给工作目录时不假装限制：那是 量到的同一条事实，沙箱此刻没有承载物。
  try {
    await assertWithinSandbox(rootAbs, ctx?.cwd, 'serve_preview')
  } catch (e) {
    return fail(String((e as Error)?.message || e))
  }
  const job: AgentJob = jobRegister({
    command: `serve_preview ${rawDir}`,
    description: `本地预览 ${path.basename(rootAbs) || rootAbs}（只绑 127.0.0.1）`,
    sessionId: ctx?.sessionId,
    cwd: rootAbs,
    agentId: ctx?.agentId,
    callId: ctx?.callId,
  })
  let srv: { url: string; close: () => void }
  try {
    srv = await startPreviewServer({ root: rootAbs, port })
  } catch (e) {
    const msg = String((e as Error)?.message || e)
    jobMark(job, { status: 'failed', exitCode: 1, endedAt: Date.now() })
    jobAppend(job, 'stderr', `起监听失败：${msg}`)
    return fail(`起不了预览服务器：${msg}` + (/EADDRINUSE/.test(msg) ? `（端口 ${port} 已被占着；不填 port 让系统挑一个空闲的）` : ''))
  }
  const up: PreviewUp = { url: srv.url, jobId: job.id, root: rootAbs }
  previews.set(job.id, { close: srv.close, url: srv.url, root: rootAbs })
  // 句柄挂在**这条 job**上：`job_kill` 走的就是它。收尾刻意写两笔 ——
  // 这一处只说"服务器确实关掉了"（并留一行可读的账），终态那一步归 `job_kill` 自己判
  // （它那条纪律是"没确认杀掉就不许标 killed"，两个写者抢同一格就会把那句抢掉）。
  jobMark(job, {
    child: {
      kill: () => {
        const ok = stopPreview(job.id)
        if (ok) jobAppend(job, 'stdout', `closed ${up.url}（监听已收回，端口不再被这次会话占着）`)
        return ok
      },
    },
  })
  jobAppend(job, 'stdout', `listening ${up.url} root=${rootAbs}`)
  return { ok: true, ...up }
}

/**
 * 那一格读数只写一份：两件工具端出去的都是同几行。
 * `collected` 给 true 时**去掉最后那句"你可以去开页收报错"** —— `preview_check` 已经把这一段做完了，
 * 再指一遍就是让模型去重复它刚做完的动作（而且它读起来像"这次没收到"）。
 */
function formatPreviewNotice(u: PreviewUp, opts: { collected?: boolean } = {}): string {
  const lines = [
    `Preview is up: ${u.url} — serving ${u.root} (loopback only, read-only).`,
    `Registered as background job ${u.jobId}: stop it with job_kill(job_id="${u.jobId}"); job_list and job_output read it like any other background task.`,
  ]
  if (!opts.collected) lines.push('To collect page errors from it: browser_open/navigate to that URL, then browser_console.')
  return lines.join('\n')
}

/** serve_preview —— 把盘上一个目录起成本地预览地址（只绑 127.0.0.1，落进后台任务那张账） */
export const servePreviewTool: AgentTool = {
  name: 'serve_preview',
  description:
    'Serve a local directory over http on the loopback interface only, so the session can open it and read the ' +
    'browser console. It registers a background job: job_list shows it, job_output shows the listening line, and ' +
    'job_kill stops it — the port is never left owned by nobody. Requests are read-only and confined to that ' +
    'directory (a path that escapes it is refused with the sandbox reason). Requires a directory (e.g. a build ' +
    'output); use preview_check to also open it and bring back the console output.',
  parameters: {
    type: 'object',
    properties: {
      dir: { type: 'string', description: '要预览的目录（绝对路径，或相对会话工作目录），例如 dist / src' },
      port: { type: 'integer', description: '想钉住的端口（1024–65535）；不填就交给系统挑一个空闲端口' },
    },
    required: ['dir'],
  },
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const r = await bringUpPreview(args, ctx)
    if (!r.ok) return { __isError: true, __text: `ERROR: ${r.error}` }
    return { __text: formatPreviewNotice(r) }
  },
}

/** 等一拍的缺省与上限（对面那件叫 `open_preview_and_wait_for_error`：不等就收不到异步报错，等太久就是占着一个工具轮次） */
export const PREVIEW_SETTLE_MS_DEFAULT = 4000
export const PREVIEW_SETTLE_MS_MAX = 20_000

/** 等多久：没给就走缺省；给了但不是正数就点名拒（不替调用方猜一个方向） */
export function normalizeSettleMs(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return PREVIEW_SETTLE_MS_DEFAULT
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) throw new Error(`settle_ms 要的是"等多久（毫秒）"，收到「${String(raw)}」`)
  return Math.min(Math.floor(n), PREVIEW_SETTLE_MS_MAX)
}

/**
 * preview_check —— 把对面那条链一次端齐：起预览 → 开页 → 等一拍 → 把控制台原文收回来。
 *
 * 为什么要有这一件（而不是让模型自己串三步）：串三步本身没错，错的是**没有人等那一拍**——
 * 页面是异步加载的，`browser_open` 之后立刻 `browser_console` 读到的经常是一条都没有，
 * 而那读起来就像"页面没报错"。对面把这一拍做成了工具（`open_preview_and_wait_for_error`），
 * 就是为了让"没有读数"和"没有报错"不混成一件事（本仓 §1.6 同一条）。
 *
 * ⚠ **危险档与联网档是从链条里最贵的那一步继承的**：`browser_open` 自己标了 dangerous 与
 *    requiresNetwork。这一件如果都不标，就等于开了一条**绕开那两档的路**——
 *    模型（或外部进程）不用过批准就能开页发请求。档位只许往严了走，不许为了省事往松里走。
 *
 * 浏览器那一头接不上时（宿主没注册、会话没起来、动作被拒），回包里**明写"报错那一格没有读数"**，
 * 而不是留一个看起来像"零条错误"的空清单 —— 空清单会被读成"干净"，那是假话。
 */
export const previewCheckTool: AgentTool = {
  name: 'preview_check',
  description:
    'Serve a local directory on loopback, open it in the browser session, wait a settle window, then bring back the ' +
    'page console output verbatim. Use it to answer "这个构建产物打开来到底有没有报错" in one call. The preview stays ' +
    'up as a background job (job_kill stops it). If the browser leg cannot run, the reply says there is NO reading — ' +
    'an absent reading is not a clean page. Dangerous and network-gated on purpose: it opens a page and issues requests.',
  parameters: {
    type: 'object',
    properties: {
      dir: { type: 'string', description: '要预览并打开的目录（绝对路径，或相对会话工作目录）' },
      port: { type: 'integer', description: '想钉住的端口（1024–65535）；不填就交给系统挑' },
      settle_ms: { type: 'integer', description: `开页之后等多久再收控制台（缺省 ${PREVIEW_SETTLE_MS_DEFAULT}，上限 ${PREVIEW_SETTLE_MS_MAX}）` },
    },
    required: ['dir'],
  },
  dangerous: true,
  requiresNetwork: true,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    let settle: number
    try {
      settle = normalizeSettleMs(args.settle_ms)
    } catch (e) {
      return { __isError: true, __text: `ERROR: ${String((e as Error)?.message || e)}` }
    }
    const up = await bringUpPreview(args, ctx)
    if (!up.ok) return { __isError: true, __text: `ERROR: ${up.error}` }
    // 回传按 `KEY = 原文` 逐格摊开，而不是把整份 outputs 再 JSON.stringify 一遍：
    // LOGS 那一格里本来就是一段 JSON 串，套两层转义后模型要先把反斜杠读掉才能看到报错原文
    // （动作面那侧的读数形状一直是 `TEXT = …` / `LOGS = …` 这一族，这里跟着同一形状走）
    const relay = (label: string, out: unknown): string => {
      const rows: string[] = []
      if (out && typeof out === 'object' && !Array.isArray(out)) {
        for (const [k, v] of Object.entries(out as Record<string, unknown>)) {
          let s = ''
          try { s = typeof v === 'string' ? v : JSON.stringify(v) } catch { s = '[无法序列化]' }
          if (s.length > 6000) s = `${s.slice(0, 6000)}…（${k} 截到 6000 字符，全文再用 browser_console 读一次）`
          rows.push(`${k} = ${s}`)
        }
      } else rows.push(String(out))
      return `${label}: ${rows.join('\n') || '(这一格没有内容)'}`
    }
    try {
      const { runAutomation } = await import('../../automation/core/automation-host.ts')
      const opened = await runAutomation('auto.browser_open', { url: up.url, headless: 'yes' })
      await new Promise((r) => setTimeout(r, settle))
      // 会话号只转**上一步真回了的那一格**。⚠ 键名是实测来的：`routes-automation.ts:485` 那一份契约
      // 回的是**大写 `SESSION`**（离盘 e2e 就是靠这个照出来的 —— 第一版只认小写 `session`，
      // 于是真路径上会话号被悄悄丢掉，而 `browser_console` 拿空会话回的是 `ok:false` + `LOGS: []`，
      // 读起来就像"页面一条报错都没有"）。大小写都认一遍，认不出就不带这一格、让它走降级那支。
      const sessKey = Object.keys(opened || {}).find((k) => /^session$/i.test(k)) || ''
      const sess = String(opened?.[sessKey] ?? '').trim()
      const logs = await runAutomation('auto.browser_console', sess ? { session: sess } : {})
      return {
        __text: [formatPreviewNotice(up, { collected: true }), relay('browser_open', opened), ` waited ${settle}ms`, relay('browser_console', logs)].join('\n'),
      }
    } catch (e) {
      return {
        __text: [
          formatPreviewNotice(up),
          `Browser leg did not run: ${String((e as Error)?.message || e)}`,
          '这一格**没有读数**（不是"页面没有报错"）：预览还挂着，浏览器那一头接上之后用 browser_console 再收一次。',
        ].join('\n'),
      }
    }
  },
}


/** 只给锁与清场核对用：现在挂着的 job id（不导句柄本体，免得外面绕过 job_kill 直接 close） */
export function previewJobIds(): string[] {
  return [...previews.keys()]
}
