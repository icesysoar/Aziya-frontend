// @vitest-environment node
/* lark-bridge.test.ts —— P1-11 飞书桥（主进程凭据/token + 包侧 ctx.integrations.lark）
 * 覆盖：未配置如实未授权；配置后 authorize 取 token、listDocs/fetchDoc 真调官方形状并映射；网络失败如实抛错。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  __resetLarkCacheForTest,
  larkAuthorize,
  larkFetchDoc,
  larkListContacts,
  larkListDocs,
  larkStatus,
  readLarkConfig,
} from './sys-lark-bridge.ts'

const ENV_KEYS = ['LARK_APP_ID', 'LARK_APP_SECRET', 'LARK_USER_ACCESS_TOKEN', 'LARK_REFRESH_TOKEN', 'LARK_FOLDER_TOKEN', 'AZIYA_PRIVATE_ROOT']
function clearLarkEnv(): void { for (const k of ENV_KEYS) delete process.env[k] }

afterEach(() => {
  clearLarkEnv()
  __resetLarkCacheForTest()
  vi.unstubAllGlobals()
})

describe('P1-11 飞书桥主进程模块', () => {
  it('未配置凭据：status 如实 configured:false + reason；authorize false；查询抛明确原因', async () => {
    clearLarkEnv()
    process.env.AZIYA_PRIVATE_ROOT = 'Z:/__no_such_aziya_root__'
    expect(readLarkConfig().source).toBe('')
    const st = await larkStatus()
    expect(st.configured).toBe(false)
    expect(st.docsAuthorized).toBe(false)
    expect(st.contactsAuthorized).toBe(false)
    expect(st.reason).toContain('未配置飞书应用凭据')
    const auth = await larkAuthorize('docs')
    expect(auth.ok).toBe(false)
    expect(auth.reason).toContain('未配置飞书应用凭据')
    await expect(larkListDocs()).rejects.toThrow('未配置飞书应用凭据')
    await expect(larkListContacts({ query: '张' })).rejects.toThrow('未配置飞书应用凭据')
    await expect(larkFetchDoc('doccn1')).rejects.toThrow('未配置飞书应用凭据')
  })

  it('配置应用凭据后：authorize 取 tenant token，listDocs/fetchDoc 调官方路径并映射结果', async () => {
    clearLarkEnv()
    delete process.env.AZIYA_PRIVATE_ROOT
    process.env.LARK_APP_ID = 'cli_test'
    process.env.LARK_APP_SECRET = 'sec_test'
    process.env.LARK_FOLDER_TOKEN = 'fld_1'
    const calls: string[] = []
    const mockFetch = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method || 'GET'} ${url}`)
      if (url.includes('/auth/v3/tenant_access_token/internal')) {
        return { ok: true, status: 200, json: async () => ({ code: 0, tenant_access_token: 't-abc', expire: 7200 }) }
      }
      if (url.includes('/drive/v1/files')) {
        return { ok: true, status: 200, json: async () => ({ code: 0, data: { files: [
          { token: 'doc1', name: 'Trae 需求 PRD', url: 'https://x.feishu.cn/docx/doc1' },
          { token: 'doc2', name: '发布清单', url: '' },
        ] } }) }
      }
      if (url.includes('/docx/v1/documents/doc1/raw_content')) {
        return { ok: true, status: 200, json: async () => ({ code: 0, data: { title: 'Trae 需求 PRD', content: '正文内容' } }) }
      }
      if (url.includes('/search/v1/user')) {
        return { ok: true, status: 200, json: async () => ({ code: 0, data: { users: [{ open_id: 'ou_1', name: '张三', department_ids: ['d1'] }] } }) }
      }
      return { ok: false, status: 404, json: async () => ({ code: 404, msg: 'not found' }) }
    })
    vi.stubGlobal('fetch', mockFetch)

    const auth = await larkAuthorize('docs')
    expect(auth).toEqual({ ok: true })
    const st = await larkStatus()
    expect(st.configured).toBe(true)
    expect(st.docsAuthorized).toBe(true)

    const docs = await larkListDocs({ query: 'trae', limit: 5 })
    expect(docs).toEqual([{ id: 'doc1', title: 'Trae 需求 PRD', url: 'https://x.feishu.cn/docx/doc1', token: 'doc1' }])
    expect(calls.some((c) => c.startsWith('GET ') && c.includes('/drive/v1/files') && c.includes('folder_token=fld_1'))).toBe(true)

    const contacts = await larkListContacts({ query: '张', limit: 3 })
    expect(contacts).toEqual([{ id: 'ou_1', name: '张三', dept: 'd1' }])

    const doc = await larkFetchDoc('doc1')
    expect(doc).toEqual({ id: 'doc1', title: 'Trae 需求 PRD', content: '正文内容' })
  })

  it('飞书 API 返回业务错误码时如实抛错（不吞成空列表）', async () => {
    clearLarkEnv()
    process.env.LARK_USER_ACCESS_TOKEN = 'u-token'
    process.env.LARK_TOKEN_EXPIRES_AT = String(Date.now() + 3600_000)
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ code: 99991663, msg: 'token invalid' }) })))
    await expect(larkListDocs()).rejects.toThrow('飞书接口失败：token invalid')
    delete process.env.LARK_USER_ACCESS_TOKEN
    delete process.env.LARK_TOKEN_EXPIRES_AT
  })
})
