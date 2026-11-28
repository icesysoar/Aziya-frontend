// ============================================================================
// common/canvas-tokens.ts — 「画布内」颜色的唯一取法 ()
// ============================================================================
// echarts / SVG 画的是属性值，**不解析 CSS 变量**：`itemStyle.color = 'var(--an-primary)'`
// 会被它当成一个非法颜色丢掉。所以凡是要把设计令牌喂给画布的场合，都得先把令牌的值
// 读成字符串。原来这件事在 kb-search 与 kb-graph 两处各写了一份裸十六进制
// （#00b894 / #8e8e93 / #0a84ff / rgba(0,184,148,.55)），于是「主色」在 CSS 里改了、
// 在关系图上没改，而没有任何一处会说这两处本该是同一个颜色。
//
// 读一次缓存住；读不到（令牌表没装载 / 非浏览器环境）才回落那个**与真值同数**的缺省 ——
// 那条路径不是第二份真相源，是「取不到时总得画得出东西」。
// 缓存按「主题档 + 名字」生效：data-theme 一变就整表作废（关系图那边监听着 data-theme，
// 下一帧 readColors 会重新取到新值）；自定义色覆盖不改 data-theme，那条路由 applyCustomTheme
// 显式调 clearCanvasTokens()。
 

const CACHE = new Map<string, string>()
/** 上一次取色时的主题档 —— 档变了就整表作废（换主题后仍用旧色 = 图与界面不同步） */
let cachedTheme = ''

function currentTheme(): string {
  try {
    return typeof document !== 'undefined' && document?.documentElement
      ? document.documentElement.getAttribute('data-theme') || ''
      : ''
  } catch {
    return ''
  }
}

/** 现读一枚 --an-* 令牌的计算值 */
export function canvasToken(name: string, fallback: string): string {
  const theme = currentTheme()
  if (theme !== cachedTheme) {
    CACHE.clear()
    cachedTheme = theme
  }
  const hit = CACHE.get(name)
  if (hit) return hit
  let v = ''
  try {
    if (typeof document !== 'undefined' && document?.documentElement) {
      v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    }
  } catch {
    // 取不到就走下面的缺省值；这里出声一次就够，别在每次取色时刷屏
    console.warn('[canvas-tokens] 读不到计算样式，关系图用缺省色', name)
  }
  const resolved = v || fallback
  CACHE.set(name, resolved)
  return resolved
}

/** 换主题后清缓存（当前没人调，导出是为了让下一次不必再复制一份读法） */
export function clearCanvasTokens(): void { CACHE.clear() }

/** 主色：当前阅读的那一篇在图上的高亮描边 */
export const canvasBrand = (): string => canvasToken('--an-primary', '#2d9089')
/** 次级文字/连线灰 */
export const canvasMuted = (): string => canvasToken('--an-muted-foreground', '#8e8e93')
/** 悬停强调蓝（与「归属」胶囊同一档） */
export const canvasAccent = (): string => canvasToken('--an-accent', '#4ea1e7')
