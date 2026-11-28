/**
 * comfy-settings.ts — Comfy 那一格设置的**解析与持久化**（2026-11-21 从 sys-server.ts 搬过来，定义只此一处）。
 * 为什么搬：这三格回答的是「设置文档长什么样 / 脏值怎么归一 / 怎么写回盘」，与「请求怎么答」是两个变更原因；
 * 它们被 comfy 路由那一组之外也用（model store、dir plan），所以只能搬、不能复制第二份。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { COMFY_SETTINGS_FILE } from '../../../src/core-runtime-data.ts'
// 2026-11-23：从 sys-server.ts 搬过来时**漏了这两个 import**（它们当时是 sys-server 的局部 import）。
// 漏掉的后果不是编译错，是**运行时 ReferenceError**：loadComfySettings 读到 modelDirs 就炸
// （catch 吞成空 doc），persistComfySettings 写盘就炸（catch 吞成 false）——
// Comfy 设置存不进去也读不出来，而两边都静默。
import { writeAtomic } from '../../../src/core-atomic-write.ts'
import { dirListOf } from '../../llm/core/llm-model-store.ts'

export interface ComfySettingsDoc {
  installDir: string
  pythonPath: string
  keepRunning?: boolean
  /**
   * 显式指一台 ComfyUI（如 `http://127.0.0.1:8188`）。空 = 让我们探（判据见
   * `comfy-proxy.ts` 的 `resolveComfyUpstream`）。
   * 2026-10-26 加这一格的理由：缺省上游 8190 与自家 llama-server 同号，用户那台真 ComfyUI 在
   * 8188 —— 没有这一格，界面就只能靠"探"，用户也没法把话说死。
   */
  upstream?: string
  /** 视频工作流输入文档目录（空 = 默认 data/media/inputs；2026-09-28 需求 2a/2b） */
  inputDir?: string
  /** 视频工作流输出文档目录（空 = 默认 data/media/outputs；同上） */
  outputDir?: string
  /** 临时文件目录（空 = 默认 <隐私根>/temp；2026-10-21 用户四条裁定之 1） */
  tempDir?: string
  /**
   * 内置 llama.cpp 的**专属模型目录**（，用户裁定「像 Ollama 有独立设置，可以选模型路径」）。
   * 一列目录；排扫描最前。空 = 照旧走 ComfyUI 根（行为零变）。
   */
  llamaModelsDirs?: string[]
  /**
   * 「模型根」列表（2026-10-18，照 ComfyUI 那屏的模型目录列表：可以加好几条根）。
   * 每一条根都按 ComfyUI 那套子目录名归类（`<根>/vae`、`<根>/LLM`…），安装根下的 `models/` 另算一条
   * **自动**的（不必写进这里）。老文档只有单个 `modelsRoot` 时由 `modelRootsOf` 当成其中一条读。
   */
  modelsRoots?: string[]
  /**
   * 老的「统一模型目录」（单根）。**只读兼容**：新写入一律走 `modelsRoots`，保存时这一格被清空。
   * 留着这个字段是因为旧文档在盘上就是这个名字 —— 读时归一，不写盘迁移（避免"打开就改我文件"）。
   */
  modelsRoot?: string
  /**
   * 按类型单独指的目录（键 = `COMFY_MODEL_TYPES` 的 key，如 `llm` / `vosr2` / `vae`）。
   * 用户 2026-10-18：「每个类型可以单独设置，而且可以多个」⇒ 每型是一**列**目录（老文档是单个字符串，
   * `dirListOf` 读时归一）。优先级在 `model-store.ts:extraModelRoots` 一处定：
   * **类型专属（按顺序） > 各模型根下的同名子目录 > ComfyUI 安装根**；这里只存路径，不重算判据。
   */
  modelDirs?: Record<string, string[]>
}
export function loadComfySettings(): ComfySettingsDoc {
  try {
    const v = JSON.parse(fs.readFileSync(COMFY_SETTINGS_FILE, 'utf8'))
    const doc: ComfySettingsDoc = {
      installDir: String((v && v.installDir) || ''),
      pythonPath: String((v && v.pythonPath) || ''),
      inputDir: String((v && v.inputDir) || ''),
      outputDir: String((v && v.outputDir) || ''),
      tempDir: String((v && v.tempDir) || ''),
      modelsRoot: String((v && v.modelsRoot) || ''),
      upstream: String((v && v.upstream) || ''),
    }
    // 按类型那一格：老的单个字符串 / 新的数组都归一成 string[]（只留非空），脏值不进解析链
    const dirs: Record<string, string[]> = {}
    if (v && v.modelDirs && typeof v.modelDirs === 'object' && !Array.isArray(v.modelDirs)) {
      for (const [k, val] of Object.entries(v.modelDirs as Record<string, unknown>)) {
        const list = dirListOf(val)
        if (list.length) dirs[k] = list
      }
    }
    if (Object.keys(dirs).length) doc.modelDirs = dirs
    // 模型根列表：只收非空字符串（脏值不进解析链）；老的单根由 modelRootsOf 兜
    if (v && Array.isArray(v.modelsRoots)) {
      const roots = (v.modelsRoots as unknown[]).map((p) => String(p || '').trim()).filter(Boolean)
      if (roots.length) doc.modelsRoots = roots
    }
    if (v && typeof v.keepRunning === 'boolean') doc.keepRunning = v.keepRunning
    // 内置 llama.cpp 专属模型目录（）：一列非空路径，脏值不进扫描链
    if (v && Array.isArray(v.llamaModelsDirs)) {
      const own = (v.llamaModelsDirs as unknown[]).map((p) => String(p || '').trim()).filter(Boolean)
      if (own.length) doc.llamaModelsDirs = own
    }
    return doc
  } catch { return { installDir: '', pythonPath: '', inputDir: '', outputDir: '', tempDir: '', llamaModelsDirs: [] as string[], modelsRoot: '', upstream: '' } }
}
export function persistComfySettings(next: ComfySettingsDoc): boolean {
  try {
    fs.mkdirSync(pathMod.dirname(COMFY_SETTINGS_FILE), { recursive: true })
    writeAtomic(COMFY_SETTINGS_FILE, JSON.stringify(next, null, 2))
    return true
  } catch (e) {
    console.error('[mock] comfy-settings 持久化失败:', String(e))
    return false
  }
}
