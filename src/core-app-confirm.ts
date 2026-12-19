import { reactive } from 'vue'
/**
 * 应用内的确认弹窗（替代 `window.confirm`）：系统那一份是**操作系统的窗口** ——
 * 不受主题管、位置不由我们定、按下去还把整页冻住。参照物 Obsidian 的 `ConfirmationDialog`
 * 把这三件事都收在页面里做（`.modal-container` 居中 + `.modal-bg` 吃空白点击 + Esc 关）。
 * 一处状态、一处渲染（`components/AppConfirmModal.vue` 挂在 App.vue，全应用一份）：
 * 板只调 askConfirm()，不各自再摆一层浮层。
 * ⚠ 「问一句要填字」那一档**没有导出**：唯一要它的 `kb-base-view` 拖卡归档，合同是**同步**谓词
 *   （判据 `kb-move-ask.ts` 把 `resolveDropKind(..., () => confirm(t))` 当同步用），把交进去的
 *   答案换成 Promise 会**恒真** —— 表现是"没点头也照样归档"，比系统弹窗危险得多。
 *   要做得连调用点与那份锁的辅助函数一起改 async（一次改一处必红）；本轮试过、红了、整批退回。
 */
export type ConfirmSpec = {
  title: string
  body: string
  /** 主按钮那一格的字（参照物把确认框的主按钮叫 `button.mod-cta`） */
  cta?: string
  /** 参照物那一档 `button.mod-destructive.mod-cta`：删除类动作把主按钮换成错误色 */
  destructive?: boolean
  /** 输入档专用（2026-12-06 壳补 #6 给包开放）：占位提示与预填默认值 */
  placeholder?: string
  defaultValue?: string
  /** 多行档专用：textarea 行数；不传默认 8 */
  rows?: number
}

export type ConfirmState = {
  open: boolean
  /** 'prompt' 多画一行输入框；'prompt-multiline' 多行输入（contract-12 给包编辑目标等长文本用）；主按钮交回文字而不是真假 */
  kind: 'confirm' | 'prompt' | 'prompt-multiline'
  title: string; body: string; cta: string; destructive: boolean; value: string; placeholder: string
  /** 多行档的行数（textarea rows），默认 8 */
  rows: number
}

export const confirmState = reactive<ConfirmState>({
  open: false, kind: 'confirm', title: '', body: '', cta: '确定', destructive: false, value: '', placeholder: '', rows: 8,
})

type Settler = (v: boolean | string | null) => void
let resolveCurrent: Settler | null = null

/** 屏上此刻有没有弹窗（板用它决定要不要挂那层"点外收口"的底垫） */
export function confirmIsOpen(): boolean {
  return confirmState.open
}

/** 摆一层。同一时刻只开一层：上一问没答完就按"取消"结掉，不留悬挂的 await。 */
function show(spec: ConfirmSpec, kind: 'confirm' | 'prompt' | 'prompt-multiline'): void {
  if (resolveCurrent) {
    const prev = resolveCurrent
    resolveCurrent = null
    prev(kind === 'confirm' ? false : null)
  }
  const textKind = kind !== 'confirm'
  confirmState.open = true
  confirmState.kind = kind
  confirmState.title = spec.title
  confirmState.body = spec.body
  confirmState.cta = spec.cta || (textKind ? '好' : '确定')
  confirmState.destructive = !!spec.destructive
  confirmState.value = textKind ? String(spec.defaultValue ?? '') : ''
  confirmState.placeholder = spec.placeholder || ''
  confirmState.rows = spec.rows || 8
}

/**
 * 问一次。回 `true` = 按下主按钮；`false` = 取消 / Esc / 点空白。
 */
export function askConfirm(spec: ConfirmSpec): Promise<boolean> {
  show(spec, 'confirm')
  return new Promise<boolean>((resolve) => {
    resolveCurrent = (v) => { close(); resolve(v === true) }
  })
}

/** 问一句要填字的（参照物 `inputPrompt`）。回文字，或 `null` = 取消 / Esc / 点空白。 */
export function askPrompt(spec: ConfirmSpec): Promise<string | null> {
  show(spec, 'prompt')
  return new Promise<string | null>((resolve) => {
    resolveCurrent = (v) => { close(); resolve(typeof v === 'string' ? v : null) }
  })
}

/**
 * contract-12 多行输入档（给包编辑目标等长文本用）：回文字，或 `null` = 取消 / Esc / 点空白。
 * 与 askPrompt 同一套状态机与出口（settlePrompt），只是渲染 textarea 而不是单行 input ——
 * 包不再 `createElement('textarea')` 手搓弹层（R13）。
 */
export function askPromptMultiline(spec: ConfirmSpec): Promise<string | null> {
  show(spec, 'prompt-multiline')
  return new Promise<string | null>((resolve) => {
    resolveCurrent = (v) => { close(); resolve(typeof v === 'string' ? v : null) }
  })
}

function close(): void { confirmState.open = false; resolveCurrent = null }

/** 主按钮与取消两条路都走这里（组件里那一颗颗钮只认这一个出口） */
export function settleConfirm(v: boolean): void {
  if (resolveCurrent) resolveCurrent(v)
}

/** 输入档的出口：交回文字，或 `null` = 取消 */
export function settlePrompt(v: string | null): void {
  if (resolveCurrent) resolveCurrent(v)
}
