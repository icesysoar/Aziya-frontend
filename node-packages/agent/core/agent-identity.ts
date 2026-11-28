/**
 * agent-identity.ts — 身份简介（`AgentConfig.identity`）的**唯一取数口径**
 * ============================================================================
 * 为什么要有这个文件（§0 硬规则 2；任务账 ）：
 * `identity` 的声明类型是 `string`（`lib/agents.ts` 的 `AgentConfig`），但盘上实测
 * `data/agents/wq-apprentice/config.json` 的 identity 是一个对象
 * `{ name, avatar, style, description }` —— 九位助手里唯一一位。旧写法在四处各自假设它是
 * 字符串，于是同一份数据给出三种不同的错：
 *   · `String(identity)`           ⇒ `"[object Object]"`（档案卡与个性签名显示这句假话）
 *   · `typeof v === 'string' ? v : ''` ⇒ 空串（档案卡身份框空白，用户一存就把对象**覆盖**掉）
 *   · `identity.trim()`            ⇒ **TypeError**（群聊每轮必炸，她在群里永远说不出话）
 * 三条都是 §1.6「界面上说的必须是真的」。所以取数收成这一处：**字符串原样返回**，
 * 对象按已知字段归一出可读文本，其余形状返回空串（宁缺毋滥，不编内容）。
 *
 * 边界：本模块零依赖、纯函数（浏览器与 mock 宿主两侧都可 import —— `lib/agents.ts` 带
 * `rest.ts`/`@/types`，mock 侧不能用它，这也是归一不放那儿的理由）。
 * 它**不改写**任何人的文案：只把真人写的字换个摆放方式。
 */

/**
 * 身份简介 → 文本（全仓唯一）。
 * @returns 字符串原样；对象按 `name`/`avatar`/`description`/`style` 归一；其余形状 `''`。
 */
export function identityText(identity: unknown): string {
  if (typeof identity === 'string') return identity
  if (!identity || typeof identity !== 'object' || Array.isArray(identity)) return ''
  const o = identity as Record<string, unknown>
  const pick = (k: string): string => (typeof o[k] === 'string' ? String(o[k]).trim() : '')
  const name = pick('name')
  const avatar = pick('avatar')
  const description = pick('description')
  const style = pick('style')
  const lines: string[] = []
  if (name) lines.push(`# ${name}${avatar ? ` ${avatar}` : ''}`)
  if (description) lines.push('', description)
  if (style) lines.push('', `风格：${style}`)
  return lines.length ? lines.join('\n') : ''
}

/** identity 首行 → 个性签名（右栏 / 档案卡 / 助手节点共读的唯一实现） */
export function signatureOf(identity: unknown): string {
  return identityText(identity)
    .split('\n')
    .map((l) => l.replace(/^#+\s*/, '').trim())
    .filter(Boolean)[0] || ''
}
