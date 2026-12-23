// vitest.setup.ts — 单测全局准备（2026-11-22 建；2026-12-22 补 localStorage）：Node 22.4+ 自带 localStorage 全局，Node 26 起它在没给 --localstorage-file 时是个 undefined 占位；vitest 铺 jsdom 全局时按「Node 已有的键跳过」处理 ⇒ jsdom 那份永远搬不过来 ⇒ 渲染级用例在 import 期就炸 "Cannot read properties of undefined (reading 'getItem')"；这里自备一份最小 Web Storage（getItem/setItem/removeItem/key/length/clear），每个测试文件一份、互不串。

const store = new Map<string, string>()

function makeStorage(): Storage {
  return {
    get length() { return store.size },
    key: (index: number) => [...store.keys()][index] ?? null,
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => { store.set(key, String(value)) },
    removeItem: (key: string) => { store.delete(key) },
    clear: () => { store.clear() },
  } as Storage
}

// 只在真缺时补：带着 --localstorage-file 跑时用 Node 原生那份，别覆盖。
if (!globalThis.localStorage) {
  Object.defineProperty(globalThis, 'localStorage', { value: makeStorage(), configurable: true, writable: true })
}

export {}
