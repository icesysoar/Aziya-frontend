/**
 * proc-alive.ts — 「这个 pid 还活着吗」的唯一判据（进程探活）。
 * ============================================================================
 * 为什么单列一片叶：ComfyUI 进程管理、进化变异锁、llama 运行时三处都要这一问，
 * 各抄一份时最容易分叉的正是 EPERM 那一格 —— 没权限发信号**不等于进程已死**，
 * 读错会把别人正在跑的任务判成残骸并回收（记的那类"活锁说成尸体"）。
 * 口径：signal 0 探测；ESRCH = 死；EPERM 及其它错误按活处理（宁可少动一只手）。
 * 零 I/O、零时钟，判据只住这一份（§0 硬规则 2）。
 */

export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException)?.code === 'EPERM'
  }
}
