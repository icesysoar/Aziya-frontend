/**
 * channels-store.ts — 群聊频道落盘存储层（mock/server.ts 接线，本层可单测）
 * ============================================================================
 * 数据本地化 Phase D（用户「数据都用本地」）：群聊 channels（含消息/成员/
 * 设置/pinned）此前是 server.ts 内存 seed，mock 重启即丢全部聊天。升级为：
 *   data/channels/<cid>.json   每频道一个文档（channel 对象原样：messages 全量）
 * 开机语义（与 workflow-store「目录即真相」一致）：
 *   目录不存在或无任何文档 → 用代码 seed（首次运行）；
 *   目录已有文档        → 文档就是真相源（seed 不再注入 —— 用户删掉的种子频道
 *                          重启后不会复活）。
 * ticker 主动插话在请求周期外直改 ch.messages → 接线侧用 createChannelFlusher
 * 定时差量刷盘（内容序列化比对，未变不写）。文件名走白名单防穿越。
 */

import fs from 'node:fs'
import pathMod from 'node:path'
// 原子写那一句只有一份：./atomic-write.ts（tmp 命名 .tmp-<pid>-<ts> 是各 store 跳半截产物认的那一种）
import { writeAtomic } from '../../../src/core-atomic-write.ts'
import { safeFileSegment } from '../../../src/core-fs-segment.ts'
/** 频道 id → 文件名（白名单直用；不命中走 base64url 编码防 `..`/分隔符穿越） */
export function channelFileNameOf(id: string): string {
  return safeFileSegment(id) + '.json'
}


/** 开机加载：有文档 → 文档为真相源；无文档/目录不存在 → 回 seed（首次运行） */
export function loadChannelsFrom<T extends { id?: string }>(dir: string, seed: T[]): T[] {
  const out: T[] = []
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) {
      // 只认 .json（刷盘中途的 `x.json.tmp-<pid>-<ts>` 天然不以 .json 结尾，不在此读）。
      // ⚠ 这里曾按 `_` 前缀跳过，而 channelFileNameOf 给非白名单 id（中文名、带点、超 64
      // 字符）生成的正是 `_enc_<base64url>.json` —— 写进去读不回来，那条频道当场可见可
      // 发言、重启后整条连同消息静默消失（文件还在盘上）。身份以文档里的 id 为准，与文件名无关。
      if (!f.endsWith('.json')) continue
      try {
        const c = JSON.parse(fs.readFileSync(pathMod.join(dir, f), 'utf-8'))
        if (c && typeof c === 'object' && typeof c.id === 'string' && Array.isArray(c.messages)) out.push(c)
      } catch { /* 坏文件跳过 */ }
    }
  }
  return out.length ? out : seed
}

/** 频道删除时移除其文档（幂等） */
export function deleteChannelDoc(dir: string, id: string): void {
  try {
    fs.rmSync(pathMod.join(dir, channelFileNameOf(id)), { force: true })
  } catch { /* 不存在即成功 */ }
}

/**
 * 定时差量刷盘器（ticker 请求外写入的兜底通道）：
 * 逐频道序列化比对上次快照，只写变化项；内存里消失的频道同步删除文档
 * （DELETE /api/channels/:name 后数组即真相）。
 */
export function createChannelFlusher(dir: string) {
  const snapshot = new Map<string, string>()
  return {
    // 2026-10-06 合并修复：参数从 {id?: string} 放宽为带索引签名交集 —— 运行时本就
    // JSON.stringify 整对象持久化（name/messages 一直在盘上），旧签名把主线测试的
    // 字面量实参判成多余属性（typecheck 红）。行为零变化，类型对齐事实。
    flush(channels: Array<{ id?: string } & Record<string, unknown>>) {
      const seen = new Set<string>()
      for (const ch of channels || []) {
        if (!ch || typeof ch.id !== 'string' || !ch.id) continue
        seen.add(ch.id)
        const json = JSON.stringify(ch)
        if (snapshot.get(ch.id) === json) continue
        fs.mkdirSync(dir, { recursive: true })
        writeAtomic(pathMod.join(dir, channelFileNameOf(ch.id)), json)
        snapshot.set(ch.id, json)
      }
      for (const id of [...snapshot.keys()]) {
        if (!seen.has(id)) {
          deleteChannelDoc(dir, id)
          snapshot.delete(id)
        }
      }
    },
  }
}
