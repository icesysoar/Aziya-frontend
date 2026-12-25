// @vitest-environment jsdom
// interaction-standard.test.ts — A5 防复发守卫：快捷键/菜单/文档 IO 单一出处与退路扫描
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  ACTIONS_MENU_SOURCE,
  SHORTCUT_WHITELIST,
  SCANNER_SELF,
  listInteractionSources,
  scanShortcutHardcodes,
  scanShortcutViolations,
  scanMenuLiteralHits,
  scanMenuLiteralViolations,
  scanDocIoDefinitions,
} from './interaction-standard.ts'
import { SHELL_COMMANDS, commandKeymap, getCommand, matchShellShortcut } from './shell-command-registry.ts'
import { KEYMAP_GROUPS, keymapDisplay, matchShortcut } from './node-canvas-keymap.ts'
import { buildCommandMenuItems, commandMenuName, commandShortcutHint } from './composable-use-context-menu.ts'
import { COMMAND_HANDLER_IDS } from './composable-use-drag-and-keys.ts'
import { DOC_FORMAT_APP, DOC_FORMAT_VERSION, DOC_IO_OPERATIONS, docExport, docOpen, docSave, docSaveAs } from './doc-io-standard.ts'
import { WORKFLOW_VERSION, exportWorkflow } from './wf-workflow-io.ts'

const ROOT = process.cwd()
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

const CLIFF_FILES = [
  'src/SettingsModal.vue',
  'src/doc-claims.test.ts',
  'src/h05-final-acceptance.test.ts',
  '.vscode/',
  '2026-12-23/',
  'docs/ROADMAP.md',
  'src/settings-model-panel-guard.test.ts',
]

describe('A5 硬编码快捷键扫描（白名单外命中=0）', () => {
  it('白名单外无第二处快捷键判定：全量源码扫描命中数 = 0', () => {
    const files = listInteractionSources()
    expect(files.length).toBeGreaterThan(200)
    expect(files.some((f) => f.path === SCANNER_SELF)).toBe(false)
    expect(files.some((f) => f.path.endsWith('.test.ts'))).toBe(false)
    const violations = scanShortcutViolations(files)
    // 命中即失败：把命中位置写进断言消息，便于定位
    expect(violations.map((h) => `${h.file}:${h.line}:${h.kind}:${h.text}`)).toEqual([])
  })

  it('白名单逐文件写明理由；非核心例外文件必有真实命中；核心仅查表分发', () => {
    const core = new Set([
      'src/shell-command-registry.ts',
      'src/node-canvas-keymap.ts',
      'src/composable-use-drag-and-keys.ts',
    ])
    expect(SHORTCUT_WHITELIST.length).toBeGreaterThan(core.size)
    const seen = new Set<string>()
    for (const entry of SHORTCUT_WHITELIST) {
      expect(entry.file).toMatch(/^src\/[A-Za-z0-9._/-]+\.(ts|vue)$/)
      expect(entry.file).not.toMatch(/\*|\.\.\//)
      expect(seen.has(entry.file), `重复白名单 ${entry.file}`).toBe(false)
      seen.add(entry.file)
      expect(entry.reason.length, entry.file).toBeGreaterThan(6)
      expect(fs.existsSync(path.join(ROOT, entry.file)), entry.file).toBe(true)
    }
    for (const f of core) expect(seen.has(f), `核心文件必须在白名单显式列出 ${f}`).toBe(true)
    const raw = scanShortcutHardcodes(listInteractionSources())
    const hitFiles = new Set(raw.map((h) => h.file))
    for (const entry of SHORTCUT_WHITELIST) {
      if (core.has(entry.file)) continue
      expect(hitFiles.has(entry.file), `白名单边角未命中（疑似泛白名单）: ${entry.file}`).toBe(true)
    }
    for (const h of raw) {
      expect(SHORTCUT_WHITELIST.some((w) => w.file === h.file), `非白名单命中 ${h.file}:${h.line}:${h.text}`).toBe(true)
    }
  })

  it('drag-and-keys 只用 matchShortcut 查表分发，不得再写组合键判定', () => {
    const src = read('src/composable-use-drag-and-keys.ts')
    expect(src).toContain("from './node-canvas-keymap.ts'")
    expect(src).toMatch(/matchShortcut\(\s*\{/)
    expect(src).not.toMatch(/(ctrlKey|metaKey|shiftKey|altKey)\s*(&&|\|\|)|\|\|\s*\w+\.(ctrlKey|metaKey)/)
    expect(src).not.toMatch(/\.key\s*===?\s*['"](?:Escape|Enter|Delete|Tab|s|x|c|v|z|y|g|d|o)['"]/i)
    expect(src).not.toMatch(/['"](?:ctrl|cmd|meta)\+[a-z]['"]/i)
  })

  it('反向夹具：含硬编码快捷键的合成源码必被扫描器报红（非空转）', () => {
    const bad = [
      { path: 'src/__fixture-ctrl-s__.ts', source: "if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault() }\n" },
      { path: 'src/__fixture-esc__.vue', source: "<script setup>\nfunction onKey(e: KeyboardEvent) { if (e.key === 'Escape') close() }\n</script>" },
      { path: 'src/__fixture-lower__.ts', source: "const onKey = (ev) => { if (String(ev.key).toLowerCase() === 'x') cut() }\n" },
      { path: 'src/__fixture-keycode__.ts', source: "function onKey(e: KeyboardEvent) { if (e.keyCode === 83) save() }\n" },
      { path: 'src/__fixture-code__.ts', source: "const onKey = (e) => { if (e.code === 'KeyS') save() }\n" },
      { path: 'src/__fixture-combo__.ts', source: "const onKey = (e) => { if (e.key === 'ctrl+s') save() }\n" },
      { path: 'src/__fixture-table__.ts', source: "const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0] }\n" },
    ]
    const raw = scanShortcutHardcodes(bad)
    for (const f of bad) {
      expect(raw.some((h) => h.file === f.path), `应报红但漏报 ${f.path}`).toBe(true)
    }
    expect(scanShortcutViolations(bad).length).toBeGreaterThan(0)
    const clean = [
      { path: 'src/__fixture-clean__.ts', source: "const act = { key: 'color' }\nif (act.key === 'color') paint()\nconst err = (e) => e.code === 'ENOENT'\n" },
    ]
    expect(scanShortcutHardcodes(clean)).toEqual([])
    expect(scanShortcutViolations(clean)).toEqual([])
  })
})

describe('A5 第二份菜单字面量扫描（命中=0）', () => {
  it('命令菜单唯一出处以外无重复的快捷键动作菜单字面量', () => {
    const files = listInteractionSources()
    expect(files.some((f) => f.path === ACTIONS_MENU_SOURCE)).toBe(true)
    const violations = scanMenuLiteralViolations(files)
    expect(violations.map((h) => `${h.file}:${h.line}:${h.kind}:${h.text}`)).toEqual([])
    // 扫描器对真实命令菜单源码本身确有命中（证明规则不是永不触发）
    const own = scanMenuLiteralHits([{ path: ACTIONS_MENU_SOURCE, source: read(ACTIONS_MENU_SOURCE) }])
    expect(own.length).toBeGreaterThan(0)
  })

  it('反向夹具：重复的硬编码命令菜单源码必被判红（非空转）', () => {
    const bad = [{
      path: 'src/__fixture-menu__.ts',
      source: [
        'const items = [',
        "  { label: '复制 (Ctrl+C)', action: () => copy() },",
        "  { label: '剪切 (Ctrl+X)', action: () => cut() },",
        "  { label: '粘贴 (Ctrl+V)', action: () => paste() },",
        "  { label: '删除 (Delete)', action: () => del() },",
        "  { label: '打组 (Ctrl+G)', action: () => group() },",
        ']',
      ].join('\n'),
    }]
    expect(scanMenuLiteralHits(bad).some((h) => h.file === 'src/__fixture-menu__.ts')).toBe(true)
    expect(scanMenuLiteralViolations(bad).length).toBeGreaterThan(0)
    const bad2 = [{ path: 'src/__fixture-menu2__.ts', source: "const items = [{ commandId: 'copy', label: '拷贝' }]\n" }]
    expect(scanMenuLiteralViolations(bad2).length).toBeGreaterThan(0)
    const clean = [{ path: 'src/__fixture-menu-clean__.ts', source: "const items = [{ label: '颜色' }, { label: '形状' }]\n" }]
    expect(scanMenuLiteralHits(clean)).toEqual([])
  })

  it('菜单命令项全部由 commandMenuName/SHELL_COMMANDS 派生（源码断言 + 调用核对）', () => {
    const src = read(ACTIONS_MENU_SOURCE)
    expect(src).toMatch(/import\s*\{[^}]*getCommand[^}]*\}\s*from\s*'\.\/shell-command-registry\.ts'/)
    expect(src).toContain('export function commandMenuName')
    expect(src).toContain('getCommand(commandId)')
    expect(src).not.toMatch(/label\s*:\s*['"`](复制|剪切|粘贴|删除|克隆|打组)(\s*[（(]|\s*['"`])/)
    for (const cmd of SHELL_COMMANDS) {
      const expected = cmd.id === 'duplicate'
        ? '克隆'
        : cmd.label.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').trim().replace(/选中节点$/, '').replace(/节点$/, '') || cmd.id
      expect(commandMenuName(cmd.id), cmd.id).toBe(expected)
    }
    const scenes: Array<[Parameters<typeof buildCommandMenuItems>[0], Parameters<typeof buildCommandMenuItems>[1]]> = [
      ['node-clipboard', { selectedCount: 2, multi: true }],
      ['node-duplicate', { selectedCount: 2, multi: true }],
      ['node-group', { selectedCount: 2, multi: true }],
      ['pane-group', { selectedCount: 2 }],
      ['pane-paste', { clipboard: ['x'] }],
      ['pane-auto-layout', { nodeCount: 2 }],
    ]
    let seenCommandIds = 0
    for (const [scene, ctx] of scenes) {
      for (const item of buildCommandMenuItems(scene, ctx)) {
        const id = (item as any).commandId as string | undefined
        if (!id) continue
        seenCommandIds++
        expect(SHELL_COMMANDS.some((c) => c.id === id), `${scene}:${id}`).toBe(true)
        expect(item.label.startsWith(commandMenuName(id)), `${scene}:${id}:${item.label}`).toBe(true)
        const hint = commandShortcutHint(id)
        if (hint && id !== 'group') expect(item.label).toContain(hint)
      }
    }
    expect(seenCommandIds).toBeGreaterThanOrEqual(7)
  })
})

describe('A1–A4 单一出处守卫', () => {
  it('A1：SHELL_COMMANDS 定义只有一处，键表/匹配/展示全由其派生', () => {
    const files = listInteractionSources()
    const defs = files.filter((f) => /\b(?:const|let|var)\s+SHELL_COMMANDS\b/.test(f.source)).map((f) => f.path)
    expect(defs).toEqual(['src/shell-command-registry.ts'])
    const otherDefs = files.filter((f) => f.path !== 'src/shell-command-registry.ts' && /\b(?:function\s+matchShellShortcut|const\s+commandKeymap)\b/.test(f.source))
    expect(otherDefs.map((f) => f.path)).toEqual([])
    const ids = SHELL_COMMANDS.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    const derived = commandKeymap()
    for (const cmd of SHELL_COMMANDS) {
      for (const bind of [cmd.key, ...(cmd.extraKeys || [])]) {
        expect(derived.some((e) => e.action === cmd.id && e.mod === bind.mod && e.key === bind.key && !!e.shift === !!bind.shift), `${cmd.id}:${bind.key}`).toBe(true)
      }
      const hit = matchShellShortcut({
        key: cmd.key.key,
        code: cmd.key.byCode,
        ctrlKey: cmd.key.mod === 'ctrl',
        shiftKey: !!cmd.key.shift,
        altKey: !!cmd.key.altKey,
      }, cmd.scope)
      expect(hit && hit.action, `主键位应命中 ${cmd.id}`).toBe(cmd.id)
    }
    const keymapSrc = read('src/node-canvas-keymap.ts')
    expect(keymapSrc).toContain("from './shell-command-registry.ts'")
    expect(keymapSrc).toContain('commandKeymap(')
    expect(keymapSrc).not.toMatch(/\bmod:\s*['"](?:ctrl|single)['"]/)
    // matchShortcut 是 matchShellShortcut 的薄封装
    for (const ev of [
      { key: 's', ctrlKey: true },
      { key: 'Escape' },
      { key: 'delete' },
      { key: ' ', code: 'Space' },
    ]) {
      expect(matchShortcut(ev)).toEqual(matchShellShortcut(ev, 'canvas'))
    }
  })

  it('A2：处理器 id 表与总表 id 集合相等，且只定义在 composable-use-drag-and-keys.ts', () => {
    expect([...COMMAND_HANDLER_IDS].sort()).toEqual(SHELL_COMMANDS.map((c) => c.id).sort())
    const files = listInteractionSources()
    const defs = files.filter((f) => /\bCOMMAND_HANDLER_IDS\s*=/.test(f.source)).map((f) => f.path)
    expect(defs).toEqual(['src/composable-use-drag-and-keys.ts'])
  })

  it('A3：菜单命令名与快捷键页名称差集 = 0（同一份 SHELL_COMMANDS）', () => {
    const rows = keymapDisplay()
    const pageActions = new Set(rows.map((r) => r.action))
    const pageNames = new Set(rows.map((r) => r.desc))
    const groups = new Set<string>(KEYMAP_GROUPS.map((g) => g.key))
    for (const row of rows) {
      expect(row.desc, row.action).toBe(getCommand(row.action)!.label)
      expect(groups.has(row.group), row.action).toBe(true)
    }
    const derivedActions = [...new Set(commandKeymap('canvas').map((e) => e.action))].sort()
    expect(rows.map((r) => r.action).sort()).toEqual(derivedActions)
    const items = [
      ...buildCommandMenuItems('node-clipboard', { selectedCount: 2, multi: true }),
      ...buildCommandMenuItems('node-duplicate', { selectedCount: 2, multi: true }),
      ...buildCommandMenuItems('node-group', { selectedCount: 2, multi: true }),
      ...buildCommandMenuItems('pane-group', { selectedCount: 2 }),
      ...buildCommandMenuItems('pane-paste', { clipboard: ['x'] }),
      ...buildCommandMenuItems('pane-auto-layout', { nodeCount: 1 }),
    ]
    const commandIds = items.map((it) => (it as any).commandId).filter(Boolean) as string[]
    expect(commandIds.length).toBeGreaterThan(0)
    expect(commandIds.filter((id) => !SHELL_COMMANDS.some((c) => c.id === id))).toEqual([])
    expect(commandIds.filter((id) => !pageActions.has(id))).toEqual([])
    const menuNames = new Set(commandIds.map((id) => getCommand(id)!.label))
    expect([...menuNames].filter((name) => !pageNames.has(name))).toEqual([])
    expect([...pageNames].filter((name) => !SHELL_COMMANDS.some((c) => c.label === name))).toEqual([])
  })

  it('A4：格式版本与四操作入口只在 doc-io-standard.ts 定义；wf-workflow-io 仅委托/再导出', () => {
    const files = listInteractionSources()
    const defs = scanDocIoDefinitions(files)
    const filesWithDefs = [...new Set(defs.map((d) => d.file))]
    expect(filesWithDefs).toEqual(['src/doc-io-standard.ts'])
    const names = new Set(defs.map((d) => d.name))
    for (const required of ['DOC_FORMAT_VERSION', 'DOC_IO_OPERATIONS', 'docSave', 'docSaveAs', 'docOpen', 'docExport']) {
      expect(names.has(required), required).toBe(true)
    }
    for (const f of files) {
      if (f.path === 'src/doc-io-standard.ts') continue
      expect(f.source, f.path).not.toMatch(/\b(?:const|let|var|function)\s+(?:WORKFLOW_VERSION|DOC_FORMAT_VERSION|DOC_IO_OPERATIONS|docSave|docSaveAs|docOpen|docExport)\b/)
      expect(f.source, f.path).not.toMatch(/\bexport\s*\{[^}]*\}\s*from\s*['"][^'"]*doc-io-standard/)
    }
    // 反向夹具：外部再声明同一常量/入口必须被识别
    const bad = scanDocIoDefinitions([{ path: 'src/__fixture-doc__.ts', source: "export const DOC_FORMAT_VERSION = 1\nexport function docSave() {}\n" }])
    expect(bad.map((d) => d.name).sort()).toEqual(['DOC_FORMAT_VERSION', 'docSave'])
    expect(DOC_FORMAT_VERSION).toBe(1)
    expect(WORKFLOW_VERSION).toBe(DOC_FORMAT_VERSION)
    expect(DOC_FORMAT_APP).toBe('openaziya')
    expect(DOC_IO_OPERATIONS.map((o) => o.id)).toEqual(['save', 'saveAs', 'open', 'export'])
    for (const op of DOC_IO_OPERATIONS) {
      expect(op.extension).toBe('.json')
      expect(op.versioned).toBe(true)
      expect(op.purpose.length, op.id).toBeGreaterThan(3)
    }
    const wfSrc = read('src/wf-workflow-io.ts')
    expect(wfSrc).toContain("from './doc-io-standard.ts'")
    expect(wfSrc).toContain('export { WORKFLOW_VERSION }')
    expect(wfSrc).toContain('stampDocFormat(')
    const nodes = [{ id: 'n1', type: '测试节点', data: {} }]
    const edges = [{ id: 'e1', source: 'n1', target: 'n1' }]
    const saved = JSON.parse(docSave(nodes, edges, null))
    expect(saved.formatVersion).toBe(DOC_FORMAT_VERSION)
    expect(saved.app).toBe(DOC_FORMAT_APP)
    expect(saved.version).toBe(DOC_FORMAT_VERSION)
    const saveAs = docSaveAs(nodes, edges, null, 'demo')
    expect(saveAs.filename).toBe('demo.json')
    expect(JSON.parse(saveAs.content).formatVersion).toBe(DOC_FORMAT_VERSION)
    const exported = JSON.parse(docExport(nodes, edges, null, { title: 't' }))
    expect(exported.formatVersion).toBe(DOC_FORMAT_VERSION)
    expect(exported.title).toBe('t')
    const opened = docOpen(saved)
    expect(opened.ok).toBe(true)
    expect(opened.nodes?.length).toBe(1)
    expect(docOpen(JSON.stringify({ formatVersion: 2, app: DOC_FORMAT_APP, nodes, edges })).ok).toBe(false)
    const wfExported = JSON.parse(exportWorkflow(nodes, edges, null))
    expect(wfExported.version).toBe(WORKFLOW_VERSION)
    expect(wfExported.formatVersion).toBe(DOC_FORMAT_VERSION)
    expect(wfExported.app).toBe(DOC_FORMAT_APP)
    // 未提交/禁区文件不得被本守卫改写（只读清单仅作记录）
    expect(CLIFF_FILES.length).toBe(7)
  })
})
