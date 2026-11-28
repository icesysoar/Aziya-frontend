/* voice-local-worker.js — 本地 SenseVoice 推理工作进程（照 dsh 的 inference.ts）。
 *
 * 为什么另起一个 Worker：sherpa-onnx 的 decode 是同步原生调用，一段 10 秒录音会把
 * Node 主线程整个按住 —— 后端要同时伺候流式聊天与界面轮询，不能被它拖住。
 *
 * 协议：主线程 postMessage({ id, wav, language })；这里回 { id, ok, text, audioSeconds, inferenceSeconds }
 * 或 { id, ok:false, error }。模型路径由 workerData 给入，进程生命周期内只加载一次。
 */
import { parentPort, workerData } from 'node:worker_threads'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const sherpa = require('sherpa-onnx-node')

const { model, tokens, vad } = workerData
const THREADS = 2
const SEGMENT_SECONDS = 30
const VAD_THRESHOLD = 0.5
const MIN_SPEECH_SECONDS = 0.25
const MIN_SILENCE_SECONDS = 0.35
const ONSET_PADDING_SECONDS = 0.2
const SAMPLE_RATE = 16000
const WINDOW = 512

const nativeConfig = {
  featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
  modelConfig: {
    senseVoice: { model, language: 'auto', useInverseTextNormalization: 1 },
    tokens,
    numThreads: THREADS,
    provider: 'cpu',
    debug: 0,
  },
}

let recognizer
let detector
try {
  recognizer = new sherpa.OfflineRecognizer(nativeConfig)
  detector = new sherpa.Vad({
    sileroVad: {
      model: vad,
      threshold: VAD_THRESHOLD,
      minSilenceDuration: MIN_SILENCE_SECONDS,
      minSpeechDuration: MIN_SPEECH_SECONDS,
      maxSpeechDuration: SEGMENT_SECONDS,
      windowSize: WINDOW,
    },
    sampleRate: SAMPLE_RATE,
    numThreads: THREADS,
    provider: 'cpu',
    debug: 0,
  }, SEGMENT_SECONDS + MIN_SILENCE_SECONDS + 1)
} catch (e) {
  parentPort.postMessage({ ready: false, error: `本地模型加载失败：${e && e.message ? e.message : String(e)}` })
}

if (parentPort) parentPort.postMessage({ ready: true })

/** WAV 头自证：只吃 16k 单声道 16bit（我们的录音链路固定产出这一种） */
function wavCheck(bytes) {
  if (bytes.length < 45) throw new Error('这段音频太短（不是有效 WAV）')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3])
  const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11])
  if (riff !== 'RIFF' || wave !== 'WAVE') throw new Error('这段音频不是 WAV')
  let offset = 12
  let sampleRate = 0
  let channels = 0
  let bits = 0
  let dataOffset = -1
  let dataLength = 0
  while (offset + 8 <= bytes.length) {
    const id = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3])
    const size = view.getUint32(offset + 4, true)
    if (id === 'fmt ') {
      channels = view.getUint16(offset + 10, true)
      sampleRate = view.getUint32(offset + 12, true)
      bits = view.getUint16(offset + 22, true)
    } else if (id === 'data') {
      dataOffset = offset + 8
      dataLength = Math.min(size, bytes.length - dataOffset)
      break
    }
    offset += 8 + size + (size % 2)
  }
  if (dataOffset < 0) throw new Error('WAV 里没有 data 段')
  if (sampleRate !== SAMPLE_RATE || channels !== 1 || bits !== 16) {
    throw new Error(`录音格式不对（${sampleRate}Hz / ${channels}声道 / ${bits}bit），应为 16000Hz 单声道 16bit`)
  }
  return { dataOffset, dataLength }
}

function transcribe(bytes, language) {
  const { dataOffset, dataLength } = wavCheck(bytes)
  const view = new DataView(bytes.buffer, bytes.byteOffset + dataOffset, dataLength)
  const samples = Float32Array.from({ length: Math.floor(dataLength / 2) }, (_, i) => view.getInt16(i * 2, true) / 32768)
  const started = Date.now()
  nativeConfig.modelConfig.senseVoice.language = language || 'auto'
  recognizer.setConfig(nativeConfig)
  detector.reset()
  const texts = []
  const onsetPadding = Math.round(ONSET_PADDING_SECONDS * SAMPLE_RATE)
  let first = true
  const drain = () => {
    while (!detector.isEmpty()) {
      const segment = detector.front(false)
      let speech = segment.samples
      if (first) {
        first = false
        const from = Math.max(0, segment.start - onsetPadding)
        if (from < segment.start) {
          const restored = new Float32Array(segment.start - from + speech.length)
          restored.set(samples.subarray(from, segment.start))
          restored.set(speech, segment.start - from)
          speech = restored
        }
      }
      const stream = recognizer.createStream()
      stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples: speech })
      recognizer.decode(stream)
      texts.push(String(recognizer.getResult(stream).text || '').trim())
      detector.pop()
    }
  }
  for (let offset = 0; offset < samples.length; offset += WINDOW) {
    detector.acceptWaveform(samples.subarray(offset, offset + WINDOW))
    drain()
  }
  detector.flush()
  drain()
  return {
    text: texts.filter(Boolean).join(' ').trim(),
    audioSeconds: samples.length / SAMPLE_RATE,
    inferenceSeconds: (Date.now() - started) / 1000,
  }
}

parentPort.on('message', (msg) => {
  const { id, wav, language } = msg || {}
  try {
    const bytes = new Uint8Array(wav)
    const out = transcribe(bytes, language)
    parentPort.postMessage({ id, ok: true, ...out })
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: e && e.message ? e.message : String(e) })
  }
})
