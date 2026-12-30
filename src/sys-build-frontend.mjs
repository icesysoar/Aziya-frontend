import { prepareEsbuildBinary } from './dev-esbuild-binary.mjs'
import { esbuildWasmFallbackImport } from './dev-esbuild-wasm-fallback.mjs'

// 工作区里的 esbuild.exe 是低完整性（Mandatory Label\Low），删不掉 %TEMP% 里的临时文件，
// 大 chunk 压缩会报 Access is denied；先复制到 %TEMP% 再启动。
prepareEsbuildBinary('vite')
// 与测试入口共用同一回退真源：必须在动态 import('vite') 之前注册，
// 否则 vite 顶层静态 import esbuild 时原生二进制已被 ACL 拒绝，回退来不及生效。
esbuildWasmFallbackImport()
const { build } = await import('vite')
const { default: config } = await import('../vite.config.ts')
await build({ ...config, configFile: false })
