/**
 * stream-text.ts — 打字期间那一份正文怎么变成 HTML（只此一处）
 * 为什么单独一片叶子：流式每两帧就要重算一次，若走 markdown 解析是 O(n²)，
 * 长回复的观感从「逐字」退化成「一段一段蹦」（用户 2026-10-25 报的第一条）。
 * 所以打字期间只做转义 + 换行 + 尾部光标，收尾（streaming 翻 false）才解析一次 markdown。
 * 转义必须在最前面：没转义就等于把模型吐的 `<img onerror=…>` 直接塞进 v-html。
 */

/** 打字中的光标（宿主样式负责闪；这里只管位置：紧跟文字尾部，不另起一行） */
export const STREAM_CURSOR = '<span class="cap-chat-dialog__cursor" aria-hidden="true"></span>'

export function liveHtml(content: unknown, cursorHtml: string = STREAM_CURSOR): string {
  const raw = typeof content === 'string' ? content : ''
  if (!raw) return ''
  const esc = raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return esc.replace(/\n/g, '<br>') + cursorHtml
}
