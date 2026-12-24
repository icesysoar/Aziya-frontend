/**
 * core-window-metrics.ts — 窗口尺寸层（纯函数，不 import electron，单测可直接跑）。
 *
 * 批次 0 规则（2026-12-25 多端适配）：
 * 1) 任何窗口的初始尺寸都按所在屏 workArea 夹取：min(期望尺寸, workArea 扣边距)；
 * 2) 最小尺寸下调到能进平板/手机档（主窗底线 = MIN_VIEWPORT 360×640），且不得大于可用工作区；
 * 3) 桌面足够大时结果与旧常量逐像素相同（720×420 / 1180×800 / 1040×760 / 1280×860），
 *    满足「桌面外观 0 改动」。桌面最小尺寸不再用 900×600：那是挡住 768 竖屏平板的根因。
 */
import { MIN_VIEWPORT } from './core-responsive.ts'

export interface Size {
  width: number
  height: number
}

export interface WorkArea {
  x: number
  y: number
  width: number
  height: number
}

/** 窗口期望尺寸与最小尺寸的唯一一张表（prefer 保持旧值，min 为下沉档） */
export const WINDOW_METRICS = {
  /** 启动屏：桌面 720×420；小屏按工作区宽度收窄（两侧各留 16px 边距），最小尺寸 = 实际尺寸（不可再缩） */
  splash: {
    prefer: { width: 720, height: 420 },
    min: { width: 720, height: 420 },
    margin: 16,
  },
  /** 主窗：桌面 1180×800；最小 360×640（旧值 900×600 会挡住 768 竖屏平板） */
  normal: {
    prefer: { width: 1180, height: 800 },
    min: { width: MIN_VIEWPORT.width, height: MIN_VIEWPORT.height },
    margin: 0,
  },
  /** 辅助窗（设置/仓库/日志共用）：桌面 1040×760；最小 360×480 */
  aux: {
    prefer: { width: 1040, height: 760 },
    min: { width: 360, height: 480 },
    margin: 0,
  },
  /** 壳内 AI 浏览器独立窗：桌面 1280×860；最小 360×420 */
  browser: {
    prefer: { width: 1280, height: 860 },
    min: { width: 360, height: 420 },
    margin: 0,
  },
} as const

export type WindowKind = keyof typeof WINDOW_METRICS

export interface WindowPlan extends Size {
  minWidth: number
  minHeight: number
}

function clampAxis(prefer: number, min: number, avail: number): number {
  // avail < min 时（工作区比底线还小）取 avail：窗口不能比屏幕还大
  return Math.max(1, Math.floor(Math.min(Math.max(prefer, min), avail)))
}

/**
 * 按屏幕可用工作区算一扇窗的初始尺寸与最小尺寸。
 * 纯函数：同样的 (kind, area) 恒得同样结果，便于单测与回归。
 */
export function planWindow(kind: WindowKind, area: WorkArea): WindowPlan {
  const m = WINDOW_METRICS[kind]
  const margin = m.margin * 2
  const availW = Math.max(1, Math.floor(area.width - margin))
  const availH = Math.max(1, Math.floor(area.height - margin))
  const width = clampAxis(m.prefer.width, m.min.width, availW)
  const height = clampAxis(m.prefer.height, m.min.height, availH)
  return {
    width,
    height,
    minWidth: Math.min(m.min.width, availW, width),
    minHeight: Math.min(m.min.height, availH, height),
  }
}
