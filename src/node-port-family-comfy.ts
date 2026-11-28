/**
 * port-family-comfy.ts — ComfyUI 那 15 型的族表（零依赖叶子，唯一真相源）
 * ============================================================================
 * 为什么单独一个文件：那 15 型是 `registerComfyPortTypes()` **运行期**注入 PORT_TYPES 的
 * （comfyui-port-types.ts 还反过来 import port-types.ts，所以 port-types 不能去 import 它 —— 成环）。
 * 于是任何"没跑过注入"的消费者读 familyOf() 都会拿到兜底的 'V'：
 *   MODEL / CLIP / VAE 这些明明是引用句柄（R），静态视角下却全被归成载荷 ——
 *   单测、后端、以及注入完成之前的第一次渲染，都在这个坑里。
 * 本文件就是那个"注入之前也答得出"的那一份。COMFY_PORT_META 里声明的 family
 * 必须与这里逐条相等，由 port-family-slots.test.ts ⑦ 双向对账钉住（不留第二套说法）。
 */

export type ComfyFamily = 'V' | 'R' | 'S' | 'K'

export const COMFY_PORT_FAMILIES: Record<string, ComfyFamily> = {
  // 引用句柄：要经 loader / Resolve 才变成载荷，不能当数据转换
  MODEL: 'R',
  CLIP: 'R',
  VAE: 'R',
  QWENLLAMA: 'R',
  TE_SPEED_VOSR2_MODEL: 'R',
  TE_SPEED_VOSR2_SETTINGS: 'R',
  // 载荷：中间张量与像素/音视频，被消费、被转换
  LATENT: 'V',
  IMAGE: 'V',
  CONDITIONING: 'V',
  MASK: 'V',
  NOISE: 'V',
  SAMPLER: 'V',
  SIGMAS: 'V',
  AUDIO: 'V',
  VIDEO: 'V',
}

/** 查某个 ComfyUI 型的族；不是 Comfy 型时返回 undefined（交给调用方继续查主表） */
export function comfyFamilyOf(type: string): ComfyFamily | undefined {
  return COMFY_PORT_FAMILIES[String(type || '')]
}
