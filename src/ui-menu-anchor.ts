/**
 * menu-anchor.ts — 「下拉浮层摆在宿主下面、放不下就朝上弹」那一段算式（抽成一处）
 * ============================================================================
 * 为什么要抽：画布上的节点是 `overflow: hidden`（内容不许撑破节点框），而浮层是 absolute 子层
 * ⇒ **必被裁**（这是 就下过的结论，`help-tip.ts:17` 那句原文写着）。所以浮层一律
 * Teleport 到 body + `position: fixed`，坐标按触发器的**视口矩形**算。
 *
 * 这段算式原本只有一份，住在 `ProviderModelSelect` 里（2026-09-24 网页端实测后改的）。
 * 用户实拍那颗「模型系列」下拉被壳的下边缘切掉一截 —— 要给 AnSelect 上同一个处置。
 * 在两个组件里各写一遍"下方还剩多少、够不够、朝上弹"就是两份口径：一处改了另一处不会跟，
 * 而这类东西错了没人报错，只会有一颗下拉看不见（本仓那句老话：文本在场 ≠ 行为还在）。
 *
 * jsdom 安全：只算数，不碰 window —— 视口尺寸由调用方交进来（缺省才去读 window）。
 */

/**
 * 一条候选占的高度（与皮肤里 `.an-select__item` 的行高同一档，改行高要同步改这里）。
 *
 * ⚠ 26 是**这个常数被写下那天**的行高，用离盘 `file://` 探针在真 Blink 上重量：
 * `padding 4px 8px` + `--an-text-base` 那一档的行盒 ⇒ **32**（探针读数 `.an-select__item`
 * 的 `getBoundingClientRect().height`，同一份皮肤、同一批令牌）。
 * 这一档一直偏低 6px/行：12 条时候估 320 而实际 392，被 `MENU_MAX_H` 封顶掩盖了，
 * 只在"条数刚好卡在封顶以下、上下空间又紧"的那一档会误判该不该上翻。
 * 现在按量到的改，不是把它调大点——它是这份算式唯一的输入。
 */
export const MENU_ITEM_H = 32
/** 整层候选封顶多高（超过就内部滚，与 3b) 那段 `max-height: 220px` 同一条） */
export const MENU_MAX_H = 220
/** 浮层与触发器之间的那道缝 */
const MENU_GAP = 4
/** 离视口边缘至少留这么多（贴屏幕边的下拉没人点得舒服） */
const MENU_EDGE = 8
/** 最窄给多宽：比触发器窄的候选清单读起来就是坏了 */
const MENU_MIN_W = 150

export interface MenuAnchorRect { top: number; bottom: number; left: number; width: number }

/**
 * 交回一份可以直接挂到 Teleport 出来的那一层上的 style。
 * @param rect 触发器的 getBoundingClientRect()（视口坐标，fixed 正好吃这一套）
 * @param listLength 候选条数（决定估高与上翻判定）
 * @param viewport 视口尺寸（缺省去读 window；jsdom 与单测自己交进来）
 * @param extraH **列表以外**还要占的高度。之后弹层顶部可能多一枚搜索行
 *   （参照物 contextMenuFilter 的 >4 才给），那一行不吃 `listLength` 那一档 ——
 *   不把它算进估高，"够不够、要不要朝上弹"就会在**有搜索行的那一颗**上判错：
 *   实际比估算高出一截，屏幕下方放不下时它不翻上去，而是把最后几条顶出视口。
 */
export function menuAnchorStyle(
  rect: MenuAnchorRect,
  listLength: number,
  viewport?: { h: number; w: number },
  extraH = 0,
): Record<string, string> {
  const vh = viewport ? viewport.h : (typeof window !== 'undefined' ? window.innerHeight : 768)
  const vw = viewport ? viewport.w : (typeof window !== 'undefined' ? window.innerWidth : 1280)
  const estH = Math.min(MENU_MAX_H, Math.max(1, listLength) * MENU_ITEM_H + 8) + extraH
  const below = vh - rect.bottom
  const openUp = estH > below && rect.top > below
  /**
   * **横向也要夹**（，2026-10-10 真浏览器实测发现的）：以前这一层只说 `minWidth`，
   * 于是「触发器被 app-form 撑到 904px」那种宽宿主，浮层就跟着 943px 宽、右半截在窗口外，
   * 长名字那一条永远点不到 —— 竖向往上弹早就夹住了，横向没有同一条。
   * 更要紧的是右边界过去按一个**假设宽度**（`vw − 250`）算：宿主比 250 宽时那句"夹住"是假的。
   * 现在先算出**实宽** `w`，左边界与宽度都由它定 ⇒ 不变量是 `left + w ≤ 视口宽 − 边距`。
   * 名字过长不靠这一层解决：皮肤里那组条目本来就有 `nowrap + overflow:hidden + text-overflow:ellipsis`。
   */
  const w = Math.round(Math.min(Math.max(rect.width, MENU_MIN_W), Math.max(MENU_MIN_W, vw - MENU_EDGE * 2)))
  return {
    position: 'fixed',
    top: Math.round(openUp ? Math.max(MENU_EDGE, rect.top - estH - MENU_GAP) : rect.bottom + MENU_GAP) + 'px',
    left: Math.round(Math.max(MENU_EDGE, Math.min(rect.left, vw - MENU_EDGE - w))) + 'px',
    minWidth: w + 'px',
    maxWidth: w + 'px',
    maxHeight: Math.round(Math.max(96, (openUp ? rect.top - 12 : below) - 12)) + 'px',
    // 唯一层级表：菜单/下拉 = --an-z-popover（10050），恒在扇形环（10001）之上
    zIndex: 'var(--an-z-popover, 10050)',
  }
}
