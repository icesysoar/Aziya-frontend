/**
 * repeat-reminder.ts — 连续重复调用检测护栏（，移植 dsh 0.6 guard/repeat-tool-reminder）
 * ============================================================================
 * 只读纯函数模块：**只提醒、不否决**（advisory）—— 检测到模型连续用完全相同的
 * 参数重复同一工具调用（典型死循环征兆）时，产出一段注入给模型的系统提示文本，
 * 由循环层以 user 消息形式挂在回灌结果之后。执行不受影响。
 *
 * 对齐 dsh 的关键决策（packages/guard/repeat-tool-reminder）：
 *   - 链式计数：**连续**同名同参才算一条链（参数规范化为深排 key 后的 JSON，
 *     属性序不同 → 同一 key）；换一个调用即断链重计。
 *   - 阈值 [3, 5, 8]：命中 thresholds[0] 给温和提醒（先分析上次结果再决定），
 *     后续阈值给详细提醒（点名工具/连续次数/参数预览，预览截 500 字符，
 *     但链 key 永远比对**全文**）。
 *   - 配置错误（空阈值/含 <2 的数/重复项）在构造时即抛，不静默回落。
 */

export interface RepeatReminderOptions {
  /** 触发提醒的连续重复次数（升序、均为 ≥2 的整数；默认 [3,5,8]） */
  thresholds?: number[]
  /** 详细提醒中参数预览的最大字符数（默认 500；只截显示，不截比对） */
  argumentsPreviewChars?: number
}

/** 深排对象 key 使属性序不同的等价参数规范化为同一字符串 */
function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJsonValue)
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(record).sort()) sorted[key] = sortJsonValue(record[key])
    return sorted
  }
  return value
}

/** 调用参数的规范化链 key：可解析为 JSON → 深排后序列化；否则按原文比对 */
function canonicalCallKey(name: string, rawArguments: unknown): string {
  let canonical: string
  if (typeof rawArguments === 'string') {
    try {
      canonical = JSON.stringify(sortJsonValue(JSON.parse(rawArguments)))
    } catch {
      canonical = JSON.stringify(rawArguments)
    }
  } else {
    canonical = JSON.stringify(sortJsonValue(rawArguments ?? null))
  }
  return `${name}::${canonical}`
}

function previewArguments(canonical: string, cap: number): string {
  if (canonical.length <= cap) return canonical
  return `${canonical.slice(0, cap)}…（另有 ${canonical.length - cap} 字符省略）`
}

export interface RepeatTracker {
  /** 记录一次实际执行；命中阈值返回提醒文本，否则 null */
  observe: (name: string, rawArguments: unknown) => string | null
}

/** 创建一次运行内的重复检测跟踪器（链状态不跨 run） */
export function createRepeatTracker(options: RepeatReminderOptions = {}): RepeatTracker {
  const thresholds = options.thresholds ?? [3, 5, 8]
  if (!Array.isArray(thresholds) || thresholds.length === 0) throw new Error('repeat-reminder: thresholds 不能为空')
  for (const t of thresholds) {
    if (!Number.isInteger(t) || t < 2) throw new Error(`repeat-reminder: 阈值须为 ≥2 的整数（收到 ${String(t)}）`)
  }
  if (new Set(thresholds).size !== thresholds.length) throw new Error('repeat-reminder: thresholds 不得重复')
  const sorted = [...thresholds].sort((a, b) => a - b)
  const cap = Math.max(50, Number(options.argumentsPreviewChars) || 500)

  let lastKey = ''
  let count = 0
  return {
    observe(name, rawArguments) {
      const key = canonicalCallKey(name, rawArguments)
      if (key === lastKey) count++
      else {
        lastKey = key
        count = 1
      }
      const at = sorted.indexOf(count)
      if (at < 0) return null
      if (at === 0) {
        return (
          '你在用完全相同的参数重复调用同一个工具。请先仔细分析上一次的结果再决定是否重试：' +
          '若任务尚未完成，换一种做法或换一组参数，而不是原样再来一次。'
        )
      }
      const sep = key.indexOf('::')
      const argsJson = key.slice(sep + 2)
      return (
        '检测到重复工具调用：\n' +
        `- 工具：${name}\n` +
        `- 连续相同调用次数：${count}\n` +
        `- 参数：${previewArguments(argsJson, cap)}\n` +
        '重复调用没有带来进展。不要再用这组参数调用该工具；' +
        '检查最新结果，换一个动作或一组参数，或在证据已足够时直接给出结论。'
      )
    },
  }
}
