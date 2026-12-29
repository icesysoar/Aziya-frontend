export interface SimulationClock {
  readonly fps: number
  readonly frame: number
  readonly time: number
  advance(frames?: number): number
  reset(frame?: number): void
}

export interface SimulationClockOptions {
  readonly fps?: number
  readonly startFrame?: number
}

/** Deterministic frame clock. All state changes are explicit; no timers or host APIs. */
export function createSimulationClock(options: SimulationClockOptions = {}): SimulationClock {
  const fps = options.fps ?? 60
  let frame: number = options.startFrame ?? 0
  const requireInteger = (value: number, name: string, minimum: number) => {
    if (!Number.isInteger(value) || value < minimum) throw new RangeError(name + ' must be an integer >= ' + minimum)
  }
  requireInteger(fps, 'fps', 1)
  requireInteger(frame, 'startFrame', 0)
  const clock: SimulationClock = {
    fps,
    get frame() { return frame },
    get time() { return frame / fps },
    advance(frames = 1) {
      requireInteger(frames, 'frames', 0)
      frame += frames
      return frame
    },
    reset(nextFrame = 0) {
      requireInteger(nextFrame, 'frame', 0)
      frame = nextFrame
    },
  }
  return clock
}

function selftest(): void {
  const clock = createSimulationClock({ fps: 30 })
  if (clock.frame !== 0 || clock.time !== 0) throw new Error('clock must start at frame 0')
  clock.advance(10)
  if (Number(clock.frame) !== 10) throw new Error('advance failed: frame=' + clock.frame)
  if (Math.abs(clock.time - 10 / 30) > Number.EPSILON) throw new Error('time mismatch: ' + clock.time)
  const shifted = createSimulationClock({ fps: 24, startFrame: 6 })
  shifted.reset(3)
  shifted.advance(2)
  if (shifted.frame !== 5 || Math.abs(shifted.time - 5 / 24) > Number.EPSILON) throw new Error('reset failed')
  const reject = (fn: () => void, label: string) => {
    try { fn(); } catch (e) { if (e instanceof RangeError) return; }
    throw new Error('expected RangeError: ' + label)
  }
  reject(() => createSimulationClock({ fps: 0 }), 'fps')
  reject(() => createSimulationClock({ startFrame: -1 }), 'startFrame')
  reject(() => clock.advance(-1), 'advance')
  reject(() => clock.reset(1.5), 'reset')
  console.log('frames=' + clock.frame)
}

if (typeof process !== 'undefined' && process.argv?.includes('--selftest')) {
  selftest()
}
