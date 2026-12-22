// node-param-expression.ts — 参数级表达式求值的轻量实现（只依赖 core-expr-eval，执行引擎与控件规划共用）
import { evalParamExpressionWith } from './core-expr-eval.ts'

export interface ParamExpressionRow {
  key: string
  expression?: string
}

function expressionOfWidget(widget: unknown): string {
  const second = Array.isArray(widget) ? widget[1] : null
  const meta = second && typeof second === 'object' && !Array.isArray(second) ? second as Record<string, unknown> : null
  return meta && typeof meta.expression === 'string' ? meta.expression : ''
}

// 从节点定义读取带 expression 元数据的参数行；跳过 _ 前缀与缺失定义（与 planParamRows 同一口径）
export function paramExpressionRows(def: any): ParamExpressionRow[] {
  if (!def || typeof def !== 'object') return []
  const order = def.input_order
  if (!order || typeof order !== 'object') return []
  const rows: ParamExpressionRow[] = []
  const push = (name: unknown, widget: unknown): void => {
    if (typeof name !== 'string' || !name || name.startsWith('_') || widget == null) return
    const expression = expressionOfWidget(widget)
    if (expression) rows.push({ key: name, expression })
  }
  for (const name of (order.required || [])) push(name, def.input?.required?.[name])
  for (const name of (order.optional || [])) push(name, def.input?.optional?.[name])
  return rows
}

function expressionError(key: string, err: unknown): Error {
  const msg = err instanceof Error ? err.message : String(err)
  return new Error(`参数 ${key} 表达式失败: ${msg}`)
}

// 按行内 expression 元数据求值；变量只取同节点参数，ch() 跨节点走 resolveChannel
export function applyParamExpressions(
  rows: readonly ParamExpressionRow[],
  values: Record<string, unknown>,
  resolveChannel?: (path: string) => number,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(values || {}) }
  const exprRows = new Map<string, ParamExpressionRow>()
  for (const r of rows || []) {
    if (r && typeof r.key === 'string' && typeof r.expression === 'string' && r.expression) exprRows.set(r.key, r)
  }
  if (!exprRows.size) return out
  const visiting = new Set<string>()
  const done = new Map<string, number>()
  const evalKey = (key: string): number => {
    if (done.has(key)) return done.get(key) as number
    const row = exprRows.get(key)
    if (!row) return Number(out[key] ?? 0)
    if (visiting.has(key)) throw expressionError(key, new Error(`表达式循环引用: ${key}`))
    visiting.add(key)
    try {
      const num = evalParamExpressionWith(row.expression as string, (name) => {
        if (exprRows.has(name)) return evalKey(name)
        return Number(out[name] ?? 0)
      }, resolveChannel)
      done.set(key, num)
      out[key] = num
      return num
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('参数 ') && err.message.includes('表达式')) throw err
      throw expressionError(key, err)
    } finally {
      visiting.delete(key)
    }
  }
  for (const key of exprRows.keys()) evalKey(key)
  return out
}
