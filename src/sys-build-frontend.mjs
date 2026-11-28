import { build } from 'vite'

const { default: config } = await import('../vite.config.ts')
await build({ ...config, configFile: false })
