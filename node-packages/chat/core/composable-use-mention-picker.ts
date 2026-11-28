/**
 * composables/useMentionPicker.ts — @提及弹层的唯一实现（2026-09-25 从 ChatComposer 抽出）
 * ============================================================================
 * 为什么要抽：融合后聊天页的输入栏是 `chat-input`，而 @ 弹层只长在
 * `group-composer/ChatComposer.vue` 里 ⇒ 用户在聊天页里 @ 成员**没有任何快捷候选**
 * （2026-09-25 用户实测「@他好像没有显示快捷的@对象」）。两处各写一份必然漂移，
 * 所以判定/过滤/键盘劫持/插入只留这一份。
 *
 * 与旧实现的两处刻意的差：
 *  ① 词形从 `@([a-zA-Z0-9_-]*)` 放宽到 `@([^\s@]*)` —— 成员名多为中文，
 *     旧正则下打「@夏」根本不触发弹层；
 *  ② 插入的是**显示名**（无空格时），不是内部 id —— 群里读气泡的人看得懂"夏梓亚"，
 *     看不懂"euler"。后端 `resolveMentions/resolveAliasExact` 两种都认（id 与显示名同解析）。
 */
import { computed, ref, type ComputedRef, type Ref } from 'vue'
export interface MentionCandidate {
  id: string
  name: string
  /** 额外可搜的字（如一篇笔记的别名）。显示仍用 name，插进正文仍用 mentionTokenOf ——
   *  把别名并进 name 会让那两颗变成带空格的一串，插入的 token 当场退成文件名。 */
  hay?: string
  /** 身份色（群聊侧栏/气泡用；提及弹层本身不消费，留给宿主渲染） */
  color?: string
  /** 候选种类：成员 / 文件 / 目录（宿主据此换标题与图标；不传按成员处理） */
  kind?: 'member' | 'file' | 'dir'
  /**
   * 完整插入串（含触发符与收尾）。文件引用用它插 `@path ` 或 `@"path with spaces" `；
   * 不传时沿用 mentionTokenOf 的老规则（成员名 / id）。
   */
  insert?: string
}

/**
 * 触发器：`@` 是唯一的原始用法（2026-09-25 从 ChatComposer 抽出时只认 @）。
 * 知识库第二批要 `#`（标签）与 `[[`（双链）—— 判定/过滤/键盘/插入这套动作
 * 与 @ 一模一样，只差「触发串 + 补全后缀」，所以在这里加一层参数，
 * 而不是给编辑器再写一份弹层（两份必然漂移）。
 */
export interface MentionTrigger {
  /** 触发串，如 '@' / '#' / '[[' */
  open: string
  /** 补全时跟在词后的收尾（'[[' → ']]'；不给 = 补一个空格） */
  close?: string
  /** 作用在「光标之前那段文本」上，认出正在输入的 token（组 1 = 已打的字） */
  re: RegExp
  /**
   * 从匹配结果里取「查什么」的那一格。缺省 = 组 1。
   * 为什么要有：`@` 既要认 `@path` 又要认 DSH 那条 `@"path with spaces` 的引号形，
   * 两种写法的查询串在**不同的组**里，取法必须由触发器自己说。
   */
  queryOf?: (m: RegExpExecArray) => string
  /**
   * 额外的「这一处到底算不算这个 token」判据，收「光标之前那段文本」。
   * 为什么要有这一格：只按 re 认结尾会把**正文里本来就有的**那个符号当成刚打出来的触发符 ——
   * Markdown 源码里 `#` 是标题、`[[` 到处都是，鼠标点到它后面就弹补全，Obsidian 不这么干。
   */
  guard?: (head: string) => boolean
}

/** 默认取「组 1 = 已打的字」；`@"..."` 那类把查询串放在别的组时由 trigger 自带 queryOf */
const queryOfMatch = (m: RegExpExecArray): string => String(m[1] ?? '')

const MENTION_TRIGGER: MentionTrigger = {
  open: '@',
  // 2026-11-13 对齐 DSH `activeAtToken`（context/file-reference/grammar.ts）：
  // ① `@` 前必须是行首或空白 —— 邮箱里的 @ 不是补全触发；
  // ② 认 `@"path with spaces` 这一形（引号可未闭合，目录会停在开引号上继续往下钻）。
  re: /(?:^|\s)(@"[^"]*|@[^\s@]*)$/,
  queryOf: (m) => (m[1].startsWith('@"') ? m[1].slice(2) : m[1].slice(1)),
}
/** 知识库编辑器口径：# 与 [[ 两套候选共用一份弹层 */
export const KB_TRIGGERS: MentionTrigger[] = [
  {
    open: '#',
    re: /#([\p{L}\p{N}_/-]*)$/u,
    // Obsidian 的标签规则：`#` 前面必须是行首或空白，所以 `C#`、`x#` 不算开了一个标签，
    // 而标题那一行的 `#` 只在**刚打出来**时才算触发 —— 鼠标事后点上去不算（见 Board 那侧只在 input 上 detect）。
    guard: (head) => head.length === 1 || /[\s(>]$/.test(head.slice(0, -1)),
  },
  {
    open: '[[',
    close: ']]',
    re: /\[\[([^\[\]]*)$/,
    // 已经是 `[[[`（或更长一串）时不弹：那是别的东西，不是正在打的双链
    guard: (head) => !/\[$/.test(head.slice(0, -2)),
  },
]

export interface MentionPickerOptions {
  /** 候选（返回空数组 = 无候选，弹层自然不出现）；带触发器参数供多口径共用 */
  candidates: (trigger: MentionTrigger) => MentionCandidate[]
  /** 当前输入文本 */
  getValue: () => string
  /** 写回文本 */
  setValue: (next: string) => void
  /** 光标位置（textarea 的 selectionStart） */
  getCaret: () => number
  /** 插入后把光标放回指定位置并聚焦 */
  focusAt?: (pos: number) => void
  /** 总开关（如"未接频道线"时整块不启用） */
  enabled?: () => boolean
  /** 触发器清单；不传 = 只要 '@'（聊天两处调用方口径不变） */
  triggers?: MentionTrigger[]
}

/** 提及用的词：显示名无空格时用显示名，否则退回 id（保证插入后仍是单个 token） */
export function mentionTokenOf(c: MentionCandidate): string {
  const n = String(c.name || '').trim()
  return n && !/\s/.test(n) ? n : String(c.id || '')
}

/**
 * 「按名字挑这一条」的那一条判据（子串、不区分大小写，id 与显示名都算）。
 * 提层与快捷切换共用它一处 —— 两处各写一遍的话，哪天一边认别名另一边不认，
 * 用户读到的就是「[[ 里找得到而 Ctrl+O 找不到」这一类没法解释的差。
 */
export function mentionMatched(c: MentionCandidate, q: string): boolean {
  const k = String(q ?? '').toLowerCase()
  if (!k) return true
  return String(c.id ?? '').toLowerCase().includes(k)
    || String(c.name ?? '').toLowerCase().includes(k)
    || String(c.hay ?? '').toLowerCase().includes(k)
}

export function useMentionPicker(opts: MentionPickerOptions): {
  open: Ref<boolean>
  query: Ref<string>
  index: Ref<number>
  list: ComputedRef<MentionCandidate[]>
  enabled: ComputedRef<boolean>
  detect: () => void
  apply: (c: MentionCandidate) => void
  close: () => void
  /** 返回 true = 键盘事件已被弹层消费，调用方不要再走自己的 Enter 发送 */
  onKeydown: (e: KeyboardEvent) => boolean
} {
  const open = ref(false)
  const query = ref('')
  const index = ref(0)
  // ref 而非普通变量：active 换了，enabled/list 这两个 computed 必须重算（普通变量不进依赖追踪）
  const active = ref<MentionTrigger>(MENTION_TRIGGER)

  const enabled = computed(() => (opts.enabled ? opts.enabled() : true) && opts.candidates(active.value).length > 0)
  const list = computed<MentionCandidate[]>(() => {
    const q = query.value
    return opts.candidates(active.value).filter((c) => mentionMatched(c, q))
  })

  function detect(): void {
    const v = opts.getValue()
    const caret = opts.getCaret() ?? v.length
    const head = v.slice(0, caret)
    const hit = (opts.triggers ?? [MENTION_TRIGGER]).find((t) => (opts.enabled ? opts.enabled() : true)
      && t.re.test(head) && (!t.guard || t.guard(head)))
    if (!hit) { open.value = false; return }
    active.value = hit
    if (!enabled.value) { open.value = false; return }
    const m = hit.re.exec(head)
    query.value = m ? (hit.queryOf ?? queryOfMatch)(m) : ''
    index.value = 0
    open.value = list.value.length > 0
  }

  function apply(c: MentionCandidate): void {
    const v = opts.getValue()
    const caret = opts.getCaret() ?? v.length
    const trig = active.value
    const head = v.slice(0, caret)
    // 文件引用自带完整插入串（含 @ 与引号/空格）；成员仍按老规则拼
    const insertion = c.insert ?? `${trig.open}${mentionTokenOf(c)}${trig.close ?? ' '}`
    // 只换 token 本体，不吃掉 token 前面那个空白（`(?:^|\s)` 那一格是判据不是词）
    const m = trig.re.exec(head)
    const lead = m ? (m[0].length - m[0].trimStart().length) : 0
    const tokenStart = m ? m.index + lead : head.length
    const nextHead = head.slice(0, tokenStart) + insertion
    opts.setValue(nextHead + v.slice(caret))
    open.value = false
    query.value = ''
    opts.focusAt?.(nextHead.length)
  }

  function close(): void {
    open.value = false
  }

  function onKeydown(e: KeyboardEvent): boolean {
    if (!open.value) return false
    const n = list.value.length
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (n) index.value = (index.value + 1) % n
      return true
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (n) index.value = (index.value - 1 + n) % n
      return true
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.isComposing) {
      e.preventDefault()
      const c = list.value[index.value]
      if (c) apply(c)
      return true
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      open.value = false
      return true
    }
    return false
  }

  return { open, query, index, list, enabled, detect, apply, close, onKeydown }
}
