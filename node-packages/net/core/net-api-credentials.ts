/**
 * api-credentials.ts — 「摘要里那份密钥占位」的**唯一一处**定义（，2026-09-30）。
 *
 * 为什么要单列一个文件：占位串此前只写在 `buildProviderSummary` 里一行字面量，而消费它的判定
 * 需要出现在**第二处**（`PUT /api/config` 的守卫）。两处各写一遍 `'********'` 就是 §0 硬规则 2
 * 反例 —— 早晚有人改了表示法忘了改判据，而那件事的后果不是难看而是**灭数据**：
 * 编辑框用占位水合、保存又原样 PUT ⇒ 真密钥被这 8 个星号覆盖。盘上实证：
 * `data/providers.json` 里 `custom-1` 的 `api_key` 长度正好是 8（一个没人填过的值）。
 *
 * 本文件零依赖，前后端都能 import（不含任何 node API）。
 */

/** 摘要里代表「这里确实有一个密钥，但本响应不携带它的值」的那一份占位 */
export const API_KEY_MASK = '********'

/** 有密钥 ⇒ 只说「有」；没有 ⇒ 空串（空串是「真没有」，不是「读不到」） */
export function maskApiKey(hasKey: boolean): string {
  return hasKey ? API_KEY_MASK : ''
}

/**
 * 收到的一份值是不是那份占位。
 * 只认**逐字等于占位**这一种形状：用户真的可能把星号当密钥的一部分（少见但存在），
 * 所以宁可判窄不判宽 —— 判宽的代价是「合法值被静默丢弃」，那正是本卡要修的那类病。
 */
export function isApiKeyMask(value: unknown): boolean {
  return typeof value === 'string' && value.trim() === API_KEY_MASK
}
