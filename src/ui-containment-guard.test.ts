/**
 * 壳级「文本与控件永不越界」硬约束守卫。
 *
 * 用户裁定：无论节点包作者怎么写面板，壳都必须保证文字不竖排、不跳出按钮/菜单/格子；
 * 缩放与窄栏下同样成立。这里钉的是壳的强制手段（CSS 基线 + 关键容器/胶囊），
 * 不是给作者的建议。配合 scripts/verify-ui-containment.cjs 的真实 DOM 溢出探针使用。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = resolve(__dirname, '..')
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

const CONTAINMENT_CSS = 'src/core-ui-containment.css'
const MAIN = 'src/sys-main.ts'
const CHAT_CSS = 'src/workbench-panels.css'
const RIGHT_CSS = 'src/ui-RightPanel.vue'

function ruleOf(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = css.match(new RegExp(`(?:^|\\})\\s*([^{}]*${escaped}[^{}]*)\\s*\\{([^{}]*)\\}`, 'm'))
  return m ? `${m[1]} {${m[2]}}` : ''
}

describe('壳级 UI 防越界硬约束', () => {
  it('基线 CSS 存在且在主入口最后一道导入', () => {
    const css = read(CONTAINMENT_CSS)
    const main = read(MAIN)
    expect(css.length).toBeGreaterThan(200)
    expect(main).toContain(`import './${CONTAINMENT_CSS.replace(/^src\//, '')}'`)
    expect(main.indexOf(`./${CONTAINMENT_CSS.replace(/^src\//, '')}`)).toBeGreaterThan(main.indexOf('./ui-styles.css'))
  })

  it('flex/grid 子项默认允许收缩，杜绝 min-width:auto 把容器撑破', () => {
    const css = read(CONTAINMENT_CSS)
    expect(css).toMatch(/\*,\s*\*::before,\s*\*::after\s*\{[^}]*min-width:\s*0/)
  })

  it('按钮与菜单项有最大宽度、省略号、不换行三件套', () => {
    const css = read(CONTAINMENT_CSS)
    const rule = ruleOf(css, 'button')
    expect(rule).toContain('max-width: 100%')
    expect(rule).toContain('white-space: nowrap')
    expect(rule).toContain('text-overflow: ellipsis')
    expect(rule).toContain('overflow: hidden')
  })

  it('表单标签与单行文本不竖排（中文逐字换行是截图里的病灶）', () => {
    const css = read(CONTAINMENT_CSS)
    const rule = ruleOf(css, 'label')
    expect(rule).toContain('white-space: nowrap')
    expect(rule).toContain('text-overflow: ellipsis')
    expect(rule).toContain('overflow: hidden')
  })

  it('标签有最小可读宽度，作者不收缩工具栏时也不会被压成 0 宽', () => {
    const css = read(CONTAINMENT_CSS)
    expect(ruleOf(css, 'label:not(.rsp-param-label)')).toContain('min-width: min(2.5em, 40%)')
  })

  it('作者注入区（节点内容/能力包/工作台/属性栏预览）都有宽度封顶', () => {
    const css = read(CONTAINMENT_CSS)
    for (const sel of ['.node-content', '.cap-panel', '.an-wb', '.right-side-panel']) {
      expect(ruleOf(css, sel), `缺 ${sel} 封顶`).toContain('max-width: 100%')
    }
  })

  it('回归：composer 工具行与模型胶囊不得把长模型名推出灰色圆角框', () => {
    const css = read(CHAT_CSS)
    const tools = ruleOf(css, '.an-wb-chat__tools')
    const summary = ruleOf(css, '.an-wb__more-summary.an-wb-chat__tool-summary')
    expect(tools, '.an-wb-chat__tools 缺防撑破').toMatch(/min-width:\s*0/)
    expect(tools, '.an-wb-chat__tools 缺宽度封顶').toMatch(/max-width:\s*100%/)
    expect(summary, '模型胶囊缺宽度上限').toMatch(/max-width:/)
    expect(summary, '模型胶囊缺省略号').toMatch(/text-overflow:\s*ellipsis/)
  })

  it('回归：属性栏参数行两列都允许收缩，标签列不竖排', () => {
    const editor = read('src/ui-HoudiniParamEditor.vue')
    const row = ruleOf(editor, '.hpe-row')
    const label = ruleOf(editor, '.hpe-row__text')
    expect(row).toContain('minmax(0, 1fr)')
    expect(label).toContain('white-space: nowrap')
    expect(label).toContain('text-overflow: ellipsis')
    // 票 10A：标签列宽唯一出处迁到壳 token（96px 固定宽），属性栏不再局部覆盖
    expect(read('src/node-alpha-design-tokens.css')).toContain('--hpe-label-w: 96px')
    expect(read('src/ui-right-side-panel.css')).not.toMatch(/--hpe-label-w\s*:/)
  })
})
