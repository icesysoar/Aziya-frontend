/**
 * use-port-link.ts — 「已选一端 → 一根跟手的线 → 按到另一端 = 建边」这一只手（2026-11-03）
 * 为什么抽出：原先长在 RightPanel，⑤（属性栏接口下拉）与 ④ 的画布半边**同一只手**都用；
 * 留两份最先漂的一定是"捕获阶段拦不拦 vue-flow"——拦漏一次就是同一根线建两遍（屏上看不出区别）。
 * ★ 三条不可破口径（从 RightPanel 原样搬来）：① 方向按**已武装端**角色摆，另一端交给宿主闸判，
 *   本手不自建类型/基数/环/zone 规则（自建那份与闸一漂就是「面板说能连、拖上去没反应」）；
 * ② 命中真把手必须 preventDefault + stopPropagation（捕获阶段），否则 vue-flow 当成自己的连线拖拽；
 * ③ 换节点/销毁必须 disarm（留着上次的武装端，下次按任何口都接到**已不选中**的节点上，比不连更糟）。
 * 浏览器侧专用（读 DOM 几何、挂 window 监听），与 useWiredInputs 同一禁令：不许被后端可达图上的文件 import。
 */
import { onScopeDispose, ref, type Ref } from 'vue'
// 族 = 可连性，这一把尺与画布那条闸同一个出处（不在这里另定一份"能不能连"）
import { familyOf, handlePortTypeOf } from './node-port-types.ts'
/** 把手 → 大类。缺段/未登记的型一律落 V，与 familyOf 的兜底同一说法。 */
function famOf(handleId: string): string {
  return familyOf(handlePortTypeOf(String(handleId || '')) || 'STRING')
}

/**
 * "点了一下"与"拉出去了"的分界（屏幕像素）。
 * 松手位置离起点不超过这一截，就按**点击**处理：保持武装，走两段式；
 * 超过它才算一次拖拽 —— 落点不可落就作废，不许把武装状态留在屏上。
 */
const CLICK_SLOP_PX = 6

/** 拖拽悬停时打在那一行元素上的类（样式在 alpha-node-layout-fix.css 一处，认所有盖了章的行） */
const LINK_HOVER_CLASS = 'azb-link-hover'

/** vue-flow 的连线参数形状（也是宿主 onConnect 吃的那一份） */
export interface PortConnection {
  source?: string
  sourceHandle?: string
  target?: string
  targetHandle?: string
}

/** 已武装的那一端：dir 说的是**它自己**在待建这条边里当什么角色 */
export interface ArmedEnd {
  dir: 'source' | 'target'
  nodeId: string
  handleId: string
  portName: string
  /**
   * 线该从屏幕哪个点出来（武装那一刻就知道，别等到画线时才去找）。
   * 上一版只在浮层开着时才取得到起点 ⇒ 从「已接入」那一栏起线时没有浮层，
   * 起点取到 null，**整根线一根都画不出来**（用户：「线没有出来啊，我要的线从这里拉出来」）。
   */
  origin?: { x: number; y: number } | null
}

export interface PortBand {
  x1: number
  y1: number
  x2: number
  y2: number
}

export interface PortLinkDeps {
  /** 宿主那把闸（画布的是 alphaIsValidConnection，被拒时它自己出 toast） */
  canConnect: (params: PortConnection) => boolean
  /**
   * 同一把闸的**无声**版：只回能不能连，不出声。
   * 高亮每动一格就要判一次，用带声那个会把拒绝理由刷成一片 toast。
   * 不给就只能靠"角色 + 族"那一半（会亮得比实际能落的多）。
   */
  canConnectSilent?: (params: PortConnection) => boolean
  /** 宿主那条写口（画布的是 onConnect —— 全仓唯一的建边处） */
  connect: (params: PortConnection) => void
  /**
   * 线的**起点**（用户 2026-11-03：「从它的中心点拉出一条线」）。
   * 不给就退回按把手的屏幕位置算 —— 但那条只在"起点确实是画布把手"的场合才对，
   * 属性栏里必须给：否则线看着像长在节点上，而不是从那颗族点拉出来的。
   */
  originOf?: (end: ArmedEnd) => { x: number; y: number } | null
  /**
   * 属性栏里可当**落点**的那些格子：键 = 元素上 `data-link-target` 的值，
   * 值 = 那一格代表的端点（节点 + 真实 handleId + 它在待建这条边里的角色）。
   * 落点范围只在这一份里（用户：「它的范围只能在属性栏里面设置」）——
   * 画布上那颗点是大电缆，接线不落它。
   */
  panelTargets?: () => Record<string, PanelTarget>
  /**
   * 只标了**口名**的行（`data-port="width"`）也认。
   * 为什么要有这一手：参数行长在四个地方 —— 属性栏回落行、能力包字段行、浮窗配置表单、
   * 五个板块自己的行。要求每一处都自己拼出真实 handleId，就得把节点 id 与端口类型
   * 一路递进每个板块（递漏一处就是"这一类节点连不上"，实测正是这次的病）。
   * 口名是它们本来就有的那一格，把手由本面板按**同一份**端口表换算 —— 换算只在一处。
   */
  portTargets?: () => Record<string, PanelTarget>
}

/** 属性栏里一格的落点信息 */
export interface PanelTarget {
  nodeId: string
  handleId: string
  /** 'source' = 它能当来源（已接入那一栏）；'target' = 它能当目标（本节点的输入行） */
  role: 'source' | 'target'
}

export interface PortLink {
  armed: Ref<ArmedEnd | null>
  band: Ref<PortBand | null>
  /**
   * 指针此刻停在哪个**可落**的格上（值 = 那一格 data-link-target 的内容，取不到为 null）。
   * 判据与"按下时会不会建边"是**同一条**：角色对得上才亮。
   * 所以"那一格不亮"= 那一格落不上，用户不必猜是自己操作错了还是数据没接上。
   */
  linkHover: Ref<string | null>
  arm: (end: ArmedEnd) => void
  disarm: () => void
}

/**
 * 把手在屏幕上的中心。找不到就回 null ——
 * 回 null 时**不画线**：起点都不确定的线，画出来就是骗人。
 * 不对外导出：全仓唯一的消费者是本文件 `resolveOrigin` 那一条兜底。
 *（`dead:check` 把它点名为零消费者候选 —— 留着 `export` 就是往那本递减账上白添一格。）
 */
function handleCenter(nodeId: string, handleId: string): { x: number; y: number } | null {
  const el = document.querySelector(
    `.vue-flow__node[data-id="${CSS.escape(nodeId)}"] .vue-flow__handle[data-handleid="${CSS.escape(handleId)}"]`,
  )
  if (!el) return null
  const b = el.getBoundingClientRect()
  return { x: b.left + b.width / 2, y: b.top + b.height / 2 }
}

export function usePortLink(deps: PortLinkDeps): PortLink {
  const armed = ref<ArmedEnd | null>(null)
  const band = ref<PortBand | null>(null)
  const linkHover = ref<string | null>(null)

  /** 线的起点：**武装那一刻量一次就存住**（originAt），每次画都读这一份。
   *  不能每帧去查 —— 菜单在武装后就关了，再查 .pfm__pop 取到 null，
   *  线会在指针第一次移动时凭空消失；而"起点在画布把手上"那种查法，
   *  一旦那颗节点在视口外（画布虚拟化）也取到 null。 */
  let originAt: { x: number; y: number } | null = null

  function resolveOrigin(e: ArmedEnd): { x: number; y: number } | null {
    if (e.origin) return e.origin
    if (deps.originOf) {
      const p = deps.originOf(e)
      if (p) return p
    }
    return handleCenter(e.nodeId, e.handleId)
  }

  function drawBand(cx: number, cy: number) {
    if (!armed.value) return
    if (!originAt) { band.value = null; return }
    band.value = { x1: originAt.x, y1: originAt.y, x2: cx, y2: cy }
  }

  /**
   * 指针这一一下落在哪个格上，以及那一格**此刻能不能落**（角色对不对）。
   * 命中判据与建边判据共用这一份 —— 高亮与实连不可能各说一套。
   *
   * 认两种章，先后有序：`data-link-target`（宿主自己拼好的真实把手）优先，
   * 没有才退到 `data-port`（只标了口名的行，把手由面板按同一份端口表换算）。
   *
   * 几何拿不到时（jsdom 没实现 elementFromPoint；真浏览器里也可能是浮层盖住那一下）
   * 退回事件自己带的 target —— 只换"往哪儿找元素"这一维，判据一字不动。
   */
  function cellAt(x: number, y: number, a: ArmedEnd, ev?: Event): { key: string; hit: PanelTarget; ok: boolean; el: HTMLElement } | null {
    const byPoint = typeof (document as any).elementFromPoint === 'function'
      ? (document.elementFromPoint(x, y) as HTMLElement | null)
      : null
    // 兜底那一手必须先看它是不是个元素：事件常挂在 window 上（e.target = window），
    // 对 window 调 closest 是 TypeError —— 实测把整轮测试顶成一个未捕获异常。
    const raw: unknown = byPoint ?? ev?.target
    const el = typeof (raw as HTMLElement | null)?.closest === 'function' ? (raw as HTMLElement) : null
    if (!el) return null
    const keyed = el.closest('[data-link-target]') as HTMLElement | null
    const k = keyed?.getAttribute('data-link-target') || ''
    const hitK = k && deps.panelTargets ? deps.panelTargets()[k] : undefined
    if (hitK) return { key: k, hit: hitK, ok: landable(a, hitK), el: keyed! }
    const ported = el.closest('[data-port]') as HTMLElement | null
    const pn = ported?.getAttribute('data-port') || ''
    const hitP = pn && deps.portTargets ? deps.portTargets()[pn] : undefined
    if (hitP) return { key: pn, hit: hitP, ok: landable(a, hitP), el: ported! }
    return null
  }

  /**
   * 这一格**此刻**能不能落。三条依次判，缺一格都不该亮：
   *  ① 角色配对 —— 已武装的是来源 ⇒ 落的得是目标；反过来同理（两个都是目标就是自环）。
   *  ② **大类相同** —— 颜色就是可连性（同一个 familyOf）。
   *  ③ **宿主那把闸的无声版** —— 基数/类型/zone/环这些只有闸说得清。
   *     上一版只判了 ①②，于是基数已满、zone 不合、会成环的那一格照样亮、松手却被拒 ⇒
   *     用户读到的正是"看着能落、按下去没反应"（本仓记过这一族：亮而不落 = 界面在说谎）。
   *     判据仍然是**同一份**（`checkConnectionRules`），只是不出声。
   */
  function landable(a: ArmedEnd, hit: PanelTarget): boolean {
    if (hit.role !== (a.dir === 'source' ? 'target' : 'source')) return false
    if (famOf(hit.handleId) !== famOf(a.handleId)) return false
    if (!deps.canConnectSilent) return true
    return deps.canConnectSilent(connectionOf(a, hit))
  }

  /** 按已武装那一端的角色摆方向（建边与判边共用同一份参数构造） */
  function connectionOf(a: ArmedEnd, hit: PanelTarget): PortConnection {
    return a.dir === 'source'
      ? { source: a.nodeId, sourceHandle: a.handleId, target: hit.nodeId, targetHandle: hit.handleId }
      : { source: hit.nodeId, sourceHandle: hit.handleId, target: a.nodeId, targetHandle: a.handleId }
  }

  /**
   * 高亮直接落在那一行的元素上（不是靠宿主各自绑一个类）。
   * 理由与 `data-port` 同一件事：参数行有四个出处，逐处传"此刻亮哪一格"的 prop
   * 就要递四轮，递漏一处就是"那一类节点拖上去不亮"。
   */
  let litEl: HTMLElement | null = null
  function lightIt(next: HTMLElement | null) {
    if (litEl === next) return
    litEl?.classList.remove(LINK_HOVER_CLASS)
    litEl = next
    litEl?.classList.add(LINK_HOVER_CLASS)
  }

  function onBandMove(e: PointerEvent) {
    drawBand(e.clientX, e.clientY)
    const a = armed.value
    if (!a) { linkHover.value = null; lightIt(null); return }
    const c = cellAt(e.clientX, e.clientY, a, e)
    linkHover.value = c && c.ok ? c.key : null
    lightIt(c && c.ok ? c.el : null)
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') disarm()
  }

  /** 落点那一格 ⇒ 建边。方向按已武装那一端的角色摆，能不能连交回宿主的闸。 */
  function land(a: ArmedEnd, hit: PanelTarget) {
    // 判一次、连一次，用的还是同一份参数构造：判边与建边各拼一遍迟早漂成两条边
    const params = connectionOf(a, hit)
    if (deps.canConnect(params)) deps.connect(params)
    disarm()
  }

  /**
   * 落点：只认**属性栏里那些格**（用户 2026-11-03 第三条：「它的范围只能在属性栏里面设置」）。
   * 画布上那颗点是大电缆，接线不落它。角色必须对得上：已武装的是来源 ⇒ 落的得是目标行；
   * 已武装的是目标 ⇒ 落的得是来源。对不上就不建（同颗粒自连是自环）。
   */
  function onTargetDown(e: PointerEvent) {
    const a = armed.value
    if (!a) return
    const c = cellAt(e.clientX, e.clientY, a, e)
    if (!c || !c.ok) { disarm(); return }
    e.preventDefault()
    e.stopPropagation()
    land(a, c.hit)
  }

  /**
   * 松手 = 这一拉成不成（用户 2026-11-03：「往一个方向拉完，确定后它就会变成一条线。
   * 放手后，线就连接上去了」）。三种松手分开判，一条手势与两段式都要活：
   *  - 落在**可落**的那一格上 ⇒ 当场建边（一拉到底）；
   *  - 几乎没离开起点 ⇒ 当成"点了一下"，保持武装，等第二下按在目标行上（两段式）；
   *  - 拉出去了但落点不可落 ⇒ 作废这一次（拖到别处还留着武装，下一按就接错地方）。
   */
  function onBandUp(e: PointerEvent) {
    const a = armed.value
    if (!a) return
    // 松手落在**还开着的菜单里** ⇒ 这一下归菜单自己判（选一行 / 收起），这里一律不动
    const el = (e.target as HTMLElement | null)
    if (el?.closest?.('.pfm__pop')) return
    const c = cellAt(e.clientX, e.clientY, a, e)
    if (c && c.ok) {
      e.preventDefault()
      e.stopPropagation()
      land(a, c.hit)
      return
    }
    const moved = originAt ? Math.hypot(e.clientX - originAt.x, e.clientY - originAt.y) : 0
    if (moved > CLICK_SLOP_PX) disarm()
  }

  function disarm() {
    if (!armed.value) return
    window.removeEventListener('pointerdown', onTargetDown, true)
    window.removeEventListener('pointerup', onBandUp, true)
    window.removeEventListener('pointermove', onBandMove)
    window.removeEventListener('keydown', onKeyDown)
    armed.value = null
    band.value = null
    originAt = null
    linkHover.value = null
    lightIt(null)
  }

  function arm(end: ArmedEnd) {
    disarm()
    armed.value = end
    // 起点在**这一刻**定下来：之后浮层会 unmount、画布那颗节点也可能滚出视口
    originAt = resolveOrigin(end)
    window.addEventListener('pointerdown', onTargetDown, true)
    window.addEventListener('pointerup', onBandUp, true)
    window.addEventListener('pointermove', onBandMove)
    window.addEventListener('keydown', onKeyDown)
    // 起手那一刻就把线画出来（零长度也行）：等第一次 pointermove 才有，看着像"没接上"
    if (originAt) band.value = { x1: originAt.x, y1: originAt.y, x2: originAt.x, y2: originAt.y }
  }

  onScopeDispose(disarm)

  return { armed, band, linkHover, arm, disarm }
}
