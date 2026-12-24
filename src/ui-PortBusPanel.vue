<script setup lang="ts">
/**
 * PortBusPanel.vue — 「总线 → 二次调整」那一块（属性栏与节点浮窗**共用**，2026-11-03）
 * 用户口径：节点外那四颗点是**总线**（一捆线，颜色已标族），哪根线喂哪个参数在这一格二次调整。
 * 栏里只有一样东西（2026-11-04 定稿）：「输入」一排族点 + 点开后的**普通下拉**（已接入/可选来源/栏底提示全撤，
 * 「已接线」长在参数行名字后面）。为什么是一个组件：原先长在 RightPanel，浮窗（NodeContent）也要同一格，
 * 写两份就是第二个真相源（落点表/族分组/起线那只手漂一处，两处表现就不一样）。
 * 那一手四步（2026-11-04 改写；扇形版作废）：① 纯色族点，点一下开该族下拉；② 逐行写口名，
 * **点中某一行**才起跟手的线（点开/收起/点外/Esc 四种手势一次都不起线）；③ 上拖到哪行哪行**字**高亮；
 * ④ 松手=连上并显「已接线」。输出侧不在栏里（rule 4b）。建边/判边/拆边全交宿主
 * （connectPort / canConnectPort / disconnectPort），本组件不拼边、不复判规则。
 */
import { computed, onMounted, onUnmounted, watch } from 'vue'
import PortFamilyMenu from './ui-PortFamilyMenu.vue'
import { groupPortsByFamily, slotEdgeCount, type SlotPort } from './node-port-family-slots.ts'
import { portsOfNode, linkKey } from './node-port-slots.ts'
import { handlePortNameOf, handlePortTypeOf } from './node-port-types.ts'
// 群组那一族的判定与名单只在 port-bus-scope.ts 一处；板块身份只在 node-capability 一处
import { getNodeCapability } from './node-capability.ts'
// 面板壳共享间距（C4）：本件无头部/搜索/空态/列表行，只复用面板级间距样式
import { panelFrameClass, panelFrameStyle } from './ui-panel-frame.ts'
import { isGroupBoard } from '../node-packages/bridge/core/bridge-board-scope.ts'
import { usePortLink, type PortConnection } from './composable-use-port-link.ts'
interface LooseNode { id?: string; type?: string; data?: any; [k: string]: any }
interface LooseEdge { id?: string; source?: string; sourceHandle?: string; target?: string; targetHandle?: string }

const props = defineProps<{
  /** 这一屏正在调的那颗节点 */
  node: LooseNode | null | undefined
  /** 它的节点定义（口的类型已由 node-capability 派生好，这里只读） */
  def: any
  /** 全图节点 / 定义表 / 边表 —— 这一侧要按边表判"哪一格此刻有线" */
  nodes: LooseNode[]
  nodeDefs: Record<string, any>
  edges: unknown[]
  connectPort?: (params: PortConnection) => void
  canConnectPort?: (params: PortConnection) => boolean
  /** 同一把闸的无声版（高亮逐格判一次，不出声）；缺省时只按"角色 + 族"判 */
  canConnectPortSilent?: (params: PortConnection) => boolean
  /** 拆**这一口**上的线（`opts.bundle` 缺省 false = 只断这个口，不按捆扩） */
  disconnectPort?: (nodeId: string, handleId: string, opts?: { bundle?: boolean }) => void
}>()

const homeId = computed(() => String(props.node?.id ?? ''))

const inputSlots = computed<SlotPort[]>(() =>
  portsOfNode(homeId.value, props.def, 'input', props.edges))

/** rule 1/3：一族有总线接进来才画那一颗圆；一颗都没有就整排不摆（不摆空圈 = 不做假控件） */
const inputFamilies = computed(() => groupPortsByFamily(inputSlots.value).filter(s => slotEdgeCount(s) > 0))

/** 没有写口就整块不摆：摆了点不动，那是假控件 */
const usable = computed(() => !!props.connectPort && !!props.canConnectPort)

/**
 * 群组/聊天那一族**不吃总线**（用户 2026-11-03 原话「群主不用那个扇形菜单，用以前的菜单；
 * 属性也是跟群主相关的，不要把所有的菜单和属性都弄在群组里面」）。
 * 判据与名单只在 port-bus-scope.ts 一处，属性栏与节点浮窗共读同一份。
 */
const inScope = computed(() => {
  const t = String(props.node?.type ?? '')
  if (!t) return false
  let block: unknown = null
  try { block = getNodeCapability(t)?.usage?.block } catch { block = null }
  return !isGroupBoard(block, t)
})

/**
 * 本节点的入边，**按口名**索引（不是按把手全串）。
 * 为什么必须按名字：同一个个口在盘上有两种把手写法 —— 存档里的边写的是板块渲染用的
 * `type:width:INT`，而定义合成出来的是 `type:width:NUMBER`（INT 在端口域里不合法，
 * 合成时折成 NUMBER）。按全串去比就**认不出这根线已经接在这一口上**，实测两个后果：
 *  · 右键「已接线」没反应（查不到边 ⇒ 以为没线可断）；
 *  · 菜单里点了那一行却武装成目标端 ⇒ 松手把线接到错的那一行去。
 * 名字是两边都有的那一格，认它就不必赌类型段写法。
 */
const edgeByPortName = computed<Record<string, LooseEdge>>(() => {
  const map: Record<string, LooseEdge> = {}
  const id = homeId.value
  if (!id) return map
  for (const e of (props.edges || []) as LooseEdge[]) {
    if (!e || String(e.target ?? '') !== id) continue
    const th = String(e.targetHandle ?? '')
    const name = handlePortNameOf(th) || th
    if (name && !map[name]) map[name] = e
  }
  return map
})

/** 旧的那份按把手全串的索引仍留着：菜单里右键断开要的是那一行自己的把手 */
const edgeByTargetHandle = computed<Record<string, LooseEdge>>(() => {
  const map: Record<string, LooseEdge> = {}
  const id = homeId.value
  if (!id) return map
  for (const e of (props.edges || []) as LooseEdge[]) {
    if (!e || String(e.target ?? '') !== id) continue
    const th = String(e.targetHandle ?? '')
    if (th && !map[th]) map[th] = e
  }
  return map
})

const { band, arm, disarm } = usePortLink({
  canConnect: (pc) => !!props.canConnectPort?.(pc),
  canConnectSilent: (pc) => (props.canConnectPortSilent ? !!props.canConnectPortSilent(pc) : true),
  connect: (pc) => props.connectPort?.(pc),
  // 顺序必须**先点、后备浮层**：换成下拉之后浮层挂在点的下方，它自己的中心比点偏出几十像素 ——
  // 在武装那一刻取一次存住：菜单随后就关，每帧去查会查到 null（症状是"一动就没"）。
  originOf: () => {
    const el = document.querySelector('.pfm__dot.is-open') || document.querySelector('.pfm__pop')
    if (!el) return null
    const b = el.getBoundingClientRect()
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 }
  },
  panelTargets: () => linkTargets.value,
  portTargets: () => portTargets.value,
})

/**
 * 只标了口名的那些行（能力包字段行、五个板块自己画的行）靠这一份换算落点。
 * 换算只在这一处：口名 → 真实把手由本面板的端口表现推，不要求每个宿主自己拼 handleId ——
 * 递漏一处就是"那一类节点拖上去没反应"，而这正是这次量的那条病。
 */
const portTargets = computed<Record<string, { nodeId: string; handleId: string; role: 'target' }>>(() => {
  const home = homeId.value
  const map: Record<string, { nodeId: string; handleId: string; role: 'target' }> = {}
  if (!home) return map
  for (const p of inputSlots.value) map[p.label] = { nodeId: home, handleId: p.handleId, role: 'target' }
  return map
})

/** 落点表：键 = 元素上 data-link-target 的值。宿主那些参数行用同一个 linkKey() 盖章 */
const linkTargets = computed<Record<string, { nodeId: string; handleId: string; role: 'source' | 'target' }>>(() => {
  const home = homeId.value
  const map: Record<string, { nodeId: string; handleId: string; role: 'source' | 'target' }> = {}
  if (!home) return map
  for (const p of inputSlots.value) map[linkKey(home, p.handleId)] = { nodeId: home, handleId: p.handleId, role: 'target' }
  return map
})

/** 宿主给参数行盖章要用同一个键构造器，别在两边各拼一次字符串 */
defineExpose({ linkKeyFor: (handleId: string) => linkKey(homeId.value, handleId), linkTargets })

/**
 * 菜单里**点中了**某一行（唯一一条起线的口：2026-11-04 用户令，开合菜单不算选择）。
 * 那一行此刻有线 ⇒ 武装在**对面那端**（把这根线换到别的行去）；
 * 那一行没线 ⇒ 武装在**本节点这个输入口**上（要从别的口引一根进来）。
 */
function onMenuPick(handleId: string) {
  const home = homeId.value
  if (!home) return
  // 认名字，不认把手全串（见 edgeByPortName 那条：两种写法实测都存在，赌串就认不出已经接上的那根）
  const name = handlePortNameOf(handleId) || handleId
  const ed = edgeByPortName.value[name] || edgeByTargetHandle.value[handleId]
  if (ed) {
    const srcHandle = String(ed.sourceHandle ?? '')
    arm({
      dir: 'source',
      nodeId: String(ed.source ?? ''),
      handleId: srcHandle,
      portName: handlePortNameOf(srcHandle) || srcHandle,
    })
    return
  }
  arm({ dir: 'target', nodeId: home, handleId, portName: name })
}

/**
 * 菜单里那一行的「断开」= 断**这一口**（不按捆扩）：
 * 用户在菜单里点的是"这一行的线"，而画布上那根线代表一整捆 —— 两个意图，
 * 所以断的时候交的是**这一口盘上的真写法**，由宿主只断这一口（`opts.bundle` 缺省 false）。
 */
function onMenuDisconnect(handleId: string) {
  const home = homeId.value
  if (!home) return
  // 认名字找盘上那条边：菜单交出的 handleId 是定义合成的（`…:NUMBER`），盘上可能写 `…:INT`，
  // 直接交合成分会让宿主按全串比落空（症状是"右键没反应 / 这个口上没有线可断"）。
  const name = handlePortNameOf(handleId) || handleId
  const ed = edgeByPortName.value[name] || edgeByTargetHandle.value[handleId]
  props.disconnectPort?.(home, String(ed?.targetHandle ?? handleId))
}

/**
 * 右键断开**收成一处**（2026-11-03 用户实测：板块自己画的那两行「已接线」右键没反应）。
 * 原先是三处各写一遍 —— 属性栏回落行一个 @contextmenu、节点浮窗页一个、本组件里一个，
 * 而 139 个包的板块行一个都没接上（聊天 / 炒股 / 知识库那些界面正是板块画的）。
 * 现在只在这一处听：凡是盖了落点章（data-link-target 或 data-port）的那一行，右键就断，
 * 断哪一口由本面板的端口表换算 —— 板块不需要知道有这回事，新包也不会漏。
 */
function onDocContextmenu(e: MouseEvent) {
  // 两个实例（属性栏 + 浮窗）可能都认得这颗节点：谁先处理谁 preventDefault，另一个就让路，
  // 否则会弹两次「已断开」、且第二次报的是"这个口上没有线可断"。
  if (e.defaultPrevented || !props.disconnectPort) return
  const el = (e.target as HTMLElement | null)?.closest?.('[data-link-target],[data-port]') as HTMLElement | null
  if (!el) return
  const keyed = el.getAttribute('data-link-target') || ''
  let hit = keyed ? linkTargets.value[keyed] : undefined
  if (!hit) hit = portTargets.value[el.getAttribute('data-port') || '']
  if (!hit || hit.nodeId !== homeId.value) return
  // 认名字找那条真边（把手全串在盘上有两种写法，按串比就漏 —— 症状正是"右键没反应"）
  const name = el.getAttribute('data-port') || handlePortNameOf(hit.handleId) || ''
  const ed = edgeByPortName.value[name]
  if (!ed) return
  e.preventDefault()
  props.disconnectPort(homeId.value, String(ed.targetHandle ?? hit.handleId))
}

onMounted(() => window.addEventListener('contextmenu', onDocContextmenu, true))
onUnmounted(() => window.removeEventListener('contextmenu', onDocContextmenu, true))

// 换节点 ⇒ 上一颗的待连线作废（销毁由 usePortLink 自己收）
watch(homeId, () => disarm())
</script>

<template>
  <div v-if="usable && inScope && inputFamilies.length" class="rsp-ports" :class="panelFrameClass('gap')" :style="panelFrameStyle('gap')">
    <!-- 只剩这一排圆点：**不写「输入」二字**，也不带别的字。
         位置在标题栏（宿主把它挂在那一处）—— 栏底那一版会被浮层盖住看不清，
         2026-11-03 用户实拍点名。顶部最多四颗，一类一颗，哪一类有输入进来才画哪一颗。
         点它开的是**普通下拉菜单**（2026-11-04 用户令：扇形那一版不再出现）。 -->
    <PortFamilyMenu
      :slots="inputFamilies"
      side="输入"
      @pick="onMenuPick"
      @disconnect="onMenuDisconnect"
    />
    <!-- 这里**不再画任何东西**。上一轮我加过一排「接口」格子，用户三次点名要撤
         （原话：「那个打叉的地方就是不要再出现了……你把这个从代码底层清除」）。
         整块连同它的样式与锁一起删了，不留注释占位、不留隐藏分支：
         分线只在那一列菜单里做，"接没接"只由参数行名字后面那枚「已接线」说。 -->
    <!-- 那一根跟手的线贴在**根元素里面**（不是与它并列的第二个根）：模板有两个根就是 fragment，
         宿主给的 `class="rsp-header-bus"` 会被 Vue 判成"无处可传"而丢掉 —— 实测警告
         「Extraneous non-props attributes (class) ... renders fragment」，后果是标题栏那块
         少了宿主的间距样式。Teleport 放进来不影响它渲染到 body。 -->
    <Teleport to="body">
      <svg
        v-if="band"
        class="rsp-band"
        style="position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483000;overflow:visible"
        aria-hidden="true"
      >
        <line :x1="band.x1" :y1="band.y1" :x2="band.x2" :y2="band.y2" style="stroke:var(--an-primary);stroke-width:3;stroke-dasharray:8 5" />
        <circle :cx="band.x1" :cy="band.y1" r="5" style="fill:var(--an-primary)" />
      </svg>
    </Teleport>
  </div>
</template>

<style scoped>
/* 这些规则必须跟着组件走：抽成子 SFC 后父组件的 scoped 打不中这里的元素
   （本仓记过那一族：有 DOM 没样式 ⇒ 被报成"功能没做"）。
   这一排现在是**标题栏里的一个内联小块**（宿主给 class="rsp-header-bus"），
   所以外层不能是 column 的整块布局 —— inline-flex 让它贴着标题走。 */
.rsp-ports { display: inline-flex; align-items: center; }
</style>
