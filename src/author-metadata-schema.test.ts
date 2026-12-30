// S4 单票：作者极简清单（parseAuthorManifest）单测
// 覆盖六个工作流样本（dsh/chat/evox/workbuddy/trae/orca）、必填字段、白名单覆盖与纯函数确定性。
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  PARTICLE_EVENT_KINDS,
  PARTICLE_WORKFLOWS,
  type ParticleEventKind,
  type ParticleWorkflow,
} from './core-particle-schema.ts'
import { WORKFLOW_EVENT_ADAPTERS } from './core-workflow-adapters.ts'
import {
  HDA_APPEARANCE_PROFILE_IDS,
  HDA_PROFILE_ACCENT_TOKENS,
  resolveHdaSemanticToken,
  type HdaAppearanceProfileId,
} from './hda-appearance-registry.ts'
import {
  AUTHOR_DATA_FLOW_TARGETS,
  AUTHOR_WORKFLOWS,
  parseAuthorManifest,
  validateAuthorManifest,
  type AuthorDataFlowMapping,
  type AuthorManifestInput,
  type AuthorRequirement,
  type AuthorWhitelistOverrides,
} from './author-metadata-schema.ts'

type Raw = Record<string, unknown>
const asRaw = (v: AuthorManifestInput): Raw => v as unknown as Raw

const flow = (source: string, target: string, kind: ParticleEventKind): AuthorDataFlowMapping =>
  ({ source, target, kind })
const req = (id: string, text: string): AuthorRequirement => ({ id, text })

interface ManifestSample {
  readonly workflow: ParticleWorkflow
  readonly input: AuthorManifestInput
  readonly appearance: HdaAppearanceProfileId | null
  readonly overrides: AuthorWhitelistOverrides
}

/** 六个工作流各自真实字段形态（与 core-workflow-adapters.ts 分派表同源） */
const SAMPLES: readonly ManifestSample[] = [
  {
    workflow: 'dsh',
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
    overrides: {
      panelVariants: ['sessionList', 'conversation', 'composer', 'context'],
      metrics: { density: 'normal', gap: 'var(--an-space-3)' },
      semanticRoles: ['surface', 'accent'],
      accentToken: HDA_PROFILE_ACCENT_TOKENS.dsh,
    },
  },
  {
    workflow: 'chat',
    appearance: null,
    input: {
      workflow: 'chat',
      requirements: [req('chat.r1', '输入栏提示词归集')],
      dataFlow: [flow('kind', 'kind', 'input'), flow('prompt', 'name', 'input'), flow('text', 'payload', 'input')],
      appearance: null,
    },
    overrides: { panelVariants: [], metrics: {}, semanticRoles: [], accentToken: null },
  },
  {
    workflow: 'evox',
    appearance: 'evox',
    input: {
      workflow: 'evox',
      requirements: [req('evox.r1', '工具调用与状态进轨迹')],
      dataFlow: [
        flow('event', 'kind', 'tool'),
        flow('toolName', 'name', 'tool'),
        flow('status', 'payload', 'tool'),
        flow('ts', 'ts', 'tool'),
      ],
      appearance: 'evox',
      whitelistOverrides: {
        panelVariants: ['sessionList', 'conversation', 'composer', 'context'],
        metrics: { density: 'spacious', radius: 'lg', gap: 'var(--an-space-4)' },
        semanticRoles: ['foreground', 'accent'],
        accentToken: HDA_PROFILE_ACCENT_TOKENS.evox,
      },
    },
    overrides: {
      panelVariants: ['sessionList', 'conversation', 'composer', 'context'],
      metrics: { density: 'spacious', radius: 'lg', gap: 'var(--an-space-4)' },
      semanticRoles: ['foreground', 'accent'],
      accentToken: HDA_PROFILE_ACCENT_TOKENS.evox,
    },
  },
  {
    workflow: 'workbuddy',
    appearance: 'workbuddy',
    input: {
      workflow: 'workbuddy',
      requirements: [req('wb.r1', '四板块业务数据透传'), req('wb.r2', 'tool_calls 派生工具名')],
      dataFlow: [
        flow('eventType', 'kind', 'tool'),
        flow('tool_calls[0].name', 'name', 'tool'),
        flow('tool_calls', 'payload', 'tool'),
        flow('ts', 'ts', 'tool'),
      ],
      appearance: 'workbuddy',
      whitelistOverrides: {
        panelVariants: ['conversation', 'workbench.agentChat', 'workbench.taskList'],
        metrics: { gap: 'var(--an-space-3)', height: 'var(--an-widget-h)' },
        semanticRoles: ['surface', 'text', 'accent'],
        accentToken: HDA_PROFILE_ACCENT_TOKENS.workbuddy,
      },
    },
    overrides: {
      panelVariants: ['conversation', 'workbench.agentChat', 'workbench.taskList'],
      metrics: { gap: 'var(--an-space-3)', height: 'var(--an-widget-h)' },
      semanticRoles: ['surface', 'text', 'accent'],
      accentToken: HDA_PROFILE_ACCENT_TOKENS.workbuddy,
    },
  },
  {
    workflow: 'trae',
    appearance: 'trae',
    input: {
      workflow: 'trae',
      requirements: [req('trae.r1', 'IDE 面板收编进壳')],
      dataFlow: [
        flow('kind', 'kind', 'message'),
        flow('activeSession', 'name', 'session'),
        flow('content', 'payload', 'message'),
      ],
      appearance: 'trae',
      whitelistOverrides: {
        panelVariants: ['workbench.editor', 'workbench.explorer', 'workbench.terminal'],
        metrics: { density: 'compact', radius: 'sm', padding: 'var(--an-space-1)' },
        semanticRoles: ['primary', 'accent'],
        accentToken: HDA_PROFILE_ACCENT_TOKENS.trae,
      },
    },
    overrides: {
      panelVariants: ['workbench.editor', 'workbench.explorer', 'workbench.terminal'],
      metrics: { density: 'compact', radius: 'sm', padding: 'var(--an-space-1)' },
      semanticRoles: ['primary', 'accent'],
      accentToken: HDA_PROFILE_ACCENT_TOKENS.trae,
    },
  },
  {
    workflow: 'orca',
    appearance: null,
    input: {
      workflow: 'orca',
      requirements: [req('orca.r1', '文件动作进上下文')],
      dataFlow: [flow('type', 'kind', 'file'), flow('path', 'name', 'file'), flow('action', 'payload', 'file')],
      appearance: null,
    },
    overrides: { panelVariants: [], metrics: {}, semanticRoles: [], accentToken: null },
  },
]

const override = (patch: Raw): AuthorWhitelistOverrides =>
  patch as unknown as AuthorWhitelistOverrides

describe('作者极简清单：六个工作流样本', () => {
  it('1. 闭表与六个工作流 / 四档真相源一致', () => {
    expect([...AUTHOR_WORKFLOWS]).toEqual([...PARTICLE_WORKFLOWS])
    expect([...AUTHOR_WORKFLOWS]).toEqual(['dsh', 'chat', 'evox', 'workbuddy', 'trae', 'orca'])
    expect(AUTHOR_DATA_FLOW_TARGETS.length).toBeGreaterThan(0)
    expect(SAMPLES.map((s) => s.workflow)).toEqual([...PARTICLE_WORKFLOWS])
    for (const id of HDA_APPEARANCE_PROFILE_IDS) expect(resolveHdaSemanticToken(id, 'accent')).toBe(HDA_PROFILE_ACCENT_TOKENS[id])
  })

  it('2. 六个工作流样本全部通过 parseAuthorManifest 并产出归一化清单', () => {
    for (const sample of SAMPLES) {
      const parsed = parseAuthorManifest(sample.input)
      expect(parsed.workflow, sample.workflow).toBe(sample.workflow)
      expect(parsed.appearance, sample.workflow).toBe(sample.appearance)
      expect(parsed.requirements).toEqual(sample.input.requirements)
      expect(parsed.dataFlow).toEqual(sample.input.dataFlow)
      expect(parsed.whitelistOverrides).toEqual(sample.overrides)
      expect(validateAuthorManifest(sample.input)).toEqual([])
    }
  })

  it('3. 每个样本的数据流转字段真实存在于对应工作流适配层口径', () => {
    for (const sample of SAMPLES) {
      const adapter = WORKFLOW_EVENT_ADAPTERS[sample.workflow]
      expect(adapter.workflow).toBe(sample.workflow)
      const knownKeys = new Set<string>([
        ...adapter.kindKeys, ...adapter.nameKeys, ...adapter.tsKeys,
        ...adapter.weightKeys, ...adapter.payloadKeys,
        'id', 'weight', 'intensity', 'strength', 'age', 'v', 'velocity',
        'Cd', 'color', 'P', 'position', 'step', 'kind', 'name', 'ts', 'payload',
      ])
      for (const entry of sample.input.dataFlow) {
        expect(knownKeys.has(entry.source.split(/[.[]/)[0]!), `${sample.workflow}:${entry.source}`).toBe(true)
        expect(AUTHOR_DATA_FLOW_TARGETS).toContain(entry.target)
        expect(PARTICLE_EVENT_KINDS).toContain(entry.kind)
      }
    }
  })
})

describe('作者极简清单：必填字段与闭表校验', () => {
  const base = (): AuthorManifestInput => structuredClone(SAMPLES[0].input)

  it('4. 非对象 / 空输入显式判红', () => {
    for (const bad of [null, undefined, [], 'dsh', 42, true]) {
      expect(() => parseAuthorManifest(bad as unknown as AuthorManifestInput)).toThrow(/作者极简清单判红/)
      expect(validateAuthorManifest(bad as unknown as AuthorManifestInput).length).toBeGreaterThan(0)
    }
  })

  it('5. workflow 必填且仅认六个工作流闭表，不接受别名', () => {
    for (const bad of [undefined, '', 'deepseek', 'fifth', 'wb', 'DSH', 'unknown']) {
      const input = base()
      delete asRaw(input).workflow
      if (bad !== undefined) asRaw(input).workflow = bad
      expect(validateAuthorManifest(input).join('；')).toMatch(/workflow/)
    }
  })

  it('6. requirements / dataFlow 必填、非空、项内字段齐全且无重复', () => {
    const missingReq = base(); delete asRaw(missingReq).requirements
    expect(validateAuthorManifest(missingReq).join('；')).toMatch(/requirements/)
    const emptyReq = base(); asRaw(emptyReq).requirements = []
    expect(validateAuthorManifest(emptyReq).join('；')).toMatch(/requirements/)
    const badReq = base(); asRaw(badReq).requirements = [req('', '空 id'), req('x', '   ')]
    expect(validateAuthorManifest(badReq).join('；')).toMatch(/requirements/)
    const dupReq = base(); asRaw(dupReq).requirements = [req('r1', '一'), req('r1', '二')]
    expect(validateAuthorManifest(dupReq).join('；')).toMatch(/重复/)

    const missingFlow = base(); delete asRaw(missingFlow).dataFlow
    expect(validateAuthorManifest(missingFlow).join('；')).toMatch(/dataFlow/)
    const emptyFlow = base(); asRaw(emptyFlow).dataFlow = []
    expect(validateAuthorManifest(emptyFlow).join('；')).toMatch(/dataFlow/)
    for (const bad of [
      flow('', 'kind', 'message'),
      flow('type', 'style', 'message'),
      flow('type', 'kind', 'unknown' as ParticleEventKind),
      flow('a b', 'kind', 'message'),
    ]) {
      const input = base(); asRaw(input).dataFlow = [bad]
      expect(validateAuthorManifest(input).length, JSON.stringify(bad)).toBeGreaterThan(0)
    }
    const dupFlow = base(); asRaw(dupFlow).dataFlow = [
      flow('type', 'kind', 'message'), flow('type', 'name', 'message'),
    ]
    expect(validateAuthorManifest(dupFlow).join('；')).toMatch(/重复/)
  })

  it('7. appearance 必填（显式声明），且必须与工作流对应；chat/orca 必须为空', () => {
    const missing = base(); delete asRaw(missing).appearance
    expect(validateAuthorManifest(missing).join('；')).toMatch(/appearance/)
    for (const bad of ['fifth', 'deepseek', 'DSH', 'unknown']) {
      const input = base(); asRaw(input).appearance = bad
      expect(validateAuthorManifest(input).join('；')).toMatch(/appearance/)
    }
    for (const wf of ['dsh', 'workbuddy', 'evox', 'trae'] as const) {
      const input = base(); asRaw(input).workflow = wf; asRaw(input).appearance = null
      expect(validateAuthorManifest(input).join('；')).toMatch(/appearance/)
      const wrong = base(); asRaw(wrong).workflow = wf
      ;asRaw(wrong).appearance = wf === 'dsh' ? 'trae' : 'dsh'
      expect(validateAuthorManifest(wrong).join('；')).toMatch(/appearance/)
    }
    for (const wf of ['chat', 'orca'] as const) {
      const input = base(); asRaw(input).workflow = wf; asRaw(input).appearance = 'dsh'
      expect(validateAuthorManifest(input).join('；')).toMatch(/appearance/)
    }
  })
})

describe('作者极简清单：白名单覆盖', () => {
  const base = (): AuthorManifestInput => structuredClone(SAMPLES[0].input)

  it('8. 面板变体 / 度量 / 语义角色 / 强调色越权一律判红', () => {
    const badVariant = base()
    asRaw(badVariant).whitelistOverrides = override({ panelVariants: ['workbench.unknown'] })
    expect(validateAuthorManifest(badVariant).join('；')).toMatch(/panelVariants/)
    const dupVariant = base()
    asRaw(dupVariant).whitelistOverrides = override({ panelVariants: ['conversation', 'conversation'] })
    expect(validateAuthorManifest(dupVariant).join('；')).toMatch(/重复/)

    for (const badMetric of [
      { density: 'ultra' },
      { gap: '12px' },
      { gap: 'var(--private-gap)' },
      { unknownKey: 'normal' },
    ]) {
      const input = base()
      asRaw(input).whitelistOverrides = override({ metrics: badMetric })
      expect(validateAuthorManifest(input).join('；'), JSON.stringify(badMetric)).toMatch(/metrics/)
    }

    const badRole = base()
    asRaw(badRole).whitelistOverrides = override({ semanticRoles: ['unknownRole'] })
    expect(validateAuthorManifest(badRole).join('；')).toMatch(/semanticRoles/)

    for (const badAccent of [
      HDA_PROFILE_ACCENT_TOKENS.trae,
      'rgb(1, 2, 3)',
      'var(--private-accent)',
      'var(--an-wb-unknown)',
    ]) {
      const input = base()
      asRaw(input).whitelistOverrides = override({ accentToken: badAccent })
      expect(validateAuthorManifest(input).join('；'), badAccent).toMatch(/accentToken/)
    }
  })

  it('9. 未知覆盖键、非对象覆盖、以及无外观档时的覆盖一律判红', () => {
    const unknownKey = base()
    asRaw(unknownKey).whitelistOverrides = override({ style: 'custom' })
    expect(validateAuthorManifest(unknownKey).join('；')).toMatch(/未知覆盖键/)

    const arrayOverride = base()
    ;asRaw(arrayOverride).whitelistOverrides = []
    expect(validateAuthorManifest(arrayOverride).join('；')).toMatch(/whitelistOverrides/)

    const noProfile = structuredClone(SAMPLES[1].input)
    asRaw(noProfile).whitelistOverrides = override({ metrics: { density: 'normal' } })
    expect(validateAuthorManifest(noProfile).join('；')).toMatch(/appearance/)
  })

  it('10. 覆盖为空对象等价于未声明，输出归一为空白名单覆盖', () => {
    const omitted = base()
    delete asRaw(omitted).whitelistOverrides
    const empty = base()
    asRaw(empty).whitelistOverrides = override({})
    expect(parseAuthorManifest(empty)).toEqual(parseAuthorManifest(omitted))
    expect(parseAuthorManifest(omitted).whitelistOverrides).toEqual({
      panelVariants: [], metrics: {}, semanticRoles: [], accentToken: HDA_PROFILE_ACCENT_TOKENS.dsh,
    })
  })
})

describe('作者极简清单：纯函数确定性', () => {
  it('11. 深冻结入参不被修改，重复解析结果深度相等且输出冻结', () => {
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
      const once = parseAuthorManifest(frozen)
      const twice = parseAuthorManifest(frozen)
      expect(JSON.stringify(frozen)).toBe(snapshot)
      expect(once).toEqual(twice)
      expect(Object.isFrozen(once)).toBe(true)
      expect(Object.isFrozen(once.requirements)).toBe(true)
      expect(Object.isFrozen(once.dataFlow)).toBe(true)
      expect(Object.isFrozen(once.whitelistOverrides)).toBe(true)
      expect(Object.isFrozen(once.whitelistOverrides.metrics)).toBe(true)
    }
  })

  it('12. 键序无关；模块求值期零写盘 / 联网 / 定时', () => {
    const a = parseAuthorManifest(SAMPLES[0].input)
    const reordered: Raw = {
      appearance: 'dsh',
      whitelistOverrides: { accentToken: HDA_PROFILE_ACCENT_TOKENS.dsh, metrics: { gap: 'var(--an-space-3)', density: 'normal' }, semanticRoles: ['surface', 'accent'], panelVariants: ['sessionList', 'conversation', 'composer', 'context'] },
      dataFlow: SAMPLES[0].input.dataFlow.map((f) => ({ kind: f.kind, target: f.target, source: f.source })),
      requirements: SAMPLES[0].input.requirements.map((r) => ({ text: r.text, id: r.id })),
      workflow: 'dsh',
    }
    expect(parseAuthorManifest(reordered as unknown as AuthorManifestInput)).toEqual(a)
    const src = fs.readFileSync(path.join(import.meta.dirname, 'author-metadata-schema.ts'), 'utf8')
    expect(src).not.toMatch(/\b(setTimeout|setInterval|setImmediate|fetch|XMLHttpRequest|WebSocket|require\s*\()/)
    expect(src).not.toMatch(/\bfrom\s+['"]node:(fs|net|http|https|dgram|child_process)/)
    expect(src).not.toMatch(/#[\da-f]{3,8}\b|--[a-z][a-z0-9-]*\s*:/i)
  })
})
