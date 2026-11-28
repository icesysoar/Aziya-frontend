/**
 * comfy-python.ts — ComfyUI Python 运行时探测（纯探测 · 可单测 · 不 spawn 服务）
 * ============================================================================
 * 为什么需要它（2026-09-25 用户定标「让项目能独立启动，不再手动开 Comfy-Desktop」）：
 *   项目要自己拉起本机已装的 ComfyUI，第一步是找到**能跑 torch 的 Python**。
 *   实测陷阱：Comfy-Desktop 主安装旁的 `standalone-env\python.exe` **没有 torch**
 *   （`ModuleNotFoundError: No module named 'torch'`）—— 只看文件存在就会选中它，
 *   故候选必须过三层校验（存在 → venv 形状含 torch 目录 → 真 import torch 深探）。
 *
 * 候选顺序（与 resolveComfyRoot 的「env > settings > default」口径同构）：
 *   COMFY_PYTHON(env) > settings.pythonPath > <root>\.venv\Scripts\python.exe
 *   > <root>\..\standalone-env\python.exe > <root>\python_embeded\python.exe > PATH python
 *
 * 深探（probeTorch）会真启动 python（冷启 5-15 秒）且 spawnSync 阻塞事件循环 ——
 * 故按 python 路径缓存、且仅「启动路径」与显式 ?deep=1 才跑；日常 status 只走快检。
 * ============================================================================
 */
import fs from 'node:fs'
import pathMod from 'node:path'
// 默认导入而不是 `import { spawnSync }`：这一片被 `common/comfy-engine.ts` 静态引着，而那一叶在
// 前端模块图里 ⇒ vite 会把 `node:child_process` 换成浏览器替身，**具名**导入当场 build 崩
// （"spawnSync is not exported by __vite-browser-external"），默认导入只是拿到一个空壳对象，
// 浏览器侧永不调用到下面的 probeTorch（与 runtime-data 的 isNode 窄替身同一条形状，2026-10-19 实测）。
import childProcess from 'node:child_process'
// 根的口径只在 runtime-data 一处（它同时管 AZIYA_DATA_ROOT / PRIVATE_ROOT 两个覆盖口）
import { PRIVATE_ROOT } from '../../../src/core-runtime-data.ts'
export type ComfyPythonSource = 'env' | 'settings' | 'venv' | 'standalone' | 'embeded' | 'path'

export interface ComfyPythonCandidate {
  python: string
  source: ComfyPythonSource
}

export interface ComfyPythonResolution {
  /** python 可执行文件路径（与前端 ComfyPythonInfo.path 对齐） */
  path: string
  source: ComfyPythonSource
  exists: boolean
  /** 快检：该 python 所在 venv 的 site-packages 下有 torch 目录（standalone-env 陷阱在此暴露） */
  torchDir: boolean
  /** 深探结论（仅 opts.deep 或启动路径回填） */
  verified?: { ok: boolean; version?: string; error?: string }
}

/**
 * 子 python 的暂存落点（用户工作区 `.aziya/.tmp/`；打包态不能落只读的 PROJECT_ROOT）。
 * 单独一个函数是为了让「设哪几格环境变量」与「落在哪」不两处各拼一份路径。
 */
export function comfyScratchDir(root: string = PRIVATE_ROOT): string {
  return pathMod.join(root, '.tmp', 'comfy-temp')
}

/**
 * 子进程环境：剥离会让 venv 被绕过的变量，并把 TMP/TEMP 换成**应用自己建的**目录。
 * PYTHONHOME/PYTHONPATH 一旦指向别的安装，venv 的 site-packages 被跳过 = 表现为「torch 找不到」。
 * 不复用 launcher-core.childEnv()（那个面向 esbuild 打包且差集不同）。
 *
 * ★ 为什么要自己设 TEMP（2026-10-08 实测）：继承来的 `%TEMP%` 在**受管进程树**里写不进去 ——
 * 同一件事在闸那侧早就撞过并留了判据（`src/scripts/commit-gate.ts` 的 `vitestEnv` 上方那段：
 * 「fs-shim 拒写系统 Temp ⇒ 把 TMP/TEMP 指到仓内，EPERM 根除」）。当时只修了跑测试那一条腿，
 * **拉起 ComfyUI 这一条腿没修**，于是后果不是「慢一点」而是 ComfyUI 根本起不来：
 * python 在 `import torch` → `dill/session.py:25` 执行 `tempfile.gettempdir()`，
 * 所有候选目录都写不进就当场抛
 * `FileNotFoundError: [Errno 2] No usable temporary directory found in [...]`
 * 并退出，而画布那一格只写着「正在抽姿态…」（它在等一个永远不会就绪的上游）。
 * 实测凭据：`.aziya/comfy-launch.log` 里那一条 traceback，以及 `/api/comfy/status` 报
 * `running:false` 而机器上一个 python 都没有。
 *
 * 建不出来或写不进 ⇒ **不设这一格**、照旧继承：拿一个不存在的目录当 TEMP 等于把同一个病
 * 换个写法（python 会连候选都不试就死），不如保留原状让人去查那台机器。
 */
export function childlessEnv(scratchDir?: string): NodeJS.ProcessEnv {
  const e = { ...process.env }
  for (const k of ['ELECTRON_RUN_AS_NODE', 'PYTHONHOME', 'PYTHONPATH', 'PYTHONSTARTUP']) delete e[k]
  e.PYTHONUNBUFFERED = '1'
  e.PYTHONIOENCODING = 'utf-8'
  const dir = scratchDir || comfyScratchDir()
  try {
    fs.mkdirSync(dir, { recursive: true })
    const probe = pathMod.join(dir, '.write-probe')
    fs.writeFileSync(probe, '1')
    fs.unlinkSync(probe)
    // 三格都要设：python 的候选表按 TMPDIR → TEMP → TMP 取，只设 TEMP 时另外两格若被
    // 上游设成别的（不可写的）路径，它就先撞那一格、报错的还是那句「No usable temporary directory」
    e.TMPDIR = dir
    e.TEMP = dir
    e.TMP = dir
  } catch { /* 判不了就不设 —— 见上面那段 */ }
  return e
}

/** 候选链（Windows 与 POSIX 的 venv 布局都给出；不存在者由校验层跳过） */
export function candidatePythons(
  root: string,
  env: Record<string, string | undefined> = process.env,
  settings: { pythonPath?: string } = {},
): ComfyPythonCandidate[] {
  const out: ComfyPythonCandidate[] = []
  if (env.COMFY_PYTHON) out.push({ python: String(env.COMFY_PYTHON), source: 'env' })
  const saved = String(settings.pythonPath || '').trim()
  if (saved) out.push({ python: saved, source: 'settings' })
  if (root) {
    out.push({ python: pathMod.join(root, '.venv', 'Scripts', 'python.exe'), source: 'venv' })
    out.push({ python: pathMod.join(root, '.venv', 'bin', 'python'), source: 'venv' })
    out.push({ python: pathMod.join(root, '..', 'standalone-env', 'python.exe'), source: 'standalone' })
    out.push({ python: pathMod.join(root, 'python_embeded', 'python.exe'), source: 'embeded' })
  }
  out.push({ python: 'python', source: 'path' })
  return out
}

/** venv 形状快检：<venv>\Lib\site-packages\torch（Windows）或 <venv>/lib/pythonX.Y/site-packages/torch（POSIX） */
export function torchDirOf(python: string): boolean {
  if (!python || python === 'python') return false
  const venvBase = pathMod.dirname(pathMod.dirname(python)) // <venv>/Scripts|bin/python → <venv>
  try {
    if (fs.existsSync(pathMod.join(venvBase, 'Lib', 'site-packages', 'torch'))) return true
  } catch { /* 继续试 POSIX 布局 */ }
  try {
    const libDir = pathMod.join(venvBase, 'lib')
    for (const name of fs.readdirSync(libDir)) {
      if (!name.startsWith('python')) continue
      if (fs.existsSync(pathMod.join(libDir, name, 'site-packages', 'torch'))) return true
    }
  } catch { /* 无 lib 目录 */ }
  return false
}

const _probeCache = new Map<string, { ok: boolean; version?: string; error?: string }>()

/** 深探：真跑 `python -c "
import torch"`（按路径缓存；spawnSync 会阻塞，勿在热路径调） */
export function probeTorch(python: string, timeoutMs = 20000): { ok: boolean; version?: string; error?: string } {
  const hit = _probeCache.get(python)
  if (hit) return hit
  let r: { ok: boolean; version?: string; error?: string }
  try {
    const out = childProcess.spawnSync(python, ['-c', 'import torch,sys;sys.stdout.write(torch.__version__)'], {
      timeout: timeoutMs,
      windowsHide: true,
      encoding: 'utf8',
      env: childlessEnv(),
    })
    if (out.error) {
      r = { ok: false, error: String((out.error as Error).message || out.error) }
    } else if (out.status !== 0) {
      const tail = String(out.stderr || '').trim().split('\n').filter(Boolean).slice(-1)[0]
      r = { ok: false, error: tail || `exit ${out.status}` }
    } else {
      r = { ok: true, version: String(out.stdout || '').trim() }
    }
  } catch (e) {
    r = { ok: false, error: String((e as Error)?.message || e) }
  }
  // 2026-09-28 实测修复：只缓存成功探针。EBUSY/超时这类**瞬时** spawn 失败若也进缓存，
  // 整个进程生命周期内重试都会撞同一份死缓存（真机 ComfyUI 拉起被一次抖动永久卡死）。
  // 失败不缓存 = 下次调用重探，成功版本号依旧稳定复用。
  if (r.ok) _probeCache.set(python, r)
  return r
}

/** 仅单测用：清深探缓存 */
export function resetPythonProbeCache(): void {
  _probeCache.clear()
}

/**
 * 解析可用运行时：候选逐个过校验，首个通过者胜。
 * - 非深探：torchDir=true 即采用（快，~1ms）；无 torch 目录者记为首个「存在但嫌疑」继续找下一个。
 * - 深探：真 import torch 通过才采用；失败者同样继续，最终返回首个存在者（上层据此报 comfy_torch_missing）。
 * 全部不存在 → 返回 PATH 兜底 `python`（exists=true，torchDir=false，让上层给人话而不是静默）。
 */
export function resolveComfyPython(
  root: string,
  env: Record<string, string | undefined> = process.env,
  settings: { pythonPath?: string } = {},
  opts: { deep?: boolean; timeoutMs?: number } = {},
): ComfyPythonResolution {
  const cands = candidatePythons(root, env, settings)
  let firstExisting: ComfyPythonResolution | null = null
  for (const c of cands) {
    let exists = true
    if (c.python !== 'python') {
      try {
        exists = fs.existsSync(c.python)
      } catch {
        exists = false
      }
    }
    if (!exists) continue
    const torchDir = torchDirOf(c.python)
    const r: ComfyPythonResolution = { path: c.python, source: c.source, exists: true, torchDir }
    if (opts.deep) {
      const v = probeTorch(c.python, opts.timeoutMs)
      r.verified = v
      if (v.ok) return r
      if (!firstExisting) firstExisting = r
      continue
    }
    if (torchDir) return r
    if (!firstExisting) firstExisting = r
  }
  return firstExisting || { path: 'python', source: 'path', exists: true, torchDir: false }
}