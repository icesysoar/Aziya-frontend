import type { ConnectionConfig } from '../../../src/core-types.ts'
import { restWriteGuard } from './net-rest-write-guard.ts'
export interface RestOpts extends Omit<RequestInit, 'body'> {
  body?: unknown
  /**
   * ：body **原样发送**（Blob / ArrayBuffer / 字符串），但响应仍按 Content-Type 解析。
   * 与 `raw` 的区别：`raw` 是「请求体与响应都用原文」（供 text 接口），二者混用会让
   * 头像上传（二进制上行 + JSON 下行）无路可走。默认 Content-Type 也不注入，由调用方给。
   */
  rawBody?: boolean
  timeout?: number
  raw?: boolean // 返回原始 text 而非解析 json
}

/** 后端 REST 写操作的通用返回格式（ok/错误类）。索引签名用 unknown 杜绝 any，同时保留调用方兼容。 */
export interface ApiResult {
  ok?: boolean
  message?: string
  error?: string
  [k: string]: unknown
}

/**
 * 非 2xx 时抛的那一类。刻意把**状态码与响应体**一起交回调用方：
 * 后端在错误体里说的才是人话（`message` 说清为什么拒、`error` 给分流用的类名，
 * 冲突那一种还带着盘上那份原文）。只留一行 `HTTP 409 … — {\"ok\":false…` 的话，
 * 界面就只能把一串 JSON 截断给人看，而「保存被挡下了，因为…」这件事必须说得出（§1.6）。
 */
export interface RestFailure extends Error {
  status: number
  /** 响应体解析出来的对象；不是 JSON 或解析不出 ⇒ null（交回原文在 bodyText 里） */
  body: unknown
  bodyText: string
}

function restFailure(status: number, statusText: string, path: string, bodyText: string): RestFailure {
  const e = new Error(`HTTP ${status} ${statusText} @ ${path}${bodyText ? ' — ' + bodyText.slice(0, 200) : ''}`) as RestFailure
  e.status = status
  e.bodyText = bodyText
  try { e.body = bodyText ? JSON.parse(bodyText) : null } catch { e.body = null } // 猜不出结构就留 null，不抛第二次错
  return e
}

/**
 * 带鉴权头的 REST 请求封装，对齐原桌面端 hanaFetch。
 * local 模式注入 Authorization: Bearer <token>（server 也支持 ?token= 查询）。
 */
/** 写前置闸：注册方写 `restWriteGuard.current`（叶子在 lib/rest-write-guard.ts，
 *  不在这里开新导出 —— rest.ts 被十来把锁整份 mock，加一个名字就有一批用例链不上、0 test）。 */
export async function restFetch(cfg: ConnectionConfig, path: string, opts: RestOpts = {}): Promise<unknown> {
  const base = cfg.httpBase.replace(/\/+$/, '')
  const url = `${base}${path.startsWith('/') ? '' : '/'}${path}`
  // 写操作的前置闸（由各调用域注册，见 `setRestWriteGuard`）：返回**非 undefined** 就是这次的结果，
  // 一个请求都不发。它存在的理由只有一句 —— 挂着外部仓库时打到主库的写口，等于
  // 「在另一个库里点保存，结果往主库新写一篇」，那是最坏的一类假成功（屏幕上像是对的）。
  const refused = restWriteGuard.current?.(path, String(opts.method || 'GET').toUpperCase(), cfg)
  if (refused !== undefined) return refused
  const headers: Record<string, string> = {
    ...((opts.headers as Record<string, string>) || {}),
  }
  if (!opts.raw && !opts.rawBody && !headers['Content-Type']) headers['Content-Type'] = 'application/json'
  if (cfg.token) headers['Authorization'] = `Bearer ${cfg.token}`

  const ctrl = new AbortController()
  const timer = opts.timeout ? setTimeout(() => ctrl.abort(), opts.timeout) : null
  try {
    const res = await fetch(url, {
      method: opts.method || 'GET',
      headers,
      body:
        opts.body !== undefined
          ? opts.raw || opts.rawBody
            ? (opts.body as BodyInit)
            : JSON.stringify(opts.body)
          : undefined,
      signal: ctrl.signal,
    })
    if (!res.ok) {
      const txt = await res.text().catch(() => '')
      throw restFailure(res.status, res.statusText, path, txt)
    }
    if (opts.raw) return await res.text()
    const ct = res.headers.get('content-type') || ''
    if (ct.includes('application/json')) return await res.json()
    const t = await res.text()
    try {
      return t ? JSON.parse(t) : null
    } catch {
      return t
    }
  } finally {
    if (timer) clearTimeout(timer)
  }
}
