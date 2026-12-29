// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  cleanLayers,
  normalizeBlockAppearance,
  resolveElementAppearance,
  SKIN_ENUMS,
  DEPRECATED_ELEMENT_FIELDS,
  COMPOSER_SLOT_IDS,
} from '../node-packages/h6-canonical-nodes/block-appearance.mjs'

describe('四层扩展：content / behavior', () => {
  it('content 与 behavior 往返保留且幂等', () => {
    const raw = {
      content: {
        placeholder: '输入消息…',
        labels: { send: '发送', model: '模型' },
        icons: { send: 'sparkle' },
      },
      behavior: {
        hover: { enabled: true, opacity: 0.9, scale: 1.02, cursor: 'pointer', transition: '120ms', vars: { '--an-hover-bg': 'var(--an-card)' } },
        active: { enabled: true, opacity: 0.8, scale: 0.98 },
      },
    }
    const normalized = normalizeBlockAppearance(raw)
    expect(normalized).toEqual(raw)
    expect(normalizeBlockAppearance(normalized)).toEqual(normalized)
    expect(cleanLayers(raw)).toEqual({ content: raw.content, behavior: raw.behavior })
    expect(cleanLayers(normalized)).toEqual(cleanLayers(raw))
  })

  it('清洗危险键、非法 CSS、越界数值与未知层键', () => {
    const raw = JSON.parse('{"content":{"__proto__":{"polluted":true},"constructor":"bad","labels":{"__proto__":{"polluted":true},"send":"发送","bad":123}},"behavior":{"hover":{"__proto__":{"polluted":true},"vars":{"--an-ok":"1px","--an-bad":"1px; color:red","bad":"1px"},"opacity":2,"scale":0.1,"transition":"1px; color:red","cursor":"evil"},"unknown":1}}')
    const normalized = normalizeBlockAppearance(raw)! as Record<string, any>
    expect(({} as any).polluted).toBeUndefined()
    expect(normalized.content).toEqual({ labels: { send: '发送' } })
    expect(normalized.behavior).toEqual({ hover: { vars: { '--an-ok': '1px' } } })
    expect(JSON.stringify(normalized)).not.toContain('__proto__')
    expect(JSON.stringify(normalized)).not.toContain('constructor')
    expect(normalizeBlockAppearance(normalized)).toEqual(normalized)
  })

  it('cleanLayers 不读取 layout / elements，也不引入二者互引', () => {
    const out = cleanLayers({
      layout: { slots: [{ id: 'col1', control: 'send' }] },
      elements: { 'composer.btn.send': { shape: 'pill' } },
      content: { labels: { send: '发送' } },
      behavior: { hover: { enabled: true, layout: { slots: [] }, elements: {} } },
    })
    expect(out).toEqual({ content: { labels: { send: '发送' } }, behavior: { hover: { enabled: true } } })
    expect(out).not.toHaveProperty('layout')
    expect(out).not.toHaveProperty('elements')
  })

  it('content / behavior 全非法时不产出空层', () => {
    expect(cleanLayers({ content: { labels: { bad: 1 } }, behavior: { hover: { opacity: 9 } } })).toBeUndefined()
    expect(normalizeBlockAppearance({ content: null, behavior: [] })).toBeNull()
  })
})

describe('skin 具名档位', () => {
  it('具备 compact / standard / spacious 档位且合法值往返保留', () => {
    expect([...SKIN_ENUMS]).toEqual(['compact', 'standard', 'spacious'])
    for (const skin of SKIN_ENUMS) {
      const normalized = normalizeBlockAppearance({ skin })
      expect(normalized).toEqual({ skin })
      expect(normalizeBlockAppearance(normalized)).toEqual(normalized)
    }
  })

  it('旧自由文本与非枚举值一律清退', () => {
    expect(normalizeBlockAppearance({ skin: 'minimal' })).toBeNull()
    expect(normalizeBlockAppearance({ skin: 'task' })).toBeNull()
    expect(normalizeBlockAppearance({ skin: 42 })).toBeNull()
    expect(normalizeBlockAppearance({ skin: 'x'.repeat(61) })).toBeNull()
  })
})

describe('废弃字段清退与结构隔离', () => {
  it('元素级 position 已清退，from 仍标记废弃且可读', () => {
    expect([...DEPRECATED_ELEMENT_FIELDS]).toEqual(expect.arrayContaining(['position', 'from']))
    const raw = {
      elements: {
        'composer.btn.send': { from: 'workbuddy', position: { side: 'left', align: 'end' }, shape: 'pill' },
      },
    }
    const normalized = normalizeBlockAppearance(raw)
    expect((normalized as any).elements['composer.btn.send']).toEqual({
      from: 'workbuddy',
      shape: 'pill',
    })
    const resolved = resolveElementAppearance(normalized, {
      workbuddy: { elements: { 'composer.btn.send': { shape: 'circle' } } },
    } as any)
    expect((resolved.elements as any)['composer.btn.send']).not.toHaveProperty('position')
    expect((resolved.elements as any)['composer.btn.send'].from).toBe('workbuddy')
  })

  it('layout 与 elements 各自独立清洗，不互相写入引用', () => {
    const raw = {
      layout: { align: 'center', slots: [{ id: 'col1', control: 'send' }], elements: { 'composer.btn.send': {} } },
      elements: { 'composer.btn.send': { shape: 'pill', layout: { slots: [] } } },
      content: { labels: { send: '发送' } },
      behavior: { active: { enabled: true } },
    }
    const normalized = normalizeBlockAppearance(raw)!
    expect(normalized.layout).toEqual({
      align: 'center',
      slots: COMPOSER_SLOT_IDS.map((id) => (id === 'col1' ? { id, control: 'send' } : { id })),
    })
    expect(normalized.layout).not.toHaveProperty('elements')
    expect((normalized.elements as any)['composer.btn.send']).toEqual({ shape: 'pill' })
    expect((normalized.elements as any)['composer.btn.send']).not.toHaveProperty('layout')
    expect(normalizeBlockAppearance(normalized)).toEqual(normalized)
  })
})
