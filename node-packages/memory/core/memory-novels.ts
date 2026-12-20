/**
 * lib/novels.ts — 小说域（MS-12 nv.*）前端 REST 客户端
 * ============================================================================
 * 唯一的前端读写的口：五节点包与五 Board 都经本文件访问 `data/novels/`，
 * 不在组件里散拼 `/api/novels/...`（宪法 §0 硬规则 2）。
 * 端点与错误语义见 `mock/routes-novel.ts`；restFetch 对 4xx 直接抛错，
 * 消息里含后端 `error` 文案 ⇒ 调用方 catch 后原样显示，不得吞成「数据为空」。
 * ============================================================================
 */
import type { ConnectionConfig } from '../../../src/core-types.ts'
import { restFetch, type ApiResult } from '../../net/core/net-rest.ts'
import type {
  BibleCard,
  BookOutline,
  NovelBook,
  NovelDraftDoc,
  NovelPipeline,
  NovelState,
  StyleTemplate,
} from './memory-novel.ts'
import { NV_PIPELINE_EVENT } from './memory-novel.ts'
export interface NvBookSummary {
  id: string
  title: string
  style: string
  chapter_now: number
  chapters_on_disk: number
  bible_cards: number
  updatedAt: string
}

export interface NvChapterEntry {
  chapter: number
  artifacts: string[]
}

export interface NvBookDetail {
  ok: boolean
  book: NovelBook
  state: NovelState | null
  pipeline: NovelPipeline
  chapters: NvChapterEntry[]
}

const enc = (s: string): string => encodeURIComponent(s)

export function nvListBooks(cfg: ConnectionConfig): Promise<NvBookSummary[]> {
  return restFetch(cfg, '/api/novels').then((r) => (r as { books?: NvBookSummary[] }).books ?? [])
}

export function nvCreateBook(cfg: ConnectionConfig, input: { title: string; outline?: string; style?: string }): Promise<NovelBook> {
  return restFetch(cfg, '/api/novels', { method: 'POST', body: input }).then((r) => (r as { book: NovelBook }).book)
}

export function nvGetBook(cfg: ConnectionConfig, id: string): Promise<NvBookDetail> {
  return restFetch(cfg, `/api/novels/${enc(id)}`) as Promise<NvBookDetail>
}

export function nvUpdateBook(cfg: ConnectionConfig, id: string, patch: Partial<Pick<NovelBook, 'title' | 'outline' | 'style'>>): Promise<NovelBook> {
  return restFetch(cfg, `/api/novels/${enc(id)}`, { method: 'PUT', body: patch }).then((r) => (r as { book: NovelBook }).book)
}


export function nvGetState(cfg: ConnectionConfig, id: string): Promise<NovelState | null> {
  return restFetch(cfg, `/api/novels/${enc(id)}/state`).then((r) => (r as { state?: NovelState | null }).state ?? null)
}

export function nvPutState(cfg: ConnectionConfig, id: string, state: NovelState): Promise<ApiResult> {
  return restFetch(cfg, `/api/novels/${enc(id)}/state`, { method: 'PUT', body: { state } }) as Promise<ApiResult>
}

export function nvGetPipeline(cfg: ConnectionConfig, id: string): Promise<NovelPipeline> {
  return restFetch(cfg, `/api/novels/${enc(id)}/pipeline`).then((r) => (r as { pipeline: NovelPipeline }).pipeline)
}

function nvPutPipeline(cfg: ConnectionConfig, id: string, pipeline: NovelPipeline): Promise<ApiResult> {
  return restFetch(cfg, `/api/novels/${enc(id)}/pipeline`, { method: 'PUT', body: { pipeline } }) as Promise<ApiResult>
}

export function nvListBible(cfg: ConnectionConfig, id: string): Promise<BibleCard[]> {
  return restFetch(cfg, `/api/novels/${enc(id)}/bible`).then((r) => (r as { cards?: BibleCard[] }).cards ?? [])
}

/** 单卡写入或批量导入（vault 导入复用同一路由的 cards 形态） */
export function nvSaveBible(cfg: ConnectionConfig, id: string, cards: BibleCard | BibleCard[]): Promise<ApiResult> {
  const body = Array.isArray(cards) ? { cards } : { card: cards }
  return restFetch(cfg, `/api/novels/${enc(id)}/bible`, { method: 'POST', body }) as Promise<ApiResult>
}

export function nvSearchBible(
  cfg: ConnectionConfig,
  id: string,
  query: string[],
  limit = 3,
): Promise<{ cards: BibleCard[]; method: string }> {
  return restFetch(cfg, `/api/novels/${enc(id)}/bible/search`, { method: 'POST', body: { query, limit } })
    .then((r) => {
      const res = r as { cards?: BibleCard[]; method?: string }
      return { cards: res.cards ?? [], method: res.method || 'literal' }
    })
}

export function nvDeleteBible(cfg: ConnectionConfig, id: string, filename: string): Promise<ApiResult> {
  return restFetch(cfg, `/api/novels/${enc(id)}/bible/${enc(filename)}`, { method: 'DELETE' }) as Promise<ApiResult>
}

export function nvListChapters(cfg: ConnectionConfig, id: string): Promise<NvChapterEntry[]> {
  return restFetch(cfg, `/api/novels/${enc(id)}/chapters`).then((r) => (r as { chapters?: NvChapterEntry[] }).chapters ?? [])
}

export function nvReadChapter(cfg: ConnectionConfig, id: string, chapter: number, artifact: string): Promise<string> {
  return restFetch(cfg, `/api/novels/${enc(id)}/chapters/${chapter}/${enc(artifact)}`).then((r) => String((r as { content?: string }).content ?? ''))
}

export function nvWriteChapter(
  cfg: ConnectionConfig,
  id: string,
  chapter: number,
  artifact: string,
  content: string,
): Promise<ApiResult> {
  return restFetch(cfg, `/api/novels/${enc(id)}/chapters/${chapter}/${enc(artifact)}`, {
    method: 'PUT',
    body: { content },
  }) as Promise<ApiResult>
}

export function nvListStyles(cfg: ConnectionConfig): Promise<StyleTemplate[]> {
  return restFetch(cfg, '/api/novels/styles').then((r) => (r as { styles?: StyleTemplate[] }).styles ?? [])
}

/** 书级大纲（books/<id>/outline.json）：卡→大纲→章节 第一层产物；无档回 null */
export function nvGetBookOutline(cfg: ConnectionConfig, id: string): Promise<BookOutline | null> {
  return restFetch(cfg, `/api/novels/${enc(id)}/book-outline`).then((r) => (r as { outline?: BookOutline | null }).outline ?? null)
}

export function nvSaveBookOutline(cfg: ConnectionConfig, id: string, outline: BookOutline): Promise<ApiResult> {
  return restFetch(cfg, `/api/novels/${enc(id)}/book-outline`, {
    method: 'PUT',
    body: { outline },
  }) as Promise<ApiResult>
}


/** 成稿 → draft.md 文本（写作台与修订环共用，避免两处各写一份渲染） */
export function nvDraftToMarkdown(draft: NovelDraftDoc): string {
  const head = [
    `# ${draft.chapter} ${draft.title}`,
    '',
    `> 场景 ${draft.scenes.length} · 全文 ${draft.fullText.length} 字 · 设定引用 ${draft.bibleRefs.join('、') || '无'}`,
    draft.style ? `> 文风：${draft.style.split('\n').join(' / ')}` : '',
  ].filter((l) => l !== '')
  const body = draft.scenes
    .map((s) => `\n## 场景 ${s.index}｜${s.title}（${s.wordCount} 字）\n\n${s.body}`)
    .join('\n')
  return `${head.join('\n')}\n${body}\n`
}

// ─── 管道读写（五节点共用的唯一写口）─────────────────────────────────

/** 追加一行管道日志（时间戳前缀，只留最近 50 行） */
function nvLogAppend(log: string[] | undefined, line: string): string[] {
  const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false })
  return [...(log || []), `[${ts}] ${line}`].slice(-50)
}

/**
 * 读盘 → 合并补丁 → 写盘 → 广播。
 * 五节点执行完都走它，管道态只有一个写口径（不在各包里各拼一遍读写）。
 */
export async function nvPatchPipeline(
  cfg: ConnectionConfig,
  bookId: string,
  patch: Partial<NovelPipeline>,
  logLine?: string,
): Promise<NovelPipeline> {
  const cur = await nvGetPipeline(cfg, bookId)
  const next: NovelPipeline = { ...cur, ...patch }
  if (logLine) next.log = nvLogAppend(cur.log, logLine)
  await nvPutPipeline(cfg, bookId, next)
  nvBroadcastPipeline()
  return next
}

// ─── 当前书（跨五 Board / 五执行器共用的一格状态）─────────────────────

/** 与 `lib/ui-state.ts` 白名单同源；widget `book` 留空时回落到它 */
export const NV_ACTIVE_BOOK_KEY = 'openaziya_novel_active_book'

function nvActiveBook(): string {
  if (typeof localStorage === 'undefined') return ''
  try {
    return localStorage.getItem(NV_ACTIVE_BOOK_KEY) || ''
  } catch {
    return ''
  }
}

export function nvSetActiveBook(id: string): void {
  if (typeof localStorage === 'undefined') return
  try {
    if (id) localStorage.setItem(NV_ACTIVE_BOOK_KEY, id)
    else localStorage.removeItem(NV_ACTIVE_BOOK_KEY)
  } catch {
    return // 存储不可达 → 不伪造已选定
  }
  void import('../../../src/ui-state.ts').then(({ pushUiStateKey }) => pushUiStateKey(NV_ACTIVE_BOOK_KEY)).catch(() => {})
}

/** 书 id 解析口径：显式 widget 值 > 当前书；两者皆空 → 空串（调用方须显式报错） */
export function nvResolveBook(widgetValue?: string | null): string {
  const w = String(widgetValue || '').trim()
  return w || nvActiveBook()
}

// ─── 管道变更广播（五 Board 联动，与 wq 域同一 CustomEvent 范式）──────

function nvBroadcastPipeline(): void {
  if (typeof window === 'undefined') return
  try {
    window.dispatchEvent(new CustomEvent(NV_PIPELINE_EVENT))
  } catch {
    /* 非窗口环境忽略 */
  }
}

export function nvOnPipelineChanged(handler: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const listener = () => handler()
  window.addEventListener(NV_PIPELINE_EVENT, listener)
  return () => window.removeEventListener(NV_PIPELINE_EVENT, listener)
}
