/**
 * vram-guard.ts — 显存协调器（，用户 2026-10-26 裁定「从根本上处理抢显存」）
 * ============================================================================
 * 场景：外部模型程序占着显存，我们自己这一边要加载自己的模型 ⇒ 两边一起装不下。
 * 裁定的口径：**显存占用过高 ⇒ 把外部的那个强制卸载掉，等我们运行完后再恢复回来。**
 *
 * 只协调我们认识的两族，其它程序绝不碰：
 *   · llama-server.exe 形状的外部进程 —— 能从命令行捕获完整 argv，**卸载 = 杀进程，
 *     恢复 = 按 argv 原样重启**（命令行判据：exe 名 llama-server(.exe)，且不在我们自己的槽表里）；
 *   · Ollama —— 走它自己的 `keep_alive: 0` 卸载口（按需自动重载，**不需要恢复账**）。
 *
 * 恢复纪律：记录一旦恢复过就从账上销账（不重复拉）；恢复失败的留账重试。
 * 本模块是叶子：进程枚举/杀/拉全部依赖注入，单测不碰真进程。
 */

export interface EvictedServer {
  pid: number
  exe: string
  /** 完整命令行（恢复 = 原样重启的那一份） */
  cmdline: string
  /** 可执行文件的完整路径（Win32_Process.ExecutablePath）—— 恢复时替换 argv 首Token：
   *  外部进程常以**相对名**启动（工作目录里有 exe），我们的恢复 cwd 不同，不补全路径必 ENOENT */
  exePath?: string
  /** 命令行的**拆解形态**（splitArgv 的结果）。恢复时改 argv[0] 再拼回 —— 不拿正则做字符串手术，
   *  否则带引号的 exe 路径会把紧随的第一个参数一起吃掉（见 splitArgv 注）。 */
  argv?: string[]
  port: number | null
  evictedAt: number
}

/** tasklist /FO CSV /NH 的一行 → pid（解析不动返回 null） */
export function parseTasklistPid(line: string): number | null {
  const m = /"[^"]+"\s*,\s*"?(\d+)"?/.exec(String(line || '').trim())
  if (!m) return null
  const pid = Number(m[1])
  return Number.isInteger(pid) && pid > 0 ? pid : null
}

/**
 * Windows 命令行 → argv 数组（只有双引号与空白有语义；反斜杠不转义）。
 * 为什么必须有这一支：命令行是**结构化数据的字符串化形态**，恢复时若拿正则去拆
 * （`replace(/^\s*"[^"]*"/,'')` 再删首 Token），带引号的 exe 路径会连带吞掉紧随其后的
 * 第一个参数 —— 实测 `"C:\…\llama-server.exe" --port 8091` 被重建成
 * `"C:\…\exe" 8091`，端口参数蒸发（恢复不出引擎的真因）。拆一次、拼一次，
 * 每个参数都还是它自己。
 */
export function splitArgv(cmdline: string): string[] {
  const s = String(cmdline || '')
  const out: string[] = []
  let cur = ''
  let quoted = false
  let touched = false
  for (const ch of s) {
    if (ch === '"') { quoted = !quoted; touched = true; continue }
    if (!quoted && /\s/.test(ch)) {
      if (touched) { out.push(cur); cur = ''; touched = false }
      continue
    }
    cur += ch
    touched = true
  }
  if (touched) out.push(cur)
  return out
}

/** argv → 命令行。含空白或 cmd 元字符（`& | < > ^ ( ) % !`）的参数加引号 ——
 *  这条命令行最终由 `spawn(..., {shell:true})` 交出去，一个叫 `a&b.gguf` 的模型文件
 *  不该把后半条命令变成另一件事。
 *  Windows 引号规则两头都要照顾（实测踩中）：
 *  ① 引号**前**的反斜杠要翻倍（`C:\models dir\` 收尾时，`\"` 会被当成转义引号，
 *     引号不闭合 ⇒ 后面所有参数都被吞进这一个参数）；
 *  ② 空参数必须写成 `""`，否则会凭空消失，把 `--mmproj "" --port 8091` 变成
 *     `--mmproj --port 8091`（`--port` 变成 `--mmproj` 的取值）。 */
const ARGV_NEEDS_QUOTE = /[\s"&|<>^()%!*?]/
export function joinArgv(argv: string[]): string {
  return argv
    .map((a) => {
      const s = String(a)
      if (!s) return '""' // 空参数：不写出来就等于没传
      if (!ARGV_NEEDS_QUOTE.test(s)) return s
      const body = s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')
      return `"${body}"`
    })
    .join(' ')
}

/** 命令行 → 是不是「外接推理服务」形状 + 它的端口（--port 后一位）。不是 ⇒ null。
 *  指纹两族（实战补）：llama-server.exe 与 **LocalEngine 自家的 ninfer-serve*.exe** ——
 *  用户 2026-10-26 实测：8091 上跑的就是 LocalEngine，旧指纹只认 llama-server ⇒ 协调器
 *  对真正占显存的那台视而不见（「帮他们解决卡壳」卡的就是这一格）。
 *  exe 取 argv[0]（不是 `split(/\s+/)[0]`）：装在 `C:\Program Files\…` 下的那种
 *  带引号路径，按空白切出来的是 `"C:`，永远匹配不上 —— 于是它既是真身又被当外人。 */
export function parseLlamaServerCmdline(cmdline: string): { exe: string; port: number | null } | null {
  const s = String(cmdline || '').trim()
  if (!s) return null
  const exe = splitArgv(s)[0] || ''
  if (!/^(?:.*[\\\/])?(?:llama-server(?:\.exe)?|ninfer-serve[^\\\/]*)$/i.test(exe)) return null
  const pm = /--port\s+(\d+)/.exec(s)
  const port = pm ? Number(pm[1]) : null
  return { exe, port: port && port > 0 ? port : null }
}

export interface GuardDeps {
  /** 枚举候选 pid（缺省 tasklist 全量按名过滤） */
  listPids?: () => Promise<number[]>
  /** pid → 命令行（缺省 wmic 那条；空串 = 拿不到，按「不是 llama-server」放行） */
  cmdlineOf?: (pid: number) => Promise<string>
  /** pid → exe 完整路径（恢复时补全 argv[0]；拿不到 = 恢复用原 argv 碰运气）。
   *  同步/异步都收：消费侧走 `Promise.resolve(...)`，注入方写哪一种都不会炸
   *  （从前写 `exePathOf(pid).catch(...)`，同步注入必抛 `TypeError: … .catch is not a function`）。 */
  exePathOf?: (pid: number) => Promise<string> | string
  kill?: (pid: number) => void
  /** 恢复 = 按 argv 原样重启（缺省 detached spawn） */
  spawnRestore?: (cmdline: string) => void
  now?: () => number
}

/** 外接推理服务的映像名族。⚠ tasklist /FO CSV 的行以**双引号**开头（"ninfer-serve-89.exe","63912",…），
 *  锚定 ^ 的正则永远匹配不上带引号的行（实测踩中：协调器空手而归的第二枚真因）——
 *  改为匹配 CSV 首字段的引号内映像名。 */
const GUARD_IMAGES = [/"(llama-server(?:\.exe)?|ninfer-serve[^"]*)"\s*,/i]

/** tasklist /FO CSV /NH 全文 → 外接推理服务的 pid 列表。
 *  ⚠ CSV 行以**双引号开头**（`"ninfer-serve-89.exe","63912",…`），锚定 `^` 的正则永远
 *  匹配不上带引号的行 —— 这是协调器「空手而归」的第二枚真因，所以过滤放在**行内任意位置**
 *  匹配首字段的引号内映像名。纯函数：喂一段真实 CSV 文本就能钉住（不必真跑 tasklist）。 */
export function pidsFromTasklistCsv(stdout: string): number[] {
  const pids: number[] = []
  for (const line of String(stdout || '').split(/\r?\n/)) {
    if (!GUARD_IMAGES.some((re) => re.test(line))) continue
    const pid = parseTasklistPid(line)
    if (pid) pids.push(pid)
  }
  return pids
}

async function defaultListPids(): Promise<number[]> {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  try {
    // 全量 CSV（不带 /FI：映像名族有两个，/FI 不吃通配），按名过滤
    const res = await promisify(execFile)('tasklist', ['/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 15000 })
    // ⚠ promisify(execFile) 解析的是 {stdout, stderr} 对象 —— String(对象) 会得到
    // "[object Object]" 一行，tasklist 的结果从未被解析（实测：协调器永远空手而归的真因）
    const stdout = String((res as { stdout?: string }).stdout ?? '')
    return pidsFromTasklistCsv(stdout)
  } catch {
    return [] // tasklist 没有匹配行时退出码非 0 = 「没有外部 llama-server」
  }
}

/**
 * 找出**外部** llama-server：进程名对、且 --port 不在我们自己的槽位上。
 * 拿不到命令行的不算（绝不凭进程名杀一个看不真身的进程）。
 */
export async function findExternalLlamaServers(
  ourPorts: number[],
  deps: GuardDeps = {},
): Promise<EvictedServer[]> {
  const listPids = deps.listPids || defaultListPids
  const cmdlineOf = deps.cmdlineOf || (async () => '')
  const exePathOf = deps.exePathOf || (async () => '')
  const ours = new Set(ourPorts.map(Number))
  const out: EvictedServer[] = []
  for (const pid of await listPids()) {
    const cmdline = await cmdlineOf(pid)
    const parsed = parseLlamaServerCmdline(cmdline)
    if (!parsed) continue
    if (parsed.port != null && ours.has(parsed.port)) continue // 我们自己的槽，不是外部
    // Promise.resolve 包一层：注入方给的可能是同步函数（server.ts 那条 execFileSync），
    // 直接 `.catch` 一个字符串 = TypeError，而这一抛会让整个「让显存」链在第一步就断掉
    // （Ollama 与我方聊天槽都还没轮到卸）—— 显存不够时生图必然抢卡。
    const exePath = await Promise.resolve(exePathOf(pid)).catch(() => '')
    out.push({ pid, exe: parsed.exe, cmdline, argv: splitArgv(cmdline), exePath: exePath || undefined, port: parsed.port, evictedAt: 0 })
  }
  return out
}

/**
 * 强制卸载外部 llama-server：捕获 argv → 杀 → 记账（恢复的依据）。
 * 返回实际逐掉的那些；一个都没找到 = 空表（正常）。
 */
export async function evictExternalLlamaServers(
  ourPorts: number[],
  deps: GuardDeps = {},
): Promise<EvictedServer[]> {
  const kill = deps.kill || ((pid: number) => { void pid })
  const now = deps.now || (() => Date.now())
  const found = await findExternalLlamaServers(ourPorts, deps)
  for (const rec of found) {
    try { kill(rec.pid) } catch { /* 已经退了 */ }
    rec.evictedAt = now()
  }
  return found
}

/**
 * Ollama 卸载：对每一颗**已加载**的模型发 keep_alive=0（Ollama 按需自动重载，无需恢复账）。
 * Ollama 没跑 = 空表，不报错（它不在场就没有抢占）。
 */
export async function unloadOllamaModels(
  baseUrl = 'http://127.0.0.1:11434',
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response> = (u, i) => globalThis.fetch(u, i),
): Promise<string[]> {
  const unloaded: string[] = []
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 2500)
    const ps = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/api/ps`, { signal: ctrl.signal })
    clearTimeout(timer)
    if (!ps.ok) return unloaded
    const j = await ps.json() as { models?: Array<{ name?: string; model?: string }> }
    for (const m of j?.models || []) {
      const name = String(m.name || m.model || '')
      if (!name) continue
      try {
        const ctrl2 = new AbortController()
        const timer2 = setTimeout(() => ctrl2.abort(), 5000)
        await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/api/chat`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: name, keep_alive: 0, messages: [] }),
          signal: ctrl2.signal,
        })
        clearTimeout(timer2)
        unloaded.push(name)
      } catch { /* 单颗失败不挡下一颗 */ }
    }
  } catch { /* Ollama 不在场 */ }
  return unloaded
}

/**
 * 恢复账：逐条按 argv 原样重启，恢复成功的销账，失败的留账（下次再试）。
 * exe 以**相对名**启动过的（外部 cwd 里有 exe），恢复时用捕获的 exePath 替换 argv[0] ——
 * 我们的 cwd 不同，不补全路径 spawn 必 ENOENT（2026-10-26 LocalEngine 实测）。
 * 替换只动 argv[0]，其余参数逐字保留：`--port 8091` 这类必须原样回到它自己那一格
 * （从前用正则删两次首 Token，带引号的路径会把 `--port` 一起吃掉 —— 恢复出来的引擎换了端口）。
 * `pending` 由宿主持有（server.ts 的模块级账），本模块只做纯消费。
 */
/** 恢复成功的一条：命令行 + 端口。**端口必须随结果一起交回** —— 宿主拿它去探 /health
 *  判断「起来了没有」；只交命令行，`r.port` 恒 undefined，等待循环会整段空转后谎报就绪。 */
export interface RestoredServer { cmdline: string; port: number | null }

export function restoreEvicted(
  pending: EvictedServer[],
  deps: GuardDeps = {},
): { restored: RestoredServer[]; kept: EvictedServer[] } {
  const spawnRestore = deps.spawnRestore || ((cmdline: string) => {
    void cmdline
    throw new Error('spawnRestore 未注入（宿主必须给真实现）')
  })
  const restored: RestoredServer[] = []
  const kept: EvictedServer[] = []
  for (const rec of pending) {
    try {
      let cmdline = rec.cmdline
      if (rec.exePath) {
        const argv = rec.argv?.length ? [...rec.argv] : splitArgv(rec.cmdline)
        if (argv.length) {
          argv[0] = rec.exePath
          cmdline = joinArgv(argv)
        }
      }
      spawnRestore(cmdline)
      restored.push({ cmdline, port: rec.port })
    } catch {
      kept.push(rec)
    }
  }
  return { restored, kept }
}
