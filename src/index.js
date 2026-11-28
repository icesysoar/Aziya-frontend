/**
 * vendor/esbuild-inproc/index.js —— CJS 替身的 ESM 门面（vite 的 dist 是 ESM，走这一面）
 * 具名导出必须静态可列：vite 只用到 default / transform / formatMessages / build，
 * 这里把其余也一并转出，免得下一个消费者踩空。
 */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const api = require('./index.cjs')

export const initialize = api.initialize
export const transform = api.transform
export const build = api.build
export const formatMessages = api.formatMessages
export const version = api.version
export const stop = api.stop
export const transformSync = api.transformSync
export const buildSync = api.buildSync
export const formatMessagesSync = api.formatMessagesSync
export default api
