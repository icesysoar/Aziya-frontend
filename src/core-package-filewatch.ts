// core-package-filewatch.ts — REQ-06 工作区文件变更观测（contract-11 纯加法，r18）
// 经 r15 context.emit 推 evox.file.changed；只能监听包显式传入的目录，退订随 unwatch。
import fs from 'node:fs'
import path from 'node:path'

export interface FileWatchApi {
  watch: (slug: string, paths: string[], opts?: { debounceMs?: number }) => Promise<number>
  unwatch: (slug: string) => void
  watched: (slug: string) => string[]
}

const MAX_DIRS = 8
const watchers = new Map<string, Array<{ dir: string; watcher: fs.FSWatcher }>>()
const timers = new Map<string, NodeJS.Timeout>()

export function createFileWatchApi(emit: (event: string, payload?: unknown) => void): FileWatchApi {
  return {
    async watch(slug, paths, opts) {
      const s = String(slug || '')
      if (!/^[A-Za-z0-9._-]{1,64}$/.test(s)) throw new Error('fileWatch slug 非法')
      const dirs = (Array.isArray(paths) ? paths : []).slice(0, MAX_DIRS).map((p) => String(p || ''))
      await this.unwatch(s)
      const debounce = Math.min(5000, Math.max(0, Number(opts?.debounceMs ?? 300)))
      const rows: Array<{ dir: string; watcher: fs.FSWatcher }> = []
      for (const dir of dirs) {
        if (!path.isAbsolute(dir) || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue
        const real = fs.realpathSync(dir)
        const watcher = fs.watch(real, (_event, filename) => {
          const key = `${s}:${real}:${String(filename || '')}`
          const old = timers.get(key)
          if (old) clearTimeout(old)
          const t = setTimeout(() => {
            timers.delete(key)
            try { emit('evox.file.changed', { slug: s, dir: real, name: String(filename || ''), at: Date.now() }) } catch { /* 事件通道失败不影响监听 */ }
          }, debounce)
          timers.set(key, t)
        })
        watcher.on('error', () => { /* 目录被删时静默停止 */ })
        rows.push({ dir: real, watcher })
      }
      if (rows.length) watchers.set(s, rows)
      return rows.length
    },
    unwatch(slug) {
      const s = String(slug || '')
      for (const row of watchers.get(s) || []) {
        try { row.watcher.close() } catch { /* 已关闭 */ }
      }
      watchers.delete(s)
      for (const [k] of timers) if (k.startsWith(`${s}:`)) { clearTimeout(timers.get(k)); timers.delete(k) }
    },
    watched(slug) {
      return (watchers.get(String(slug || '')) || []).map((r) => r.dir)
    },
  }
}
