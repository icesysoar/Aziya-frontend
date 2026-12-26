// @vitest-environment jsdom
// R4：参数编辑器工具栏（齿轮菜单 / Info / 表达式语言）真实界面接线 + 三层事件落地守卫
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import RightPanel from './ui-RightPanel.vue'
import { closeNodeInfo } from './node-info.ts'

const src = (f: string) => readFileSync(resolve(__dirname, f), 'utf8')

function makeNode(over: Record<string, any> = {}) {
  return {
    id: 'n1', type: 'util.text-clean', selected: true, position: { x: 0, y: 0 },
    data: { title: '清理', widgetValues: { text: 'hello', count: 2 } },
    ...over,
  }
}

function mountPanel(node: any = makeNode()) {
  return mount(RightPanel, {
    attachTo: document.body,
    props: {
      nodes: [node],
      nodeDefs: {
        'util.text-clean': {
          input: { required: { text: ['STRING', {}] }, optional: { count: ['INT', { default: 0 }] } },
          input_order: { required: ['text'], optional: ['count'] },
          output: ['STRING'], output_name: ['text'],
        },
      },
      panelMode: 'node',
    },
  })
}

const q = (sel: string) => document.body.querySelector(sel) as HTMLElement | null
const qa = (sel: string) => Array.from(document.body.querySelectorAll(sel)) as HTMLElement[]
async function setInput(el: HTMLElement | null, value: string) {
  const input = el as HTMLInputElement | HTMLTextAreaElement | null
  if (!input) throw new Error('input element not found')
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await nextTick()
}
async function click(el: HTMLElement | null) {
  if (!el) throw new Error('click target not found')
  el.click()
  await nextTick()
}
function emittedMeta(w: any): Array<Record<string, any>> {
  const ev = w.emitted('update-node-meta') || []
  return ev.map((args: any[]) => args[1])
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  document.body.innerHTML = ''
})
afterEach(() => {
  closeNodeInfo()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('R4 · 参数编辑器工具栏（Houdini parms.txt:252-287 顺序）', () => {
  it('齿轮 → Info → 表达式语言 → 帮助 都在工具栏里，顺序与原版一致', async () => {
    const w = mountPanel()
    await nextTick()
    const toolbar = w.find('[data-parm-toolbar]')
    expect(toolbar.exists()).toBe(true)
    expect(toolbar.find('[data-parm-gear]').exists()).toBe(true)
    expect(toolbar.find('[data-parm-info]').exists()).toBe(true)
    expect(toolbar.find('[data-expr-language]').exists()).toBe(true)
    const html = toolbar.html()
    const at = (needle: string) => html.indexOf(needle)
    expect(at('data-parm-gear')).toBeGreaterThanOrEqual(0)
    expect(at('data-parm-info')).toBeGreaterThan(at('data-parm-gear'))
    expect(at('data-expr-language')).toBeGreaterThan(at('data-parm-info'))
    expect(at('节点说明')).toBeGreaterThan(at('data-expr-language'))
    w.unmount()
  })

  it('表达式语言菜单：HScript / Python 可切、写进 localStorage、按钮标记跟着变', async () => {
    const w = mountPanel()
    await nextTick()
    expect(w.find('[data-expr-language]').attributes('data-expr-language-value')).toBe('hscript')
    expect(w.find('[data-expr-language]').text()).toBe('HS')
    await click(w.find('[data-expr-language]').element as HTMLElement)
    expect(q('[data-expr-language-menu]')).toBeTruthy()
    expect(qa('[data-expr-lang]').map((el) => el.getAttribute('data-expr-lang'))).toEqual(['hscript', 'python'])
    await click(q('[data-expr-lang="python"]'))
    expect(w.find('[data-expr-language]').attributes('data-expr-language-value')).toBe('python')
    expect(w.find('[data-expr-language]').text()).toBe('Py')
    expect(localStorage.getItem('aziya.parm.expressionLanguage.v1')).toBe('python')
    expect(q('[data-expr-language-menu]')).toBeNull()
    // 再切回 HScript
    await click(w.find('[data-expr-language]').element as HTMLElement)
    await click(q('[data-expr-lang="hscript"]'))
    expect(w.find('[data-expr-language]').attributes('data-expr-language-value')).toBe('hscript')
    expect(localStorage.getItem('aziya.parm.expressionLanguage.v1')).toBe('hscript')
    w.unmount()
  })

  it('齿轮菜单三项齐；点空白遮罩收起菜单', async () => {
    const w = mountPanel()
    await nextTick()
    await click(w.find('[data-parm-gear]').element as HTMLElement)
    const items = qa('[data-parm-gear-item]')
    expect(items.map((el) => el.getAttribute('data-parm-gear-item'))).toEqual(['edit-parameter-interface', 'presets', 'delete-script'])
    expect(items.map((el) => el.textContent)).toEqual(['编辑参数界面…', '预设…', '编辑删除脚本…'])
    await click(q('[data-parm-menu-backdrop]'))
    expect(w.find('[data-parm-gear-menu]').exists()).toBe(false)
    w.unmount()
  })
})

describe('R4 · 齿轮菜单三窗行为', () => {
  it('编辑参数界面：非法名报错不静默；合法备用参数经 update-node-meta 落 data.spareParams', async () => {
    const w = mountPanel()
    await nextTick()
    await click(w.find('[data-parm-gear]').element as HTMLElement)
    await click(q('[data-parm-gear-item="edit-parameter-interface"]'))
    expect(q('[data-parm-dialog="spare"]')).toBeTruthy()
    expect(q('[data-spare-empty]')).toBeTruthy()

    await setInput(q('[data-spare-name]'), '1bad')
    await click(q('[data-spare-add]'))
    expect(q('[data-spare-error]')?.textContent).toContain('字母、数字、下划线')
    expect(emittedMeta(w)).toEqual([])

    await setInput(q('[data-spare-name]'), 'amount')
    await setInput(q('[data-spare-label]'), '数量')
    await setInput(q('[data-spare-default]'), '5')
    await click(q('[data-spare-add]'))
    expect(q('[data-spare-error]')).toBeNull()
    expect(emittedMeta(w).at(-1)).toEqual({
      spareParams: [{ key: 'amount', label: '数量', type: 'number', defaultValue: 5 }],
    })
    // 与节点自带参数重名也拒绝
    await setInput(q('[data-spare-name]'), 'count')
    await click(q('[data-spare-add]'))
    expect(q('[data-spare-error]')?.textContent).toContain('重名')
    await click(q('[data-parm-dialog-close]'))
    expect(q('[data-parm-dialog="spare"]')).toBeNull()
    w.unmount()
  })

  it('预设：保存当前参数 → 列表可见 → 应用写回 update-widget → 删除从存储移除', async () => {
    const w = mountPanel()
    await nextTick()
    await click(w.find('[data-parm-gear]').element as HTMLElement)
    await click(q('[data-parm-gear-item="presets"]'))
    expect(q('[data-parm-dialog="presets"]')).toBeTruthy()
    expect(q('[data-preset-empty]')).toBeTruthy()

    await setInput(q('[data-preset-name]'), '轻量')
    await click(q('[data-preset-save]'))
    const stored = JSON.parse(localStorage.getItem('aziya.parmPresets.v1:util.text-clean') || '[]')
    expect(stored).toEqual([{ name: '轻量', values: { text: 'hello', count: 2 } }])
    expect(qa('[data-preset-row]').map((el) => el.getAttribute('data-preset-row'))).toEqual(['轻量'])

    await click(q('[data-preset-apply="轻量"]'))
    const writes = w.emitted('update-widget') || []
    expect(writes).toEqual([['n1', 'text', 'hello'], ['n1', 'count', 2]])
    expect(q('[data-parm-dialog="presets"]')).toBeNull()

    // 重新打开删除，存储与列表同步清掉
    await click(w.find('[data-parm-gear]').element as HTMLElement)
    await click(q('[data-parm-gear-item="presets"]'))
    await click(q('[data-preset-delete="轻量"]'))
    expect(qa('[data-preset-row]')).toEqual([])
    expect(JSON.parse(localStorage.getItem('aziya.parmPresets.v1:util.text-clean') || '[]')).toEqual([])
    w.unmount()
  })

  it('删除脚本：编辑后经 update-node-meta 落 data.deleteScript', async () => {
    const w = mountPanel()
    await nextTick()
    await click(w.find('[data-parm-gear]').element as HTMLElement)
    await click(q('[data-parm-gear-item="delete-script"]'))
    expect(q('[data-parm-dialog="delete-script"]')).toBeTruthy()
    expect(q('[data-parm-dialog="delete-script"]')?.textContent).toContain('不是完整 Python')
    await setInput(q('[data-delete-script]'), "ch('count') * 2")
    await click(q('[data-delete-script-save]'))
    expect(emittedMeta(w).at(-1)).toEqual({ deleteScript: "ch('count') * 2" })
    expect(q('[data-parm-dialog="delete-script"]')).toBeNull()
    w.unmount()
  })

  it('Info 钮：打开与中键同款节点信息窗（固定在按钮旁）', async () => {
    const w = mountPanel()
    await nextTick()
    await click(w.find('[data-parm-info]').element as HTMLElement)
    await nextTick()
    expect(document.body.querySelector('.an-node-info')).toBeTruthy()
    w.unmount()
  })
})

describe('R4/R6 · 接线守卫（事件三层 + 热键分发）', () => {
  it('update-node-meta：面板发 → 转发壳转 → 画布写（patchNodeData）', () => {
    const rp = src('ui-RightPanel.vue')
    expect(rp).toContain("'update-node-meta'")
    expect(rp).toContain('data-parm-gear')
    expect(rp).toContain('data-parm-info')
    expect(rp).toContain('data-expr-language')
    expect(rp).toContain('data-parm-dialog')
    expect(rp).toContain('PARM_GEAR_ITEMS')

    const rsp = src('ui-RightSidePanel.vue')
    expect(rsp).toContain("'update-node-meta'")
    expect(rsp).toContain('onUpdateNodeMeta')
    expect(rsp).toContain('@update-node-meta="onUpdateNodeMeta"')

    const cp = src('node-canvas-panel.ts')
    expect(cp).toContain('onUpdateNodeMeta')
    expect(cp).toContain('onUpdateNodeMeta: onUpdateNodeMeta')

    const ops = src('composable-use-node-operations.ts')
    expect(ops).toContain('function onUpdateNodeMeta')
    expect(ops).toContain('Object.assign(d, patch)')
  })

  it('R6 热键：总表声明 Alt+←/→ 与 `，drag-keys 分发到窗口事件，删除时跑删除脚本', () => {
    const reg = src('shell-command-registry.ts')
    expect(reg).toContain("id: 'navHistoryBack'")
    expect(reg).toContain("id: 'navHistoryForward'")
    expect(reg).toContain("id: 'navQuickView'")
    expect(reg).toContain("s('arrowleft', { altKey: true")
    expect(reg).toContain("s('arrowright', { altKey: true")
    expect(reg).toContain("s('`', { byCode: 'Backquote'")
    // altKey 参与匹配（不是只查 alt 别名）
    expect(reg).toContain('entry.altKey === true ? !alt : alt')
    const drag = src('composable-use-drag-and-keys.ts')
    expect(drag).toContain("'navHistoryBack', 'navHistoryForward', 'navQuickView'")
    expect(drag).toContain('alpha-nav-history-back')
    expect(drag).toContain('runDeleteScripts(deletable')
    expect(drag).toContain('describeDeleteScriptResults')
    const nav = src('composable-use-subgraph-navigation.ts')
    expect(nav).toContain("addEventListener('alpha-nav-history-back', _onNavBack)")
    expect(nav).toContain('function navHistoryBack')
    expect(nav).toContain('function navQuickView')
  })
})
