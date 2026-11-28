/**
 * qrcode.d.ts — `qrcode` 包（^1.5.4）只带 CommonJS 实现，没带类型声明。
 * 盘上唯一的消费者是 `mock/bridge-wechat.ts` 的 `QRCode.toDataURL`（2026-10-31 实测：
 * 全仓没有一处 `toCanvas` 调用，参照物 WechatQrcodeOverlay 已不在），
 * 所以这里只声明**真被用到**的方法；多声明一格 = 让一个没人验过的签名看起来可用。
 */
declare module 'qrcode' {
  export interface QrcodeRenderOptions {
    width?: number
    margin?: number
    color?: { dark?: string; light?: string }
    errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H'
  }
  /** 后端把登录链接编成一张 data URL（参照物 wechat-login.ts 用的就是这一件） */
  export function toDataURL(text: string, options?: QrcodeRenderOptions): Promise<string>
  const QRCode: { toDataURL: typeof toDataURL }
  export default QRCode
}
