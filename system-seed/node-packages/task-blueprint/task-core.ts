/**
 * task-core.ts — 任务域的**判据**（纯函数、零 I/O、浏览器安全）
 * ============================================================================
 * 这一层为什么还在：落盘层（`src/mock/task-store.ts`）只管路径合法、形状合法、读写不撒谎，
 * 而「一张账本行怎么变成一份能交给助手施工的文本」是判断。混在 I/O 层就只能起进程测，
 * 本仓已经说过几次：**没有行为例的形状等于没有锁**。
 *
 * 2026-10-03 用户把任务链收成四型（「验证挪去验证链 / 挑卡与领取没用 / 留下的必须有可调参数」）
 * 之后，这一层只剩 `draftTaskDoc` 一个函数：`buildPlan` / `pickRow` / `decideClaim` /
 * `decideClose` / `decideCloseReceipt` / `closeDraftText` / `stepsOf` 都随那五型一起删掉了，
 * **不留成"代码在而语义已废"**（那条判据：注释与命名承诺一个不存在的机制，下一个人就会
 * 往里写文件然后困惑为什么没效果）。"谁接了这张"这件事的判据在 `lib/task-board.ts` 的
 * `holdersFromMoves`（活动流水 → 持有人），写口在 `mock/task-board-store.ts` 的 move/edit。
 *
 * 账本判据本身**不在这里重写** —— 一律引 `src/lib/task-ledger.ts`（唯一一处，
 * `agents-ledger` / `task-ledger` 两把锁与图共用同一份）。
 */
import { domainOf, KIND_LABELS, type LedgerRow } from '../task/core/task-ledger.ts'
import { statusMark } from '../task/core/task-status-mark.ts'

/**
 * 把账本的一行转成一份施工图文本（`src/scripts/tasks-transfer.ts` 用它补齐缺的卡；
 * 已有文件一律不动 —— 覆盖别人手工填过的正文是更坏的那种错）。
 *
 * 三条口径写在这里而不是藏在实现里（本函数产出的文本会被人和助手当"要做什么"读）：
 *  ① `verify:` 只写**账本结构判据**（任务列非空 / 依据列非空 / 卡号形状 / 状态仍开着）。
 *     这四条图现在就算得出来，所以「判据齐了」是真话；**不写**「功能已实现」那种图验不了的判据 ——
 *     写了就是让下一个整图跑出一个拿不到的读数，再把「验不过」读成「活没干好」（§1.6）。
 *  ② 真要做的事原样搬进正文的「人工判据」，并明写图算不出来、回填时人逐条打勾 ——
 *     这一段是**给接手的助手看要做什么**，不是给门禁当证据。
 *  ③ frontmatter 走本仓 store 的逐行 JSON 形状（`knowledge-store.ts:47` 的 `parseKbDoc` 认它），
 *     不写 YAML 块数组 —— 块数组会被解析成**字符串**，判据整表静默进不去（实测过）。
 */
/**
 * 正文里「回填那一格怎么写」与「图那一格怎么写」的**唯一措辞源**（用户 2026-10-12「后续所有任务都按这个规范」）。
 * 为什么要提成常量而不是留在模板里：`tasks-doc-pointers.ts` 那两条退役标注规则把 `to` **直接取这两个值**，
 * 于是模板改了而存量没改这件事，下一次 `npm run tasks:pointers:write` 会自动跟上 ——
 * 抄第二份文字就是造第二真相源（§2.10 一能力一描述源），而这两行是 118 份任务书里逐字重复的那两行。
 */
export const DOC_DROP_HINT = `- [ ] 做完后把状态与日期回填清单：在 Base 视图那颗节点的「看板（按状态）」那一屏把它**拖到「${statusMark('done')}」列**（或点「移到…${KIND_LABELS.done}」），助手则走 \`task_update\` 的 \`move\`（写动作要 \`confirm:true\`）；直接改任务账那一行也算，下一轮对账会把它收进清单 —— 图本身不写账`

export const DOC_GRAPH_LINE = '- 图：`.aziya/workflows/wf-tasks.json`（任务规划链 —— 那一屏现在是一颗 `kb-base-view`：参数「行来源」切 tasks，四种画法 = 看板（按状态）/ 里程碑（卡片）/ 全部（表）/ 里程碑推进；那份 `.base` 定义用 `npm run kb:bases` 落盘。旧那五型 task/* 已从节点库退役，别再往图上看它们的原名）'

export function draftTaskDoc(row: LedgerRow, milestone = ''): string {
  const domain = domainOf(row)
  const ms = (milestone || '').trim() || `域：${domain}`
  const task = String(row.task || '').replace(/\r?\n/g, ' ').trim()
  const basis = String(row.basis || '').replace(/\r?\n/g, ' ').trim()
  const checks = [
    { desc: '这一行的任务列说得出做什么（不空）', op: 'not_empty', path: 'task' },
    { desc: '这一行的依据列点名了条款或先例（那类掉列病）', op: 'not_empty', path: 'basis' },
    { desc: '卡号形状是账本里的形状', op: 'regex', path: 'id', expected: '^T-\\d{1,4}[a-z]?$' },
    { desc: '状态仍是未完成的一档（待办/进行中/部分完成）—— 结项前该如此', op: 'regex', path: 'status', expected: '待办|进行中|部分完成' },
  ]
  const lines = [
    '---',
    `title: ${JSON.stringify(task.slice(0, 160))}`,
    `milestone: ${JSON.stringify(ms)}`,
    `verify: ${JSON.stringify(checks)}`,
    '---',
    '',
    `# ${row.id} · ${task || '（任务列为空 —— 这一格要先补）'}`,
    '',
    '> 这份任务书是从任务清单**转移**过来的（清单权威源 = `.aziya/tasks/board.json`，任务账那张表是它的导出视图；生成器：`task-blueprint/task-core.ts` 的 `draftTaskDoc`）。',
    '> 权威源是那份清单而不是这份文本；施工图是给接手的助手看的，不是第二份账。',
    '',
    '## 图现在能验的部分（`verify:` 那四条）',
    '',
    '只读任务账这一行的形状与非空 —— 结项流水里那三条 `checks` 就是这个读数。',
    '**它不等于「这活干完了」**：下面的人工判据图算不出来，别拿四条绿当交付。',
    '',
    '## 人工判据（图算不出来，回填时逐条打勾）',
    '',
    `- [ ] ${task || '（任务列为空，先回账本补这一格）'}`,
    `- [ ] 依据：${basis || '（依据列为空 —— 这一格本来就该红，见上面第二条判据）'}`,
    DOC_DROP_HINT,
    '',
    '## 落点',
    '',
    '- 清单：`.aziya/tasks/board.json`（**权威源**；图只读不改）。人读的那张四列表是它的导出视图，分两卷：活跃卷 `.aziya/tasks/board.md`（只装未终结态）+ 历史卷 `.aziya/tasks/history/board-YYYYQn.md`（终态按完成季度封存，§2.19）—— **只开活跃卷会漏掉所有已完成的卡**',
    '- 判据：`src/lib/task-ledger.ts`（账本行与三态）+ `src/lib/task-board.ts`（清单形状、三方对账、持有人与筛选）；读写：`src/mock/task-store.ts` + `src/mock/task-board-store.ts`',
    DOC_GRAPH_LINE,
    '',
  ]
  return lines.join('\n')
}
