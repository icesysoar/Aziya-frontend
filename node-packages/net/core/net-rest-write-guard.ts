/**
 * lib/rest-write-guard.ts —— REST 写操作的**前置闸**那一格，单独一片叶子。
 *
 * 为什么不在 `lib/rest.ts` 上开一个 `setRestWriteGuard()` 导出：那个模块被十来把锁
 * `vi.mock('./rest.ts', () => ({ restFetch: … }))` 整份替掉，工厂里只列它认识的那几个名字。
 * 往 rest.ts 加一个新导出 ⇒ 凡是 import 到它的链路当场链不上，那批用例**一个都不跑**（0 test），
 * 报的还是"套件加载失败"这种看不出因的红（2026-10-15 实测两把 kb- 锁就这么死的）。
 * 所以这里给一个**没人 mock 过的新模块**：rest.ts 读它，注册方写它，两边都不必动 rest.ts 的导出表。
 * 用对象包一层而不是导出 `let`：导出 `let` 的绑定在各家桩里同样是新名字。
 */
/** 第三参 = 这一次请求那份连接配置（用户 2026-10-16 第 1 条：同一台机器上两张画布的同一域节点
 *  可以各挂各的仓库 ⇒ 闸不能只看模块级那一枚全局库位，必须看得见**这一次**问的是哪枚库。
 *  刻意写成**可选**：注册方与各家桩里那批 `(path, method) => …` 的闭包照样满足这个签名，
 *  不必一处一处补参数（少一个 mock 就整只套件链不上，是本仓点过的形状）。 */
export type RestWriteGuard = ((path: string, method: string, cfg?: unknown) => unknown) | undefined

/** `current` = 此刻生效的闸；返回**非 undefined** 就当作这次调用的结果（不发请求） */
export const restWriteGuard: { current: RestWriteGuard } = { current: undefined }
