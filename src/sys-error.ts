/**
 * lib/sys-error.ts — 「把一个 catch 到的东西说成 { code, message }」只有一份（）
 * ============================================================================
 * 盘上实测三份逐字相同（mock/atomic-write.ts、mock/task-board-store.ts、mock/task-store.ts）。
 * 这一格是写盘失败时**对用户说的那句话**的来源：`EPERM`（那份文件被别的进程握着）与
 * 「这份文档没写出来」是两句话，界面要报得出前者，所以取码要保守（取不到就写 ERR，不猜）。
 * 放在 lib 最低一层：mock 那三处都在它之上，反过来 import 就是跨层倒走。
 */

/** 从 unknown 错误里取出系统码与人话消息；拿不到 code 就回 `ERR`（不拿 undefined 冒充「没有码」） */
export function sysCode(e: unknown): { code: string; message: string } {
  const err = e as NodeJS.ErrnoException
  return { code: String(err?.code || 'ERR'), message: err?.message ? String(err.message) : String(e) }
}
