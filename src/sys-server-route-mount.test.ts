import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/* 回归：后端曾有 `import { handleRunRoutes }` 却没挂载，装机态 GET /api/run/capabilities 恒 404，
   首屏与画布预检都失败，顶栏还常驻黄条。这里钉住「导入 ⇒ 真的挂到分发链」这一格。 */
const repo = process.cwd()
const server = fs.readFileSync(path.join(repo, 'src', 'sys-server.ts'), 'utf8')
const runRoutes = fs.readFileSync(path.join(repo, 'node-packages', 'routes', 'core', 'routes-run.ts'), 'utf8')

describe('机器调用面路由挂载（/api/run/*）', () => {
  it('handleRunRoutes 必须在请求分发链上被调用，不能只 import', () => {
    expect(server).toMatch(/import\s*\{\s*handleRunRoutes\s*\}/)
    expect(server).toMatch(/if\s*\(\s*handleRunRoutes\s*\(\s*\{/)
  })

  it('预检读口由 routes-run 提供（capabilities 不是前端自算）', () => {
    expect(runRoutes).toContain("path === '/api/run/capabilities'")
  })
})

/* 回归（2027-01-01 隔离实例实测）：包 invoke 口是异步的（IIFE 里 await entry.invoke 再回 200），
   但分片分发靠 `r !== undefined || routeState.handled` 决定是否继续 —— 异步启动后不立刻标
   handled，外层就当这条口没接、继续落末尾 404 兜底把响应写死，等 invoke 完成后的 200 写不进去。
   现象：板→包 invoke 恒 404「not found」，dsh.sessions/dsh.chat/dsh.start 全报 HTTP 404。 */
describe('包 invoke 异步口的分发占位', () => {
  const packagesRoutes = fs.readFileSync(path.join(repo, 'src', 'sys-server-route-packages.ts'), 'utf8')
  it('invoke 分支调度异步后立即标 routeState.handled = true', () => {
    const at = packagesRoutes.indexOf('\\/invoke$')
    expect(at).toBeGreaterThan(-1)
    const seg = packagesRoutes.slice(at, at + 1800)
    const afterIife = seg.slice(seg.indexOf('})()'))
    expect(afterIife).toMatch(/routeState\.handled\s*=\s*true/)
  })
})
