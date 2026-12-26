/**
 * workbench-icons.ts —— 官方面板图标（壳内联 SVG，零字体、零依赖）
 * 原版 IDE 用 codicon；包不再自带字体，图标字形归壳统一提供：`wbIcon(name)` 返回 VNode（16 视窗）。
 */
import { h, type VNode, type VNodeChild } from 'vue'
import { ORIG_ICON_SVG } from './workbench-orig-icons.ts'

const PATHS: Readonly<Record<string, VNodeChild[]>> = {
  'chevron-down': [h('path', { d: 'M3.8 6.2 8 10.4l4.2-4.2' })],
  'chevron-right': [h('path', { d: 'M6.2 3.8 10.4 8l-4.2 4.2' })],
  ellipsis: [
    h('circle', { cx: '3.4', cy: '8', r: '1.15', fill: 'currentColor', stroke: 'none' }),
    h('circle', { cx: '8', cy: '8', r: '1.15', fill: 'currentColor', stroke: 'none' }),
    h('circle', { cx: '12.6', cy: '8', r: '1.15', fill: 'currentColor', stroke: 'none' }),
  ],
  check: [h('path', { d: 'M3.2 8.6 6.4 11.8 13 4.9' })],
  plus: [h('path', { d: 'M8 3.2v9.6M3.2 8h9.6' })],
  minus: [h('path', { d: 'M3.2 8h9.6' })],
  sparkle: [
    h('path', { d: 'M8 1.8 9.3 6 13.5 7.4 9.3 8.8 8 13 6.7 8.8 2.5 7.4 6.7 6Z', fill: 'currentColor', stroke: 'none' }),
    h('path', { d: 'M13 2.2l.5 1.4 1.4.5-1.4.5L13 6l-.5-1.4-1.4-.5 1.4-.5Z', fill: 'currentColor', stroke: 'none' }),
  ],
  file: [h('path', { d: 'M4 1.8h5l3 3v9.4H4Z', fill: 'none' }), h('path', { d: 'M9 1.8v3h3' })],
  image: [
    h('rect', { x: '1.8', y: '2.8', width: '12.4', height: '10.4', rx: '1.4', fill: 'none' }),
    h('circle', { cx: '5.4', cy: '6.2', r: '1.05', fill: 'currentColor', stroke: 'none' }),
    h('path', { d: 'M2.4 12.1 5.8 8.9l2.2 2 2-2.4 3.4 3.6', fill: 'none' }),
  ],
  code: [h('path', { d: 'M5.4 4.2 2 8l3.4 3.8M10.6 4.2 14 8l-3.4 3.8' })],
  markdown: [
    h('rect', { x: '1.6', y: '3.2', width: '12.8', height: '9.6', rx: '1.5', fill: 'none' }),
    h('path', { d: 'M4.2 10.4V5.8l2 2.2 2-2.2v4.6M11 5.8v4.4M9.8 9l1.2 1.5L12.2 9' }),
  ],
  branch: [
    h('circle', { cx: '4.4', cy: '3.4', r: '1.6', fill: 'none' }),
    h('circle', { cx: '4.4', cy: '12.6', r: '1.6', fill: 'none' }),
    h('circle', { cx: '11.6', cy: '4.8', r: '1.6', fill: 'none' }),
    h('path', { d: 'M4.4 5v6M6 3.6h2.4A3.2 3.2 0 0 1 11.6 6.8v2' }),
  ],
  target: [
    h('circle', { cx: '8', cy: '8', r: '4.6', fill: 'none' }),
    h('circle', { cx: '8', cy: '8', r: '1.6', fill: 'currentColor', stroke: 'none' }),
  ],
  history: [
    h('path', { d: 'M2.8 8a5.2 5.2 0 1 0 1.6-3.8', fill: 'none' }),
    h('path', { d: 'M2.6 2.6v2.8h2.8M8 5v3.2l2 1.2' }),
  ],
  diff: [
    h('path', { d: 'M4.6 3v4.2M2.5 5.1h4.2M2.5 11.2h4.2', fill: 'none' }),
    h('path', { d: 'M10.8 2.6v10.8', fill: 'none' }),
  ],
  cloud: [
    h('path', { d: 'M4.4 11.6h7.2a2.6 2.6 0 0 0 .4-5.2 4.2 4.2 0 0 0-8-1.2 3.2 3.2 0 0 0 .4 6.4Z', fill: 'none' }),
    h('path', { d: 'M8 7.2v3.4M6.4 9.4 8 11l1.6-1.6', fill: 'none' }),
  ],
  filter: [
    h('path', { d: 'M2.6 3.4h10.8L9 7.6v4.2L7 13V7.6Z', fill: 'none' }),
  ],
  split: [
    h('path', { d: 'M8 2v12M2.6 4.4h4.2v7.2H2.6ZM9.2 4.4h4.2v7.2H9.2Z', fill: 'none' }),
  ],
  refresh: [
    h('path', { d: 'M12.6 8a4.6 4.6 0 1 1-1.4-3.3', fill: 'none' }),
    h('path', { d: 'M12.8 2.8v2.6h-2.6', fill: 'none' }),
  ],
  folder: [h('path', { d: 'M1.8 4.2h4.4l1.4 1.5h6.6v7.1H1.8Z', fill: 'none' })],
  'file-check': [
    h('path', { d: 'M4 1.8h5l3 3v9.4H4Z', fill: 'none' }),
    h('path', { d: 'M9 1.8v3h3M6.2 10.4l1.4 1.4 2.4-2.6', fill: 'none' }),
  ],
}

export function wbIcon(name: unknown, cls?: string): VNode {
  const key = typeof name === 'string' ? name : ''
  const paths = PATHS[key]
  if (!paths) return h('span', { class: ['an-wb-ico', 'an-wb-ico--none', cls || ''], 'aria-hidden': 'true' })
  return h('svg', {
    class: ['an-wb-ico', cls || ''],
    viewBox: '0 0 16 16',
    width: '16',
    height: '16',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.5',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
    'data-ico': key,
  }, paths)
}

/**
 * 原版 codicon 字形表：码点逐字抄自 Trae CN workbench.desktop.main.css（见 .scratch/verify-aziya/115000-codicon-font/ICON-EVIDENCE.md）。
 * 只登记面板按钮真正用到的字形；包传语义名，壳出原版字体字形，不再自画近似 SVG。
 */
export const CODICON_GLYPHS: Readonly<Record<string, string>> = {
  branch: '\\ec6f',       // git-branch
  target: '\\ebf8',       // target
  diff: '\\ec23',         // diff-multiple
  refresh: '\\eb37',      // refresh
  ellipsis: '\\ea7c',     // ellipsis
  chevronDown: '\\eab4',  // chevron-down（提交框内嵌下拉箭头）
  filter: '\\eaf1',       // filter
  cloud: '\\eac2',        // cloud-download
  cloudUpload: '\\eac3',  // cloud-upload（原版「发布 Branch」主按钮）
  sync: '\\ea77',         // sync
  list: '\\eb84',         // list-flat
  tree: '\\eb86',         // list-tree
  repo: '\\ea62',         // repo
  check: '\\eab2',        // check（原版码点，修正此前 \ea6e 的错抄）
  plus: '\\ea60',         // add
  // 对话区：逐字取自原版 workbench.desktop.main.css 的 .codicon-*:before
  history: '\\ea82',      // history
  gear: '\\eaf8',         // gear
  attach: '\\ec34',       // attach
  sparkle: '\\ec10',      // sparkle
  copy: '\\ebcc',         // copy
  arrowUp: '\\eaa1',      // arrow-up
  stop: '\\ea87',         // stop
  discard: '\\eae2',      // discard
  terminal: '\\ea85',     // terminal
  goToFile: '\\ea94',     // go-to-file
  file: '\\ea7b',         // file（原版 codicon，图形展开行文件类型字形）
  fileCode: '\\eae9',     // file-code
  fileText: '\\ec5e',     // file-text
  // contract-10：资源管理器/终端工具条，逐字取自原版 codicon CSS
  newFile: '\\ea7f', newFolder: '\\ea80', edit: '\\ea73', trash: '\\ea81',
  collapseAll: '\\eac5', play: '\\eb2c', folder: '\\ea83',
  // 原版 agentChat：头部七枚动作 + composer/消息区字形（码点实读 codicon.ttf cmap 全含）
  commentAdd: '\\ea6b', commentDiscussion: '\\eac7', search: '\\ea6d', desktopDownload: '\\ea78',
  share: '\\ec25', close: '\\ea76', shield: '\\eb53', robot: '\\ec20', mic: '\\ec12', quote: '\\eb33',
  fileMedia: '\\eaea', remove: '\\eb3b', thumbsup: '\\eb6c', thumbsdown: '\\eb6b',
  // 修复轮：原版化 Unicode 冒充字形，码点逐字取自原版 Trae CN workbench.desktop.main.css
  chevronRight: '\\eab6', chevronUp: '\\eab7', unfold: '\\eb73', insert: '\\ec11', forward: '\\ec73',
  link: '\\eb15', linkExternal: '\\eb14', openPreview: '\\eb28', thumbsupFilled: '\\ec14', thumbsdownFilled: '\\ec13',
  // 原版 git 扩展 / 工作台动作字形（Trae CN workbench.desktop.main.css 逐字提取）
  gitFetch: '\\f101', repoPull: '\\eb40', repoPush: '\\eb41', archive: '\\ea98', globe: '\\eb01',
  save: '\\eb4b', replace: '\\eb3d', saveAll: '\\eb49', closeAll: '\\eac1',
  tag: '\\ea66', merge: '\\ebab', remote: '\\eb3a', checklist: '\\eab3', pullRequest: '\\ea64',
}

const CODICON_CLASS: Readonly<Record<string, string>> = {
  branch: 'codicon-git-branch', target: 'codicon-target', diff: 'codicon-diff-multiple',
  refresh: 'codicon-refresh', ellipsis: 'codicon-ellipsis', chevronDown: 'codicon-chevron-down', filter: 'codicon-filter',
  cloud: 'codicon-cloud-download', cloudUpload: 'codicon-cloud-upload', sync: 'codicon-sync', list: 'codicon-list-flat',
  tree: 'codicon-list-tree', repo: 'codicon-repo', check: 'codicon-check', plus: 'codicon-add',
  history: 'codicon-history', gear: 'codicon-gear', attach: 'codicon-attach',
  sparkle: 'codicon-sparkle', copy: 'codicon-copy', arrowUp: 'codicon-arrow-up',
  stop: 'codicon-stop', discard: 'codicon-discard', terminal: 'codicon-terminal',
  goToFile: 'codicon-go-to-file',
  file: 'codicon-file', fileCode: 'codicon-file-code', fileText: 'codicon-file-text',
  newFile: 'codicon-new-file', newFolder: 'codicon-new-folder', edit: 'codicon-edit', trash: 'codicon-trash',
  collapseAll: 'codicon-collapse-all', play: 'codicon-play', folder: 'codicon-folder',
  commentAdd: 'codicon-comment-add', commentDiscussion: 'codicon-comment-discussion', search: 'codicon-search',
  desktopDownload: 'codicon-desktop-download', share: 'codicon-share', close: 'codicon-close', shield: 'codicon-shield',
  robot: 'codicon-robot', mic: 'codicon-mic', quote: 'codicon-quote', fileMedia: 'codicon-file-media',
  remove: 'codicon-remove', thumbsup: 'codicon-thumbsup', thumbsdown: 'codicon-thumbsdown',
  chevronRight: 'codicon-chevron-right', chevronUp: 'codicon-chevron-up', unfold: 'codicon-unfold',
  insert: 'codicon-insert', forward: 'codicon-forward', link: 'codicon-link',
  linkExternal: 'codicon-link-external', openPreview: 'codicon-open-preview',
  thumbsupFilled: 'codicon-thumbsup-filled', thumbsdownFilled: 'codicon-thumbsdown-filled',
  gitFetch: 'codicon-git-fetch', repoPull: 'codicon-repo-pull', repoPush: 'codicon-repo-push',
  archive: 'codicon-archive', globe: 'codicon-globe',
  save: 'codicon-save', replace: 'codicon-replace', saveAll: 'codicon-save-all', closeAll: 'codicon-close-all',
  tag: 'codicon-tag', merge: 'codicon-merge', remote: 'codicon-remote', checklist: 'codicon-checklist', pullRequest: 'codicon-git-pull-request',
}

/** 原版 codicon 字形 VNode：`<i class="codicon codicon-XXX">` + 码点，供动作按钮使用。 */
export function codicon(name: unknown, cls?: string): VNode | null {
  const key = typeof name === 'string' ? name : ''
  const clsName = CODICON_CLASS[key]
  if (!clsName) return null
  return h('i', {
    class: ['codicon', clsName, 'an-wb-codicon', cls || ''],
    'data-glyph': CODICON_GLYPHS[key],
    'aria-hidden': 'true',
  })
}

/**
 * 原版 Trae SOLO SVG 图标（逐字取自原版 @byted-icube/ai-modules-chat 的 arco-design.mjs）。
 * 统一入口：命中 ORIG_ICON_SVG 出 span.an-wb-orig-icon > svg(viewBox 0 0 16 16, fill currentColor)；
 * 未命中回落 codicon 字形，再未命中回落 wbIcon 手画兜底。名字支持 camelCase / kebab-case / 显式别名。
 */
const ORIG_ALIASES: Readonly<Record<string, string>> = {
  code: 'fileCode',
  markdown: 'fileText',
  'settings-gear': 'gear',
  'thumbs-up': 'thumbsup',
  'thumbs-down': 'thumbsdown',
  thumbsupFilled: 'thumbsup',
  thumbsdownFilled: 'thumbsdown',
  'file-check': 'check',
  'arrow': 'arrowUp',
  'send': 'arrowUp',
  'minus': 'remove',
  'sync': 'refresh',
  'folder-open': 'folder',
  'file-code': 'fileCode',
  'file-text': 'fileText',
  'open-preview': 'linkExternal',
  'go-to-file': 'goToFile',
  'comment': 'commentDiscussion',
  'insert': 'plus',
  'forward': 'arrow',
  'link': 'linkExternal',
  'error': 'close',
  'file-code-check': 'fileCode',
}

function origKey(name: string): string {
  if (!name) return ''
  // 顺序：原版直出键 → kebab→camel（chevron-down → chevronDown、open-preview → openPreview）→ 显式别名 → camel→kebab 别名。
  // 已收录进 ORIG_ICON_SVG 的键永远直接命中，别名只兜底原版表里没有的名字（不再让 code/markdown 等落到手画 PATHS）。
  if (Object.prototype.hasOwnProperty.call(ORIG_ICON_SVG, name)) return name
  const camel = name.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())
  if (camel !== name && Object.prototype.hasOwnProperty.call(ORIG_ICON_SVG, camel)) return camel
  if (Object.prototype.hasOwnProperty.call(ORIG_ALIASES, name)) {
    const alias = ORIG_ALIASES[name]
    if (Object.prototype.hasOwnProperty.call(ORIG_ICON_SVG, alias)) return alias
  }
  // camelCase → kebab-case 再查原版直出/别名：thumbsUp → thumbs-up → thumbsup
  const kebab = name.replace(/([A-Z])/g, '-$1').toLowerCase()
  if (kebab !== name) {
    if (Object.prototype.hasOwnProperty.call(ORIG_ICON_SVG, kebab)) return kebab
    if (Object.prototype.hasOwnProperty.call(ORIG_ALIASES, kebab)) {
      const alias = ORIG_ALIASES[kebab]
      if (Object.prototype.hasOwnProperty.call(ORIG_ICON_SVG, alias)) return alias
    }
  }
  return ''
}

/** 把受控的原版 SVG 片段（仅 <path .../>）解析为 VNode 子树，避免 innerHTML（渲染层禁用户输入 HTML）。 */
function parseOrigSvgPaths(fragment: string): VNode[] {
  const out: VNode[] = []
  const re = /<path\s+([^>]*?)\s*\/?>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(fragment))) {
    const attrs: Record<string, string> = {}
    const are = /([a-zA-Z-]+)\s*=\s*"([^"]*)"/g
    let a: RegExpExecArray | null
    while ((a = are.exec(m[1]))) attrs[a[1]] = a[2]
    out.push(h('path', attrs))
  }
  return out
}

export function anWbIcon(name: unknown, size = 16, className = ''): VNode {
  const key = origKey(typeof name === 'string' ? name : '')
  if (key) {
    return h('span', {
      class: ['an-wb-orig-icon', className],
      style: `width:${size}px;height:${size}px;display:inline-flex;align-items:center;justify-content:center;flex:none`,
      'data-orig-icon': key,
      'aria-hidden': 'true',
    }, [
      h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'currentColor',
        'aria-hidden': 'true',
        focusable: 'false',
      }, parseOrigSvgPaths(ORIG_ICON_SVG[key])),
    ])
  }
  return codicon(name) || wbIcon(typeof name === 'string' ? name : '')
}

export const WORKBENCH_ICON_NAMES = Object.keys(PATHS)
