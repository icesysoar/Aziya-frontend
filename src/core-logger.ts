/**
 * Logger — 统一日志系统（PA4）
 * ----------------------------------------------------------------------------
 * 取代散落在 CanvasPanel/LibraryPanel/blueprint-manager 中的裸 console.* 调用。
 *
 * 特性：
 *  - 四级分级：debug < info < warn < error
 *  - level 受 Settings 控制（ui-store.logLevel），低于 level 的日志被丢弃
 *  - 默认仍挂 console（开发期可见），同时可注册 sink 把日志推到 UI 面板
 *  - 调用约定：logger.info(scope, ...args) / logger.warn(scope, ...args) / 等
 *
 * 用法：
 *   import { logger } from './core-logger.ts'
 *   logger.error('CanvasPanel', '运行失败:', e)
 */

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 } as const
type LogLevel = keyof typeof LEVELS

interface LogEntry {
  level: LogLevel
  scope: string
  message: string
  ts: number
}
type Sink = (entry: LogEntry) => void

let currentLevel: LogLevel = 'info'
const sinks: Sink[] = []

function emit(level: LogLevel, scope: string, args: unknown[]): void {
  if (LEVELS[level] < LEVELS[currentLevel]) return
  // 开发期仍输出到 console（受 level 过滤），方便调试
  if (typeof console !== 'undefined' && typeof console[level] === 'function') {
    try {
      ;(console[level] as (...a: unknown[]) => void)(`[${scope}]`, ...args)
    } catch (_) {
      /* 忽略序列化错误 */
    }
  }
  const message = args
    .map((a) => {
      if (typeof a === 'string') return a
      if (a instanceof Error) return a.stack || a.message
      try {
        return JSON.stringify(a)
      } catch (_) {
        return String(a)
      }
    })
    .join(' ')
  for (const sink of sinks) {
    try {
      sink({ level, scope, message, ts: Date.now() })
    } catch (_) {
      /* sink 异常不影响主流程 */
    }
  }
}

function make(level: LogLevel) {
  return (scope: string, ...args: unknown[]): void => emit(level, scope, args)
}

export const logger = {
  debug: make('debug'),
  info: make('info'),
  warn: make('warn'),
  error: make('error'),
  /** 设置全局日志级别（Settings 驱动） */
  setLevel(level: LogLevel) {
    if (Object.prototype.hasOwnProperty.call(LEVELS, level)) currentLevel = level
  },
  getLevel(): LogLevel {
    return currentLevel
  },
  /** 注册 UI 日志面板 sink（返回取消函数） */
  addSink(fn: Sink) {
    sinks.push(fn)
    return () => {
      const i = sinks.indexOf(fn)
      if (i >= 0) sinks.splice(i, 1)
    }
  },
  /** 清空所有 sink（测试/重置用） */
  clearSinks() {
    sinks.length = 0
  },
}

export default logger
