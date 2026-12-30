// T9 烟雾/火焰/轴体视图：三轴（会话/工作区/时间）可渲染视图描述契约。
import { describe, expect, it } from 'vitest'
import { writeAttribute } from './core-data-carrier.ts'
import { advect_density_frames } from './core-field-solver.ts'
import { events_to_carrier } from './core-particle-schema.ts'
import {
  SMOKE_FLAME_AXES_VERSION,
  renderSmokeFlameAxes,
  type SmokeFlameAxesView,
} from './ui-particle-viewport.ts'

const FIXED_EVENTS = [
  { kind: 'session', session: 's-alpha', workspace: 'ws-main', step: 0, weight: 1, P: [-1, 0, 0], attention: 0.3 },
  { kind: 'context', session: 's-alpha', workspace: 'ws-main', step: 0, weight: 2, P: [-0.5, 0.4, 0] },
  { kind: 'input', session: 's-beta', workspace: 'ws-lab', step: 0, weight: 1.5, P: [0.5, -0.5, 0], attention: 0.9 },
  { kind: 'tool', session: 's-beta', workspace: 'ws-lab', step: 1, weight: 1, P: [0.9, 0.2, 0], heat: 0.6 },
]

function fixedInput() {
  const carrier = events_to_carrier(FIXED_EVENTS, { workflow: 'evox', now: 1000, step: 0 })
  // T3 归一只写 ParticlePointAttributes；会话/工作区/热源/步序由上游写入 point 层扩展属性
  for (let i = 0; i < FIXED_EVENTS.length; i++) {
    const ev = FIXED_EVENTS[i]
    for (const key of ['session', 'workspace', 'attention', 'heat', 'step'] as const) {
      if (ev[key] !== undefined) writeAttribute(carrier, 'point', i, key, ev[key])
    }
  }
  const frames = advect_density_frames(carrier, 2, 0.25, {
    width: 8,
    height: 6,
    wind: [0.4, 0.2],
  })
  return { carrier, frames }
}

describe('ui-particle-viewport::renderSmokeFlameAxes 三轴视图契约', () => {
  it('固定输入产出稳定的三轴视图快照（1 项快照匹配）', () => {
    const { carrier, frames } = fixedInput()
    const view = renderSmokeFlameAxes({ carrier, frames })
    expect(view.version).toBe(SMOKE_FLAME_AXES_VERSION)
    expect(JSON.stringify(view, null, 2)).toMatchInlineSnapshot(`
      "{
        "version": "smoke-flame-axes.v1",
        "axes": {
          "session": {
            "key": "session",
            "label": "会话",
            "ticks": [
              {
                "value": "s-alpha",
                "label": "s-alpha",
                "position": 0.25
              },
              {
                "value": "s-beta",
                "label": "s-beta",
                "position": 0.75
              }
            ]
          },
          "workspace": {
            "key": "workspace",
            "label": "工作区",
            "ticks": [
              {
                "value": "ws-lab",
                "label": "ws-lab",
                "position": 0.25
              },
              {
                "value": "ws-main",
                "label": "ws-main",
                "position": 0.75
              }
            ]
          },
          "time": {
            "key": "time",
            "label": "时间",
            "ticks": [
              {
                "value": 0,
                "label": "step:0",
                "position": 0.166667
              },
              {
                "value": 1,
                "label": "step:1",
                "position": 0.5
              },
              {
                "value": 2,
                "label": "step:2",
                "position": 0.833333
              }
            ]
          }
        },
        "samples": [
          {
            "session": "s-alpha",
            "workspace": "ws-lab",
            "step": 0,
            "u": 0.25,
            "v": 0.25,
            "smokeDensity": 0,
            "flameDensity": 0,
            "smokeIntensity": 0,
            "flameIntensity": 0,
            "smokeToken": "smoke.none",
            "flameToken": "flame.none"
          },
          {
            "session": "s-alpha",
            "workspace": "ws-main",
            "step": 0,
            "u": 0.25,
            "v": 0.75,
            "smokeDensity": 0,
            "flameDensity": 0,
            "smokeIntensity": 0,
            "flameIntensity": 0,
            "smokeToken": "smoke.none",
            "flameToken": "flame.none"
          },
          {
            "session": "s-beta",
            "workspace": "ws-lab",
            "step": 0,
            "u": 0.75,
            "v": 0.25,
            "smokeDensity": 0,
            "flameDensity": 0,
            "smokeIntensity": 0,
            "flameIntensity": 0,
            "smokeToken": "smoke.none",
            "flameToken": "flame.none"
          },
          {
            "session": "s-beta",
            "workspace": "ws-main",
            "step": 0,
            "u": 0.75,
            "v": 0.75,
            "smokeDensity": 0,
            "flameDensity": 0,
            "smokeIntensity": 0,
            "flameIntensity": 0,
            "smokeToken": "smoke.none",
            "flameToken": "flame.none"
          },
          {
            "session": "s-alpha",
            "workspace": "ws-lab",
            "step": 1,
            "u": 0.25,
            "v": 0.25,
            "smokeDensity": 0,
            "flameDensity": 0,
            "smokeIntensity": 0,
            "flameIntensity": 0,
            "smokeToken": "smoke.none",
            "flameToken": "flame.none"
          },
          {
            "session": "s-alpha",
            "workspace": "ws-main",
            "step": 1,
            "u": 0.25,
            "v": 0.75,
            "smokeDensity": 0.0732,
            "flameDensity": 0.0035,
            "smokeIntensity": 0.4529,
            "flameIntensity": 0.0145,
            "smokeToken": "smoke.mid",
            "flameToken": "flame.warm"
          },
          {
            "session": "s-beta",
            "workspace": "ws-lab",
            "step": 1,
            "u": 0.75,
            "v": 0.25,
            "smokeDensity": 0.0168,
            "flameDensity": 0.1413,
            "smokeIntensity": 0.1037,
            "flameIntensity": 0.5807,
            "smokeToken": "smoke.low",
            "flameToken": "flame.hot"
          },
          {
            "session": "s-beta",
            "workspace": "ws-main",
            "step": 1,
            "u": 0.75,
            "v": 0.75,
            "smokeDensity": 0.0188,
            "flameDensity": 0.0949,
            "smokeIntensity": 0.1165,
            "flameIntensity": 0.3898,
            "smokeToken": "smoke.low",
            "flameToken": "flame.warm"
          },
          {
            "session": "s-alpha",
            "workspace": "ws-lab",
            "step": 2,
            "u": 0.25,
            "v": 0.25,
            "smokeDensity": 0,
            "flameDensity": 0,
            "smokeIntensity": 0,
            "flameIntensity": 0,
            "smokeToken": "smoke.none",
            "flameToken": "flame.none"
          },
          {
            "session": "s-alpha",
            "workspace": "ws-main",
            "step": 2,
            "u": 0.25,
            "v": 0.75,
            "smokeDensity": 0.1617,
            "flameDensity": 0.0077,
            "smokeIntensity": 1,
            "flameIntensity": 0.0316,
            "smokeToken": "smoke.high",
            "flameToken": "flame.warm"
          },
          {
            "session": "s-beta",
            "workspace": "ws-lab",
            "step": 2,
            "u": 0.75,
            "v": 0.25,
            "smokeDensity": 0.0303,
            "flameDensity": 0.2433,
            "smokeIntensity": 0.1876,
            "flameIntensity": 1,
            "smokeToken": "smoke.low",
            "flameToken": "flame.hot"
          },
          {
            "session": "s-beta",
            "workspace": "ws-main",
            "step": 2,
            "u": 0.75,
            "v": 0.75,
            "smokeDensity": 0.0356,
            "flameDensity": 0.1925,
            "smokeIntensity": 0.2202,
            "flameIntensity": 0.7913,
            "smokeToken": "smoke.low",
            "flameToken": "flame.hot"
          }
        ],
        "markers": [
          {
            "session": "s-alpha",
            "workspace": "ws-main",
            "step": 0,
            "sourceStep": 0,
            "pointIndex": 0,
            "label": "session:1292554784",
            "kind": "session",
            "weight": 1,
            "intensity": 0.3,
            "token": "smoke"
          },
          {
            "session": "s-alpha",
            "workspace": "ws-main",
            "step": 0,
            "sourceStep": 0,
            "pointIndex": 1,
            "label": "context:3345242526",
            "kind": "context",
            "weight": 2,
            "intensity": 0.65,
            "token": "smoke"
          },
          {
            "session": "s-beta",
            "workspace": "ws-lab",
            "step": 0,
            "sourceStep": 0,
            "pointIndex": 2,
            "label": "input:3040079326",
            "kind": "input",
            "weight": 1.5,
            "intensity": 0.9,
            "token": "flame"
          },
          {
            "session": "s-beta",
            "workspace": "ws-lab",
            "step": 1,
            "sourceStep": 1,
            "pointIndex": 3,
            "label": "tool:3409340807",
            "kind": "tool",
            "weight": 1,
            "intensity": 0.6,
            "token": "flame"
          }
        ],
        "totals": {
          "smoke": 7.65,
          "flame": 4.92,
          "frames": 3,
          "points": 4
        },
        "semanticTokens": {
          "smoke": "smoke",
          "flame": "flame",
          "sessionAxis": "axis.session",
          "workspaceAxis": "axis.workspace",
          "timeAxis": "axis.time"
        }
      }"
    `)
  })

  it('纯函数、确定性、无 DOM 副作用：不改入参且同输入逐字节一致', () => {
    const { carrier, frames } = fixedInput()
    const before = JSON.stringify({ carrier, frames })
    const once: SmokeFlameAxesView = renderSmokeFlameAxes({ carrier, frames })
    const twice = renderSmokeFlameAxes({ carrier, frames })
    expect(JSON.stringify({ carrier, frames })).toBe(before)
    expect(JSON.stringify(once)).toBe(JSON.stringify(twice))
    expect(typeof document).toBe('undefined')
    expect(once.samples).toHaveLength(
      once.axes.session.ticks.length * once.axes.workspace.ticks.length * once.axes.time.ticks.length,
    )
    for (const cell of once.samples) {
      expect(cell.smokeIntensity).toBeGreaterThanOrEqual(0)
      expect(cell.smokeIntensity).toBeLessThanOrEqual(1)
      expect(cell.flameIntensity).toBeGreaterThanOrEqual(0)
      expect(cell.flameIntensity).toBeLessThanOrEqual(1)
      expect(cell.u).toBeGreaterThan(0)
      expect(cell.u).toBeLessThan(1)
      expect(cell.v).toBeGreaterThan(0)
      expect(cell.v).toBeLessThan(1)
    }
  })

  it('三轴刻度由粒子属性与求解帧推导，热源标记落在对应会话/工作区/时间格', () => {
    const { carrier, frames } = fixedInput()
    const view = renderSmokeFlameAxes({ carrier, frames })
    expect(view.axes.session.ticks.map((t) => t.value)).toEqual(['s-alpha', 's-beta'])
    expect(view.axes.workspace.ticks.map((t) => t.value)).toEqual(['ws-lab', 'ws-main'])
    expect(view.axes.time.ticks.map((t) => t.value)).toEqual([0, 1, 2])
    expect(view.markers).toHaveLength(FIXED_EVENTS.length)
    expect(view.markers.map((m) => m.token)).toEqual(['smoke', 'smoke', 'flame', 'flame'])
    expect(view.totals.points).toBe(FIXED_EVENTS.length)
    expect(view.totals.frames).toBe(frames.length)
    expect(view.totals.smoke).toBeGreaterThan(0)
    expect(view.totals.flame).toBeGreaterThan(0)
  })

  it('颜色仅以语义 token 名表达，不含硬编码色值或私有 CSS token', () => {
    const { carrier, frames } = fixedInput()
    const view = renderSmokeFlameAxes({ carrier, frames })
    expect(view.semanticTokens).toEqual({
      smoke: 'smoke',
      flame: 'flame',
      sessionAxis: 'axis.session',
      workspaceAxis: 'axis.workspace',
      timeAxis: 'axis.time',
    })
    expect(JSON.stringify(view)).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|--[a-z]/i)
    expect(new Set(view.samples.map((s) => s.smokeToken)).size).toBeGreaterThan(0)
    expect(new Set(view.samples.map((s) => s.flameToken)).size).toBeGreaterThan(0)
  })

  it('空输入与无显式轴属性时结构完整、回落到默认轴且不抛错', () => {
    const empty = renderSmokeFlameAxes({})
    expect(empty.axes.session.ticks.map((t) => t.value)).toEqual(['session:default'])
    expect(empty.axes.workspace.ticks.map((t) => t.value)).toEqual(['workspace:default'])
    expect(empty.axes.time.ticks.map((t) => t.value)).toEqual([0])
    expect(empty.samples).toHaveLength(1)
    expect(empty.markers).toEqual([])
    expect(empty.totals).toEqual({ smoke: 0, flame: 0, frames: 1, points: 0 })

    const carrier = events_to_carrier([{ kind: 'context', content: 'memo' }])
    const derived = renderSmokeFlameAxes({ carrier })
    expect(derived.axes.session.ticks.map((t) => t.value)).toEqual(['session:default'])
    expect(derived.markers).toHaveLength(1)
    expect(derived.markers[0].token).toBe('smoke')
  })

  it('非法输入明确报错，不静默产出错误视图', () => {
    expect(() => renderSmokeFlameAxes(null as unknown as Record<string, unknown>)).toThrow()
    expect(() => renderSmokeFlameAxes({ carrier: { levels: {} } as never })).toThrow()
    expect(() => renderSmokeFlameAxes({ frames: [{ width: 2, height: 2, smoke: [0], flame: [0, 0, 0, 0] }] })).toThrow()
  })
})
