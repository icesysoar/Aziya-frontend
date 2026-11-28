/**
 * 第③笔 · 节点/面板的「圆形问号 + 悬停或点击出说明」唯一形状
 * （用户 2026-10-01：「把说明功能做成一个圆形的问号按钮，将说明内容放入其中，鼠标经过或点击时
 *   弹出说明」「所有的说明按钮统一放在最折叠状态的那个按钮左边」「那些仅作说明的内容都整合进这里」）
 *
 * ⚠️ 为什么这是 .ts 而不是 .vue（这条是一次真实事故的形状，别再改回去）：
 *   本组件被 `node-content.ts` 与 `node-registry.ts` 消费，而那两个模块**在后端（Node 直跑）的
 *   import 可达图上**（mock 开机链会走到）。Node 的类型擦除加载器读不了 `.vue` ——
 *   2026-10-01 我就是这么把 8787 弄崩的：`TypeError [ERR_UNKNOWN_FILE_EXTENSION]: Unknown file
 *   extension ".vue" ... HelpTip.vue` ⇒ 后端从没监听，界面上「全部工作流变成 0」，而盘上数据一字未丢。
 *   vue-tsc / vite build / vitest 三道都吃 .vue，所以类型闸、构建、单测**全绿而运行期炸** ——
 *   这条由 `mock-boots-without-vue.test.ts` 补成机器闸（真用 node 起后端冒烟，不再靠人记）。
 *
 * 四条约定：
 *  ① 文案只有一份：原句挂在触发件的 aria-label 上，浮层读同一个字符串（同一次交互对读屏只说一遍）。
 *  ② 没有文案 ⇒ 整块不渲染：留一个点开没内容的问号是假控件。
 *  ③ 浮层走 Teleport + fixed：画布节点是 overflow:hidden，absolute 子层必被裁（的既有结论）。
 *  ④ 样式在 CSS 文件里（.ts 组件带不了 <style>）：见 alpha-node-layout-fix.css 的 `.alpha-help` 一组。
 */
import { computed, defineComponent, h, reactive, ref, Teleport, type VNode } from 'vue'
// 说明正文按 Markdown 子集渲染成 **VNode 树**（不 innerHTML、不引 markdown-it）——
// 本件在 mock 后端的静态 import 可达图上，判据与「为什么不拖第三方包」见 lib/md-lite.ts 头注。
// 块 → VNode 的映射住 md-blocks.ts（2026-10-16 与属性栏信息页共读一份，md-lite 本身零依赖）。
import { parseMd, mdToPlain, type MdBlock } from './ui-md-lite.ts'
import { mdToVNodes } from './ui-md-blocks.ts'
export default defineComponent({
  name: 'HelpTip',
  props: {
    /**
     * 说明正文，**Markdown 子集**：`## 标题` / `- 列表` / `1. 有序` / `**粗体**` / `代码`，
     * 空行分段。空或只空白 ⇒ 整块不渲染（不造假控件）。
     * 一个节点只该有**一颗**问号（用户 2026-10-01：「不用那么多问号，统一在顶部用一个」），
     * 而这一颗要装得下「节点说明 + 各字段说明 + 端口接线」—— 靠结构整合，不靠把句子拉长。
     */
    text: { type: String, default: '' },
  },
  setup(props) {
    const raw = computed(() => String(props.text ?? '').trim())
    const shown = computed(() => raw.value)
    /** 浮层 = 解析后的块结构；aria-label = 同一份输入的纯文本（读屏不该听到星号与反引号） */
    const blocks = computed<MdBlock[]>(() => parseMd(raw.value))
    const plain = computed(() => mdToPlain(raw.value))
    const triggerEl = ref<HTMLElement | null>(null)
    const open = ref(false)
    /** 点击钉住：悬停一划而过就散的浮层读不完一段长说明（「鼠标经过或点击时弹出」两种都要） */
    const pinned = ref(false)
    const box = reactive({ top: 0, left: 0, below: false })

    /** 浮层宽度上限：说明文案是句子，不限宽就横贯整个屏幕 */
    const POP_MAX_W = 380   // 与 CSS 的 .alpha-help__pop max-width 同一个数（两边不一致就会一边算居中一边算夹紧）

    function show() {
      const el = triggerEl.value
      if (!el) return
      const r = el.getBoundingClientRect()
      // 默认朝上；顶部空间不够就朝下（画布节点贴屏幕顶端时，朝上等于把说明推出屏幕）
      const below = r.top <= 84
      box.below = below
      box.top = below ? r.bottom + 8 : r.top - 8
      // 左端先按「问号居中」放，再夹紧到视口内 —— 节点贴画布右缘时不夹就会甩出屏幕，
      // 用户读到的是「悬停没反应」
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
      box.left = Math.max(8, Math.min(r.left + r.width / 2 - POP_MAX_W / 2, vw - POP_MAX_W - 8))
      open.value = true
    }

    function hide() { if (!pinned.value) open.value = false }
    /** 失焦/按 Esc：连钉住一起解 —— 焦点都离开了还挂着，就是屏幕上一个关不掉的影子 */
    function forceClose() { pinned.value = false; open.value = false }
    function toggle() {
      if (pinned.value && open.value) { pinned.value = false; open.value = false; return }
      pinned.value = true
      show()
    }

    /** 浮层正文 = 解析后的块结构经 md-lite 的共享映射出 VNode（类名前缀 alpha-help） */
    const renderBlocks = (): VNode[] => mdToVNodes(blocks.value, 'alpha-help')

    return () => {
      if (!shown.value) return null
      const trigger = h('span', {
        ref: triggerEl,
        class: ['alpha-help', { 'is-pinned': pinned.value }],
        role: 'note',
        tabindex: 0,
        'aria-label': plain.value,
        onMouseenter: show,
        onMouseleave: hide,
        onFocus: show,
        onBlur: forceClose,
        onClick: toggle,
        onKeydown: (e: KeyboardEvent) => {
          if (e.key === 'Escape') forceClose()
          else if (e.key === 'Enter') { e.preventDefault(); toggle() }
        },
      }, '?')
      // 单根 + display:contents —— 直接返回数组（fragment）会让 @vue/test-utils 的
      // unmount 收不掉挂在 body 上的浮层（锁里就会出现「上一条用例的浮层被下一条读到」），
      // 而 flex 行里多一个盒子会多一格间距；contents 让这层壳在布局上「不存在」。
      return h('span', { class: 'alpha-help-slot' }, [trigger, open.value
        ? h(Teleport, { to: 'body' }, [
            h('span', {
              class: ['alpha-help__pop', { 'alpha-help__pop--below': box.below }],
              style: { top: box.top + 'px', left: box.left + 'px' },
              'aria-hidden': 'true',
            }, renderBlocks()),
          ])
        : null])
    }
  },
})
