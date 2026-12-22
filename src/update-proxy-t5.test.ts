// @vitest-environment node
import { describe, expect, it } from 'vitest'

const MODULE = './update-proxy.ts'

async function load() {
  return await import(MODULE) as typeof import('./update-proxy.ts')
}

describe('T5 升级链路代理透传', () => {
  it('环境变量 HTTPS_PROXY 优先，裸 host:port 补成 http://，并依次回落 HTTP_PROXY/ALL_PROXY', async () => {
    const m = await load()
    const a = m.resolveUpdaterProxy({ HTTPS_PROXY: '127.0.0.1:7890', HTTP_PROXY: 'http://127.0.0.1:8080' }, [])
    expect(a).toEqual({ server: 'http://127.0.0.1:7890', source: 'env:HTTPS_PROXY', fromArgv: false })
    const b = m.resolveUpdaterProxy({ HTTP_PROXY: 'http://proxy.local:3128/' }, [])
    expect(b).toEqual({ server: 'http://proxy.local:3128', source: 'env:HTTP_PROXY', fromArgv: false })
    const c = m.resolveUpdaterProxy({ ALL_PROXY: 'socks5://127.0.0.1:1080' }, [])
    expect(c).toEqual({ server: 'socks5://127.0.0.1:1080', source: 'env:ALL_PROXY', fromArgv: false })
    expect(m.resolveUpdaterProxy({}, [])).toBeNull()
  })

  it('命令行已有 --proxy-server 时沿用，不再重复 appendSwitch', async () => {
    const m = await load()
    const argv = ['electron.exe', '.', '--proxy-server=socks5://127.0.0.1:1080']
    const p = m.resolveUpdaterProxy({ HTTPS_PROXY: 'http://127.0.0.1:7890' }, argv)
    expect(p).toEqual({ server: 'socks5://127.0.0.1:1080', source: 'argv', fromArgv: true })
    const switches: Array<[string, string | undefined]> = []
    const r = m.applyUpdaterProxySwitches({ appendSwitch: (name, value) => { switches.push([name, value]) } }, {}, argv)
    expect(r.applied).toBe(true)
    expect(switches).toEqual([])
    expect(r.log).toContain('沿用命令行')
  })

  it('环境变量代理写入 Chromium --proxy-server，NO_PROXY 转 bypass 列表并落日志', async () => {
    const m = await load()
    const switches: Array<[string, string | undefined]> = []
    const r = m.applyUpdaterProxySwitches(
      { appendSwitch: (name, value) => { switches.push([name, value]) } },
      { HTTPS_PROXY: '127.0.0.1:7890', NO_PROXY: 'localhost, .internal.example,127.0.0.1' },
      [],
    )
    expect(r.applied).toBe(true)
    expect(switches).toEqual([
      ['proxy-server', 'http://127.0.0.1:7890'],
      ['proxy-bypass-list', 'localhost;*.internal.example;127.0.0.1'],
    ])
    expect(r.log).toContain('[updater] 代理透传')
    expect(r.log).toContain('--proxy-server=http://127.0.0.1:7890')
    expect(r.log).toContain('env:HTTPS_PROXY')
  })

  it('无代理配置不写开关也不打日志；NO_PROXY=* 不生成 bypass', async () => {
    const m = await load()
    const switches: Array<[string, string | undefined]> = []
    const cl = { appendSwitch: (name: string, value?: string) => { switches.push([name, value]) } }
    const none = m.applyUpdaterProxySwitches(cl, {}, [])
    expect(none.applied).toBe(false)
    expect(none.log).toBe('')
    expect(switches).toEqual([])
    const star = m.applyUpdaterProxySwitches(cl, { HTTP_PROXY: '127.0.0.1:7890', NO_PROXY: '*' }, [])
    expect(star.bypass).toBe('')
    expect(switches).toEqual([['proxy-server', 'http://127.0.0.1:7890']])
  })
})
