/**
 * common/color-wheel.ts — 达芬奇样式调整环绘制件（P1 后续，用户指定按截图样式）
 * ============================================================================
 * 样式依据用户提供的 DaVinci Resolve HDR 色轮截图：外圈色相环 + 暗色盘面 +
 * 十字准星 + 中心控制点 + 轮缘曝光滑标 + 盘下曝光/饱和读数。
 * 三颗调色节点（color-hdr 等）共用这一份画法 —— 皮肤属性只在一条规则里定义。
 * 纯绘制 + 命中换算，零依赖；拖动状态机由各 Board 自持（见 color-grade 的
 * pointer capture 口径：down 捕获、move/up 走 currentTarget）。
 */

export interface WheelVec {
  x: number
  y: number
}

export interface DaVinciWheelOpts {
  /** 盘面直径（px） */
  size?: number
  /** 曝光读数（轮左上小标签 + 轮缘滑标位置），-1.5..1.5 */
  exposure?: number
  /** 是否绘制十字准星（HDR 轮有，Global 轮同） */
  cross?: boolean
}

const HUE_SEG = 72

/** 外圈色相环 + 暗色盘面 + 十字 + 控制点 + 曝光滑标（达芬奇样式） */
export function drawDaVinciWheel(cv: HTMLCanvasElement, v: WheelVec, opts: DaVinciWheelOpts = {}): void {
  const S = opts.size ?? 120
  const dpr = 1
  cv.width = S * dpr
  cv.height = S * dpr
  const ctx = cv.getContext('2d')
  if (!ctx) return
  const R = S / 2
  const ringW = S * 0.11
  const inner = R - ringW

  ctx.clearRect(0, 0, S, S)
  // 外圈色相环：角度 → HSV(hue,1,1)
  for (let i = 0; i < HUE_SEG; i++) {
    const a0 = (i / HUE_SEG) * Math.PI * 2
    const a1 = ((i + 1.15) / HUE_SEG) * Math.PI * 2
    ctx.beginPath()
    ctx.arc(R, R, R - 1, a0, a1)
    ctx.arc(R, R, inner, a1, a0, true)
    ctx.closePath()
    ctx.fillStyle = `hsl(${(i / HUE_SEG) * 360}, 92%, 55%)`
    ctx.fill()
  }
  // 暗色盘面
  ctx.beginPath()
  ctx.arc(R, R, inner - 1, 0, Math.PI * 2)
  ctx.fillStyle = '#111114'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,0.10)'
  ctx.lineWidth = 1
  ctx.stroke()

  // 十字准星（水平/垂直过心）
  ctx.strokeStyle = 'rgba(255,255,255,0.28)'
  ctx.beginPath()
  ctx.moveTo(R - inner + 4, R)
  ctx.lineTo(R + inner - 4, R)
  ctx.moveTo(R, R - inner + 4)
  ctx.lineTo(R, R + inner - 4)
  ctx.stroke()
  // 对角细线（达芬奇盘面的 45° 辅助线）
  ctx.strokeStyle = 'rgba(255,255,255,0.10)'
  const d = (inner - 4) / Math.SQRT2
  ctx.beginPath()
  ctx.moveTo(R - d, R - d)
  ctx.lineTo(R + d, R + d)
  ctx.moveTo(R - d, R + d)
  ctx.lineTo(R + d, R - d)
  ctx.stroke()

  // 控制点：中心白点 + 偏移白圈（位置 = vec * inner）
  ctx.fillStyle = 'rgba(255,255,255,0.9)'
  ctx.beginPath()
  ctx.arc(R, R, 2.5, 0, Math.PI * 2)
  ctx.fill()
  const px = R + v.x * (inner - 6)
  const py = R - v.y * (inner - 6)
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(px, py, 5, 0, Math.PI * 2)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(R, R)
  ctx.lineTo(px, py)
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'
  ctx.lineWidth = 1
  ctx.stroke()

  // 轮缘曝光滑标：左上弧轨 + 按曝光位置的红点（-1.5..1.5 → 弧 135°..225°反向）
  const e = Math.min(Math.max(opts.exposure ?? 0, -1.5), 1.5)
  const markA = Math.PI * 1.25 - (e / 1.5) * (Math.PI * 0.5)
  ctx.strokeStyle = 'rgba(255,255,255,0.22)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(R, R, R - ringW / 2, Math.PI * 1.25, Math.PI * 1.75)
  ctx.stroke()
  ctx.fillStyle = '#e74c3c'
  ctx.beginPath()
  ctx.arc(R + Math.cos(markA) * (R - ringW / 2), R + Math.sin(markA) * (R - ringW / 2), 3, 0, Math.PI * 2)
  ctx.fill()
}

/** 落点 → 盘面向量（出界钳到单位圆内；rect 由调用方 stub，jsdom 同口径） */
export function wheelVecFromClient(e: { clientX: number; clientY: number }, cv: HTMLCanvasElement): WheelVec {
  const rect = cv.getBoundingClientRect()
  const dx = ((e.clientX - rect.left) / rect.width) * 2 - 1
  const dy = 1 - ((e.clientY - rect.top) / rect.height) * 2
  const len = Math.hypot(dx, dy)
  const k = len > 1 ? 1 / len : 1
  return { x: dx * k, y: dy * k }
}
