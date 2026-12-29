import { createHash } from 'node:crypto'

export interface FrameCacheKeyInput {
  readonly nodeId: string
  readonly frame: number
  readonly fingerprint: string
}

/** Stable content-addressed key for one node at one frame. */
export function frameCacheKey(input: FrameCacheKeyInput): string {
  const { nodeId, frame, fingerprint } = input
  if (typeof nodeId !== 'string' || nodeId.length === 0) {
    throw new RangeError('nodeId must be a non-empty string')
  }
  if (!Number.isSafeInteger(frame) || frame < 0) {
    throw new RangeError('frame must be an integer >= 0')
  }
  if (typeof fingerprint !== 'string' || fingerprint.length === 0) {
    throw new RangeError('fingerprint must be a non-empty string')
  }
  const payload = JSON.stringify([nodeId, frame, fingerprint])
  const digest = createHash('sha256').update(payload).digest('hex')
  return 'frame:' + digest
}

export interface FrameCacheStore {
  get(key: string): unknown
  set(key: string, value: unknown): void
}

export interface FrameCacheReadResult {
  readonly key: string
  readonly data: unknown
}

function createMemoryFrameCacheStore(): FrameCacheStore {
  const entries = new Map<string, unknown>()
  return {
    get: (key) => entries.get(key),
    set: (key, value) => { entries.set(key, value) },
  }
}

export function writeFrame(
  store: FrameCacheStore,
  input: FrameCacheKeyInput,
  data: unknown,
): string {
  const key = frameCacheKey(input)
  store.set(key, data)
  return key
}

export function readFrame(
  store: FrameCacheStore,
  input: FrameCacheKeyInput,
): FrameCacheReadResult | undefined {
  const key = frameCacheKey(input)
  const data = store.get(key)
  return data === undefined ? undefined : { key, data }
}

function selftest(): void {
  const base = frameCacheKey({ nodeId: 'node-a', frame: 7, fingerprint: 'fp-1' })
  if (frameCacheKey({ nodeId: 'node-a', frame: 7, fingerprint: 'fp-1' }) !== base) throw new Error('determinism failed')
  const variants: FrameCacheKeyInput[] = [
    { nodeId: 'node-b', frame: 7, fingerprint: 'fp-1' },
    { nodeId: 'node-a', frame: 8, fingerprint: 'fp-1' },
    { nodeId: 'node-a', frame: 7, fingerprint: 'fp-2' },
  ]
  if (new Set([base, ...variants.map(frameCacheKey)]).size !== 4) throw new Error('components must change key')
  const reject = (fn: () => void, label: string) => {
    try { fn(); } catch (e) { if (e instanceof RangeError) return; }
    throw new Error('expected RangeError: ' + label)
  }
  reject(() => frameCacheKey({ nodeId: '', frame: 0, fingerprint: 'fp' }), 'empty nodeId')
  reject(() => frameCacheKey({ nodeId: 'n', frame: -1, fingerprint: 'fp' }), 'negative frame')
  reject(() => frameCacheKey({ nodeId: 'n', frame: 1.5, fingerprint: 'fp' }), 'fractional frame')
  reject(() => frameCacheKey({ nodeId: 'n', frame: Number.NaN, fingerprint: 'fp' }), 'NaN frame')
  reject(() => frameCacheKey({ nodeId: 'n', frame: 0, fingerprint: '' }), 'empty fingerprint')

  const store = createMemoryFrameCacheStore()
  const frame7 = { nodeId: 'node-a', frame: 7, fingerprint: 'fp-1' }
  const frame8 = { nodeId: 'node-a', frame: 8, fingerprint: 'fp-1' }
  if (readFrame(store, frame7) !== undefined) throw new Error('missing frame must be undefined')
  const payload7 = { values: [1, 2, 3] }
  const payload8 = { values: [4, 5, 6] }
  if (writeFrame(store, frame7, payload7) !== base) throw new Error('write must use frameCacheKey')
  if (readFrame(store, frame7)?.data !== payload7) throw new Error('frame 7 data mismatch')
  writeFrame(store, frame8, payload8)
  if (readFrame(store, frame7)?.data !== payload7) throw new Error('frame 7 overwritten by frame 8')
  if (readFrame(store, frame8)?.data !== payload8) throw new Error('frame 8 data mismatch')
  const injectable = createMemoryFrameCacheStore()
  if (readFrame(injectable, frame7) !== undefined) throw new Error('injectable store must be isolated')
  writeFrame(injectable, frame7, payload7)
  if (injectable.get(base) !== payload7) throw new Error('injectable store did not receive keyed data')
  console.log('cache=ok')
  console.log('frameCache=ok')
}

if (typeof process !== 'undefined' && process.argv?.includes('--selftest')) {
  selftest()
}
