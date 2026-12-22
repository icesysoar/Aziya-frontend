// update-proxy.ts — 升级链路代理透传判据（环境变量/命令行 → Chromium --proxy-server；electron-updater 不读 HTTPS_PROXY）
export type UpdaterProxy = { server: string; source: string; fromArgv: boolean }

const PROXY_ENV_KEYS = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']

// 裸 host:port 补成 http://，去掉尾部斜杠；空串返回空串
export function normalizeProxyUrl(raw: unknown): string {
  let s = String(raw ?? '').trim()
  if (!s) return ''
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'http://' + s
  return s.replace(/\/+$/, '')
}

// 命令行已有 --proxy-server（Chromium 自己会认），返回其值
export function proxyServerFromArgv(argv: readonly string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    const a = String(argv[i] || '')
    if (a.startsWith('--proxy-server=')) return normalizeProxyUrl(a.slice('--proxy-server='.length))
    if (a === '--proxy-server' && argv[i + 1]) return normalizeProxyUrl(argv[i + 1])
  }
  return ''
}

// 代理来源优先级：命令行 --proxy-server > HTTPS_PROXY > HTTP_PROXY > ALL_PROXY（大小写都认）
export function resolveUpdaterProxy(
  env: Record<string, string | undefined> = {},
  argv: readonly string[] = [],
): UpdaterProxy | null {
  const fromArg = proxyServerFromArgv(argv)
  if (fromArg) return { server: fromArg, source: 'argv', fromArgv: true }
  for (const key of PROXY_ENV_KEYS) {
    const server = normalizeProxyUrl(env?.[key])
    if (server) return { server, source: `env:${key}`, fromArgv: false }
  }
  return null
}

// NO_PROXY → Chromium proxy-bypass-list（分号分隔；前导 . 转 *.；* 表示全部直连不生成列表）
export function bypassListFromEnv(env: Record<string, string | undefined> = {}): string {
  const raw = env?.NO_PROXY ?? env?.no_proxy ?? ''
  const parts = String(raw).split(/[,\s]+/).map((s) => s.trim()).filter(Boolean)
  if (!parts.length || parts.includes('*')) return ''
  const entries: string[] = []
  for (const part of parts) {
    const entry = part.startsWith('.') ? '*' + part : part
    if (!entries.includes(entry)) entries.push(entry)
  }
  return entries.join(';')
}

export type ProxySwitchResult = { applied: boolean; proxy: UpdaterProxy | null; bypass: string; log: string }

// 在 app ready 前调用：把环境变量代理写进 Chromium 开关，并返回可落盘的日志行
export function applyUpdaterProxySwitches(
  commandLine: { appendSwitch: (name: string, value?: string) => void },
  env: Record<string, string | undefined> = {},
  argv: readonly string[] = [],
): ProxySwitchResult {
  const proxy = resolveUpdaterProxy(env, argv)
  if (!proxy) return { applied: false, proxy: null, bypass: '', log: '' }
  if (proxy.fromArgv) {
    return { applied: true, proxy, bypass: '', log: `[updater] 代理透传：沿用命令行 --proxy-server=${proxy.server}` }
  }
  commandLine.appendSwitch('proxy-server', proxy.server)
  const bypass = bypassListFromEnv(env)
  if (bypass) commandLine.appendSwitch('proxy-bypass-list', bypass)
  return {
    applied: true,
    proxy,
    bypass,
    log: `[updater] 代理透传：--proxy-server=${proxy.server}（来源 ${proxy.source}${bypass ? `；直连 ${bypass}` : ''}；测速与 electron-updater 共用此代理）`,
  }
}
