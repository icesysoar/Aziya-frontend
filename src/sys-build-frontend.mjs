import { esbuildWasmFallbackImport } from './dev-esbuild-wasm-fallback.mjs'

// 与测试入口共用同一回退真源：必须在动态 import('vite') 之前注册，
// 否则 vite 顶层静态 import esbuild 时原生二进制已被 ACL 拒绝，回退来不及生效。
esbuildWasmFallbackImport()
const { build } = await import('vite')
const { default: config } = await import('../vite.config.ts')
await build({ ...config, configFile: false })
