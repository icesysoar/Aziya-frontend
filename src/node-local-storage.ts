/**
 * node-local-storage.ts — Node 宿主的 localStorage 垫片（后端跑节点执行器时用）
 * ============================================================================
 * 后端 Node 环境没有 localStorage：`wq-blueprint/state.ts` 的 readWqState/writeWqState
 * 依赖它，缺失时其内部 try/catch 会**静默吞错** ⇒ STATE 回写失效（MCP 整链 round 不 +1，
 * 表现为「跑了但没记账」）。垫片把键映射到 data/ui-state.json 同一真相源，前端刷新即可见。
 *
 * 语义要求：**每个操作都现读盘 → 改 → 写回**（走 ui-state-doc 的 mutateUiStateDoc）。
 * 早先这里持有进程启动快照 cache 并整档写回，会把 boot 之后 PUT /api/ui-state 写入的
 * drafts / favorites / usage 一并回退 —— 丢数据且不报错。
 *
 * 只在 globalThis 尚无 localStorage 时安装，且幂等。
 */
import { mutateUiStateDoc, readUiStateDoc } from './ui-state-doc.ts'
export function installNodeLocalStorageShim(): void {
  if (typeof globalThis.localStorage !== 'undefined') return
  const keys = (): string[] => Object.keys(readUiStateDoc())
  globalThis.localStorage = {
    getItem: (k: string) => {
      const v = readUiStateDoc()[k]
      return v === undefined ? null : String(v)
    },
    setItem: (k: string, v: string) => { mutateUiStateDoc((doc) => { doc[k] = String(v) }) },
    removeItem: (k: string) => { mutateUiStateDoc((doc) => { delete doc[k] }) },
    clear: () => { mutateUiStateDoc((doc) => { for (const k of Object.keys(doc)) delete doc[k] }) },
    key: (i: number) => keys()[i] ?? null,
    get length() { return keys().length },
  } as unknown as Storage
}

/** 垫片是否已在位（供能力体检/测试断言用） */
