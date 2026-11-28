/**
 * canvas-board/index.ts — 「白板」这一颗板的能力包（Obsidian Canvas 同型，）
 * ============================================================================
 * 用户这一轮的原话是「添加 CANVAS 画布节点，跟 Obsidian 那样 CANVAS 功能要求一模一样」。
 * 盘上那份 `.canvas` 是公开的 **jsoncanvas 1.0** 格式（nodes + edges），所以我们存的那一份
 * **Obsidian 本尊能直接打开**，而他那边改的这一块，我们这边刷新就读到 —— 文件住在统一库根目录
 * （与 `*.md`、`*.base` 同根，判据 `mock/kb-canvases.ts`），不是我们另起一处落点。
 *
 * 与 kb-base-view / kb-graph 的同与不同（起改判）：曾经是「纯视图板，无端口、无执行器」，
 * 用户这一轮点名要把白板从「只给知识库用」改成「也能接生成」—— 上游（比如生图/LLM 那些节点）把
 * 产物文本送进来落成一张卡、板面文本喂给下游。于是长出了 `text` 进出口与一颗**内联执行器**
 * （executor.ts 只是面板声明（W1 补），无真执行器 ⇒ R3 不要求 node.json，与 chat-output 的前端内联执行器同形）。
 * 摆在图上仍可 `data.standalone`（R15 口径：端口是能力，不是义务）。
 *
 * 执行语义的两侧约定（活板优先、盘上兜底）住 `bridge.ts` 包内一份；
 * 几何与文件形状 = `lib/canvas-core.ts`（命中/挑边/贝塞尔/成组/缩放/读写），
 * 盘的落点 = `mock/kb-canvases.ts`（唯一一份读写口，端点 `/api/knowledge/canvases`），
 * 交互 = `Board.vue`（接指针那一层）。本文件只声明"这颗板叫什么、有哪几格参数、执行时干什么"。
 */
import type { BoardCapability } from '../../src/node-capability.ts'
import { registerNodeCapability } from '../../src/node-capability.ts'
import { registerUsageRenderer } from '../../src/core-capability-renderers.ts'
// 引擎侧落卡/取文的两侧约定（活板登记表 + 盘上兜底读写）—— 判据只此一份
import { deliverCardToBoards, deliverMediaToBoards, readBoardText, appendCardViaDisk, appendMediaViaDisk, readTextViaDisk } from './bridge.ts'
import Board from './Board.vue'

const capability: BoardCapability = {
  type: 'canvas-board',
  canvas: {
    title: '白板',
    // 与「关系图谱」「Base 视图」成对：那两枚画的是关系与表，这一枚画的是自由摆的卡片
    icon: 'layout',
    // 2026-10-21 用户裁定：白板读的是知识库的 *.canvas，归「知识库」不归「板块」
    category: '知识库',
    color: '#5B8DEF',
    description: '白板（Obsidian Canvas 同型）：读统一库根目录的 *.canvas（jsoncanvas 1.0），DOM 卡片 + SVG 连线。'
      + '能点选/框选/拖拽/拉角改尺寸/从卡边拖出一根线/成组/上色/撤销重做/缩放与适合；'
      + '滚轮默认平移、Ctrl 或空格+滚轮缩放（放大锚在光标），底部正中那三颗能点也能拖出卡片；'
      + '写回走 /api/knowledge/canvases 一份真文件，Obsidian 打开的是同一份。判据住 lib/canvas-core.ts 一处。'
      + '起兼任生成工作台：上游文本落成一张卡（活板优先、盘上兜底），板面文本可喂下游 —— 知识库与生图同一块板。',
    widgets: {
      // 节点命名：resolveNodeTitle 只认能力包声明过的这一格（与 kb-base-view 同一口径）
      title: ['STRING', { widget_type: 'text', default: '' }],
      /**
       * 这块板指向统一库根目录里**哪一份** `.canvas`。落在这颗节点的参数上 ⇒ 一张图一颗一份，
       * 不会因为另一张图上的那颗白板而互相顶掉（用户在 Base 与文件列表那两处点过同一件事）。
       */
      fileName: ['STRING', { widget_type: 'text', default: '' }],
      /** 只读那一档：板上连底部那三颗都不画（不是灰着），写口不给假按钮 */
      readOnly: [['false', 'true'], { widget_type: 'combo', default: 'false' }],
    },
    // 「接口为空」：白板从纯视图长出 text 进出口（顶进底出，与 chat-output 那条规范同款）。
    // STRING 是万用文本口 —— 生成类节点的产物（文案/提示词/图注）都按文本送进来落卡。
    // （用户 2026-10-21）：再长出 DOC 入口——知识库串联（文件列表/阅读器 → 白板）：
    // 上游选中/打开一篇文档 ⇒ 白板落一张 `[[文档名]]` 卡（Obsidian 双链同形，点得回去）。
    // （用户 2026-10-26「临近画布合并体」）：再长出 media 入口 —— 生图/生视频节点的产物
    // 直接落画布。IMAGE 是七类媒体表里的标准型，krea2 的 IMAGE 输出口与它同型，连线即通；
    // 落的是 file 卡（按扩展名自动渲染 image/video），地址原样收下不改写。
    ports: {
      input: {
        text: { type: 'STRING', zone: 'top' },
        DOC: { type: 'KbDocRef', zone: 'top' },
        media: { type: 'IMAGE', zone: 'top' },
      },
      output: { text: { type: 'STRING', zone: 'bottom' } },
    },
  },
  app: {
    panel: {
      title: '白板设置',
      fields: [
        { key: 'title', label: '节点名（画布与页签显示它；空 = 白板）', kind: 'text' },
        { key: 'fileName', label: '指向哪份 *.canvas（统一库根目录的文件名）', kind: 'text' },
        { key: 'readOnly', label: '只读（只能看与缩放，不许改）', kind: 'combo' },
      ],
    },
  },
  usage: {
    block: 'canvas-board',
    // 白板要的是**整块主区**：卡片是可以摆到任意方向的，塞在左栏那条里等于没法用。
    // ⚠ `width` 这一格不是装饰：2026-10-11 真浏览器量到这颗节点是 **0×0 且 `visibility:hidden`** ——
    // 外壳尺寸那条链（`node-registry.renderAppFormShell`）只在 `layoutOf().width > 0` 时才注入下限，
    // 而白板挂在画布上（不是 dock 里），没有别的来源给它宽度 ⇒ vue-flow 量到 0 就一直藏着。
    // 别的纯视图板不声明 width 是因为它们走 dock 那份布局，不吃这条。
    layout: { sizeKey: 'canvas', dims: ['w'], zone: 'main', strategy: 'fill', width: 720, height: 480, standalone: true },
  },
  data: {
    defaults: { title: '', fileName: '', readOnly: 'false' },
  },
  /* ─── 执行语义（：白板接生成）───
   * 进 = 上游文本落成一张卡；出 = 板面文本喂下游。两侧约定在 bridge.ts：
   *  · 落卡**活板优先**（挂着的 Board 立刻见卡、照常走 commit 落盘），全拒/没挂 → 盘上读改写兜底
   *    （同一端点 /api/knowledge/canvases，不另立第二条盘）；
   *  · 取文**活板优先**（会话内最新，可能还没存盘），没有活板读盘。
   * 没填文件名直接抛人话 —— 引擎没有一块具体的板可指，落卡与取文都无从谈起，假成功不许（§1.6）。
   * 前端内联执行器（executor.ts 是面板声明，不是真执行器）：与 chat-output 同形，前端 executeGraph 只认这一颗。
   */
  async executor(inputs: Record<string, unknown>, wv: Record<string, unknown>, ctx: unknown): Promise<unknown> {
    const fileName = String((wv || {}).fileName || '').trim()
    if (!fileName) {
      throw new Error('白板执行器需要「文件名」参数：请在这颗节点的参数里填上要落卡/取文的那份 *.canvas 名字')
    }
    // ── 媒体入口（）：生成图片/视频产物落 file 卡。上游可能一张（string）或一批（数组），
    //    逐条走同一套活板优先/盘上兜底；地址原样收下 —— file 卡按扩展名自动渲染，这里不猜类型。
    const mediaIn = (inputs || {}).media
    const mediaUrls = (Array.isArray(mediaIn) ? mediaIn : mediaIn ? [mediaIn] : []).map((u) => String(u ?? '').trim()).filter(Boolean)
    for (const url of mediaUrls) {
      if (!deliverMediaToBoards(fileName, url)) await appendMediaViaDisk(fileName, url)
    }
    // ── 文本入口（原样）：text 只在有内容时落卡；出文照旧活板优先、否则读盘。
    const incoming = String((inputs || {}).text ?? '')
    let text: string | null = null
    if (incoming && !deliverCardToBoards(fileName, incoming)) {
      // 活板全拒/没挂 → 盘上兜底落卡；落完**读盘**出文 —— 盘上那份才含刚落的这张卡
      //（活板拒收（只读）时它手里还是旧文档，拿它出文 = 输出缺了自己刚送进去的东西）。
      await appendCardViaDisk(fileName, incoming)
      text = await readTextViaDisk(fileName)
    }
    if (text === null) {
      const live = readBoardText(fileName)
      text = live !== null ? live : await readTextViaDisk(fileName)
    }
    ;(ctx as { log?: (s: string) => void } | null)?.log?.(
      `[白板] ${mediaUrls.length ? `落了 ${mediaUrls.length} 张媒体卡，` : ''}${incoming ? '落了一张卡，' : ''}出文 ${text.length} 字 → ${fileName}`,
    )
    return { text }
  },
}

/** 注册本能力包（由 boards/index.ts registerAllBoards 统一调用，规避 ESM 循环） */
export function register(): void {
  registerNodeCapability(capability)
}

export const id = 'canvas-board'
export const inject: string[] = []
export const manifest = { id, version: '1.0.0', inject, runtime: ['browser'], types: ['canvas-board'] }
export const invariant = (): { ok: boolean; errors: string[] } => ({
  ok: true,
  errors: ['No runtime invariant: canvas-board 的几何判据在 lib/canvas-core.ts、盘口在 mock/kb-canvases.ts、执行两侧约定在包内 bridge.ts，各有一把锁'],
})
export function apply(scope: { effect(fn: unknown): () => void }): void {
  scope.effect(registerNodeCapability(capability))
  scope.effect(registerUsageRenderer('canvas-board', Board))
}

export { capability }
export default Board
