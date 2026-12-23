/** ui-panel-contract.ts — 面板统一度量契约与旧面板违规扫描器（C2）。 */

export type PanelMetricKey =
  | 'headerHeight'
  | 'titleFontSize'
  | 'actionButton'
  | 'searchRow'
  | 'rowHeight'
  | 'emptyState'
  | 'radius'
  | 'gap'

export interface PanelActionButtonSpec {
  readonly height: number
  readonly radius: number
  readonly paddingX: number
  readonly paddingY: number
}

export interface PanelSearchRowSpec {
  readonly height: number
  readonly paddingX: number
  readonly paddingTop: number
  readonly paddingBottom: number
  readonly gap: number
}

export interface PanelEmptyStateSpec {
  readonly allowedFields: readonly string[]
  readonly maxChars: number
  readonly allowIcon: boolean
}

export interface PanelContract {
  readonly headerHeight: number
  readonly titleFontSize: number
  readonly actionButton: PanelActionButtonSpec
  readonly searchRow: PanelSearchRowSpec
  readonly rowHeight: number
  readonly emptyState: PanelEmptyStateSpec
  readonly radius: number
  readonly gap: number
}

export const PANEL_HEADER_HEIGHT = 28
export const PANEL_TITLE_FONT_SIZE = 14
export const PANEL_ACTION_BUTTON: PanelActionButtonSpec = Object.freeze({
  height: 22,
  radius: 999,
  paddingX: 8,
  paddingY: 0,
})
export const PANEL_SEARCH_ROW: PanelSearchRowSpec = Object.freeze({
  height: 26,
  paddingX: 8,
  paddingTop: 4,
  paddingBottom: 0,
  gap: 6,
})
export const PANEL_ROW_HEIGHT = 22
export const PANEL_EMPTY_STATE: PanelEmptyStateSpec = Object.freeze({
  allowedFields: Object.freeze(['text'] as const),
  maxChars: 14,
  allowIcon: false,
})
export const PANEL_RADIUS = 4
export const PANEL_GAP = 6

export const PANEL_CONTRACT: PanelContract = Object.freeze({
  headerHeight: PANEL_HEADER_HEIGHT,
  titleFontSize: PANEL_TITLE_FONT_SIZE,
  actionButton: PANEL_ACTION_BUTTON,
  searchRow: PANEL_SEARCH_ROW,
  rowHeight: PANEL_ROW_HEIGHT,
  emptyState: PANEL_EMPTY_STATE,
  radius: PANEL_RADIUS,
  gap: PANEL_GAP,
})

export interface PanelContractHit {
  readonly file: string
  readonly metric: PanelMetricKey
  readonly actual: string
  readonly expected: string
  readonly snippet: string
  readonly line: number
}

export interface PanelContractScanResult {
  readonly files: string[]
  readonly hits: PanelContractHit[]
  readonly byFile: Record<string, PanelContractHit[]>
  readonly total: number
}

interface Decl {
  readonly prop: string
  readonly value: string
}

const HEADER_SEL = /(__header\b|__head\b|__toolbar\b|__tab\b|__tabs\b)/
const TITLE_SEL = /title/
const ACTION_SEL = /((?:__|-)btn\b|__button\b|__clear\b|__reload\b|__apply\b|__verify\b|azb__btn)/
const SEARCH_SEL = /(search-row\b|searchrow\b|__search\b)/
const ROW_SEL = /(__row|__item)(?![-\w])/

function parseDecls(body: string): Decl[] {
  const out: Decl[] = []
  for (const part of body.split(';')) {
    const idx = part.indexOf(':')
    if (idx <= 0) continue
    const prop = part.slice(0, idx).trim().toLowerCase()
    const value = part.slice(idx + 1).trim()
    if (prop && value) out.push({ prop, value })
  }
  return out
}

function literalPx(value: string): number | null {
  const m = /^(-?\d+(?:\.\d+)?)px$/.exec(value.trim())
  return m ? Number(m[1]) : null
}

function parsePxList(value: string): number[] | null {
  if (value.includes('var(') || value.includes('calc(')) return null
  const tokens = value.trim().split(/\s+/)
  const nums: number[] = []
  for (const token of tokens) {
    if (token === '0') {
      nums.push(0)
      continue
    }
    const n = literalPx(token)
    if (n === null) return null
    nums.push(n)
  }
  return nums.length ? nums : null
}

function expandBox(nums: number[]): [number, number, number, number] | null {
  if (nums.length === 1) return [nums[0], nums[0], nums[0], nums[0]]
  if (nums.length === 2) return [nums[0], nums[1], nums[0], nums[1]]
  if (nums.length === 3) return [nums[0], nums[1], nums[2], nums[1]]
  if (nums.length === 4) return [nums[0], nums[1], nums[2], nums[3]]
  return null
}

function radiusAllowed(value: string): boolean {
  if (value.includes('var(') || value.includes('calc(')) return true
  const tokens = value.trim().split(/\s+/)
  return tokens.every((t) => t === '0' || t === '0px' || t === '4px' || t === '50%' || t === '999px')
}

function gapAllowed(value: string): boolean {
  if (value.includes('var(') || value.includes('calc(')) return true
  const tokens = value.trim().split(/\s+/)
  return tokens.every((t) => t === '6px' || t === '0' || t === '0px')
}

function lineAt(text: string, index: number): number {
  let line = 1
  const end = Math.min(index, text.length)
  for (let i = 0; i < end; i++) if (text.charCodeAt(i) === 10) line++
  return line
}

function maskComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
}

function snippetOf(selector: string, decl: Decl): string {
  return `${selector} { ${decl.prop}: ${decl.value} }`.replace(/\s+/g, ' ').trim().slice(0, 160)
}

function evaluateDecls(
  file: string,
  selector: string,
  decls: Decl[],
  lineBase: (offset: number) => number,
  push: (hit: PanelContractHit) => void,
): void {
  for (const decl of decls) {
    const snippet = snippetOf(selector, decl)
    const line = lineBase(0)

    if (selector && HEADER_SEL.test(selector) && decl.prop === 'height') {
      const n = literalPx(decl.value)
      if (n !== null && n !== PANEL_CONTRACT.headerHeight) {
        push({ file, metric: 'headerHeight', actual: decl.value, expected: `${PANEL_CONTRACT.headerHeight}px`, snippet, line })
      }
    }

    if (selector && TITLE_SEL.test(selector) && decl.prop === 'font-size') {
      const allowed = decl.value === '14px' || decl.value === 'var(--azb-panel-title-font)' || decl.value === 'var(--an-font-heading)'
      if (!allowed) {
        push({ file, metric: 'titleFontSize', actual: decl.value, expected: '14px', snippet, line })
      }
    }

    if (selector && ACTION_SEL.test(selector)) {
      if (decl.prop === 'height') {
        const n = literalPx(decl.value)
        if (n !== null && n !== PANEL_CONTRACT.actionButton.height) {
          push({ file, metric: 'actionButton', actual: `height ${decl.value}`, expected: `height ${PANEL_CONTRACT.actionButton.height}px`, snippet, line })
        }
      }
      if (decl.prop === 'padding') {
        const nums = parsePxList(decl.value)
        const box = nums ? expandBox(nums) : null
        if (box) {
          const ok = box[0] === PANEL_CONTRACT.actionButton.paddingY
            && box[2] === PANEL_CONTRACT.actionButton.paddingY
            && box[1] === PANEL_CONTRACT.actionButton.paddingX
            && box[3] === PANEL_CONTRACT.actionButton.paddingX
          if (!ok) {
            push({ file, metric: 'actionButton', actual: `padding ${decl.value}`, expected: `padding ${PANEL_CONTRACT.actionButton.paddingY}px ${PANEL_CONTRACT.actionButton.paddingX}px`, snippet, line })
          }
        }
      }
    }

    if (selector && SEARCH_SEL.test(selector)) {
      if (decl.prop === 'height' || decl.prop === '--an-widget-h') {
        const n = literalPx(decl.value)
        if (n !== null && n !== PANEL_CONTRACT.searchRow.height) {
          push({ file, metric: 'searchRow', actual: `${decl.prop} ${decl.value}`, expected: `${PANEL_CONTRACT.searchRow.height}px`, snippet, line })
        }
      }
      if (decl.prop === 'padding') {
        const nums = parsePxList(decl.value)
        const box = nums ? expandBox(nums) : null
        if (box) {
          const ok = box[0] === PANEL_CONTRACT.searchRow.paddingTop
            && box[1] === PANEL_CONTRACT.searchRow.paddingX
            && box[2] === PANEL_CONTRACT.searchRow.paddingBottom
            && box[3] === PANEL_CONTRACT.searchRow.paddingX
          if (!ok) {
            push({ file, metric: 'searchRow', actual: `padding ${decl.value}`, expected: `padding ${PANEL_CONTRACT.searchRow.paddingTop}px ${PANEL_CONTRACT.searchRow.paddingX}px ${PANEL_CONTRACT.searchRow.paddingBottom}px`, snippet, line })
          }
        }
      }
      if (decl.prop === 'margin') {
        const nums = parsePxList(decl.value)
        const allZero = nums !== null && nums.every((n) => n === 0)
        if (!allZero) {
          push({ file, metric: 'searchRow', actual: `margin ${decl.value}`, expected: 'no margin', snippet, line })
        }
      }
    }

    if (selector && ROW_SEL.test(selector) && (decl.prop === 'height' || decl.prop === 'min-height')) {
      const n = literalPx(decl.value)
      if (n !== null && n !== PANEL_CONTRACT.rowHeight) {
        push({ file, metric: 'rowHeight', actual: `${decl.prop} ${decl.value}`, expected: `${PANEL_CONTRACT.rowHeight}px`, snippet, line })
      }
    }

    if (decl.prop === 'border-radius' && !radiusAllowed(decl.value)) {
      push({ file, metric: 'radius', actual: decl.value, expected: `${PANEL_CONTRACT.radius}px`, snippet, line })
    }

    if (decl.prop === 'gap' && !gapAllowed(decl.value)) {
      push({ file, metric: 'gap', actual: decl.value, expected: `${PANEL_CONTRACT.gap}px`, snippet, line })
    }
  }
}

function scanEmptyStates(
  file: string,
  source: string,
  push: (hit: PanelContractHit) => void,
): void {
  const tagRe = /<([a-zA-Z][\w-]*)\b[^>]*class="[^"]*(?:__empty|__state)[^"]*"[^>]*>([\s\S]*?)<\/\1>/g
  let m: RegExpExecArray | null
  while ((m = tagRe.exec(source)) !== null) {
    const inner = m[2]
    const reasons: string[] = []
    const allowedFields = PANEL_CONTRACT.emptyState.allowedFields
    const cleaned = inner.replace(/<!--[\s\S]*?-->/g, ' ')
    const withoutExpr = cleaned.replace(/\{\{([\s\S]*?)\}\}/g, (_all: string, expr: string) => {
      const lits = expr.match(/'[^']*'|"[^"]*"/g) ?? []
      for (const lit of lits) {
        const text = lit.slice(1, -1)
        const len = Array.from(text).length
        if (len > PANEL_CONTRACT.emptyState.maxChars) {
          reasons.push(`text length ${len} > ${PANEL_CONTRACT.emptyState.maxChars}`)
        }
      }
      return ' '
    })
    const childTags = Array.from(new Set((withoutExpr.match(/<([a-zA-Z][\w-]*)\b/g) ?? []).map((t) => t.slice(1).toLowerCase())))
    if (childTags.length > 0) {
      const extra = childTags.filter((t) => !allowedFields.includes(t))
      if (extra.length > 0) reasons.push(`field(s) not allowed: ${extra.join(',')}`)
    }
    if (!PANEL_CONTRACT.emptyState.allowIcon && /<svg\b|<img\b|spinner|__icon/i.test(inner)) {
      reasons.push('icon not allowed')
    }
    const plain = withoutExpr.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
    if (plain) {
      const len = Array.from(plain).length
      if (len > PANEL_CONTRACT.emptyState.maxChars) {
        reasons.push(`text length ${len} > ${PANEL_CONTRACT.emptyState.maxChars}`)
      }
    }
    if (reasons.length > 0) {
      push({
        file,
        metric: 'emptyState',
        actual: reasons.join('; '),
        expected: `fields=${allowedFields.join('+')} maxChars=${PANEL_CONTRACT.emptyState.maxChars} allowIcon=${PANEL_CONTRACT.emptyState.allowIcon}`,
        snippet: m[0].replace(/\s+/g, ' ').trim().slice(0, 160),
        line: lineAt(source, m.index),
      })
    }
  }
}

export function scanPanelContract(fileContents: Record<string, string>): PanelContractScanResult {
  const files = Object.keys(fileContents)
  const hits: PanelContractHit[] = []
  const byFile: Record<string, PanelContractHit[]> = {}
  for (const file of files) {
    const list: PanelContractHit[] = []
    const push = (hit: PanelContractHit): void => {
      list.push(hit)
      hits.push(hit)
    }
    const source = fileContents[file] ?? ''

    const styleRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi
    let styleMatch: RegExpExecArray | null
    while ((styleMatch = styleRe.exec(source)) !== null) {
      const contentStart = styleMatch.index + styleMatch[0].indexOf('>') + 1
      const masked = maskComments(styleMatch[1])
      const ruleRe = /([^{}]+)\{([^{}]*)\}/g
      let rule: RegExpExecArray | null
      while ((rule = ruleRe.exec(masked)) !== null) {
        const selector = rule[1].replace(/\s+/g, ' ').trim()
        const decls = parseDecls(rule[2])
        const line = lineAt(source, contentStart + rule.index)
        const lineBase = (): number => line
        evaluateDecls(file, selector, decls, lineBase, push)
      }
    }

    const inlineRe = /\bstyle="([^"]*)"/g
    let inlineMatch: RegExpExecArray | null
    while ((inlineMatch = inlineRe.exec(source)) !== null) {
      const decls = parseDecls(inlineMatch[1])
      const line = lineAt(source, inlineMatch.index)
      evaluateDecls(file, '', decls, () => line, push)
    }

    scanEmptyStates(file, source, push)
    byFile[file] = list
  }
  return { files, hits, byFile, total: hits.length }
}
