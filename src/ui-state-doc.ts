/**
 * ui-state-doc.ts — data/ui-state.json 的「读-改-写」唯一底座（Node 侧）
 * ============================================================================
 * 为什么单独立一个文件：此前 readUiStateDoc / writeUiStateDoc 私有在 routes-wq-run.ts 里，
 * 于是同一份盘上文档出现了**两种写入语义** ——
 *   · writeWqState()：现读盘 → 改一个键 → 写回（正确）
 *   · localStorage 垫片的 setItem：拿**进程启动快照**整档写回（错误：会把 boot 之后
 *     PUT /api/ui-state 写进来的 drafts / favorites / usage 静默回退）
 * 抽到这里后，两条路径共用同一个 persist 语义，不会再有人在新端点里 third-copy 出第三种。
 *
 * 与 §1.5 的关系：本文件只服务**后端 Node 宿主**。前端 executeGraph 仍读写浏览器
 * localStorage —— 「同一句运行，人和机器看到的 STATE 必须一致」是 §1.6 调用面公理的
 * 目标态，尚未成立（见 CLAUDE.md §1.6 里那条已知不等价）。
 */
import { writeJsonAtomic } from './core-atomic-write.ts'
import fs from 'node:fs'
import pathMod from 'node:path'
// §4 落点铁律：路径常量只在 runtime-data.ts 定义。本文件曾是第二个定义处
// （自建 PROJECT_ROOT + 再拼 data/ui-state.json、data/workflows），与 runtime-data 的
// UI_STATE_FILE / WORKFLOWS_ROOT 同域双值 —— 2026-09-27 收口，消费方一律改引 runtime-data。
import { UI_STATE_FILE } from './core-runtime-data.ts'
/** 读盘上 ui-state 镜像（{ key: value } 文档）；文件缺失/畸形/半写 → 空文档 */
export function readUiStateDoc(): Record<string, string> {
  try {
    const v = JSON.parse(fs.readFileSync(UI_STATE_FILE, 'utf-8'))
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {}
  } catch {
    return {}
  }
}

/**
 * 整档写回。⚠️ 调用方必须先把最新文档读进来改（read → mutate → write），
 * 不要把长期持有的对象直接甩过来 —— 那正是垫片丢数据的老病因。
 * tmp + rename 原子落盘：裸 writeFileSync 被截断后，下一次 readUiStateDoc 的 catch
 * 会把「半个文件」读成空文档，于是轮次静默从 1 重新开始。
 */
function writeUiStateDoc(doc: Record<string, string>): void {
  try {
    fs.mkdirSync(pathMod.dirname(UI_STATE_FILE), { recursive: true })
    writeJsonAtomic(UI_STATE_FILE, doc)
  } catch (e) {
    console.error('[ui-state] 落盘失败:', String(e))
  }
}

/** 读-改-写一体的持久化入口（所有键级修改都应走这里） */
export function mutateUiStateDoc(mutate: (doc: Record<string, string>) => void): Record<string, string> {
  const doc = readUiStateDoc()
  mutate(doc)
  writeUiStateDoc(doc)
  return doc
}
