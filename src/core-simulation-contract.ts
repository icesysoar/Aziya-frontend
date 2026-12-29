/** 普通对象且有自身 frame 键、值为有限非负整数（0 合法）时，判别为模拟数据。 */
export function isSimulationData(v: unknown): v is { frame: number; [key: string]: unknown } {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v)
  if (proto !== Object.prototype && proto !== null) return false
  if (!Object.prototype.hasOwnProperty.call(v, "frame")) return false
  const frame = (v as Record<string, unknown>).frame
  return typeof frame === "number" && Number.isSafeInteger(frame) && frame >= 0
}

/** 模拟数据的显示描述：帧号 + 非空数据字段名（忽略空串、纯空白、null、undefined）。 */
export type SimulationDisplay = {
  kind: 'simulation'
  frame: number
  fields: string[]
}

export function simulationDisplay(v: unknown): SimulationDisplay | null {
  if (!isSimulationData(v)) return null
  const fields = Object.keys(v)
    .filter((k) => k !== 'frame')
    .filter((k) => {
      const value = (v as Record<string, unknown>)[k]
      if (value === null || value === undefined) return false
      if (typeof value === 'string' && value.trim() === '') return false
      return true
    })
    .sort()
  return { kind: 'simulation', frame: v.frame, fields }
}


type Check = [name: string, value: unknown, expected: boolean]
const checks: Check[] = [
  ['valid frame 0', { frame: 0 }, true],
  ['valid positive frame', { frame: 12, values: [1, 2] }, true],
  ['null prototype with frame', Object.assign(Object.create(null), { frame: 3 }), true],
  ['frame property inherited only', Object.create({ frame: 1 }), false],
  ['missing frame', { values: [1, 2] }, false],
  ['null', null, false],
  ['undefined', undefined, false],
  ['string', 'frame', false],
  ['number', 0, false],
  ['array', [0], false],
  ['string frame', { frame: '12' }, false],
  ['fractional frame', { frame: 1.5 }, false],
  ['negative frame', { frame: -1 }, false],
  ['NaN frame', { frame: Number.NaN }, false],
  ['infinite frame', { frame: Number.POSITIVE_INFINITY }, false],
  ['undefined frame', { frame: undefined }, false],
  ['boolean frame', { frame: true }, false],
  ['boxed numeric frame', { frame: new Number(1) }, false],
  ['nested frame only', { values: { frame: 1 } }, false],
  ['Date', new Date(0), false],
  ['Map', new Map([['frame', 1]]), false],
  ['simulation flag without frame', { __simulation__: true }, false],
]

if (process.argv.includes("--selftest")) {
  const failed = checks.filter(([, value, expected]) => {
    try {
      return isSimulationData(value) !== expected
    } catch {
      return true
    }
  })
  if (failed.length) {
    console.error('sim=fail: ' + failed.map(([name]) => name).join(', '))
    process.exitCode = 1
  } else {
    console.log('sim=ok')
  }
}

type DisplayCheck = [name: string, value: unknown, expected: unknown]
const displayChecks: DisplayCheck[] = [
  ['frame 0', { frame: 0 }, { kind: 'simulation', frame: 0, fields: [] }],
  ['frame 12 with values', { frame: 12, values: [1, 2] }, { kind: 'simulation', frame: 12, fields: ['values'] }],
  ['sorted keys', { frame: 2, b: 1, a: 2 }, { kind: 'simulation', frame: 2, fields: ['a', 'b'] }],
  ['ignores nullish non-frame', { frame: 1, a: null, b: undefined }, { kind: 'simulation', frame: 1, fields: [] }],
  ['blank strings are not display fields', { frame: 1, a: '', b: '   ' }, { kind: 'simulation', frame: 1, fields: [] }],
  ['keeps numeric/boolean/object fields', { frame: 1, n: 0, flag: false, obj: {} }, { kind: 'simulation', frame: 1, fields: ['flag', 'n', 'obj'] }],
  ['missing frame is not simulation', { values: [1, 2] }, null],
  ['null', null, null],
  ['undefined', undefined, null],
  ['array', [0], null],
  ['string frame', { frame: '12' }, null],
  ['negative frame', { frame: -1 }, null],
]

if (process.argv.includes("--selftest")) {
  const failed = displayChecks.filter(([, value, expected]) => {
    try {
      return JSON.stringify(simulationDisplay(value)) !== JSON.stringify(expected)
    } catch {
      return true
    }
  })
  if (failed.length) {
    console.error('display=fail: ' + failed.map(([name]) => name).join(', '))
    process.exitCode = 1
  } else {
    console.log('display=ok')
  }
}
