/**
 * browser-node-crypto-stub.ts — node:crypto 的浏览器构建垫片（2026-11-21）。
 * 背景：第十三笔把 51 个扁平包纳入编译清单后，若干包经 import 链把 node:crypto
 * 拖进前端 chunk（如 chat-dialog → src/ts/agent → agent-store → kb-knowledge-store）。
 * vite 对 node: 内建走 __vite-browser-external，named import 直接构建失败。
 * 本垫片提供同步 createHash('sha1'|'sha256'|'md5'→sha1 退化) 的纯 JS 实现，
 * 仅满足浏览器构建形状与轻量哈希用途（文档指纹/文件名防撞），非密码学安全。
 * 项目口径：浏览器侧新代码一律用 Web Crypto，别再新增 node:crypto 依赖。
 */

/** 纯 JS SHA-1（同步）。实现：标准 FIPS 180-1，输入按 UTF-8 字节处理。 */
function sha1Bytes(bytes: Uint8Array): Uint8Array {
  const ml = bytes.length
  const withLen = ml + 9
  const padded = new Uint8Array(Math.ceil(withLen / 64) * 64)
  padded.set(bytes)
  padded[ml] = 0x80
  const bitLenHi = Math.floor((ml * 8) / 0x100000000)
  const bitLenLo = (ml * 8) >>> 0
  const dv = new DataView(padded.buffer)
  dv.setUint32(padded.length - 8, bitLenHi)
  dv.setUint32(padded.length - 4, bitLenLo)
  let h0 = 0x67452301, h1 = 0xEFCDAB89, h2 = 0x98BADCFE, h3 = 0x10325476, h4 = 0xC3D2E1F0
  const w = new Uint32Array(80)
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4)
    for (let i = 16; i < 80; i++) {
      const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]
      w[i] = ((x << 1) | (x >>> 31)) >>> 0
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4
    for (let i = 0; i < 80; i++) {
      let f = 0, k = 0
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5A827999 }
      else if (i < 40) { f = b ^ c ^ d; k = 0x6ED9EBA1 }
      else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8F1BBCDC }
      else { f = b ^ c ^ d; k = 0xCA62C1D6 }
      const tmp = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) >>> 0
      e = d; d = c; c = ((b << 30) | (b >>> 2)) >>> 0; b = a; a = tmp
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0
  }
  const out = new Uint8Array(20)
  const odv = new DataView(out.buffer)
  odv.setUint32(0, h0); odv.setUint32(4, h1); odv.setUint32(8, h2); odv.setUint32(12, h3); odv.setUint32(16, h4)
  return out
}

/** 纯 JS SHA-256（同步）。实现：标准 FIPS 180-4。 */
function sha256Bytes(bytes: Uint8Array): Uint8Array {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ])
  const ml = bytes.length
  const padded = new Uint8Array(Math.ceil((ml + 9) / 64) * 64)
  padded.set(bytes)
  padded[ml] = 0x80
  const dv = new DataView(padded.buffer)
  dv.setUint32(padded.length - 8, Math.floor((ml * 8) / 0x100000000))
  dv.setUint32(padded.length - 4, (ml * 8) >>> 0)
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
  const w = new Uint32Array(64)
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4)
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3)
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7]
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const ch = (e & f) ^ (~e & g)
      const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (S0 + maj) >>> 0
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0
  }
  const out = new Uint8Array(32)
  const odv = new DataView(out.buffer)
  for (let i = 0; i < 8; i++) odv.setUint32(i * 4, H[i])
  return out
}

function toHex(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += b.toString(16).padStart(2, '0')
  return s
}

class HashStub {
  private algo: string
  private chunks: Uint8Array[] = []
  private length = 0
  constructor(algo: string) { this.algo = algo.toLowerCase() }
  update(data: unknown): this {
    if (typeof data === 'string') {
      this.chunks.push(new TextEncoder().encode(data))
    } else if (data instanceof Uint8Array) {
      this.chunks.push(data)
    } else if (data && typeof (data as ArrayBuffer).byteLength === 'number') {
      this.chunks.push(new Uint8Array(data as ArrayBuffer))
    }
    for (const c of this.chunks) this.length += c.length
    if (this.chunks.length > 1) {
      const merged = new Uint8Array(this.length)
      let off = 0
      for (const c of this.chunks) { merged.set(c, off); off += c.length }
      this.chunks = [merged]
    }
    return this
  }
  digest(_encoding?: string): string {
    const all = this.chunks[0] ?? new Uint8Array(0)
    const bytes = this.algo === 'sha256' ? sha256Bytes(all) : sha1Bytes(all)
    return toHex(bytes)
  }
}

export function createHash(algo: string): HashStub {
  return new HashStub(algo)
}

const self = { createHash }
export default self
