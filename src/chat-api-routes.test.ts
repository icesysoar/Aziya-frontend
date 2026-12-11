import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../node-packages/task/core/task-run-surface.ts', () => ({
  runWorkflow: vi.fn(),
  runNode: vi.fn(),
}))

type Reply = { code: number; body: any }
let root = ''
let dataRoot = ''
let privateRoot = ''
let previousData = ''
let previousPrivate = ''
let skills: any
let experience: any
let verify: any
let agent: any
let voice: any
let env: any
let runtimeData: any
let evolution: any

function capture() {
  let resolve!: (reply: Reply) => void
  const done = new Promise<Reply>((r) => { resolve = r })
  return {
    done,
    send: (_res: unknown, code: number, body: unknown) => resolve({ code, body }),
  }
}

async function invoke(handler: (ctx: any) => boolean | Promise<boolean>, ctx: Record<string, unknown>): Promise<Reply> {
  const reply = capture()
  const handled = await handler({ ...ctx, res: {}, send: reply.send })
  expect(handled).toBe(true)
  return reply.done
}

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-chat-api-'))
  dataRoot = path.join(root, 'data')
  privateRoot = path.join(root, 'private')
  fs.mkdirSync(dataRoot, { recursive: true })
  fs.mkdirSync(privateRoot, { recursive: true })
  previousData = process.env.AZIYA_DATA_ROOT || ''
  previousPrivate = process.env.AZIYA_PRIVATE_ROOT || ''
  process.env.AZIYA_DATA_ROOT = dataRoot
  process.env.AZIYA_PRIVATE_ROOT = privateRoot
  vi.resetModules()
  runtimeData = await import('./core-runtime-data.ts')
  expect(runtimeData.DATA_ROOT).toBe(dataRoot)
  expect(runtimeData.PRIVATE_ROOT).toBe(privateRoot)
  const roots = await import('../node-packages/agent/core/agent-state-root.ts')
  roots.setAgentRoots({ privateRoot, dataRoot })
  skills = await import('../node-packages/routes/core/routes-skills.ts')
  experience = await import('../node-packages/routes/core/routes-experience.ts')
  verify = await import('../node-packages/routes/core/routes-verify.ts')
  agent = await import('../node-packages/routes/core/routes-agent-state.ts')
  voice = await import('../node-packages/routes/core/routes-voice.ts')
  env = await import('../node-packages/routes/core/routes-env.ts')
  const evolutionModule = await import('../node-packages/experience/core/experience-evolution-state.ts')
  evolution = evolutionModule.createEvolutionRunner()
  evolution.configure({ enabled: false })
})

afterAll(() => {
  evolution?.dispose?.()
  if (previousData) process.env.AZIYA_DATA_ROOT = previousData
  else delete process.env.AZIYA_DATA_ROOT
  if (previousPrivate) process.env.AZIYA_PRIVATE_ROOT = previousPrivate
  else delete process.env.AZIYA_PRIVATE_ROOT
  fs.rmSync(root, { recursive: true, force: true })
})

describe('聊天页技能与基因 API', () => {
  it('full=1 返回壳内技能状态，基因写入与 hit 均落临时私有根', async () => {
    const skillState = { enabled: { demo: true }, removed: [], groups: {} }
    const records = [{ name: 'demo', description: '测试技能', template: '正文', dir: 'demo' }]
    const base = {
      q: new URLSearchParams('full=1'), json: {}, skillState, skillRecords: () => records,
      addSkillRecord: (record: unknown) => records.push(record as never), GLOBAL_SKILL_ROOT: runtimeData.GLOBAL_SKILL_ROOT,
      skillViews: () => records, persistSkillState: vi.fn(), removeSkillRecord: vi.fn(),
    }
    const listed = await invoke(skills.handleSkillRoutes, { ...base, method: 'GET', path: '/api/skills' })
    expect(listed.code).toBe(200)
    expect(listed.body).toMatchObject({ ok: true, enabled: { demo: true }, groups: {} })
    expect(listed.body.skills).toHaveLength(1)

    const gene = { id: 'gene-chat-api', summary: '临时验证', strategy: '只写临时根', signals_match: ['test'] }
    const appended = await invoke(skills.handleSkillRoutes, { ...base, method: 'POST', path: '/api/genes', json: { gene } })
    expect(appended.body.ok).toBe(true)
    expect(appended.body.appended).toEqual([gene.id])
    const hit = await invoke(skills.handleSkillRoutes, { ...base, method: 'POST', path: '/api/genes/hit', json: { geneId: gene.id, note: '定向测试' } })
    expect(hit.body.gene.hits).toBe(1)
    expect(hit.body.gene.evidence[0]).toContain('定向测试')
    const file = runtimeData.GLOBAL_GENES_FILE
    expect(file.startsWith(privateRoot + path.sep)).toBe(true)
    expect(fs.readFileSync(file, 'utf8')).toContain('gene-chat-api')
  })
})

describe('聊天页经验与自进化 API', () => {
  it('经验入账、提炼、采纳、计量、胶囊与事件共用临时 store', async () => {
    const base = { q: new URLSearchParams(), json: {}, evolution }
    const recorded = await invoke(experience.handleExperienceRoutes, {
      ...base, method: 'POST', path: '/api/experience',
      json: { origin: 'session', domain: 'chat-api', summary: '模型失败', verdict: 'failed', failureKind: 'model_error' },
    })
    expect(recorded.body.ok).toBe(true)
    const repeated = await invoke(experience.handleExperienceRoutes, {
      ...base, method: 'POST', path: '/api/experience',
      json: { origin: 'session', domain: 'chat-api', summary: '模型再次失败', verdict: 'failed', failureKind: 'model_error' },
    })
    expect(repeated.body.ok).toBe(true)
    const consolidated = await invoke(experience.handleExperienceRoutes, { ...base, method: 'POST', path: '/api/experience/consolidate' })
    expect(consolidated.body.ok).toBe(true)
    expect(consolidated.body.produced).toBe(1)
    const candidate = await invoke(experience.handleExperienceRoutes, { ...base, method: 'GET', path: '/api/experience/candidates' })
    const id = candidate.body.candidates[0].id
    const adopted = await invoke(experience.handleExperienceRoutes, { ...base, method: 'POST', path: '/api/genes/candidates/adopt', json: { id } })
    expect(adopted.body.ok).toBe(true)
    expect(adopted.body.capsule.id).toBeTruthy()
    const sample = await invoke(experience.handleExperienceRoutes, {
      ...base, method: 'POST', path: '/api/gene-stats', json: { samples: [{ domain: 'chat-api', geneId: id, goal: 1, tokens: 20 }] },
    })
    expect(sample.body).toMatchObject({ ok: true, appended: 1 })
    const stats = await invoke(experience.handleExperienceRoutes, { ...base, method: 'GET', path: '/api/gene-stats' })
    expect(stats.body.samples).toBe(1)
    const capsules = await invoke(experience.handleExperienceRoutes, { ...base, method: 'GET', path: '/api/capsules' })
    const capsuleId = capsules.body.capsules[0].id
    const routed = await invoke(experience.handleExperienceRoutes, {
      ...base, method: 'POST', path: '/api/capsules/routed', json: { ids: [capsuleId], domain: 'session' },
    })
    expect(routed.body).toMatchObject({ ok: true, appended: 1 })
    const state = await invoke(experience.handleExperienceRoutes, { ...base, method: 'GET', path: '/api/evolution/state' })
    expect(state.body.ok).toBe(true)
    expect(state.body.state.counters.adopted).toBe(1)
    const events = await invoke(experience.handleExperienceRoutes, { ...base, method: 'GET', path: '/api/evolution/events' })
    expect(events.body.byType.adopt).toBe(1)
    expect(events.body.byType.routed).toBe(1)
    for (const file of [runtimeData.EXPERIENCE_BANK_FILE, runtimeData.GENE_CANDIDATES_FILE, runtimeData.GENE_STATS_FILE, runtimeData.CAPSULES_FILE, runtimeData.EVOLUTION_EVENTS_FILE]) {
      expect(file.startsWith(privateRoot + path.sep)).toBe(true)
      expect(fs.existsSync(file)).toBe(true)
    }
  })
})

describe('聊天页验证 API', () => {
  it('用例 CRUD、运行列表、门禁、建议与审计可使用', async () => {
    const base = { q: new URLSearchParams(), json: {} }
    const created = await invoke(verify.handleVerifyRoutes, {
      ...base, method: 'POST', path: '/api/verify/cases', json: { name: '临时用例', task: '至少 1 个节点有结果', assertions: [] },
    })
    expect(created.code).toBe(200)
    const id = created.body.id
    const listed = await invoke(verify.handleVerifyRoutes, { ...base, method: 'GET', path: '/api/verify/cases' })
    expect(listed.body.cases.some((x: any) => x.id === id)).toBe(true)
    const updated = await invoke(verify.handleVerifyRoutes, { ...base, method: 'PUT', path: `/api/verify/cases/${id}`, json: { description: '已更新' } })
    expect(updated.body.description).toBe('已更新')
    const runs = await invoke(verify.handleVerifyRoutes, { ...base, method: 'GET', path: `/api/verify/cases/${id}/runs` })
    expect(runs.body.runs).toEqual([])
    const gates = await invoke(verify.handleVerifyRoutes, { ...base, method: 'GET', path: '/api/verify/gates' })
    expect(gates.body.unmeasured).toContain('cost')
    const suggestion = await invoke(verify.handleVerifyRoutes, { ...base, method: 'POST', path: '/api/verify/suggest', json: { task: '至少 2 个节点有结果' } })
    expect(suggestion.body.assertions.length).toBeGreaterThan(0)
    const audit = await invoke(verify.handleVerifyRoutes, { ...base, method: 'POST', path: '/api/verify/audit', json: { entries: [] } })
    expect(audit.body.ok).toBe(true)
    const removed = await invoke(verify.handleVerifyRoutes, { ...base, method: 'DELETE', path: `/api/verify/cases/${id}` })
    expect(removed.body.ok).toBe(true)
    const missing = await invoke(verify.handleVerifyRoutes, { ...base, method: 'GET', path: `/api/verify/runs/${id}` })
    expect(missing.code).toBe(404)
  })
})

describe('聊天页目标、计划与工作区 API', () => {
  it('显式确认后写目标计划，工作区读取受会话 cwd 围栏约束', async () => {
    const workspace = path.join(root, 'workspace')
    fs.mkdirSync(path.join(workspace, 'src'), { recursive: true })
    fs.writeFileSync(path.join(workspace, 'src', 'a.ts'), 'export const a = 1\n')
    fs.writeFileSync(path.join(root, 'outside.txt'), 'outside')
    const sessions = await import('../node-packages/session/core/session-sessions-store.ts')
    sessions.saveSessionDoc(runtimeData.SESSIONS_ROOT, { id: 'chat-api-session', cwd: workspace, messages: [], createdAt: 1, updatedAt: 1 })
    const base = { q: new URLSearchParams(), json: {}, SESSIONS_ROOT: runtimeData.SESSIONS_ROOT }
    const empty = await invoke(agent.handleAgentStateRoutes, { ...base, method: 'GET', path: '/api/agent/goal', q: new URLSearchParams('sessionId=chat-api-session') })
    expect(empty.body.goal).toBeNull()
    const denied = await invoke(agent.handleAgentStateRoutes, {
      ...base, method: 'POST', path: '/api/agent/goal/set', json: { sessionId: 'chat-api-session', objective: '临时目标' },
    })
    expect(denied.code).toBe(400)
    const set = await invoke(agent.handleAgentStateRoutes, {
      ...base, method: 'POST', path: '/api/agent/goal/set', json: { sessionId: 'chat-api-session', objective: '临时目标', maxTurns: 5, confirm: true },
    })
    expect(set.body.goal.objective).toBe('临时目标')
    const edit = await invoke(agent.handleAgentStateRoutes, {
      ...base, method: 'POST', path: '/api/agent/goal/set', json: { sessionId: 'chat-api-session', objective: '临时目标已编辑', edit: true, confirm: true },
    })
    expect(edit.body.goal.objective).toBe('临时目标已编辑')
    const plan = await invoke(agent.handleAgentStateRoutes, {
      ...base, method: 'POST', path: '/api/agent/plan/set', json: { sessionId: 'chat-api-session', active: true, confirm: true },
    })
    expect(plan.body.planModeSource).toBe('user')
    const planRead = await invoke(agent.handleAgentStateRoutes, { ...base, method: 'GET', path: '/api/agent/plan', q: new URLSearchParams('sessionId=chat-api-session') })
    expect(planRead.body.active).toBe(true)
    const files = await invoke(agent.handleAgentStateRoutes, {
      ...base, method: 'GET', path: '/api/agent/workspace-files', q: new URLSearchParams('sessionId=chat-api-session&path=src'),
    })
    expect(files.body.entries[0].name).toBe('a.ts')
    const content = await invoke(agent.handleAgentStateRoutes, {
      ...base, method: 'GET', path: '/api/agent/workspace-file', q: new URLSearchParams('sessionId=chat-api-session&path=src/a.ts'),
    })
    expect(content.body.content).toContain('export const a')
    const escaped = await invoke(agent.handleAgentStateRoutes, {
      ...base, method: 'GET', path: '/api/agent/workspace-file', q: new URLSearchParams('sessionId=chat-api-session&path=../outside.txt'),
    })
    expect(escaped.code).toBe(403)
    // 只读 Git 两路由复用同一会话 cwd 围栏：越界 403；未绑定 cwd 报明确错误；非 Git 仓库报 not_a_repo 不回退
    const gitEscaped = await invoke(agent.handleAgentStateRoutes, {
      ...base, method: 'GET', path: '/api/agent/git-status', q: new URLSearchParams('sessionId=chat-api-session&path=../outside.txt'),
    })
    expect(gitEscaped.code).toBe(403)
    sessions.saveSessionDoc(runtimeData.SESSIONS_ROOT, { id: 'no-cwd-session', messages: [], createdAt: 1, updatedAt: 1 })
    const gitNoCwd = await invoke(agent.handleAgentStateRoutes, {
      ...base, method: 'GET', path: '/api/agent/git-log', q: new URLSearchParams('sessionId=no-cwd-session'),
    })
    expect(gitNoCwd.code).toBe(400)
    expect(gitNoCwd.body.error).toBe('no_cwd')
    const gitNotRepo = await invoke(agent.handleAgentStateRoutes, {
      ...base, method: 'GET', path: '/api/agent/git-status', q: new URLSearchParams('sessionId=chat-api-session'),
    })
    expect(gitNotRepo.code).toBe(400)
    expect(gitNotRepo.body.error).toBe('not_a_repo')
    const gitLogNotRepo = await invoke(agent.handleAgentStateRoutes, {
      ...base, method: 'GET', path: '/api/agent/git-log', q: new URLSearchParams('sessionId=chat-api-session&limit=5'),
    })
    expect(gitLogNotRepo.body.error).toBe('not_a_repo')
  })
})

describe('聊天页语音与环境 API', () => {
  it('API 转写走真实 provider 协议，本地缺失明确报 501', async () => {
    const providers = { asr: { display_name: 'ASR', base_url: 'https://asr.invalid/v1', api_key: 'secret', models: ['whisper-1'] } }
    const capability = await invoke(voice.handleVoiceRoutes, { method: 'GET', path: '/api/voice/capability', json: {}, providers })
    expect(capability.body).toMatchObject({ ok: true, ready: true, mode: 'api' })
    expect(capability.body.providers[0].models).toEqual(['whisper-1'])
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ text: '临时转写' }), { status: 200 }))
    const transcript = await invoke(voice.handleVoiceRoutes, {
      method: 'POST', path: '/api/voice/transcribe', json: { audioBase64: Buffer.from('audio').toString('base64') }, providers, fetch: fetchMock,
    })
    expect(transcript.body).toMatchObject({ ok: true, text: '临时转写', model: 'whisper-1' })
    expect(fetchMock.mock.calls[0][0]).toBe('https://asr.invalid/v1/audio/transcriptions')
    const local = await invoke(voice.handleVoiceRoutes, {
      method: 'POST', path: '/api/voice/transcribe', json: { audioBase64: Buffer.from('audio').toString('base64'), provider: 'sensevoice-local' }, providers,
    })
    expect(local.code).toBe(501)
    const tts = await invoke(voice.handleVoiceRoutes, { method: 'GET', path: '/api/tts/state', json: {}, providers })
    expect(tts.body.engine).toBe('none')
  })

  it('上下文窗口读取注入的同一判据且不猜默认值', async () => {
    const contextLimitOf = vi.fn(async () => 262144)
    const contextLimitForCrop = vi.fn(async () => 0)
    const display = await invoke(env.handleEnvRoutes, {
      method: 'GET', path: '/api/env/context-limit', q: new URLSearchParams('model=gguf'), contextLimitOf, contextLimitForCrop,
    })
    expect(display.body).toEqual({ ok: true, limit: 262144 })
    const crop = await invoke(env.handleEnvRoutes, {
      method: 'GET', path: '/api/env/context-limit', q: new URLSearchParams('model=gguf&for=crop'), contextLimitOf, contextLimitForCrop,
    })
    expect(crop.body).toEqual({ ok: true, limit: 0 })
  })
})
