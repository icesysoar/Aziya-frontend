/**
 * local-model-pick.ts — 「本机自带本地模型里挑哪一颗」的唯一判据（零 IO、零时钟）。
 * 两处共用：接待员（temp-session 的 pickIntakeModel）与知识库节点（kb-llm-target 的本地缺省）；
 * 抄第二份早迟漂移，同一轮调用在两边挑出不同的一颗而日志都写「本地模型」。
 * 默认挑**小的那颗**：实测 35B 冷加载 30–175 秒、一句「说三个字」烧 3725 tokens；
 * 跑大工程请在 roles.macro 或节点上点名，别把默认设成它。
 */

/** 自动挑本地模型时的参数量地板（单位 B）：0.8B 那一档连「只输出一个 JSON 对象」都守不稳。 */
export const LOCAL_MIN_PARAMS_B = 4

/**
 * 从模型名里抓参数量（「3.5-4b-q4_k_m」⇒ 4，「qwen3.6-35b-a3b」⇒ 35，不是 3）。
 * 抓不到 ⇒ Infinity：**没证据说它小，就不拿它当最小的候选**
 * （「glm-4.7-flash」这类没有 B 数的名字落在这里 —— 它可能很大，不能因为读不出数就当最小）。
 */
function localModelParamSizeB(name: string): number {
  const m = ` ${String(name || '').toLowerCase().replace(/_/g, '-')}`.match(/(?:[^a-z0-9])(\d+(?:[.,]\d+)?)b(?![a-z0-9])/)
  return m ? Number(m[1].replace(',', '.')) : Number.POSITIVE_INFINITY
}

/** 带 `.gguf` / `.safetensors` 的那一枚 = 我们后端自己拉起并自愈；ollama 的 tag 要它自己的服务在跑 */
function isSelfHosted(model: string): boolean {
  return /\.(gguf|safetensors)$/i.test(model)
}

export interface LocalModelPickOptions {
  /** 参数量地板（默认 LOCAL_MIN_PARAMS_B） */
  minParamsB?: number
  /**
   * 没有一颗够地板时怎么办：
   *   · false（默认）⇒ 返回空串（宁可说「没有可选模型」，也别端上一颗守不住的）
   *   · true  ⇒ 退而挑**最小的那颗**（盘上只有 0.8B 时，至少还有东西能跑）
   */
  allowBelowMin?: boolean
}

/**
 * 从候选里挑一颗最小的本地模型。
 * 排序：参数量升序 → 同参数量时带 `.gguf` 的优先（我们自己拉起自愈）→ 按名字排（保证每次挑到同一颗）。
 * 候选为空 / 全都读不出参数量 ⇒ 返回空串（不猜）。
 */
export function pickSmallestLocalModel(candidates: string[], opts: LocalModelPickOptions = {}): string {
  const minParamsB = opts.minParamsB ?? LOCAL_MIN_PARAMS_B
  const pool = (candidates || [])
    .map((x) => String(x || '').trim())
    .filter(Boolean)
    .filter((x) => Number.isFinite(localModelParamSizeB(x)))
  const preferred = pool.filter((x) => localModelParamSizeB(x) >= minParamsB)
  const use = preferred.length ? preferred : (opts.allowBelowMin ? pool : [])
  if (!use.length) return ''
  const sorted = [...use].sort((a, b) => {
    const d = localModelParamSizeB(a) - localModelParamSizeB(b)
    if (d !== 0) return d
    const g = (isSelfHosted(b) ? 1 : 0) - (isSelfHosted(a) ? 1 : 0)
    return g !== 0 ? g : a.localeCompare(b)
  })
  return sorted[0]
}
