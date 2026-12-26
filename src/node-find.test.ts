import { describe, expect, it } from 'vitest'
import {
  nextMatchIndex,
  parseFindQuery,
  quickNavigateCandidates,
  runFindQuery,
  type FindFilter,
} from './node-find.ts'

const nodes = [
  { id: 'n1', type: '合并', data: { title: 'geo1', widgetValues: { count: 3, file: '$F.exr', note: 'geo' }, muted: true } },
  { id: 'n2', type: 'pure.date-format', data: { title: 'geo2', widgetValues: { count: 12, file: 'out.png' }, warning: true } },
  { id: 'n3', type: '决策循环', data: { title: 'LooP', widgetValues: { count: 'ch("n1")', label: 'hello' }, subgraph: { nodes: [] } } },
  { id: 'n4', type: 'nt', data: { title: '旁支', widgetValues: {}, display: true, comment: '说明' } },
]

describe('Find 搜索语法（find.txt）', () => {
  it('裸词按名字子串；引号精确名；类型前缀', () => {
    expect(runFindQuery(nodes, { text: 'geo' }).map((r) => r.id)).toEqual(['n1', 'n2'])
    expect(runFindQuery(nodes, { text: '"geo2"' }).map((r) => r.id)).toEqual(['n2'])
    expect(runFindQuery(nodes, { text: "'pure" }).map((r) => r.id)).toEqual(['n2'])
  })

  it('+flag / -flag 状态与状态前缀', () => {
    expect(runFindQuery(nodes, { text: '+template' }).map((r) => r.id)).toEqual(['n1'])
    expect(runFindQuery(nodes, { text: '-warning' }).map((r) => r.id)).toEqual(['n1', 'n3', 'n4'])
    expect(runFindQuery(nodes, { text: '+disp' }).map((r) => r.id)).toEqual(['n4'])
    expect(runFindQuery(nodes, { text: '+comment' }).map((r) => r.id)).toEqual(['n4'])
  })

  it('原始参数 / 求值参数 / 通配符', () => {
    expect(runFindQuery(nodes, { text: 'count=3' }).map((r) => r.id)).toEqual(['n1'])
    expect(runFindQuery(nodes, { text: 'count:>5' }).map((r) => r.id)).toEqual(['n2'])
    expect(runFindQuery(nodes, { text: 'file~=$F*' }).map((r) => r.id)).toEqual(['n1'])
    expect(runFindQuery(nodes, { text: 'count=ch*' }).map((r) => r.id)).toEqual(['n3'])
    expect(runFindQuery(nodes, { text: 'label:~=hell*' }).map((r) => r.id)).toEqual(['n3'])
  })

  it('布尔 & | NOT 括号与隐式与；大小写忽略', () => {
    expect(runFindQuery(nodes, { text: 'geo2 | 旁支' }).map((r) => r.id)).toEqual(['n2', 'n4'])
    expect(runFindQuery(nodes, { text: 'geo & +warning' }).map((r) => r.id)).toEqual(['n2'])
    expect(runFindQuery(nodes, { text: 'geo NOT +warning' }).map((r) => r.id)).toEqual(['n1'])
    expect(runFindQuery(nodes, { text: '(geo2 | 旁支) & +display' }).map((r) => r.id)).toEqual(['n4'])
    expect(runFindQuery(nodes, { text: 'loop', ignoreCase: true }).map((r) => r.id)).toEqual(['n3'])
    expect(runFindQuery(nodes, { text: 'loop' }).length).toBe(0)
  })

  it('过滤条件：name / type / raw / evaluated / parameterState / state，all 与 any', () => {
    const all: FindFilter[] = [
      { type: 'evaluatedParameter', key: 'count', op: '>=', value: '5' },
    ]
    expect(runFindQuery(nodes, { filters: all }).map((r) => r.id)).toEqual(['n2'])
    expect(runFindQuery(nodes, { filters: [
      { type: 'rawParameter', key: 'file', op: '~=', value: '*$F*' },
      { type: 'state', state: 'display', on: true },
    ], join: 'any' }).map((r) => r.id)).toEqual(['n1', 'n4'])
    expect(runFindQuery(nodes, { filters: [{ type: 'parameterState', state: 'hasExpression' }] }).map((r) => r.id)).toEqual(['n1', 'n3'])
    expect(runFindQuery(nodes, { filters: [{ type: 'parameterState', state: 'offDefault' }] }).map((r) => r.id)).toEqual(['n4'])
    expect(runFindQuery(nodes, { filters: [{ type: 'type', pattern: 'pure.*' }, { type: 'name', pattern: 'geo*' }] }).map((r) => r.id)).toEqual(['n2'])
    expect(parseFindQuery('')).toBeNull()
  })

  it('上下个匹配在结果里循环', () => {
    expect(nextMatchIndex(3, -1, 1)).toBe(0)
    expect(nextMatchIndex(3, 0, 1)).toBe(1)
    expect(nextMatchIndex(3, 2, 1)).toBe(0)
    expect(nextMatchIndex(3, 0, -1)).toBe(2)
    expect(nextMatchIndex(0, 0, 1)).toBe(-1)
  })
})

describe('Quick Navigate 候选（find.txt:5-27）', () => {
  it('前缀优先、类型兜底、容器标记、界面伪节点排除', () => {
    const list = [
      { id: 'a', type: '合并', data: { title: 'geo2' } },
      { id: 'b', type: '合并', data: { title: 'geo' } },
      { id: 'c', type: '决策循环', data: { title: 'LooP', subgraph: {} } },
      { id: 'subgraph_io_in_1', type: '连入', data: { title: '连入', interface: true } },
    ]
    expect(quickNavigateCandidates(list, 'geo').map((c) => c.name)).toEqual(['geo', 'geo2'])
    expect(quickNavigateCandidates(list, 'lo').map((c) => [c.name, c.container])).toEqual([['LooP', true]])
    expect(quickNavigateCandidates(list, '连入')).toEqual([])
    expect(quickNavigateCandidates(list, '合并').map((c) => c.id)).toEqual(['a', 'b'])
    expect(quickNavigateCandidates(list, '/geo2').map((c) => c.id)).toEqual(['a'])
    expect(quickNavigateCandidates(list, '').length).toBe(3)
  })
})
