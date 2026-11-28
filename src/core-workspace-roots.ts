/**
 * workspace-roots.ts — 装机态那两根的**形状**（起，从 launcher-core 拆成单独一枚叶子）。
 * 为什么要拆：`launcher-core.ts` 在求值期用 `__dirname` 探仓库根 —— 那是壳（CJS 产物）的常识，
 * 而 `src/scripts/export-preview.ts` 这类以 ESM 直接跑的脚本一 import 它就当场
 * `ReferenceError: __dirname is not defined`（2026-10-19 实测：导出脚本死在第一步，
 * 而 NSIS 照旧打成功 ⇒ 发出去的是一份旧目录，没人报错）。
 * 这一枚不碰盘、不读 env、没有求值期副作用 ⇒ 壳、锁、脚本三方共读同一份形状。
 * 数据子目录那格的名字由调用方给（§4 那条「落点只有 runtime-data 一个真相源」的配额锁：
 * 定义处不许再自拼一遍那个词）。
 */
import path from 'node:path'
import { homeWorkspace } from './core-user-layout.ts'
export interface WritableRoots {
  dataRoot: string
  privateRoot: string
}

/** 装机态默认工作区 = `C:\Users\<名>\.aziya`（隐私根就是这一格，数据根在它下面一层）。
 *  2026-11-04 ：`~\.aziya` 这串的拼法收进 `homeWorkspace()` 一处，本函数只接过来用。 */
export function defaultWritableRoots(homeDir: string, dataSubdir: string): WritableRoots {
  const base = homeWorkspace(homeDir)
  return { dataRoot: path.join(base, dataSubdir), privateRoot: base }
}
