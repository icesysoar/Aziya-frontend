// S9 单票：HDA 四类插槽登记表与作者声明解析（resolveHdaSlots）单测
// 覆盖面板槽 / 端口槽 / 外观槽 / 行为槽闭表、六个工作流样本、判红与纯函数确定性。
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  AUTHOR_DATA_FLOW_TARGETS,
  AUTHOR_WORKFLOWS,
  parseAuthorManifest,
  type AuthorDataFlowMapping,
  type AuthorManifestInput,
  type AuthorRequirement,
} from './author-metadata-schema.ts'
import {
  HDA_ALLOWED_PANEL_VARIANTS,
  HDA_APPEARANCE_PROFILES,
  HDA_CANONICAL_SLOTS,
  HDA_METRIC_WHITELIST,
  HDA_PROFILE_ACCENT_TOKENS,
  HDA_SEMANTIC_TOKEN_ROLES,
  isAllowedHdaMetric,
  resolveHdaSemanticToken,
  type HdaAppearanceProfileId,
  type HdaPanelVariant,
} from './hda-appearance-registry.ts'
import {
  HDA_APPEARANCE_SLOT_IDS,
  HDA_BEHAVIOR_SLOT_IDS,
  HDA_PANEL_SLOT_IDS,
  HDA_PORT_SLOT_IDS,
  HDA_SLOT_KINDS,
  isAllowedHdaSlot,
  resolveHdaSlots,
  validateHdaSlots,
  type HdaSlotKind,
} from './hda-slot-registry.ts'

const req = (id: string, text: string): AuthorRequirement => ({ id, text })
const flow = (source: string, target: string, kind: AuthorDataFlowMapping['kind']): AuthorDataFlowMapping =>
  ({ source, target, kind })

interface Sample {
  readonly input: AuthorManifestInput
  readonly appearance: HdaAppearanceProfileId | null
}

const SAMPLES: readonly Sample[] = [
  {
    appearance: 'dsh',
    input: {
      workflow: 'dsh',
      requirements: [req('dsh.r1', '会话流转为粒子'), req('dsh.r2', '流式消息进对话区')],
      dataFlow: [
        flow('type', 'kind', 'message'),
        flow('sessionId', 'name', 'session'),
        flow('content', 'payload', 'message'),
        flow('ts', 'ts', 'message'),
      ],
      appearance: 'dsh',
      whitelistOverrides: {
        panelVariants: ['sessionList', 'conversation', 'composer', 'context'],
        metrics: { density: 'normal', gap: 'var(--an-space-3)' },
        semanticRoles: ['surface', 'accent'],
        accentToken: HDA_PROFILE_ACCENT_TOKENS.dsh,
      },
    },
  },
  {
    appearance: null,
    input: {
      workflow: 'chat',
      requirements: [req('chat.r1', '输入栏提示词归集')],
      dataFlow: [flow('kind', 'kind', 'input'), flow('prompt', 'name', 'input')],
      appearance: null,
    },
  },
  {
    appearance: 'evox',
    input: {
      workflow: 'evox',
      requirements: [req('evox.r1', '工具调用与状态进轨迹')],
      dataFlow: [flow('event', 'kind', 'tool'), flow('toolName', 'name', 'tool'), flow('status', 'payload', 'tool')],
      appearance: 'evox',
    },
  },
  {
    appearance: 'workbuddy',
    input: {
      workflow: 'workbuddy',
      requirements: [req('wb.r1', '四板块业务数据透传')],
      dataFlow: [flow('eventType', 'kind', 'tool'), flow('tool_calls[0].name', 'name', 'tool'), flow('ts', 'ts', 'tool')],
      appearance: 'workbuddy',
      whitelistOverrides: {
        panelVariants: ['conversation', 'workbench.agentChat', 'workbench.taskList'],
        metrics: { gap: 'var(--an-space-3)', height: 'var(--an-widget-h)' },
        semanticRoles: ['surface', 'text', 'accent'],
        accentToken: HDA_PROFILE_ACCENT_TOKENS.workbuddy,
      },
    },
  },
  {
    appearance: 'trae',
    input: {
      workflow: 'trae',
      requirements: [req('trae.r1', 'IDE 面板收编进壳')],
      dataFlow: [flow('kind', 'kind', 'message'), flow('activeSession', 'name', 'session')],
      appearance: 'trae',
    },
  },
  {
    appearance: null,
    input: {
      workflow: 'orca',
      requirements: [req('orca.r1', '文件动作进上下文')],
      dataFlow: [flow('type', 'kind', 'file'), flow('action', 'payload', 'file')],
      appearance: null,
    },
  },
]

const byKind = (kind: HdaSlotKind): string => kind

describe('HDA 插槽：四类闭表与上游同源', () => {
  it('1. 四类插槽与面板变体 / 数据流转字段 / 语义度量 / 工作流闭表一致', () => {
    expect([...HDA_SLOT_KINDS]).toEqual(['panel', 'port', 'appearance', 'behavior'])
    expect([...HDA_PANEL_SLOT_IDS]).toEqual([...HDA_ALLOWED_PANEL_VARIANTS])
    expect([...HDA_PORT_SLOT_IDS]).toEqual([...AUTHOR_DATA_FLOW_TARGETS])
    expect([...HDA_BEHAVIOR_SLOT_IDS]).toEqual([...AUTHOR_WORKFLOWS])
    expect(HDA_APPEARANCE_SLOT_IDS).toEqual([
      ...HDA_SEMANTIC_TOKEN_ROLES.map((r) => 'semantic:' + r),
      ...HDA_METRIC_WHITELIST.keys.map((k) => 'metric:' + k),
    ])
    for (const kind of HDA_SLOT_KINDS) {
      for (const id of (kind === 'panel' ? HDA_PANEL_SLOT_IDS
        : kind === 'port' ? HDA_PORT_SLOT_IDS
        : kind === 'appearance' ? HDA_APPEARANCE_SLOT_IDS
        : HDA_BEHAVIOR_SLOT_IDS)) {
        expect(isAllowedHdaSlot(kind, id), `${kind}:${id}`).toBe(true)
      }
    }
    expect(isAllowedHdaSlot('panel', 'workbench.unknown')).toBe(false)
    expect(isAllowedHdaSlot('port', 'style')).toBe(false)
    expect(isAllowedHdaSlot('appearance', 'semantic:unknownRole')).toBe(false)
    expect(isAllowedHdaSlot('appearance', 'metric:unknownKey')).toBe(false)
    expect(isAllowedHdaSlot('behavior', 'unknown')).toBe(false)
    expect(isAllowedHdaSlot('style', 'conversation')).toBe(false)
  })

  it('2. 六个工作流样本全部解析，四套外观档上四类插槽全非空', () => {
    expect(SAMPLES.map((s) => s.input.workflow)).toEqual([...AUTHOR_WORKFLOWS])
    for (const sample of SAMPLES) {
      const res = resolveHdaSlots(sample.input)
      expect(res.workflow).toBe(sample.input.workflow)
      expect(res.appearanceProfile).toBe(sample.appearance)
      expect(res.portSlots.length).toBe(sample.input.dataFlow.length)
      expect(res.behaviorSlots.length).toBe(1)
      for (const kind of HDA_SLOT_KINDS) {
        for (const slot of res.slots[kind]) {
          expect(slot.kind).toBe(kind)
          expect(isAllowedHdaSlot(kind, slot.id), `${sample.input.workflow}:${kind}:${slot.id}`).toBe(true)
        }
      }
      expect(res.all).toEqual([
        ...res.panelSlots, ...res.portSlots, ...res.appearanceSlots, ...res.behaviorSlots,
      ])
      if (sample.appearance !== null) {
        expect(res.panelSlots.length, byKind('panel')).toBeGreaterThan(0)
        expect(res.appearanceSlots.length, byKind('appearance')).toBeGreaterThan(0)
      } else {
        expect(res.panelSlots).toEqual([])
        expect(res.appearanceSlots).toEqual([])
      }
    }
  })
})

describe('HDA 插槽：作者声明到四类插槽的解析规则', () => {
  it('3. 面板槽：优先取白名单覆盖，缺省取本档登记面板，且全部落在上游白名单', () => {
    const withOverride = resolveHdaSlots(SAMPLES[0].input)
    expect(withOverride.panelSlots.map((s) => s.id)).toEqual(
      SAMPLES[0].input.whitelistOverrides!.panelVariants,
    )
    for (const slot of withOverride.panelSlots) {
      expect(slot.profileId).toBe('dsh')
      expect(slot.canonical).toBe((HDA_CANONICAL_SLOTS as readonly string[]).includes(slot.variant))
    }

    const evox = resolveHdaSlots(SAMPLES[2].input)
    expect(evox.panelSlots.map((s) => s.id)).toEqual([...HDA_APPEARANCE_PROFILES.evox.panelVariants])
    expect(evox.panelSlots.every((s) => s.profileId === 'evox')).toBe(true)

    const trae = resolveHdaSlots(SAMPLES[4].input)
    expect(trae.panelSlots.map((s) => s.id)).toEqual([...HDA_APPEARANCE_PROFILES.trae.panelVariants])
    expect(trae.panelSlots.some((s) => s.variant === 'workbench.editor' && !s.canonical)).toBe(true)
  })

  it('4. 端口槽：逐条映射 dataFlow 的 target / source / eventKind，重复 target 判红', () => {
    const res = resolveHdaSlots(SAMPLES[0].input)
    expect(res.portSlots).toEqual(SAMPLES[0].input.dataFlow.map((f) => ({
      kind: 'port', id: f.target, target: f.target, source: f.source, eventKind: f.kind,
    })))
    const dup: AuthorManifestInput = {
      ...structuredClone(SAMPLES[0].input),
      dataFlow: structuredClone(SAMPLES[0].input.dataFlow).map((f, i) =>
        i === 1 ? flow('sessionId', 'kind', 'session') : f),
    }
    expect(() => resolveHdaSlots(dup)).toThrow(/端口槽目标重复/)
    expect(validateHdaSlots(dup).join('；')).toMatch(/端口槽目标重复/)
  })

  it('5. 外观槽：语义 / 度量 / 强调色全部落壳语义 token 或壳度量白名单，零裸色零私有变量', () => {
    const res = resolveHdaSlots(SAMPLES[0].input)
    const accent = res.appearanceSlots.find((s) => s.slotType === 'accent')
    expect(accent).toEqual({
      kind: 'appearance', id: 'semantic:accent', slotType: 'accent',
      role: 'accent', token: HDA_PROFILE_ACCENT_TOKENS.dsh,
    })
    const semantics = res.appearanceSlots.filter((s) => s.slotType === 'semantic')
    expect(semantics.map((s) => s.id)).toEqual(['semantic:surface'])
    expect(semantics[0]!.token).toBe(resolveHdaSemanticToken('dsh', 'surface'))
    for (const metric of res.appearanceSlots.filter((s) => s.slotType === 'metric')) {
      expect(isAllowedHdaMetric(metric.key, metric.token)).toBe(true)
    }

    // 缺省覆盖时按本档登记度量与完整语义角色闭表解析，仍全为壳 token
    const evox = resolveHdaSlots(SAMPLES[2].input)
    expect(evox.appearanceSlots.filter((s) => s.slotType === 'metric').map((s) => s.id))
      .toEqual(Object.keys(HDA_APPEARANCE_PROFILES.evox.metrics).map((k) => 'metric:' + k))
    expect(evox.appearanceSlots.filter((s) => s.slotType === 'semantic').map((s) => s.id))
      .toEqual(HDA_SEMANTIC_TOKEN_ROLES.filter((r) => r !== 'accent').map((r) => 'semantic:' + r))
    for (const slot of evox.appearanceSlots) {
      if (slot.slotType !== 'metric') expect(slot.token).toMatch(/^var\(--an-[a-z0-9-]+\)$/)
    }
    expect(evox.appearanceSlots.find((s) => s.slotType === 'accent')!.token)
      .toBe(HDA_PROFILE_ACCENT_TOKENS.evox)
  })

  it('6. 行为槽：工作流闭表驱动，汇总作者声明的事件类型与需求 id', () => {
    const res = resolveHdaSlots(SAMPLES[3].input)
    expect(res.behaviorSlots).toEqual([{
      kind: 'behavior', id: 'workbuddy',
      eventKinds: ['tool'], requirementIds: ['wb.r1'],
    }])
    const dsh = resolveHdaSlots(SAMPLES[0].input)
    expect(dsh.behaviorSlots).toEqual([{
      kind: 'behavior', id: 'dsh',
      eventKinds: ['message', 'session'], requirementIds: ['dsh.r1', 'dsh.r2'],
    }])
  })

  it('7. 已经解析过的 AuthorManifest 可直接再解析且结果一致', () => {
    for (const sample of SAMPLES) {
      expect(resolveHdaSlots(parseAuthorManifest(sample.input))).toEqual(resolveHdaSlots(sample.input))
    }
  })
})

describe('HDA 插槽：判红与纯函数确定性', () => {
  it('8. 非法作者声明 / 非对象输入一律判红，不静默降级', () => {
    for (const bad of [null, undefined, [], 'dsh', 42]) {
      expect(() => resolveHdaSlots(bad as unknown as AuthorManifestInput)).toThrow()
      expect(validateHdaSlots(bad as unknown as AuthorManifestInput).length).toBeGreaterThan(0)
    }
    const badMetric: AuthorManifestInput = {
      ...structuredClone(SAMPLES[0].input),
      whitelistOverrides: { ...structuredClone(SAMPLES[0].input.whitelistOverrides ?? {}), metrics: { gap: '12px' } },
    }
    expect(validateHdaSlots(badMetric).join('；')).toMatch(/判红/)
    const badPanel: AuthorManifestInput = {
      ...structuredClone(SAMPLES[0].input),
      whitelistOverrides: { ...structuredClone(SAMPLES[0].input.whitelistOverrides ?? {}), panelVariants: ['workbench.unknown' as HdaPanelVariant] },
    }
    expect(validateHdaSlots(badPanel).join('；')).toMatch(/判红/)
    expect(validateHdaSlots(SAMPLES[0].input)).toEqual([])
  })

  it('9. 深冻结入参不被修改，重复解析深度相等且输出冻结，键序无关', () => {
    for (const sample of SAMPLES) {
      const frozen = structuredClone(sample.input)
      const snapshot = JSON.stringify(frozen)
      const deepFreeze = (v: unknown): void => {
        if (v && typeof v === 'object') {
          for (const child of Object.values(v as Record<string, unknown>)) deepFreeze(child)
          Object.freeze(v)
        }
      }
      deepFreeze(frozen)
      const once = resolveHdaSlots(frozen)
      const twice = resolveHdaSlots(frozen)
      expect(JSON.stringify(frozen)).toBe(snapshot)
      expect(once).toEqual(twice)
      expect(Object.isFrozen(once)).toBe(true)
      expect(Object.isFrozen(once.slots)).toBe(true)
      expect(Object.isFrozen(once.panelSlots)).toBe(true)
      expect(Object.isFrozen(once.portSlots)).toBe(true)
      expect(Object.isFrozen(once.appearanceSlots)).toBe(true)
      expect(Object.isFrozen(once.behaviorSlots)).toBe(true)
      expect(Object.isFrozen(once.all)).toBe(true)
      expect(Object.isFrozen(once.portSlots[0])).toBe(true)
      expect(Object.isFrozen(once.behaviorSlots[0]!.eventKinds)).toBe(true)
    }
    const a = resolveHdaSlots(SAMPLES[0].input)
    const reordered: unknown = {
      appearance: 'dsh',
      whitelistOverrides: {
        accentToken: HDA_PROFILE_ACCENT_TOKENS.dsh,
        metrics: { gap: 'var(--an-space-3)', density: 'normal' },
        semanticRoles: ['surface', 'accent'],
        panelVariants: ['sessionList', 'conversation', 'composer', 'context'],
      },
      dataFlow: SAMPLES[0].input.dataFlow.map((f) => ({ kind: f.kind, target: f.target, source: f.source })),
      requirements: SAMPLES[0].input.requirements.map((r) => ({ text: r.text, id: r.id })),
      workflow: 'dsh',
    }
    expect(resolveHdaSlots(reordered as AuthorManifestInput)).toEqual(a)
  })

  it('10. 模块求值期零写盘 / 联网 / 定时，源码零硬编码色值与私有 CSS 变量', () => {
    const src = fs.readFileSync(path.join(import.meta.dirname, 'hda-slot-registry.ts'), 'utf8')
    expect(src).not.toMatch(/\b(setTimeout|setInterval|setImmediate|fetch|XMLHttpRequest|WebSocket|require\s*\()/)
    expect(src).not.toMatch(/\bfrom\s+['"]node:(fs|net|http|https|dgram|child_process)/)
    expect(src).not.toMatch(/#[da-f]{3,8}\b|\brgb\(|\bhsl\(/i)
    expect(src).not.toMatch(/--(?!an-)[a-z][a-z0-9-]*\s*:/i)
  })
})
