/**
 * common/comfyui-adapter.ts — ComfyUI 引擎适配器的唯一实现（krea2 / minimax 两份历史副本在 合并）。
 * 统一 submit/poll/cancel/health + 产物取回登记；跨域一律经 mock 代理 /api/comfy/proxy/*（零直连 :8188），
 * 不可达返回结构化 comfy_unreachable，不静默回落。进度流委托 common/comfy-progress.ts 那一份。
 */
import { buildConnectionConfig } from '../../src/core-connection-config.ts'
import { toBase64 } from './media-bytes.ts'
import { openComfyProgressStream, type ComfyProgressFrame } from './comfy-progress.ts'

export interface ComfyAssetRef {
  assetId: string
  url: string
  /** 产物来自 ComfyUI 图的哪个节点 id（高清流有多个解码/保存分支时据此挑成品） */
  nodeId?: string
  /** ComfyUI 侧原始引用：图的真相源留在 output 目录，本地登记只是引用副本。 */
  comfyRef?: { filename: string; subfolder: string; type: string }
}

export type ComfyJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'unknown'

export interface ComfyOutcomes {
  [nodeId: string]: { images?: Array<{ filename?: string; subfolder?: string; type?: string }> }
}

export type ComfyResult<T> = { ok: true } & T | { ok: false; error: string; message?: string }

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export interface ComfyuiAdapterOptions {
  /** 代理前缀，缺省 = `${httpBase}/api/comfy/proxy`（禁直连 :8188） */
  baseUrl?: string
  /** 注入 fetch（单测 stub；默认 globalThis.fetch） */
  fetchImpl?: FetchLike
  /** 产物登记注入点；缺省 = POST /api/assets 内建实现 */
  registerAsset?: (bytes: Uint8Array, name: string) => Promise<ComfyAssetRef>
  token?: string
  timeoutMs?: number
}

/** 进度帧形状的唯一表达住 common/comfy-progress.ts；这里保留旧名字给调用面。 */
export type ComfyProgress = ComfyProgressFrame

function unreachable(err: unknown): { ok: false; error: 'comfy_unreachable'; message: string } {
  return { ok: false, error: 'comfy_unreachable', message: String((err as Error)?.message || err) }
}

function normalizeHistoryStatus(entry: Record<string, unknown> | undefined): ComfyJobStatus {
  if (!entry || typeof entry !== 'object') return 'unknown'
  const st = entry.status as { status_str?: string } | undefined
  const s = String(st?.status_str || '')
  if (s === 'error') return 'failed'
  if (s === 'success' || s === 'completed') return 'succeeded'
  if (entry.outputs && Object.keys(entry.outputs as object).length) return 'succeeded'
  return 'running'
}

function normalizeQueueState(queue: Record<string, unknown> | undefined, promptId: string): ComfyJobStatus {
  const buckets = (q: unknown): boolean =>
    Array.isArray(q) && q.some((it) => Array.isArray(it) && String(it[1] ?? '') === promptId)
  if (buckets(queue?.queue_running)) return 'running'
  if (buckets(queue?.queue_pending)) return 'queued'
  return 'unknown'
}

export function createComfyuiAdapter(opts: ComfyuiAdapterOptions = {}) {
  const cfg = buildConnectionConfig()
  const base = String(opts.baseUrl || `${cfg.httpBase.replace(/\/+$/, '')}/api/comfy/proxy`).replace(/\/+$/, '')
  const token = opts.token || cfg.token || ''
  const doFetch: FetchLike = opts.fetchImpl || ((u, i) => globalThis.fetch(u, i))

  /** multipart 上行时 Content-Type 必须留给运行时带 boundary，手工写会让 ComfyUI 解析不出文件。 */
  async function request(path: string, init: RequestInit = {}, skipContentType = false): Promise<Response> {
    const headers: Record<string, string> = {
      ...((init.headers as Record<string, string>) || {}),
    }
    if (token) headers['Authorization'] = `Bearer ${token}`
    if (!skipContentType && !headers['Content-Type'] && init.body !== undefined) headers['Content-Type'] = 'application/json'
    const ctrl = new AbortController()
    const timer = opts.timeoutMs ? setTimeout(() => ctrl.abort(), opts.timeoutMs) : null
    try {
      return await doFetch(`${base}${path}`, { ...init, headers, signal: ctrl.signal })
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  async function jsonOf(res: Response): Promise<Record<string, unknown>> {
    try {
      return (await res.json()) as Record<string, unknown>
    } catch {
      return {}
    }
  }

  async function health(): Promise<boolean> {
    try {
      const res = await request('/system_stats')
      return res.ok
    } catch {
      return false
    }
  }

  async function submit(
    prompt: Record<string, unknown>,
    extra: { clientId?: string } = {},
  ): Promise<ComfyResult<{ promptId: string }>> {
    if (!prompt || typeof prompt !== 'object' || !Object.keys(prompt).length) {
      return { ok: false, error: 'empty_prompt', message: 'prompt 图为空' }
    }
    try {
      const res = await request('/prompt', {
        method: 'POST',
        body: JSON.stringify({ prompt, ...(extra.clientId ? { client_id: extra.clientId } : {}) }),
      })
      if (!res.ok) return { ok: false, error: `comfy_http_${res.status}`, message: (await res.text().catch(() => '')).slice(0, 200) }
      const j = await jsonOf(res)
      const promptId = String(j.prompt_id || '')
      if (!promptId) return { ok: false, error: 'comfy_bad_response', message: '响应缺 prompt_id' }
      return { ok: true, promptId }
    } catch (e) {
      return unreachable(e)
    }
  }

  async function poll(promptId: string): Promise<ComfyResult<{ status: ComfyJobStatus; outputs?: ComfyOutcomes }>> {
    try {
      const res = await request(`/history/${encodeURIComponent(promptId)}`)
      if (!res.ok) return { ok: false, error: `comfy_http_${res.status}`, message: '' }
      const j = await jsonOf(res)
      const entry = j[promptId] as Record<string, unknown> | undefined
      if (entry) {
        return { ok: true, status: normalizeHistoryStatus(entry), outputs: (entry.outputs as ComfyOutcomes) || {} }
      }
      const qres = await request('/queue')
      const qj = qres.ok ? await jsonOf(qres) : {}
      return { ok: true, status: normalizeQueueState(qj, promptId) }
    } catch (e) {
      return unreachable(e)
    }
  }

  async function cancel(promptId: string): Promise<ComfyResult<{ promptId: string }>> {
    try {
      const res = await request('/interrupt', { method: 'POST', body: JSON.stringify({ prompt_id: promptId }) })
      if (!res.ok) return { ok: false, error: `comfy_http_${res.status}`, message: '' }
      return { ok: true, promptId }
    } catch (e) {
      return unreachable(e)
    }
  }

  async function fetchViewBytes(image: { filename?: string; subfolder?: string; type?: string }): Promise<ComfyResult<{ bytes: Uint8Array }>> {
    const name = String(image?.filename || '')
    if (!name) return { ok: false, error: 'comfy_bad_response', message: '产物缺 filename' }
    const qs = new URLSearchParams({ filename: name, subfolder: String(image.subfolder || ''), type: String(image.type || 'output') })
    try {
      const res = await request(`/view?${qs.toString()}`)
      if (!res.ok) return { ok: false, error: `comfy_http_${res.status}`, message: '' }
      return { ok: true, bytes: new Uint8Array(await res.arrayBuffer()) }
    } catch (e) {
      return unreachable(e)
    }
  }

  async function uploadImage(
    bytes: Uint8Array,
    filename: string,
    subfolder = '',
  ): Promise<ComfyResult<{ name: string; subfolder: string }>> {
    const name = String(filename || '').trim()
    if (!name) return { ok: false, error: 'comfy_bad_request', message: '上传文件名不得为空' }
    if (!bytes || !bytes.length) return { ok: false, error: 'comfy_bad_request', message: '上传内容为空' }
    try {
      const form = new FormData()
      form.append('image', new Blob([bytes as unknown as BlobPart], { type: 'application/octet-stream' }), name)
      if (subfolder) form.append('subfolder', subfolder)
      const res = await request('/upload/image', { method: 'POST', body: form as unknown as RequestInit['body'] }, true)
      if (!res.ok) return { ok: false, error: `comfy_http_${res.status}`, message: (await res.text().catch(() => '')).slice(0, 200) }
      const j = await jsonOf(res)
      const got = String(j.name || '')
      if (!got) return { ok: false, error: 'comfy_bad_response', message: '上传响应缺 name' }
      return { ok: true, name: got, subfolder: String(j.subfolder || subfolder || '') }
    } catch (e) {
      return unreachable(e)
    }
  }

  async function fetchArtifacts(outputs: ComfyOutcomes | undefined): Promise<ComfyResult<{ assets: ComfyAssetRef[] }>> {
    const assets: ComfyAssetRef[] = []
    const reg = opts.registerAsset || createDefaultRegisterAsset({ baseUrl: base, fetchImpl: doFetch, token })
    for (const nodeId of Object.keys(outputs || {})) {
      for (const img of outputs?.[nodeId]?.images || []) {
        const got = await fetchViewBytes(img)
        if (!got.ok) return got
        const ref = await reg(got.bytes, String(img.filename))
        assets.push({
          ...ref,
          nodeId,
          comfyRef: {
            filename: String(img.filename || ''),
            subfolder: String(img.subfolder || ''),
            type: String(img.type || 'output'),
          },
        })
      }
    }
    return { ok: true, assets }
  }

  async function waitForCompletion(
    promptId: string,
    track: { intervalMs?: number; timeoutMs?: number; onProgress?: (s: ComfyJobStatus) => void } = {},
  ): Promise<ComfyResult<{ status: ComfyJobStatus; outputs?: ComfyOutcomes }>> {
    const interval = track.intervalMs || 1000
    const deadline = Date.now() + (track.timeoutMs || 300_000)
    for (;;) {
      const p = await poll(promptId)
      if (!p.ok) return p
      track.onProgress?.(p.status)
      if (p.status === 'succeeded' || p.status === 'failed') return p
      if (Date.now() + interval > deadline) return { ok: false, error: 'comfy_timeout', message: `prompt ${promptId} 等待超时` }
      await new Promise((r) => setTimeout(r, interval))
    }
  }

  /** 连续进度流：失败面一律「没有实时进度」，完成判定仍由 /history 轮询负责。 */
  function openProgressStream(opts: {
    clientId: string
    promptId?: string
    onProgress: (p: ComfyProgress) => void
  }): () => void {
    return openComfyProgressStream({
      clientId: opts.clientId,
      ...(opts.promptId ? { promptId: opts.promptId } : {}),
      wsBase: (cfg.wsUrl || '').replace(/\/+$/, ''),
      token: token || '',
      onFrame: opts.onProgress,
    })
  }

  return { base, health, submit, poll, cancel, fetchViewBytes, fetchArtifacts, uploadImage, waitForCompletion, openProgressStream }
}

function createDefaultRegisterAsset(
  deps: { baseUrl: string; fetchImpl: FetchLike; token?: string } = (() => {
    const cfg = buildConnectionConfig()
    return { baseUrl: `${cfg.httpBase.replace(/\/+$/, '')}/api/comfy/proxy`, fetchImpl: (u, i) => globalThis.fetch(u, i), token: cfg.token }
  })(),
): (bytes: Uint8Array, name: string) => Promise<ComfyAssetRef> {
  return async (bytes, name) => {
    const restBase = deps.baseUrl.replace(/\/api\/comfy\/proxy\/?$/, '')
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (deps.token) headers['Authorization'] = `Bearer ${deps.token}`
    const res = await deps.fetchImpl(`${restBase}/api/assets`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name, dataBase64: toBase64(bytes) }),
    })
    if (!res.ok) throw new Error(`资产登记失败 HTTP ${res.status}`)
    const j = (await res.json()) as Record<string, unknown>
    if (!j.ok || !j.assetId) throw new Error('资产登记响应缺 assetId')
    return { assetId: String(j.assetId), url: String(j.url) }
  }
}
