/**
 * workbench-code.ts —— 官方工作台代码/文档着色的壳内实现（替代包内 innerHTML 高亮）
 * 输出仅由壳自己生成的 <span class="an-wb-tok-*"> 与转义后的文本组成，不接受包传 HTML。
 */

function escHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const HASH_COMMENT_LANGS = ['Python', 'Shell', 'YAML', 'TOML', 'Batch', 'Ruby']

function buildTokenRx(lang: string): RegExp {
  const cmt = lang === 'JSON'
    ? '(?!)'
    : HASH_COMMENT_LANGS.includes(lang)
      ? '#[^\\n]*'
      : '\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*|<!--[\\s\\S]*?-->'
  const kw = 'const|let|var|function|return|if|else|elif|for|while|import|export|from|package|class|new|async|await|try|catch|finally|throw|typeof|interface|type|extends|implements|public|private|protected|readonly|static|def|lambda|pass|with|as|in|is|not|and|or|switch|case|break|continue|default|delete|do|enum|instanceof|void|yield|this|super|struct|impl|fn|pub|use|mut|match|where|select|insert|update|from|limit|order|by|group|join|on|create|alter|drop|table|view|index'
  const lit = 'true|false|null|undefined|None|True|False|nil'
  return new RegExp(`(${cmt})|(\`(?:[^\`\\\\]|\\\\.)*\`|"(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*')|\\b(0x[\\da-fA-F]+|\\d+(?:\\.\\d+)?)\\b|\\b(${kw}|${lit})\\b`, 'g')
}

function highlightMarkdown(code: string): string {
  return String(code || '').split('\n').map((line) => {
    const e = escHtml(line)
    if (/^#{1,6}\s/.test(line)) return `<span class="an-wb-tok-md-h">${e}</span>`
    if (/^```/.test(line)) return `<span class="an-wb-tok-cmt">${e}</span>`
    if (/^\s*([-*+]|\d+\.)\s/.test(line)) return `<span class="an-wb-tok-md-li">${e}</span>`
    if (/^>\s?/.test(line)) return `<span class="an-wb-tok-md-quote">${e}</span>`
    return e
      .replace(/\*\*([^*]+)\*\*/g, '<span class="an-wb-tok-md-b">**$1**</span>')
      .replace(/`([^`]+)`/g, '<span class="an-wb-tok-str">`$1`</span>')
      .replace(/\[([^\]]+)\]\(([^)]*)\)/g, '<span class="an-wb-tok-md-link">$&</span>')
  }).join('\n')
}

/** 轻量语法着色：单遍扫描，注释/字符串/数字/关键字分色，普通文本转义。 */
export function highlightCodeHtml(code: string, language: string): string {
  if (language === 'Markdown') return highlightMarkdown(code)
  const rx = buildTokenRx(language)
  const out: string[] = []
  let last = 0
  let match: RegExpExecArray | null
  const source = String(code || '')
  rx.lastIndex = 0
  while ((match = rx.exec(source))) {
    if (match.index > last) out.push(escHtml(source.slice(last, match.index)))
    let cls = 'an-wb-tok-kw'
    if (match[1]) cls = 'an-wb-tok-cmt'
    else if (match[2]) {
      const rest = source.slice(match.index + match[0].length)
      cls = language === 'JSON' && /^\s*:/.test(rest) ? 'an-wb-tok-key' : 'an-wb-tok-str'
    } else if (match[3]) cls = 'an-wb-tok-num'
    out.push(`<span class="${cls}">${escHtml(match[0])}</span>`)
    last = match.index + match[0].length
    if (match[0].length === 0) rx.lastIndex += 1
  }
  out.push(escHtml(source.slice(last)))
  return out.join('')
}

function escapeMarkdown(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char] as string))
}

/** 工作台文档 Markdown → 安全 HTML（先整体转义再生成有限标签；支持代码块/行内码/粗体/标题/列表/表格/段落）。 */
export function renderMarkdownHtml(source: string): string {
  const text = String(source || '')
  const codeBlocks: string[] = []
  let body = text.replace(/```([^\n`]*)\n?([\s\S]*?)```/g, (_match, lang, code) => {
    const index = codeBlocks.length
    codeBlocks.push(`<pre class="an-wb-md-pre"><div class="an-wb-md-pre__lang">${escapeMarkdown(String(lang || 'text'))}</div><code>${escapeMarkdown(String(code).replace(/\n$/, ''))}</code></pre>`)
    return `\u0000CODE${index}\u0000`
  })
  body = escapeMarkdown(body)
  body = body.replace(/`([^`\n]+)`/g, '<code class="an-wb-md__code">$1</code>')
  body = body.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
  body = body.replace(/^###\s+(.+)$/gm, '<h4 class="an-wb-md__h4">$1</h4>')
  body = body.replace(/^##\s+(.+)$/gm, '<h3 class="an-wb-md__h3">$1</h3>')
  body = body.replace(/^#\s+(.+)$/gm, '<h3 class="an-wb-md__h3">$1</h3>')
  body = body.replace(/^[-*]\s+(.+)$/gm, '<div class="an-wb-md-li">• $1</div>')
  body = body.replace(/^\d+\.\s+(.+)$/gm, '<div class="an-wb-md-li an-wb-md-li--num">$1</div>')
  body = body.replace(/(^\|.+\|\s*\n\|[\s:|-]+\|\s*\n(?:\|.+\|\s*\n?)*)/gm, (table) => {
    const rows = table.trim().split(/\n/).filter((row) => row.trim())
    if (rows.length < 2) return table
    const cells = (row: string) => row.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim())
    const head = cells(rows[0])
    const bodyRows = rows.slice(2).map(cells)
    return `<table class="an-wb-md-table"><thead><tr>${head.map((cell) => `<th>${cell}</th>`).join('')}</tr></thead><tbody>${bodyRows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  })
  body = body.replace(/\n{2,}/g, '</p><p>')
  body = body.replace(/\n/g, '<br>')
  body = `<p>${body}</p>`
  body = body.replace(/\u0000CODE(\d+)\u0000/g, (_match, index) => codeBlocks[Number(index)] || '')
  return body
}
