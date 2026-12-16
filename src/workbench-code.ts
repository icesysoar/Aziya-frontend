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
