// @vitest-environment node
// hpe-layout-density.test.ts — 票 10A：参数面板行布局与密度统一
// ① 全宽行：文本/路径/表达式/代码/结构列表类控件独占整行（标签在上），数值/下拉/开关不整行；
//    joinnext 合并行永不整行；folder 内同样生效。
// ② 密度档：compact/comfortable 两档词与持久化只认 hpe-density.ts；编辑器接 density prop。
// ③ 几何 token：标签列固定 96px、紧凑行高 24px、缩进/内衬全部 token 化，token 只在
//    node-alpha-design-tokens.css 定义一次（R16 口径：消费 fallback 与真值一致）。
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { layoutHoudiniParameters, type HoudiniParm } from './houdini-parameter-layout.ts'
import {
  HPE_DENSITY_STORAGE_KEY,
  loadHpeDensity,
  normalizeHpeDensity,
  saveHpeDensity,
  toggleHpeDensity,
} from './hpe-density.ts'

const src = (name: string) => readFileSync(resolve(__dirname, name), 'utf8')

function rowOf(rows: ReturnType<typeof layoutHoudiniParameters>, key: string) {
  return rows.find((r) => r.kind === 'parm-row' && r.cells?.some((c) => c.parm.key === key))
}

describe('全宽行：长控件独占整行，短控件保持左标签右字段', () => {
  it('textarea/expression/file/directory/struct-list 整行；text/number/select/toggle 不整行', () => {
    const fullKinds = ['textarea', 'expression', 'file', 'directory', 'struct-list']
    const inlineKinds = ['text', 'number', 'select', 'toggle', 'color']
    const parms: HoudiniParm[] = [
      ...fullKinds.map((k) => ({ key: `f_${k}`, label: k, control: k, value: '' })),
      ...inlineKinds.map((k) => ({ key: `i_${k}`, label: k, control: k, value: '' })),
    ]
    const rows = layoutHoudiniParameters(parms)
    for (const k of fullKinds) expect(rowOf(rows, `f_${k}`)?.fullWidth, k).toBe(true)
    for (const k of inlineKinds) expect(!!rowOf(rows, `i_${k}`)?.fullWidth, k).toBe(false)
  })

  it('joinnext 合并行不整行；folder 内的长控件仍整行；未登记控件（临时件）不整行', () => {
    const rows = layoutHoudiniParameters([
      { key: 'a', label: 'A', control: 'text', joinnext: true },
      { key: 'b', label: 'B', control: 'textarea' },
      { key: 'c', label: 'C', control: 'textarea', folder: '组' },
      { key: 'd', label: 'D', value: 'x' },
    ])
    expect(!!rowOf(rows, 'a')?.fullWidth).toBe(false)
    expect(rowOf(rows, 'a')?.cells?.length).toBe(2)
    expect(rowOf(rows, 'c')?.fullWidth).toBe(true)
    expect(!!rowOf(rows, 'd')?.fullWidth).toBe(false)
  })
})

describe('密度档：档位词与持久化唯一出处', () => {
  it('脏值/缺省归一到紧凑；切换往返；读写走同一枚键', () => {
    expect(normalizeHpeDensity(undefined)).toBe('compact')
    expect(normalizeHpeDensity('comfortable')).toBe('comfortable')
    expect(normalizeHpeDensity('超大')).toBe('compact')
    expect(toggleHpeDensity('compact')).toBe('comfortable')
    expect(toggleHpeDensity('comfortable')).toBe('compact')
    expect(loadHpeDensity(null)).toBe('compact')

    const bag = new Map<string, string>()
    const storage = {
      getItem: (k: string) => bag.get(k) ?? null,
      setItem: (k: string, v: string) => void bag.set(k, v),
    }
    expect(loadHpeDensity(storage)).toBe('compact')
    saveHpeDensity('comfortable', storage)
    expect(bag.get(HPE_DENSITY_STORAGE_KEY)).toBe('comfortable')
    expect(loadHpeDensity(storage)).toBe('comfortable')
    saveHpeDensity(toggleHpeDensity(loadHpeDensity(storage)), storage)
    expect(loadHpeDensity(storage)).toBe('compact')
  })
})

describe('渲染器与面板接线 + 几何 token 单一落点', () => {
  it('HoudiniParamEditor：全宽行 class、density prop、固定标签列与两档行高 token', () => {
    const editor = src('ui-HoudiniParamEditor.vue')
    expect(editor).toContain('hpe-row--full')
    expect(editor).toContain('row.fullWidth')
    expect(editor).toMatch(/density\??\s*:/)
    expect(editor).toContain('hpe--')
    expect(editor).toContain('var(--hpe-label-w, 96px)')
    expect(editor).toContain('var(--hpe-row-h, 24px)')
    expect(editor).toContain('var(--hpe-row-h-comfort, 30px)')
    expect(editor).toContain('var(--hpe-indent, 10px)')
    // 标签列右对齐（截断 + title 全名沿用既有 hpe-row__text 规则）
    expect(editor).toMatch(/\.hpe-row__label\s*\{[^}]*justify-content:\s*flex-end/)
    // 旧的 40% 比例标签列退役
    expect(editor).not.toContain('--hpe-label-w, 40%')
  })

  it('RightPanel：参数页搜索行有密度切换钮，主体与舞台全部参数编辑器吃同一档密度', () => {
    const panel = src('ui-RightPanel.vue')
    expect(panel).toContain('data-hpe-density-toggle')
    expect(panel).toContain('hpe-density.ts')
    const uses = panel.split(':density="hpeDensity"').length - 1
    // 主体、应用整体布局的模块参数、蓝图板块折叠参数三处 HoudiniParamEditor 全部绑定同一 hpeDensity
    expect(uses).toBe(3)
  })

  it('六支 hpe 几何 token 只在壳 token 真相源定义一次', () => {
    const css = src('node-alpha-design-tokens.css')
    const expected: Record<string, string> = {
      '--hpe-label-w': '96px',
      '--hpe-row-h': '24px',
      '--hpe-row-h-comfort': '30px',
      '--hpe-indent': '10px',
      '--hpe-pad-x': '8px',
      '--hpe-row-pad-y': '3px',
    }
    for (const [token, value] of Object.entries(expected)) {
      const defs = css.match(new RegExp(`${token}:\\s*${value};`, 'g')) || []
      expect(defs, token).toHaveLength(1)
    }
  })
})
