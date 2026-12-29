// @vitest-environment node
/**
 * T1 板块外观描述符契约：
 * normalizeBlockAppearance 归一化/白名单清洗；mergeBlockAppearance 纯函数深合并；
 * blockAppearanceOf 从节点数据读取；CSS/变量名安全清洗与幂等。
 */
import { describe, expect, it } from 'vitest'
import {
  normalizeBlockAppearance,
  mergeBlockAppearance,
  blockAppearanceOf,
} from '../node-packages/h6-canonical-nodes/block-appearance.mjs'

describe('normalizeBlockAppearance', () => {
  it('完整描述符往返：所有字段保留、order 去重、幂等', () => {
    const full = {
      skin: 'spacious',
      parts: {
        head: 'tabs',
        welcome: 'hero',
        composer: 'card',
        actions: 'vertical',
        empty: 'center',
        density: 'spacious',
        radius: 'lg',
        brand: 'WorkBuddy',
        nav: true,
        footer: false,
        barLabel: '任务',
      },
      text: {
        placeholder: '输入消息…',
        sendLabel: '发送',
        approvalLabel: '自动',
        agentLabel: 'Agent',
        modelLabel: 'Hy4.1 flash',
        footer: '0 tokens',
        title: '任务',
        emptyText: '开始',
        searchPlaceholder: '搜索',
        searchShortcut: 'Ctrl+K',
        newLabel: '新建',
        projectName: '项目',
        barLabel: '栏',
        emptyTitle: '空',
        emptyDetail: '详情',
      },
      controls: {
        send: { visible: true, label: '发送', icon: 'send', order: 1, title: '发送消息', shortcut: 'Enter' },
        model: { visible: false, label: '模型', order: 2 },
      },
      order: ['send', 'model', 'attach', 'send'],
      menus: {
        tools: [{ id: 'attach', label: '附件' }],
        autoMenu: [{ id: 'auto', label: '自动审批', description: '按规则放行' }],
        agentMenu: [{ id: 'default', label: '默认 Agent', description: '通用' }],
        modelMenu: [
          { id: 'hy4.1-flash', label: 'Hy4.1 flash', group: '腾讯混元', provider: 'hunyuan', context: 256000, variant: 'auto' },
        ],
      },
      items: {
        nav: [
          { id: 'discover', label: '发现', icon: 'sparkle', title: '发现', badge: '新', description: 'desc', group: 'g', shortcut: 'Ctrl+1', detail: 'd' },
        ],
        footer: [{ id: 'user', label: '成员', icon: 'robot' }],
        quickActions: [{ id: 'view_changes', label: '查看变更', icon: 'diff' }],
        tabs: [{ id: 'chat', label: '对话' }],
        suggestions: [{ id: 's1', title: '分析项目', detail: '读一遍' }],
        ideShortcuts: [{ label: '与 AI 对话', shortcut: 'Ctrl + U' }],
      },
      layout: { align: 'center', gap: 12, padding: '8px 12px', maxWidth: '720px', width: '100%', height: 48 },
      geometry: { radius: 'pill', density: 'compact', height: '44px' },
      style: {
        vars: { '--an-surface': 'var(--an-card)', '--accent-gap': '8px' },
        css: '.x { color: var(--an-card-foreground); }',
      },
    }
    const expected = { ...full, order: ['send', 'model', 'attach'] }
    const normalized = normalizeBlockAppearance(full)
    expect(normalized).toEqual(expected)
    expect(normalizeBlockAppearance(normalized)).toEqual(normalized)
    expect((normalizeBlockAppearance({ base: 'workbuddy', text: { title: 'T' } }) as any)).toEqual({ text: { title: 'T' } })
  })

  it('非法整体返回 null（非对象/数组/空对象/只剩非法字段）', () => {
    expect(normalizeBlockAppearance(null)).toBeNull()
    expect(normalizeBlockAppearance(undefined)).toBeNull()
    expect(normalizeBlockAppearance([])).toBeNull()
    expect(normalizeBlockAppearance([{ base: 'fifth' }])).toBeNull()
    expect(normalizeBlockAppearance('fifth')).toBeNull()
    expect(normalizeBlockAppearance(42)).toBeNull()
    expect(normalizeBlockAppearance(true)).toBeNull()
    expect(normalizeBlockAppearance(() => ({ base: 'fifth' }))).toBeNull()
    expect(normalizeBlockAppearance({})).toBeNull()
    expect(normalizeBlockAppearance({ unknown: true, base: 'nope', skin: 9 })).toBeNull()
  })

  it('非法/越权字段逐项清洗，不抛错', () => {
    const raw = {
      unknown: true,
      base: 'not-a-preset',
      skin: 'x'.repeat(61),
      parts: {
        head: 'weird',
        welcome: 'hero',
        composer: 7,
        actions: 'vertical',
        empty: 'left',
        density: 'tiny',
        radius: 'xl',
        nav: 'yes',
        footer: true,
        brand: 'B'.repeat(121),
        barLabel: 'ok',
        extra: 'drop',
      },
      text: { placeholder: 'p', unknownKey: 'x', title: 42, emptyText: 't'.repeat(501) },
      controls: {
        send: { visible: true, label: 'L', icon: 'I', order: Infinity, title: 'T', shortcut: 'S', style: 'drop', onClick: () => {} },
        bad: 'not object',
        overflow: { label: 'x'.repeat(201), order: 'first' },
        emptyOne: { unknown: true },
      },
      order: ['a', 'a', '', 'b'.repeat(61), 5, 'c'],
      menus: {
        tools: [
          { id: 'ok', label: 'ok' },
          { id: 'no-label' },
          { id: '', label: 'blank' },
          { id: 'x', label: 'y', extra: 'drop', context: Infinity },
        ],
        bogus: [{ id: 'x', label: 'y' }],
      },
      items: {
        nav: [
          {
            id: 'n1',
            label: 'L',
            onClick: () => {},
            html: '<b>',
            welcome: { eyebrow: 'E', title: 'T', script: 'drop', suggestions: [{ id: 's', title: 'S', detail: 'D', onClick: () => {} }] },
          },
        ],
        bogus: [{ id: 'x', label: 'y' }],
      },
      layout: { align: 'middle', gap: '10px; color:red', padding: '8px', width: '100%', extra: 1 },
      geometry: { radius: '2xl', density: 'normal', height: '2rem' },
      style: { vars: { '--an-good': '1px', 'bad-key': 'x', '--an-semi': '1px; color:red' }, css: 'ok' },
    }
    expect(normalizeBlockAppearance(raw)).toEqual({
      parts: { welcome: 'hero', actions: 'vertical', empty: 'left', footer: true, barLabel: 'ok' },
      text: { placeholder: 'p' },
      controls: { send: { visible: true, label: 'L', icon: 'I', title: 'T', shortcut: 'S' } },
      order: ['a', 'c'],
      menus: { tools: [{ id: 'ok', label: 'ok' }, { id: 'x', label: 'y' }] },
      items: {
        nav: [
          {
            id: 'n1',
            label: 'L',
            welcome: { eyebrow: 'E', title: 'T', suggestions: [{ id: 's', title: 'S', detail: 'D' }] },
          },
        ],
      },
      layout: { padding: '8px', width: '100%' },
      geometry: { density: 'normal', height: '2rem' },
      style: { vars: { '--an-good': '1px' }, css: 'ok' },
    })
  })

  it('容量上限：order 去重最多 24 项，menus/items 每数组最多 40 项', () => {
    const keys = Array.from({ length: 30 }, (_, i) => `k${i}`)
    const normalizedOrder = normalizeBlockAppearance({ order: [...keys, ...keys] })!
    expect(normalizedOrder.order).toHaveLength(24)
    expect(new Set(normalizedOrder.order).size).toBe(24)
    expect(normalizedOrder.order[0]).toBe('k0')
    expect(normalizedOrder.order[23]).toBe('k23')

    const menuItems = Array.from({ length: 45 }, (_, i) => ({ id: `m${i}`, label: `M${i}` }))
    const normMenus = normalizeBlockAppearance({ menus: { tools: menuItems } }) as unknown as { menus: { tools: unknown[] } }
    expect(normMenus.menus.tools).toHaveLength(40)

    const items = Array.from({ length: 45 }, (_, i) => ({ id: `i${i}`, label: `I${i}` }))
    const normItems = normalizeBlockAppearance({ items: { nav: items } }) as unknown as { items: { nav: unknown[] } }
    expect(normItems.items.nav).toHaveLength(40)
  })

  it('旧 base 字段在归一化中清退，不连带丢其它合法字段；深合并仍保留 baseStyle 原字段', () => {
    for (const base of ['fifth', 'workbuddy', 'deepseek', 'trae', 'evox', 'unknown']) {
      expect(normalizeBlockAppearance({ base, skin: 'compact' })).toEqual({ skin: 'compact' })
    }
    expect(normalizeBlockAppearance({ base: 'unknown' })).toBeNull()

    const presetBase = {
      base: 'fifth',
      text: { title: 'preset' },
      items: { nav: [{ id: 'n', label: 'preset' }] },
    }
    expect(mergeBlockAppearance({ skin: 'standard' }, presetBase)).toEqual({
      base: 'fifth',
      skin: 'standard',
      text: { title: 'preset' },
      items: { nav: [{ id: 'n', label: 'preset' }] },
    })
  })

  it('CSS 清洗：</style>/<script/@import 子串剔除（大小写、嵌套均收敛），超长丢弃', () => {
    const rawCss = '.a { color: var(--an-card-foreground); } </style><script>alert(1)</script> @import url(x); </StYlE>'
    const normalized = normalizeBlockAppearance({ style: { css: rawCss } })!
    const css = normalized.style.css as string
    expect(css).not.toMatch(/<\/style/i)
    expect(css).not.toMatch(/<script/i)
    expect(css).not.toMatch(/@import/i)
    expect(css).toContain('.a { color: var(--an-card-foreground); }')

    const nested = normalizeBlockAppearance({ style: { css: '<scr<scriptipt>@im@importport' } })!
    expect(nested.style.css).not.toMatch(/<\/style|<script|@import/i)
    expect(normalizeBlockAppearance(nested)).toEqual(nested)

    expect(normalizeBlockAppearance({ style: { css: 'a'.repeat(8001) } })).toBeNull()
  })

  it('style.vars：变量名必须 --xxx 字母数字连字符，值不含 ;{}<> 且 ≤200', () => {
    const normalized = normalizeBlockAppearance({
      style: {
        vars: {
          '--an-card': 'var(--an-bg)',
          '--An-Gap-2': '8px',
          'bad': '1px',
          '--with space': '1px',
          '--x;': '1px',
          '--an-long': 'v'.repeat(201),
          '--an-inject': '1px; color: red',
          '--an-brace': '{1px}',
          '--an-angle': '1px<2',
          '--an-number': 12,
        },
      },
    })
    expect(normalized).toEqual({ style: { vars: { '--an-card': 'var(--an-bg)', '--An-Gap-2': '8px' } } })
  })
})

describe('mergeBlockAppearance', () => {
  it('对象递归合并、数组整体替换、未覆盖字段保留 baseStyle', () => {
    const baseStyle = {
      base: 'fifth',
      order: ['a', 'b', 'c'],
      items: { nav: [{ id: 'n1', label: 'one' }], footer: [{ id: 'f', label: 'F' }] },
      menus: { tools: [{ id: 't', label: 'T' }] },
    }
    const merged = mergeBlockAppearance(
      { order: ['z'], items: { nav: [{ id: 'n2', label: 'two' }] } },
      baseStyle,
    )
    expect(merged.order).toEqual(['z'])
    expect(merged.items.nav).toEqual([{ id: 'n2', label: 'two' }])
    expect(merged.items.footer).toEqual([{ id: 'f', label: 'F' }])
    expect(merged.menus.tools).toEqual([{ id: 't', label: 'T' }])
    expect(merged.base).toBe('fifth')

    const merged2 = mergeBlockAppearance(
      { text: { title: 'new' }, style: { vars: { '--an-a': '2px' }, css: '.y{}' }, layout: { gap: 4 } },
      {
        text: { title: 'old', footer: 'keep' },
        style: { vars: { '--an-a': '1px', '--an-b': 'keep' }, css: '.x{}' },
        layout: { gap: 8, padding: '4px' },
      },
    )
    expect(merged2.text).toEqual({ title: 'new', footer: 'keep' })
    expect(merged2.style).toEqual({ vars: { '--an-a': '2px', '--an-b': 'keep' }, css: '.y{}' })
    expect(merged2.layout).toEqual({ gap: 4, padding: '4px' })
  })

  it('null 删除、undefined 不改', () => {
    const baseStyle = {
      base: 'trae',
      skin: 'task',
      text: { title: 'a', footer: 'b' },
      parts: { nav: true, footer: true },
    }
    const merged = mergeBlockAppearance(
      {
        skin: undefined,
        text: { title: null, footer: undefined },
        parts: { nav: null },
        geometry: { radius: undefined },
      },
      baseStyle,
    )
    expect(merged).toEqual({
      base: 'trae',
      skin: 'task',
      text: { footer: 'b' },
      parts: { footer: true },
    })
  })

  it('纯函数：不改入参，返回新对象且结果与入参隔离', () => {
    const base = { text: { title: 'old' }, order: ['a'], style: { vars: { '--an-x': '1px' } } }
    const descriptor = { text: { title: 'new' }, order: ['b', 'c'], style: { vars: { '--an-y': '2px' } } }
    const baseSnapshot = JSON.stringify(base)
    const descriptorSnapshot = JSON.stringify(descriptor)
    const result = mergeBlockAppearance(descriptor, base)
    expect(JSON.stringify(base)).toBe(baseSnapshot)
    expect(JSON.stringify(descriptor)).toBe(descriptorSnapshot)
    expect(result).not.toBe(base)
    expect(result.text).not.toBe(base.text)
    expect(result.order).not.toBe(descriptor.order)

    result.text.title = 'mutated'
    result.order.push('d')
    result.style.vars['--an-x'] = '9px'
    expect(base.text.title).toBe('old')
    expect(base.order).toEqual(['a'])
    expect(base.style.vars['--an-x']).toBe('1px')
    expect(descriptor.order).toEqual(['b', 'c'])
  })
})

describe('blockAppearanceOf', () => {
  const descriptor = { skin: 'standard', text: { title: 'T' } }

  it('读取 node.data.blockAppearance / data.widgetValues / node.widgetValues 的 JSON 字符串', () => {
    expect(blockAppearanceOf({ data: { blockAppearance: descriptor } })).toEqual(descriptor)
    expect(blockAppearanceOf({ data: { widgetValues: { blockAppearance: JSON.stringify(descriptor) } } })).toEqual(descriptor)
    expect(blockAppearanceOf({ widgetValues: { blockAppearance: JSON.stringify(descriptor) } })).toEqual(descriptor)
    expect(blockAppearanceOf({ data: { blockAppearance: JSON.stringify(descriptor) } })).toEqual(descriptor)
    // 首个来源非法时回落下一个来源
    expect(
      blockAppearanceOf({
        data: { blockAppearance: '{bad json', widgetValues: { blockAppearance: JSON.stringify(descriptor) } },
      }),
    ).toEqual(descriptor)
  })

  it('缺省/非法返回 null', () => {
    expect(blockAppearanceOf(null)).toBeNull()
    expect(blockAppearanceOf(undefined)).toBeNull()
    expect(blockAppearanceOf({})).toBeNull()
    expect(blockAppearanceOf({ data: {} })).toBeNull()
    expect(blockAppearanceOf({ data: { blockAppearance: '{bad json' } })).toBeNull()
    expect(blockAppearanceOf({ data: { blockAppearance: { base: 'nope' } } })).toBeNull()
    expect(blockAppearanceOf({ data: { blockAppearance: { unknown: 1 } } })).toBeNull()
    expect(blockAppearanceOf({ widgetValues: { blockAppearance: 'null' } })).toBeNull()
  })

  it('读出的描述符同样经过白名单清洗，旧 base 与自由文本 skin 一并清退', () => {
    expect(
      blockAppearanceOf({
        data: { blockAppearance: { base: 'deepseek', skin: 'compact', evil: 'drop', text: { title: 'T', hack: 'x' } } },
      }),
    ).toEqual({ skin: 'compact', text: { title: 'T' } })
    expect(
      blockAppearanceOf({
        data: { blockAppearance: { base: 'trae', skin: 'task', text: { title: 'T' } } },
      }),
    ).toEqual({ text: { title: 'T' } })
  })
})
