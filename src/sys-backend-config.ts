'use strict'
/**
 * backend-config.ts — 后端连接配置。
 *  - mock：自带协议模拟后端（默认），固定端口/令牌。
 *  - real：只认显式 `ICESY_BACKEND=real`，且必须给 `ICESY_BACKEND_CMD` / `ICESY_BACKEND_CWD`。
 *
 * ：旧默认值写死另一台机器上某个项目的绝对路径，配合旧的自动升级会让壳连到别的服务、
 * 读写完全另一套用户数据。默认不再指向任何外部后端；缺 cmd 时 launcher 拒启。
 */

/** 连接配置（httpBase/wsUrl/token 经 preload 暴露给渲染层） */
export interface ConnectionConfig {
  httpBase: string
  wsUrl: string
  token: string
  autoConnect: boolean
}

/** parseReal 命中一行时的解析结果 */
export interface RealParsed {
  port: string
  token: string
  wsUrl: string
  httpBase: string
}

/**
 * mock 后端的端口：`MOCK_PORT` 优先，缺省 8787（与后端 `src/mock/server.ts` 那一条同口径）。
 * 为什么要给壳也开这一格：AGENTS.md §4「验证请离盘」要求能在临时实例上验，而此前壳**恒**按 8787
 * 算 httpBase —— 设了 MOCK_PORT 就是后端起在 8899、壳还去敲 8787，于是新实例会**adopt 别人那台活后端**
 * （读写都落到用户那根上）。半对的端口比全错更难查。
 */
const mockPort = Number(process.env.MOCK_PORT) || 8201

const backendConfig = {
  // 默认（开发/演示）：自带的协议模拟后端
  mock: {
    httpBase: `http://127.0.0.1:${mockPort}`,
    wsUrl: `ws://127.0.0.1:${mockPort}`,
    token: 'mock',
    autoConnect: true, // 一键启动即连，同原桌面端体验
  },

  // real 档不留任何默认外部路径：缺 cmd/cwd 时 launcher 当场拒绝启动。
  realCmd: '',
  realCwd: '',
  real: {
    httpBase: 'http://127.0.0.1:8201',
    wsUrl: 'ws://127.0.0.1:8201',
    token: '', // 由真实 server 输出覆盖
    autoConnect: true,
  },

  /**
   * 解析真实 server 输出中的端口与令牌。
   * ⚠️ 需对照你真实 server 的启动日志微调正则（不同版本打印格式可能不同）。
   * 当前按形如  ws://127.0.0.1:8787/ws?token=xxxx  的行匹配。
   */
  parseReal: (line: string): RealParsed | null => {
    const m = line.match(/ws:\/\/127\.0\.0\.1:(\d+)\/ws\?token=([^\s"']+)/)
    if (m) {
      const port = m[1]
      return {
        port,
        token: m[2],
        wsUrl: `ws://127.0.0.1:${port}`,
        httpBase: `http://127.0.0.1:${port}`,
      }
    }
    return null
  },
}

export default backendConfig
