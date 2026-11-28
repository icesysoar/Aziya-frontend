/**
 * policy-fingerprint.ts — 规则版本指纹（自 wq 包 launch-actions.ts 上移；跨域共用件）
 * ============================================================================
 * 语义（与 逐字同源，只去 wq 前缀）：输入 {规则集, 模式, 来源清单} → 键序规范化 JSON →
 * FNV-1a 双车道 64 位 → `wq-policy-v1-<16hex>`。
 * 规则任一字段变 / 增删规则 / 换模式 ⇒ 指纹必变；输入全同（键序不同、来源清单乱序都算同）⇒ 指纹同。
 * 纯函数零 I/O，浏览器与 Node 同串 —— 指纹只承担「改没改过」的判别，不承担安全职责。
 * 消费者：node-packages/wq-blueprint（launch-actions 薄再导出）、node-packages/llm-call（治理段）。
 * 锁：src/tests/unit/wq-launch-policy.test.ts（敏感性/规范化反例）+ chat-governance.test.ts（同源牙口）。
 */

/** ① 规则版本指纹：输入三要素，输出稳定指纹串 */
export interface PolicyInput {
  rules: unknown
  mode: string
  /** 来源清单按集合语义处理：乱序同指纹（canonicalJson 前先排序） */
  sources?: ReadonlyArray<string | number>
}

/** 键序规范化 JSON：对象键递归排序、数组保序、undefined 归 null —— 指纹的「同输入同串」全靠它 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const keys = Object.keys(value as Record<string, unknown>).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(',')}}`
}

/** FNV-1a 双车道 64 位：两条 32 位车道取不同初始基，拼成 16 位十六进制。
 *  必须走 Math.imul —— 普通 * 会超 2^31 丢精度，两台机器算出不同串（指纹就白做了）。 */
export function fnv1a64(text: string): string {
  let h1 = 0x811c9dc5 | 0
  let h2 = (0x811c9dc5 ^ 0x9e3779b9) | 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193)
    h2 = Math.imul(h2 ^ c, 0x01000193)
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')
}

export function policyVersion(input: PolicyInput): string {
  const sources = [...(input.sources ?? [])].map(String).sort()
  return `wq-policy-v1-${fnv1a64(canonicalJson({ rules: input.rules ?? null, mode: input.mode, sources }))}`
}
