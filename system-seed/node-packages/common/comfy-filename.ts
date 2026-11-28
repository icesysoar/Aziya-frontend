/**
 * src/node-packages/common/comfy-filename.ts — ComfyUI 那一格的**文件名读法**（叶子，零 import）
 * ============================================================================
 * 为什么收成一处：`%date:yyyyMMddhhmmss%` 这种令牌此前只有 krea2-replica 的序列化器会展开
 * （`expandDateTemplate` 写在该包 client.ts 里），qwen21-replica 那份没有 —— 于是同一格写法
 * 在两个复刻页上一个出时间戳名、一个把 `%date:…%` **原样交给后端**。那不是「名字丑一点」的问题：
 * 那件令牌是 ComfyUI **前端**在提交时展开的，我们直提 `/prompt` 绕过前端，后端拿到字面量后
 * 在 Windows 上后果是一串字面占位符进文件名（本机 0.38.2 实测未报 [Errno 22]，直接把 `%date:…%` 写进了产物名）。
 * 「储存图片」合成一颗之后，展开这件事必须只有一个实现，否则板块上写「将存成 X」而提交出去是 Y，
 * 又回到 §1.6 那句「界面说的必须是真的」。
 *
 * 令牌表按 ComfyUI 前端文档的那一份取（`yyyy MM dd hh mm ss`），认不出的片段**原样留着**：
 * 把不认识的东西吃掉就是替用户编一个他没写过的文件名（与「拿不到别说 0」同一条判据）。
 */

/** 认 `%date:FORMAT%`；一层不嵌套（ComfyUI 也没嵌套） */
const DATE_TOKEN_RE = /%date:([^%]+)%/g

/** 只展开一次：展开结果里若再含令牌也不再展开（用户写的字面文本不该被反复重写） */
export function expandDateTemplate(v: string): string {
  if (!v.includes('%date:')) return v
  return v.replace(DATE_TOKEN_RE, (_m, fmt: string) => {
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const table: Record<string, string> = {
      yyyy: String(d.getFullYear()),
      MM: pad(d.getMonth() + 1),
      dd: pad(d.getDate()),
      hh: pad(d.getHours()),
      mm: pad(d.getMinutes()),
      ss: pad(d.getSeconds()),
    }
    return fmt.replace(/yyyy|MM|dd|hh|mm|ss/g, (t) => table[t] ?? t)
  })
}

/** 有没有未展开的令牌（板块用来如实说「这一格会原样进文件名」） */
export function hasUnexpandedToken(v: string): boolean {
  return /%[^%]+%/.test(expandDateTemplate(v))
}

/**
 * 板块上那句「将存成 …」。
 * 说的是**前缀**而不是完整文件名 —— ComfyUI 还会在后面接 `_00001_` 这类序号，
 * 把它写成完整文件名就是替对方承诺一件我们不知道的事（真实文件名以运行后 history 回来的为准）。
 * 空那一格单独说一句：两个复刻序列化器对「没填」的处理本来就不一样（krea2 原样交、qwen21 不写这一键），
 * 所以这里不假装「空 = 某个具体名字」，只说清它会交给 ComfyUI 自己的默认名 —— 那是两种情形共同的真话。
 */
export function saveNameReadout(prefix: string): string {
  const p = String(prefix || '').trim()
  if (!p) return '没填前缀 ⇒ 交给 ComfyUI 用它的默认名（想自己命名就在这格里写）'
  const expanded = expandDateTemplate(p)
  return `前缀展开后 = ${expanded}（ComfyUI 再自动接序号）`
}
