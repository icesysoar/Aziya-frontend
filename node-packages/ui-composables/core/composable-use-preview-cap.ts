/**
 * use-preview-cap.ts — 「预览图让位、其余控件恒可见」的唯一实现（第四轮，用户 2026-10-04）。
 * 病：图按自身比例要多高就多高，节点拖矮后不让位 ⇒ 参数被顶出可视区。正解是量可视区、把剩余空间当图上限（图缩控件不缩）。
 * 收一处因三件易漂：① 可视区认哪个祖先（.node-content / .mh3-flow，顺序不漂）；② 什么算必须留着的占用；
 * ③ ResizeObserver 2px 阈值与卸载撤监听。浏览器侧专用（ResizeObserver/getComputedStyle），不许被后端可达图 import。
 */
import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue'
/** 量不到的那一档保持的缺省上限（px）—— 与历史值同数，避免「换了实现顺手改了观感」 */
const DEFAULT_CAP = 320
/** 低于这个值就不继续压图了：再小就是一条色带，读不出图里有什么（用户那句「图不会变小」
 *  要的是**跟着缩**，不是缩到看不见） */
const MIN_CAP = 64
/** 兄弟间距 + padding 的粗算余量（历史值，2026-09-28 实测调出来的就是它） */
const PAD = 36
/** 小于这个差值不写回：ResizeObserver 会因高度变化再触发自己，2px 是防振荡的历史阈值 */
const EPS = 2

/** 被标了这一个属性的行 = 「弹性件」，它就是要让位的那一格（预览图 / 视频），不计入占用 */
const PREVIEW_FLEX_ATTR = 'data-preview-flex'

/**
 * 找「可视区」那个祖先。
 * `.mh3-flow` 优先是**刻意的历史锚**：minimax 那几页 2026-09-28 的实测值按它调，换锚等于
 * 替那几个页面重定一次尺度（那是另一种「改了但说不出」）。
 *
 * 通用那条路有一个**必须收紧的判据**（2026-10-04 用户实拍：右侧属性栏里一打开，
 * 「加载图片」的预览被缩成最小的一格）：往上找到的那个有界祖先，只有在它确实是
 * **画布节点的内容盒**时，「剩余空间」这个数才有意义。放在 dock 面板 / 属性栏里时，
 * 同一个祖先里还装着别的板块与页签，把它们的高度一起算成"占用" ⇒ 上限被压到保底值，
 * 表现就是「一打开就自动缩成最小的样子」。而那一处根本没有「节点被拖矮」这件事
 * —— 面板自己会滚，图不需要让位。所以：不是画布节点内容盒 ⇒ **不夹**（保持缺省 320，
 * 与本次改动之前逐字一致）。
 */
function previewHostOf(root: HTMLElement): HTMLElement | null {
  const legacy = root.closest('.mh3-flow')
  if (legacy) return legacy as HTMLElement
  let el: HTMLElement | null = root.parentElement
  while (el) {
    const oy = getComputedStyle(el).overflowY
    if ((oy === 'auto' || oy === 'scroll' || oy === 'hidden') && el.clientHeight > 0) {
      const shell = el.closest<HTMLElement>('.alpha-node--app-form')
      if (!shell) return null
      // ★ 还有一条同型的「不是画布节点」必须一起挡（2026-10-07 用户实拍「节点一直在慢慢拉长」）：
      //   外壳**没有行内硬高**的画布节点是**由内容撑高**的那一档 —— `node-registry.ts:1159`
      //   只在 `data` 带着尺寸时才把 min 转成 `height`，没拖过、没声明的节点拿不到行内 height。
      //   那种状态下 `host.clientHeight` 恰恰就是图自己占出来的那一格 ⇒
      //   `cap = clientHeight − 占用 − PAD` 是**自己减自己**：上限每轮少一截，图一路压到保底 64；
      //   而任何「按内容抬外壳」的机制（本轮被撤的 autoHeight）会把它顶回去 —— 同一个环的两个方向。
      //   「剩余空间」这个数只在几何是**外部给的**（人手拖过 / 包声明了 height）那一刻才有意义。
      if (!shell.style.height) return null
      return el
    }
    el = el.parentElement
  }
  return null
}

function isFlexRow(el: Element): boolean {
  return el.hasAttribute(PREVIEW_FLEX_ATTR) || Boolean(el.querySelector(`[${PREVIEW_FLEX_ATTR}]`))
}

/**
 * @param rootEl   要留着的控件所在的那一块（通常是板块根或字段根）
 * @param minCap   图的下限（默认 64px）
 * @returns cap    剩余可视高度 = 预览图的上限；量不到时保持缺省 320（不猜、不写 0）
 */
export function usePreviewCap(rootEl: Ref<HTMLElement | null>, minCap = MIN_CAP): Ref<number> {
  const cap = ref(DEFAULT_CAP)
  let ro: ResizeObserver | null = null
  let mo: MutationObserver | null = null
  let rafId = 0
  onMounted(() => {
    const root = rootEl.value
    if (!root) return
    const host = previewHostOf(root)
    if (!host || typeof ResizeObserver === 'undefined') return
    const recompute = (): void => {
      const self = rootEl.value
      if (!self) return
      let used = 0
      // ① 宿主里除了「装着本字段的那一支」以外的兄弟
      for (const sib of Array.from(host.children)) {
        if (sib.contains(self)) continue
        used += (sib as HTMLElement).getBoundingClientRect().height
      }
      // ② 本字段自己那些**不是预览**的行（预览正是要腾空间的弹性件）
      for (const child of Array.from(self.children)) {
        if (isFlexRow(child)) continue
        used += (child as HTMLElement).getBoundingClientRect().height
      }
      const next = Math.max(minCap, host.clientHeight - used - PAD)
      if (Math.abs(next - cap.value) > EPS) cap.value = next
    }
    /**
     * 内容一变就重算（2026-10-04 用户：「刚刚导入和生图后会错位，不过拖动下就正常了」）。
     * 病根就是这一条：观察器原先**只盯宿主尺寸**，而「刚导入一张图 / 刚生完一张图」时
     * 宿主没变，变的是板块里**多出了一行**（预览行、状态行）—— 上限于是还是上一轮的旧值，
     * 图就把下面的行顶出可视区；他一拖节点，宿主尺寸变了 ⇒ 重算 ⇒ 又对了。
     * 「拖一下才好」= 有一个该触发的输入没被监听，不是玄学。
     * ⚠ 刻意**不**监听 attributes：重算会把新上限写回 style ⇒ 那会自己喂自己一轮循环。
     *   childList / characterData 才是「行数与文字变了」这件事的信号。
     */
    const visibleNow = (): boolean => host.isConnected && host.getClientRects().length > 0
    const schedule = (): void => {
      // 不可见就不量：display:none / 被摘出文档时量到的全是 0，写回去还要等可见再算一轮
      // （可见后 ResizeObserver 会再叫一次，所以跳过不会留下旧上限）。
      if (!visibleNow()) return
      if (rafId || typeof requestAnimationFrame !== 'function') {
        if (!rafId) recompute()
        return
      }
      rafId = requestAnimationFrame(() => { rafId = 0; if (visibleNow()) recompute() })
    }
    recompute()
    ro = new ResizeObserver(schedule)
    ro.observe(host)
    if (typeof MutationObserver !== 'undefined') {
      mo = new MutationObserver(schedule)
      mo.observe(host, { childList: true, subtree: true, characterData: true })
    }
  })
  onBeforeUnmount(() => {
    if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId)
    rafId = 0
    ro?.disconnect()
    ro = null
    mo?.disconnect()
    mo = null
  })
  return cap
}

/**
 * 多张产物平分剩余空间（储存图片可以一次交回 N 张）。
 * 除完还要保住 `MIN_CAP` 那一档：宁可让板块滚，也不画 N 条读不出内容的色带。
 */
export function splitCap(cap: number, count: number): number {
  const n = Number(count)
  if (!Number.isFinite(n) || n <= 1) return cap
  return Math.max(MIN_CAP, Math.floor(cap / n))
}
