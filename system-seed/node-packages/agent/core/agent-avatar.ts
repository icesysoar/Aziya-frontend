/**
 * agent-avatar.ts — 头像取值/渲染唯一入口（）
 * ============================================================================
 * 背景：头像此前以 **base64 dataURL 字符串**存在 `agent.yuan` 里，并被同时写进
 * `data/agents.json` 与 `data/agent-configs.json` 两份 → 配置膨胀（实测
 * `agent-configs.json` 114KB，单头像 22–33KB × 2 份 × 4 助手）、不可缓存、不可校验。
 *
 * 现在：头像落盘为真图片文件，助手头像 `.aziya/agents/<id>/avatar-<hash8>.jpg`、
 * 真人头像 `.aziya/media/user/avatar-<hash8>.jpg`（2026-10-04 迁入隐私根；对外 URL 仍是
 * `/media/agents/<id>/…` 与 `/media/user/…`，物理根由 `mediaPhysicalRoot` 按首段分派），
 * `agent.yuan` 只存**根相对路径** `/media/...`（不存绝对 URL —— 端口可变，写死必失效，
 * 见 `src/config.ts` 连接配置单一真相源）。
 *
 * 四条取值形态（`agent.yuan` 的合法值）：
 *   1. `/media/...`      → 本应用落盘图片，渲染时拼 httpBase + token（见 resolveAvatarSrc）
 *   2. `data:image/...`  → 未迁移的存量 base64（兼容读，迁移脚本负责转文件）
 *   3. `http(s)://...`   → 外链图片
 *   4. 其他任意短文本      → 当「文字头像」渲染（emoji / 单字）
 */
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
import { MEDIA_URL_PREFIX } from '../../../src/core-runtime-data.ts'
/** 本应用落盘媒体的路径前缀（与 mock/runtime-data.ts 的 MEDIA_URL_PREFIX 对齐） */

/** 是否为落盘媒体路径 */
function isMediaAvatar(v: unknown): boolean {
  return typeof v === 'string' && v.trim().startsWith(MEDIA_URL_PREFIX)
}

/** 是否应作为 `<img src>` 渲染（而非文字头像） */
export function isAvatarImage(v: unknown): boolean {
  const s = String(v ?? '').trim()
  if (!s) return false
  return s.startsWith(MEDIA_URL_PREFIX) || /^(data:image\/|https?:\/\/|blob:)/.test(s)
}

/**
 * `agent.yuan` → 可直接喂给 `<img src>` 的地址。
 * `/media/...` 形态拼上 `httpBase` 与 `?token=`（`<img>` 无法带 Authorization 头，
 * 后端 `authTokenFromReq` 支持查询参数通道），其余形态原样返回。
 */
export function resolveAvatarSrc(v: unknown): string {
  const s = String(v ?? '').trim()
  if (!s || !isMediaAvatar(s)) return s
  const cfg = buildConnectionConfig()
  const sep = s.includes('?') ? '&' : '?'
  return `${cfg.httpBase}${s}${sep}token=${encodeURIComponent(cfg.token || '')}`
}

/** 文字头像只取首字符（emoji 安全：按码点切） */
export function avatarLetter(name: unknown, fallback = 'A'): string {
  const s = String(name ?? '').trim()
  if (!s) return fallback
  return Array.from(s)[0] || fallback
}

/**
 * 是否为「文字头像」（形态 4：emoji / 单字）。判据 = 非图片形态 **且** 是短文本：
 * 含路径分隔符或超过 4 个码点的串不是谁起的名字，而是历史脏数据（如早期把相对路径
 * 当 URL 存进来的 `/a/b.png`），必须回落到名称首字，不能直接当头像渲染。
 */
function isAvatarText(v: unknown): boolean {
  const s = String(v ?? '').trim()
  if (!s || isAvatarImage(s)) return false
  if (/[\\/]/.test(s) || s.length > 16) return false
  return Array.from(s).length <= 4
}

/**
 * 头像降级字符（所有表面共用，避免各处再写一套「有 yuan 就不出字」的分支）：
 * 图片形态 → 空串（调用方出 `<img>`）；文字头像 → 该文本首字符；其余 → 名称首字符。
 */
export function avatarLetterFor(value: unknown, name: unknown, fallback = 'A'): string {
  if (isAvatarImage(value)) return ''
  const s = String(value ?? '').trim()
  if (s && isAvatarText(s)) return avatarLetter(s, fallback)
  return avatarLetter(name, fallback)
}
