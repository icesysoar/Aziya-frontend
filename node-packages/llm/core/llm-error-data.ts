/**
 * llm-error-data.ts — 「这一轮为什么结束」是数据，不是一行待解析的人话（A1/A2；对齐 DeepSeek harness 的 LlmFailure / end.outcome.kind）。
 * 此前只有字符串 {ok:false, error:"上游 HTTP 502: …"}，消费端还 new Error(String(...)) 拍扁一次 ⇒ ChatMessage.errorKind 全仓零生产者，错误卡从没亮过。
 * 三个约束：① 分类只在这一次（前端不许再 grep 文案 —— 第二份判据早晚与后端不一样），既给后端分类口、也给前端把帧还原成 Error 的口；
 * ② 词表沿用已声明的三档（backend=后端不可达 / model=模型配置问题 / generic=其他），不新发明；③ 认不出就是 generic，不硬猜（model 会引导查密钥而真相可能是断网，猜错的下一步动作相反）。
 */

export type LlmErrorKind = 'backend' | 'model' | 'generic'
/** 这一轮怎么结束的：跑完 / 客户端不在了（用户停止或断开）/ 失败。三者对用户是不同的事 */
export type LlmOutcome = 'committed' | 'cancelled' | 'failed'

const MODEL_PAT = /(未配置 api_key|invalid api key|incorrect api key|no api key|authentication|unauthorized|forbidden|model[_ ]not[_ ]found|model\s*'[^']*'\s*not found|does not exist|模型「|配额|quota|rate limit|too many requests|模型不可用|MODEL_NOT_AVAILABLE|is not available in the current token plan)/i
const BACKEND_PAT = /(ECONNREFUSED|ENOTFOUND|ECONNRESET|ETIMEDOUT|EHOSTUNETWORK|ENETDOWN|socket hang up|fetch failed|failed to fetch|network error|load failed|网络|连不上|不可达|上游静默太久|上游流中断|请求未送达|no healthy upstream)/i
/**
 * 超窗归 `model` 档（2026-10-23 实测：`llama_context_exceeded`、`context_length_exceeded`、
 * `request (23111 tokens) exceeds the available context size (16384)` 三种原话都落过 `generic`）。
 * 理由是下一步动作：超窗要改的是**这颗模型的上下文窗口那一格**（或提前压缩），
 * 不是网络、也不是后端进程 —— 说成 `backend` 会把人支去重启一个没坏的服务。
 */
const CONTEXT_PAT = /(context_length_exceeded|llama_context_exceeded|exceeds the (?:available )?context size|prepared prompt exceeds|max_context)/i
/**
 * 我们自己写的「一个字节都没拿到」那两句措辞。它必须**先于** MODEL_PAT 判：
 * `execLlm` 的包装句固定以 `模型「…」调用失败` 开头，而 MODEL_PAT 认 `模型「` ——
 * 于是一条纯连接级失败（2026-10-23 现网实拍：Ollama 没启动）会被归成配置档，
 * 把人支去查一个没坏的密钥。只认自己写的那两个标记，不认上游正文里的任何词，
 * 所以「401 的 body 里带 failed to fetch」那一类照旧先判 model（下面那条排序理由一字未动）。
 */
const OUR_UNSENT_PAT = /(【请求没发出去】|【请求送到一半被对方切断】|请求没发出去：)/
/**
 * 我们自己那句「本机这一侧没让路」（显存不够 / 那台引擎还占着卡 ⇒ 先不自动拉）。
 * 2026-10-23 实拍：那条 502 被 `模型「…」调用失败` 的包装句带进了 `model` 档，于是「卡上装不下」
 * 在界面上说的是「去查这颗模型的配置」—— 它要的其实是「把卡腾出来」。
 * ⚠ 判据**不取 `llama_slot_dead` 那个 id**：同一个 id 也用在「盘上没有对得上的 .gguf」那一支上，
 * 而那一支判 `model` 是对的（那颗模型确实不在）。所以只认我们自己写的那句措辞。
 */
const OUR_SLOT_PAT = /(先不自动拉|comfy_unreachable)/

/** 从一句人话里认 HTTP 状态码（我们的错误文案一直带着它，不要求调用点额外传一份）。导出给非流式那个端点用 */
export function statusInText(text: string): number {
  const m = /(?:HTTP|status|状态码)\s*[:：]?\s*(\d{3})/i.exec(text || '')
  return m ? Number(m[1]) : 0
}

/**
 * 「这一发是被限流/没余量」单独一档（判据只在这一处）。
 * 2026-10-24 实测：频道覆写那颗模型 6 发里 4 发 429（`inference exceeds tpm/rpm limit`、
 * `rpm exhausted`），而屏上每一条都写着「那一位提供方答了错」—— 读数不假，但它把人支去
 * 核对配置，而真要做的下一步是等一会儿或换一位没打满的提供方。
 */
const RATE_LIMIT_PAT = /(rate[_ -]?limit|too many requests|tpm\/rpm|rpm exhausted|429003|quota|配额|限流)/i
export function isRateLimited(text: unknown, status?: number): boolean {
  const s = String(text == null ? '' : text)
  if (RATE_LIMIT_PAT.test(s)) return true
  const given = Number.isFinite(status) && (status as number) > 0 ? (status as number) : 0
  return (given > 0 ? given : statusInText(s)) === 429
}

/**
 * 错误属于哪一档。判据顺序是**有意义的**：
 *  - 先认**我们自己写的**「一个字节都没拿到」那句（OUR_UNSENT_PAT）—— 它的包装句固定带 `模型「`，
 *    让一条连接级失败被归成配置档就是把人支反方向；
 *  - 文案里点名的模型/鉴权/配额/超窗问题判 `model` —— 一条 401 的 body 里也可能有「failed to fetch」
 *    那种传输词，但用户此刻真正该改的是密钥或那颗模型的窗口，不是网线；
 *  - 再判 `backend`（明确的传输词，或 5xx / 408 / 0 这种「服务端没给好响应」）；
 *  - 都不认识 ⇒ `generic`。
 */
export function llmErrorKind(text: unknown, status?: number): LlmErrorKind {
  const s = String(text == null ? '' : text)
  if (OUR_UNSENT_PAT.test(s)) return 'backend'
  if (OUR_SLOT_PAT.test(s)) return 'backend'
  if (MODEL_PAT.test(s) || CONTEXT_PAT.test(s)) return 'model'
  if (BACKEND_PAT.test(s)) return 'backend'
  // 只有**明确拿到的**状态码才参与判断：`statusInText` 认不出时返回 0，而 0 在这里的意思是
  // 「没提到状态码」而不是「连接级失败」—— 把两者混起来会让每一条认不出的错误都被判成
  // 「后端不可达」，于是这句话被说满了（本条就是我自己的锁跑红逼出来的：`llmErrorKind('')`
  // 曾经返回 backend）。真连接级失败的文案都带 fetch failed / ECONNREFUSED 那类词，走上面那条。
  const given = Number.isFinite(status) && (status as number) > 0 ? (status as number) : 0
  const code = given > 0 ? given : statusInText(s)
  if (code === 408 || code === 429 || (code >= 500 && code <= 599)) return 'backend'
  return 'generic'
}

/** 一帧该带的终止原因（已经带就不覆盖 —— 生产者比装饰器知道得多） */
export function frameOutcome(obj: any, clientGone = false): LlmOutcome {
  if (obj && obj.ok === false) return 'failed'
  if (clientGone) return 'cancelled'
  return 'committed'
}

/**
 * SSE 写出前的装饰：给终帧补 `outcome`，给错误帧补 `error_kind` + `error_code`。
 * 只做加法、不改任何既有字段，所以旧消费端一字不变也不会坏。
 * 放在**写出口**而不是 25 个 `sseWrite` 调用点，是因为「一帧结束了」这件事只有一个地方知道得最全：
 * 那一层还能看见 `clientGone`（用户按停止/断开），而各个协议分支只知道自己跑完了。
 */
export function decorateFrame(obj: any, clientGone = false): any {
  if (!obj || typeof obj !== 'object') return obj
  const out: any = { ...obj }
  if (out.done === true || out.ok === false) {
    if (!out.outcome) out.outcome = frameOutcome(out, clientGone)
  }
  if (out.ok === false && out.error != null) {
    const code = statusInText(String(out.error))
    if (!out.error_kind) out.error_kind = llmErrorKind(out.error, code)
    if (out.error_code === undefined && code > 0) out.error_code = code
  }
  return out
}

/** 分类的三个可选位 —— 帧上、Error 对象上、循环结果对象上用的是同一份形状 */
export interface LlmErrorMeta {
  errorKind?: LlmErrorKind
  errorCode?: number
  outcome?: LlmOutcome
}
/** 前端消费侧那只 Error：三个可选位在这一个类型里声明，别再各处写各自的交叉类型 */
export type TaggedError = Error & LlmErrorMeta

/**
 * 错误帧 → Error（前端消费侧）。把 kind/code/outcome 挂在对象上传出去，
 * 取代此前那句 `new Error(String(obj.error))` —— 结构在那一行被丢掉，
 * 于是上层再也分不出「后端不可达」与「模型配置坏了」。
 */
export function frameError(obj: any): TaggedError {
  const e = new Error(String(obj && obj.error != null ? obj.error : 'LLM 流返回错误')) as TaggedError
  if (obj && obj.error_kind) e.errorKind = obj.error_kind as LlmErrorKind
  if (obj && typeof obj.error_code === 'number') e.errorCode = obj.error_code
  if (obj && obj.outcome) e.outcome = obj.outcome as LlmOutcome
  return e
}

/**
 * 把分类贴到一只 Error 上（就地）。这只函数存在的理由就是本链的关键一跳：
 * **中间层会把 Error 拍成字符串** —— `agent-loop.ts` 的 catch 回 `{ stopped:'error', error: e.message }`，
 * `call-llm.ts` 再 `throw new Error(loop.error)`，于是从帧上取到的 kind 走不出这两跳。
 * 所以 kind 必须在「手里还拿着真 Error」那一跳就写进结果对象，下一跳再贴回新的 Error；
 * 只改最外层（App.vue）等于在链子断掉的地方贴一张纸。
 */
export function tagError<E extends Error>(err: E, meta: LlmErrorMeta | null | undefined): E {
  if (!meta) return err
  const t = err as TaggedError
  if (meta.errorKind && !t.errorKind) t.errorKind = meta.errorKind
  if (typeof meta.errorCode === 'number' && t.errorCode === undefined) t.errorCode = meta.errorCode
  if (meta.outcome && !t.outcome) t.outcome = meta.outcome
  return err
}

/** `kindOfError` 的返回：分类一定拿得到一个档位（认不出来就是 `generic`），码与结局可能有 */
export interface ClassifiedError {
  errorKind: LlmErrorKind
  errorCode?: number
  outcome?: LlmOutcome
}

/**
 * 「手里这个错误是哪一档」。优先读**已经带在对象上**的位（`frameError`/`tagError` 贴的，
 * 那是上游真给过的读数），没有才回落文本判据 —— 后者覆盖的是「从未走过帧」那一类
 * （本机 `fetch failed` 的 TypeError、引擎自己抛的裸错误）。两条都走这一个函数，
 * 所以「分不出」只可能发生在文本确实没信息时，而那正是 `generic` 的语义（不硬猜一档）。
 */
export function kindOfError(err: unknown): ClassifiedError {
  if (err && typeof err === 'object') {
    const t = err as TaggedError & { message?: unknown; error?: unknown }
    // 三种「带着失败说话」的形状都认：Error（message）、引擎的节点错误条目（error）、
    // 已经被谁贴过分类位的对象（errorKind）。读文本时按这个优先级，别把 `{error:'…'}` 打成
    // `[object Object]` 再去判 —— 那会把每条真错误都说成 generic。
    const msg = t.message !== undefined ? String(t.message) : (t.error !== undefined ? String(t.error) : String(t))
    const out: ClassifiedError = { errorKind: t.errorKind || llmErrorKind(msg) }
    if (typeof t.errorCode === 'number') out.errorCode = t.errorCode
    else {
      const code = statusInText(msg)
      if (code > 0) out.errorCode = code
    }
    if (t.outcome) out.outcome = t.outcome
    return out
  }
  return { errorKind: llmErrorKind(err) }
}

/**
 * ================= 「这一发根本没送到上游」那一类，得说清是谁没应答 =================
 * 实测的坏例子（2026-10-23 从会话档里捞出来的原话）：`fetch failed`（4 次）、`Failed to fetch`（2 次）、
 * `network error`（4 次）。三句都不带地址、不带原因码、不带办法 —— 用户只知道「红了」，
 * 而真相是「Ollama 没启动」或「LocalEngine 那台引擎刚才死了」，这两种的下一步动作完全不同。
 * undici 把真原因（ECONNREFUSED）藏在 `err.cause.code` 里，从来没被打印过，所以那句话才显得那么空。
 */
/**
 * 两枚标记按「对方到底答没答过一句」分开写 —— 说成一句会自相矛盾：
 * ECONNREFUSED 是「没发出去」，ECONNRESET 是「送过去了、话没说完就被切」。
 * `【请求没发出去】` 沿用 `execLlm` 那支已有的家写措辞（锁 `model-routing` 认它），不另造一套说法。
 */
const MARK_UNSENT = '【请求没发出去】'
const MARK_CUT = '【请求送到一半被对方切断】'
/** 只有「一个字节都没拿到」那种失败值得补这句；带状态码的句子说明上游已经答过话，办法是另一套 */
const TRANSPORT_PAT = /(fetch failed|failed to fetch|load failed|network error|ERR_NETWORK|ERR_CONNECTION|socket disconnected|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENETDOWN)/i
/** 我们自己在别的层已经说过目标与办法的那些句子，不再套第二遍（本函数会被两处口各调一次） */
const ALREADY_TOLD_PAT = /(【请求没发出去】|【请求送到一半被对方切断】|请求没发出去|后端不可达或上游异常|请求超时|模型调用超时|上游静默太久|客户端已断开|重试已停止)/
const LOOPBACK_PAT = /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?|0\.0\.0\.0)$/i

/** 原因码 → 人话。只翻「码本身说得出」的那部分，翻不出就说「没拿到任何响应」，不猜 */
const CAUSE_PHRASES: Record<string, string> = {
  ECONNREFUSED: '那个地址上没人监听（进程没在跑，或者端口写错了）',
  ENOTFOUND: '域名解析不到（网络没连上，或 Base URL 打错了）',
  EAI_AGAIN: '域名解析临时失败（DNS 此刻没答）',
  ETIMEDOUT: '连接超时（中途没通：网络不通，或被代理/防火墙挡住）',
  EHOSTUNREACH: '这台机器到那个地址没有路',
  ENETUNREACH: '这台机器没有可用网络',
  ENETDOWN: '网络接口是断的',
  ECONNRESET: '连上之后被对方掐断（服务在半路崩了，或中间那层代理断了）',
}

export interface LlmFailureContext {
  /** 打出去的那个 URL（决定「本机引擎没起」还是「在线服务连不上」这两套办法） */
  url?: string
  /** 哪一条流：LLM流 / 工具流 / Ollama流…（原样带进句子，便于对日志） */
  label?: string
  /** 这一发问的是哪颗模型 */
  model?: string
}

function failText(err: unknown): string {
  if (err == null) return ''
  if (typeof err === 'string') return err
  if (typeof err === 'object') {
    const t = err as { message?: unknown; error?: unknown; cause?: unknown }
    if (t.message !== undefined && String(t.message) !== '') return String(t.message)
    if (t.error !== undefined) return String(t.error)
  }
  return String(err)
}

/** 原因码三处都可能藏着：Error 自己、undici 的 `cause`、以及被拍成字符串之后留在文案里 */
function transportCode(err: unknown, text: string): string {
  const bag = (err || {}) as { code?: unknown; errno?: unknown; cause?: { code?: unknown; errno?: unknown } }
  for (const c of [bag.code, bag.errno, bag.cause && bag.cause.code, bag.cause && bag.cause.errno]) {
    const s = String(c || '').toUpperCase()
    if (/^E[A-Z]+$/.test(s)) return s
  }
  const m = /\b(ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENETDOWN)\b/i.exec(text)
  return m ? m[1].toUpperCase() : ''
}

/** 从 URL 里推出「这是本机那一位引擎」还是「这是一台在线服务」，两套办法不一样 */
function targetOf(url: unknown): { where: string; remedy: string } {
  const shown = String(url || '')
  let host = ''
  let port = ''
  let pathname = ''
  let proto = ''
  try {
    const u = new URL(shown)
    host = u.hostname
    port = u.port
    pathname = u.pathname
    proto = u.protocol + '//'
  } catch { /* 读不到 URL 就走下面那一条：只报原文，不编地址 */ }
  if (!host) return { where: shown ? `目标 ${shown}` : '目标地址没带上来', remedy: '核对那一位提供方的 Base URL 是否填全了' }
  const addr = `${host}${port ? ':' + port : ''}`
  if (/\/api\/llama\/p\//.test(pathname)) {
    return {
      where: `这是应用自己拉起的本机 llama.cpp 运行时槽（${proto}${addr}）`,
      remedy: '下一次调用会自愈重拉，头一次要等它把权重载完（几十秒）；反复点不活就去 设置→模型服务 重新加载那颗模型。一张 24G 的卡同时只装得下一台 27B，LocalEngine 在跑时这里会主动让路',
    }
  }
  if (LOOPBACK_PAT.test(host)) {
    return {
      where: `地址 ${proto}${addr} 是本机那一位提供方指向的引擎端口`,
      remedy: '把那一台引擎启动起来（提供方列表里 base_url 指向这个端口的那一位就是它，此刻它没进程在听），或者在模型选择器里换一位现在能答的',
    }
  }
  return {
    where: `地址 ${addr} 是在线服务`,
    remedy: `确认这台机器能出网（代理/VPN 也算），再核对那一位提供方的 Base URL（当前是 ${shown}）`,
  }
}

/**
 * 把一句「没送到」的裸错误改写成能说下一步的一句话。**原话一律留在句尾**（上游真说过什么
 * 不能被覆盖），且幂等 —— 重试层与写帧层两处都会调它，第二次直接原样返回，免得同一句话说两遍。
 * 不该它开口的形状（带 HTTP 状态码、用户按停止、我们自己已经说过目标的）一律原样返回。
 */
export function describeLlmFailure(err: unknown, ctx: LlmFailureContext = {}): string {
  const raw = failText(err)
  if (!raw) return raw
  const isAbort = (err as { name?: string; code?: string } | null) && (err as { name?: string; code?: string }).name === 'AbortError'
    || (err as { code?: string } | null)?.code === 'ABORT_ERR'
  if (isAbort) return raw
  if (ALREADY_TOLD_PAT.test(raw)) return raw
  if (/上游 HTTP \d|返回 HTTP \d/.test(raw)) return raw
  const code = transportCode(err, raw)
  if (!code && !TRANSPORT_PAT.test(raw)) return raw
  const t = targetOf(ctx.url)
  const phrase = CAUSE_PHRASES[code]
  const cause = phrase ? `${phrase}（码 ${code}）` : (code ? `没拿到任何响应（码 ${code}）` : '没拿到任何响应')
  // 切断与没发出去分开说：一句「请求没发出去」配一句「连上之后被掐断」是自相矛盾的话
  const cut = code === 'ECONNRESET' || /socket hang up|socket disconnected|ERR_INCOMPLETE_CHUNKED/i.test(raw)
  const head = `${ctx.label || ''}${ctx.model ? `（问的那一颗是 ${ctx.model}）` : ''}`
  return `${cut ? MARK_CUT : MARK_UNSENT} ${head ? head + '：' : ''}${t.where}，${cause}。办法：${t.remedy}。（上游原话：${raw}）`
}
