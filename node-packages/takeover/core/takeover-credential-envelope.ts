/**
 * credential-envelope.ts — 凭据信封（EvoX A5 → ，2026-10-25）。
 *
 * 为什么要有：providers.json 的 api_key 与 global-models.json 的 search.api_key 此前**明文进盘**
 * （2026-10-25 实证）。的掩码只防「摘要携带真值 / 占位回写覆盖」，不防盘上泄露 ——
 * 备份、同步盘、截图日志扫到这份 JSON 就是裸密钥。本文件是 server 侧唯一的加密封装：
 * AES-256-GCM + 本地主密钥文件，落盘一律信封、进内存一律明文（调用方无感）。
 *
 * 边界（诚实）：主密钥与密文同在一个隐私根 ⇒ 防的是「单文件被拷走/被扫」的浅层泄露，
 * 不防全盘拿走（那需要 OS 级密钥如 Electron safeStorage，而本 server 是独立 node 进程拿不到）。
 *
 * 行为裁定三条：
 * ① 存量明文兼容 —— 读到不带 `enc:v1:` 前缀的值 = 旧档明文，原样进内存，下次落盘自动变信封；
 * ② 主密钥坏/读不动 = **不静默重生成**（那等于把所有旧密文判死刑还不吭声），改为大声 warn 后
 *    本轮直通明文（照 tmp-gc 那条的宪法精神：报出来，继续开机；密钥坏 ≠ 后端起不来）；
 * ③ 信封解不开（密钥换了/密文被改）= fail-closed 回空串 —— 绝不把解不出的乱码当密钥用。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
/** 信封前缀 + 版本。判「这个值是不是信封」只认它。 */
export const ENVELOPE_PREFIX = 'enc:v1:'

export function isEnvelope(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(ENVELOPE_PREFIX)
}

/** 主密钥文件名（放 settings/，与 providers.json 同目录不同名 —— 换目录不换判据）。 */
export const CREDENTIAL_MASTER_KEY_FILE = 'credential-master.key'

/**
 * 读主密钥，没有就生成一个（32 字节随机，0o600）。读不动/坏了 ⇒ null（调用方直通明文并 warn）。
 * 返回 null 时 seal/open 全部退化为恒等 —— 「报出来，继续开机」。
 */
export function loadOrCreateMasterKey(settingsDir: string): Buffer | null {
  const file = path.join(settingsDir, CREDENTIAL_MASTER_KEY_FILE)
  try {
    if (fs.existsSync(file)) {
      const raw = fs.readFileSync(file)
      if (raw.length === 32) return raw
      console.warn('[credential] 主密钥文件长度不对（期望 32 字节），本轮凭据直通明文：' + file)
      return null
    }
    if (!fs.existsSync(settingsDir)) fs.mkdirSync(settingsDir, { recursive: true })
    const key = crypto.randomBytes(32)
    fs.writeFileSync(file, key, { mode: 0o600 })
    return key
  } catch (e) {
    console.warn('[credential] 主密钥读/生成失败，本轮凭据直通明文：' + String((e as Error)?.message || e))
    return null
  }
}

/**
 * 明文 → 信封。空串不加密（「没配密钥」不是机密）；key=null（主密钥坏）恒等直通。
 */
export function sealSecret(plain: string, key: Buffer | null): string {
  if (!plain) return ''
  if (!key) return plain
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return ENVELOPE_PREFIX + [iv.toString('base64'), tag.toString('base64'), ct.toString('base64')].join('.')
}

/**
 * 盘上值 → 内存明文。
 * - 非信封（存量明文）⇒ null：调用方按旧档原样收，落盘时自动升级成信封；
 * - 信封且解开 ⇒ 明文；信封但解不开 ⇒ ''（fail-closed，宁缺勿错）；
 * - 空串原样（''）。
 */
export function openSecret(value: string, key: Buffer | null): string | null {
  if (value === '' || value === undefined || value === null) return value === '' ? '' : null
  if (!isEnvelope(value)) return null
  if (!key) return ''
  try {
    const [ivB64, tagB64, ctB64] = value.slice(ENVELOPE_PREFIX.length).split('.')
    if (!ivB64 || !tagB64 || !ctB64) return ''
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'))
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
    return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8')
  } catch {
    return ''
  }
}
