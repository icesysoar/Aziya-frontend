/**
 * image-tools.ts — 图像读取工具（platform-08-1 V8，对齐 dsh tool-fs 的 read_image）
 * ============================================================================
 * `read_image` 读本地图片（PNG/JPEG/WebP/GIF），以 data URL 附加进工具结果 →
 * 经 agent-loop 转成 OpenAI 多模态 content parts 回灌给模型（视觉模型才能"看到"图）。
 *
 * 诚实边界：
 *   - 仅校验**魔数**（PNG/JPEG/GIF/WebP），不做解码 —— 坏图会原样送达，由视觉模型端报错。
 *   - 纯文本模型收到 image part 的行为由 provider 决定（多数忽略或报错）—— 工具描述已告知。
 *   - 上限 5MB（base64 后 ~6.7MB，超出即拒绝，防撑爆上下文）。
 */

import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
const MAX_IMAGE_BYTES = 5 * 1024 * 1024

/** 魔数嗅探（避免依赖扩展名 —— 模型经常给错后缀） */
function sniffMime(buf: Buffer): string | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.length >= 6 && buf.toString('ascii', 0, 3) === 'GIF') return 'image/gif'
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  return null
}

/** 解析相对路径 → 相对会话工作目录（沙箱根），并做穿越校验 */
async function resolveUnderCwd(input: string, cwd?: string): Promise<string> {
  const path = await import('node:path')
  if (path.isAbsolute(input)) return input
  const base = cwd || process.cwd()
  const resolved = path.resolve(base, input)
  if (!resolved.startsWith(path.resolve(base))) throw new Error(`路径越出会话工作目录：${input}`)
  return resolved
}

/** read_image — 读取图片并作为多模态附件回灌 */
export const readImageTool: AgentTool = {
  name: 'read_image',
  description:
    'Read a local image file (PNG/JPEG/WebP/GIF, max 5MB) and attach it to the conversation. ' +
    'Vision-capable models can see the image; text-only models may ignore or reject it.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: '图片路径（相对路径以会话工作目录为根）' },
    },
    required: ['path'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const input = String(args.path || '').trim()
    if (!input) throw new Error('path 不能为空')
    const fsp = await import('node:fs/promises')
    const resolved = await resolveUnderCwd(input, ctx?.cwd)
    const buf = await fsp.readFile(resolved)
    if (buf.length > MAX_IMAGE_BYTES) {
      throw new Error(`图片过大：${(buf.length / 1024 / 1024).toFixed(1)}MB（上限 5MB）— ${resolved}`)
    }
    const mime = sniffMime(buf)
    if (!mime) throw new Error(`不支持的图片格式（仅 PNG/JPEG/WebP/GIF，按魔数识别）— ${resolved}`)
    return {
      path: resolved,
      mime,
      bytes: buf.length,
      // agent-loop 的 executeToolCall 识别 __image → 转成 content parts 回灌（文本模型由 provider 兜底）
      __image: `data:${mime};base64,${buf.toString('base64')}`,
    }
  },
}
