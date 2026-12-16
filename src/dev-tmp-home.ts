/* dev-tmp-home.ts —— 临时件回收工具的常量与判定（dev-tmp-gc.ts 的共享口径）。
 * 唯一落点：仓根 <root>/.scratch/，子目录名 .scratch。 */

/** 临时件唯一合法落点的目录名。 */
export const SCRATCH_DIR_NAME = '.scratch'
/** 默认保留天数：超过即视为过期可回收。 */
export const RECLAIM_TTL_DAYS = 14
/** 回收流水文件名（写在 scratch 根下）。 */
export const RECLAIM_LOG_NAME = 'reclaim.log'
/** 预算上限（字节）：超过触发压力回收。 */
export const SCRATCH_BUDGET_BYTES = 512 * 1024 * 1024
/** 压力回收：跨天档阈值（天）。 */
export const PRESSURE_MIN_AGE_DAYS = 7
/** 压力回收：空闲档阈值（小时）。 */
export const PRESSURE_IDLE_HOURS = 48

/** 名字是否像临时件：`.tmp-` 开头 + 小写字母数字连字符。 */
export function isTempShape(name: string): boolean {
  return /^\.tmp-[a-z][a-z0-9-]*$/.test(name)
}

/** 相对路径是否落在 scratch 落点内。 */
export function isInsideScratch(rel: string): boolean {
  return rel === SCRATCH_DIR_NAME || rel.startsWith(SCRATCH_DIR_NAME + '/') || rel.startsWith(SCRATCH_DIR_NAME + '\\')
}

/** scratch 根的绝对路径。 */
export function scratchRoot(root: string): string {
  return `${root}/${SCRATCH_DIR_NAME}`
}
