/**
 * replica-fragment.ts — 「这一颗其实什么都没算」的唯一判据
 * ============================================================================
 * 为什么要有这一份（2026-10-09 实测）：复刻族那两块板的执行器交回的是**参数回显**
 * （`krea2-replica/executor.ts:47` 与 `qwen21-replica/executor.ts:28` 各造一份
 * `{<族>Replica:true, comfyClass, values}`），引擎把它当普通出值收下并计入成功 ——
 * 于是那张 41 颗的复刻页跑完报的是 **「成功 29/29，耗时 6.8ms」**，而 `LoadImage` 交回的
 * `IMAGE` 是**空字符串**、`KSampler` 交回的是它自己的 widget 值。用户看到的"跑完了但什么都没出来"
 * 就是这么来的：不是某颗坏了，是**整页都是没执行的透传，而我们在报成功**。
 *
 * 本文件不做拦截、不改 `ok` 的含义（那会牵动机器面与一堆锁），只做一件事：
 * 让引擎能把「真算过的」与「片段透传」分开**说清楚**。宪法 §1.6 那条「不许把失败说成成功」
 * 在这里的延伸是：**不许把"没做"说成"做了"**。
 *
 * 判据认的是那两族共同的**形状**而不是名字：带 `comfyClass` + `values` 且带一个 `*Replica` 标记。
 * 认名字会漏（第三族将来会加自己的键），认形状则两边各自怎么命名都抓得到。
 */
const FRAGMENT_MARKER_RE = /^[a-z0-9]+Replica$/i

export interface ReplicaFragment {
  comfyClass: string
  values: Record<string, unknown>
}

/** 这个值是不是「参数回显」那份片段（不是算出来的数据） */
export function replicaFragmentOf(value: unknown): ReplicaFragment | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const o = value as Record<string, unknown>
  const marked = Object.keys(o).some((k) => FRAGMENT_MARKER_RE.test(k) && o[k] === true)
  if (!marked) return null
  if (typeof o.comfyClass !== 'string' || !o.values || typeof o.values !== 'object') return null
  return { comfyClass: o.comfyClass, values: o.values as Record<string, unknown> }
}

/**
 * 一颗节点的产出是不是**全是**片段。
 * 「全是」而不是「有一个」：混合节点（一边真算一边透传）该按真算的那半报，
 * 否则又会走到另一个假话里去 —— 把算过的说成没算。
 */
export function allReplicaFragments(portValues: unknown[]): boolean {
  if (!portValues.length) return false
  return portValues.every((v) => replicaFragmentOf(v) !== null)
}

/**
 * 给人看的那一句。**刻意不报「真算了几颗」**：实测过就明白那半句撑不住 ——
 * 那张复刻页里 `LoadImage` 交回的是 `{"IMAGE":""}`（空产出，不是片段形状），它会被算进「真算」，
 * 于是那句话又把「没查出问题」说成了「确认没问题」，与本文件要治的病同一种。
 * 只说抓得到的那一维：哪几颗交回的是自己的参数。剩下的要判，得按端口类型逐个看空产出，
 * 那是另一张卡的事，不在这里顺手写成一句半真半话的读数。
 */
export function fragmentSummaryLine(fragmentCount: number): string {
  if (!fragmentCount) return ''
  return `其中 ${fragmentCount} 颗是复刻族片段透传（没执行，交回的是自己的参数 —— 出图/出数据不会发生）`
}

/**
 * 一颗节点跑完，界面该把它涂成哪一档（三条运行入口共读这一处）。
 *
 * 2026-10-28 用户实拍：「没有按 comfyUI 那样运行到哪亮到哪，而是全部亮起」。成因不是高亮写错了，
 * 是**亮的那件事没做**：复刻/镜像那一族的执行器 0 秒交回自己的参数，真正算它们的是生成节点那一次
 * 整图提交 ⇒ 逐颗涂 done 就是整屏同时绿，而十几分钟里真的在算的那一颗反而挑不出来。
 * 所以「全是片段」这一档交回空串 = 屏幕上不画状态，等引擎把那一帧报到这颗（见各族的编译键 →
 * 画布 id 映射）再亮。**出错照旧涂 error** —— 没做不是失败，但失败绝不能被涂成没做。
 */
export function nodeOutcomeStatus(output: unknown, err?: unknown): string {
  if (err) return 'error'
  const ports = output && typeof output === 'object' ? Object.values(output as Record<string, unknown>) : []
  return allReplicaFragments(ports) ? '' : 'done'
}

/**
 * 把那句话**报到人看得见的那一层**。
 * 为什么要单独一条口（2026-10-09 实测）：引擎的 `_log` 在画布那侧只进 `logger.info`（控制台），
 * 而日志面板读的是 `executionLogs` —— `ui-store.setPageResults` 那一份 `logs` **当场被丢弃**
 * （它自己的注释写着「此处不再覆盖」）。所以只加引擎那一行，用户在屏幕上什么都看不见，
 * 这次修复对他就是假的。两条画布运行口（`App.runGraph` 与 `useWorkflowRunner`）都调这里，
 * 措辞仍由 `fragmentSummaryLine` 那一处出（一能力一描述源）。
 * @param fragments 引擎回包里点名的那批节点 id
 * @param log 落点注入（画布侧传结构化日志；测试传数组收集）
 */
export function announceFragments(fragments: string[], log: (message: string) => void): boolean {
  const line = fragmentSummaryLine(fragments?.length || 0)
  if (!line) return false
  const named = fragments.slice(0, 4).join('、')
  log(fragments.length > 4 ? `${line}：${named} …共 ${fragments.length} 颗` : `${line}：${named}`)
  return true
}
