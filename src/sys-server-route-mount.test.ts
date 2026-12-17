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
