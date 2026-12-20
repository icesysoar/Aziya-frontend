/**
 * local-pose.ts — 姿态图那一组的本地引擎调用口（不起 ComfyUI 服务，不连 8188/8190）：用户 2026-10-10 裁定「像 comfyUI-llama-TE 那样做成我们自己的节点，除模型外都复刻，不需要 ComfyUI 就能独立运行」。
 * 做法 = 我们自己的进程用他那台 python 跑同包同权重（aziya-dwpose.py），产物落我们自己的媒体目录 —— 算法实现是盘上真那份，不是重抄的近似版。
 * 口径：① 解析顺序同 resolveComfyRoot（env > 设置 > 缺省，AZIYA_DWPOSE_AUX_DIR/PYTHON 是多实例操作杆）；② 本地没跑成才退回提交那一路，且把**真原因**写日志（静默切换 = 假成功），两路都不行才抛；
 * ③ 产物是我们自己目录里的一个文件名（同 media-io/load-image），不交 Comfy 的 {filename,subfolder,type} 三元组（那个形状走 /api/comfy/proxy/view，预览一次等于又把 ComfyUI 拉回来）。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { spawn } from 'node:child_process'
import { pythonScriptError, runPythonScript } from './local-python.ts'
import { COMFY_SETTINGS_FILE, PROJECT_ROOT } from '../../src/core-runtime-data.ts'
import { resolveComfyRoot } from '../comfy/core/comfy-models.ts'
import { resolveComfyPython } from '../comfy/core/comfy-python.ts'
import { readDirsDoc, resolveVideoInputDir } from '../media/core/media-videoio.ts'

/** 那份 DWPose 实现在 ComfyUI 安装根里的固定位置（包名是盘上事实，不是我们起的名字） */
export const AUX_PACK_DIR_NAME = 'comfyui_controlnet_aux'
/** 我们这一侧产物的文件名前缀（提交那一路用的是 `QWEN21_POSE_PREFIX`，两路各留各自的可追溯名字） */
export const LOCAL_POSE_PREFIX = 'OpenAziya-Pose-'
/** 脚本与本文件同包：路径只在这一处拼（别在调用侧各算一遍相对路径） */
export const DWPOSE_SCRIPT_PATH = pathMod.join(PROJECT_ROOT, 'src', 'node-packages', 'qwen21-blueprint', 'aziya-dwpose.py')

export interface PoseLocalEnv {
  python: string
  auxRoot: string
  scriptPath: string
  /** 三件里缺哪一件（空 = 齐了）。报错/日志要说得出这一格，别只说"跑不了" */
  missing: string
}

interface ComfySettingsLite {
  installDir?: string
  pythonPath?: string
}

/**
 * 读设置里那两格（`installDir` / `pythonPath`）。
 * ⚠ 这份文件在仓里已有两处读者（`server.ts` 的 loadComfySettings 与 `videoio.readDirsDoc`），
 * 这里只取姿态要用的那两格，**不改它们那份**：把三格并成一处会牵动设置那一屏的读写口，
 * 那是另一张卡的事（登记在 那一族）。
 */
function readSettingsLite(env: NodeJS.ProcessEnv): ComfySettingsLite {
  try {
    const v = JSON.parse(fs.readFileSync(COMFY_SETTINGS_FILE, 'utf8')) as Record<string, unknown>
    return { installDir: String(v?.installDir || ''), pythonPath: String(v?.pythonPath || '') }
  } catch {
    return {}
  }
}

/**
 * 本地这一路能不能跑：**只报盘上事实，不猜**。
 * 判定 = 三件都在（python 可执行、那份包目录在、脚本在）；缺哪件就点名哪件。
 */
export function resolvePoseLocal(env: NodeJS.ProcessEnv = process.env): PoseLocalEnv {
  const settings = readSettingsLite(env)
  const root = resolveComfyRoot(env, settings).root
  const auxRoot = String(env.AZIYA_DWPOSE_AUX_DIR || '').trim()
    || pathMod.join(root, 'custom_nodes', AUX_PACK_DIR_NAME)
  const py = resolveComfyPython(root, env, settings)
  const python = String(env.AZIYA_DWPOSE_PYTHON || '').trim() || (py.exists ? py.path : '')
  const missing = !python
    ? `没找到带 torch 的 python（试过：${py.path || '(无候选)'}；来源=${py.source}）`
    : !fs.existsSync(auxRoot)
      ? `没找到那份 DWPose 实现目录：${auxRoot}`
      : !fs.existsSync(DWPOSE_SCRIPT_PATH)
        ? `脚本不在：${DWPOSE_SCRIPT_PATH}`
        : ''
  return { python, auxRoot, scriptPath: DWPOSE_SCRIPT_PATH, missing }
}

export interface DwposeArgs {
  imagePath: string
  outPath: string
  jsonPath?: string
  resolution?: number
  detectHand?: string
  detectBody?: string
  detectFace?: string
  device?: string
  detFilename?: string
  poseFilename?: string
}

export interface DwposeResult {
  ok: boolean
  outPath: string
  jsonPath: string
  device: string
  width: number
  height: number
  seconds: number
  error: string
}

const FAIL: Omit<DwposeResult, 'ok' | 'error'> = {
  outPath: '', jsonPath: '', device: '', width: 0, height: 0, seconds: 0,
}

/**
 * 真跑一次本地 DWPose。协议、spawn、超时与"取原话"都在 `common/local-python` 那一片叶上
 * （③ 与 ⑤ 是同一种东西：我们起他的 python 跑我们仓库里的脚本 —— 那份协议只许有一份）。
 * `opts.spawnImpl` 一路透下去，测试在那一片叶里钉。
 */
export async function runDwposeLocal(
  args: DwposeArgs,
  env: PoseLocalEnv = resolvePoseLocal(),
  opts: { spawnImpl?: typeof spawn, timeoutMs?: number } = {},
): Promise<DwposeResult> {
  if (env.missing) return { ...FAIL, ok: false, error: env.missing }
  const r = await runPythonScript({
    python: env.python,
    scriptPath: env.scriptPath,
    payload: {
      auxRoot: env.auxRoot,
      imagePath: args.imagePath,
      outPath: args.outPath,
      jsonPath: args.jsonPath || '',
      resolution: args.resolution ?? 512,
      detectHand: args.detectHand || 'enable',
      detectBody: args.detectBody || 'enable',
      detectFace: args.detectFace || 'enable',
      device: args.device || '',
      detFilename: args.detFilename || '',
      poseFilename: args.poseFilename || '',
    },
  }, { ...opts, label: '本地 DWPose' })
  if (!r.ok) return { ...FAIL, ok: false, error: pythonScriptError(r) }
  const j = r.payload
  return {
    ok: true,
    outPath: String(j.outPath || args.outPath),
    jsonPath: String(j.jsonPath || ''),
    device: String(j.device || ''),
    width: Number(j.width) || 0,
    height: Number(j.height) || 0,
    seconds: Number(j.seconds) || 0,
    error: '',
  }
}

/**
 * 输入图 → 盘上绝对路径（我们自己的媒体目录那一档，与 `/media/inputs` 同判据）。
 * 读不到就回空串 —— 调用侧那句报错要说得出"在哪一夹找过"，不能只说"没有这张图"。
 */
export function localInputImagePath(file: string, env: NodeJS.ProcessEnv = process.env): { abs: string, dir: string } {
  const dir = resolveVideoInputDir(env, readDirsDoc(env)).dir
  const name = String(file || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || ''
  if (!name) return { abs: '', dir }
  const abs = pathMod.join(dir, name)
  try {
    if (!abs.startsWith(pathMod.resolve(dir)) || !fs.existsSync(abs)) return { abs: '', dir }
  } catch {
    return { abs: '', dir }
  }
  return { abs, dir }
}
