/**
 * gene-usage.ts — 本轮「经验注入」侦查哨兵（计量环的第一环；扩胶囊复用）
 * ============================================================================
 * 引擎装配基因段时（gene-loader）登记：**这一轮到底装配过没有、注入过哪些基因**。
 * 宿主在回合收尾 take 走 → 记 gene-stats 计量样本：
 *   有命中 → 每个命中基因各记一个 gene 桶样本（成本/效果都算它头上）
 *   装配过但零命中 → 记一个 **基线桶** 样本（对照组，对齐 EvoX gene_stats 的
 *   `{key:'baseline:<domain>', gene_id:null, holdout:true}` —— 唯一被观测到的基线形状）
 *   一次装配都没有（本轮没跑 LLM）→ take 回 null，宿主**不记样本**（无观测 ≠ 失败）
 * 同哨兵再管**胶囊复用登记**（capsule-loader 装配命中时登记）：与基因不同，
 * 复用**只记真实发生的**（零命中不记 —— 复用没有对照组）；宿主同样回合收尾 take 走，
 * 上报 `POST /api/capsules/routed`（群聊侧由 scheduler → server 直写）。
 *
 * 纯内存、按会话键分桶；**进程边界即真相边界**（浏览器与后端各持一份，不跨进程、不落盘）。
 * 为什么独立成文件：gene-loader（node-packages，浏览器/后端双端）+ App.vue（回合收尾）
 * + scheduler（群成员应答）三处共用同一登记表，放任意一侧都会造成第二份实现。
 */

interface UsageBucket {
  /** 本轮是否真发生过基因段装配（区分「没跑 LLM」与「跑了但零命中」） */
  touched: boolean
  /** 本轮注入过的基因 id（去重，跨多次 LLM 调用累加 —— 工具环一轮可能装配多次） */
  ids: Set<string>
}

const buckets = new Map<string, UsageBucket>()

/** 登记一次基因段装配（gene-loader 每次装配都调；geneIds 为空也调 —— 用来点亮 touched） */
export function noteGeneUsage(sessionKey: string, geneIds: string[]): void {
  const key = String(sessionKey || '').trim()
  if (!key) return
  let b = buckets.get(key)
  if (!b) {
    b = { touched: false, ids: new Set() }
    buckets.set(key, b)
  }
  b.touched = true
  for (const id of Array.isArray(geneIds) ? geneIds : []) {
    const s = String(id || '').trim()
    if (s) b.ids.add(s)
  }
}

/** 取走并清空该会话键的登记（宿主回合收尾调一次；null = 本轮没有任何装配记录） */
export function takeGeneUsage(sessionKey: string): { touched: boolean; geneIds: string[] } | null {
  const key = String(sessionKey || '').trim()
  if (!key) return null
  const b = buckets.get(key)
  if (!b) return null
  buckets.delete(key)
  return { touched: b.touched, geneIds: [...b.ids] }
}

/** 测试用：清空全部登记 */
export function resetGeneUsage(): void {
  buckets.clear()
}

/* ─── ：胶囊复用登记（与基因登记并列的第二张桶表）────────────────────────
   capsule-loader 每次装配都登记命中 id；零命中登记空集（take 回 [] 而非 null ——
   「装配过但零命中」与「本轮没装配」是两件事，宿主据此不误报）。 */

const capsuleBuckets = new Map<string, Set<string>>()

/** 登记一次胶囊段装配命中（capsule-loader 每次装配都调；capsuleIds 为空也调 —— 与基因同形） */
export function noteCapsuleUsage(sessionKey: string, capsuleIds: string[]): void {
  const key = String(sessionKey || '').trim()
  if (!key) return
  let s = capsuleBuckets.get(key)
  if (!s) {
    s = new Set()
    capsuleBuckets.set(key, s)
  }
  for (const id of Array.isArray(capsuleIds) ? capsuleIds : []) {
    const v = String(id || '').trim()
    if (v) s.add(v)
  }
}

/** 取走并清空该会话键的复用登记（宿主回合收尾调一次；null = 本轮没有任何装配记录） */
export function takeCapsuleUsage(sessionKey: string): string[] | null {
  const key = String(sessionKey || '').trim()
  if (!key) return null
  const s = capsuleBuckets.get(key)
  if (!s) return null
  capsuleBuckets.delete(key)
  return [...s]
}

/** 测试用：清空胶囊登记 */
export function resetCapsuleUsage(): void {
  capsuleBuckets.clear()
}