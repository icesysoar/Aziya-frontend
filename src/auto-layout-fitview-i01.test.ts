// I01 真机回归：自动布局的 fitView 回调必须引用画布里真实存在的 vue-flow 实例。
// 旧代码写的是 `fitView: (opts) => flow.fitView(opts)`，而 CanvasPanel 内该实例名为
// flowInstance / flowFitView，没有 `flow` 变量 —— 真机触发自动布局时抛
// `ReferenceError: flow is not defined at fitView`（已由隔离副本 CDP 抓到）。
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const canvasSrc = readFileSync(resolve(process.cwd(), 'src/node-canvas-panel.ts'), 'utf8')

describe('I01 自动布局 fitView 接线守卫', () => {
  it('useAutoLayout 的 fitView 回调不引用未定义的 flow，且走真实实例', () => {
    const start = canvasSrc.indexOf('useAutoLayout({')
    expect(start, '找不到 useAutoLayout 调用').toBeGreaterThan(-1)
    const tail = canvasSrc.slice(start, start + 400)
    const m = tail.match(/fitView:\s*(\([^)]*\)\s*=>[^\n]+)/)
    expect(m, '找不到 fitView 回调').toBeTruthy()
    const cb = m![1]
    expect(cb, `fitView 回调引用了未定义的 flow: ${cb}`).not.toMatch(/\bflow\./)
    expect(cb, `fitView 回调未走真实实例: ${cb}`).toMatch(/flow(Instance|FitView)\b/)
  })
})
