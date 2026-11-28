/* voice-tts-worker.js — 本地朗读工作进程（sherpa-onnx OfflineTts + MeloTTS zh_en）。
 *
 * 独立 Worker 的理由与 ASR 那边相同：原生合成是同步调用，一段三秒的语音会让 Node
 * 主线程停住十秒。模型只加载一次；主线程把一段文本交进来，这里回 Float32 采样。
 * `dictDir` 是 MeloTTS 的 jieba 词典目录（JS 绑定里叫 dictDir，不是 dataDir）。
 */
import { parentPort, workerData } from 'node:worker_threads'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const sherpa = require('sherpa-onnx-node')
const { model, lexicon, tokens, dictDir } = workerData

let tts
try {
  tts = new sherpa.OfflineTts({
    model: {
      vits: { model, lexicon, tokens, dictDir },
      numThreads: 6,
      provider: 'cpu',
      debug: 0,
    },
    maxNumSentences: 1,
  })
  parentPort.postMessage({ ready: true, sampleRate: tts.sampleRate })
} catch (e) {
  parentPort.postMessage({ ready: false, error: `本地朗读模型加载失败：${e && e.message ? e.message : String(e)}` })
}

parentPort.on('message', (msg) => {
  const { id, text, speed } = msg || {}
  try {
    const audio = tts.generate({ text: String(text || ''), sid: 0, speed: Number(speed) || 1 })
    const samples = audio.samples
    const copy = new Float32Array(samples.length)
    copy.set(samples)
    parentPort.postMessage({ id, ok: true, samples: copy, sampleRate: audio.sampleRate }, [copy.buffer])
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: e && e.message ? e.message : String(e) })
  }
})
