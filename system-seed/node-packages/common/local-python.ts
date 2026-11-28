/**
 * common/local-python.ts — 「用我们自己的进程跑一支引擎脚本」那一片叶（两侧共读的判据只在这里有一份）
 * ============================================================================
 * 为什么单独一片：③ 姿态（`aziya-dwpose.py`）与 ⑤ 放大（`aziya-vosr2.py`）是同一种东西 ——
 * 我们拉起他那台带 torch 的 python、跑我们仓库里的脚本、按**同一份 stdout 协议**拿结果。
 * 那份协议（"最后一行带 ok 的 JSON"）与那段 spawn/超时/取原话，各写一遍就是第二份真相
 * （2026-10-10 这一天在同一族上撞过三次：逗号拆法两份、拼装两份、卸载格两份）。
 *
 * 协议一条（两支脚本都照它写）：
 *   stdout 的**最后一条**能解析且带 `ok` 的 JSON 就是结果 —— torch / cv2 / comfy 的加载日志
 *   都往 stdout 打，取第一条会拿到噪声，取整坨会解析失败。
 *   失败 `{ok:false,error:"…"}` ⇒ 本模块把那句原话带回调用侧，**不替它编原因**。
 */
// ⚠ **默认 import**，不是 `{ spawn }`：这一片叶会被执行器图动态 import 进打包图，
// 而命名 import 会让 rollup 当场报 `"spawn" is not exported by "__vite-browser-external"`（build 直接红）。
// 默认 import  tolerated，且只在真取 `cp.spawn` 那一刻才需要 Node —— 浏览器侧永远不会调到这里
// （判据与实例见 src/tests/unit/client-graph-node-imports.test.ts 的第 ⑤ 组）。
import cp from 'node:child_process'

/** 从一坨 stdout 里取最后一条能解析且带 `ok` 的 JSON（见文件头那条协议） */
export function lastJsonLine(text: string): Record<string, unknown> | null {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]
    if (!l.startsWith('{') || !l.endsWith('}')) continue
    try {
      const v = JSON.parse(l) as Record<string, unknown>
      if (v && typeof v === 'object' && v.ok !== undefined) return v
    } catch { /* 不是那一行，继续往上找 */ }
  }
  return null
}

export interface PythonScriptRun {
  ok: boolean
  /** 脚本回的那条 JSON（失败时也有：里面是原话） */
  payload: Record<string, unknown>
  /** 本模块这一侧的失败（起不来 / 超时 / 没回协议行）—— 与脚本自己报的 error 分开两格 */
  spawnError: string
  stderrTail: string
}

/**
 * 真跑一支脚本。`spawnImpl` 是给锁留的注入位（测试不许真起他那台 python：冷启十几秒、还要吃显存，
 * 但**行为**要能钉），与 `llama-runtime` / `local-pose` 同一手法。
 * 参数走 argv 而不是 stdin：两支脚本两种都收，而 argv 不经 shell ⇒ 中文路径不会被啃。
 */
export function runPythonScript(
  spec: { python: string, scriptPath: string, payload: Record<string, unknown> },
  opts: { spawnImpl?: typeof cp.spawn, timeoutMs?: number, label?: string } = {},
): Promise<PythonScriptRun> {
  const timeoutMs = opts.timeoutMs ?? 420_000
  const label = opts.label || '本地引擎'
  const spawnFn = opts.spawnImpl || cp.spawn
  return new Promise((resolve) => {
    let out = ''
    let err = ''
    let settled = false
    let child: ReturnType<typeof cp.spawn>
    const failSpawn = (msg: string): void => {
      resolve({ ok: false, payload: {}, spawnError: msg, stderrTail: '' })
    }
    try {
      child = spawnFn(spec.python, [spec.scriptPath, JSON.stringify(spec.payload)], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: { ...process.env, PYTHONUNBUFFERED: '1' },
      })
    } catch (e) {
      failSpawn(`起不了那台 python：${String((e as Error)?.message || e)}`)
      return
    }
    const done = (r: PythonScriptRun): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(r)
    }
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch { /* 已经退了 */ }
      done({
        ok: false, payload: {},
        spawnError: `等了 ${Math.round(timeoutMs / 1000)} 秒${label}还没回话（第一次载 torch 与权重确实慢，也可能在报显存不够 —— 真因在它自己的输出里，本模块不替它编）`,
        stderrTail: '',
      })
    }, timeoutMs)
    child.stdout?.on('data', (b: Buffer) => { out += b.toString('utf8') })
    child.stderr?.on('data', (b: Buffer) => { err += b.toString('utf8') })
    child.on('error', (e: Error) => done({ ok: false, payload: {}, spawnError: `起不了那台 python：${e?.message || String(e)}`, stderrTail: '' }))
    child.on('close', (code: number | null) => {
      const j = lastJsonLine(out)
      if (!j) {
        const tail = String(err || out || '').trim().split(/\r?\n/).slice(-3).join(' / ')
        done({ ok: false, payload: {}, spawnError: `${label}没回一条能解析的结果（退出码 ${code}）`, stderrTail: tail || '(无输出)' })
        return
      }
      done({ ok: j.ok === true, payload: j, spawnError: '', stderrTail: '' })
    })
  })
}

/** 把脚本回的失败原话拼成一句给人看的话（原话在前，退出码/噪声在后） */
export function pythonScriptError(r: PythonScriptRun): string {
  const said = String(r.payload?.error || '').trim()
  if (said) return said
  if (r.spawnError) return r.stderrTail ? `${r.spawnError}：${r.stderrTail}` : r.spawnError
  return `${r.spawnError || '本地引擎失败'}`
}
