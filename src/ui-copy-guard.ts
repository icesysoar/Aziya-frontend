import ts from 'typescript'
import { parse as parseSfc } from '@vue/compiler-sfc'

export interface UiCopyEntry {
  file: string
  line: number
  text: string
}

export interface UiCopyViolation extends UiCopyEntry {
  baselineCount: number
  currentCount: number
}

interface RawCopy {
  text: string
  offset: number
}

interface TemplateExpressionLike {
  content?: string
  loc?: { start: { offset: number } }
}

interface TemplatePropLike {
  type: number
  name?: string
  value?: { content?: string; loc?: { start: { offset: number } } }
  exp?: TemplateExpressionLike
}

interface TemplateNodeLike {
  type: number
  content?: string | TemplateExpressionLike
  children?: TemplateNodeLike[]
  props?: TemplatePropLike[]
  loc?: { start: { offset: number } }
}

export const UI_COPY_MIN_LENGTH = 24
export const UI_COPY_MIN_CJK = 8

const CJK_RE = /[\u3400-\u9fff]/g
const COPY_PUNCT_RE = /[，。；：！？、（）「」《》“”…—]/
const TEST_FILE_RE = /(?:^|\/)(?:[^/]+\.(?:test|spec)\.[cm]?[tj]sx?$|__tests__\/)/
const SCRIPT_EXT_RE = /\.(?:[cm]?[tj]sx?)$/
const NON_COPY_ATTRS = new Set(['class', 'style', 'id', 'key', 'ref', 'is'])
const DEV_LOG_METHODS = /^(?:log|info|warn|error|debug|trace)$/

function cmpText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function normalizeText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim()
}

function cjkCount(text: string): number {
  return (text.match(CJK_RE) || []).length
}

function copyText(raw: string): string | null {
  const text = normalizeText(raw)
  if ([...text].length < UI_COPY_MIN_LENGTH) return null
  if (cjkCount(text) < UI_COPY_MIN_CJK) return null
  if (!COPY_PUNCT_RE.test(text)) return null
  return text
}

function makeLineAt(src: string): (offset: number) => number {
  const starts = [0]
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1)
  return (offset: number): number => {
    let lo = 0
    let hi = starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (starts[mid] <= offset) lo = mid
      else hi = mid - 1
    }
    return lo + 1
  }
}

function isDevLogCallee(callee: ts.Expression): boolean {
  if (!ts.isPropertyAccessExpression(callee)) return false
  const method = callee.name.text
  if (!DEV_LOG_METHODS.test(method)) return false
  let root: ts.Expression = callee.expression
  while (ts.isPropertyAccessExpression(root)) root = root.expression
  if (!ts.isIdentifier(root)) return false
  return root.text === 'console' || root.text === 'logger'
}

function isCodeKey(node: ts.StringLiteral | ts.NoSubstitutionTemplateLiteral): boolean {
  const parent = node.parent
  if (!parent) return false
  if (
    (ts.isPropertyAssignment(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isEnumMember(parent)) &&
    parent.name === node
  ) {
    return true
  }
  if ((ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) && parent.moduleSpecifier === node) {
    return true
  }
  return false
}

function collectTsStrings(code: string, baseOffset: number, out: RawCopy[]): void {
  const sf = ts.createSourceFile('ui-copy-segment.ts', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const visit = (node: ts.Node): void => {
    if (ts.isThrowStatement(node)) return
    if (ts.isCallExpression(node)) {
      if (isDevLogCallee(node.expression)) return
      visit(node.expression)
      for (const arg of node.arguments) visit(arg)
      return
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (isCodeKey(node)) return
      out.push({ text: node.text, offset: baseOffset + node.getStart(sf) })
      return
    }
    if (ts.isTemplateExpression(node)) {
      let text = node.head.text
      for (const span of node.templateSpans) {
        text += '${…}' + span.literal.text
        visit(span.expression)
      }
      out.push({ text, offset: baseOffset + node.getStart(sf) })
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
}

function walkTemplate(node: TemplateNodeLike | undefined, out: RawCopy[]): void {
  if (!node) return
  if (node.type === 1) {
    for (const prop of node.props ?? []) {
      if (prop.type === 6) {
        if (prop.name && NON_COPY_ATTRS.has(prop.name)) continue
        const content = prop.value?.content
        if (typeof content === 'string' && prop.value?.loc) {
          out.push({ text: content, offset: prop.value.loc.start.offset })
        }
      } else if (prop.type === 7) {
        const exp = prop.exp
        if (exp && typeof exp.content === 'string' && exp.loc) {
          collectTsStrings(exp.content, exp.loc.start.offset, out)
        }
      }
    }
    for (const child of node.children ?? []) walkTemplate(child, out)
    return
  }
  if (node.type === 2) {
    if (typeof node.content === 'string' && node.loc) {
      out.push({ text: node.content, offset: node.loc.start.offset })
    }
    return
  }
  if (node.type === 5) {
    const content = node.content
    if (content && typeof content === 'object' && typeof content.content === 'string' && content.loc) {
      collectTsStrings(content.content, content.loc.start.offset, out)
    }
    return
  }
  for (const child of node.children ?? []) walkTemplate(child, out)
}

function toEntries(file: string, raw: RawCopy[], lineAt: (offset: number) => number): UiCopyEntry[] {
  const entries: UiCopyEntry[] = []
  for (const item of raw) {
    const text = copyText(item.text)
    if (!text) continue
    entries.push({ file, line: lineAt(item.offset), text })
  }
  return entries
}

function scanVue(file: string, src: string): UiCopyEntry[] {
  const parsed = parseSfc(src, { filename: file })
  if (parsed.errors.length > 0) {
    throw new Error(`[ui-copy-guard] ${file} SFC 解析失败: ${String(parsed.errors[0])}`)
  }
  const lineAt = makeLineAt(src)
  const raw: RawCopy[] = []
  for (const block of [parsed.descriptor.script, parsed.descriptor.scriptSetup]) {
    if (!block) continue
    collectTsStrings(block.content, block.loc.start.offset, raw)
  }
  const template = parsed.descriptor.template
  if (template?.ast) walkTemplate(template.ast as unknown as TemplateNodeLike, raw)
  return toEntries(file, raw, lineAt)
}

function scanScriptFile(file: string, src: string): UiCopyEntry[] {
  const lineAt = makeLineAt(src)
  const raw: RawCopy[] = []
  collectTsStrings(src, 0, raw)
  return toEntries(file, raw, lineAt)
}

export function scanUiCopy(fileContents: Record<string, string>): UiCopyEntry[] {
  const entries: UiCopyEntry[] = []
  for (const rawFile of Object.keys(fileContents).sort(cmpText)) {
    const file = rawFile.replace(/\\/g, '/')
    if (TEST_FILE_RE.test(file)) continue
    const src = fileContents[rawFile]
    if (typeof src !== 'string' || src.length === 0) continue
    if (file.endsWith('.vue')) entries.push(...scanVue(file, src))
    else if (SCRIPT_EXT_RE.test(file)) entries.push(...scanScriptFile(file, src))
  }
  entries.sort((a, b) => cmpText(a.file, b.file) || a.line - b.line || cmpText(a.text, b.text))
  return entries
}

export const UI_COPY_BASELINE: readonly UiCopyEntry[] = [
  {"file":"src/AppDockLayout.vue","line":460,"text":"后端已恢复连接（${…}）—— 已广播各面板重新拉取启动数据"},
  {"file":"src/SettingsModal.vue","line":368,"text":"清空六个覆盖值，回落到 typography.css 默认阶梯"},
  {"file":"src/SettingsModal.vue","line":468,"text":"—— 安装包从 GitHub Release 检查新版本；源码运行与主线比对。更新后重启生效。"},
  {"file":"src/SettingsModal.vue","line":532,"text":"闲鱼采集这类流程里那颗「打开网页」把落点选成「应用壳内」时，页会开在我们自己那扇独立窗里（独立资料夹：登录态单独保存、Agent 与你共用）。改这一格要重启应用壳才生效。"},
  {"file":"src/SettingsModal.vue","line":561,"text":"已关闭（本机 MCP / HTTP 入口立即停用）"},
  {"file":"src/SettingsModal.vue","line":569,"text":"默认开启，只监听本机 127.0.0.1：其他 Agent 可经 ${…}/mcp（请求头 Authorization: Bearer ${…}）读取并操作当前节点壳；关闭后立即拒绝调用，重新打开也无需重启。"},
  {"file":"src/SettingsModal.vue","line":595,"text":"Houdini：节点缩小时旗标难点，才在悬停时弹环"},
  {"file":"src/SettingsModal.vue","line":785,"text":"已存成新皮肤「${…}」，可在上方下拉选择（原来那颗没动）"},
  {"file":"src/SettingsModal.vue","line":894,"text":"基底皮肤切换立即生效 (写入唯一真相源 hana-theme)；自定义色是 :root 覆盖层，可与任意皮肤共存。选中一颗配色后在下方调的只是临时调整，要留下请按「另存为新皮肤」。"},
  {"file":"src/SettingsModal.vue","line":898,"text":"暖纸白 / 曜石黑 / 跟随系统，三枚内置配色（猛男粉、天空蓝、清新绿），以及你自己保存或导入的皮肤。内置的那些只能导出，不能被导入覆盖。"},
  {"file":"src/SettingsModal.vue","line":910,"text":"导出当前主题为 JSON（内置与自定义都可导出）"},
  {"file":"src/SettingsModal.vue","line":917,"text":"导入主题：只会新增自定义皮肤，不会覆盖内置配色与基底档"},
  {"file":"src/SettingsModal.vue","line":934,"text":"把当前这一套颜色存成一颗新的命名皮肤（原来那颗一个字不动），之后可在上方下拉直接选（存在本机设置里）"},
  {"file":"src/SettingsModal.vue","line":951,"text":"正在「${…}」上试色：改动只落在这份临时副本上，${…}存好的那一份不会被改"},
  {"file":"src/SettingsModal.vue","line":952,"text":"开启后用下方拾色器覆盖当前皮肤的 4 个主色（可展开细节单独调）"},
  {"file":"src/SettingsModal.vue","line":993,"text":"色盲友好：端口点用形状（方/圆/菱）区分数据类型，不只靠颜色"},
  {"file":"src/SettingsModal.vue","line":1071,"text":"移除插件「${…}」？目录会一起删掉，不可恢复。"},
  {"file":"src/SettingsModal.vue","line":1087,"text":"已启用（重启后生效，或本次装载失败——看主进程日志）"},
  {"file":"src/SettingsModal.vue","line":1096,"text":"装在壳内「AI 浏览器」（顶栏 🌐）上的插件，人与 Agent 共用。装法：把带 manifest.json 的插件文件夹放进用户工作区 ~/.aziya/extensions/<名字>/ 后点下方刷新（或重启）。⚠️ MV3 插件的页面增强层在壳内生效；依赖后台 service worker 的跨页汇总功能壳内不可用。"},
  {"file":"src/SettingsModal.vue","line":1099,"text":"还没有插件——把文件夹放进用户工作区 ~/.aziya/extensions/ 后刷新。"},
  {"file":"src/SettingsModal.vue","line":1121,"text":"节点编辑器画布快捷键（与 canvas-keymap 单一真相源自动同步, 只读）。⚠️ 仅在编辑器画布聚焦时生效, 输入框内不触发; 主界面/聊天页不响应。"},
  {"file":"src/SettingsModal.vue","line":1256,"text":"可扩展的节点应用壳：业务能力由外置节点包提供，安装包只含壳本身。"},
  {"file":"src/SettingsModal.vue","line":1335,"text":"如 256000（留空 = 默认 256K；装不下会自动降到能跑的上限）"},
  {"file":"src/SettingsModal.vue","line":1391,"text":"留空 = 默认 256K；装不下会自动降到能跑的上限"},
  {"file":"src/SettingsModal.vue","line":1474,"text":"角色模型尚未从盘上读出，这次改动没有保存（避免覆盖其它角色）。"},
  {"file":"src/SettingsModal.vue","line":1510,"text":"现有密钥没读到（${…}）—— 什么都不改就不会动它；要换就重新粘贴完整的一串。"},
  {"file":"src/SettingsModal.vue","line":1519,"text":"先给它起个名字（这一格不能空）—— 名字会出现在提供方列表与下拉分组里"},
  {"file":"src/SettingsModal.vue","line":1527,"text":"Base URL 不能为空（本地 Ollama 可留空）"},
  {"file":"src/SettingsModal.vue","line":1579,"text":"「${…}」已保存，但还没有模型，所以不会出现在模型下拉里 —— 点「拉取模型」；本地服务不列目录就在「手动添加的模型」里填 id。"},
  {"file":"src/SettingsModal.vue","line":1642,"text":"「${…}」已经在列表里了（要改它就点那一行的编辑）"},
  {"file":"src/SettingsModal.vue","line":1723,"text":"磁盘上的模型文件名（不可改；改显示名用右边那格）"},
  {"file":"src/SettingsModal.vue","line":1732,"text":"从这份清单里移除「${…}」？ 只从下拉里拿掉，磁盘上的 .gguf 文件不会被删，随时可以在下面「已隐藏」里恢复。"},
  {"file":"src/SettingsModal.vue","line":1828,"text":"获取 = 重新扫「路径与引擎 → 模型目录 → 生文本（LLM/gguf）」里配的那些目录下的 .gguf。扫到的会出现在下面各角色的下拉里（分组「内置 · 内置 llama.cpp」）。左边那格是磁盘上的文件名（只读）；要改它在下拉里显示的名字，用右边那格，改完点这一块下面的「保存」。"},
  {"file":"src/SettingsModal.vue","line":1835,"text":"从这个列表移除（不删磁盘上的 .gguf 文件）"},
  {"file":"src/SettingsModal.vue","line":1838,"text":"还没扫到 .gguf：先去「路径与引擎 → 模型目录 → 生文本（LLM/gguf）」加一条目录路径，再回来点「获取模型」。"},
  {"file":"src/SettingsModal.vue","line":1843,"text":"已隐藏 ${…} 条（不进模型下拉，磁盘文件仍在）："},
  {"file":"src/SettingsModal.vue","line":1853,"text":"显示名就是下面各角色下拉里看到的名字；窗口留空 = 默认 256K，装不下时后端自动降到能跑的上限（填了值就以填的为准）。"},
  {"file":"src/SettingsModal.vue","line":1921,"text":"如 SenseNova（这个名字会出现在提供方列表与模型下拉的分组里）"},
  {"file":"src/SettingsModal.vue","line":1936,"text":"显示出来核一遍（这是本机应用自己的密钥，不回网络）"},
  {"file":"src/SettingsModal.vue","line":1947,"text":"填到基址即可，如 https://api.example.com/v1 或 http://localhost:8080/v1"},
  {"file":"src/SettingsModal.vue","line":1951,"text":"只填基址（到 `/v1` 为止）。多写的 `/chat/completions` 保存时会被剥掉并当场说明 —— 应用自己会拼那一段。"},
  {"file":"src/SettingsModal.vue","line":1971,"text":"关掉的提供方不进入模型下拉；还没有任何模型的提供方也一样不出现（点「拉取模型」或「＋ 添加模型」之后才会出现）"},
  {"file":"src/SettingsModal.vue","line":1988,"text":"本地服务常常不对外列目录（llama.cpp / vLLM 单模型档 / Open WebUI 代理）—— 这里填的 id 必须与 `--alias`（或 Ollama 的模型名）逐字一致，写错了选得上但调不通。"},
  {"file":"src/SettingsModal.vue","line":1989,"text":"这一位的端点没能列出目录，所以给你留一条手填的路：id 要和上游真正认的名字一致。能拉取时请优先点「拉取模型」。"},
  {"file":"src/SettingsModal.vue","line":2012,"text":"已永久隐藏 ${…} 条（端点再次发现也不会进模型下拉）："},
  {"file":"src/SettingsModal.vue","line":2050,"text":"本地这一档没有内置模板可挑（自建即可，或先在别处加过）"},
  {"file":"src/SettingsModal.vue","line":2055,"text":"建一位本地服务（llama.cpp / vLLM / LM Studio…）：默认不需要密钥，且带「手动添加的模型」入口"},
  {"file":"src/SettingsModal.vue","line":2055,"text":"自建一家在线提供方（模板列表里没有的）。本机自己跑的引擎也算这一档：Ollama / vLLM / LM Studio / LocalEngine 都是填端点走协议的，只有应用自带的那台 llama.cpp 归「本地模型」"},
  {"file":"src/SettingsModal.vue","line":2064,"text":"每一行是一类活用它自己的模型；留空就跟会话当前选的那颗。"},
  {"file":"src/ui-AppTopShell.vue","line":116,"text":"人与 Agent 共用，已装 Browser extension 插件"},
  {"file":"src/ui-AppTopShell.vue","line":161,"text":"${…} · ${…} · ${…}${…}（滚轮翻看，点击查看全部）"},
  {"file":"src/ui-AppTopShell.vue","line":316,"text":"${…}有未保存改动（Ctrl+S 保存，或右键标签保存）"},
  {"file":"src/ui-GenesPanel.vue","line":178,"text":"循环 ${…} · 每 ${…}${…} · ${…} · 累计 发现 ${…} / 追认 ${…} / 采纳 ${…} / 复用 ${…}"},
  {"file":"src/ui-GenesPanel.vue","line":205,"text":"扫 ${…} · 滞老 ${…} · 无数据 ${…} · 失败 ${…} · 归档 0（只标记，不代判删除）"},
  {"file":"src/ui-GenesPanel.vue","line":318,"text":"立即提炼一次：把经验库归组成候选基因 —— 教训要同类满 ${…} 次（一次踩坑多半是偶发），示范满 ${…} 次即可（有人刻意教了一遍就是教材）（与后端周期提炼同一实现）"},
  {"file":"src/ui-GenesPanel.vue","line":334,"text":"采纳：写入${…}（此后进检索池，可再点验证实证抬升置信度）"},
  {"file":"src/ui-GenesPanel.vue","line":344,"text":"候选追认：同类经验又发生了（教训=又犯了，示范=又成了），证据集已刷新"},
  {"file":"src/ui-GenesPanel.vue","line":354,"text":"每次采纳一枚：触发 → 基因 → 策略原文 + sha256 指纹"},
  {"file":"src/ui-GenesPanel.vue","line":362,"text":"胶囊效果：基因 ${…} 的现时计量（tokens_ema ${…}）"},
  {"file":"src/ui-GenesPanel.vue","line":368,"text":"复用：把这枚胶囊的做法引用到输入栏（随下一条消息生效；自动复用按触发信号在装配时进行）"},
  {"file":"src/ui-GenesPanel.vue","line":378,"text":"routing 复用：这枚胶囊的做法被复用了 ${…} 次（自动装配命中 + 手动复用）"},
  {"file":"src/ui-GenesPanel.vue","line":379,"text":"还没被任何一轮命中过（复用只记真实发生的，装配零命中不计）"},
  {"file":"src/ui-GenesPanel.vue","line":389,"text":"提炼 / 采纳 / 复用的服务端账本（append-only，失败也入账）"},
  {"file":"src/ui-GenesPanel.vue","line":417,"text":"—— 文件在盘上但读失败（权限 / 被占用 / 是目录）。先修可读性，别在这里重写内容，那才是唯一一次真覆盖的机会。"},
  {"file":"src/ui-GenesPanel.vue","line":422,"text":"沉淀（append-only），沉淀后这里自动可见。"},
  {"file":"src/ui-GenesPanel.vue","line":438,"text":"连续 ${…} 轮无产出（已达 ${…} 轮阈值）—— 请人工复核基因/胶囊库"},
  {"file":"src/ui-GenesPanel.vue","line":442,"text":"停用自进化循环的周期提炼（面板「提炼」手动入口不受影响）"},
  {"file":"src/ui-GenesPanel.vue","line":454,"text":"轮阈值），请人工复核基因/胶囊库是否该更新或退役"},
  {"file":"src/ui-GenesPanel.vue","line":485,"text":"住在这个助手的私有经验库（.aziya/agents/<id>/experience/genes.jsonl）"},
  {"file":"src/ui-GenesPanel.vue","line":495,"text":"用验证链工作流（wf-verify-chain）实测这条基因：读库→断言→门禁，通过后自动回写命中数与实证"},
  {"file":"src/ui-LogPanel.vue","line":19,"text":"读自运行记录（run-records 落盘），不是第二份日志"},
  {"file":"src/ui-LogPanel.vue","line":75,"text":"同一条消息在 3 秒内出现了 ${…} 次（合并显示）"},
  {"file":"src/ui-LogPanel.vue","line":92,"text":"运行记录里还没有任何一轮：回主窗点「运行」后，这里会出现。"},
  {"file":"src/ui-MarketPanel.vue","line":84,"text":"卸载失败：${…} 正在使用（画布实例/运行中）"},
  {"file":"src/ui-NodeLibraryPanel.vue","line":592,"text":"一次全画就是几百张富卡片、几千个 DOM 节点，界面会跟着发黏；这一节还有 ${…} 条"},
  {"file":"src/ui-NodePackagesPanel.vue","line":405,"text":"· 连带级联卸下 ${…} 枚依赖方，它们的节点一并隐形"},
  {"file":"src/ui-NodePackagesPanel.vue","line":452,"text":"卸载失败：${…} 正在使用（画布实例或运行中）"},
  {"file":"src/ui-NodePackagesPanel.vue","line":497,"text":"导入 .azpkg 需要在桌面应用里进行（网页态请把包解压进节点包目录后点 ⟳）"},
  {"file":"src/ui-NodePackagesPanel.vue","line":517,"text":"已装 v${…}，导入的是 v${…}（${…}）。将覆盖包目录；预设工作流与用户改过的图保留。确定覆盖？"},
  {"file":"src/ui-NodePackagesPanel.vue","line":524,"text":"已导入 ${…} v${…}（预设工作流 ${…} 张${…}）—— 点 ⟳ 或重启后装载"},
  {"file":"src/ui-NodePackagesPanel.vue","line":538,"text":"将从节点包目录删除 ${…}（含其节点、预设工作流与私有数据 package-data/${…}），不可恢复。确定删除？"},
  {"file":"src/ui-NodePackagesPanel.vue","line":746,"text":"只 —— 修完点 ⟳ 重新扫描（规则见 node-packages/PACKAGE-CONTRACT.md）"},
]

function baselineKey(entry: { file: string; text: string }): string {
  return JSON.stringify([entry.file, entry.text])
}

export function diffUiCopyBaseline(entries: readonly UiCopyEntry[]): UiCopyViolation[] {
  const baselineCounts = new Map<string, number>()
  for (const base of UI_COPY_BASELINE) {
    const key = baselineKey(base)
    baselineCounts.set(key, (baselineCounts.get(key) ?? 0) + 1)
  }
  const grouped = new Map<string, UiCopyEntry[]>()
  for (const entry of entries) {
    const key = baselineKey(entry)
    const list = grouped.get(key)
    if (list) list.push(entry)
    else grouped.set(key, [entry])
  }
  const violations: UiCopyViolation[] = []
  for (const [key, list] of grouped) {
    const allowed = baselineCounts.get(key) ?? 0
    if (list.length <= allowed) continue
    const sorted = [...list].sort(
      (a, b) => cmpText(a.file, b.file) || a.line - b.line || cmpText(a.text, b.text),
    )
    for (const entry of sorted.slice(allowed)) {
      violations.push({
        file: entry.file,
        line: entry.line,
        text: entry.text,
        baselineCount: allowed,
        currentCount: sorted.length,
      })
    }
  }
  violations.sort((a, b) => cmpText(a.file, b.file) || a.line - b.line || cmpText(a.text, b.text))
  return violations
}
