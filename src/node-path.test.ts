import { describe, expect, it } from 'vitest'
import {
  NODE_PATH_SEP,
  isNodePath,
  nodePathOf,
  relativeNodePath,
  resolveNodePath,
  type DrillId,
} from './node-path.ts'

describe('节点路径闭表与判别', () => {
  it('分隔符固定为 /', () => {
    expect(NODE_PATH_SEP).toBe('/')
  })

  it('绝对路径以 / 开头，相对路径不以 / 开头', () => {
    expect(isNodePath('/stage1/scope_1')).toBe(true)
    expect(isNodePath('scope_1')).toBe(true)
    expect(isNodePath('')).toBe(false)
    expect(isNodePath(null)).toBe(false)
  })
})

describe('nodePathOf（反例先于判据）', () => {
  it('顶层节点：路径 = 节点 id', () => {
    expect(nodePathOf([], 'scope_1')).toBe('/scope_1')
  })

  it('容器内节点：路径 = 容器 id 链逐级拼 + 节点 id', () => {
    const stack: DrillId[] = ['stage1', 'sopnet']
    expect(nodePathOf(stack, 'box1')).toBe('/stage1/sopnet/box1')
  })

  it('反例：容器 id 含分隔符 → 段被打平会歧义，必须拒绝并报错', () => {
    expect(() => nodePathOf(['a/b'], 'node')).toThrow()
  })

  it('反例：空节点 id → 不产生悬空路径，报错', () => {
    expect(() => nodePathOf([], '')).toThrow()
  })
})

describe('相对路径解析（供表达式/复制重映射复用）', () => {
  const stack: DrillId[] = ['stage1', 'sopnet']

  it('相对路径按当前容器链解析为绝对路径', () => {
    expect(resolveNodePath(stack, 'box1')).toBe('/stage1/sopnet/box1')
    expect(resolveNodePath(stack, '../out1')).toBe('/stage1/out1')
    expect(resolveNodePath(stack, '../../global1')).toBe('/global1')
  })

  it('绝对路径原样返回（含规范化）', () => {
    expect(resolveNodePath(stack, '/stage1/scope_1')).toBe('/stage1/scope_1')
  })

  it('relativeNodePath：从当前容器到目标节点的相对路径', () => {
    expect(relativeNodePath(stack, '/stage1/sopnet/box1')).toBe('box1')
    expect(relativeNodePath(stack, '/stage1/out1')).toBe('../out1')
  })

  it('反例：.. 越过根 → 报错，不静默钳到根', () => {
    expect(() => resolveNodePath([], '../x')).toThrow()
  })
})

describe('兼容锁：老图节点零改', () => {
  // 用户真实图节点 id 全是合法段（无分隔符），派生不写回、不改 id
  const REAL_IDS = ['scope_1', 'ops_1', 'wq_vault', 'canvas-board', 'my.hello']

  it('真实节点 id 全部合法，派生路径不改写 id', () => {
    for (const id of REAL_IDS) {
      const p = nodePathOf([], id)
      expect(isNodePath(p)).toBe(true)
      expect(p.endsWith('/' + id)).toBe(true)
    }
  })

  it('路径是纯派生：同一 id 链两次调用结果一致，无隐藏状态', () => {
    expect(nodePathOf(['a', 'b'], 'c')).toBe(nodePathOf(['a', 'b'], 'c'))
  })
})
