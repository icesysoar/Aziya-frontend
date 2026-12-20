/**
 * job-notice-bus.ts — 「后台任务收尾推送」的接口与登记口（判据零条，只是线）
 * ============================================================================
 * 病：`bash run_in_background` 转出去之后没人再把它说回来 —— 模型忘了调 `job_output`，
 * 构建失败就永远躺在任务账里（参照物 DSH 的 jobs 是「落到终态那一刻推一条」）。
 * 那一本账住在 `runtime/executors/jobs-registry.ts`（它用 `Buffer`，是 Node 侧的模块），
 * 而循环在浏览器那一腿也要能取推送 ⇒ 这里只给接口，实现在 mock 启动时登记（同 channel-bus 那一层）。
 * 循环自己不认识「任务」这件事，它只认这一条口子。
 */

/** 取走这一会话此刻攒下的收尾推送（取一次即清 —— 常驻读数是 job_list，不是这条口） */
export type JobNoticeSource = (sessionId?: string) => string[]

let source: JobNoticeSource | null = null

export function setJobNoticeSource(next: JobNoticeSource | null): void { source = next }
export function getJobNoticeSource(): JobNoticeSource | null { return source }
