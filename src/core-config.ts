/**
 * runtime/workbench/config.ts — 工作台闸门 / 结构化规格模式。
 * 两个独立开关，都落 localStorage（运行时可改，不需改代码），缺省都是「影子」档：
 *  · 闸门（gate）：shadow = 判定只记录、不参与派单分支；enforce = 判定真的拦建票；
 *  · 规格（spec）：shadow / structured = 照常结构化需求；off = 不结构化（只留原文草稿）。
 * 影子档是安全缺省 —— 判定器即便出错也只追判定记录，绝不把用户正常派单拦死。
 */
export const WORKBENCH_GATE_MODE_KEY = 'openaziya.workbench.gateMode'
export const WORKBENCH_SPEC_MODE_KEY = 'openaziya.workbench.specMode'

export type WorkbenchGateMode = 'shadow' | 'enforce'
export type WorkbenchSpecMode = 'shadow' | 'structured' | 'off'

function readMode(key: string, fallback: string): string {
  try {
    const v = localStorage.getItem(key)
    return v === null ? fallback : v
  } catch { return fallback }
}

export function workbenchGateMode(): WorkbenchGateMode {
  return readMode(WORKBENCH_GATE_MODE_KEY, 'shadow') === 'enforce' ? 'enforce' : 'shadow'
}

export function workbenchSpecMode(): WorkbenchSpecMode {
  const v = readMode(WORKBENCH_SPEC_MODE_KEY, 'shadow')
  return v === 'off' ? 'off' : v === 'structured' ? 'structured' : 'shadow'
}

/** 运行时改一个开关（key 用上面两枚常量）。写不进盘不挡判定（下次读仍按缺省）。 */
export function setWorkbenchMode(key: string, value: string): void {
  try { localStorage.setItem(key, String(value)) } catch { /* 存不了不挡判定 */ }
}