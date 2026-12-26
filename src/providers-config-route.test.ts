import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { handleProvidersWiringRoutes } from '../node-packages/routes/core/routes-settings.ts'

/* 回归：设置 → 模型 保存提供方配置走 PUT /api/config；纯壳整理后该路由丢失 ⇒ 每次保存都 404，
   盘上 providers.json 永不更新。这里钉住行为（保存/保留密钥/占位守卫/删除与 _deleted/缓存失效）
   与挂载点（依赖必须从 sys-server 注入，不能只留注释）。 */

function invoke(opts: {
  method?: string
  path?: string
  json?: unknown
  store: Record<string, any>
  deleted?: Set<string>
}) {
  const hooks = { persisted: 0, invalidations: [] as string[], cleared: 0 }
  let revision = 1
  let status = 0
  let body: any
  const ctx = {
    method: opts.method || 'PUT',
    path: opts.path || '/api/config',
    json: opts.json,
    res: {},
    send: (_res: unknown, code: number, obj: unknown) => { status = code; body = obj },
    providersStore: opts.store,
    providersRevision: revision,
    discoverProviderModels: async () => ({ models: [], error: null }),
    buildProviderSummary: (p: any) => ({ ...p, api_key: p.api_key ? '********' : '', has_credentials: !!p.api_key }),
    providerTemplates: () => [],
    defaultModel: { roles: {} },
    persistDefaultModel: () => {},
    persistProviders: () => { hooks.persisted += 1; revision += 1 },
    deletedProviderIds: opts.deleted || new Set<string>(),
    invalidateDiscovery: (id: string) => { hooks.invalidations.push(id) },
    clearContextLimitCache: () => { hooks.cleared += 1 },
    getProvidersRevision: () => revision,
  }
  const hit = handleProvidersWiringRoutes(ctx)
  return { hit, status, body, hooks, store: opts.store, revision }
}

describe('PUT /api/config：提供方配置保存', () => {
  it('保存新提供方：字段写回 store、归一 base_url、保留 context/maxOutput、撤销 _deleted 并落盘/清缓存', () => {
    const store: Record<string, any> = {}
    const deleted = new Set(['custom-1'])
    const r = invoke({
      store,
      deleted,
      json: {
        providers: {
          'custom-1': {
            display_name: ' 本地新服务 ',
            base_url: 'https://example.com/v1/chat/completions/',
            api: 'openai-chat',
            api_key: 'sk-secret',
            auth_type: 'api-key',
            headers: { 'X-Test': '1' },
            models: [{ id: 'm1', name: 'M1', context: '128000', maxOutput: 4096 }],
            custom_models: [{ id: 'm2', name: 'M2', context: '32000' }],
            models_disabled: ['hidden', '', 7],
            custom: true,
            scope: 'local',
            enabled: true,
          },
        },
      },
    })
    expect(r.hit).toBe(true)
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(true)
    expect(r.body.revision).toBe(2)
    expect(r.hooks).toMatchObject({ persisted: 1, cleared: 1, invalidations: ['custom-1'] })
    expect(deleted.has('custom-1')).toBe(false)
    expect(store['custom-1']).toMatchObject({
      id: 'custom-1',
      display_name: '本地新服务',
      base_url: 'https://example.com/v1',
      api: 'openai-chat',
      api_key: 'sk-secret',
      custom: true,
      scope: 'local',
      enabled: true,
      headers: { 'X-Test': '1' },
      models_disabled: ['hidden'],
    })
    expect(store['custom-1'].models[0]).toMatchObject({ id: 'm1', name: 'M1', context: '128000', maxOutput: 4096 })
    expect(store['custom-1'].custom_models[0]).toMatchObject({ id: 'm2', context: '32000' })
  })

  it('GET /api/config 只回摘要：api_key 为占位，不吐明文密钥', () => {
    const store: Record<string, any> = {
      p1: { id: 'p1', display_name: 'P1', base_url: 'https://x/v1', api_key: 'real-key', models: [], enabled: true },
    }
    const r = invoke({ method: 'GET', path: '/api/config', store })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(true)
    expect(r.body.providers.p1.api_key).toBe('********')
    expect(JSON.stringify(r.body)).not.toContain('real-key')
    expect(r.hooks.persisted).toBe(0)
  })

  it('更新省略 api_key 时保留原密钥；收到占位串（********）时不覆盖并回 warnings', () => {
    const store: Record<string, any> = {
      existing: {
        id: 'existing', display_name: 'Old', base_url: 'https://old.example/v1', api: 'openai-chat',
        api_key: 'real-key', headers: {}, models: [], custom_models: [], models_disabled: [],
        type: 'api-key', auth_type: 'api-key', supports_oauth: false, can_delete: true, custom: true,
        scope: 'online', enabled: true,
      },
    }
    const r1 = invoke({ store, json: { providers: { existing: { display_name: 'NewName', enabled: false, models_disabled: ['m'] } } } })
    expect(r1.status).toBe(200)
    expect(r1.body.warnings).toBeUndefined()
    expect(store.existing.api_key).toBe('real-key')
    expect(store.existing.display_name).toBe('NewName')
    expect(store.existing.enabled).toBe(false)
    expect(store.existing.models_disabled).toEqual(['m'])

    const r2 = invoke({ store, json: { providers: { existing: { display_name: 'Masked', api_key: '********' } } } })
    expect(r2.status).toBe(200)
    expect(store.existing.api_key).toBe('real-key')
    expect(store.existing.display_name).toBe('Masked')
    expect(r2.body.warnings.length).toBe(1)
    expect(r2.body.warnings[0]).toContain('********')
  })

  it('null 表示删除：移出 store、记入 _deleted、作废发现缓存并落盘', () => {
    const store: Record<string, any> = {
      gone: { id: 'gone', display_name: 'Gone', base_url: '', api: 'openai-chat', api_key: '', headers: {}, models: [] },
    }
    const deleted = new Set<string>()
    const r = invoke({ store, deleted, json: { providers: { gone: null } } })
    expect(r.status).toBe(200)
    expect(store.gone).toBeUndefined()
    expect(deleted.has('gone')).toBe(true)
    expect(r.hooks.invalidations).toEqual(['gone'])
    expect(r.hooks.persisted).toBe(1)
    expect(r.hooks.cleared).toBe(1)
  })

  it('非法 body / 非法 id / 空 display_name 整批 400，不产生半截写入', () => {
    const store: Record<string, any> = {}
    const r1 = invoke({ store, json: { providers: [] } })
    expect(r1.hit).toBe(true)
    expect(r1.status).toBe(400)
    expect(r1.hooks.persisted).toBe(0)

    const proto = JSON.parse('{"providers":{"__proto__":{"display_name":"x"},"ok":{"display_name":"OK"}}}')
    const r2 = invoke({ store, json: proto })
    expect(r2.status).toBe(400)
    expect(store.ok).toBeUndefined()
    expect(r2.hooks.persisted).toBe(0)

    const r3 = invoke({ store, json: { providers: { a: { display_name: 'A' }, b: { display_name: '   ' } } } })
    expect(r3.status).toBe(400)
    expect(store.a).toBeUndefined()
    expect(r3.hooks.persisted).toBe(0)
  })

  it('并发写防护：带 expectedRevision 且过期时 409', () => {
    const store: Record<string, any> = {}
    const r = invoke({ store, json: { expectedRevision: 99, providers: { a: { display_name: 'A' } } } })
    expect(r.status).toBe(409)
    expect(store.a).toBeUndefined()
    expect(r.body.revision).toBe(1)
  })
})

describe('路由挂载守卫（防再次只留注释/丢挂载）', () => {
  const repo = process.cwd()
  const server = fs.readFileSync(path.join(repo, 'src', 'sys-server.ts'), 'utf8')
  const routes = fs.readFileSync(path.join(repo, 'node-packages', 'routes', 'core', 'routes-settings.ts'), 'utf8')

  it('routes-settings 提供 PUT /api/config，并使用唯一占位判据', () => {
    expect(routes).toContain("method === 'PUT' && path === '/api/config'")
    expect(routes).toContain('isApiKeyMask(patch.api_key)')
  })

  it('sys-server 挂载 handleProvidersWiringRoutes 且注入持久化/删除态/缓存失效依赖', () => {
    expect(server).toMatch(/import\s*\{[^}]*\bclearContextLimitCache\b[^}]*\}\s*from\s*['"][^'"]*llm-runtime/)
    const mount = server.match(/handleProvidersWiringRoutes\(\{[\s\S]*?\}\)\)\s*return/) || []
    expect(mount.length, 'handleProvidersWiringRoutes 必须在请求分发链上被调用').toBeGreaterThan(0)
    const call = mount[0] || ''
    expect(call).toContain('persistProviders')
    expect(call).toContain('deletedProviderIds')
    expect(call).toContain('invalidateDiscovery')
    expect(call).toContain('clearContextLimitCache')
    expect(call).toContain('getProvidersRevision')
  })
})
