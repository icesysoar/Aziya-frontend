// core-data-carrier.selftest.mjs — asCarrier 兼容层自测（T5 验收）。
// 裸数组 → 载体（detail 空、point 放数组项）；载体原样返回；非法值 → null。
import { asCarrier, isDataCarrier } from './core-data-carrier.ts'

function fail(msg) {
  console.error('asCarrier selftest FAILED: ' + msg)
  process.exit(1)
}

const raw = [{ a: 1 }, { a: 2 }]
const wrapped = asCarrier(raw)
if (!wrapped || !isDataCarrier(wrapped)) fail('array not wrapped into carrier')
if (JSON.stringify(wrapped.levels.detail) !== '{}') fail('detail must be empty')
if (wrapped.levels.point[0].value.a !== 1 || wrapped.levels.point[1].value.a !== 2) fail('point items mismatch')

const carrierObj = { __carrier__: 'aziya.geo.v1', levels: { point: { 0: { P: [1, 2, 3] } } } }
if (asCarrier(carrierObj) !== carrierObj) fail('carrier must be returned as-is (same reference)')

for (const bad of [null, undefined, 0, 'x', {}, { a: 1 }]) {
  if (asCarrier(bad) !== null) fail('invalid value must be null: ' + String(bad))
}
const empty = asCarrier([])
if (!empty || !isDataCarrier(empty) || Object.keys(empty.levels.detail).length !== 0) fail('empty array should wrap with empty detail')

console.log('asCarrier=ok')
