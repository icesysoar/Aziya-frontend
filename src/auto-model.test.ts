// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  AUTO_MODEL_HINT,
  AUTO_MODEL_ID,
  AUTO_PROVIDER_ID,
  autoModelProviderSummary,
  isAutoModelName,
  pickAutoModel,
} from '../node-packages/llm/core/llm-auto-model.ts'
import { modelGroupsFromSummary, type ProviderViewLike } from '../node-packages/llm/core/llm-provider-models.ts'

function provider(over: Record<string, unknown> = {}) {
  return {
    enabled: true,
    is_configured: true,
    config_status: 'ok',
    auth_type: 'api-key',
    has_credentials: true,
    api_key: '',
    display_name: 'P',
    base_url: 'https://example.test/v1',
    models: [{ id: 'm1', name: 'm1' }],
    custom_models: [],
    models_disabled: [],
    ...over,
  }
}

describe('C1 Auto 选模档：summary 合成条目与选型判据', () => {
  it('isAutoModelName 只认 Auto（大小写/空白容错），空串不算', () => {
    expect(isAutoModelName('Auto')).toBe(true)
    expect(isAutoModelName(' auto ')).toBe(true)
    expect(isAutoModelName('AUTO')).toBe(true)
    expect(isAutoModelName('')).toBe(false)
    expect(isAutoModelName('gpt-4o')).toBe(false)
    expect(isAutoModelName('AutoModel')).toBe(false)
  })

  it('summary 条目可被既有 provider 消费链看到：flatten 形状字段齐全、含 Auto 与提示', () => {
    const entry = autoModelProviderSummary() as Record<string, any>
    expect(entry.enabled).toBe(true)
    expect(entry.is_configured).toBe(true)
    expect(entry.has_credentials).toBe(true)
    expect(entry.auth_type).toBe('optional')
    expect(entry.models[0]).toMatchObject({ id: AUTO_MODEL_ID, name: AUTO_MODEL_ID, hint: AUTO_MODEL_HINT })
    const groups = modelGroupsFromSummary({ [AUTO_PROVIDER_ID]: entry as ProviderViewLike })
    expect(groups).toHaveLength(1)
    expect(groups[0].providerId).toBe(AUTO_PROVIDER_ID)
    expect(groups[0].models.map((m) => m.id)).toContain(AUTO_MODEL_ID)
  })

  it('优先角色 chat 指定的可用模型', () => {
    const providers = {
      custom: provider({ display_name: '自定义', models: [{ id: 'chat-x' }, { id: 'other' }] }),
    }
    const pick = pickAutoModel(providers, { roleModel: 'chat-x' })
    expect(pick?.model).toBe('chat-x')
    expect(pick?.provider).toBe('custom')
    expect(pick?.via).toBe('role')
  })

  it('角色模型不可用时回落到 DSH 默认模型（其提供方可用）', () => {
    const providers = {
      deepseek: provider({ display_name: 'DeepSeek', models: [{ id: 'deepseek-flash' }] }),
      other: provider({ display_name: 'Other', models: [{ id: 'm1' }] }),
    }
    const pick = pickAutoModel(providers, {
      roleModel: 'missing-model',
      dshDefault: { provider: 'deepseek', model: 'deepseek-flash' },
    })
    expect(pick?.model).toBe('deepseek-flash')
    expect(pick?.provider).toBe('deepseek')
    expect(pick?.via).toBe('dsh')
  })

  it('已配置凭据的在线提供方优先于内置 llama.cpp 代理', () => {
    const providers = {
      llamacpp: provider({
        display_name: '内置引擎', has_credentials: false, auth_type: 'optional', api_key: '',
        base_url: 'http://127.0.0.1:8787/api/llama/p/8190/v1', models: [{ id: 'local-4b.gguf' }],
      }),
      online: provider({ display_name: '在线', has_credentials: true, models: [{ id: 'cloud-chat' }] }),
    }
    const pick = pickAutoModel(providers)
    expect(pick?.provider).toBe('online')
    expect(pick?.model).toBe('cloud-chat')
    expect(pick?.via).toBe('available')
  })

  it('跳过停用/缺凭据/仅嵌入模型，选首个可用提供方的对话模型', () => {
    const providers = {
      disabled: provider({ enabled: false, models: [{ id: 'off-model' }] }),
      nokey: provider({ has_credentials: false, api_key: '', auth_type: 'api-key', models: [{ id: 'no-key' }] }),
      embed: provider({ display_name: 'Embed', models: [{ id: 'nomic-embed-text' }] }),
      good: provider({ display_name: 'Good', models: [{ id: 'gpt-chat' }] }),
    }
    const pick = pickAutoModel(providers)
    expect(pick?.model).toBe('gpt-chat')
    expect(pick?.provider).toBe('good')
    expect(pick?.via).toBe('available')
  })

  it('没有可用模型时返回 null（不兜假默认）', () => {
    expect(pickAutoModel({})).toBeNull()
    expect(pickAutoModel({ nokey: provider({ has_credentials: false, api_key: '' }) })).toBeNull()
  })

  it('路由接线守卫：summary 置顶合成条目、stream/llm 接受 Auto 并回报实际模型', () => {
    const root = process.cwd()
    const settings = readFileSync(resolve(root, 'node-packages/routes/core/routes-settings.ts'), 'utf8')
    expect(settings).toMatch(/AUTO_PROVIDER_ID.*autoModelProviderSummary|autoModelProviderSummary.*AUTO_PROVIDER_ID/)
    expect(settings).toMatch(/\[AUTO_PROVIDER_ID\]:\s*autoModelProviderSummary\(\)/)
    const llm = readFileSync(resolve(root, 'node-packages/routes/core/routes-llm.ts'), 'utf8')
    expect(llm).toMatch(/isAutoModelName/)
    expect(llm).toMatch(/X-Aziya-Model/)
    expect(llm).toMatch(/requested_model:\s*rawRequestedModel|requested_model:\s*autoRequested/)
    const server = readFileSync(resolve(root, 'src/sys-server.ts'), 'utf8')
    expect(server).toMatch(/resolveAutoModel:\s*resolveAutoModelForRequest/)
    expect(server).toMatch(/pickAutoModel\(/)
  })
})
