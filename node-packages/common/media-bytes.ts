/**
 * common/media-bytes.ts — 字节 → base64 的**那一份**跨运行时写法
 * ============================================================================
 * 为什么要有这一份：`prompt-enhancer` 那颗图像推理在**两侧**都要把 /media/inputs 的图读成
 * dataURL —— 浏览器侧（画布点运行）与后端侧（机器面 /api/run/workflow、cron 调度、外部 agent）。
 * 原实现走 `blob()` + `FileReader`，而 `FileReader` **在 Node 里根本不存在**（实测
 * `typeof globalThis.FileReader === 'undefined'`），于是后端那一跑永远读不到图，
 * 报的还是「/media/inputs 无此文件」—— 文件明明在（同一 URL 带凭据 curl 回 200 / 1.9MB）。
 * 一个运行时缺的 API 被当成「数据不存在」报出去，就是这一族「报错说假话」的形状。
 *
 * 仓里此前有三份同样的 `toBase64`（`compositor/comp-png.ts`、`krea2-blueprint` 与
 * `minimax-h3-blueprint` 的 `comfyui-adapter.ts`，两份还字节相同）。上一轮立这一份时那三处
 * 各自带自己的 PNG 编解码上下文，当时没动它们。2026-10-30 复核：那两只 adapter 的副本与本文件
 * **逐字同体**、且全仓没有一把锁断言它们的内容 ⇒ 已经收进来（两边改成 import 这一份）。
 * 只剩 `compositor/comp-png.ts` 那一格：它对外叫 `bytesToBase64`、少 Buffer 那一支（只走 btoa），
 * 换名与换实现都属改公开出口，留在那只包里由它的域自己定。
 */
export function toBase64(bytes: Uint8Array): string {
  // Buffer 优先：后端那侧它是现成的，且比拼字符串再 btoa 省一次全量拷贝
  const buf = (globalThis as Record<string, unknown>).Buffer as
    | { from: (data: Uint8Array) => { toString(enc: string): string } }
    | undefined
  if (buf) return buf.from(bytes).toString('base64')
  let bin = ''
  // 分块 32K：一次 `String.fromCharCode(...bytes)` 在 1.9MB 的图上是按参数个数爆栈
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(bin)
}

/** 字节 + MIME → dataURL（空 MIME 不许冒充 image/*，交调用方判） */
export function toDataUrl(bytes: Uint8Array, mime: string): string {
  return `data:${mime};base64,${toBase64(bytes)}`
}
