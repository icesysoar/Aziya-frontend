// hpe-density.ts — 参数面板（Houdini Parameter Editor）密度档的唯一出处
// 票 10A：两档 = 紧凑 compact（行高 token --hpe-row-h，默认）/ 舒适 comfortable（--hpe-row-h-comfort）。
// 档位词、持久化键、读写与切换只认本文件；渲染器只接 density prop，不自己碰 localStorage。
export type HpeDensity = 'compact' | 'comfortable'

export const HPE_DENSITY_STORAGE_KEY = 'aziya.hpe.density.v1'

export function normalizeHpeDensity(raw: unknown): HpeDensity {
  return raw === 'comfortable' ? 'comfortable' : 'compact'
}

export function toggleHpeDensity(density: HpeDensity): HpeDensity {
  return density === 'compact' ? 'comfortable' : 'compact'
}

interface DensityStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function defaultStorage(): DensityStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

/** 读档：未存过 / 无存储环境（测试、SSR）/ 存了脏值 ⇒ 一律紧凑档 */
export function loadHpeDensity(storage?: DensityStorage | null): HpeDensity {
  const box = storage === undefined ? defaultStorage() : storage
  if (!box) return 'compact'
  try {
    return normalizeHpeDensity(box.getItem(HPE_DENSITY_STORAGE_KEY))
  } catch {
    return 'compact'
  }
}

/** 写档：存储不可用（隐私模式等）静默不炸，档位仍在内存里生效 */
export function saveHpeDensity(density: HpeDensity, storage?: DensityStorage | null): void {
  const box = storage === undefined ? defaultStorage() : storage
  if (!box) return
  try {
    box.setItem(HPE_DENSITY_STORAGE_KEY, normalizeHpeDensity(density))
  } catch {
    /* 存储不可写不阻断界面 */
  }
}
