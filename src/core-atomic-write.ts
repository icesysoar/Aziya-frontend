/**
 * atomic-write.ts — 「整档原子写」这一件事的一处实现（tmp + rename）
 * ============================================================================
 * 为什么要有这一处：本仓好几位 store 各自写过一份 `writeFileSync(tmp) + renameSync`
 * （`ui-state-doc.ts:38` / `task-board-store.ts` 的 `writeJsonAtomic` / `workflow-store`），
 * 形状一致而细节迟早分叉 —— 而它的正确性是**有理由的**，不是仪式感：
 * 裸 `writeFileSync` 被中断会留下一份半截文档，下一次读它就叫「解析失败」；而各 store 的写口
 * 都有一条「读不出来的档我不覆写」（那起灭档事故换来的判据），于是**用户被自己没写完的
 * 那一次保存锁在文件外面** —— 那比丢一次写更糟。原子写让「半截」这个状态不存在。
 *
 * 本文件里两件（2026-10-30 起）：把一段**已经拼好的文本**落下去，两种出口形状各一格 ——
 * `writeTextAtomic` 吞错回 `{ok, error}`（给界面带原因用），`writeAtomic` 照原样抛（给那些
 * 「写不进去就该让上层知道」的 store）。BOM 与行尾由调用方负责 ——
 * 因为只有调用方知道它读到的那份是 CRLF 还是 LF，在这里"归一"就是改别人文档的格式，
 * 那是 记过的那类「一次同步改了整份共享文档」的事故）。
 *
 * 追加型流水不在这里：那份走 `jsonl-store.ts` 的 `appendJsonl`（一行一动作，形状不同）。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { sysCode } from './sys-error.ts'
/**
 * 落一段文本。返回 `{ok, error}` 而**不抛** —— 调用方要把这句原因带给用户，
 * 而"没落盘"这件事在界面上必须说得出系统码（`EPERM` 与「这份文档没写」是两句话）。
 */
export function writeTextAtomic(file: string, text: string, label = 'atomic-write'): { ok: boolean; error: string } {
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.mkdirSync(pathMod.dirname(file), { recursive: true })
    fs.writeFileSync(tmp, text, 'utf8')
    fs.renameSync(tmp, file)
    return { ok: true, error: '' }
  } catch (e) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
    } catch (e2) {
      // 清理失败不掩盖原错，但一个字不说就是留一个没人认领的 .tmp —— 下一个人会以为是谁在半截写
      console.warn(`[${label}] 临时文件没清掉：`, tmp, String(e2))
    }
    const { code, message } = sysCode(e)
    return { ok: false, error: `${code}：${message}` }
  }
}

/**
 * 最简那一种：落 tmp 再 rename，失败就**抛**给调用方（与上面那格的区别只在不吞错）。
 * rename 撞上目标被别的进程占用（Windows 的 EPERM/EBUSY，2026-10-07 实测 7 个孤儿 .tmp）时，
 * 先收掉那个 .tmp 再抛 —— 现场干净，原异常不被清理失败盖掉。
 * 这一格在仓里被逐字抄过 6 份（agent-rename / agent-store / channels-store / sessions-store /
 * wf-tabs-store / workflow-versions-store），2026-10-30 收进这里一份。
 * ⚠ 临时文件命名 `.tmp-<pid>-<ts>` 不许改：各 store 读目录时按 `/\.tmp-/` 跳过「半截产物」
 * （`agent-rename.ts` 的 `isTempArtifact` 就是那条判据），换个命名等于让那些扫描把别人的
 * 中途状态当成文档去解析 —— 那类错的表现为「读档失败所以我不覆写」，用户被锁在文件外面。
 */
export function writeAtomic(p: string, data: string): void {
  const tmp = `${p}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, data)
  try {
    fs.renameSync(tmp, p)
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }) } catch { /* 收不掉就说收不掉，不许把原异常盖掉 */ }
    throw e
  }
}

/**
 * 以下两枚是 2026-11-02 从 aziya 那批搬运进来的**薄封装**：它们不重复实现 tmp+rename，
 * 全部转调上面那一颗 writeAtomic —— 「原子写那一句只有一份」由锁 write-atomic-single ① 管着。
 * 保留 aziya 那侧的名字，是为了让搬来的调用点与它的锁在本仓真跑得动，不是造第二份出口。
 */
export function atomicWriteFile(file: string, data: string): void {
  writeAtomic(file, data)
}

/** 原子写一份 JSON（空格 2，与本仓既有各档的落盘形状一致） */
export function writeJsonAtomic(file: string, value: unknown, space: number | undefined = 2): void {
  writeAtomic(file, JSON.stringify(value, null, space))
}
