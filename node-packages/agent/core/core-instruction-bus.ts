/**
 * instruction-bus.ts — 「工作区指令」取口的接口与登记口（判据零条，只是线）
 * 判据与那本账在 runtime/agent/workspace-instructions.ts + mock 那侧的 fs 宿主；
 * 循环只认这一条口子，因为它有两个宿主 —— 渲染进程没有 fs（同 job-notice-bus 那一层）。
 */

/**
 * 这一回合该灌给模型的工作区指令；没有新东西就回空串（不造一句空提醒）。
 * `touched` 是这一回合里真被工具碰过的那些文件路径 —— 宿主据此往工作目录**以下**补读
 * 那一层的 AGENTS.md（参照物 DSH 的子目录探测：嵌套仓库的规矩在碰到那一层时才进来）。
 */
export type InstructionSource = (
  sessionId: string | undefined,
  cwd: string | undefined,
  touched?: readonly string[],
) => Promise<string> | string

let source: InstructionSource | null = null

export function setInstructionSource(next: InstructionSource | null): void { source = next }
export function getInstructionSource(): InstructionSource | null { return source }
