/**
 * kb-new-name.ts — 「＋ 新建」那颗钮给的新文件名怎么编号（判据一处，板块只调它）
 * ============================================================================
 * 用户 2026-10-12：「不要再用『新建视图-N』这种命名了」—— 名字有两件事要同时说清：
 *  · **前缀跟着档走**（kb / tasks / agents 各一个说人话的名字），
 *  · **号取同前缀那一批里的最大号 +1**，不是「清单长度 +1」。
 *
 * 第二条不是洁癖而是覆盖事故：盘上如果只剩 `知识库视图-2.base`（第一份被删过），
 * 数组长那个算法算出来的正是 `知识库视图-2.base` —— 按「保存」就是把用户那一份盖掉。
 * 这与 `applyCardAdd` 里 `nextCardId(board)` 同一手法：号要从**盘上真有的那些**里取最大值，
 * 不能从"我看得见几条"里数。
 *
 * prefix 取自本文件那份 `BASE_PREFIXES` 名单（不是用户输入），所以直接拼进 RegExp 不涉注入；
 * 名单要加一档就改这一处，板块与锁都跟着它。
 */
export const BASE_PREFIXES: Record<string, string> = {
  kb: '知识库视图',
  tasks: '任务看板',
  agents: '接管名册',
  wq: 'WQ阿尔法库',
  'wq-pyramid': 'WQ点亮证据',
}

/** 这一档的前缀：认不到的档不猜一个，退回知识库那一档的名字（旧行为，界面上看得懂） */
export function basePrefixOf(source: string): string {
  return BASE_PREFIXES[source] || BASE_PREFIXES.kb
}

export function nextBaseName(existing: Array<string | { name?: string } | undefined>, prefix: string): string {
  let max = 0
  for (const e of existing) {
    const name = typeof e === 'string' ? e : String(e?.name || '')
    const m = new RegExp(`^${prefix}-(\\d+)\\.base$`).exec(name)
    if (m) max = Math.max(max, Number(m[1]) || 0)
  }
  return `${prefix}-${max + 1}.base`
}
