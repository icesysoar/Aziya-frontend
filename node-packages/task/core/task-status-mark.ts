/**
 * task-status-mark.ts — 任务档位 → 人可读那一格（中文标签 + 一枚记号）的**唯一一份**映射
 * ============================================================================
 * 用户 2026-10-12 那格「把任务中『已完成』和『未完成』的 emoji 属性标签全部统一化」落在这里。
 * 为什么要有这一处：这一件事此前有三种写法并存 ——
 *  ① `.base` 里手写一条 `if(status == "done", "✅", status)`（只给 done 一档记号，其余档把
 *    `todo`/`doing` 这种机器键直接摊到人眼前）；
 *  ② 任务台那五列各有一套中文（`KIND_LABELS`）；
 *  ③ 账本状态列写着「完成（2026-10-10）」这类原文。
 * 三份并存就是三处会各漂各的地方，所以这里只做一件事：**标签一律取 `KIND_LABELS`，不另写第二份中文**，
 * 只在它前面按档位配一枚记号。
 *
 * 两条边界，都是这一格里最容易做错的事：
 *  · **记号不进账本的状态列**。§2 那条「状态列口径铁律」（2026-10-05 用户裁定）要的是纯枚举索引，
 *    带 `**`、带散文、带记号都算脏 —— 这一份映射只用在**读数侧**（Base 那一屏的列与看板列头）。
 *  · **`done` 与 `absorbed` 同一枚记号**：`已吸收` 那一档的宪法定义就是「完成，且这次学到的东西
 *    已收进归档」（§2.16），它是完成的一种，不是"被丢掉了"；记号分两枚就会把收尾的卡画成弃卡。
 *    这一条与 `task-ledger.ts` 的 `statusBucket`（done+absorbed 同归 'done'）同一判据。
 */
import { KIND_LABELS, type LedgerKind } from './task-ledger.ts'
/** 档位 → 一枚记号。五档全覆盖：少一档就会有一列在人眼前显示机器键（`todo` 而不是 ⬜ 未完成）。 */
export const STATUS_MARK: Record<LedgerKind, string> = {
  todo: '⬜',
  doing: '🔵',
  done: '✅',
  absorbed: '✅',
  archived: '❌',
}

/** 未终结的那两档（⬜ / 🔵）—— 「未完成」这一侧的名单，界面上"这一批还没做"用它筛 */

/**
 * 档位 → 屏上那一格：`⬜ 未完成` / `🔵 进行中` / `✅ 已完成` / `✅ 已吸收` / `❌ 归档`。
 * 认不出来的档位（空串 = 有施工图而账上没这张卡，孤儿任务书）返回**空串而不是编一枚记号** ——
 * 把"不知道"画成一枚记号就是界面在说假话。
 */
export function statusMark(kind: string): string {
  const k = kind as LedgerKind
  const mark = (STATUS_MARK as Record<string, string>)[k]
  const label = (KIND_LABELS as Record<string, string>)[k]
  if (!mark || !label) return ''
  return `${mark} ${label}`
}
