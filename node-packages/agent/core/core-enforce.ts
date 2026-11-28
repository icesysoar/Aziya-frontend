/**
 * runtime/workbench/enforce.ts — 建票前的纯决策（哪些拦、哪类拦、能不能强制发出）。
 * 只在闸门 = enforce 时参与分支；shadow（缺省）一律放行，判定只记录不拦。
 * 三类拦：
 *  · 模型没整理出结构化需求、但用户原句本身够清楚 ⇒ `model-side`（我们这边的问题，给强制发出）；
 *  · 原句含糊（没对象/没验收）⇒ `bad-requirement`（让用户补，不给强发）；
 *  · 结构化了但缺目标/验收 ⇒ `missing-goal` / `missing-acceptance`（不给强发）。
 * 判定器自身出错 ⇒ `unknown-allow`（无法判定就放行 + 记日志，绝不按 reject 处理）。
 */

export type EnforceCause =
  | 'missing-goal'
  | 'missing-acceptance'
  | 'missing-agent'
  | 'bad-requirement'
  | 'model-side'
  | 'unclear'
  | 'unknown'
  | ''

export interface EnforceDecision {
  action: 'block' | 'unknown-allow' | 'allow'
  cause: EnforceCause
  reasons: string[]
  canForce: boolean
}

export interface EnforceOpts {
  mode: string
  hasTasks: boolean
  judgment?: Record<string, unknown> | null
  draftStatus?: string
  rawText?: string
  error?: string
}

/**
 * 原句是否「本身说得清楚」：有可核验的完成判据（点名测试/命令/「确认通过」这类验收话）。
 * 含糊的主观话（「更好看」「全新设计」）没有判据 ⇒ 不算清楚。这是保守启发式，
 * 只用来决定「模型没结构化」时归谁的责任，不替用户判需求对错。
 */
function looksClear(raw: string): boolean {
  const t = String(raw || '').trim()
  if (t.length < 6) return false
  if (/\.(test|spec)\.[a-z0-9]+/i.test(t)) return true
  if (/(确认|验收|确保|保证|验证).{0,16}(通过|成功|生效|可用|一致)/.test(t)) return true
  if (/(重跑|跑|运行|执行).{0,16}(测试|用例|test|脚本|命令)/i.test(t)) return true
  return false
}

export function decideEnforce(opts: EnforceOpts): EnforceDecision {
  const { mode, hasTasks, judgment, draftStatus, rawText, error } = opts
  // 影子档 / 闲聊无任务 ⇒ 原样放行（判定不参与既有分支）
  if (mode !== 'enforce') return { action: 'allow', cause: '', reasons: [], canForce: false }
  if (!hasTasks) return { action: 'allow', cause: '', reasons: [], canForce: false }
  // 判定器异常 / 拿不到判定 ⇒ 无法判定就放行（调用方另记一条日志）
  if (error) return { action: 'unknown-allow', cause: 'unknown', reasons: [error], canForce: false }

  const structured = draftStatus === 'structured'
  if (structured && judgment?.verdict === 'pass') return { action: 'allow', cause: '', reasons: [], canForce: false }

  if (!structured) {
    if (looksClear(rawText || '')) {
      return {
        action: 'block',
        cause: 'model-side',
        canForce: true,
        reasons: ['原句已有明确对象与验收判据', '模型这一轮没给出结构化需求'],
      }
    }
    return {
      action: 'block',
      cause: 'unclear',
      canForce: false,
      reasons: ['原句缺明确对象或验收标准'],
    }
  }
  // 结构化了但判定没过 ⇒ 缺验收（缺目标的情形由判定器细分，这里统一按缺判据拦）
  return {
    action: 'block',
    cause: 'missing-acceptance',
    canForce: false,
    reasons: ['结构化需求缺验收标准'],
  }
}

/** 被拦时念给用户的那一句（只在 action==='block' 时调）。只说人话，不带规则编号。 */
export function blockMessage(cause: EnforceCause, reasons?: string[]): string {
  switch (cause) {
    case 'model-side':
      return '你说得够清楚，是我这边没把它整理成结构化需求（模型这一轮没给出 requirement）。可以点「确认后仍要发出」直接派，或补一句验收标准让我重新整理。'
    case 'unclear':
      return '这句里没看到目标与完成标准。补一句「要达成什么、怎样算办成」，我再整理派单。'
    case 'bad-requirement':
      return '这句我还听不出怎样算办成。补一句明确的对象和验收标准（比如改哪个页面、跑哪条测试确认），我再整理派单。'
    case 'missing-acceptance':
      return '需求整理出来了，但还缺验收标准（怎样算办成）。补一句判据我再发。'
    case 'missing-goal':
      return '还缺一个明确的目标：要说清改什么、达成什么，我再派单。'
    case 'missing-agent':
      return '这件事还没找到合适的接手助手，先不派。'
    default:
      return reasons?.join('；') || '这一条先不派，补清楚再说。'
  }
}