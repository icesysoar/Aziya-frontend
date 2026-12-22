// @vitest-environment jsdom
/**
 * C04 节点帮助：只处理 manifest 全部可用包（H01 复核后 18 型：core 4 + example 1 + D05/E01 新包 13）。
 * 每个节点 help 含四段：用途 / 参数 / 输入输出 / 例子；三处可见（节点内容 HelpTip、属性栏信息页、节点库预览）。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { nodeDefs as coreNodeDefs } from './core-nodes.ts'
import { NODE_HELP_SECTION_KEYS, missingHelpSections, nodeHelpOf } from './node-help.ts'
import { parseMd } from './ui-md-lite.ts'
import HelpTip from './core-help-tip.ts'

const SRC = path.join(__dirname)
const MANIFEST = JSON.parse(fs.readFileSync(path.join(SRC, '..', 'docs', 'aziya-baseline-manifest.json'), 'utf8'))
const usablePackages = ((MANIFEST.packages || []) as any[]).filter((p) => p && p.usable === true && p.wip === false)
const usableTypes: string[] = Array.from(new Set(usablePackages.flatMap((p) => (p.types || []).map(String))))

function defOf(type: string): any {
  return (coreNodeDefs as any)[type] || pkgDefs.get(type) || null
}
// H01 复核后可用包扩到真实新包：按包目录加载真实 def（含 def.help），与运行时 nodeDefs 同源，不在测试里硬造文案
const pkgDefs = new Map<string, any>()
for (const p of usablePackages) {
  if (p.id === 'core-nodes') continue
  const entry = path.join(SRC, '..', 'node-packages', p.id, 'index.mjs')
  if (!fs.existsSync(entry)) continue
  const mod = await import(`${pathToFileURL(entry).href}?t=${Date.now()}-${p.id}`)
  mod.register({
    h: () => null,
    defineComponent: (c: any) => c,
    log: { info: () => {}, warn: () => {}, error: () => {} },
    registerNode: (def: any) => { if (def && def.type) pkgDefs.set(String(def.type), def) },
  })
}
function helpFor(type: string): string {
  return nodeHelpOf(type, defOf(type))
}
function headingTexts(text: string): string[] {
  return parseMd(text)
    .filter((b) => b.type === 'h')
    .map((b) => (b.type === 'h' ? b.inline.map((s) => s.text).join('').trim() : ''))
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('C04 帮助覆盖：manifest 全部可用包', () => {
  it('可用包节点全部有完整四段帮助（当前 18 个：核心 4 + 样例 1 + 新包 13）', () => {
    expect(usablePackages.length).toBeGreaterThanOrEqual(2)
    expect(usableTypes.length).toBeGreaterThanOrEqual(18)
    expect(usableTypes).toEqual(expect.arrayContaining(['合并', '几何源', '分裂', '循环', 'example.hello', 'pure.date-format', 'subtext.clean', 'subjson.map', 'subarray.filter']))
    for (const type of usableTypes) {
      const help = helpFor(type)
      expect(help, `${type} 缺帮助`).toBeTruthy()
      expect(missingHelpSections(help), `${type} 缺段: ${missingHelpSections(help).join(',')}`).toEqual([])
    }
  })

  it('每段都有正文（不是空标题）：用途/参数/输入输出/例子', () => {
    for (const type of usableTypes) {
      const blocks = parseMd(helpFor(type))
      const hIdx = blocks.map((b, i) => (b.type === 'h' ? i : -1)).filter((i) => i >= 0)
      expect(hIdx.length, `${type} 标题数`).toBeGreaterThanOrEqual(NODE_HELP_SECTION_KEYS.length)
      for (let k = 0; k < hIdx.length; k++) {
        const start = hIdx[k]
        const end = k + 1 < hIdx.length ? hIdx[k + 1] : blocks.length
        const body = blocks.slice(start + 1, end)
        const title = blocks[start].type === 'h' ? blocks[start].inline.map((s) => s.text).join('') : ''
        expect(body.length, `${type} 的「${title}」没有正文`).toBeGreaterThan(0)
        for (const b of body) {
          if (b.type === 'ul' || b.type === 'ol') {
            expect(b.items.some((it) => it.map((s) => s.text).join('').trim().length > 0), `${type} 的「${title}」列表为空`).toBe(true)
          } else if (b.type === 'p' || b.type === 'h') {
            expect(b.inline.map((s) => s.text).join('').trim().length, `${type} 的「${title}」段落为空`).toBeGreaterThan(0)
          }
        }
      }
    }
  })

  it('核心节点定义的 help 字段就是四段结构；目录兜底 example.hello 无 def 也可用', () => {
    for (const type of ['合并', '几何源', '分裂', '循环']) {
      const def: any = coreNodeDefs[type]
      expect(typeof def.help, `${type}.help`).toBe('string')
      expect(missingHelpSections(def.help), `${type}.help 缺段`).toEqual([])
    }
    const hello = nodeHelpOf('example.hello', null)
    expect(missingHelpSections(hello)).toEqual([])
    // 包若只给了单句 help（旧形状），manifest 已知节点仍回落目录四段帮助
    const legacy = nodeHelpOf('example.hello', { help: '只有一句话' })
    expect(missingHelpSections(legacy)).toEqual([])
    expect(legacy).toContain('用途')
  })

  it('包自带的完整四段 help 优先于目录（不覆盖作者完整帮助）', () => {
    const custom = [
      '## 用途', '自定义节点用途',
      '', '## 参数', '- `x`：示例',
      '', '## 输入输出', '- 输入 `IN`（DATA）',
      '', '## 例子', '- 接一个数组源运行',
    ].join('\n')
    const got = nodeHelpOf('my.custom', { help: custom })
    expect(got).toBe(custom)
    expect(got).not.toContain('示例节点')
  })

  it('四段标题按标准顺序解析为 h 块（md-lite 可直接渲染）', () => {
    const headings = headingTexts(helpFor('合并'))
    expect(headings.slice(0, NODE_HELP_SECTION_KEYS.length)).toEqual([...NODE_HELP_SECTION_KEYS])
  })
})

describe('C04 三处可见', () => {
  it('节点内容（HelpTip）、属性栏信息页、节点库预览三处都调用 nodeHelpOf', () => {
    const content = fs.readFileSync(path.join(SRC, 'node-content.ts'), 'utf8')
    expect(content).toContain("import { nodeHelpOf } from './node-help.ts'")
    expect(content).toMatch(/HelpTip,\s*\{\s*text:\s*nodeHelpOf\(/)
    expect(content).not.toMatch(/import\s*\{\s*helpTextOf\s*\}/)

    const right = fs.readFileSync(path.join(SRC, 'ui-RightPanel.vue'), 'utf8')
    expect(right).toContain("import { nodeHelpOf } from './node-help.ts'")
    expect(right).toMatch(/const infoHelpText = computed\([\s\S]*?nodeHelpOf\(/)
    expect(right).not.toMatch(/import\s*\{\s*helpTextOf\s*\}/)

    const lib = fs.readFileSync(path.join(SRC, 'ui-NodeLibraryPanel.vue'), 'utf8')
    expect(lib).toContain("import { nodeHelpOf } from './node-help.ts'")
    expect(lib).toMatch(/const previewHelp = computed\(\(\) => nodeHelpOf\(/)
    expect(lib).toContain('previewHelpBlocks')
    expect(lib).toContain('alpha-lib-preview__help')
  })

  it('HelpTip 真渲染：点击问号弹出四段帮助正文', async () => {
    const text = helpFor('合并')
    const wrapper = mount(HelpTip, { props: { text }, attachTo: document.body })
    const trigger = wrapper.find('.alpha-help')
    expect(trigger.exists()).toBe(true)
    expect(trigger.attributes('aria-label') || '').toContain('用途')
    await trigger.trigger('click')
    const pop = document.body.querySelector('.alpha-help__pop')
    expect(pop).toBeTruthy()
    const shown = pop!.textContent || ''
    for (const key of NODE_HELP_SECTION_KEYS) expect(shown, `浮层缺「${key}」`).toContain(key)
    expect(shown).toContain('MERGED')
    wrapper.unmount()
  })
})
