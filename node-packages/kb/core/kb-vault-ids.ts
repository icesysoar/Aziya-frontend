/**
 * lib/kb-vault-ids.ts —— 两枚**内置仓库**的 id，浏览器与服务端共用的那一份名字。
 *
 * 为什么单独一片叶子：这两个字符串两边都要用（服务端拿它认清单头两枚、客户端拿它决定
 * 「这一枚仓库的数据走哪条口」）。各写一遍字面量的话，一边改 id 另一边不会报错 ——
 * 表现是"切到任务规划链读不到东西"这种没人报得出因的红。
 * `mock/kb-vaults.ts` 从这里 re-export，所以定义只有这一处。
 */
/** 知识库（= 当下那个知识根，跟着 AZIYA_PRIVATE_ROOT 走；不落清单） */
export const KB_VAULT_ID = 'kb'
/** 任务规划链（= 账本 + 任务书那个根；数据口在 /api/tasks/doc*，真相源是 board.json） */
export const TASK_VAULT_ID = 'tasks'
export const BUILT_IN_VAULT_IDS = [KB_VAULT_ID, TASK_VAULT_ID] as const
/** 两枚内置仓库的人话名字。**界面在清单还没读回来时也要能切库**，所以这一份是前端自己的兜底行，
 *  不依赖服务端那一次读数 —— 否则「仓库清单读不出来」会把顶栏那格变成空菜单，连切回知识库都办不到。 */
export const BUILT_IN_VAULT_LABELS: Record<string, string> = { [KB_VAULT_ID]: '知识库', [TASK_VAULT_ID]: '任务规划链' }
export function isBuiltInVaultId(id: unknown): boolean {
  return (BUILT_IN_VAULT_IDS as readonly string[]).includes(String(id ?? ''))
}
