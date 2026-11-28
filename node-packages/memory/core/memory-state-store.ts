/**
 * memory-state-store.ts — 「曾是 mock 进程内存、重启即丢」诸域的统一落盘层：每域一个 data/memory-state/<domain>.json
 * （global-models / mcp / plugins / cron-jobs / verify-cases / verify-runs / swarm-boards / channel-delegations / takeover-state / takeover-registry）。
 * 语义（对齐 workflow-store + 「没有与坏了必须分开」）：盘上有可解析文档 → 文档即真相源；文档不存在（首启）→ 用调用方种子播种并立即落盘；
 * 文档坏/读不动 → **绝不覆写**（会把暂时坏掉的真档灭成种子），种子只作本次内存工作值，该域进隔离、persistState 拒写并大声报。
 * tmp+rename 原子写（崩在中间不留半截 JSON）。
 */

import fs from 'node:fs'
import pathMod from 'node:path'
// ：坏档/读不动必须与「没有」分开 —— 复用 agent-store 那份四态读（不重造解析器，§0 硬规则 2）
import { readJsonDoc, describeJsonDoc } from '../../agent/core/agent-store.ts'
import { writeAtomic } from '../../../src/core-atomic-write.ts'
/**
 * 隔离名单（）：开机读到 corrupt/unreadable 的 memory-state 文档，其文件路径进这里。
 * `persistState` 对名单内的文件一律拒写 —— 坏档原样留在盘上等人来修，绝不被一次「默认值写回」灭掉
 * （与 agent-store「坏档即整户停写」同源）。键用 file 全路径：同目录树内不同域互不影响。
 */
const quarantined = new Set<string>()

/** 域名 → 文件名（白名单直用，防穿越） */
function stateFileName(domain: string): string {
  if (!/^[a-z0-9-]{1,64}$/.test(domain)) throw new Error('非法域名(仅 a-z0-9-): ' + domain)
  return domain + '.json'
}

/**
 * 开机加载：可解析且有内容的文档 → 文档为准；**真的没有文档**（或退化档 `null`）→ 播种 seed 并立即落盘；
 * 坏档 / 读不动 → **不覆写盘上那份**，返回 seed 只作本次内存工作值，并把该文件挂进隔离
 * （之后 `persistState` 对它拒写）。返回最终值（引用即文档对象本身，调用方后续原地改写 + persistState 写回）。
 */
export function loadOrSeedState(dir: string, domain: string, seed: any): any {
  const file = pathMod.join(dir, stateFileName(domain))
  const doc = readJsonDoc(file)
  if (doc.status === 'ok') {
    if (doc.value !== null && doc.value !== undefined) return doc.value
    // 合法但为 null/undefined 的退化档 → 当作首启补种（沿用旧口对 null 的处理，不是灭档）
  } else if (doc.status !== 'missing') {
    // corrupt / unreadable：文件在（或读不上来），绝不覆写。seed 只活在本进程内存里，
    // 该文件进隔离 ⇒ 任何写回都拒（见 quarantined），坏档原样留盘等人修。
    quarantined.add(file)
    console.error('[mock] memory-state ' + domain + ' 文档异常，已隔离并停用写入：' + describeJsonDoc(file, doc))
    return seed
  }
  // 到这里只剩「没有文档」或「退化档」：正常播种并落盘
  fs.mkdirSync(dir, { recursive: true })
  writeAtomic(file, JSON.stringify(seed, null, 2))
  return seed
}

/**
 * 纯读（不播种）：文档不存在 / 读不出 / 坏 JSON ⇒ 返回 undefined，**一个字节都不写**。
 * 为什么要有这一条而不只用 `loadOrSeedState`：那张表在「没人登记过」时的正确答案就是空，
 * 而 `loadOrSeedState` 会为此在盘上新建一个文档 —— 于是任何一次**读**（包括单测里的读）
 * 都往数据目录拉了一个文件。读路径不该制造盘上状态（§1.6 的同族：没做过的事不许留下做过的气味）。
 */
export function readState(dir: string, domain: string): any {
  try {
    const v = JSON.parse(fs.readFileSync(pathMod.join(dir, stateFileName(domain)), 'utf-8'))
    return v === null || v === undefined ? undefined : v
  } catch { return undefined }
}

/** 变更后写回（调用方各 mutation 路由收口处一行调用；域名非法=编程错误必抛，磁盘异常只吼不崩） */
export function persistState(dir: string, domain: string, value: any): void {
  const file = pathMod.join(dir, stateFileName(domain))
  if (quarantined.has(file)) {
    // 隔离中的坏档：拒写。把默认值/空表覆盖上去就是灭档（）—— 宁可这份改动不落盘，
    // 也不动那份仍在盘上、只是暂时坏掉、等人来修的真档。
    console.error('[mock] memory-state ' + domain + ' 处于隔离(坏档待修)，已拒绝写回：' + file)
    return
  }
  try {
    fs.mkdirSync(dir, { recursive: true })
    writeAtomic(file, JSON.stringify(value, null, 2))
  } catch (e) {
    console.error('[mock] memory-state 落盘失败 ' + domain + ':', String(e))
  }
}

/**
 * （数据本地化收尾）：文档背书的 get/set/delete 三口索引 ——
 * 形状兼容裸 Map 的既有调用点（调用方零改动换芯），底层即落盘文档本身：
 *   get    返回文档内引用（调用方可原地改写；改后须显式 flush() 收口）
 *   set    写文档 + flush（序列化比对未变不写盘）
 *   delete 删键 + flush
 * 开机语义同 loadOrSeedState：可解析文档 → 真相源；**没有文档** → 空 {} 播种落盘；
 * 坏 / 读不动 → 进隔离，`set`/`flush` 走的 `persistState` 对它拒写（不覆写坏档）。
 */
export function docBackedIndex<T>(dir: string, domain: string): {
  get(scope: string): T | undefined
  set(scope: string, val: T): void
  delete(scope: string): void
  /** 原地改写 get 拿到的引用后，用它把变更落到盘（比对未变不写） */
  flush(): void
} {
  const doc = loadOrSeedState(dir, domain, {}) as Record<string, T>
  let last = JSON.stringify(doc)
  const flush = (): void => {
    const json = JSON.stringify(doc)
    if (json === last) return
    last = json
    persistState(dir, domain, doc)
  }
  return {
    get(scope: string) {
      return doc[scope]
    },
    set(scope: string, val: T): void {
      doc[scope] = val
      flush()
    },
    delete(scope: string): void {
      delete doc[scope]
      flush()
    },
    flush,
  }
}

/**
 * 开机清理原子写残留：递归扫 root（= data/）整棵树，只删匹配 `*.tmp-<pid>-<ts>`
 * 模式的文件（tmp+rename 被进程强杀留下的半截临时件，正常文档零风险）。
 * 现存实例：agents/<id>/config.json.tmp-*、channels/c2.json.tmp-* 等。返回删除数。
 */
export function cleanTmpRemnants(root: string): number {
  let n = 0
  const walk = (d: string) => {
    let names: string[]
    try { names = fs.readdirSync(d) } catch { return }
    for (const f of names) {
      const full = pathMod.join(d, f)
      let st = null
      try { st = fs.statSync(full) } catch { continue }
      if (st.isDirectory()) { walk(full); continue }
      if (!/\.tmp-\d+-\d+$/.test(f)) continue
      try { fs.rmSync(full); n++ } catch { /* 被占用则跳过 */ }
    }
  }
  walk(root)
  return n
}
