/**
 * syntax-color-schemes.ts — 语法配色方案层（Houdini `ColorSchemes/*.colors.json` 对齐，2026-12-16）
 * ============================================================================
 * 换肤三层里"编辑器配色"那一层：56 界面主题（HSV）× 18 语法配色（13 键）× 3 档画布色表。
 * Houdini 的 18 个方案共用**同一套 13 键**，换方案 = 纯值替换、零结构成本；
 * `High Contrast` / `Color_Blind` 是官方内置的无障碍一等需求。
 *
 * 本文件落这一层的"数据 + 契约"：
 *   · `SYNTAX_COLOR_KEYS` 固定 13 键（真相源，方案多一个少一个键都能被测试当场揪出）。
 *   · 每方案键值一一对应，值只走壳 token（`var(--an-*)`）—— 换主题自动跟随，包/方案不写死色。
 *   · 内置 Default + High Contrast + Color_Blind 三方案（后者用明度可区分的语义 token，
 *     不是复制默认），为空缺留扩展位：加一套方案 = 加一个同键对象，渲染代码不动。
 *
 * 边界：本文件只给"方案数据 + 查表"，不碰 DOM/CSS；真正的语法高亮消费点（参数框）后续接线，
 *      本批先把换肤第三层的数据契约与无障碍扩展位补齐（与 wire-style-table 同法）。
 * ============================================================================
 */

/** Houdini 18 方案共用的 13 个语法色键（真相源）。 */
export const SYNTAX_COLOR_KEYS = [
  'TextboxBG',
  'ParmSyntaxPlainColor',
  'ParmSyntaxStringColor',
  'ParmSyntaxVarColor',
  'ParmSyntaxFuncColor',
  'ParmSyntaxKeywordColor',
  'ParmSyntaxQuoteColor',
  'ParmSyntaxNumberColor',
  'ParmSyntaxRefColor',
  'ParmSyntaxCommentColor',
  'ParmSyntaxErrorColor',
  'ParmSyntaxTypeColor',
  'ParmSyntaxExtraColor',
] as const

export type SyntaxColorKey = (typeof SYNTAX_COLOR_KEYS)[number]
export type SyntaxScheme = Record<SyntaxColorKey, string>

/** 方案表：加一套 = 加一个同键对象（零结构成本）。值一律壳 token。 */
export const SYNTAX_COLOR_SCHEMES: Record<string, SyntaxScheme> = {
  Default: {
    TextboxBG: 'var(--an-field-bg)',
    ParmSyntaxPlainColor: 'var(--an-foreground)',
    ParmSyntaxStringColor: 'var(--an-callout-green)',
    ParmSyntaxVarColor: 'var(--an-callout-purple)',
    ParmSyntaxFuncColor: 'var(--an-callout-cyan)',
    ParmSyntaxKeywordColor: 'var(--an-callout-blue)',
    ParmSyntaxQuoteColor: 'var(--an-callout-green)',
    ParmSyntaxNumberColor: 'var(--an-callout-orange)',
    ParmSyntaxRefColor: 'var(--an-callout-cyan)',
    ParmSyntaxCommentColor: 'var(--an-muted-foreground)',
    ParmSyntaxErrorColor: 'var(--an-error)',
    ParmSyntaxTypeColor: 'var(--an-callout-blue)',
    ParmSyntaxExtraColor: 'var(--an-callout-gray)',
  },
  'High Contrast': {
    TextboxBG: 'var(--an-background)',
    ParmSyntaxPlainColor: 'var(--an-foreground)',
    ParmSyntaxStringColor: 'var(--an-callout-green)',
    ParmSyntaxVarColor: 'var(--an-callout-cyan)',
    ParmSyntaxFuncColor: 'var(--an-accent)',
    ParmSyntaxKeywordColor: 'var(--an-callout-orange)',
    ParmSyntaxQuoteColor: 'var(--an-callout-green)',
    ParmSyntaxNumberColor: 'var(--an-highlight-bg)',
    ParmSyntaxRefColor: 'var(--an-accent)',
    ParmSyntaxCommentColor: 'var(--an-foreground)',
    ParmSyntaxErrorColor: 'var(--an-danger)',
    ParmSyntaxTypeColor: 'var(--an-callout-cyan)',
    ParmSyntaxExtraColor: 'var(--an-foreground)',
  },
  Color_Blind: {
    TextboxBG: 'var(--an-field-bg)',
    ParmSyntaxPlainColor: 'var(--an-foreground)',
    ParmSyntaxStringColor: 'var(--an-callout-cyan)',
    ParmSyntaxVarColor: 'var(--an-callout-orange)',
    ParmSyntaxFuncColor: 'var(--an-callout-blue)',
    ParmSyntaxKeywordColor: 'var(--an-callout-purple)',
    ParmSyntaxQuoteColor: 'var(--an-callout-cyan)',
    ParmSyntaxNumberColor: 'var(--an-callout-cyan)',
    ParmSyntaxRefColor: 'var(--an-highlight-bg)',
    ParmSyntaxCommentColor: 'var(--an-muted-foreground)',
    ParmSyntaxErrorColor: 'var(--an-danger)',
    ParmSyntaxTypeColor: 'var(--an-callout-blue)',
    ParmSyntaxExtraColor: 'var(--an-callout-gray)',
  },
}

/** 方案名清单（选择器/扩展位枚举用）。 */
export const SYNTAX_SCHEME_KEYS = Object.keys(SYNTAX_COLOR_SCHEMES)

/** 取某方案某键的色 token；未知方案回落 Default，未知键回落 null。 */
export function syntaxColor(scheme: unknown, key: unknown): string | null {
  const s = (typeof scheme === 'string' && SYNTAX_COLOR_SCHEMES[scheme]) ? scheme : 'Default'
  if (typeof key !== 'string' || !(SYNTAX_COLOR_KEYS as readonly string[]).includes(key)) return null
  return SYNTAX_COLOR_SCHEMES[s][key as SyntaxColorKey]
}

/**
 * 把某方案的 13 键写成 `--an-syntax-<kebab-key>` CSS 变量（落到 root + 画布层）。
 * 这是换肤第三层的落地点：参数框语法高亮将来读这些变量即可，方案切换不动渲染代码。
 * DOM 守卫：非浏览器环境（单测/SSR）no-op，返回写入的键名清单供验收。
 */
export function applySyntaxScheme(scheme: unknown, roots?: HTMLElement | HTMLElement[] | null): string[] {
  const s = (typeof scheme === 'string' && SYNTAX_COLOR_SCHEMES[scheme]) ? scheme : 'Default'
  const written: string[] = []
  const targets: HTMLElement[] = roots
    ? (Array.isArray(roots) ? roots : [roots])
    : (typeof document !== 'undefined' ? Array.from(document.querySelectorAll<HTMLElement>(':root, .node-editor-shell')) : [])
  for (const key of SYNTAX_COLOR_KEYS) {
    const cssVar = '--an-syntax-' + key.replace(/^ParmSyntax/, '').replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()
    written.push(cssVar)
    for (const el of targets) el.style.setProperty(cssVar, SYNTAX_COLOR_SCHEMES[s][key])
  }
  return written
}
